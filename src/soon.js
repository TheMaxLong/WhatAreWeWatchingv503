
// ── CH 04: COMING SOON, and MY LIST ─────────────────────────────────────────
// Inlined after app.js (same script), so it shares pick/updateCount/poolSource.
// The listings come from the COMING SOON data the Mac refreshes every morning
// (TheMaxLong/WhatsComingSoon, TVmaze + Wikipedia). A starred title is kept here,
// whole, in this browser; once its date passes it joins the MY LIST shelf that
// SURPRISE ME can pick from. The curated FILMS library is never touched.

const SOON_URL = "https://themaxlong.github.io/WhatsComingSoon/data/upcoming.json";
const LIST_KEY = "waww.mylist";          // v1: a plain array, read once to migrate
const ENTRY_KEY = "waww.mylist.v2";      // { id: { t, del, item } } — Max's list; other lists add ".<id>"
const SYNC_KEY = "waww.sync";            // { list, at, state }
const LISTS_KEY = "waww.lists";          // the named lists, cached for offline
// Every device is on Max's list from the start; other lists are one tap away (owner
// 2026-12-01: "Max's list… and a list below it that says add new list… no numbers…
// pretty harmless"). The app key below only keeps stray traffic off the service.
const APP_KEY = "FAG6-J5V7-AGBV";
const DEFAULT_LISTS = [{ id: "max", name: "Max's list" }];
// MY LIST sync (owner 2026-12-01: phone ↔ Mac; "out of whack sometimes… okay").
// Vercel project waww-sync, source in TheMaxLong/WhatsComingSoon sync/. Local first:
// a star saves here at once and syncs when the service answers. Calls happen on open,
// on coming back to the front, on reconnect and after a star — never on a timer
// (~10/day ≈ 300/month, free on Vercel Hobby).
const SYNC_URL = "https://waww-sync.vercel.app/api/sync";
const LISTS_URL = "https://waww-sync.vercel.app/api/lists";
const PLATFORMS = ["NETFLIX", "PRIME VIDEO", "APPLE TV", "HULU", "DISNEY+", "HBO", "PARAMOUNT+", "PEACOCK", "THEATERS"];
const PREVIEW_MS = 12000;   // a previewed title holds the tube this long, then the listings return

const soon = { kind: "all", tag: new Set(), where: new Set(), range: 31, q: "", data: null, state: "idle" };
let currentChannel = 3;
let previewTimer = 0;

const readJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* not remembered, still works this visit */ } };

let sync = readJSON(SYNC_KEY, {});
if (!sync.list) sync = { list: "max" };          // older devices (sync codes) land on Max's list
const entryKey = list => (list === "max" ? ENTRY_KEY : ENTRY_KEY + "." + list);
let entries = readJSON(entryKey(sync.list), null);
if (!entries || typeof entries !== "object") {
  entries = {};
  const now = Date.now();
  for (const i of readJSON(LIST_KEY, [])) if (i && i.id) entries[i.id] = { t: now, del: false, item: i };
  writeJSON(entryKey(sync.list), entries);
}
let myList = [];
function rebuildList() {
  myList = Object.entries(entries).filter(([, e]) => e && !e.del && e.item).map(([id, e]) => Object.assign({}, e.item, { id }));
}
function saveEntries() { writeJSON(entryKey(sync.list), entries); rebuildList(); }
rebuildList();
// same rule as the service (sync/lib/merge.js): newest t wins per id; a removal is an entry
function mergeEntries(a, b) {
  const out = Object.assign({}, a || {});
  for (const [id, e] of Object.entries(b || {})) {
    if (!e || typeof e.t !== "number") continue;
    if (!out[id] || e.t > out[id].t) out[id] = { t: e.t, del: !!e.del, item: e.del ? null : (e.item || null) };
  }
  return out;
}

const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const todayIso = () => new Date().toLocaleDateString("en-CA");
const addDaysIso = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.toLocaleDateString("en-CA"); };
// not the date: dates slip. Store films carry their year (titles repeat across remakes).
const itemId = i => i.id || (i.kind + "|" + i.title + "|" + (i.kind === "film" ? i.year : (i.season == null ? "" : i.season)));
const isOut = i => i.date <= todayIso();
const onList = i => myList.some(m => m.id === itemId(i));
const shortDate = iso => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "2-digit" }).toUpperCase();
const seasonOf = i => (i.kind === "series" && i.season > 1 && i.season < 1900 ? i.season : null);

