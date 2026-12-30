'use strict';
// host/smoke-test.js's host environment (PR #287 Dexter 3): launchEnv's clean slate, so a run from a terminal inside Jiandu does not
// target that session's folder, port or token, but the two keys a person sets to choose WHAT is smoke-tested pass through.
const test = require('node:test');
const assert = require('node:assert');
const { smokeEnv } = require('../host/smoke-test');

const PARENT = {
  PATH: 'C:\\bin', ELECTRON_RUN_AS_NODE: '1',
  CLAUDE_CUSTOM_CWD: 'C:\\live\\dev', CLAUDE_CUSTOM_PORT: '7774', CLAUDE_CUSTOM_TOKEN: 'parent-token',
  CLAUDE_CUSTOM_SESSION_ID: 'abc', CLAUDE_CUSTOM_PROJECT_ROOT: 'C:\\live',
};

test('the host gets the test\'s own folder, port and token, never the parent session\'s', () => {
  const env = smokeEnv(PARENT, { cwd: 'C:\\here', port: 7699, token: 'mine' });
  assert.strictEqual(env.CLAUDE_CUSTOM_CWD, 'C:\\here');
  assert.strictEqual(env.CLAUDE_CUSTOM_PORT, '7699');
  assert.strictEqual(env.CLAUDE_CUSTOM_TOKEN, 'mine');
  assert.strictEqual(env.CLAUDE_CUSTOM_SESSION_ID, undefined);
  assert.strictEqual(env.CLAUDE_CUSTOM_PROJECT_ROOT, undefined);
  assert.strictEqual(env.ELECTRON_RUN_AS_NODE, undefined);
  assert.strictEqual(env.PATH, 'C:\\bin');
});

test('Dexter 3: CLAUDE_CUSTOM_BIN and CLAUDE_CUSTOM_CONPTY pass through when the caller set them', () => {
  const env = smokeEnv({ ...PARENT, CLAUDE_CUSTOM_BIN: 'D:\\tools\\claude.exe', CLAUDE_CUSTOM_CONPTY: 'builtin' }, { cwd: 'C:\\here', port: 7699, token: 'mine' });
  assert.strictEqual(env.CLAUDE_CUSTOM_BIN, 'D:\\tools\\claude.exe');
  assert.strictEqual(env.CLAUDE_CUSTOM_CONPTY, 'builtin');
});

test('unset, they stay unset (the host\'s own defaults apply)', () => {
  const env = smokeEnv(PARENT, { cwd: 'C:\\here', port: 7699, token: 'mine' });
  assert.strictEqual('CLAUDE_CUSTOM_BIN' in env, false);
  assert.strictEqual('CLAUDE_CUSTOM_CONPTY' in env, false);
});
