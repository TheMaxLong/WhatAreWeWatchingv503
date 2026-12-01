
// ── CH 04: COMING SOON, and MY LIST ─────────────────────────────────────────
// Inlined after app.js (same script), so it shares pick/updateCount/poolSource.
// The listings come from the COMING SOON data the Mac refreshes every morning
// (TheMaxLong/WhatsComingSoon, TVmaze + Wikipedia). A starred title is kept here,
// whole, in this browser; once its date passes it joins the MY LIST shelf that
// SURPRISE ME can pick from. The curated FILMS library is never touched.

const SOON_URL = "https://themaxlong.github.io/WhatsComingSoon/data/upcoming.json";
const LIST_KEY = "waww.mylist";
const PLATFORMS = ["NETFLIX", "PRIME VIDEO", "APPLE TV", "HULU", "DISNEY+", "HBO", "PARAMOUNT+", "PEACOCK", "THEATERS"];
const PREVIEW_MS = 12000;   // a previewed title holds the tube this long, then the listings return

const soon = { kind: "all", tag: new Set(), where: new Set(), range: 31, q: "", data: null, state: "idle" };
let currentChannel = 3;
let previewTimer = 0;

const listStore = {
  get() { try { const v = JSON.parse(localStorage.getItem(LIST_KEY)); return Array.isArray(v) ? v : []; } catch (e) { return []; } },
  set(v) { try { localStorage.setItem(LIST_KEY, JSON.stringify(v)); } catch (e) { /* not remembered, still works this visit */ } },
};
let myList = listStore.get();

const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const todayIso = () => new Date().toLocaleDateString("en-CA");
const addDaysIso = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.toLocaleDateString("en-CA"); };
const itemId = i => i.kind + "|" + i.title + "|" + (i.season == null ? "" : i.season);   // not the date: dates slip
const isOut = i => i.date <= todayIso();
const onList = i => myList.some(m => m.id === itemId(i));
const shortDate = iso => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "2-digit" }).toUpperCase();
const seasonOf = i => (i.kind === "series" && i.season > 1 && i.season < 1900 ? i.season : null);

// a title in the chooser's film shape, so the sleeve and the tube show it like any tape
function asFilm(i) {
  const s = seasonOf(i);
  const genres = i.genres ? i.genres.split(", ").filter(Boolean) : [];
  return {
    t: s ? `${i.title}: Season ${s}` : i.title,
    y: +i.date.slice(0, 4),
    d: i.director || "",
    g: [i.where, ...genres].slice(0, 3),
    cast: i.cast ? i.cast.split(", ").filter(Boolean) : [],
    desc: i.blurb || "",
    img: i.img || null,
    year: i.date.slice(0, 4),
  };
}

// ── MY LIST on CH 03: a second shelf for SURPRISE ME ─────────────────────────
const myPool = () => myList.filter(isOut).map(asFilm);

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
  const out = myList.filter(isOut).length;
  document.getElementById("myListChip").innerHTML = `My list <span class="n">· ${out} out${myList.length > out ? " / " + myList.length : ""}</span>`;
  document.getElementById("soonMineChip").innerHTML = `My list <span class="n">· ${myList.length}</span>`;
}

function toggleStar(i) {
  const id = itemId(i);
  if (myList.some(m => m.id === id)) myList = myList.filter(m => m.id !== id);
  else myList.push(Object.assign({}, i, { id }));
  listStore.set(myList);
  refreshListChips();
  if (poolSource) updateCount(false);
}

// fresh listings carry moved dates and new posters: keep saved copies current
function refreshSaved(items) {
  const byId = new Map(items.map(i => [itemId(i), i]));
  let changed = false;
  myList = myList.map(m => { const f = byId.get(m.id); if (!f) return m; changed = true; return Object.assign({}, f, { id: m.id }); });
  if (changed) listStore.set(myList);
}

// ── CH 04 listings ───────────────────────────────────────────────────────────
function loadSoon() {
  if (soon.state === "loading" || soon.state === "ready") return;
  soon.state = "loading";
  renderSoon();
  fetch(SOON_URL, { cache: "no-cache" })
    .then(r => { if (!r.ok) throw new Error("listings " + r.status); return r.json(); })
    .then(d => {
      soon.data = d; soon.state = "ready";
      refreshSaved(d.items); refreshListChips();
      const present = new Set(d.items.map(i => (i.where.startsWith("HBO") ? "HBO" : i.where)));
      document.getElementById("soonWhere").innerHTML = PLATFORMS.filter(p => present.has(p))
        .map(p => `<button class="chip" type="button" data-v="${esc(p)}" aria-pressed="false">${esc(p)}</button>`).join("");
      document.getElementById("soonAsof").textContent = "Updated " + shortDate(d.asOf) + " · through " + shortDate(d.through);
      renderSoon();
    })
    .catch(e => { console.warn(e); soon.state = "failed"; renderSoon(); });
}

