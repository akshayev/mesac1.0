import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyAccess, evaluateHealth, MAX_UNAVAILABLE_SHARE } from "../lib/drive-health.mjs";

test("classifyAccess: only 404, notFound and insufficientFilePermissions mark a file unavailable", () => {
  assert.deepEqual(classifyAccess(404, "notFound"), {
    unavailable: true,
    kind: "not_shared",
    label: "not shared publicly",
  });
  assert.equal(classifyAccess(404, "").unavailable, true);
  assert.equal(classifyAccess(403, "insufficientFilePermissions").unavailable, true);
  assert.equal(classifyAccess(403, "notFound").unavailable, true);
  for (const [status, reason] of [
    [403, "downloadQuotaExceeded"],
    [403, "rateLimitExceeded"],
    [429, ""],
    [500, "backendError"],
    [503, ""],
    [0, "network"],
    [403, "cannotDownloadFile"],
    [400, "keyInvalid"],
    [403, "forbidden"],
  ]) {
    assert.equal(classifyAccess(status, reason).unavailable, false, `${status} ${reason}`);
  }
});

test("classifyAccess: plain-language reasons", () => {
  assert.equal(
    classifyAccess(403, "downloadQuotaExceeded").label,
    "quota exceeded, retry tomorrow",
  );
  assert.equal(classifyAccess(403, "cannotDownloadFile").label, "download restricted by owner");
  assert.equal(classifyAccess(500, "backendError").label, "Drive was busy, retry later");
  assert.equal(classifyAccess(400, "keyInvalid").label, "Drive refused the API key");
  assert.equal(classifyAccess(403, "forbidden").label, "Drive refused the download (HTTP 403)");
});

test("evaluateHealth: >25% unavailable or zero reachable is a problem; the rest is fine", () => {
  assert.equal(MAX_UNAVAILABLE_SHARE, 0.25);
  assert.equal(evaluateHealth({ visible: 100, unavailable: 25, reachable: 75 }).problem, null);
  assert.match(
    evaluateHealth({ visible: 100, unavailable: 26, reachable: 74 }).problem,
    /26 of 100 visible files \(26%\) are not shared properly \(limit 25%\)\. See data\/drive-report\.md/,
  );
  assert.match(
    evaluateHealth({ visible: 10, unavailable: 0, reachable: 0 }).problem,
    /none of the 10 visible files could be reached/,
  );
  assert.equal(evaluateHealth({ visible: 0, unavailable: 0, reachable: 0 }).problem, null);
  assert.equal(evaluateHealth({ visible: 4, unavailable: 1, reachable: 3 }).problem, null);
});
