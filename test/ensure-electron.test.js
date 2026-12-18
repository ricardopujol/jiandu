'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { decide } = require('../scripts/ensure-electron');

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

test('a complete install is left alone', () => {
  const d = disk({ 'E/dist/electron.exe': '', 'E/path.txt': 'electron.exe' });
  assert.strictEqual(decide({ dir: DIR, platform: 'win32', env: {}, ...d }).action, 'ok');
});

test('the Node 26 shape (dist holds only the licence file, no path.txt) is unpacked', () => {
  const d = disk({ 'E/dist/LICENSES.chromium.html': '' });
  assert.strictEqual(decide({ dir: DIR, platform: 'win32', env: {}, ...d }).action, 'unpack');
});

test('an exe with no path.txt is unpacked again, because electron reads path.txt to start', () => {
  const d = disk({ 'E/dist/electron.exe': '' });
  assert.strictEqual(decide({ dir: DIR, platform: 'win32', env: {}, ...d }).action, 'unpack');
});

test('a path.txt that names another exe is unpacked again', () => {
  const d = disk({ 'E/dist/electron.exe': '', 'E/path.txt': 'Electron.app/Contents/MacOS/Electron' });
  assert.strictEqual(decide({ dir: DIR, platform: 'win32', env: {}, ...d }).action, 'unpack');
});

test('path.txt named right but no exe on disk is unpacked', () => {
  const d = disk({ 'E/path.txt': 'electron.exe' });
  assert.strictEqual(decide({ dir: DIR, platform: 'win32', env: {}, ...d }).action, 'unpack');
});

test('the user asked electron to skip its binary: nothing is done', () => {
  const d = disk({});
  assert.strictEqual(decide({ dir: DIR, platform: 'win32', env: { ELECTRON_SKIP_BINARY_DOWNLOAD: '1' }, ...d }).action, 'skip');
  assert.strictEqual(decide({ dir: DIR, platform: 'win32', env: { ELECTRON_OVERRIDE_DIST_PATH: 'X' }, ...d }).action, 'skip');
});

test('an empty skip variable does not count as set', () => {
  const d = disk({});
  assert.strictEqual(decide({ dir: DIR, platform: 'win32', env: { ELECTRON_SKIP_BINARY_DOWNLOAD: '' }, ...d }).action, 'unpack');
});

test('other platforms are left to electron itself', () => {
  assert.strictEqual(decide({ dir: DIR, platform: 'linux', env: {}, ...disk({}) }).action, 'skip');
});

test('no electron package installed (a production-only install): nothing is done', () => {
  assert.strictEqual(decide({ dir: null, platform: 'win32', env: {}, ...disk({}) }).action, 'skip');
});
