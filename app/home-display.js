'use strict';
/**
 * Jiandu Home's page (documentation/DESIGN_PROJECT_HUB.md H1, H6-H7; plan documentation/PLAN_PROJECT_HUB.md H-PR2). The page decides
 * nothing: main's app/home-controller.js builds the cards, filters them, and validates every ask. This file draws what it is pushed and
 * says what was clicked.
 *
 *   cardsHtml(payload, ui) the cards (or the empty-state line), every string escaped: a folder may be named anything. Each card's
 *                          head is a band in its project's colours, its body the project's still picture (`look`, 2026-12-19 D1, D3). `ui` is the
 *                          page's own state (H-PR3): the card asking "Stop 2 sessions in viral? Stop / Cancel" (H8, no popup), the
 *                          open New lane form (a type prefix and a name), and each card's last note ("Stopped 2 sessions.")
 *   summaryText(summary)   "2 open · 1 needs you"
 *   movingCountText(n)     the Machine tab's line (#213 V1, V4, V6): "2 windows have a moving background now.", '' for no real count
 *   (start also wires the tab row, Projects and Machine, and the Machine tab's "Pause video backgrounds in every window" switch)
 *   usedText(t, now)       "used 5 min ago", '' for no time (never "0")
 *   clickTarget(el)        { action, key, lane? } for a card's button or lane, else null
 *   start(document, home)  wires the page to the preload's bridge (window.home: onModel, act); paints each band's still (loadStill)
 *
 * WRAPPED IN AN IIFE, and that is not style: a page loads its scripts as plain <script> tags sharing ONE global scope (CLAUDE.md, the
 * first trap). One name leaves it: `homeDisplay`.
 */

