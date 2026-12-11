/**
 * The only inline script the site writes itself (in src/routes/__root.tsx): it forces the dark theme before
 * the first paint. The Content-Security-Policy allows exactly this text by its SHA-256 hash, which
 * `scripts/csp.mjs` computes at build time into src/data/generated/csp.json. Change the text and the build
 * updates the hash (a test fails if the committed hash is stale).
 */
export const THEME_SCRIPT =
  "(function(){try{localStorage.setItem('mesac-theme','dark');document.documentElement.classList.add('dark');document.documentElement.classList.remove('light');}catch(e){}})();";
