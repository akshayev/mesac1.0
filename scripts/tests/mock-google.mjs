// Test-only stand-in for the Google APIs used by scripts/drive-index.mjs and scripts/sheet-sync.mjs.
// Not shipped: nothing under src/ imports it. Started by scripts/tests/realpath.test.mjs.
//
// Drive v3 (base URL = `${url}/drive/v3`):
//   GET /files?q='<folderId>' in parents&key=...      paginated (2 items per page, nextPageToken)
//   GET /files/<id>?alt=media&key=...                 file bytes (a `Range: bytes=0-0` probe gets 1 byte, 206)
// Sheets: GET /sheets/<tab>.csv                        configurable status/body per tab
//
// Every request is recorded in `requests` so tests can check query strings and headers.

import { createServer } from "node:http";

const MB = 1024 * 1024;
const FOLDER = "application/vnd.google-apps.folder";
const PDF = "application/pdf";

/** Ids reused from scripts/fixtures/drive-sample.json so fixture and crawl output can be compared. */
export const IDS = {
  root: "ROOTfolder000001",
  thermalNov2021: "1M6LYe8EM_TwnN3VSuo2hhMwJmZI2_wta", // small PDF, mirrored
  thermalJan2023: "1sfqxp6wbhARpQUntqKhFbd1Nfg9ZC6oI", // listed as 25 MB, never downloaded
  quota: "QUOTAfile0000001", // download answers 403 downloadQuotaExceeded
  keyed: "RKFILE00000001", // needs its resource key header to download
  googleDoc: "DOCfile00000001",
  shortcut: "SHORTCUT0000001",
  dataBook: "DBFILE000000001", // hidden kind (reference), must never be downloaded
  gateBook: "GATEbook0000001", // hidden kind (gate_material), must never be downloaded
  thermalFolder: "FOLDERthermal01", // needs its resource key header to list
  // Folder "Machine Science and Machine Tools/2019 scheme": access-health cases.
  restricted: "RESTRICTfile0001", // copyRequiresWriterPermission: never copied; probe answers cannotDownloadFile
  notShared: "NOTSHAREDfile001", // 404 notFound: marked unavailable
  noPermission: "NOPERMfile000001", // 403 insufficientFilePermissions: marked unavailable
  serverError: "SRVERRfile000001", // always 500: retried, reported, never marked
  exactCap: "CAP24file0000001", // exactly 24 MiB (listed and real): copied
  overCap: "CAP24plus1file01", // 24 MiB + 1 byte listed: never downloaded, probed
  liar: "LIARfile00000001", // listed as 1000 bytes, really 24 MiB + 1: downloaded, refused, not published
  noMeta: "NOMETAfile000001", // no size or modifiedTime: not copied, probed, reported
};

/** Real byte counts the mock sends for big files (the listing may say something else). */
export const BODY_SIZES = {
  [IDS.exactCap]: 24 * MB,
  [IDS.liar]: 24 * MB + 1,
};

export const RESOURCE_KEYS = {
  [IDS.thermalFolder]: "rk-thermal-folder",
  [IDS.keyed]: "rk-keyed-file",
};