// a title in the chooser's film shape, so the sleeve and the tube show it like any tape
function asFilm(i) {
  const s = seasonOf(i);
  const genres = i.genres ? i.genres.split(", ").filter(Boolean) : [];
  const fromStore = i.kind === "film";
  return {
    t: s ? `${i.title}: Season ${s}` : i.title,
    y: +i.date.slice(0, 4),
    d: i.director || "",
    g: fromStore ? genres : [i.where, ...genres].slice(0, 3),
    cast: i.cast ? i.cast.split(", ").filter(Boolean) : [],
    desc: i.blurb || "",
    p: i.p || null,                 // a store film's poster: resolved by the page (online or the Mac's offline copy)
    img: i.p ? null : (i.img || null),
    year: i.date.slice(0, 4),
    listId: i.id || itemId(i),
  };
}

// a film from the store as a MY LIST entry (out since its year, so it is always pickable)
const POSTER_BASE = "https://image.tmdb.org/t/p/w342";
function filmAsItem(f) {
  return {
    kind: "film", title: f.t, date: f.y + "-01-01", where: "THE STORE", tag: "FROM THE STORE",
    director: f.d || "", cast: (f.cast || []).join(", "), genres: (f.g || []).join(", "),
    blurb: f.desc || "", p: f.p || null, img: f.p ? POSTER_BASE + f.p : null, year: f.y,
  };
}

// the sleeve's ADD TO MY LIST key: follows whatever tape is showing
let sleeveFilm = null;
function sleeveItem(f) {
  if (f.listId) return myList.find(m => m.id === f.listId) || Object.assign(filmAsItem(f), { id: f.listId });
  return filmAsItem(f);
}
function refreshListBtn() {
  const btn = document.getElementById("listBtn");
  const on = !!sleeveFilm && onList(sleeveItem(sleeveFilm));
  btn.setAttribute("aria-pressed", String(on));
  btn.textContent = on ? "★ On my list" : "☆ Add to my list";
}
function onShowFilm(f) { sleeveFilm = f; refreshListBtn(); }
document.getElementById("listBtn").addEventListener("click", () => {
  if (!sleeveFilm) return;
  toggleStar(sleeveItem(sleeveFilm));
  refreshListBtn();
});

// ── MY LIST on CH 03: a second shelf for SURPRISE ME ─────────────────────────
// WATCHED (owner 2026-12-01): a saved title keeps its place and its star, gains the day it was
// watched, and leaves what is still to watch (SURPRISE ME's shelf, the counts)
const toWatch = () => myList.filter(i => !i.watched);
const myPool = () => toWatch().filter(isOut).map(asFilm);

function setShelf(mine) {
  poolSource = mine ? myPool : null;
  document.querySelectorAll("#shelf [data-shelf]").forEach(b => {
    const on = (b.dataset.shelf === "mine") === mine;
    b.classList.toggle("active", on); b.setAttribute("aria-pressed", String(on));
  });
  document.body.classList.toggle("shelf-mine", mine);
  updateCount(true);
}
document.getElementById("shelf").addEventListener("click", e => {
  const b = e.target.closest("[data-shelf]"); if (b) setShelf(b.dataset.shelf === "mine");
});

function refreshListChips() {
  const left = toWatch(), out = left.filter(isOut).length;
  document.getElementById("myListChip").innerHTML = `My list <span class="n">· ${out} out${left.length > out ? " / " + left.length : ""}</span>`;
  document.getElementById("soonMineChip").innerHTML = `My list <span class="n">· ${left.length}</span>`;
}

function toggleStar(i) {
  const id = itemId(i);
  entries[id] = onList(i)
    ? { t: Date.now(), del: true, item: null }
    : { t: Date.now(), del: false, item: Object.assign({}, i, { id }) };
  saveEntries();
  refreshListChips();
  if (poolSource) updateCount(false);
  syncSoon();
}

