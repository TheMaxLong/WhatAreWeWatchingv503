// Behaviour check: proves the page still DOES what it did, whatever it looks like.
//
//   node tests/check.mjs            # checks ./index.html
//   node tests/check.mjs other.html # checks another page in this folder
//
// It reads only ids, roles and text the app itself defines, never class names
// of a particular look, so it runs unchanged against the old page and the new.
// Exit 0 = every behaviour held. Exit 1 = the first thing that broke is printed.
import { chromium } from "playwright-core";
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = process.argv[2] || "index.html";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// sha256 of JSON.stringify(FILMS) on the page as it stood before the CRT makeover
// (commit bf6b191). The library is data: a restyle may never change one byte of it.
const FILMS_SHA = "81f04d9aef08a6ae31f846bb76c53a4921b65ccfc5ba48b5698808982611ac39";
const FILM_COUNT = 1138;

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".glb": "model/gltf-binary", ".jpg": "image/jpeg", ".png": "image/png",
  ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once("error", rej);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

function serve(port) {
  const srv = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "") || PAGE;
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end(); return;
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => srv.listen(port, "127.0.0.1", () => r(srv)));
}

let failures = 0;
function ok(cond, what) {
  console.log((cond ? "  ok   " : "  FAIL ") + what);
  if (!cond) failures++;
}

async function waitForFilmTitle(page, titles, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const t = await page.textContent("#cardTitle");
    if (t && titles.has(t)) return t;
    await page.waitForTimeout(100);
  }
  return null;
}

const port = await freePort();
const srv = await serve(port);
const url = `http://127.0.0.1:${port}/${PAGE}`;
// GL=gpu (default) drives the 3D set on the Mac's GPU; GL=soft forces a software
// rasteriser, which the page must answer with the flat TV — both must behave.
const GL = process.env.GL || "gpu";
const browser = await chromium.launch({
  executablePath: CHROME,
  args: GL === "soft"
    ? ["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"]
    : ["--ignore-gpu-blocklist", "--use-angle=metal"],
});
console.log(`graphics: ${GL}`);

