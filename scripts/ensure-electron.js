'use strict';
/**
 * npm postinstall: make sure Electron's binary is really on disk.
 *
 * On Node 26 (seen with Electron 33's install.js) the extract step stops after one entry and still exits 0:
 * node_modules/electron/dist holds only LICENSES.chromium.html, and `npm start` then fails with "Electron failed
 * to install correctly". BACKLOG #238. This script checks the install the way electron itself does (path.txt, dist/version,
 * dist/electron.exe; see decide) and, when it is not complete, unpacks the zip electron already downloaded (its cache, via @electron/get; downloaded again only if the
 * cache is empty) with Windows' own tar.exe, then writes path.txt the way electron's install.js does.
 *
 * Windows only (the app is Windows only). Honours ELECTRON_SKIP_BINARY_DOWNLOAD and ELECTRON_OVERRIDE_DIST_PATH.
 * A complete install costs one file read and one stat: nothing is downloaded or unpacked.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const EXE = 'electron.exe';

/**
 * What to do, from the disk and the environment alone. Pure apart from the two disk functions it is given.
 * `version` is electron's package version. The check is electron's own, never more lenient: index.js joins path.txt to dist
 * UNTRIMMED (so "electron.exe\r\n" names no file), and install.js's isInstalled() wants dist/version, minus a leading "v",
 * to equal the package version (so a dist that holds the exe but not the rest of the zip is not complete).
 */
function decide({ dir, version, platform, env, exists, read }) {
  if (platform !== 'win32' || !dir) return { action: 'skip' };
  // Electron's install.js downloads for npm_config_platform when it is set: a binary for another platform is the user's choice.
  if (env.npm_config_platform && env.npm_config_platform !== 'win32') return { action: 'skip' };
  if (env.ELECTRON_SKIP_BINARY_DOWNLOAD || env.ELECTRON_OVERRIDE_DIST_PATH) return { action: 'skip' };
  const text = (p) => { try { return String(read(p)); } catch { return null; } };
  const named = text(path.join(dir, 'path.txt'));
  const distVersion = text(path.join(dir, 'dist', 'version'));
  const complete = named === EXE && distVersion !== null && distVersion.replace(/^v/, '') === version
    && exists(path.join(dir, 'dist', EXE));
  return { action: complete ? 'ok' : 'unpack' };
}

/**
 * This repo's own node_modules\electron, or null. Never require.resolve: that walks up to every parent folder's node_modules,
 * so an --omit=dev install (no electron here) would repair, download into, another project's electron (PR #287 Dexter 7).
 */
function electronDir({ repo = path.join(__dirname, '..'), exists = fs.existsSync } = {}) {
  const dir = path.join(repo, 'node_modules', 'electron');
  return exists(path.join(dir, 'package.json')) ? dir : null;
}

async function main() {
  const dir = electronDir();
  const env = process.env;
  const version = dir ? require(path.join(dir, 'package.json')).version : null;
  const { action } = decide({ dir, version, platform: process.platform, env, exists: fs.existsSync, read: (p) => fs.readFileSync(p, 'utf8') });
  if (action !== 'unpack') return 0;

  const { downloadArtifact } = require(require.resolve('@electron/get', { paths: [dir] }));
  // The same request electron's install.js makes, so the zip it already cached is the one returned.
  const remoteChecksums = env.electron_use_remote_checksums ?? env.npm_config_electron_use_remote_checksums;
  const zip = await downloadArtifact({
    version, artifactName: 'electron', platform: 'win32', arch: env.npm_config_arch || process.arch,
    cacheRoot: env.electron_config_cache,
    checksums: remoteChecksums ? undefined : require(path.join(dir, 'checksums.json')),
  });

  const dist = path.join(dir, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  const tar = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const r = spawnSync(tar, ['-xf', zip, '-C', dist], { stdio: 'inherit' });
  if (r.error || r.status !== 0) throw new Error(`tar could not unpack ${zip}: ${r.error ? r.error.message : 'exit ' + r.status}`);

  // Same two steps as electron's install.js after its extract.
  const typeDefs = path.join(dist, 'electron.d.ts');
  if (fs.existsSync(typeDefs)) fs.renameSync(typeDefs, path.join(dir, 'electron.d.ts'));
  if (!fs.existsSync(path.join(dist, EXE))) throw new Error(`${EXE} is still missing after unpacking ${zip}`);
  fs.writeFileSync(path.join(dir, 'path.txt'), EXE);
  console.log(`[ensure-electron] electron's own install left no ${EXE}; unpacked ${path.basename(zip)} with tar.exe`);
  return 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code), (err) => {
    console.error(`[ensure-electron] ${err.message}`);
    console.error('[ensure-electron] Electron is not installed correctly. Delete node_modules\\electron and run `npm ci` again.');
    process.exit(1);
  });
}

module.exports = { decide, electronDir };