// fresh listings carry moved dates and new posters: keep saved copies current
// (the entry's time is left alone: this is a data refresh, not a change of mind)
function refreshSaved(items) {
  const byId = new Map(items.map(i => [itemId(i), i]));
  let changed = false;
  for (const [id, e] of Object.entries(entries)) {
    const f = byId.get(id);
    if (e && !e.del && f) { e.item = Object.assign({}, f, { id }, e.item && e.item.watched ? { watched: e.item.watched } : {}); changed = true; }
  }
  if (changed) saveEntries();
}

// ── sync ─────────────────────────────────────────────────────────────────────
let lists = readJSON(LISTS_KEY, DEFAULT_LISTS);
let syncing = false, syncAgain = false, syncTimer = 0;
function afterListChange() {
  refreshListChips();
  refreshListBtn();
  if (poolSource) updateCount(false);
  if (currentChannel === 4) renderSoon();
}
const post = (url, body) => fetch(url, {
  method: "POST", cache: "no-store",
  headers: { "Content-Type": "application/json", "X-Sync-Code": APP_KEY },
  body: JSON.stringify(body),
});
function syncSoon(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms == null ? 800 : ms); }
async function syncNow() {
  if (syncing) { syncAgain = true; return; }
  syncing = true; showSync("Syncing…");
  const list = sync.list;
  try {
    const r = await post(SYNC_URL, { list, entries });
    if (r.status === 410) { syncing = false; listGone(list, "was deleted on another device"); return; }
    if (!r.ok) throw new Error("sync " + r.status);
    const d = await r.json();
    if (list === sync.list) {          // still on the same list when the answer came back
      entries = mergeEntries(entries, d.entries); saveEntries();
      sync.state = "ok"; sync.at = Date.now();
      afterListChange();
    }
  } catch (e) { sync.state = "offline"; }
  writeJSON(SYNC_KEY, sync);
  syncing = false; showSync();
  if (syncAgain) { syncAgain = false; syncNow(); }
}
async function listsCall(body) {
  try {
    const r = await post(LISTS_URL, body || {});
    if (!r.ok) throw new Error("lists " + r.status);
    const d = await r.json();
    if (Array.isArray(d.lists) && d.lists.length) { lists = d.lists; writeJSON(LISTS_KEY, lists); }
    if (!lists.some(l => l.id === sync.list)) listGone(sync.list, "was deleted on another device");
    else showSync();
    return d;
  } catch (e) { showSync(); return null; }
}
const loadLists = add => listsCall(add ? { add } : {}).then(d => (d && d.added) || null);

// a deleted list: this device goes back to Max's list and forgets its copy
function listGone(id, why) {
  const name = (lists.find(l => l.id === id) || { name: "That list" }).name;
  lists = lists.filter(l => l.id !== id); writeJSON(LISTS_KEY, lists);
  try { localStorage.removeItem(entryKey(id)); } catch (e) { /* storage blocked */ }
  if (sync.list === id) useList("max");
  showSync(`${name} ${why}. Back on Max's list.`);
}

