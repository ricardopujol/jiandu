'use strict';
/**
 * Main's half of the new-model offer and the model menu's real names (documentation/DESIGN_MODEL_OFFER.md).
 *
 * It READS the CLI's own model catalogue (`<CLI config dir>/cache/model-catalog/*-cc.json`, refreshed by the CLI
 * itself) and never writes it; Jiandu never calls `/v1/models` or anything else with the CLI's login token, and never
 * edits settings.json. The decisions are app/claude-model-catalog.js's; this module only does the file work.
 *
 * The seen record (K3, the New tag) and the dismissed ids (K5, Not now) live in Electron main's store, GLOBAL, next
 * to the favourites (app/favourites-bridge.js says why main owns such a record): its own key, regenerable.
 *
 * Every read fails closed to today's behaviour: no catalogue (`view: null`) -> the four aliases, no banner.
 * A session on a third-party provider (Bedrock, Vertex, Foundry, a base URL) resolves the aliases to other targets
 * (the catalogue's `per_provider`), so the first-party `default` would be a guess there: the view is null. Main's own
 * env is checked here; each TAB's session is checked by its host (host/model-guard.js, the hello's `modelGuard`) and the
 * page (app/claude-model-catalog.js sessionView), since a tab's pty can carry a provider main never sees.
 *
 * A probe points the reader at a fake folder through the `modelCatalogDir` seam (host/probe-seams.js).
 */
const nodeFs = require('fs');
const path = require('path');
const { claudeConfigDir } = require('../host/claude-config-dir');
const { readSeams } = require('../host/probe-seams');
const cat = require('./claude-model-catalog');

const OFFER_KEY = 'model-offer-global';
const GET_CHANNEL = 'modelOffer:get';
const DISMISS_CHANNEL = 'modelOffer:dismiss';
const PUSH_CHANNEL = 'model-offer';
const DEBOUNCE_MS = 400;
const WATCH_RETRY_MS = 30000;
const STORE_RECHECKS = 5;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

function catalogDir({ env = process.env } = {}) {
  const seam = readSeams(env || {}).modelCatalogDir;
  if (seam) return seam;
  return path.join(claudeConfigDir({ env }), 'cache', 'model-catalog');
}

const on = (v) => typeof v === 'string' && v !== '' && v !== '0' && v.toLowerCase() !== 'false';

function firstPartyProvider(env) {
  const e = env && typeof env === 'object' ? env : {};
  if (on(e.CLAUDE_CODE_USE_BEDROCK) || on(e.CLAUDE_CODE_USE_VERTEX) || on(e.CLAUDE_CODE_USE_FOUNDRY)) return false;
  if (typeof e.ANTHROPIC_BASE_URL === 'string' && e.ANTHROPIC_BASE_URL.trim() !== '') return false;
  return true;
}

/** The newest valid catalogue in `dir`, or null. Never throws. */
function readCatalogDir(dir, fs = nodeFs) {
  if (typeof dir !== 'string' || dir === '') return null;
  let names;
  try { names = fs.readdirSync(dir); } catch { return null; }
  const files = [];
  for (const name of names) {
    if (!cat.isCatalogFileName(name)) continue;
    try {
      const file = path.join(dir, name);
      if (fs.statSync(file).size > MAX_FILE_BYTES) continue;
      files.push({ name, text: fs.readFileSync(file, 'utf8') });
    } catch { /* gone or locked mid-refresh: the next read tries again */ }
  }
  return cat.chooseCatalog(files);
}

/**
 * The record is read through `store.readState` (PR #291 Miguel B1): only `ok` and `missing` are trusted. An
 * `unreadable` (EBUSY under a scan, another main's rename) or `corrupt` record is not "first run": nothing is written,
 * and `snapshot()` answers null, which every caller treats as "keep what you had" (the page keeps its last state; a
 * fresh page with nothing shows no banner).
 *
 * A catalogue read that finds nothing after a good one keeps the last good view (PR #291 Dexter 7): the CLI writes
 * the file in place, so a read in the middle of that write must not flip the menu and the confirm rule to "no
 * catalogue" for a moment.
 */