function defaultTree() {
  const f = (id, name, extra = {}) => ({
    id,
    name,
    mimeType: PDF,
    size: "85051",
    modifiedTime: "2025-01-01T00:00:00.000Z",
    owners: [{ emailAddress: "mesacusatacademy@gmail.com" }],
    ...extra,
  });
  const dir = (id, name, extra = {}) => ({ id, name, mimeType: FOLDER, ...extra });
  return {
    [IDS.root]: [dir("FOLDERs1to8x01", "S1-8"), dir("FOLDERgate00001", "GATE")],
    FOLDERgate00001: [dir("FOLDERgatesm001", "Study Material")],
    FOLDERgatesm001: [f(IDS.gateBook, "Heat Transfer.pdf", { size: "1000" })],
    FOLDERs1to8x01: [dir("FOLDERsem5xx01", "S5"), dir("FOLDERsem7xx01", "S7")],
    FOLDERsem5xx01: [dir("FOLDERpyq5xx01", "PYQ")],
    FOLDERpyq5xx01: [
      dir(IDS.thermalFolder, "Thermal Engineering", {
        resourceKey: RESOURCE_KEYS[IDS.thermalFolder],
      }),
      dir("FOLDERmsmt00001", "Machine Science and Machine Tools"),
    ],
    FOLDERmsmt00001: [dir("FOLDERmsmt20191", "2019 scheme")],
    FOLDERmsmt20191: [
      f(IDS.restricted, "Machine Science 2021 Nov (2019 Ad).pdf", {
        copyRequiresWriterPermission: true,
      }),
      f(IDS.notShared, "Machine Science 2022 Sept (2019 Ad).pdf"),
      f(IDS.noPermission, "Machine Science 2023 Jan (2019 Ad).pdf"),
      f(IDS.serverError, "Machine Science 2024 June (2019 Ad).pdf"),
      f(IDS.exactCap, "Machine Science 2025 Nov (2019 Ad).pdf", { size: String(24 * MB) }),
      f(IDS.overCap, "Machine Science 2020 Nov (2019 Ad).pdf", { size: String(24 * MB + 1) }),
      f(IDS.liar, "Machine Science 2019 Nov (2019 Ad).pdf", { size: "1000" }),
      f(IDS.noMeta, "Machine Science 2018 Nov (2019 Ad).pdf", {
        size: undefined,
        modifiedTime: undefined,
      }),
    ],
    [IDS.thermalFolder]: [dir("FOLDERscheme201", "2019 scheme")],
    FOLDERscheme201: [
      f(IDS.thermalNov2021, "Thermal Engineering 2021 Nov (2019 Ad).pdf"),
      f(IDS.thermalJan2023, "Thermal Engineering 2023 Janu  (2019 Ad).pdf", {
        size: String(25 * MB),
      }),
      f(IDS.quota, "Thermal Engineering 2022 Sept (2019 Ad).pdf"),
      f(IDS.keyed, "Thermal Engineering 2024 June (2019 Ad).pdf", {
        resourceKey: RESOURCE_KEYS[IDS.keyed],
      }),
      {
        id: IDS.googleDoc,
        name: "Thermal notes",
        mimeType: "application/vnd.google-apps.document",
      },
      {
        id: IDS.shortcut,
        name: "Shortcut to papers",
        mimeType: "application/vnd.google-apps.shortcut",
      },
      f("../../etc/evil", "Evil.pdf"),
    ],
    FOLDERsem7xx01: [dir("FOLDERdatabook1", "Data Book")],
    FOLDERdatabook1: [f(IDS.dataBook, "Refrigeration Data Book.pdf", { size: "1000" })],
  };
}

/**
 * options.apiKey     key every Drive request must carry (400 keyInvalid otherwise)
 * options.empty      the root folder is empty
 * options.broken     an extra folder whose listing always returns 500
 * options.unshare    ids whose download answers 404 notFound (on top of the built-in cases)
 * options.allQuota   every download answers 403 downloadQuotaExceeded
 */
