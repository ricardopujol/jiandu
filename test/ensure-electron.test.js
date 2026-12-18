'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { decide, electronDir } = require('../scripts/ensure-electron');

// A fake disk: the paths that exist, and the text of the ones that are read. Keys use the platform's separator.
function disk(files) {
  const norm = (p) => path.normalize(p);
  const map = new Map(Object.entries(files).map(([k, v]) => [norm(k), v]));
  return {
    exists: (p) => map.has(norm(p)),
    read: (p) => { if (!map.has(norm(p))) throw new Error('ENOENT ' + p); return map.get(norm(p)); },
  };
}
const DIR = 'E';
const VERSION = '33.4.11';
// A complete install, exactly as electron's install.js leaves it.
const COMPLETE = { 'E/dist/electron.exe': '', 'E/dist/version': VERSION, 'E/path.txt': 'electron.exe' };
const on = (files, extra = {}) => decide({ dir: DIR, version: VERSION, platform: 'win32', env: {}, ...disk(files), ...extra }).action;

test('a complete install is left alone', () => {
  assert.strictEqual(on(COMPLETE), 'ok');
});

test('a dist/version with a leading v counts, as electron\'s own isInstalled() reads it', () => {
  assert.strictEqual(on({ ...COMPLETE, 'E/dist/version': 'v' + VERSION }), 'ok');
});

test('the Node 26 shape (dist holds only the licence file, no path.txt) is unpacked', () => {
  assert.strictEqual(on({ 'E/dist/LICENSES.chromium.html': '' }), 'unpack');
});

test('an exe with no path.txt is unpacked again, because electron reads path.txt to start', () => {
  const { 'E/path.txt': _, ...files } = COMPLETE;
  assert.strictEqual(on(files), 'unpack');
});

test('a path.txt that names another exe is unpacked again', () => {
  assert.strictEqual(on({ ...COMPLETE, 'E/path.txt': 'Electron.app/Contents/MacOS/Electron' }), 'unpack');
});

test('Dexter 4: a path.txt with a line ending is unpacked again, because electron\'s index.js joins it untrimmed', () => {
  assert.strictEqual(on({ ...COMPLETE, 'E/path.txt': 'electron.exe\r\n' }), 'unpack');
  assert.strictEqual(on({ ...COMPLETE, 'E/path.txt': 'electron.exe\n' }), 'unpack');
  assert.strictEqual(on({ ...COMPLETE, 'E/path.txt': ' electron.exe' }), 'unpack');
});

test('Dexter 5: an exe and a right path.txt but no dist/version (a half-unpacked dist) is unpacked', () => {
  const { 'E/dist/version': _, ...files } = COMPLETE;
  assert.strictEqual(on(files), 'unpack');
});

test('Dexter 5: a dist/version of another electron version is unpacked', () => {
  assert.strictEqual(on({ ...COMPLETE, 'E/dist/version': '33.4.10' }), 'unpack');
  assert.strictEqual(on({ ...COMPLETE, 'E/dist/version': VERSION + '\n' }), 'unpack');
});

test('path.txt named right but no exe on disk is unpacked', () => {
  const { 'E/dist/electron.exe': _, ...files } = COMPLETE;
  assert.strictEqual(on(files), 'unpack');
});

test('the user asked electron to skip its binary: nothing is done', () => {
  assert.strictEqual(on({}, { env: { ELECTRON_SKIP_BINARY_DOWNLOAD: '1' } }), 'skip');
  assert.strictEqual(on({}, { env: { ELECTRON_OVERRIDE_DIST_PATH: 'X' } }), 'skip');
});

test('an empty skip variable does not count as set', () => {
  assert.strictEqual(on({}, { env: { ELECTRON_SKIP_BINARY_DOWNLOAD: '' } }), 'unpack');
});

test('other platforms are left to electron itself', () => {
  assert.strictEqual(on({}, { platform: 'linux' }), 'skip');
});

test('Dexter 6: an install for another platform (npm_config_platform, as electron\'s install.js reads it) is left alone', () => {
  assert.strictEqual(on({}, { env: { npm_config_platform: 'linux' } }), 'skip');
  assert.strictEqual(on({ 'E/path.txt': 'electron' }, { env: { npm_config_platform: 'linux' } }), 'skip');
});

test('npm_config_platform=win32 is this platform: a broken install is still unpacked', () => {
  assert.strictEqual(on({}, { env: { npm_config_platform: 'win32' } }), 'unpack');
  assert.strictEqual(on({}, { env: { npm_config_platform: '' } }), 'unpack');
});

test('no electron package installed (a production-only install): nothing is done', () => {
  assert.strictEqual(on({}, { dir: null }), 'skip');
});

test('Dexter 7: electron is looked for only in this repo\'s own node_modules', () => {
  const repo = path.join('C:', 'src', 'shell', 'jiandu');
  const own = path.join(repo, 'node_modules', 'electron');
  assert.strictEqual(electronDir({ repo, exists: (p) => p === path.join(own, 'package.json') }), own);
});

test('Dexter 7: an electron in a parent folder\'s node_modules is never used (an --omit=dev install skips)', () => {
  const repo = path.join('C:', 'src', 'shell', 'jiandu');
  const parent = path.join('C:', 'src', 'shell', 'node_modules', 'electron', 'package.json');
  assert.strictEqual(electronDir({ repo, exists: (p) => p === parent }), null);
});