(function (root) {

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);
const isCount = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
const isTime = (t) => typeof t === 'number' && Number.isFinite(t) && t > 0;

const BUTTONS = {
  'open': { label: 'Open' },
  'go-to': { label: 'Go to window' },
  'close-window': { label: 'Close window', title: 'Closes the window. Its sessions keep running in the tray.' },
  'pin': { label: 'Pin', title: 'Pinned projects come first.' },
  'unpin': { label: 'Unpin' },
  'show-in-explorer': { label: 'Show in Explorer' },
  'remove': { label: 'Remove from the list', title: 'The project leaves Home. Its folder is not touched.' },
  'stop-sessions': { label: 'Stop its sessions', title: 'Stops the sessions that run with no window. It asks first.' },
  'new-lane': { label: 'New lane', title: 'A new worktree branch for this project, opened in its window.' },
};
// The New lane form's type prefixes (the worktree scripts accept these: new-worktree.ps1). The first is the default.
const PREFIXES = ['feat/', 'fix/', 'spike/', 'chore/', 'docs/', 'refactor/', 'test/'];
const HAS_PREFIX = /^(feat|fix|spike|chore|docs|refactor|test)\//;
// ONE length rule with main (app/home-controller.js MAX_BRANCH): the whole branch is at most 120, so the name box takes 120 less the
// longest type, and a name typed with its own type is checked whole (PR #265 Dexter 9, Miguel G3).
const MAX_BRANCH = 120;
const NAME_MAX = MAX_BRANCH - Math.max(...PREFIXES.map((p) => p.length));
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

function usedText(t, now) {
  if (!isTime(t) || !isTime(now)) return '';
  const min = Math.floor(Math.max(0, now - t) / 60_000);
  if (min < 1) return 'used just now';
  if (min < 60) return `used ${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `used ${h} h ago`;
  const d = Math.floor(h / 24);
  return `used ${d} day${d === 1 ? '' : 's'} ago`;
}

function stateText(c) {
  if (c.state === 'open') {
    const tabs = isCount(c.tabs) ? ` · ${c.tabs} tab${c.tabs === 1 ? '' : 's'}` : '';
    return `open${tabs}${isCount(c.needs) && c.needs > 0 ? ' · needs you' : ''}`;
  }
  if (c.state === 'windowless') {
    const n = isCount(c.sessions) ? c.sessions : 0;
    return `${n} session${n === 1 ? '' : 's'}, no window`;
  }
  return 'closed';
}

// #213 V1: the Machine tab's count line. Only a real count is said; anything else is no line (never a 0 that is not known).
function movingCountText(n) {
  if (!isCount(n)) return '';
  if (n === 0) return 'No window has a moving background now.';
  return n === 1 ? '1 window has a moving background now.' : `${n} windows have a moving background now.`;
}

function summaryText(s) {
  if (!s || typeof s !== 'object' || !isCount(s.open)) return '';
  const needs = isCount(s.needs) && s.needs > 0 ? ` · ${s.needs} ${s.needs === 1 ? 'needs' : 'need'} you` : '';
  return `${s.open} open${needs}`;
}

function buttonHtml(action) {
  const b = BUTTONS[action];
  if (!b) return '';
  return `<button data-act="${esc(action)}"${b.title ? ` title="${esc(b.title)}"` : ''}>${esc(b.label)}</button>`;
}

// The card's own question (H8: no popup) and its New lane form take the place of its buttons while they are open.
// The number is main's answer to the ask (the sessions it read and bound to the token), never the card's older count.
function confirmHtml(c, ask) {
  const n = ask && isCount(ask.count) ? ask.count : 0;
  return `<div class="confirm"><span class="question">${esc(`Stop ${plural(n, 'session')} in ${c.label}?`)}</span>`
    + '<button data-act="stop-confirm" class="danger">Stop</button><button data-act="stop-cancel">Cancel</button></div>';
}

function laneFormHtml(form) {
  const opts = PREFIXES.map((p) => `<option value="${esc(p)}"${p === form.prefix ? ' selected' : ''}>${esc(p)}</option>`).join('');
  return `<div class="lane-form"><select data-field="prefix" aria-label="Branch type">${opts}</select>`
    + `<input data-field="name" type="text" maxlength="${NAME_MAX}" spellcheck="false" placeholder="my-change" aria-label="Branch name" value="${esc(form.name)}">`
    + '<button data-act="lane-create">Create</button><button data-act="lane-cancel">Cancel</button></div>';
}

// W-PR2 (documentation/DESIGN_HOME_OPEN_AND_CLEANUP.md W4, W5): main's cleanup lines for this card, then each idle spike's question
// with Remove / Keep, naming the spike by its path. Nothing when there is nothing to say.
function cleanupHtml(c) {
  const l = c && c.cleanup && typeof c.cleanup === 'object' ? c.cleanup : null;
  if (!l) return '';
  const texts = (list) => (Array.isArray(list) ? list.filter((t) => typeof t === 'string' && t) : []);
  const removed = texts(l.removed).map((t) => `<div class="cleanup-line removed">${esc(t)}</div>`);
  const blocked = texts(l.blocked).map((t) => `<div class="cleanup-line blocked">${esc(t)}</div>`);
  const spikes = (Array.isArray(l.spikes) ? l.spikes : []).filter((x) => x && typeof x.path === 'string' && typeof x.text === 'string')
    // PR #270 Miguel Y2: while a Remove or Keep runs for it (main's `pending`), the question shows with no buttons
    .map((x) => `<div class="spike"><span class="spike-question">${esc(x.text)}</span>`
      + (x.pending === true ? ''
        : `<button data-act="spike-remove" data-lane="${esc(x.path)}" class="danger">Remove</button>`
        + `<button data-act="spike-keep" data-lane="${esc(x.path)}">Keep</button>`)
      + '</div>');
  const all = [...removed, ...blocked, ...spikes];
  return all.length === 0 ? '' : `<div class="cleanup">${all.join('')}</div>`;
}

// 2026-12-19 D1: the band across the card's head, in its project's colours (main's `look`: app/home-look.js); D3 (replacing D2's
// picture part): the band is the plain app colour, and the project's picture fills the card's BODY under its veil. A colour is drawn
// inline only when it is #rrggbb; anything else leaves Home's own (home.html's fallbacks). The picture is a file:/// URL of a known
// kind or nothing, and the card never holds it: it holds a canvas (data-still names the still) in a layer behind the body, which
// start() paints from ONE still frame that loadStill made off the DOM (PR #289 Dexter 1 and 2, Miguel Y1 and Y2). So a video never
// plays, a GIF, WebP or SVG never animates, and no media element is ever moved through the template's document (which made Chromium
// load a kept video again). The still keeps the whole frame; CSS (object-fit: cover) fits it to the body at any height, so a body that
// grows (a form, cleanup lines) needs no new still.
const HEX = /^#[0-9a-f]{6}$/i;
const hexOf = (v) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : null);
const STILL_AT = 0.1;                // the video's still frame, in seconds (a first frame is often black)
// The still is what a card body needs, not more (PR #289 Miguel Y1, G2): a body is about 330 x 160 CSS px (taller with a form), so
// the source is cropped to fill STILL_W x STILL_H (cover, centred) and never enlarged: at most 400 x 250 x 4 bytes = 400 KB a still.
const STILL_W = 400;
const STILL_H = 250;
const STILL_FALLBACK = [STILL_W, STILL_H];   // a picture with no size of its own (an SVG with only a viewBox)
const STILL_WAIT_MS = 15000;         // a still that does not come in this long is none
// A shown card's still is never dropped (Miguel Y1: Home shows 50 recents, plus the open and pinned ones). Stills whose card is not
// shown are kept up to STILL_SPARE_BYTES (about 40 stills at 400 KB), so a filter clear repaints them; past it the oldest go first.
// Each shown picture card also holds its own painted canvas, the same size as its still.
const STILL_SPARE_BYTES = 16 * 1024 * 1024;
const MAX_KEY = 2048;
const MAX_DARKNESS = 0.95;           // host/look.js MAX_DARKNESS: the veil is never fully opaque (test/home-display-band.test.js pins it)
const isDarkness = (d) => typeof d === 'number' && Number.isFinite(d) && d >= 0 && d <= MAX_DARKNESS;
const lookOfCard = (c) => (c.look && typeof c.look === 'object' && !Array.isArray(c.look) ? c.look : {});

// { kind, url, key } or null. `key` names the still: main's path + mtime + size, so a changed file is a new still; else the URL.
function cardPicture(look) {
  const p = look.picture;
  if (!p || typeof p !== 'object' || (p.kind !== 'image' && p.kind !== 'video') || typeof p.url !== 'string' || !/^file:\/\/\//.test(p.url)) return null;
  const key = typeof p.key === 'string' && p.key !== '' && p.key.length <= MAX_KEY ? p.key : p.url;
  return { kind: p.kind, url: p.url, key };
}

// Where a sw x sh source goes into its still: the centred part of it (sx, sy, sw, sh) that fills a STILL_W x STILL_H box at the same
// scale (cover), and the still's size (w, h). A source smaller than the box is taken whole, never enlarged.
function stillBox(sw, sh) {
  const scale = Math.min(1, Math.max(STILL_W / sw, STILL_H / sh));
  const w = Math.max(1, Math.round(Math.min(STILL_W, sw * scale)));
  const h = Math.max(1, Math.round(Math.min(STILL_H, sh * scale)));
  const cw = Math.min(sw, w / scale);
  const ch = Math.min(sh, h / scale);
  return { sx: (sw - cw) / 2, sy: (sh - ch) / 2, sw: cw, sh: ch, w, h };
}

// ONE still of a picture or a video, made off the DOM: an <img> or a muted <video> that is never attached, its stillBox part drawn
// into a canvas of the still's size, then the media let go (src removed; a video's load() with no src frees its decoder) and every listener
// removed. Resolves the canvas, or null on an error, a missing 2D context, or no answer in `timeoutMs`. A video is drawn once its seek
// to STILL_AT lands; a picture at its load, so an animated one gives its first frame. `onLoadStart` counts a video's loadstart events.
function loadStill(doc, pic, { onLoadStart = () => {}, timeoutMs = STILL_WAIT_MS } = {}) {
  return new Promise((resolve) => {
    const video = pic.kind === 'video';
    const m = doc.createElement(video ? 'video' : 'img');
    const on = [];
    const listen = (type, fn) => { m.addEventListener(type, fn); on.push([type, fn]); };
    let done = false;
    let timer = null;
    const finish = (draw) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      let still = null;
      if (draw) {
        const w = video ? m.videoWidth : m.naturalWidth || STILL_FALLBACK[0];
        const h = video ? m.videoHeight : m.naturalHeight || STILL_FALLBACK[1];
        if (w > 0 && h > 0) {
          const box = stillBox(w, h);
          const canvas = doc.createElement('canvas');
          canvas.width = box.w;
          canvas.height = box.h;
          let ctx = null;
          try { ctx = canvas.getContext('2d'); } catch { ctx = null; }
          if (ctx) {
            try { ctx.drawImage(m, box.sx, box.sy, box.sw, box.sh, 0, 0, box.w, box.h); still = canvas; } catch { still = null; }
          }
        }
      }
      for (const [type, fn] of on) m.removeEventListener(type, fn);
      m.removeAttribute('src');
      if (video) { try { m.load(); } catch { /* let go all the same */ } }
      resolve(still);
    };
    timer = setTimeout(() => finish(false), timeoutMs);
    listen('error', () => finish(false));
    if (video) {
      m.muted = true;
      m.setAttribute('preload', 'auto');
      listen('loadstart', () => onLoadStart());
      listen('loadeddata', () => { m.currentTime = STILL_AT; });
      listen('seeked', () => finish(true));
    } else {
      listen('load', () => finish(true));
    }
    m.src = pic.url;
  });
}

function bandHtml(c) {
  const look = lookOfCard(c);
  const vars = [['--band-bg', hexOf(look.bg)], ['--band-text', hexOf(look.text)], ['--band-accent', hexOf(look.accent)]]
    .filter(([, v]) => v !== null).map(([k, v]) => `${k}:${v}`);
  return `<div class="band"${vars.length ? ` style="${vars.join(';')}"` : ''}>`
    + `<div class="head"><span class="pin-mark" aria-hidden="true"></span><span class="label">${esc(c.label)}</span></div></div>`;
}

// Miguel Y2 (D3 review): a picture card's status colours (open, needs you, danger, the question, a cleanup line) must read on its
// veil. HOME_STATUS is home.html's own palette (test/home-display-band.test.js pins the copy). Each is checked against the veil colour
// (the app colour mixed a quarter into black, or into white for a light look: the worst case of the veil over the picture) and, if it
// is under 4.5:1, pushed toward the project's text colour, then toward black or white, only as far as it needs.
const HOME_STATUS = { ok: '#5fb07a', accent: '#d08c4a', bad: '#cc5f5f', bg: '#11131a' };
const MIN_CONTRAST = 4.5;
const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hexFrom = (rgb) => `#${rgb.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('')}`;
const mixHex = (a, b, t) => { const x = rgbOf(a); const y = rgbOf(b); return hexFrom(x.map((c, i) => c + (y[i] - c) * t)); };
const channel = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = (h) => { const [r, g, b] = rgbOf(h).map(channel); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
const veilColour = (bg, light) => mixHex(bg, light ? '#ffffff' : '#000000', 0.75);
function readableOn(veil, base, text) {
  const extreme = contrast('#000000', veil) > contrast('#ffffff', veil) ? '#000000' : '#ffffff';
  for (const [from, to] of [[base, text || extreme], [text || extreme, extreme]]) {
    for (let i = 0; i <= 20; i++) {
      const c = mixHex(from, to, i / 20);
      if (contrast(c, veil) >= MIN_CONTRAST) return c;
    }
  }
  return extreme;
}

// D3: a picture card's own part of the card element: its classes (has-pic; pic-light for a light look's white veil), its inline
// body colours (--card-bg for the veil and the buttons, --card-text for the words: Q7, --card-dark the veil's strength), and the
// still's layer, which goes right after the band. A card with no picture: nothing (Home's dark body: Q8).
function cardPic(c) {
  const look = lookOfCard(c);
  const pic = cardPicture(look);
  if (!pic) return { cls: '', style: '', layer: '' };
  const vars = [['--card-bg', hexOf(look.bg)], ['--card-text', hexOf(look.text)]].filter(([, v]) => v !== null).map(([k, v]) => `${k}:${v}`);
  if (isDarkness(look.darkness)) vars.push(`--card-dark:${look.darkness}`);
  const veil = veilColour(hexOf(look.bg) || HOME_STATUS.bg, look.light === true);
  for (const k of ['ok', 'accent', 'bad']) vars.push(`--card-${k}:${readableOn(veil, HOME_STATUS[k], hexOf(look.text))}`);
  return {
    cls: ` has-pic${look.light === true ? ' pic-light' : ''}`,
    style: vars.length ? ` style="${vars.join(';')}"` : '',
    layer: `<div class="card-pic" aria-hidden="true"><canvas class="still" data-still="${esc(pic.key)}"></canvas></div>`,
  };
}

function cardHtml(c, now, ui) {
  const u = ui && typeof ui === 'object' ? ui : {};
  const needs = isCount(c.needs) && c.needs > 0;
  const cls = `card ${esc(c.state)}${needs ? ' needs' : ''}${c.pinned === true ? ' pinned' : ''}`;
  const lanes = Array.isArray(c.lanes) && c.lanes.length
    ? `<div class="lanes">${c.lanes.map((l) => `<button data-act="lane" data-lane="${esc(l.path)}" class="lane${l.needs === true ? ' needs' : ''}" title="${esc(l.path)}">${esc(l.label)}</button>`).join('')}</div>`
    : '';
  const used = usedText(c.lastUsed, now);
  const pic = cardPic(c);
  return `<div class="${cls}${pic.cls}" data-key="${esc(c.key)}"${pic.style}>`
    + bandHtml(c)
    + pic.layer
    + `<div class="root">${esc(c.root)}</div>`
    + `<div class="status"><span class="state">${esc(stateText(c))}</span>${used ? `<span class="used">${esc(used)}</span>` : ''}</div>`
    + lanes
    + cleanupHtml(c)
    + below(c, u)
    + (u.notes && typeof u.notes[c.key] === 'string' ? `<div class="card-note" role="status">${esc(u.notes[c.key])}</div>` : '')
    + '</div>';
}

function below(c, u) {
  const acts = Array.isArray(c.actions) ? c.actions : [];
  if (u.confirm && u.confirm.key === c.key && acts.includes('stop-sessions')) return confirmHtml(c, u.confirm);
  const form = u.forms && Object.prototype.hasOwnProperty.call(u.forms, c.key) ? u.forms[c.key] : null;
  if (form && acts.includes('new-lane')) return laneFormHtml(form);
  return `<div class="actions">${acts.map(buttonHtml).join('')}</div>`;
}

// O1 (documentation/DESIGN_HOME_OPEN_AND_CLEANUP.md): the live cards in "Open now" on top, every other card in "Other projects". The
// order inside each is main's (the order of entry, then H7); a section with no card is hidden. A card with no section is an Other project.
const SECTIONS = [{ id: 'open', label: 'Open now' }, { id: 'other', label: 'Other projects' }];
const sectionOf = (c) => (c && c.section === 'open' ? 'open' : 'other');
const headText = (s, n) => `${s.label} · ${n}`;
// ONE rule for a section, first paint and every push: always drawn, hidden with no card (PR #269 Miguel G2); a region named by its
// head (G4)
const sectionShell = (s, n, inner) => `<section class="section" data-section="${s.id}" aria-labelledby="home-head-${s.id}"${n === 0 ? ' hidden' : ''}>`
  + `<h2 class="section-head" id="home-head-${s.id}">${esc(headText(s, n))}</h2><div class="grid">${inner}</div></section>`;

/** The cards; `ui` is the page's own state: { confirm: { key, token, count }, forms: { key: { prefix, name } }, notes: { key: text } }. */
function cardsHtml(p, ui) {
  const payload = p && typeof p === 'object' ? p : {};
  if (typeof payload.empty === 'string' && payload.empty) return `<div class="empty">${esc(payload.empty)}</div>`;
  const cards = Array.isArray(payload.cards) ? payload.cards : [];
  return SECTIONS.map((s) => {
    const list = cards.filter((c) => sectionOf(c) === s.id);
    return sectionShell(s, list.length, list.map((c) => cardHtml(c, payload.now, ui)).join(''));
  }).join('');
}

/** What the card says once main answered a stop (H8). */
function stopNote(r, asked) {
  if (r && r.ok === true && isCount(r.stopped)) return `Stopped ${plural(r.stopped, 'session')}.`;
  const why = r && typeof r.error === 'string' && r.error ? r.error.replace(/\.+$/, '') : 'no answer';
  if (r && isCount(r.stopped) && r.stopped > 0) return `Stopped ${r.stopped} of ${plural(Math.max(asked, r.stopped + (isCount(r.kept) ? r.kept : 0)), 'session')}. ${why}.`;
  return `The sessions were not stopped: ${why}.`;
}

function clickTarget(el) {
  if (!el || typeof el.closest !== 'function') return null;
  const btn = el.closest('[data-act]');
  const card = btn ? btn.closest('[data-key]') : null;
  if (!btn || !card) return null;
  const action = btn.getAttribute('data-act');
  const key = card.getAttribute('data-key');
  if (!action || !key) return null;
  return action === 'lane' || action === 'spike-remove' || action === 'spike-keep' ? { action, key, lane: btn.getAttribute('data-lane') } : { action, key };
}

// What a record edit says when main refused it (PR #263 Miguel Y3): "<name> was not removed: <main's reason>."
const NOT_DONE = { 'remove': 'removed', 'pin': 'pinned', 'unpin': 'unpinned' };

function start(doc, home, { loadStill: makeStill = loadStill } = {}) {
  let last = null;
  let first = true;
  const cards = doc.getElementById('cards');
  const summary = doc.getElementById('summary');
  const notice = doc.getElementById('notice');
  const box = doc.getElementById('filter');
  // The page's own state, drawn into every render so a push never drops it: the card asking to stop (H8), the open New lane form
  // with what was typed, and each card's last note.
  const ui = { confirm: null, forms: {}, notes: {} };
  // The stills, by key (PR #289 Dexter 1): each picture is decoded ONCE, then a push, a filter or a filter clear paints its canvas
  // from here. `decodes` and `loadstarts` count per key for the probe (verify/probe-home.js reads them off each canvas).
  const stills = new Map();          // key -> { done, still, bytes }, oldest use first
  let shownKeys = new Set();         // the stills the cards on screen want: never dropped
  const decodes = new Map();         // key -> stills made (1 is right; never dropped, so a reload would show)
  const loadstarts = new Map();      // key -> a video's loadstart events
  const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);
  function want(pic) {
    const had = stills.get(pic.key);
    if (had) { stills.delete(pic.key); stills.set(pic.key, had); return; }   // its use is the newest
    const entry = { done: false, still: null, bytes: 0 };
    stills.set(pic.key, entry);
    bump(decodes, pic.key);
    Promise.resolve(makeStill(doc, pic, { onLoadStart: () => bump(loadstarts, pic.key) })).then((v) => v, () => null).then((still) => {
      entry.done = true;
      entry.still = still || null;
      entry.bytes = entry.still ? entry.still.width * entry.still.height * 4 : 0;
      paint();
    });
  }
  // every canvas not painted yet whose still is done: drawn from the still at the still's own size (CSS cover fits it to the body),
  // or, with none, its card left Home's dark body (no veil over nothing)
  function paint() {
    for (const cv of cards.querySelectorAll('.card-pic canvas.still:not([data-painted])')) {
      const key = cv.getAttribute('data-still');
      const entry = stills.get(key);
      if (!entry || !entry.done) continue;
      cv.setAttribute('data-decodes', String(decodes.get(key) || 0));
      cv.setAttribute('data-loadstarts', String(loadstarts.get(key) || 0));
      let ctx = null;
      try { ctx = entry.still ? cv.getContext('2d') : null; } catch { ctx = null; }
      if (ctx) {
        cv.width = entry.still.width;
        cv.height = entry.still.height;
        try { ctx.drawImage(entry.still, 0, 0); } catch { /* left blank under the veil */ }
        cv.setAttribute('data-painted', '1');
      } else {
        cv.setAttribute('data-painted', 'none');
        const c = cv.closest('.card');
        if (c) c.classList.remove('has-pic');
      }
    }
    dropSpare();
  }
  // Miguel Y1: only stills no shown card wants are dropped, the oldest use first, past STILL_SPARE_BYTES. The kept bytes go on #cards
  // (data-still-bytes) for the memory probe (verify/probe-home-memory.js).
  function dropSpare() {
    let spare = 0;
    for (const [key, e] of stills) if (!shownKeys.has(key)) spare += e.bytes;
    for (const [key, e] of [...stills]) {
      if (spare <= STILL_SPARE_BYTES) break;
      if (shownKeys.has(key) || !e.done) continue;
      stills.delete(key);
      spare -= e.bytes;
    }
    let total = 0;
    for (const e of stills.values()) total += e.bytes;
    cards.setAttribute('data-still-bytes', String(total));
  }
  const shownCards = () => (last && Array.isArray(last.cards) && !(typeof last.empty === 'string' && last.empty) ? last.cards : []);
  const cardOf = (key) => shownCards().find((x) => x.key === key) || null;
  const offers = (key, action) => { const c = cardOf(key); return !!c && Array.isArray(c.actions) && c.actions.includes(action); };
  const nodeOf = (key) => [...cards.querySelectorAll('.card')].find((n) => n.getAttribute('data-key') === key) || null;

  // A question or a form whose card lost the action is dropped, so it never comes back by itself (PR #265 Dexter 7, Miguel G4).
  function prune() {
    if (ui.confirm && !offers(ui.confirm.key, 'stop-sessions')) ui.confirm = null;
    for (const key of Object.keys(ui.forms)) if (!offers(key, 'new-lane')) delete ui.forms[key];
  }

  // Each card is drawn on its own, in its section's grid (O1). A card whose New lane form is open keeps its element (the form, its
  // focus, its caret: Miguel Y2), also when it moves to the other section, either way (PR #269 Miguel R1); only its status line and its
  // note follow the push. The other cards are drawn fresh. The old nodes are looked up ONCE, before any grid is placed (a node map
  // by key: R1, and no querySelectorAll per card, G3), and a grid drops only the nodes no grid wants.
  function render() {
    prune();
    const list = shownCards();
    const pics = list.map((c) => cardPicture(lookOfCard(c))).filter((pic) => pic !== null);
    shownKeys = new Set(pics.map((pic) => pic.key));
    for (const pic of pics) want(pic);
    dropSpare();
    if (list.length === 0) { cards.innerHTML = cardsHtml(last, ui); return; }
    if (!cards.querySelector('[data-section]')) cards.innerHTML = SECTIONS.map((s) => sectionShell(s, 0, '')).join('');
    const olds = new Map([...cards.querySelectorAll('.card')].map((n) => [n.getAttribute('data-key'), n]));
    // a node that moves between grids is taken out and put back: a real browser drops its focus, so the focus and caret come back
    const focused = doc.activeElement;
    const caret = focused && typeof focused.selectionStart === 'number' ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection] : null;
    const tpl = doc.createElement('template');
    const placed = SECTIONS.map((s) => {
      const section = cards.querySelector(`[data-section="${s.id}"]`);
      const items = list.filter((c) => sectionOf(c) === s.id);
      section.hidden = items.length === 0;
      section.querySelector('.section-head').textContent = headText(s, items.length);
      const grid = section.querySelector('.grid');
      return { grid, wanted: place(grid, items, tpl, olds) };
    });
    const keep = new Set(placed.flatMap((x) => x.wanted));
    for (const { grid } of placed) for (const n of [...grid.children]) if (!keep.has(n)) n.remove();
    paint();
    if (focused && focused !== doc.activeElement && focused.isConnected && cards.contains(focused)) {
      focused.focus();
      if (caret) { try { focused.setSelectionRange(caret[0], caret[1], caret[2] || 'none'); } catch { /* not a text field */ } }
    }
  }
  function place(grid, items, tpl, olds) {
    const wanted = items.map((c) => {
      const old = olds.get(c.key) || null;
      tpl.innerHTML = cardHtml(c, last.now, ui);
      const fresh = tpl.content.firstElementChild;
      if (old && ui.forms[c.key] && old.querySelector('.lane-form')) {
        // a part new to the kept card goes where a fresh render puts it: before `before` when that is there (PR #270 Miguel G7)
        const swap = (sel, before) => {
          const a = old.querySelector(sel);
          const b = fresh.querySelector(sel);
          const at = before ? old.querySelector(before) : null;
          if (a && b) a.replaceWith(b); else if (a) a.remove(); else if (b && at) at.before(b); else if (b) old.appendChild(b);
        };
        swap('.band');
        swap('.card-pic', '.root');           // D3: a fresh layer, painted from the kept still (never a new decode)
        swap('.status');
        swap('.cleanup', '.lane-form');
        swap('.card-note');
        old.className = fresh.className;
        if (fresh.hasAttribute('style')) old.setAttribute('style', fresh.getAttribute('style')); else old.removeAttribute('style');
        return old;
      }
      return fresh;
    });
    wanted.forEach((node, i) => { if (grid.children[i] !== node) grid.insertBefore(node, grid.children[i] || null); });
    return wanted;
  }
  const focusName = (key) => { const n = nodeOf(key); const input = n && n.querySelector('input[data-field="name"]'); if (input) input.focus(); };
  // #213 V1: the tab row (Projects, the default; Machine) and the Machine tab's switch. Which tab shows is the page's own; the switch
  // shows main's state, asks main, and is put back to main's state when main says no. One ask at a time; a push that lands while one
  // is out does not move the switch under the click.
  const tabs = [...doc.querySelectorAll('#tabs [role="tab"]')];
  function showTab(id) {
    for (const t of tabs) {
      const on = t.getAttribute('data-tab') === id;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      const panel = doc.getElementById(t.getAttribute('aria-controls'));
      if (panel) panel.hidden = !on;
    }
    if (doc.body) doc.body.setAttribute('data-tab', id);
  }
  for (const t of tabs) t.addEventListener('click', () => showTab(t.getAttribute('data-tab')));
  const tabRow = doc.getElementById('tabs');
  if (tabRow) {
    // the WAI-ARIA tab row keys: the arrows move (and wrap), Home and End go to the first and the last tab (Miguel G5)
    tabRow.addEventListener('keydown', (e) => {
      const at = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
      const to = { ArrowRight: at + 1, ArrowLeft: at + tabs.length - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (typeof to !== 'number') return;
      const next = tabs[to % tabs.length];
      if (!next) return;
      e.preventDefault();
      showTab(next.getAttribute('data-tab'));
      next.focus();
    });
  }
  const pauseSwitch = doc.getElementById('pause-videos');
  const countLine = doc.getElementById('moving-count');
  const machineNote = doc.getElementById('machine-note');
  let machine = null;            // main's last word: { videosPaused, movingWindows } or null
  let asking = false;
  function paintMachine() {
    if (countLine) {
      const text = movingCountText(machine && machine.movingWindows);
      countLine.textContent = text;
      countLine.hidden = !text;
    }
    if (!pauseSwitch || asking) return;
    pauseSwitch.disabled = machine === null;
    pauseSwitch.checked = !!machine && machine.videosPaused === true;
  }
  if (pauseSwitch) {
    pauseSwitch.addEventListener('change', () => {
      if (asking) return;
      const on = pauseSwitch.checked === true;
      asking = true;
      pauseSwitch.disabled = true;
      if (machineNote) machineNote.textContent = '';
      Promise.resolve(home.act({ action: 'videos-paused', on })).then((r) => r, () => null).then((r) => {
        asking = false;
        if (r && r.ok === true) { pauseSwitch.disabled = false; return; }
        if (machineNote) machineNote.textContent = `The pause was not set: ${r && typeof r.error === 'string' && r.error ? r.error : 'no answer'}.`;
        paintMachine();
      });
    });
  }

  home.onModel((p) => {
    last = p;
    render();
    machine = p && p.machine && typeof p.machine === 'object' ? p.machine : null;
    paintMachine();
    summary.textContent = summaryText(p && p.summary);
    // the first payload sets the box to main's filter, so the two agree (PR #263 Dexter 1); a later one never fights the typing
    if (first) { first = false; if (p && typeof p.filter === 'string') box.value = p.filter; }
  });

  // H8, the first click: main reads the card's sessions now and answers how many, with the token the second click must carry
  function askStop(key) {
    ui.confirm = null;
    delete ui.forms[key];
    delete ui.notes[key];
    render();
    Promise.resolve(home.act({ action: 'stop-ask', key })).then((r) => r, () => null).then((r) => {
      if (r && r.ok === true && typeof r.token === 'string' && isCount(r.count)) ui.confirm = { key, token: r.token, count: r.count };
      else ui.notes[key] = stopNote(r, 0);
      render();
    });
  }

  function stopConfirmed(key) {
    const ask = ui.confirm && ui.confirm.key === key ? ui.confirm : null;
    if (!ask) return;
    ui.confirm = null;
    ui.notes[key] = `Stopping ${plural(ask.count, 'session')}…`;
    render();
    // the second click: it carries the question's token, and main stops only the sessions that question named
    Promise.resolve(home.act({ action: 'stop-sessions', key, token: ask.token }))
      .then((r) => stopNote(r, ask.count), () => stopNote(null, ask.count))
      .then((text) => { ui.notes[key] = text; render(); });
  }

  function createLane(key) {
    const f = ui.forms[key];
    if (!f) return;
    const typed = f.name.trim();
    const branch = HAS_PREFIX.test(typed) ? typed : `${f.prefix}${typed}`;
    // refused here, before anything opens, with the reason main would give (PR #265 Dexter 4, 9, Miguel G3)
    const refused = !typed || /\/$/.test(branch) ? 'Type a name after the branch type.'
      : branch.length > MAX_BRANCH ? `A branch name is at most ${MAX_BRANCH} characters.` : null;
    if (refused) { ui.notes[key] = refused; render(); focusName(key); return; }
    delete ui.forms[key];
    ui.notes[key] = `Creating ${branch}… Its window shows the progress.`;
    render();
    Promise.resolve(home.act({ action: 'new-lane', key, branch })).then((r) => r, () => null).then((r) => {
      const made = typeof (r && r.branch) === 'string' && r.branch ? r.branch : branch;
      const why = r && typeof r.error === 'string' && r.error ? r.error : 'no answer';
      if (r && r.ok === true) {
        ui.notes[key] = `${made} opened in its window.`;
      } else if (r && r.made === true) {
        ui.notes[key] = `${made} opened in its window, but ${why.replace(/\.+$/, '')}.`;   // made: no form to fix (Miguel G6)
      } else {
        ui.notes[key] = `The lane was not made: ${why}`;
        // back on THIS card only, with what was typed, so it can be fixed (Dexter 8); a form opened again meanwhile wins
        if (!ui.forms[key]) ui.forms[key] = { prefix: f.prefix, name: f.name };
      }
      render();
    });
  }

  // the card's own controls: they change the page's state and ask main nothing until Stop or Create
  function pageAct(t, c) {
    switch (t.action) {
      case 'stop-sessions': askStop(t.key); return true;
      case 'stop-cancel': ui.confirm = null; render(); return true;
      case 'stop-confirm': stopConfirmed(t.key); return true;
      case 'new-lane':
        ui.forms[t.key] = { prefix: PREFIXES[0], name: '' };
        if (ui.confirm && ui.confirm.key === t.key) ui.confirm = null;
        delete ui.notes[t.key];
        render();
        focusName(t.key);
        return true;
      case 'lane-cancel': delete ui.forms[t.key]; render(); return true;
      case 'lane-create': createLane(t.key); return true;
      default: return false;
    }
  }

  // the form a field belongs to: its card's (Dexter 8)
  const formFor = (el) => {
    const card = el && typeof el.closest === 'function' ? el.closest('[data-key]') : null;
    const key = card ? card.getAttribute('data-key') : null;
    return key && ui.forms[key] ? { key, form: ui.forms[key] } : null;
  };
  const fieldEvent = (e) => {
    const field = e.target && e.target.getAttribute ? e.target.getAttribute('data-field') : null;
    const f = formFor(e.target);
    if (!f || (field !== 'prefix' && field !== 'name')) return;
    f.form[field] = String(e.target.value);
  };
  cards.addEventListener('input', fieldEvent);
  cards.addEventListener('change', fieldEvent);
  cards.addEventListener('keydown', (e) => {
    if (!e.target || !e.target.getAttribute || e.target.getAttribute('data-field') !== 'name') return;
    const f = formFor(e.target);
    if (!f) return;
    if (e.key === 'Enter') { e.preventDefault(); f.form.name = String(e.target.value); createLane(f.key); }
    else if (e.key === 'Escape') { e.preventDefault(); delete ui.forms[f.key]; render(); }
  });

  cards.addEventListener('click', (e) => {
    const t = clickTarget(e.target);
    if (!t) return;
    const c = last && Array.isArray(last.cards) ? last.cards.find((x) => x.key === t.key) : null;
    if (pageAct(t, c)) return;
    const name = c ? c.label : 'The project';
    notice.textContent = '';
    if (t.action === 'spike-remove' || t.action === 'spike-keep') {
      // W-PR2: main checks again and answers; a refusal is said on the card, word for word
      const offer = c && c.cleanup && Array.isArray(c.cleanup.spikes) ? c.cleanup.spikes.find((x) => x && x.path === t.lane) : null;
      const branch = offer && typeof offer.branch === 'string' ? offer.branch : 'The spike';
      delete ui.notes[t.key];
      Promise.resolve(home.act(t)).then((r) => r, () => null).then((r) => {
        if (r && r.ok === true) return;
        const why = r && typeof r.error === 'string' && r.error ? r.error.replace(/\.+$/, '') : 'no answer';
        ui.notes[t.key] = `${branch} was not ${t.action === 'spike-remove' ? 'removed' : 'kept'}: ${why}.`;
        render();
      });
      return;
    }
    // said from main's answer, never before it (PR #263 Miguel Y3): act is an invoke
    Promise.resolve(home.act(t)).then((r) => {
      if (r && r.ok === true) {
        if (t.action === 'remove') notice.textContent = `${name} removed from the list. Its folder is not touched.`;
      } else if (NOT_DONE[t.action]) {
        notice.textContent = `${name} was not ${NOT_DONE[t.action]}: ${r && typeof r.error === 'string' ? r.error : 'no answer'}.`;
      }
    }, () => { if (NOT_DONE[t.action]) notice.textContent = `${name} was not ${NOT_DONE[t.action]}: no answer.`; });
  });
  box.addEventListener('input', (e) => home.act({ action: 'filter', text: String(e.target.value) }));
  doc.getElementById('choose').addEventListener('click', () => home.act({ action: 'choose-folder' }));
}

const API = { cleanupHtml, cardsHtml, summaryText, movingCountText, usedText, stateText, clickTarget, start, hexOf, stillBox, loadStill, STILL_AT, STILL_W, STILL_H,
  STILL_SPARE_BYTES, MAX_DARKNESS, HOME_STATUS };

if (typeof module !== 'undefined' && module.exports) module.exports = API;
else {
  root.homeDisplay = API;
  // The real page: the script is at the end of <body>, so the document is still loading and the bridge is there.
  if (root.document && root.document.readyState === 'loading' && root.home) {
    root.document.addEventListener('DOMContentLoaded', () => start(root.document, root.home));
  }
}

})(typeof window !== 'undefined' ? window : globalThis);
