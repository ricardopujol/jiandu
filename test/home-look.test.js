'use strict';
/**
 * app/home-look.js: each Home card's colours and still picture, read from its project's look (decided 2026-12-19, D1 and D2: a band
 * across the card's head in the project's app colour, its name in the text colour, a line in the accent colour; a still frame of the
 * project's own picture or video under the project's veil). The reads are real files in a temp folder, through host/style.js readLook.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('./tmp-dir');
const { readLook } = require('../host/style');
const { projectOf } = require('../host/project-layout');
const { DEFAULT_THEME, resolveTheme } = require('../host/themes');
const { SAFE_LOOK_LIGHT } = require('../host/look');
const { cardLook, createHomeLooks, readLooksOffThread, noFollow, LOOK_MAX_AGE_MS, READ_TIMEOUT_MS, SLOW_RETRY_MS } = require('../app/home-look');
const { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } = require('../host/background-media');

const BASE = DEFAULT_THEME.chrome;
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(16)]);   // an mp4's first box
const HEX = /^#[0-9a-f]{6}$/;

// A flat project folder (a git repo of its own: projectOf places it), with an optional look and files in its .claude-custom\.
function project({ look, raw, files = {} } = {}) {
  const root = tmpDir('cc-home-look-');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/develop\n');
  const dir = path.join(root, '.claude-custom');
  if (look !== undefined || raw !== undefined || Object.keys(files).length) fs.mkdirSync(dir, { recursive: true });
  if (look !== undefined) fs.writeFileSync(path.join(dir, 'look.json'), JSON.stringify(look));
  if (raw !== undefined) fs.writeFileSync(path.join(dir, 'look.json'), raw);
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  return root;
}
const deps = (over = {}) => ({ projectOf, readLook: (dir) => readLook(dir), resolveTheme: () => DEFAULT_THEME, ...over });

test('a look with its own colours: the band is the app colour, the name the text colour, the line the accent colour', () => {
  const root = project({ look: { version: 1, appColor: '#11360C', textColor: '#e8f0e0', accentColor: '#f0c040', darkness: 0.3 } });
  const l = cardLook(root, deps());
  assert.strictEqual(l.bg, '#11360c');
  assert.strictEqual(l.text, '#e8f0e0');
  assert.strictEqual(l.accent, '#f0c040');
  assert.strictEqual(l.darkness, 0.3);
  assert.strictEqual(l.light, false);
  assert.strictEqual(l.picture, null);
});

test('a container project: the look is read from its dev\\ checkout, as its window reads it', () => {
  const container = tmpDir('cc-home-look-c-');
  const dev = path.join(container, 'dev');
  fs.mkdirSync(path.join(dev, '.git'), { recursive: true });
  fs.writeFileSync(path.join(dev, '.git', 'HEAD'), 'ref: refs/heads/develop\n');
  fs.mkdirSync(path.join(dev, '.claude-custom'));
  fs.writeFileSync(path.join(dev, '.claude-custom', 'look.json'), JSON.stringify({ appColor: '#0e230b' }));
  assert.strictEqual(cardLook(container, deps()).bg, '#0e230b');
});

test('no look.json, a corrupt one, a folder that is gone: the registry theme\'s colours, no picture, never a throw', () => {
  const want = { bg: BASE.bg, text: BASE.text, accent: BASE.accent, darkness: 0.5, light: false, picture: null };
  assert.deepStrictEqual(cardLook(project(), deps()), want, 'no look.json');
  assert.deepStrictEqual(cardLook(project({ raw: '{ not json' }), deps()), want, 'corrupt');
  assert.deepStrictEqual(cardLook(project({ raw: '[1,2]' }), deps()), want, 'not an object');
  assert.deepStrictEqual(cardLook(path.join(tmpDir('cc-home-look-gone-'), 'gone'), deps()), want, 'a folder that is gone');
});

test('the registry theme is the base: a project with no colour of its own gets the theme\'s; a look overrides only what it set', () => {
  const registryDir = tmpDir('cc-home-look-reg-');
  fs.mkdirSync(path.join(registryDir, 'themes'));
  fs.writeFileSync(path.join(registryDir, 'projects.json'), JSON.stringify({ '*': 'sea' }));
  fs.writeFileSync(path.join(registryDir, 'themes', 'sea.json'), JSON.stringify({ chrome: { bg: '#0a1f33', text: '#d6e6f5', accent: '#3fb0c0' } }));
  const theme = (root) => resolveTheme(root, { registryDir });
  const plain = cardLook(project(), deps({ resolveTheme: theme }));
  assert.deepStrictEqual([plain.bg, plain.text, plain.accent], ['#0a1f33', '#d6e6f5', '#3fb0c0']);
  const own = cardLook(project({ look: { accentColor: '#f0c040' } }), deps({ resolveTheme: theme }));
  assert.deepStrictEqual([own.bg, own.text, own.accent], ['#0a1f33', '#d6e6f5', '#f0c040']);
});

test('a light-mode look: light, and its band is a light surface (a missing or dark app colour becomes the light palette\'s own)', () => {
  const own = cardLook(project({ look: { mode: 'light', appColor: '#f2efe6', textColor: '#2a2620', accentColor: '#9a4a00', darkness: 0.4 } }), deps());
  assert.strictEqual(own.light, true);
  assert.strictEqual(own.bg, '#f2efe6');
  assert.strictEqual(own.text, '#2a2620');
  const none = cardLook(project({ look: { mode: 'light' } }), deps());
  assert.strictEqual(none.light, true);
  assert.strictEqual(none.bg, SAFE_LOOK_LIGHT.appColor);
  assert.strictEqual(none.text, SAFE_LOOK_LIGHT.textColor);
});

test('a look whose text colour is null (church-project): the base text, kept readable on the band', () => {
  const l = cardLook(project({ look: { appColor: '#3a1020', textColor: null } }), deps());
  assert.strictEqual(l.bg, '#3a1020');
  assert.match(l.text, HEX);
  assert.notStrictEqual(l.text, null);
});

test('a picture: the band gets the image as a file: URL, with its setAt as the version', () => {
  const root = project({ look: { appColor: '#202020', darkness: 0.6, background: { file: 'background.png', setAt: '2026-12-01T10:00:00.000Z' } },
    files: { 'background.png': 'png' } });
  const l = cardLook(root, deps());
  assert.strictEqual(l.picture.kind, 'image');
  assert.match(l.picture.url, /^file:\/\/\/.*\/\.claude-custom\/background\.png\?v=2026-12-01T10%3A00%3A00\.000Z$/);
  const st = fs.statSync(path.join(root, '.claude-custom', 'background.png'));
  assert.strictEqual(l.picture.key, `${l.picture.url}|${st.mtimeMs}|${st.size}`, 'the still\'s key: path + mtime + size (PR #289 Dexter 1)');
  assert.strictEqual(l.darkness, 0.6);
});

test('a video: kind video (the page shows one still frame of it)', () => {
  const root = project({ look: { appColor: '#202020', background: { file: 'background.mp4', setAt: null } }, files: { 'background.mp4': MP4 } });
  const l = cardLook(root, deps());
  assert.strictEqual(l.picture.kind, 'video');
  assert.match(l.picture.url, /^file:\/\/\/.*\/\.claude-custom\/background\.mp4$/);
});

test('colour mode, or a picture missing on disk: no picture, the plain app colour', () => {
  const colour = project({ look: { appColor: '#202020', backgroundMode: 'colour', background: { file: 'background.png', setAt: null } },
    files: { 'background.png': 'png' } });
  assert.strictEqual(cardLook(colour, deps()).picture, null);
  const gone = project({ look: { appColor: '#202020', background: { file: 'background.png', setAt: null } } });
  assert.strictEqual(cardLook(gone, deps()).picture, null);
});

test('any read that throws (the look, the theme, the layout) falls back to the base colours, never a throw', () => {
  const boom = () => { throw new Error('EBUSY'); };
  const want = { bg: BASE.bg, text: BASE.text, accent: BASE.accent, darkness: 0.5, light: false, picture: null };
  assert.deepStrictEqual(cardLook('C:\\nowhere', deps({ readLook: boom })), want);
  assert.deepStrictEqual(cardLook('C:\\nowhere', deps({ readLook: boom, resolveTheme: boom, projectOf: boom })), want);
  assert.deepStrictEqual(cardLook(null, deps()), want, 'no root at all');
});

test('a theme whose colours are not hex: each bad one falls back to the default theme\'s', () => {
  const l = cardLook(project(), deps({ resolveTheme: () => ({ chrome: { bg: 'red', text: '#ABCDEF', accent: null } }) }));
  assert.strictEqual(l.bg, BASE.bg);
  assert.strictEqual(l.text, '#abcdef');
  assert.strictEqual(l.accent, BASE.accent);
});

// PR #289 Miguel Y4, Dexter 3: the copy is checked before the page is told to load it, as the project window checks a background it
// takes in (host/background-media.js): a regular file, not a link (lstat, never followed), under its kind's size cap, and a video's
// first bytes fit its extension. Anything else: no picture.
const stats = (real, over) => Object.assign(Object.create(Object.getPrototypeOf(real)), real, over);
test('the copy is checked first: a link, a folder, an empty or over-size file, or a video whose first bytes do not fit: no picture', (t) => {
  const look = (file) => ({ appColor: '#202020', background: { file, setAt: null } });
  const big = project({ look: look('background.png'), files: { 'background.png': 'png' } });
  const sized = (size) => ({ fsImpl: { ...fs, lstatSync: (p) => stats(fs.lstatSync(p), { size }) } });
  assert.strictEqual(cardLook(big, deps(sized(MAX_IMAGE_BYTES + 1))).picture, null, 'over the image cap');
  assert.strictEqual(cardLook(big, deps(sized(0))).picture, null, 'empty');
  assert.ok(cardLook(big, deps(sized(MAX_IMAGE_BYTES))).picture, 'at the cap');
  const vid = project({ look: look('background.mp4'), files: { 'background.mp4': MP4 } });
  assert.strictEqual(cardLook(vid, deps(sized(MAX_VIDEO_BYTES + 1))).picture, null, 'over the video cap');
  const fake = project({ look: look('background.webm'), files: { 'background.webm': 'not a webm at all' } });
  assert.strictEqual(cardLook(fake, deps()).picture, null, 'a webm that does not open with the EBML header');
  const dir = project({ look: look('background.png') });
  fs.mkdirSync(path.join(dir, '.claude-custom', 'background.png'));
  assert.strictEqual(cardLook(dir, deps()).picture, null, 'a folder named like the copy');
  const linked = project({ look: look('background.png'), files: { 'target.png': 'png' } });
  try {
    fs.symlinkSync(path.join(linked, '.claude-custom', 'target.png'), path.join(linked, '.claude-custom', 'background.png'), 'file');
  } catch (err) {
    t.skip(`this machine cannot make a symlink (${err.code})`);
    return;
  }
  assert.strictEqual(cardLook(linked, deps()).picture, null, 'a link is refused, wherever it points');
});

test('noFollow: the look\'s "is the copy there" never follows a link (no contact with what a link points at)', () => {
  const asked = [];
  const stub = { existsSync: () => { throw new Error('existsSync follows links'); }, lstatSync: (p) => { asked.push(p); if (p === 'gone') throw new Error('ENOENT'); return {}; } };
  const nf = noFollow(stub);
  assert.strictEqual(nf.existsSync('C:\\p\\background.png'), true);
  assert.strictEqual(nf.existsSync('gone'), false);
  assert.deepStrictEqual(asked, ['C:\\p\\background.png', 'gone']);
  let seen = null;
  cardLook(project(), deps({ readLook: (dir, opts) => { seen = opts && opts.fsImpl; return null; } }));
  assert.ok(seen && typeof seen.existsSync === 'function', 'cardLook hands readLook a filesystem');
  assert.notStrictEqual(seen.existsSync, fs.existsSync, 'and not the one that follows links');
});

// PR #289 Dexter 5, Miguel S7: a look is never read on Electron main. createHomeLooks answers from what it keeps, at once, and asks
// readMany (a worker thread: readLooksOffThread) for what is missing or old, one batch at a time; what lands is kept and onChange()
// asks main for a sync. A batch that does not answer in READ_TIMEOUT_MS is stopped; a card it did not answer keeps its last look and
// is not asked again for SLOW_RETRY_MS (an offline mapped drive is not asked at every beat).
const flush = () => new Promise((r) => setImmediate(r));
function looksWith({ answer = (root) => ({ bg: root.endsWith('a') ? '#0000aa' : '#0000bb' }), hang = () => false, timeoutMs = 50 } = {}) {
  const h = { time: 1000, batches: [], changes: 0, aborted: 0 };
  h.looks = createHomeLooks({
    now: () => h.time, timeoutMs, onChange: () => { h.changes += 1; },
    readMany: (items, { onLook, signal }) => {
      h.batches.push(items.map((i) => i.root));
      signal.addEventListener('abort', () => { h.aborted += 1; });
      for (const { key, root } of items) if (!hang(root)) onLook(key, answer(root));
      return items.some((i) => hang(i.root)) ? new Promise(() => {}) : Promise.resolve();
    },
  });
  return h;
}

test('createHomeLooks: never reads on the caller\'s turn; one batch for the cards it lacks; onChange once it lands', async () => {
  const h = looksWith();
  const started = Date.now();
  assert.strictEqual(h.looks.of('k1', 'C:\\a'), null, 'nothing kept yet: Home\'s own colours for now');
  assert.strictEqual(h.looks.of('k2', 'C:\\b'), null);
  assert.ok(Date.now() - started < 20, 'of() answered at once');
  assert.strictEqual(h.batches.length, 0, 'no read on the caller\'s turn');
  await h.looks.settle();
  assert.deepStrictEqual(h.batches, [['C:\\a', 'C:\\b']], 'one batch for both');
  assert.strictEqual(h.changes, 1);
  assert.deepStrictEqual(h.looks.of('k1', 'C:\\a'), { bg: '#0000aa' });
  await h.looks.settle();
  assert.strictEqual(h.batches.length, 1, 'kept: no new read');
});

test('createHomeLooks: one read per card per LOOK_MAX_AGE_MS; the old look answers while the new one is read; a same look is no change', async () => {
  const h = looksWith();
  h.looks.of('k1', 'C:\\a');
  await h.looks.settle();
  h.time += LOOK_MAX_AGE_MS - 1;
  h.looks.of('k1', 'C:\\a');
  await h.looks.settle();
  assert.strictEqual(h.batches.length, 1, 'still fresh');
  h.time += 1;
  assert.deepStrictEqual(h.looks.of('k1', 'C:\\a'), { bg: '#0000aa' }, 'old: still answered while it is read again');
  await h.looks.settle();
  assert.strictEqual(h.batches.length, 2, 'old: read again');
  assert.strictEqual(h.changes, 1, 'the same look again is no change');
  assert.strictEqual(h.looks.of('k1', 'C:\\moved'), null, 'a card whose root changed has no look until its own is read');
  await h.looks.settle();
  assert.strictEqual(h.batches.length, 3);
});

test('createHomeLooks: no second batch while one is out; what was asked meanwhile goes in the next', async () => {
  let release;
  const batches = [];
  const looks = createHomeLooks({ now: () => 1, timeoutMs: 1000, onChange: () => {},
    readMany: (items, { onLook }) => { batches.push(items.map((i) => i.root)); return new Promise((r) => { release = () => { for (const i of items) onLook(i.key, { bg: '#000000' }); r(); }; }); } });
  looks.of('k1', 'C:\\a');
  await flush();
  looks.of('k2', 'C:\\b');
  looks.of('k1', 'C:\\a');
  await flush();
  assert.deepStrictEqual(batches, [['C:\\a']], 'one batch out at a time');
  release();
  await looks.settle();
  await flush();
  assert.deepStrictEqual(batches, [['C:\\a'], ['C:\\b']], 'the card asked meanwhile, and only it');
  release();
  await looks.settle();
});

test('createHomeLooks with a slow disk (a stubbed read that never answers): of() still answers at once, the batch is stopped, the card is not asked again per beat', async () => {
  const h = looksWith({ hang: (root) => root === 'Z:\\offline' });
  h.looks.of('ka', 'C:\\a');
  await h.looks.settle();
  h.time += LOOK_MAX_AGE_MS;
  const t0 = Date.now();
  assert.deepStrictEqual(h.looks.of('ka', 'C:\\a'), { bg: '#0000aa' });
  assert.strictEqual(h.looks.of('kz', 'Z:\\offline'), null);
  assert.ok(Date.now() - t0 < 20, 'answered at once, whatever the disk does');
  await h.looks.settle();
  assert.strictEqual(h.aborted, 1, 'the batch was stopped at its time limit');
  assert.deepStrictEqual(h.looks.of('ka', 'C:\\a'), { bg: '#0000aa' }, 'a card the batch answered before it stopped is kept');
  assert.strictEqual(h.looks.of('kz', 'Z:\\offline'), null, 'the slow card: no look');
  h.time += LOOK_MAX_AGE_MS * 3;
  h.looks.of('kz', 'Z:\\offline');
  await h.looks.settle();
  assert.strictEqual(h.batches.filter((b) => b.includes('Z:\\offline')).length, 1, 'not asked again at each beat');
  h.time += SLOW_RETRY_MS;
  h.looks.of('kz', 'Z:\\offline');
  await h.looks.settle();
  assert.strictEqual(h.batches.filter((b) => b.includes('Z:\\offline')).length, 2, 'asked again after SLOW_RETRY_MS');
  assert.ok(READ_TIMEOUT_MS > 0 && READ_TIMEOUT_MS <= 5000, 'the real time limit is short');
});

test('createHomeLooks: a batch that fails is no answer (its cards keep their last look, and wait SLOW_RETRY_MS)', async () => {
  let fail = false;
  const batches = [];
  const looks = createHomeLooks({ now: () => 1, onChange: () => {}, timeoutMs: 1000,
    readMany: (items, { onLook }) => { batches.push(items.length); if (fail) return Promise.reject(new Error('worker died')); for (const i of items) onLook(i.key, { bg: '#111111' }); return Promise.resolve(); } });
  looks.of('k', 'C:\\a');
  await looks.settle();
  fail = true;
  looks.of('k2', 'C:\\b');
  await looks.settle();
  assert.strictEqual(looks.of('k2', 'C:\\b'), null);
  assert.deepStrictEqual(looks.of('k', 'C:\\a'), { bg: '#111111' });
});

test('createHomeLooks, Dexter 4: a look changed just after a read shows by the read after LOOK_MAX_AGE_MS: the next 30 s beat at the latest (about 60 s), not "within 30 s"', async () => {
  let colour = '#0000aa';
  const h = looksWith({ answer: () => ({ bg: colour }) });
  const T = 1000;
  h.time = T + 2_000;                       // the beat at T read the sources; its sync runs at T + 2 s and reads the look
  h.looks.of('k', 'C:\\a');
  await h.looks.settle();
  colour = '#00aa00';                       // the look changes at T + 3 s; a look edit pushes nothing
  h.time = T + 30_000;                      // the next beat: the kept look is 28 s old, so it is still the answer
  h.looks.of('k', 'C:\\a');
  await h.looks.settle();
  assert.deepStrictEqual(h.looks.of('k', 'C:\\a'), { bg: '#0000aa' });
  h.time = T + 60_000;                      // the beat after: old, read again; the new look lands and onChange asks for a sync
  h.looks.of('k', 'C:\\a');
  await h.looks.settle();
  assert.deepStrictEqual(h.looks.of('k', 'C:\\a'), { bg: '#00aa00' });
  assert.strictEqual(h.changes, 2);
});

test('readLooksOffThread: a real worker reads each card\'s look off the main thread; a UNC root is never read (Home\'s own colours)', async () => {
  const root = project({ look: { version: 1, appColor: '#11360C', textColor: '#e8f0e0', accentColor: '#f0c040' } });
  const got = new Map();
  await readLooksOffThread([{ key: 'a', root }, { key: 'u', root: '\\\\server\\share\\p' }], { onLook: (k, l) => got.set(k, l), signal: new AbortController().signal,
    registryDir: tmpDir('cc-home-look-reg-') });
  assert.strictEqual(got.get('a').bg, '#11360c');
  assert.strictEqual(got.get('a').accent, '#f0c040');
  assert.strictEqual(got.get('u'), null);
});

test('readLooksOffThread: a stop ends it at once, and nothing lands after', async () => {
  const ac = new AbortController();
  const got = [];
  const p = readLooksOffThread([{ key: 'a', root: project() }], { onLook: (k) => got.push(k), signal: ac.signal, registryDir: tmpDir('cc-home-look-reg-') });
  ac.abort();
  await p;
  await new Promise((r) => setTimeout(r, 300));
  assert.deepStrictEqual(got, []);
});
