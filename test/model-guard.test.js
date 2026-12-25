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

// --- PR #291 Dexter r2: patterns, not a list ---------------------------------------------------------------------

const cat = require('../app/claude-model-catalog');
// The measured catalogue's tiers (2026-12-22): opus, fable, sonnet, haiku.
const VIEW = cat.parseCatalog({
  version: 2, fetchedAt: 1,
  catalog: { config: {
    models: [
      { id: 'claude-opus-5-6', name: 'Opus 5.6', section: 'main', runtime: { family: 'opus', max_input_tokens: 1000000 } },
      { id: 'claude-fable-5-2', name: 'Fable 5.2', section: 'main', runtime: { family: 'fable', max_input_tokens: 1000000 } },
      { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', section: 'main', runtime: { family: 'sonnet', max_input_tokens: 1000000 } },
      { id: 'claude-haiku-5-5', name: 'Haiku 5.5', section: 'main', runtime: { family: 'haiku', max_input_tokens: 1000000 } },
      { id: 'claude-fable-5-1', name: 'Fable 5.1', section: 'overflow', runtime: { family: 'fable', max_input_tokens: 1000000 } },
    ],
    provider_alias_targets: {
      opus: { default: 'claude-opus-5-6' }, fable: { default: 'claude-fable-5-2' },
      sonnet: { default: 'claude-sonnet-5-6' }, haiku: { default: 'claude-haiku-5-5' },
    },
  } },
});

// R2-1: the CLI 2.1.355 binary's own provider switches, plus one this code has never heard of.
const PROVIDER_SWITCHES = [
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_GATEWAY',
  'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
  'CLAUDE_CODE_USE_NEWTHING', 'ANTHROPIC_BASE_URL',
];

for (const key of PROVIDER_SWITCHES) {
  test(`R2-1: ${key} in the pty env or in a settings env block makes the tab's view null`, () => {
    const { configDir, cwd } = folders({});
    const fromEnv = sessionGuard({ env: { [key]: '1' }, cwd, configDir });
    assert.deepStrictEqual(fromEnv, [key]);
    assert.strictEqual(cat.sessionView(VIEW, fromEnv), null);
    const s = folders({ 'cfg/settings.json': { env: { [key]: '1' } } });
    const fromSettings = sessionGuard({ env: {}, cwd: s.cwd, configDir: s.configDir });
    assert.deepStrictEqual(fromSettings, [key]);
    assert.strictEqual(cat.sessionView(VIEW, fromSettings), null);
  });
}

test('R2-1: the measured non-routing CLAUDE_CODE_USE_* switches are not providers', () => {
  const { configDir, cwd } = folders({});
  const env = { CLAUDE_CODE_USE_POWERSHELL_TOOL: '1', CLAUDE_CODE_USE_NATIVE_FILE_SEARCH: '1', CLAUDE_CODE_USE_COWORK_PLUGINS: '1', CLAUDE_CODE_USE_CCR_V2: '1' };
  assert.deepStrictEqual(sessionGuard({ env, cwd, configDir }), []);
});

test('R2-2: a Fable pin reaches the guard and makes fable a plain alias row, with no Fable banner', () => {
  const { configDir, cwd } = folders({ 'cfg/settings.json': { env: { ANTHROPIC_DEFAULT_FABLE_MODEL: 'claude-fable-5-1' } } });
  const g = sessionGuard({ env: {}, cwd, configDir });
  assert.deepStrictEqual(g, ['ANTHROPIC_DEFAULT_FABLE_MODEL']);
  const v = cat.sessionView(VIEW, g);
  assert.deepStrictEqual(v.tiers.map(t => t.alias), ['opus', 'sonnet', 'haiku']);
  assert.deepStrictEqual(v.plain, ['fable']);
  assert.strictEqual(cat.offerFor({ view: v, running: 'claude-fable-5-1', dismissed: [], turn: 'idle', closedHere: [] }), null);
});

test('R2-2: a pin for any tier, even one not in the catalogue yet, is reported', () => {
  const { configDir, cwd } = folders({});
  assert.deepStrictEqual(sessionGuard({ env: { ANTHROPIC_DEFAULT_MYTHOS_MODEL: 'x' }, cwd, configDir }), ['ANTHROPIC_DEFAULT_MYTHOS_MODEL']);
});

test('R2-4: names are compared upper-cased (Windows env names ignore case)', () => {
  const { configDir, cwd } = folders({ 'cfg/settings.json': { env: { claude_code_use_mantle: '1' } } });
  assert.deepStrictEqual(sessionGuard({ env: { anthropic_base_url: 'https://gw.example' }, cwd, configDir }),
    ['ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_MANTLE']);
  assert.strictEqual(cat.sessionView(VIEW, ['anthropic_base_url']), null);
  assert.deepStrictEqual(cat.sessionView(VIEW, ['anthropic_default_opus_model']).plain, ['opus']);
});

test('R2-1: a managed or user forceLoginMethod other than claudeai / console is a gateway sign-in', () => {
  const root = folders({});
  const managedFile = path.join(root.configDir, 'managed-settings.json');
  for (const [doc, expected] of [
    [{ forceLoginMethod: 'gateway' }, [guard.FORCE_LOGIN]],
    [{ forceLoginGatewayUrl: 'https://gw.example' }, [guard.FORCE_LOGIN]],
    [{ forceLoginMethod: 'claudeai' }, []],
    [{ forceLoginMethod: 'console' }, []],
  ]) {
    fs.writeFileSync(managedFile, JSON.stringify(doc));
    const g = guard.sessionGuard({ env: {}, cwd: root.cwd, configDir: root.configDir, managedFile });
    assert.deepStrictEqual(g, expected, JSON.stringify(doc));
    if (expected.length) assert.strictEqual(cat.sessionView(VIEW, g), null);
  }
  fs.unlinkSync(managedFile);
  fs.writeFileSync(path.join(root.configDir, 'settings.json'), JSON.stringify({ forceLoginMethod: 'gateway' }));
  assert.deepStrictEqual(sessionGuard({ env: {}, cwd: root.cwd, configDir: root.configDir }), [guard.FORCE_LOGIN]);
});

// R2-3: the guard is taken at the spawn and kept: a settings edit mid-session is not re-read.
test('R2-3: createSpawnGuard keeps the spawn-time guard across a settings edit; null before any spawn', () => {
  const { configDir, cwd } = folders({ 'proj/.claude/settings.local.json': { env: { ANTHROPIC_BASE_URL: 'https://gw' } } });
  const g = guard.createSpawnGuard({ read: (a) => guard.sessionGuard({ platform: 'test', ...a }) });
  assert.strictEqual(g.value(), null, 'unknown before the spawn');
  g.take({ env: {}, cwd, configDir });
  assert.deepStrictEqual(g.value(), ['ANTHROPIC_BASE_URL']);
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ env: {} }));
  assert.deepStrictEqual(g.value(), ['ANTHROPIC_BASE_URL'], 'the next hello still sends what the session started with');
  g.take({ env: {}, cwd, configDir });                    // a new spawn reads again
  assert.deepStrictEqual(g.value(), []);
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
