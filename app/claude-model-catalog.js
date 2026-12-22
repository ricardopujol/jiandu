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
const DISMISSED_MAX = 200;                                // PR #291 Miguel S3: the newest are kept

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
  // PR #291 Miguel S4: two aliases on one target show one row (the first in catalogue order), not two that both tick.
  for (let i = tiers.length - 1; i > 0; i--) if (tiers.findIndex(t => t.targetId === tiers[i].targetId) < i) tiers.splice(i, 1);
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
  return { seen: normalizeSeen(src.seen), dismissed: dismissed.slice(-DISMISSED_MAX) };
}

function withDismissed(state, id) {
  const s = normalizeOfferState(state);
  if (validId(id) && s.dismissed.indexOf(id) === -1) s.dismissed.push(id);
  s.dismissed = s.dismissed.slice(-DISMISSED_MAX);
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

/**
 * `{ tiers: [{ alias, value, label, context, isNew, current, targetId }], older: [{ id, value, label, context, current }],
 *    plain: [{ alias, value }] }`, or null.
 *
 * Every row's `value` (what a click types) keeps the session's `[1m]`, as the banner does (lead decision on PR #291
 * Miguel I2): a 1M session that picks a tier stays a 1M session. A row is ticked only when what it would type IS the
 * running id, suffix included: the tab runs that exact model (the lead's earlier "only the running model" rule).
 * `plain` are the aliases this session pins elsewhere (sessionView): shown by name only, never ticked or tagged.
 */
function menuRows(view, opts) {
  if (!isView(view)) return null;
  const o = isObj(opts) ? opts : {};
  const run = splitRunning(o.running);
  const suffix = run && run.oneM ? CONTEXT_1M : '';
  const ticked = (id) => !!run && id === run.base;
  return {
    tiers: view.tiers.filter(isObj).map(t => ({
      alias: t.alias, value: `${t.alias}${suffix}`, label: t.name, context: contextLabel(t.contextTokens),
      isNew: isNew(o.seen, t.alias, t.targetId, o.now),
      current: ticked(t.targetId),
      targetId: t.targetId,
    })),
    older: view.older.filter(isObj).map(m => ({
      id: m.id, value: `${m.id}${suffix}`, label: m.name, context: contextLabel(m.contextTokens), current: ticked(m.id),
    })),
    plain: (Array.isArray(view.plain) ? view.plain : []).filter(a => typeof a === 'string' && ALIAS.test(a))
      .map(a => ({ alias: a, value: `${a}${suffix}` })),
  };
}

// --- one session's view (PR #291 Dexter 1 / 2, Miguel I1) ---------------------------------------------------

// A pin: ANTHROPIC_DEFAULT_<TIER>_MODEL, any tier. Every OTHER key the host reports is a provider switch (PR #291 Dexter r2
// R2-1): the host reports only routing keys (host/model-guard.js), so a key this page does not know fails closed.
const PIN_PREFIX = 'ANTHROPIC_DEFAULT_';
const PIN_SUFFIX = '_MODEL';
const PIN = /^ANTHROPIC_DEFAULT_[A-Z0-9_]+_MODEL$/;

/**
 * The catalogue as THIS session sees it. `guard` is the list of guard key names its host found in the session's own
 * environment and settings `env` blocks (host/model-guard.js), or anything else when unknown.
 *   - unknown guard (an older host, no session yet)  -> null: today's aliases, no banner (fail closed)
 *   - any key that is not a pin (a base URL, any CLAUDE_CODE_USE_*, a gateway sign-in, a name this page has never
 *     seen)                                          -> null: the aliases resolve to `per_provider` targets
 *   - ANTHROPIC_DEFAULT_<TIER>_MODEL                  -> that tier is not first-party (lead decision): it leaves the
 *                                                       tiers and the alias targets, and shows as a plain alias row
 * A view left with no tier is null.
 */
function sessionView(view, guard) {
  if (!isView(view) || !Array.isArray(guard)) return null;
  // Upper-cased: Windows env names ignore case (R2-4).
  const keys = guard.filter(k => typeof k === 'string').map(k => k.toUpperCase());
  if (keys.some(k => !PIN.test(k))) return null;
  const pinned = (alias) => keys.indexOf(`${PIN_PREFIX}${alias.toUpperCase()}${PIN_SUFFIX}`) !== -1;
  if (!view.tiers.some(t => isObj(t) && typeof t.alias === 'string' && pinned(t.alias))) return view;
  const tiers = view.tiers.filter(t => isObj(t) && typeof t.alias === 'string' && !pinned(t.alias));
  if (!tiers.length) return null;
  const aliasTargets = {};
  for (const t of tiers) aliasTargets[t.alias] = t.targetId;
  const plain = view.tiers.filter(t => isObj(t) && typeof t.alias === 'string' && pinned(t.alias)).map(t => t.alias);
  return { ...view, tiers, aliasTargets, plain };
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
  contextLabel, menuRows, offerFor, sessionView, validId, NEW_WINDOW_MS, DISMISSED_MAX,
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.claudeModelCatalog = api;

})(typeof window !== 'undefined' ? window : globalThis);
