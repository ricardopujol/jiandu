'use strict';
/**
 * The CLI's own model catalogue, read as the model menu's rows and the new-model offer
 * (documentation/DESIGN_MODEL_OFFER.md, K1-K5).
 *
 * The CLI keeps `~/.claude/cache/model-catalog/<id>-cc.json` and refreshes it itself:
 * `{ version: 2, fetchedAt, catalog: { config: { models[], provider_alias_targets } } }`. The file is undocumented,
 * so every read here FAILS CLOSED: anything that is not exactly the measured shape is `null`, and the caller shows
 * today's four aliases with no versions and no banner. Never a throw, never a guess (`Number(null)` is 0, so every
 * number is checked with typeof).
 *
 * Pure: inputs in, a render-ready shape out. Main reads the file (app/model-offer-bridge.js); the page decides the
 * rows and the banner. WRAPPED IN AN IIFE: the renderer loads it as a plain <script> in one shared global scope
 * (CLAUDE.md traps), and only `claudeModelCatalog` leaves it.
 */
(function (root) {

const VERSION = 2;
const NEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;          // K3
const SECTIONS = ['main', 'overflow'];                    // deprecated (and disabled) are never shown
// What can be typed after `/model ` as ONE argument (app/top-bar-display.js MODEL_ID, minus the `[`/`]` of the suffix).
const MODEL_ID = /^[A-Za-z0-9._:/-]{1,100}$/;
const ALIAS = /^[a-z][a-z0-9-]{0,30}$/;
const NAME_MAX = 60;
const CONTEXT_1M = '[1m]';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const cleanName = (v) => (typeof v === 'string' && v.trim() !== '' && v.length <= NAME_MAX && !/[\x00-\x1f\x7f-\x9f]/.test(v) ? v.trim() : null);
const validId = (v) => typeof v === 'string' && MODEL_ID.test(v);

function readModel(raw) {
  if (!isObj(raw) || !validId(raw.id) || raw.disabled === true) return null;
  if (SECTIONS.indexOf(raw.section) === -1) return null;
  const name = cleanName(raw.name);
  if (!name) return null;
  const rt = isObj(raw.runtime) ? raw.runtime : {};
  const family = typeof rt.family === 'string' && ALIAS.test(rt.family) ? rt.family : null;
  const tokens = rt.max_input_tokens;
  return {
    id: raw.id, name, section: raw.section, family,
    contextTokens: finite(tokens) && Number.isInteger(tokens) && tokens > 0 ? tokens : null,
  };
}

/**
 * The catalogue file (its text, or the parsed object) -> the view, or null.
 *   { fetchedAt, models, tiers, older, aliasTargets }
 * `models`: every shown model, in catalogue order (newest first within a family, as the CLI lists them).
 * `tiers`: one per alias whose default target is a shown `main` model, in the target's catalogue order.
 * `older`: the `overflow` models. A view with no tier is null: there would be nothing to put in the menu.
 */
function parseCatalog(input) {
  let doc = input;
  if (typeof input === 'string') {
    try { doc = JSON.parse(input); } catch { return null; }
  }
  if (!isObj(doc) || doc.version !== VERSION) return null;
  const config = isObj(doc.catalog) && isObj(doc.catalog.config) ? doc.catalog.config : null;
  if (!config || !Array.isArray(config.models) || !isObj(config.provider_alias_targets)) return null;

  const models = [];
  const seenIds = new Set();
  for (const raw of config.models) {
    const m = readModel(raw);
    if (!m || seenIds.has(m.id)) continue;
    seenIds.add(m.id);
    models.push(m);
  }
  const byId = new Map(models.map((m, i) => [m.id, { m, i }]));

  const tiers = [];
  const targets = config.provider_alias_targets;
  for (const alias of Object.keys(targets)) {
    if (!ALIAS.test(alias)) continue;
    const entry = targets[alias];
    const target = isObj(entry) ? entry.default : null;
    const hit = validId(target) ? byId.get(target) : null;
    if (!hit || hit.m.section !== 'main') continue;
    tiers.push({ alias, targetId: hit.m.id, name: hit.m.name, family: hit.m.family || alias, contextTokens: hit.m.contextTokens, at: hit.i });
  }
  if (!tiers.length) return null;
  tiers.sort((a, b) => a.at - b.at);
  const aliasTargets = {};
  for (const t of tiers) { delete t.at; aliasTargets[t.alias] = t.targetId; }
  const targetIds = new Set(tiers.map(t => t.targetId));
  return {
    fetchedAt: finite(doc.fetchedAt) ? doc.fetchedAt : null,
    models,
    tiers,
    older: models.filter(m => m.section === 'overflow' && !targetIds.has(m.id)),
    aliasTargets,
  };
}

/** `<id>-cc.json`: the Claude Code surface's file. Not `-ccd.json`, `.badges.json` or `published-*.json` (K1). */
function isCatalogFileName(name) {
  return typeof name === 'string' && /-cc\.json$/.test(name) && !/^published-/.test(name);
}

/** `files`: [{ name, text }]. The newest valid catalogue by fetchedAt, or null. An undated file never wins. */
function chooseCatalog(files) {
  if (!Array.isArray(files)) return null;
  let best = null;
  for (const f of files) {
    if (!isObj(f) || !isCatalogFileName(f.name)) continue;
    const v = parseCatalog(f.text);
    if (!v || v.fetchedAt === null) continue;
    if (!best || v.fetchedAt > best.fetchedAt) best = v;
  }
  return best;
}

// --- the stored record: what targets Jiandu has seen (K3) and which offers were dismissed (K5) ---------------

function normalizeSeen(raw) {
  const out = { aliases: {} };
  const src = isObj(raw) && isObj(raw.aliases) ? raw.aliases : {};
  for (const alias of Object.keys(src)) {
    const e = src[alias];
    if (!ALIAS.test(alias) || !isObj(e) || !validId(e.target)) continue;
    out.aliases[alias] = { target: e.target, since: finite(e.since) ? e.since : null };
  }
  return out;
}

function normalizeOfferState(raw) {
  const src = isObj(raw) ? raw : {};
  const dismissed = [];
  if (Array.isArray(src.dismissed)) {
    for (const id of src.dismissed) if (validId(id) && dismissed.indexOf(id) === -1) dismissed.push(id);
  }
  return { seen: normalizeSeen(src.seen), dismissed };
}

function withDismissed(state, id) {
  const s = normalizeOfferState(state);
  if (validId(id) && s.dismissed.indexOf(id) === -1) s.dismissed.push(id);
  return s;
}

/**
 * The seen record after reading `view` at `now`. The first run (no alias recorded yet) records every target with
 * `since: null`, so nothing is tagged New. After that, a target that changed, or an alias that appeared, is dated now.
 */
function updateSeen(prev, view, now) {
  const seen = normalizeSeen(prev);
  if (!isObj(view) || !Array.isArray(view.tiers)) return seen;
  const firstRun = Object.keys(seen.aliases).length === 0;
  const at = finite(now) ? now : null;
  for (const t of view.tiers) {
    if (!isObj(t) || !ALIAS.test(t.alias) || !validId(t.targetId)) continue;
    const had = seen.aliases[t.alias];
    if (had && had.target === t.targetId) continue;
    seen.aliases[t.alias] = { target: t.targetId, since: firstRun ? null : at };
  }
  return seen;
}

function isNew(seen, alias, targetId, now) {
  const s = normalizeSeen(seen);
  const e = typeof alias === 'string' && own(s.aliases, alias) ? s.aliases[alias] : null;
  if (!e || e.target !== targetId || e.since === null || !finite(now)) return false;
  const age = now - e.since;
  return age >= 0 && age < NEW_WINDOW_MS;
}

// --- the menu (K2) ---------------------------------------------------------------------------------------

function contextLabel(tokens) {
  if (!finite(tokens) || tokens <= 0) return null;
  if (tokens >= 1000000 && tokens % 1000000 === 0) return `${tokens / 1000000}M`;
  if (tokens >= 1000 && tokens % 1000 === 0) return `${tokens / 1000}k`;
  return null;
}

function splitRunning(running) {
  if (typeof running !== 'string' || !running.trim()) return null;
  const r = running.trim();
  const oneM = r.toLowerCase().endsWith(CONTEXT_1M);
  return { base: oneM ? r.slice(0, -CONTEXT_1M.length) : r, oneM };
}

function isView(v) {
  return isObj(v) && Array.isArray(v.models) && Array.isArray(v.tiers) && Array.isArray(v.older);
}

// The family of the running model: the catalogue's word when it lists the model, else null (never a guess).
function runningFamily(view, base) {
  const m = view.models.find(x => isObj(x) && x.id === base);
  return m && typeof m.family === 'string' ? m.family : null;
}

/** `{ tiers: [{ alias, label, context, isNew, current, targetId }], older: [{ id, label, context, current }] }`, or null. */
function menuRows(view, opts) {
  if (!isView(view)) return null;
  const o = isObj(opts) ? opts : {};
  const run = splitRunning(o.running);
  const family = run ? runningFamily(view, run.base) : null;
  return {
    tiers: view.tiers.filter(isObj).map(t => ({
      alias: t.alias, label: t.name, context: contextLabel(t.contextTokens),
      isNew: isNew(o.seen, t.alias, t.targetId, o.now),
      current: family !== null && t.family === family,
      targetId: t.targetId,
    })),
    older: view.older.filter(isObj).map(m => ({
      id: m.id, label: m.name, context: contextLabel(m.contextTokens), current: !!run && m.id === run.base,
    })),
  };
}

// --- the offer (K4-K6) ------------------------------------------------------------------------------------

/**
 * The banner for this tab, or null. Shown when the session runs a model of a tier whose alias target is a NEWER,
 * different model (catalogue order within the family), the target was not dismissed (Not now, everywhere) or used
 * here (`closedHere`), and the session is idle (K6: a click never types into a running turn).
 * `value` is what the menu would send: the alias, with the session's `[1m]` kept.
 */
function offerFor(input) {
  const { view, running, dismissed, turn, closedHere } = isObj(input) ? input : {};
  if (turn !== 'idle' || !isView(view)) return null;
  const run = splitRunning(running);
  if (!run) return null;
  const idx = view.models.findIndex(m => isObj(m) && m.id === run.base);
  if (idx === -1) return null;
  const current = view.models[idx];
  if (typeof current.family !== 'string') return null;
  const tier = view.tiers.find(t => isObj(t) && t.family === current.family);
  if (!tier || tier.targetId === run.base) return null;
  const tIdx = view.models.findIndex(m => isObj(m) && m.id === tier.targetId);
  if (tIdx === -1 || tIdx >= idx) return null;
  const closed = (list) => Array.isArray(list) && list.indexOf(tier.targetId) !== -1;
  if (closed(dismissed) || closed(closedHere)) return null;
  return {
    alias: tier.alias, targetId: tier.targetId, targetName: tier.name, runningName: current.name,
    value: run.oneM ? `${tier.alias}${CONTEXT_1M}` : tier.alias,
    text: `${tier.name} is out. You run ${current.name} here.`,
  };
}

const api = {
  parseCatalog, isCatalogFileName, chooseCatalog, normalizeOfferState, withDismissed, updateSeen, isNew,
  contextLabel, menuRows, offerFor, NEW_WINDOW_MS,
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.claudeModelCatalog = api;

})(typeof window !== 'undefined' ? window : globalThis);