// DELETE LIST: two taps, so one stray tap never does it
let deleteArmed = 0;
document.getElementById("syncDeleteBtn").addEventListener("click", async () => {
  const id = sync.list;
  if (id === "max") return;
  const name = (lists.find(l => l.id === id) || { name: "this list" }).name;
  const btn = document.getElementById("syncDeleteBtn");
  if (Date.now() > deleteArmed) {
    deleteArmed = Date.now() + 4000;
    btn.textContent = `Tap again to delete ${name}`;
    btn.classList.add("armed");
    setTimeout(() => { if (Date.now() >= deleteArmed) showSync(); }, 4100);
    return;
  }
  deleteArmed = 0;
  showSync("Deleting " + name + "…");
  const d = await listsCall({ remove: id });
  if (!d || d.removed !== id) { showSync("Could not delete it. Try again when online."); return; }
  listGone(id, "is deleted");
});
function useList(id) {
  if (id === sync.list) return;
  sync = { list: id };
  writeJSON(SYNC_KEY, sync);
  entries = readJSON(entryKey(id), {}) || {};
  rebuildList(); afterListChange();
  syncNow();
}
function showSync(text) {
  const row = document.getElementById("syncLists");
  row.innerHTML = lists.map(l => `<button class="chip${l.id === sync.list ? " active" : ""}" type="button" data-list="${esc(l.id)}" aria-pressed="${l.id === sync.list}">${esc(l.name)}</button>`).join("")
    + `<button class="chip" type="button" data-list-add aria-expanded="${!document.getElementById("syncAddRow").hidden}">+ Add new list</button>`;
  const delRow = document.getElementById("syncDeleteRow");
  const current = lists.find(l => l.id === sync.list);
  delRow.hidden = sync.list === "max" || !current;
  const delBtn = document.getElementById("syncDeleteBtn");
  delBtn.classList.remove("armed");
  if (current) delBtn.textContent = `Delete ${current.name}`;
  const status = document.getElementById("syncStatus");
  if (text) { status.textContent = text; return; }
  const name = (lists.find(l => l.id === sync.list) || { name: "this list" }).name;
  const at = sync.at ? new Date(sync.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "";
  status.textContent = sync.state === "offline" ? `Offline. ${name} is saved here and syncs when the service answers.`
    : sync.state === "ok" ? `${name} · synced ${at}` : name;
}
document.getElementById("syncLists").addEventListener("click", e => {
  const add = e.target.closest("[data-list-add]");
  if (add) {
    const rowEl = document.getElementById("syncAddRow");
    rowEl.hidden = !rowEl.hidden;
    if (!rowEl.hidden) document.getElementById("syncNewName").focus();
    showSync(); return;
  }
  const b = e.target.closest("[data-list]");
  if (b) useList(b.dataset.list);
});
async function addList() {
  const input = document.getElementById("syncNewName");
  const name = input.value.trim();
  if (!name) return;
  showSync("Making " + name + "…");
  const id = await loadLists(name);
  if (!id) { showSync("Could not make the list. Try again when online."); return; }
  input.value = "";
  document.getElementById("syncAddRow").hidden = true;
  useList(id);
}
document.getElementById("syncAddBtn").addEventListener("click", addList);
document.getElementById("syncNewName").addEventListener("keydown", e => { if (e.key === "Enter") addList(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncSoon(0); });
window.addEventListener("online", () => syncSoon(0));

// ── CH 04 listings ───────────────────────────────────────────────────────────
function loadSoon() {
  if (soon.state === "loading" || soon.state === "ready") return;
  soon.state = "loading";
  renderSoon();
  fetch(SOON_URL, { cache: "no-cache" })
    .then(r => { if (!r.ok) throw new Error("listings " + r.status); return r.json(); })
    .catch(e => {
      // no connection: the Mac app carries the last listings beside the page (data/upcoming.json)
      console.warn(e);
      return fetch("data/upcoming.json").then(r => { if (!r.ok) throw new Error("no saved listings"); soon.saved = true; return r.json(); });
    })
    .then(d => {
      soon.data = d; soon.state = "ready";
      refreshSaved(d.items); refreshListChips();
      const present = new Set(d.items.map(i => (i.where.startsWith("HBO") ? "HBO" : i.where)));
      document.getElementById("soonWhere").innerHTML = PLATFORMS.filter(p => present.has(p))
        .map(p => `<button class="chip" type="button" data-v="${esc(p)}" aria-pressed="false">${esc(p)}</button>`).join("");
      soon.asofText = (soon.saved ? "Offline copy · " : "") + "Updated " + shortDate(d.asOf) + " · through " + shortDate(d.through);
      renderSoon();
    })
    .catch(e => { console.warn(e); soon.state = "failed"; renderSoon(); });
}

// FIND: every word somewhere in the title's details
function found(i) {
  if (!soon.q) return true;
  const hay = [i.title, i.cast, i.director, i.genres, i.company, i.where, i.blurb, i.type].join(" ").toLowerCase();
  return soon.q.split(/\s+/).every(w => hay.includes(w));
}
function matches(i) {
  const t = soon.tag;
  const typeTags = [...t].filter(x => x !== "SCRIPTED");
  if (typeTags.length && !typeTags.some(x => x === i.tag || (x === "BIG" && i.big))) return false;
  if (t.has("SCRIPTED") && i.kind === "series" && !/Scripted|Animation/.test(i.type || "")) return false;
  if (soon.where.size && ![...soon.where].some(w => i.where === w || (w === "HBO" && i.where.startsWith("HBO")))) return false;
  return found(i);
}

function soonItems() {
  const byDate = (a, b) => a.date.localeCompare(b.date) || (b.weight || 50) - (a.weight || 50);
  // MY LIST is everything saved: TYPE / WHERE / WHEN never hide a saved title, only FIND narrows it
  if (soon.kind === "mine") return myList.filter(found).sort((a, b) =>
    !!a.watched - !!b.watched || (a.watched ? b.watched.localeCompare(a.watched) : byDate(a, b)));
  if (!soon.data) return [];
  const t = todayIso(), limit = addDaysIso(t, soon.range);
  return soon.data.items.filter(i => i.date >= t && i.date <= limit
    && (soon.kind === "all" || i.kind === soon.kind) && matches(i));
}

function toggleWatched(i) {
  const id = itemId(i), e = entries[id];
  if (!e || e.del || !e.item) return;
  const item = Object.assign({}, e.item);
  if (item.watched) delete item.watched; else item.watched = todayIso();
  entries[id] = { t: Date.now(), del: false, item };   // a change of mind: newest wins on every device
  saveEntries();
  refreshListChips();
  if (poolSource) updateCount(false);
  syncSoon();
}

function weekLabel(iso) {
  const t = todayIso();
  if (iso < t) return "Out now";
  const monday = d => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const diff = Math.round((monday(iso) - monday(t)) / 6048e5);
  if (diff <= 0) return "This week";
  if (diff === 1) return "Next week";
  return "Week of " + monday(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

let shown = [];   // the rows on screen, in order, for the click handlers
function renderSoon() {
  if (currentChannel !== 4) return;   // CH 03 owns the count window and the tube
  const list = document.getElementById("soonList");
  const mine = soon.kind === "mine";
  document.querySelector(".soon-title").textContent = mine ? "My list" : "Coming soon";
  const asof = document.getElementById("soonAsof");
  if (mine) {
    const seen = myList.length - toWatch().length;
    asof.textContent = myList.length + " saved · " + toWatch().filter(isOut).length + " out now" + (seen ? " · " + seen + " watched" : "");
  }
  else if (soon.asofText) asof.textContent = soon.asofText;
  if (!mine && soon.state !== "ready") {
    list.innerHTML = `<div class="soon-empty">${soon.state === "failed" ? "No signal from the listings. Try again in a minute." : "Tuning in…"}</div>`;
    tv("guide", [], soon.state === "failed" ? "failed" : "loading");
    return;
  }
  shown = soonItems();
  const n = shown.length;
  document.getElementById("countLine").textContent = mine ? n + " on my list" : n + " coming up";
  tv("count", n);
  tv("guide", shown.slice(0, 60).map(i => ({
    when: mine && i.watched ? "SEEN" : i.date === todayIso() ? "TODAY" : isOut(i) ? "OUT" : shortDate(i.date),
    title: i.title + (seasonOf(i) ? " S" + i.season : ""),
    where: i.where, star: onList(i),
  })), "ready", mine ? "MY LIST" : "COMING SOON");
  if (!n) {
    list.innerHTML = `<div class="soon-empty">${mine ? (myList.length ? "Nothing on my list matches that." : "Nothing saved yet. Star a title here, or Add to my list on a tape's sleeve.") :"Nothing matches. Widen “When” or clear a filter."}</div>`;
    return;
  }
  let html = "", wk = null;
  shown.forEach((i, idx) => {
    const w = mine && i.watched ? "Watched" : weekLabel(i.date);
    if (w !== wk) { html += `<h3 class="soon-week">${esc(w)}</h3>`; wk = w; }
    const d = new Date(i.date + "T12:00:00");
    const s = seasonOf(i);
    const tags = [`<span class="tag">${esc(i.where)}</span>`];
    const hot = i.tag === "REVIVAL" || i.tag === "NEW SERIES" || i.big;
    tags.push(`<span class="tag${hot ? " hot" : ""}">${esc(i.big ? "Big studio" : i.tag)}${s ? " · S" + s : ""}</span>`);
    if (mine && i.watched) tags.push(`<span class="tag out">Watched ${esc(shortDate(i.watched))}</span>`);
    else if (mine && isOut(i)) tags.push(`<span class="tag out">Out now</span>`);
    if (i.gap) tags.push(`<span class="tag">Last aired ${esc(i.gap.lastAired)}</span>`);
    const meta = i.kind === "movie"
      ? [i.director && "Dir. " + i.director, i.cast].filter(Boolean).join(" · ")
      : [i.type, i.genres, i.rating && "★ " + i.rating].filter(Boolean).join(" · ");
    const blurb = (i.blurb || "").length > 220 ? i.blurb.slice(0, 219).replace(/\s+\S*$/, "") + "…" : (i.blurb || "");
    const star = onList(i);
    html += `<div class="soon-row">
      <div class="soon-date">${i.kind === "film" ? `<b class="yr">${esc(i.year)}</b>Store` : `<b>${d.getDate()}</b>${esc(d.toLocaleDateString("en-US", { month: "short" }))} ${esc(d.toLocaleDateString("en-US", { weekday: "short" }))}`}</div>
      ${i.img ? `<img class="soon-thumb" loading="lazy" alt="" src="${esc(i.img)}" onerror="this.style.visibility='hidden'">` : `<div class="soon-thumb"></div>`}
      <div>
        <button class="soon-name" type="button" data-i="${idx}" aria-label="Show ${esc(i.title)} on the TV">${esc(i.title)}</button>
        <div class="soon-tags">${tags.join("")}</div>
        ${meta ? `<div class="soon-meta">${esc(meta)}</div>` : ""}
        ${blurb ? `<p class="soon-blurb">${esc(blurb)}${i.url ? ` <a class="soon-link" href="${esc(i.url)}" target="_blank" rel="noopener">More →</a>` : ""}</p>` : ""}
      </div>
      <div class="row-keys">
        <button class="star" type="button" data-star="${idx}" aria-pressed="${star}" aria-label="${star ? "Remove from" : "Save to"} my list">${star ? "★" : "☆"}</button>
        ${mine ? `<button class="star watch" type="button" data-watch="${idx}" aria-pressed="${!!i.watched}" aria-label="${i.watched ? "Not watched yet: " : "Watched: "}${esc(i.title)}" title="${i.watched ? "Watched" : "Mark watched"}">✓</button>` : ""}
      </div>
    </div>`;
  });
  list.innerHTML = html;
}

// a title previewed on the tube: the poster and its date, like a promo between shows
function preview(i) {
  const s = seasonOf(i);
  tv("play", {
    t: s ? `${i.title}: Season ${s}` : i.title,
    y: (isOut(i) ? "OUT " : "") + shortDate(i.date) + " " + i.date.slice(0, 4),
    d: i.where,
    g: [i.tag, ...(i.genres ? i.genres.split(", ") : [])].slice(0, 3),
    cast: i.cast ? i.cast.split(", ") : [],
    img: i.img || null,
  }, "COMING SOON");
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => { if (currentChannel === 4) tv("idle"); }, PREVIEW_MS);
}

document.getElementById("soonList").addEventListener("click", e => {
  const watch = e.target.closest("[data-watch]");
  if (watch) { const i = shown[+watch.dataset.watch]; if (i) { toggleWatched(i); renderSoon(); } return; }
  const star = e.target.closest("[data-star]");
  if (star) {
    const i = shown[+star.dataset.star]; if (!i) return;
    toggleStar(i);
    if (soon.kind === "mine") { renderSoon(); return; }
    const on = onList(i);
    star.setAttribute("aria-pressed", String(on)); star.textContent = on ? "★" : "☆";
    star.setAttribute("aria-label", (on ? "Remove from" : "Save to") + " my list");
    renderSoon();
    return;
  }
  const name = e.target.closest("[data-i]");
  if (name) { const i = shown[+name.dataset.i]; if (i) preview(i); }
});

document.querySelectorAll(".directory [data-soon]").forEach(row => {
  const group = row.dataset.soon, multi = row.hasAttribute("data-multi");
  row.addEventListener("click", e => {
    const b = e.target.closest("button[data-v]"); if (!b) return;
    const v = b.dataset.v;
    if (multi) {
      soon[group].has(v) ? soon[group].delete(v) : soon[group].add(v);
      b.classList.toggle("active", soon[group].has(v));
      b.setAttribute("aria-pressed", String(soon[group].has(v)));
    } else {
      row.querySelectorAll("button[data-v]").forEach(x => { x.classList.toggle("active", x === b); x.setAttribute("aria-pressed", String(x === b)); });
      soon[group] = group === "range" ? +v : v;
    }
    if (group === "kind") setHash();
    renderSoon(); refreshFiltersBtn();
  });
});
// phones fold TYPE / WHERE / WHEN / FIND behind one FILTERS row, like GENRES on CH 03
function refreshFiltersBtn() {
  const btn = document.getElementById("soonFiltersBtn");
  const open = document.querySelector(".directory").classList.contains("filters-open");
  const n = soon.tag.size + soon.where.size + (soon.range !== 31 ? 1 : 0) + (soon.q ? 1 : 0);
  btn.querySelector(".label").textContent = "FILTERS" + (n ? " · " + n : "");
  btn.classList.toggle("on", n > 0); btn.classList.toggle("is-open", open);
  btn.setAttribute("aria-expanded", String(open));
}
document.getElementById("soonFiltersBtn").addEventListener("click", () => {
  document.querySelector(".directory").classList.toggle("filters-open"); refreshFiltersBtn();
});
document.getElementById("soonFind").addEventListener("input", e => { soon.q = e.target.value.trim().toLowerCase(); renderSoon(); refreshFiltersBtn(); });

// ── the channel keys ─────────────────────────────────────────────────────────
function setChannel(n) {
  currentChannel = n === 4 ? 4 : 3;
  const four = currentChannel === 4;
  document.body.classList.toggle("ch4", four);
  document.getElementById("ch3Btn").setAttribute("aria-pressed", String(!four));
  document.getElementById("ch4Btn").setAttribute("aria-pressed", String(four));
  document.getElementById("soon").hidden = !four;
  document.getElementById("card").classList.remove("show", "tuning");   // the tube and the sleeve change together
  clearTimeout(previewTimer);
  setHash();
  tv("channel", currentChannel);
  if (four) { loadSoon(); renderSoon(); }
  else updateCount(false);
}
// the address says where you are: #ch4 for the listings, #mylist for the list (a bookmark opens it)
function setHash() {
  const h = currentChannel !== 4 ? location.pathname + location.search : soon.kind === "mine" ? "#mylist" : "#ch4";
  try { history.replaceState(null, "", h); } catch (e) { /* file:// */ }
}
// SEE MY LIST: everything saved, from either channel
function showMyList() {
  if (currentChannel !== 4) setChannel(4);
  document.querySelector('.directory [data-soon="kind"] [data-v="mine"]').click();
}
document.getElementById("seeListBtn").addEventListener("click", () => {
  showMyList();
  document.getElementById("soon").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
});
document.querySelector(".channels").addEventListener("click", e => {
  const b = e.target.closest("[data-ch]"); if (!b) return;
  const n = +b.dataset.ch;
  if (n === currentChannel) { if (n === 4) { clearTimeout(previewTimer); tv("idle"); } return; }   // CH 04 again: back to the listings
  setChannel(n);
});

// SURPRISE ME always means tonight: from CH 04 it turns back to CH 03 first
const surprise = document.getElementById("surpriseBtn");
surprise.removeEventListener("click", pick);
surprise.addEventListener("click", () => {
  if (currentChannel === 4) {
    currentChannel = 3;
    document.body.classList.remove("ch4");
    document.getElementById("ch3Btn").setAttribute("aria-pressed", "true");
    document.getElementById("ch4Btn").setAttribute("aria-pressed", "false");
    document.getElementById("soon").hidden = true;
    clearTimeout(previewTimer);
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { /* file:// */ }
    tv("tune", 3);   // no snow of its own: the pick's channel change carries CH 03
  }
  pick();
});

refreshListChips();
// an old pairing link (…/#sync=CODE) just leaves the address bar: every device is on Max's list
if (location.hash.startsWith("#sync=")) {
  try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { /* file:// */ }
}
showSync();
// the scene script (window.TV) runs after this one: open on CH 04 once it is there
window.addEventListener("DOMContentLoaded", () => {
  if (location.hash === "#mylist") showMyList();
  else if (location.hash === "#ch4") setChannel(4);
  else if (myList.length) loadSoon();   // keep saved dates current for MY LIST
  syncNow();
  loadLists();
});
