'use strict';
/**
 * Agents at a glance (design round 2026-12-22, Lane 2). PURE decisions plus one small DOM painter; app/renderer.js only wires them.
 *
 *   G1 (BACKLOG #104) the working agents' faces over the terminal in normal mode, top right, packed and overlapping, no words, only
 *      as wide as its faces, gone when nobody works. Lean mode keeps its own strip in the tab strip (app/tab-strip.js); this one is
 *      hidden while lean (renderer.html CSS). The faces are lean's STILL portraits (app/lean-display.js stillNode): a face video per
 *      working agent over the terminal would be one more decoder each.
 *        glanceFaces(rows, { wordsOf, limit }) -> { faces: [{ agent, portrait, title }], more }
 *        faceTitle(agent, words, file)        -> "name · state · file" (the file only when there is one)
 *        paintGlance(doc, box, glance, { images, lean, portraitMedia })   DOM API only, never innerHTML: a name is somebody's string
 *   G2 (BACKLOG #101) a click on a roster card opens it IN PLACE: a larger portrait, the cause of its state in words (the same
 *      sentence as #162's hover: host/stress-cause.js on the `mood` frame, shown only while stressed, agentStateDisplay.causeTitle's
 *      rule; the state itself is already on the card), what it does now (the line ITS run was spawned with), a link to its log. A
 *      second click or Esc closes; the other cards stay. One card is open at a time; a card that stops being drawn is closed.
 *        cardKey(agent, instance), clickedCard(target), clickAction(card, open), keepOpen(open, keys), escCloses(open, key),
 *        logClickAgent(target), openCardHtml(row, { esc })
 *   G3 (BACKLOG #200, decided "B", Ricardo 2026-12-23) HOVER ONLY: no file line on the card. The file's path (repo-relative inside
 *      the repo, else full: host/agent-file.js) is in the hover of the card and of the face; a stressed card's hover says its cause
 *      first.
 *        fileLine(file) -> { name, path } | null,  cardTitle(cause, file) -> string ('' for nothing)
 *
 * Absent is nothing: no "undefined", no "null", no guessed value on screen.
 *
 * WRAPPED IN AN IIFE, publishing ONE global (`agentGlance`): the renderer loads every script as a plain <script> sharing one global
 * scope (app/career-display.js's header). Enforced by test/renderer-scope.test.js.
 */