try {
  // ── desktop ────────────────────────────────────────────────────────────
  console.log(`desktop 1440x900  ${url}`);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  // a missing favicon or an unreachable poster is not the page failing; any other 4xx/5xx is
  page.on("response", r => { if (r.status() >= 400 && !/favicon|image\.tmdb\.org/.test(r.url())) errors.push(r.status() + " " + r.url()); });
  // the sync service refuses this test's 127.0.0.1 origin on purpose (the real list stays untouched)
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource|waww-sync\.vercel\.app/.test(m.text())) errors.push(m.text()); });
  await page.goto(url, { waitUntil: "load" });

  const { sha, count, titles } = await page.evaluate(async () => {
    const buf = new TextEncoder().encode(JSON.stringify(FILMS));
    const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))]
      .map(b => b.toString(16).padStart(2, "0")).join("");
    return { sha: h, count: FILMS.length, titles: FILMS.map(f => f.t) };
  });
  const TITLES = new Set(titles);
  await page.waitForFunction(() => document.documentElement.classList.contains("tv-ready"), null, { timeout: 20000 }).catch(() => {});
  const mode = await page.evaluate(() => document.documentElement.classList.contains("no-webgl") ? "flat" : "3d");
  ok(await page.evaluate(() => document.documentElement.classList.contains("tv-ready")), `the TV came up (${mode})`);
  ok(GL === "soft" ? mode === "flat" : mode === "3d", `software graphics get the flat TV, a GPU gets the 3D set (${GL} → ${mode})`);
  if (FILMS_SHA === "SET_ME") console.log("  (baseline) FILMS sha256 =", sha);
  else ok(sha === FILMS_SHA, `film library byte-identical (${sha.slice(0, 12)}…)`);
  ok(count === FILM_COUNT, `${FILM_COUNT} films in the library (got ${count})`);
  ok((await page.textContent("#total")).trim() === String(FILM_COUNT), "#total shows the library size");

  // Surprise me
  await page.getByRole("button", { name: /surprise me/i }).click();
  const first = await waitForFilmTitle(page, TITLES);
  ok(!!first, `SURPRISE ME lands a real film title (${first})`);
  ok(await page.evaluate(() => document.getElementById("card").classList.contains("show")), "card is shown");
  ok(/justwatch\.com/.test(await page.getAttribute("#watchLink", "href")), "WHERE TO WATCH points at JustWatch for that film");
  // 786 of the 1138 films carry poster art; a film without it must show no broken image
  const hasPoster = await page.evaluate(t => !!FILMS.find(f => f.t === t).p, first);
  const posterSrc = (await page.getAttribute("#cardPoster", "src")) || "";
  const posterHidden = await page.evaluate(() => getComputedStyle(document.getElementById("cardPoster")).display === "none");
  ok(hasPoster ? /image\.tmdb\.org/.test(posterSrc) : (!posterSrc && posterHidden),
     hasPoster ? "poster src is set from TMDB" : "film has no poster art: no poster shown, no broken image");
  ok(((await page.textContent("#cardDesc")) || "").length > 20, "description is filled");
  ok(((await page.textContent("#cardCast")) || "").length > 5, "cast is filled");

  // A second pick lands a film too (transition must always resolve)
  await page.getByRole("button", { name: /surprise me/i }).click();
  ok(!!(await waitForFilmTitle(page, TITLES)), "a second pick resolves to a real film");

  // Filters change the count
  const countOf = async () => { const m = ((await page.textContent("#countLine")) || "").match(/(\d+) films match/); return m ? +m[1] : null; };
  await page.locator("#genres button").first().click();
  const afterGenre = await countOf();
  ok(afterGenre !== null && afterGenre > 0 && afterGenre < FILM_COUNT, `a genre chip narrows the pool (${afterGenre})`);
  await page.locator("#decades button").first().click();
  const afterDecade = await countOf();
  ok(afterDecade !== null && afterDecade <= afterGenre, `a decade chip narrows it further (${afterDecade})`);
  const pressed = await page.locator("#genres button").first().evaluate(b => b.classList.contains("active") || b.getAttribute("aria-pressed") === "true");
  ok(pressed, "the chosen genre chip shows as chosen");
  // a filtered pick obeys the filter
  const genreName = (await page.locator("#genres button").first().textContent()).trim();
  await page.getByRole("button", { name: /surprise me/i }).click();
  const filtered = await waitForFilmTitle(page, TITLES);
  const obeys = await page.evaluate(([t, g]) => { const f = FILMS.find(x => x.t === t); return !!f && f.g.includes(g) && f.y < 1980; }, [filtered, genreName]);
  ok(obeys, `a filtered pick is a ${genreName} film from the 1970s (${filtered})`);
  // unset filters again
  await page.locator("#genres button").first().click();
  await page.locator("#decades button").first().click();

  // Actor hit
  await page.fill("#actorInput", "Nicholson");
  await page.press("#actorInput", "Enter");
  await page.waitForTimeout(1200);
  ok(/First film for Jack Nicholson/.test(await page.textContent("#actorNote")), "actor search names the actor's first film");
  ok(/films feature Jack Nicholson/.test(await page.textContent("#countLine")), "count line says how many films feature them");
  ok(!!(await waitForFilmTitle(page, TITLES)), "actor search shows a real film");

  // Actor miss
  await page.fill("#actorInput", "zzqxv");
  await page.press("#actorInput", "Enter");
  await page.waitForTimeout(1200);
  ok(/No films found for "zzqxv"/.test(await page.textContent("#actorNote")), "unknown actor says no films found");
  ok(((await page.textContent("#cardTitle")) || "") === "", "…and shows no title");

  // Clear
  await page.locator(".actor-row button").last().click();
  ok((await page.inputValue("#actorInput")) === "", "clear empties the actor box");
  ok(!(await page.evaluate(() => document.getElementById("card").classList.contains("show"))), "clear hides the card");

  // ── CH 04: COMING SOON, and MY LIST (2026-12-01) ─────────────────────────
  // The listings load from the live COMING SOON data, so this part needs the network.
  await page.click("#ch4Btn");
  await page.waitForFunction(() => document.querySelectorAll("#soonList .soon-row").length > 0, null, { timeout: 15000 }).catch(() => {});
  const rows = await page.locator("#soonList .soon-row").count();
  ok(rows > 0, `CH 04 lists coming titles (${rows})`);
  ok(await page.isVisible("#soon") && !(await page.isVisible("#genres")) && !(await page.isVisible("#card")),
     "CH 04 swaps the sleeve and the film filters for the listings");
  ok(/coming up/.test(await page.textContent("#countLine")), "the count window says how many are coming up");
  ok((await page.getAttribute("#ch4Btn", "aria-pressed")) === "true", "the CH 04 key shows as chosen");
  await page.locator("#soonList .star").first().click();
  ok((await page.locator("#soonList .star").first().getAttribute("aria-pressed")) === "true", "a star saves the title");
  await page.click('[data-soon="kind"] [data-v="mine"]');
  ok((await page.locator("#soonList .soon-row").count()) === 1, "the MY LIST view shows the saved title");
  // a saved title already out joins the MY LIST shelf on CH 03 (the list is replaced
  // with one known title: the starred row above may itself be out today)
  await page.evaluate(() => {
    const item = { id: "movie|Test Released Film|", kind: "movie", title: "Test Released Film", date: "2020-01-01",
      where: "THEATERS", tag: "THEATERS", blurb: "A test film that is already out.", cast: "Ann Actor, Bob Actor" };
    localStorage.setItem("waww.mylist.v2", JSON.stringify({ [item.id]: { t: Date.now(), del: false, item } }));
  });
  await page.reload({ waitUntil: "load" });
  ok(await page.evaluate(() => document.body.classList.contains("ch4")), "a reload on #ch4 opens on CH 04");
  await page.getByRole("button", { name: /surprise me/i }).click();
  ok(!!(await waitForFilmTitle(page, TITLES)), "SURPRISE ME from CH 04 turns back to CH 03 and picks a film");
  ok(!(await page.evaluate(() => document.body.classList.contains("ch4"))), "…and the CH 03 controls are back");
  await page.click("#myListChip");
  ok(/1 on my list out now/.test(await page.textContent("#countLine")), "the MY LIST shelf counts only titles already out");
  await page.getByRole("button", { name: /surprise me/i }).click();
  ok(!!(await waitForFilmTitle(page, new Set(["Test Released Film"]))), "SURPRISE ME on MY LIST picks the released saved title");
  ok(/Ann Actor/.test(await page.textContent("#cardCast")), "its sleeve carries the saved details");
  // a film from the store goes on MY LIST from its sleeve
  await page.click('#shelf [data-shelf="store"]');
  await page.getByRole("button", { name: /surprise me/i }).click();
  const storeFilm = await waitForFilmTitle(page, TITLES);
  ok(/Add to my list/i.test(await page.textContent("#listBtn")), "the sleeve offers ADD TO MY LIST");
  await page.click("#listBtn");
  ok((await page.getAttribute("#listBtn", "aria-pressed")) === "true" && /On my list/i.test(await page.textContent("#listBtn")), `ADD TO MY LIST saves the film (${storeFilm})`);
  ok(await page.evaluate(t => myList.some(i => i.kind === "film" && i.title === t), storeFilm), "…and it is on MY LIST");
  await page.click("#myListChip");
  ok(/2 on my list out now/.test(await page.textContent("#countLine")), "a store film counts as out straight away");
  // SEE MY LIST: the whole list, from CH 03, with nothing hidden by the CH 04 filters
  await page.evaluate(() => document.querySelector('[data-soon="tag"] [data-v="REVIVAL"]').click());   // a stale TYPE filter
  await page.click("#seeListBtn");
  ok(await page.evaluate(() => document.body.classList.contains("ch4")), "SEE MY LIST opens the list (on CH 04)");
  ok((await page.locator("#soonList .soon-row").count()) === 2, "…showing every saved title, filters or not");
  ok(/my list/i.test(await page.textContent(".soon-title")) && /2 on my list/.test(await page.textContent("#countLine")), "…under a MY LIST heading with its count");
  ok(await page.evaluate(() => location.hash === "#mylist"), "…at #mylist");
  ok(/2 saved · 2 out now/.test(await page.textContent("#soonAsof")), "…with how many are saved and out");
  await page.click('[data-soon="kind"] [data-v="all"]');
  ok(/Updated/.test(await page.textContent("#soonAsof")) && /coming soon/i.test(await page.textContent(".soon-title")), "ALL puts the listings heading back");
  ok(await page.evaluate(() => location.hash === "#ch4"), "…at #ch4");
  await page.click('[data-soon="kind"] [data-v="mine"]');
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => document.querySelectorAll("#soonList .soon-row").length === 2, null, { timeout: 5000 }).catch(() => {});
  ok((await page.locator("#soonList .soon-row").count()) === 2, "a reload on #mylist opens straight on the list");
  await page.waitForLoadState("networkidle").catch(() => {});   // the reload's list + sync calls settle before the lists below are faked
  // WATCHED: a tick keeps the title, moves it under WATCHED, and takes it out of SURPRISE ME's pool
  await page.locator("#soonList [data-watch]").first().click();
  ok((await page.locator('#soonList [data-watch][aria-pressed="true"]').count()) === 1, "a WATCHED tick marks one saved title");
  ok((await page.locator("#soonList .soon-row").count()) === 2, "…which stays on the list");
  ok(/watched/i.test(await page.locator("#soonList .soon-week").last().textContent()), "…under a WATCHED heading at the bottom");
  ok(await page.evaluate(() => myList.filter(i => i.watched).length === 1), "…with the day it was watched saved (it syncs with the list)");
  ok(/1 watched/.test(await page.textContent("#soonAsof")), "the list says how many are watched");
  ok(/1 out/.test(await page.textContent("#myListChip")), "SURPRISE ME's MY LIST shelf drops the watched title");
  await page.locator('#soonList [data-watch][aria-pressed="true"]').click();
  ok((await page.locator('#soonList [data-watch][aria-pressed="true"]').count()) === 0 && /2 out/.test(await page.textContent("#myListChip")), "untick puts it back to watch");
  await page.evaluate(() => document.querySelector('[data-soon="tag"] [data-v="REVIVAL"]').click());
  await page.click("#ch3Btn");
  ok(!(await page.locator(".rewind").count()), "no BE KIND REWIND sticker over the summary");
  await page.click('#shelf [data-shelf="store"]');
  ok(/films match/.test(await page.textContent("#countLine")), "WHOLE STORE puts the library back");
  ok(/Max's list/.test(await page.textContent("#syncStatus")), "every device starts on Max's list, no code to type");
  ok((await page.locator("#syncLists [data-list-add]").count()) === 1, "an Add new list option sits under the lists");
  ok(!(await page.isVisible("#syncDeleteBtn")), "Max's list has no delete key");
  // another list (cached, as if made on another device): it can be deleted, with a second tap
  await page.evaluate(() => { lists = [{ id: "max", name: "Max's list" }, { id: "test-night", name: "Test night" }]; showSync(); });
  await page.click('#syncLists [data-list="test-night"]');
  ok(await page.isVisible("#syncDeleteBtn") && /Delete Test night/.test(await page.textContent("#syncDeleteBtn")), "another list shows DELETE with its name");
  await page.click("#syncDeleteBtn");
  ok(/Tap again to delete Test night/.test(await page.textContent("#syncDeleteBtn")), "the first tap only arms it");
  await page.evaluate(() => listGone("test-night", "is deleted"));   // what the second tap does once the service says yes
  ok(await page.evaluate(() => sync.list === "max" && !lists.some(l => l.id === "test-night")), "deleting moves this device back to Max's list");
  // (from 127.0.0.1 the sync service refuses the origin, so this test never touches the real list)
  await page.evaluate(() => { localStorage.removeItem("waww.mylist.v2"); localStorage.removeItem("waww.mylist"); });

  ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
  await ctx.close();

  // ── phone ──────────────────────────────────────────────────────────────
  console.log("phone 375x812");
  const pctx = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await pctx.newPage();
  const perr = [];
  p.on("pageerror", e => perr.push(String(e)));
  await p.goto(url, { waitUntil: "load" });
  ok(await p.isVisible("#genreToggle"), "genre toggle is shown on a phone");
  ok(!(await p.isVisible("#genres")), "genre list starts folded");
  await p.tap("#genreToggle");
  ok(await p.isVisible("#genres"), "tapping the toggle opens the genres");
  ok((await p.getAttribute("#genreToggle", "aria-expanded")) === "true", "toggle reports aria-expanded=true");
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(overflow <= 0, `no sideways scroll on a phone (overflow ${overflow}px)`);
  await p.getByRole("button", { name: /surprise me/i }).tap();
  ok(!!(await waitForFilmTitle(p, TITLES)), "SURPRISE ME works on a phone");
  ok(perr.length === 0, "no page errors on a phone" + (perr.length ? ": " + perr.join(" | ") : ""));
  await pctx.close();
} finally {
  await browser.close();
  srv.close();
}

console.log(failures ? `\n${failures} check(s) FAILED` : "\nall checks passed");
process.exit(failures ? 1 : 0);
