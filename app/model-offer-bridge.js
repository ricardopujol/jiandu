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
 * (the catalogue's `per_provider`), so the first-party `default` would be a guess there: the view is null.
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

function createModelOffer({ store, dir, env = process.env, now = Date.now, fs = nodeFs, log = () => {} }) {
  const readState = () => {
    try { return cat.normalizeOfferState(store.read(OFFER_KEY, {})); } catch { return cat.normalizeOfferState(null); }
  };

  /** `{ view, seen, dismissed }`: read fresh every time (launch, menu open, file change). */
  function snapshot() {
    const view = firstPartyProvider(env) ? readCatalogDir(dir, fs) : null;
    const state = readState();
    const seen = cat.updateSeen(state.seen, view, now());
    if (JSON.stringify(seen) !== JSON.stringify(state.seen)) {
      try {
        store.update(OFFER_KEY, {}, (prev) => ({ ...cat.normalizeOfferState(prev), seen }));
      } catch (err) {
        log(`[model-offer] could not save the seen record: ${err && err.message}`);
      }
    }
    return { view, seen, dismissed: state.dismissed };
  }

  /** Not now (K5): that model id is closed in every tab and window, for good. Answers the new snapshot, or null. */
  function dismiss(id) {
    if (typeof id !== 'string' || cat.withDismissed({}, id).dismissed.length !== 1) return null;
    try {
      store.update(OFFER_KEY, {}, (prev) => cat.withDismissed(prev, id));
    } catch (err) {
      log(`[model-offer] could not save a dismissed offer: ${err && err.message}`);
      return null;
    }
    return snapshot();
  }

  return { snapshot, dismiss };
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
 * Answers a stop function.
 */
function watchModelOffer({
  dir, storeFile, offer, send, debounceMs = DEBOUNCE_MS,
  watch = nodeFs.watch, watchFile = nodeFs.watchFile, unwatchFile = nodeFs.unwatchFile,
}) {
  let timer = null;
  const fire = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      try { send(PUSH_CHANNEL, offer.snapshot()); } catch { /* a window going away */ }
    }, debounceMs);
  };
  let watcher = null;
  try {
    watcher = watch(dir, { persistent: false }, fire);
    if (watcher && typeof watcher.on === 'function') watcher.on('error', () => {});
  } catch { watcher = null; /* no folder yet: the menu's open re-reads it */ }
  const storeListener = () => fire();
  if (typeof storeFile === 'string' && storeFile) watchFile(storeFile, { interval: 1000, persistent: false }, storeListener);
  return () => {
    clearTimeout(timer);
    if (watcher) { try { watcher.close(); } catch { /* already closed */ } }
    if (typeof storeFile === 'string' && storeFile) unwatchFile(storeFile, storeListener);
  };
}

module.exports = {
  catalogDir, firstPartyProvider, readCatalogDir, createModelOffer, registerModelOfferHandlers, watchModelOffer,
  OFFER_KEY, GET_CHANNEL, DISMISS_CHANNEL, PUSH_CHANNEL,
};