function matches(i) {
  const t = soon.tag;
  const typeTags = [...t].filter(x => x !== "SCRIPTED");
  if (typeTags.length && !typeTags.some(x => x === i.tag || (x === "BIG" && i.big))) return false;
  if (t.has("SCRIPTED") && i.kind === "series" && !/Scripted|Animation/.test(i.type || "")) return false;
  if (soon.where.size && ![...soon.where].some(w => i.where === w || (w === "HBO" && i.where.startsWith("HBO")))) return false;
  if (soon.q) {
    const hay = [i.title, i.cast, i.director, i.genres, i.company, i.where, i.blurb, i.type].join(" ").toLowerCase();
    if (!soon.q.split(/\s+/).every(w => hay.includes(w))) return false;
  }
  return true;
}

function soonItems() {
  const byDate = (a, b) => a.date.localeCompare(b.date) || (b.weight || 50) - (a.weight || 50);
  if (soon.kind === "mine") return myList.filter(matches).sort(byDate);
  if (!soon.data) return [];
  const t = todayIso(), limit = addDaysIso(t, soon.range);
  return soon.data.items.filter(i => i.date >= t && i.date <= limit
    && (soon.kind === "all" || i.kind === soon.kind) && matches(i));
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
    when: i.date === todayIso() ? "TODAY" : isOut(i) ? "OUT" : shortDate(i.date),
    title: i.title + (seasonOf(i) ? " S" + i.season : ""),
    where: i.where, star: onList(i),
  })), "ready");
  if (!n) {
    list.innerHTML = `<div class="soon-empty">${mine ? "Nothing saved yet. Star a title to keep it." : "Nothing matches. Widen “When” or clear a filter."}</div>`;
    return;
  }
  let html = "", wk = null;
  shown.forEach((i, idx) => {
    const w = weekLabel(i.date);
    if (w !== wk) { html += `<h3 class="soon-week">${esc(w)}</h3>`; wk = w; }
    const d = new Date(i.date + "T12:00:00");
    const s = seasonOf(i);
    const tags = [`<span class="tag">${esc(i.where)}</span>`];
    const hot = i.tag === "REVIVAL" || i.tag === "NEW SERIES" || i.big;
    tags.push(`<span class="tag${hot ? " hot" : ""}">${esc(i.big ? "Big studio" : i.tag)}${s ? " · S" + s : ""}</span>`);
    if (mine && isOut(i)) tags.push(`<span class="tag out">Out now</span>`);
    if (i.gap) tags.push(`<span class="tag">Last aired ${esc(i.gap.lastAired)}</span>`);
    const meta = i.kind === "movie"
      ? [i.director && "Dir. " + i.director, i.cast].filter(Boolean).join(" · ")
      : [i.type, i.genres, i.rating && "★ " + i.rating].filter(Boolean).join(" · ");
    const blurb = (i.blurb || "").length > 220 ? i.blurb.slice(0, 219).replace(/\s+\S*$/, "") + "…" : (i.blurb || "");
    const star = onList(i);
    html += `<div class="soon-row">
      <div class="soon-date"><b>${d.getDate()}</b>${esc(d.toLocaleDateString("en-US", { month: "short" }))} ${esc(d.toLocaleDateString("en-US", { weekday: "short" }))}</div>
      ${i.img ? `<img class="soon-thumb" loading="lazy" alt="" src="${esc(i.img)}" onerror="this.style.visibility='hidden'">` : `<div class="soon-thumb"></div>`}
      <div>
        <button class="soon-name" type="button" data-i="${idx}" aria-label="Show ${esc(i.title)} on the TV">${esc(i.title)}</button>
        <div class="soon-tags">${tags.join("")}</div>
        ${meta ? `<div class="soon-meta">${esc(meta)}</div>` : ""}
        ${blurb ? `<p class="soon-blurb">${esc(blurb)}${i.url ? ` <a class="soon-link" href="${esc(i.url)}" target="_blank" rel="noopener">More →</a>` : ""}</p>` : ""}
      </div>
      <button class="star" type="button" data-star="${idx}" aria-pressed="${star}" aria-label="${star ? "Remove from" : "Save to"} my list">${star ? "★" : "☆"}</button>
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
  try { history.replaceState(null, "", four ? "#ch4" : location.pathname + location.search); } catch (e) { /* file:// */ }
  tv("channel", currentChannel);
  if (four) { loadSoon(); renderSoon(); }
  else updateCount(false);
}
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
// the scene script (window.TV) runs after this one: open on CH 04 once it is there
window.addEventListener("DOMContentLoaded", () => {
  if (location.hash === "#ch4") setChannel(4);
  else if (myList.length) loadSoon();   // keep saved dates current for MY LIST
});