export async function startMockGoogle(options = {}) {
  const tree = defaultTree();
  if (options.empty) tree[IDS.root] = [];
  if (options.broken) {
    tree[IDS.root].push({ id: "FOLDERbroken001", name: "Broken", mimeType: FOLDER });
  }

  const state = {
    tree,
    /** Listings that fail once before succeeding: folderId -> HTTP status */
    failOnce: new Map([
      ["FOLDERpyq5xx01", 403],
      ["FOLDERsem5xx01", 500],
    ]),
    alwaysFail: new Set(options.broken ? ["FOLDERbroken001"] : []),
    downloads: new Map(), // id -> count of successful full downloads
    probes: new Map(), // id -> count of 1-byte Range checks
    sheets: {}, // tab -> { status, body, type }
  };
  const requests = [];

  const send = (res, status, body, type = "application/json") => {
    res.writeHead(status, { "content-type": type });
    res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const driveError = (res, status, reason) =>
    send(res, status, { error: { code: status, errors: [{ reason }], message: reason } });

  const findFile = (id) =>
    Object.values(state.tree)
      .flat()
      .find((x) => x.id === id);
  const hasResourceKey = (req, id) =>
    String(req.headers["x-goog-drive-resource-keys"] ?? "")
      .split(",")
      .includes(`${id}/${RESOURCE_KEYS[id]}`);

  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://mock");
    requests.push({
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: { ...req.headers },
    });

    // ---- Sheets ----
    const sheet = /^\/sheets\/([a-z]+)\.csv$/.exec(url.pathname);
    if (sheet) {
      const cfg = state.sheets[sheet[1]];
      if (!cfg) return send(res, 404, "not found", "text/plain");
      return send(res, cfg.status ?? 200, cfg.body ?? "", cfg.type ?? "text/csv");
    }

    // ---- Drive ----
    if (!url.pathname.startsWith("/drive/v3/")) return send(res, 404, "not found", "text/plain");
    if (options.apiKey && url.searchParams.get("key") !== options.apiKey) {
      return driveError(res, 400, "keyInvalid");
    }

    if (url.pathname === "/drive/v3/files") {
      const parent = /'([^']+)' in parents/.exec(url.searchParams.get("q") ?? "")?.[1];
      if (state.alwaysFail.has(parent)) return driveError(res, 500, "backendError");
      if (!parent || !(parent in state.tree)) return driveError(res, 404, "notFound");
      if (state.failOnce.has(parent)) {
        const status = state.failOnce.get(parent);
        state.failOnce.delete(parent);
        return driveError(res, status, status === 403 ? "rateLimitExceeded" : "backendError");
      }
      if (RESOURCE_KEYS[parent] && !hasResourceKey(req, parent)) {
        return driveError(res, 404, "notFound");
      }
      const all = state.tree[parent];
      const start = Number(url.searchParams.get("pageToken") || 0);
      const page = all.slice(start, start + 2);
      const body = { files: page };
      if (start + 2 < all.length) body.nextPageToken = String(start + 2);
      return send(res, 200, body);
    }

    const media = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (media && url.searchParams.get("alt") === "media") {
      const id = decodeURIComponent(media[1]);
      const file = findFile(id);
      if (!file || file.mimeType === FOLDER) return driveError(res, 404, "notFound");
      if (id === IDS.quota || options.allQuota) {
        return driveError(res, 403, "downloadQuotaExceeded");
      }
      if (RESOURCE_KEYS[id] && !hasResourceKey(req, id)) return driveError(res, 404, "notFound");
      if (id === IDS.notShared || options.unshare?.includes(id)) {
        return driveError(res, 404, "notFound");
      }
      if (id === IDS.noPermission) return driveError(res, 403, "insufficientFilePermissions");
      if (id === IDS.restricted) return driveError(res, 403, "cannotDownloadFile");
      if (id === IDS.serverError) return driveError(res, 500, "backendError");
      if (req.headers.range === "bytes=0-0") {
        state.probes.set(id, (state.probes.get(id) ?? 0) + 1);
        res.writeHead(206, { "content-type": PDF, "content-range": "bytes 0-0/*" });
        return res.end("%");
      }
      state.downloads.set(id, (state.downloads.get(id) ?? 0) + 1);
      if (BODY_SIZES[id]) return send(res, 200, Buffer.alloc(BODY_SIZES[id], 0x25), PDF);
      return send(res, 200, `%PDF-1.4\n% mock ${id} ${file.modifiedTime}\n%%EOF\n`, PDF);
    }

    return driveError(res, 404, "notFound");
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    driveBase: `${url}/drive/v3`,
    sheetUrl: (tab) => `${url}/sheets/${tab}.csv`,
    state,
    requests,
    close: () => new Promise((r) => server.close(r)),
  };
}
