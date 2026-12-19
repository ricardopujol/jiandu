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
const { cardLook, createHomeLooks, LOOK_MAX_AGE_MS } = require('../app/home-look');

const BASE = DEFAULT_THEME.chrome;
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
  assert.strictEqual(l.darkness, 0.6);
});

test('a video: kind video (the page shows one still frame of it)', () => {
  const root = project({ look: { appColor: '#202020', background: { file: 'background.mp4', setAt: null } }, files: { 'background.mp4': 'mp4' } });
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

test('createHomeLooks: one read per card for LOOK_MAX_AGE_MS, read again after it or after clear()', () => {
  let time = 1000;
  const reads = [];
  const looks = createHomeLooks({ read: (root) => { reads.push(root); return { bg: '#000000' }; }, now: () => time });
  assert.deepStrictEqual(looks.of('k1', 'C:\\a'), { bg: '#000000' });
  looks.of('k1', 'C:\\a');
  looks.of('k2', 'C:\\b');
  assert.deepStrictEqual(reads, ['C:\\a', 'C:\\b']);
  time += LOOK_MAX_AGE_MS - 1;
  looks.of('k1', 'C:\\a');
  assert.strictEqual(reads.length, 2, 'still fresh');
  time += 1;
  looks.of('k1', 'C:\\a');
  assert.strictEqual(reads.length, 3, 'stale: read again');
  looks.clear();
  looks.of('k2', 'C:\\b');
  assert.strictEqual(reads.length, 4, 'cleared: read again');
});

test('createHomeLooks: a read that throws is null (the page then draws Home\'s own colours), and is not kept', () => {
  let fail = true;
  const looks = createHomeLooks({ read: () => { if (fail) throw new Error('x'); return { bg: '#111111' }; }, now: () => 1 });
  assert.strictEqual(looks.of('k', 'C:\\a'), null);
  fail = false;
  assert.deepStrictEqual(looks.of('k', 'C:\\a'), { bg: '#111111' });
});