function createModelOffer({ store, dir, env = process.env, now = Date.now, fs = nodeFs, log = () => {} }) {
  let lastView = null;
  let lastRecordKey = null;      // the record as this main last read or wrote it: a store change equal to it is our own echo
  let saidUnreadable = false;

  function readRecord() {
    let st;
    try { st = store.readState(OFFER_KEY); } catch { st = null; }
    const status = st && typeof st === 'object' ? st.status : null;
    if (status === 'missing') return cat.normalizeOfferState(null);
    if (status === 'ok') return cat.normalizeOfferState(st.value);
    if (!saidUnreadable) { saidUnreadable = true; log(`[model-offer] the record could not be read (${status || 'no answer'}): nothing written, nothing offered`); }
    return null;
  }

  function readView() {
    if (!firstPartyProvider(env)) return null;
    const v = readCatalogDir(dir, fs);
    if (v) lastView = v;
    return v || lastView;
  }

  function save(record) {
    try {
      store.write(OFFER_KEY, record);
      lastRecordKey = JSON.stringify(record);
      return true;
    } catch (err) {
      log(`[model-offer] could not save the record: ${err && err.message}`);
      return false;
    }
  }

  /** `{ view, seen, dismissed }` read fresh (launch, menu open, file change), or null when the record can't be trusted. */
  // The catalogue first, then the record (PR #291 Miguel r2 L3): the record's read and the seen write stay next to each
  // other, so another main's dismiss can't land in the gap a folder read leaves. Reading never sets `lastRecordKey`
  // (L1): only this main's own write is an echo, so a GET can't hide another main's change from this main's other tabs.
  function snapshot() {
    const view = readView();
    const state = readRecord();
    if (!state) return null;
    saidUnreadable = false;
    const seen = cat.updateSeen(state.seen, view, now());
    if (JSON.stringify(seen) !== JSON.stringify(state.seen)) save({ ...state, seen });
    return { view, seen, dismissed: state.dismissed };
  }

  /** Not now (K5): that model id is closed in every tab and window, for good. Answers the new snapshot, or null. */
  function dismiss(id) {
    if (!cat.validId(id)) return null;
    const state = readRecord();
    if (!state) return null;
    if (!save(cat.withDismissed(state, id))) return null;
    return snapshot();
  }

  /** Is the record different from this main's own last write? null: it can't be read now, so nobody knows (L2). */
  function changedElsewhere() {
    const state = readRecord();
    if (!state) return null;
    return JSON.stringify(state) !== lastRecordKey;
  }

  return { snapshot, dismiss, changedElsewhere };
}

function registerModelOfferHandlers({ ipcMain, offer, isSender, send }) {
  const fromView = (e) => !!e && typeof isSender === 'function' && isSender(e.sender) === true;
  ipcMain.handle(GET_CHANNEL, (e) => (fromView(e) ? offer.snapshot() : null));
  ipcMain.handle(DISMISS_CHANNEL, (e, id) => {
    if (!fromView(e)) return null;
    const snap = offer.dismiss(id);
    if (snap && typeof send === 'function') {
      try { send(PUSH_CHANNEL, snap); } catch { /* a window going away */ }
    }
    return snap;
  });
}

/**
 * Pushes a fresh snapshot to every view when the catalogue folder changes (the CLI refreshed it) or the store file
 * changes (another project window's main dismissed an offer). Debounced: one refresh writes several events.
 * PR #291 Dexter 7 / Miguel S1: a folder that is missing (or whose watch dies) is tried again every `retryMs`, and the
 * first good watch reads once, for a file written meanwhile; a store change that is only this main's own write is not
 * pushed again; a snapshot that can't be trusted (null) is not pushed. Answers a stop function.
 */
function watchModelOffer({
  dir, storeFile, offer, send, debounceMs = DEBOUNCE_MS, retryMs = WATCH_RETRY_MS,
  watch = nodeFs.watch, watchFile = nodeFs.watchFile, unwatchFile = nodeFs.unwatchFile,
  setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let timer = null;
  let retry = null;
  let watcher = null;
  let stopped = false;
  let missedOnce = false;
  const fire = () => {
    if (stopped) return;
    clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      let snap = null;
      try { snap = offer.snapshot(); } catch { snap = null; }
      if (!snap) return;
      try { send(PUSH_CHANNEL, snap); } catch { /* a window going away */ }
    }, debounceMs);
  };
  const scheduleRetry = () => {
    if (stopped || retry) return;
    missedOnce = true;
    retry = setTimer(() => { retry = null; arm(); }, retryMs);
  };
  function arm() {
    if (stopped) return;
    try {
      watcher = watch(dir, { persistent: false }, fire);
    } catch {
      watcher = null;
      scheduleRetry();
      return;
    }
    if (watcher && typeof watcher.on === 'function') {
      watcher.on('error', () => {
        try { watcher.close(); } catch { /* already closed */ }
        watcher = null;
        scheduleRetry();
      });
    }
    if (missedOnce) fire();               // the folder came back: a file may have been written while nobody watched
  }
  arm();
  // A busy read is not 'unchanged' (Miguel r2 L2): watchFile fires again only on the next write, so the store is looked at
  // again after the debounce, a few times at most.
  let rechecks = 0;
  let recheck = null;
  const storeListener = () => {
    if (stopped) return;
    const changed = offer.changedElsewhere();
    if (changed === true) { rechecks = 0; fire(); return; }
    if (changed === false) { rechecks = 0; return; }
    if (rechecks >= STORE_RECHECKS || recheck) return;
    rechecks += 1;
    recheck = setTimer(() => { recheck = null; storeListener(); }, debounceMs);
  };
  if (typeof storeFile === 'string' && storeFile) watchFile(storeFile, { interval: 1000, persistent: false }, storeListener);
  return () => {
    stopped = true;
    clearTimer(timer);
    clearTimer(retry);
    clearTimer(recheck);
    if (watcher) { try { watcher.close(); } catch { /* already closed */ } }
    if (typeof storeFile === 'string' && storeFile) unwatchFile(storeFile, storeListener);
  };
}

module.exports = {
  catalogDir, firstPartyProvider, readCatalogDir, createModelOffer, registerModelOfferHandlers, watchModelOffer,
  OFFER_KEY, GET_CHANNEL, DISMISS_CHANNEL, PUSH_CHANNEL,
};
