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

// --- the unpack path (PR #287 Miguel I5, S3): ensure() with its side effects injected ---------------------------------

const { ensure } = require('../scripts/ensure-electron');
const EDIR = path.join('R', 'node_modules', 'electron');
const ZIP = path.join('cache', 'electron-v33.4.11-win32-x64.zip');
const TAR = path.join('W', 'System32', 'tar.exe');

// An in-memory fs holding electron's package files; `files` adds or overrides entries (relative to EDIR).
function memFs(files = {}) {
  const map = new Map();
  const put = (rel, v) => map.set(path.normalize(path.join(EDIR, rel)), v);
  put('package.json', JSON.stringify({ version: VERSION }));
  put('checksums.json', JSON.stringify({ 'electron-v33.4.11-win32-x64.zip': 'abc' }));
  for (const [k, v] of Object.entries(files)) put(k, v);
  const key = (p) => path.normalize(p);
  return {
    map,
    has: (rel) => map.has(key(path.join(EDIR, rel))),
    get: (rel) => map.get(key(path.join(EDIR, rel))),
    existsSync: (p) => map.has(key(p)),
    readFileSync: (p) => { if (!map.has(key(p))) throw Object.assign(new Error('ENOENT ' + p), { code: 'ENOENT' }); return map.get(key(p)); },
    writeFileSync: (p, v) => { map.set(key(p), String(v)); },
    mkdirSync: () => {},
    renameSync: (a, b) => { map.set(key(b), map.get(key(a))); map.delete(key(a)); },
  };
}

// A tar that "unpacks" the zip into dist the way the real one does, then answers `result`.
function fakeTar(fsx, { result = { status: 0 }, unpacks = ['electron.exe', 'version', 'electron.d.ts'] } = {}) {
  const calls = [];
  const spawn = (bin, args) => {
    calls.push({ bin, args });
    if (result.status === 0) for (const f of unpacks) fsx.writeFileSync(path.join(EDIR, 'dist', f), f === 'version' ? VERSION : '');
    return result;
  };
  return { spawn, calls };
}

function run(fsx, tar, { env = {}, arch = 'x64' } = {}) {
  const downloads = [];
  const download = async (opts) => { downloads.push(opts); return ZIP; };
  const logs = [];
  const p = ensure({ dir: EDIR, platform: 'win32', arch, env, fs: fsx, download, spawn: tar.spawn, systemRoot: 'W', log: (l) => logs.push(l) });
  return { p, downloads, logs };
}

test('unpack: tar unpacks the cached zip into dist, the type file moves up, and path.txt is written last', async () => {
  const fsx = memFs({ 'dist/LICENSES.chromium.html': '' });
  const tar = fakeTar(fsx);
  const { p, downloads, logs } = run(fsx, tar);
  assert.deepStrictEqual(await p, { action: 'unpack', zip: ZIP });
  assert.strictEqual(downloads.length, 1);
  assert.deepStrictEqual({ ...downloads[0], checksums: undefined }, {
    version: VERSION, artifactName: 'electron', platform: 'win32', arch: 'x64', cacheRoot: undefined, checksums: undefined });
  assert.deepStrictEqual(downloads[0].checksums, { 'electron-v33.4.11-win32-x64.zip': 'abc' });
  assert.deepStrictEqual(tar.calls, [{ bin: TAR, args: ['-xf', ZIP, '-C', path.join(EDIR, 'dist')] }]);
  assert.strictEqual(fsx.get('path.txt'), 'electron.exe');
  assert.ok(fsx.has('electron.d.ts') && !fsx.has('dist/electron.d.ts'), 'electron.d.ts moved out of dist');
  assert.strictEqual(logs.length, 1);
  // What it left is what decide() calls complete.
  assert.strictEqual(decide({ dir: EDIR, version: VERSION, platform: 'win32', env: {}, exists: fsx.existsSync, read: fsx.readFileSync }).action, 'ok');
});

test('unpack: the download asks for npm_config_arch when it is set, as electron\'s install.js does', async () => {
  const fsx = memFs();
  const { p, downloads } = run(fsx, fakeTar(fsx), { env: { npm_config_arch: 'ia32' }, arch: 'x64' });
  await p;
  assert.strictEqual(downloads[0].arch, 'ia32');
});

test('unpack: electron_use_remote_checksums sends no local checksums, and electron_config_cache is the cache root', async () => {
  const fsx = memFs();
  const { p, downloads } = run(fsx, fakeTar(fsx), { env: { electron_use_remote_checksums: '1', electron_config_cache: 'C:\\cache' } });
  await p;
  assert.strictEqual(downloads[0].checksums, undefined);
  assert.strictEqual(downloads[0].cacheRoot, 'C:\\cache');
});

test('a complete install downloads nothing and runs no tar', async () => {
  const fsx = memFs({ 'dist/electron.exe': '', 'dist/version': VERSION, 'path.txt': 'electron.exe' });
  const tar = fakeTar(fsx);
  const { p, downloads } = run(fsx, tar);
  assert.deepStrictEqual(await p, { action: 'ok' });
  assert.strictEqual(downloads.length, 0);
  assert.strictEqual(tar.calls.length, 0);
});

test('Miguel S3: no tar.exe (Windows 10 before 1803) is an error that names the cause, and no path.txt is written', async () => {
  const fsx = memFs();
  const tar = fakeTar(fsx, { result: { status: null, error: Object.assign(new Error('spawnSync ' + TAR + ' ENOENT'), { code: 'ENOENT' }) } });
  await assert.rejects(run(fsx, tar).p, (err) => /tar\.exe/.test(err.message) && /Windows 10 1803/.test(err.message));
  assert.strictEqual(fsx.has('path.txt'), false);
});

test('a tar that fails is an error that names its exit code, and no path.txt is written', async () => {
  const fsx = memFs();
  const tar = fakeTar(fsx, { result: { status: 1 } });
  await assert.rejects(run(fsx, tar).p, /exit 1/);
  assert.strictEqual(fsx.has('path.txt'), false);
});

test('a tar that succeeds but leaves no electron.exe is an error, and no path.txt is written', async () => {
  const fsx = memFs();
  const tar = fakeTar(fsx, { unpacks: ['version'] });
  await assert.rejects(run(fsx, tar).p, /electron\.exe is still missing/);
  assert.strictEqual(fsx.has('path.txt'), false);
});

test('a failed download is passed on as the error', async () => {
  const fsx = memFs();
  const p = ensure({ dir: EDIR, platform: 'win32', arch: 'x64', env: {}, fs: fsx, systemRoot: 'W', log: () => {},
    download: async () => { throw new Error('getaddrinfo ENOTFOUND github.com'); }, spawn: () => { throw new Error('tar must not run'); } });
  await assert.rejects(p, /ENOTFOUND/);
});