(function (root) {

const SEP = ' · ';
const GLANCE_LIMIT = 8;
const TASK_MAX = 90;

const text = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

function fileLine(file) {
  const p = text(file);
  if (p === null) return null;
  const name = p.split(/[\\/]/).pop();
  return name ? { name, path: p } : null;
}

// G3 B: the card's hover. The cause (#162, only while stressed: the caller passes causeTitle's answer), then the file's path.
function cardTitle(cause, file) {
  const parts = [];
  const c = text(cause);
  if (c) parts.push(c);
  const f = fileLine(file);
  if (f) parts.push(f.path);
  return parts.join(SEP);
}

function faceTitle(agent, words, file) {
  const parts = [String(agent)];
  const w = text(words);
  if (w) parts.push(w);
  const f = fileLine(file);
  if (f) parts.push(f.path);
  return parts.join(SEP);
}

function glanceFaces(rows, { wordsOf, limit = GLANCE_LIMIT } = {}) {
  const words = typeof wordsOf === 'function' ? wordsOf : () => '';
  const working = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && typeof r === 'object' && typeof r.agent === 'string' && r.agent !== '' && r.state === 'working')
    .sort((a, b) => a.agent.localeCompare(b.agent));
  const cap = Number.isInteger(limit) && limit >= 0 ? limit : GLANCE_LIMIT;
  return {
    faces: working.slice(0, cap).map((r) => ({
      agent: r.agent,
      portrait: r.portrait && typeof r.portrait === 'object' ? r.portrait : null,
      title: faceTitle(r.agent, words(r.state, r.detail), r.file),
    })),
    more: Math.max(0, working.length - cap),
  };
}

// A face whose agent, picture and images switch are unchanged KEEPS its node (only its hover text is set): a still is decoded once
// per face, not once per strip change (PR #294 Dexter 7). A face that changed picture is built again.
function paintGlance(doc, box, glance, { images, lean, portraitMedia } = {}) {
  if (!box) return;
  const g = glance && typeof glance === 'object' ? glance : {};
  const faces = Array.isArray(g.faces) ? g.faces : [];
  const more = Number.isInteger(g.more) && g.more > 0 ? g.more : 0;
  const kept = new Map();
  for (const el of Array.from(box.children)) if (el.classList.contains('glance-face')) kept.set(el.dataset.faceKey, el);
  const nodes = faces.map((f) => {
    const key = JSON.stringify([String(f.agent), f.portrait || null, images === true]);
    let span = kept.get(key);
    if (span) kept.delete(key);
    else {
      span = doc.createElement('span');
      span.className = 'glance-face';
      span.dataset.faceKey = key;
      span.appendChild(lean.stillNode(doc, { agent: f.agent, images, portrait: f.portrait }, portraitMedia));
    }
    span.title = String(f.title);
    return span;
  });
  if (more > 0) {
    const span = doc.createElement('span');
    span.className = 'glance-more';
    span.textContent = '+' + more;
    span.title = `${more} more working`;
    nodes.push(span);
  }
  box.replaceChildren(...nodes);
  box.hidden = nodes.length === 0;
}

// One key per card: JSON of the pair, so no name or instance id can make two cards share one.
function cardKey(agent, instance) {
  return JSON.stringify([String(agent), typeof instance === 'string' ? instance : '']);
}

function cardOf(target) {
  return target && typeof target.closest === 'function' ? target.closest('.agent') : null;
}

// The facts of the card a click is on, beside its name (agentLogDisplay.cardClickAgent decides WHETHER it is a card click).
function clickedCard(target) {
  const c = cardOf(target);
  const d = c && c.dataset ? c.dataset : {};
  return {
    instance: typeof d.instance === 'string' && d.instance !== '' ? d.instance : null,
    inactive: d.state === 'inactive',
    explainer: d.explainer === 'true',
  };
}

// What a card click does. An Inactive card and the Ask explainer have nothing live to open: their click opens the log as before.
// A click that ends a text selection is a selection, not a click: nothing (PR #294 Miguel 8: copying the cause or "Now:" line).
function clickAction(card, open) {
  if (!card || typeof card.agent !== 'string' || card.agent === '' || card.selecting === true) return null;
  if (card.inactive === true || card.explainer === true) return { log: card.agent };
  const key = cardKey(card.agent, card.instance);
  return { open: key === open ? null : key };
}

// The open card after a repaint: still open only while a card with its key is drawn. A card that went away (a sibling run started,
// so the one card became instance cards, or the reverse) is closed for good, never opened again by itself (PR #294 Dexter 4).
function keepOpen(open, keys) {
  if (typeof open !== 'string') return null;
  return Array.isArray(keys) && keys.includes(open) ? open : null;
}

// Esc closes the open card, but never one typed in the terminal (the CLI's own interrupt) or in a text field, or one already taken.
function escCloses(open, k) {
  const e = k && typeof k === 'object' ? k : {};
  return typeof open === 'string' && e.key === 'Escape' && e.inTerminal !== true && e.editable !== true && e.handled !== true;
}

// The open card's "Open log" link: the agent whose card it is in.
function logClickAgent(target) {
  if (!target || typeof target.closest !== 'function' || !target.closest('[data-card-log]')) return null;
  const c = cardOf(target);
  const a = c && c.dataset ? c.dataset.agent : null;
  return typeof a === 'string' && a !== '' ? a : null;
}

function cut(s, max) {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max - 1).join('') + '…';
}

// The state is already on the card, under the name: the open block does not say it again (PR #294 Miguel 12, lead default).
function openCardHtml(row, { esc }) {
  const r = row && typeof row === 'object' ? row : {};
  const cause = r.state === 'stressed' ? text(r.cause) : null;
  const task = text(r.task);
  return '<div class="agent-open">' +
    (cause ? `<div class="agent-open-cause">${esc(cause)}</div>` : '') +
    (task ? `<div class="agent-open-now">Now: ${esc(cut(task, TASK_MAX))}</div>` : '') +
    '<button type="button" class="agent-open-log" data-card-log>Open log</button>' +
    '</div>';
}

const API = { fileLine, cardTitle, faceTitle, glanceFaces, paintGlance, cardKey, clickedCard, clickAction, keepOpen, escCloses,
  logClickAgent, openCardHtml, GLANCE_LIMIT, TASK_MAX };

if (typeof module !== 'undefined' && module.exports) module.exports = API;
else root.agentGlance = API;

})(typeof window !== 'undefined' ? window : globalThis);
