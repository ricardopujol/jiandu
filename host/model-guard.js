'use strict';
/**
 * Which model-routing keys THIS session's `claude` runs with (PR #291 Dexter 1 / 2, Miguel I1). The model menu's real
 * names and the new-model banner read the catalogue's first-party `default` targets; a session whose aliases resolve
 * elsewhere must not see them. The host knows its own session's environment (host/pty-env.js, the provider's included)
 * and folder, so it answers per tab, in the hello (`modelGuard`); app/claude-model-catalog.js sessionView decides.
 *
 *   guardKeys({ env, settings }) -> sorted key names, or null when a settings file exists but can't be read
 *
 * Only key NAMES are read, never values (a settings `env` block can hold an API key), with ONE exception: the top-level
 * `forceLoginMethod` setting, whose value says which sign-in the CLI must use and holds no secret.
 *
 * PATTERNS, not a list (PR #291 Dexter r2 R2-1, R2-2, R2-4), compared upper-cased (Windows env names ignore case):
 *   ANTHROPIC_BASE_URL
 *   CLAUDE_CODE_USE_<anything>, except the measured non-routing switches (NON_ROUTING_USE: PowerShell tool, native file
 *     search, cowork plugins, CCR_V*): a switch this file has never heard of counts as a provider (fails closed).
 *     Measured in CLI 2.1.355: BEDROCK, VERTEX, FOUNDRY, GATEWAY, MANTLE, ANTHROPIC_AWS, ANTHROPIC_GOOGLE_CLOUD.
 *   ANTHROPIC_DEFAULT_<TIER>_MODEL, any tier (FABLE included, and the next one): a pin, which the page turns into a plain
 *     alias row for that tier only (app/claude-model-catalog.js sessionView).
 *   forceLoginMethod other than claudeai / console (the first-party sign-ins), or any forceLoginGatewayUrl: reported as
 *     FORCE_LOGIN_METHOD (a gateway sign-in).
 * A key in the pty env counts when it holds a non-empty string; a key in a settings `env` block counts when present.
 * A settings file that is there but unreadable, corrupt or too big answers null: unknown, so the page fails closed
 * (today's aliases, no banner). A missing file adds nothing.
 *
 * TAKEN AT SPAWN (R2-3): createSpawnGuard().take() runs with the env the pty is handed, reads the settings then, and every
 * later hello sends that value. A settings edit mid-session never makes a running gateway session read as first-party.
 */
const nodeFs = require('fs');
const path = require('path');

const NON_ROUTING_USE = Object.freeze([/^CLAUDE_CODE_USE_POWERSHELL_TOOL$/, /^CLAUDE_CODE_USE_NATIVE_FILE_SEARCH$/, /^CLAUDE_CODE_USE_COWORK_PLUGINS$/, /^CLAUDE_CODE_USE_CCR_V[0-9A-Z_]*$/]);
const PIN = /^ANTHROPIC_DEFAULT_[A-Z0-9_]+_MODEL$/;
const FIRST_PARTY_LOGIN = Object.freeze(['claudeai', 'console']);
const FORCE_LOGIN = 'FORCE_LOGIN_METHOD';
const MAX_SETTINGS_BYTES = 1024 * 1024;

/** The canonical (upper-case) guard name of an env key, or null when the key does not route models. */
function guardName(key) {
  if (typeof key !== 'string') return null;
  const k = key.toUpperCase();
  if (k === 'ANTHROPIC_BASE_URL') return k;
  if (PIN.test(k)) return k;
  if (k.startsWith('CLAUDE_CODE_USE_') && k.length > 16 && !NON_ROUTING_USE.some(re => re.test(k))) return k;
  return null;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The settings files the CLI merges for a session in `cwd` with config dir `configDir` (managed, user, project, local). */
function settingsPaths({ configDir, cwd, platform = process.platform, managedFile }) {
  const out = [];
  if (typeof managedFile === 'string' && managedFile) out.push(managedFile);   // a test's fake managed file
  else if (platform === 'win32') out.push('C:\\Program Files\\ClaudeCode\\managed-settings.json');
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
  const keys = Object.keys(env).map(guardName).filter(Boolean);
  const login = isObj(doc) ? doc.forceLoginMethod : undefined;
  if ((login !== undefined && FIRST_PARTY_LOGIN.indexOf(login) === -1) || (isObj(doc) && doc.forceLoginGatewayUrl !== undefined)) keys.push(FORCE_LOGIN);
  return { status: 'ok', keys };
}

/** `settings`: [{ status, keys }] from settingsKeys. */
function guardKeys({ env, settings }) {
  const found = new Set();
  const e = isObj(env) ? env : {};
  for (const k of Object.keys(e)) {
    const name = guardName(k);
    if (name && typeof e[k] === 'string' && e[k].trim() !== '') found.add(name);
  }
  for (const s of Array.isArray(settings) ? settings : []) {
    if (!isObj(s) || (s.status !== 'ok' && s.status !== 'missing')) return null;
    for (const k of Array.isArray(s.keys) ? s.keys : []) {
      const name = k === FORCE_LOGIN ? k : guardName(k);
      if (name) found.add(name);
    }
  }
  return [...found].sort();
}

/** The host's one call: the guard for a session started with `env` in `cwd`. Never throws. */
function sessionGuard({ env, cwd, configDir, fs = nodeFs, platform, managedFile }) {
  try {
    const settings = settingsPaths({ configDir, cwd, platform, managedFile }).map(f => settingsKeys(f, fs));
    return guardKeys({ env, settings });
  } catch {
    return null;
  }
}

/**
 * The guard of the session this host runs, taken once per spawn (R2-3). `take(args)` reads it (sessionGuard's args: the
 * env the pty is handed, cwd, configDir); `value()` is what every hello sends: null before the first spawn (unknown).
 * A shell host takes none: `take` is never called there, so its value stays null.
 */
function createSpawnGuard({ read = sessionGuard } = {}) {
  let current = null;
  return {
    take(args) { current = read(args); return current; },
    value() { return current; },
  };
}

module.exports = { guardName, settingsPaths, settingsKeys, guardKeys, sessionGuard, createSpawnGuard, FORCE_LOGIN, NON_ROUTING_USE };
