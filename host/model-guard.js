'use strict';
/**
 * Which model-routing keys THIS session's `claude` runs with (PR #291 Dexter 1 / 2, Miguel I1). The model menu's real
 * names and the new-model banner read the catalogue's first-party `default` targets; a session whose aliases resolve
 * elsewhere must not see them. The host knows its own session's environment (host/pty-env.js, the provider's included)
 * and folder, so it answers per tab, in the hello (`modelGuard`); app/claude-model-catalog.js sessionView decides.
 *
 *   guardKeys({ env, settings }) -> sorted key names, or null when a settings file exists but can't be read
 *
 * Only key NAMES are read, never values: a settings `env` block can hold an API key, and nothing here needs it.
 * A key in the pty env counts when it holds a non-empty string; a key in a settings `env` block counts when present.
 * A settings file that is there but unreadable, corrupt or too big answers null: unknown, so the page fails closed
 * (today's aliases, no banner). A missing file adds nothing.
 */
const nodeFs = require('fs');
const path = require('path');

const GUARD_KEYS = Object.freeze([
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
  'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL',
]);
const MAX_SETTINGS_BYTES = 1024 * 1024;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The settings files the CLI merges for a session in `cwd` with config dir `configDir` (managed, user, project, local). */
function settingsPaths({ configDir, cwd, platform = process.platform }) {
  const out = [];
  if (platform === 'win32') out.push('C:\\Program Files\\ClaudeCode\\managed-settings.json');
  else if (platform === 'darwin') out.push('/Library/Application Support/ClaudeCode/managed-settings.json');
  else out.push('/etc/claude-code/managed-settings.json');
  if (typeof configDir === 'string' && configDir) out.push(path.join(configDir, 'settings.json'));
  if (typeof cwd === 'string' && cwd) {
    out.push(path.join(cwd, '.claude', 'settings.json'));
    out.push(path.join(cwd, '.claude', 'settings.local.json'));
  }
  return out;
}

/** `{ status: 'missing' | 'ok' | 'bad', keys }`: the guard key names in one settings file's `env` block. */
function settingsKeys(file, fs = nodeFs) {
  let text;
  try {
    if (fs.statSync(file).size > MAX_SETTINGS_BYTES) return { status: 'bad', keys: [] };
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    return { status: err && err.code === 'ENOENT' ? 'missing' : 'bad', keys: [] };
  }
  let doc;
  try { doc = JSON.parse(text); } catch { return { status: 'bad', keys: [] }; }
  const env = isObj(doc) && isObj(doc.env) ? doc.env : {};
  return { status: 'ok', keys: GUARD_KEYS.filter(k => Object.prototype.hasOwnProperty.call(env, k)) };
}

/** `settings`: [{ status, keys }] from settingsKeys. */
function guardKeys({ env, settings }) {
  const found = new Set();
  const e = isObj(env) ? env : {};
  for (const k of GUARD_KEYS) if (typeof e[k] === 'string' && e[k].trim() !== '') found.add(k);
  for (const s of Array.isArray(settings) ? settings : []) {
    if (!isObj(s) || (s.status !== 'ok' && s.status !== 'missing')) return null;
    for (const k of Array.isArray(s.keys) ? s.keys : []) if (GUARD_KEYS.indexOf(k) !== -1) found.add(k);
  }
  return [...found].sort();
}

/** The host's one call: the guard for a session started with `env` in `cwd`. Never throws. */
function sessionGuard({ env, cwd, configDir, fs = nodeFs, platform }) {
  try {
    const settings = settingsPaths({ configDir, cwd, platform }).map(f => settingsKeys(f, fs));
    return guardKeys({ env, settings });
  } catch {
    return null;
  }
}

module.exports = { GUARD_KEYS, settingsPaths, settingsKeys, guardKeys, sessionGuard };
