'use strict';
/**
 * host/model-guard.js (PR #291 Dexter 1 / 2, Miguel I1): the model-routing key NAMES a tab's session runs with, from
 * its own pty env and the settings files' `env` blocks. Every settings file here is a FAKE temp file: no test reads
 * the real ~/.claude.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('./tmp-dir');

const guard = require('../host/model-guard');

function folders(files) {
  const root = tmpDir('model-guard-');
  const configDir = path.join(root, 'cfg');
  const cwd = path.join(root, 'proj');
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  }
  return { configDir, cwd };
}

// No managed-settings file on a made-up platform path is the point: `platform` keeps the real machine's out.
const sessionGuard = (o) => guard.sessionGuard({ platform: 'test', ...o });

test('a first-party session with no routing keys answers an empty list', () => {
  const { configDir, cwd } = folders({ 'cfg/settings.json': { env: { FOO: '1' }, model: 'opus' } });
  assert.deepStrictEqual(sessionGuard({ env: { PATH: 'x' }, cwd, configDir }), []);
});

test('pty-only provider: the provider env Jiandu hands the pty (OpenRouter base URL) is found', () => {
  const { configDir, cwd } = folders({});
  // What host/pty-env.js hands a claude session's pty with Jiandu's provider on: the person's env plus the provider's,
  // which main's process.env never holds (written out here: this test stays out of Stryker's pty-env run).
  const env = { PATH: 'x', CLAUDE_CUSTOM_SESSION: '1', ANTHROPIC_BASE_URL: 'https://openrouter.ai/api', ANTHROPIC_AUTH_TOKEN: 'secret' };
  assert.deepStrictEqual(sessionGuard({ env, cwd, configDir }), ['ANTHROPIC_BASE_URL']);
});

test('a settings env block: key names only, from the user, project and local files', () => {
  const { configDir, cwd } = folders({
    'cfg/settings.json': { env: { CLAUDE_CODE_USE_BEDROCK: '1' } },
    'proj/.claude/settings.json': { env: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-4-6' } },
    'proj/.claude/settings.local.json': { env: { ANTHROPIC_BASE_URL: '' } },
  });
  assert.deepStrictEqual(sessionGuard({ env: {}, cwd, configDir }),
    ['ANTHROPIC_BASE_URL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'CLAUDE_CODE_USE_BEDROCK']);
});

test('a pin in the pty env is found; an empty env value is not', () => {
  const { configDir, cwd } = folders({});
  assert.deepStrictEqual(sessionGuard({ env: { ANTHROPIC_DEFAULT_SONNET_MODEL: 'x', ANTHROPIC_BASE_URL: '  ' }, cwd, configDir }),
    ['ANTHROPIC_DEFAULT_SONNET_MODEL']);
});

test('no value ever leaves the guard: only the known key names', () => {
  const { configDir, cwd } = folders({ 'cfg/settings.json': { env: { ANTHROPIC_BASE_URL: 'sk-ant-SECRET', OTHER_KEY: 'sk-ant-SECRET' } } });
  const out = sessionGuard({ env: { ANTHROPIC_API_KEY: 'sk-ant-SECRET' }, cwd, configDir });
  assert.deepStrictEqual(out, ['ANTHROPIC_BASE_URL']);
  assert.ok(!JSON.stringify(out).includes('SECRET'));
});

test('a settings file that is there but corrupt answers null (unknown: the page fails closed)', () => {
  const { configDir, cwd } = folders({ 'proj/.claude/settings.json': '{ "env": {' });
  assert.strictEqual(sessionGuard({ env: {}, cwd, configDir }), null);
});

test('settingsKeys: missing is missing; an env that is not an object adds nothing', () => {
  const { configDir } = folders({ 'cfg/settings.json': { env: ['ANTHROPIC_BASE_URL'] } });
  assert.deepStrictEqual(guard.settingsKeys(path.join(configDir, 'nope.json')), { status: 'missing', keys: [] });
  assert.deepStrictEqual(guard.settingsKeys(path.join(configDir, 'settings.json')), { status: 'ok', keys: [] });
});

test('settingsPaths: the managed file, then user, project and local', () => {
  const p = guard.settingsPaths({ configDir: 'C:/cfg', cwd: 'C:/proj', platform: 'win32' });
  assert.strictEqual(p.length, 4);
  assert.match(p[0], /managed-settings\.json$/);
  assert.strictEqual(p[1], path.join('C:/cfg', 'settings.json'));
  assert.strictEqual(p[3], path.join('C:/proj', '.claude', 'settings.local.json'));
});
