// Build the offline copy of the site the Mac app carries (owner 2026-12-01: "offline mac
// version with posters"). Output: mac/build/site/ — index.html, assets/, fonts/, posters/,
// data/upcoming.json — which build.sh copies into the app's Resources.
//
//   node mac/offline.mjs        (run by build.sh after `npm run build`)
//
// Posters and fonts are downloaded once into mac/offline-cache/ (gitignored: the posters
// are TMDB's images, not ours to publish) and reused on every later build. First run:
// ~786 poster requests to TMDB's image CDN, 6 at a time, ~31 MB; later runs only fetch
// posters added to the library since.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, "mac/offline-cache");
const OUT = path.join(ROOT, "mac/build/site");
const TMDB = "https://image.tmdb.org/t/p/w342";
const FONTS_CSS = "https://fonts.googleapis.com/css2?family=Archivo:ital,wdth,wght@0,62..125,400..900;1,62..125,400..900&family=VT323&display=swap";
const LISTINGS = "https://themaxlong.github.io/WhatsComingSoon/data/upcoming.json";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

const mkdir = d => fs.mkdirSync(d, { recursive: true });
async function fetchOk(url, asText) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA } });
      if (r.ok) return asText ? r.text() : Buffer.from(await r.arrayBuffer());
      if (r.status === 404) return null;
    } catch (e) { if (attempt === 3) throw e; }
    await new Promise(r => setTimeout(r, 800 * attempt));
  }
  return null;
}

let html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
mkdir(OUT); mkdir(path.join(CACHE, "posters")); mkdir(path.join(CACHE, "fonts"));

// ── posters: every TMDB path the library names ─────────────────────────────
const films = fs.readFileSync(path.join(ROOT, "src/films.js"), "utf8");
const paths = [...new Set([...films.matchAll(/p:\s*"(\/[^"]+)"/g)].map(m => m[1]))];
const missing = paths.filter(p => !fs.existsSync(path.join(CACHE, "posters", p.slice(1))));
let got = 0, failed = 0;
for (let i = 0; i < missing.length; i += 6) {
  await Promise.all(missing.slice(i, i + 6).map(async p => {
    const buf = await fetchOk(TMDB + p).catch(() => null);
    if (buf && buf.length > 1000) { fs.writeFileSync(path.join(CACHE, "posters", p.slice(1)), buf); got++; } else failed++;
  }));
}
mkdir(path.join(OUT, "posters"));
let posterBytes = 0, posterCount = 0;
for (const p of paths) {
  const src = path.join(CACHE, "posters", p.slice(1));
  if (!fs.existsSync(src)) continue;
  fs.copyFileSync(src, path.join(OUT, "posters", p.slice(1)));
  posterBytes += fs.statSync(src).size; posterCount++;
}
// the page builds poster URLs as TMDB + path; the offline copy reads them beside itself
html = html.split(TMDB).join("posters");

// ── fonts: Google's CSS, its woff2 files, rewritten to local paths ─────────
let css = fs.existsSync(path.join(CACHE, "fonts/fonts.css")) ? fs.readFileSync(path.join(CACHE, "fonts/fonts.css"), "utf8") : null;
if (!css) {
  css = await fetchOk(FONTS_CSS, true);
  if (!css) throw new Error("could not fetch the font CSS");
  const urls = [...new Set([...css.matchAll(/url\((https:[^)]+\.woff2)\)/g)].map(m => m[1]))];
  for (const u of urls) {
    const name = u.split("/").slice(-1)[0];
    const buf = await fetchOk(u);
    if (!buf) throw new Error("font download failed: " + u);
    fs.writeFileSync(path.join(CACHE, "fonts", name), buf);
    css = css.split(u).join(name);
  }
  fs.writeFileSync(path.join(CACHE, "fonts/fonts.css"), css);
}
mkdir(path.join(OUT, "fonts"));
for (const f of fs.readdirSync(path.join(CACHE, "fonts"))) fs.copyFileSync(path.join(CACHE, "fonts", f), path.join(OUT, "fonts", f));
html = html.replace(/<link[^>]+fonts\.googleapis\.com\/css2[^>]*>/, '<link href="fonts/fonts.css" rel="stylesheet">')
  .replace(/<link rel="preconnect"[^>]*>\n?/g, "");

// ── the 3D set and plates ─────────────────────────────────────────────────
mkdir(path.join(OUT, "assets"));
for (const f of fs.readdirSync(path.join(ROOT, "assets"))) fs.copyFileSync(path.join(ROOT, "assets", f), path.join(OUT, "assets", f));

// ── the last COMING SOON listings, for CH 04 with no connection ───────────
mkdir(path.join(OUT, "data"));
const listings = await fetchOk(LISTINGS, true).catch(() => null);
if (listings) fs.writeFileSync(path.join(OUT, "data/upcoming.json"), listings);

fs.writeFileSync(path.join(OUT, "index.html"), html);
const leftover = html.match(/https:\/\/(image\.tmdb\.org|fonts\.g)[^"' )]*/g) || [];
if (leftover.length) throw new Error("offline page still points online: " + leftover.slice(0, 3).join(", "));
const mb = n => (n / 1048576).toFixed(1) + " MB";
console.log(`offline site: ${posterCount}/${paths.length} posters (${mb(posterBytes)}; fetched ${got}, failed ${failed}), fonts, assets, listings ${listings ? "yes" : "NO"}`);
