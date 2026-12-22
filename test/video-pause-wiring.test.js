'use strict';
/**
 * #213 / #226 wiring, read from the source like test/lean-wiring.test.js: the pieces are tested on their own (app/video-pause.js,
 * app/playback-bridge.js, app/home-controller.js, app/bg-media-display.js); these pin that they are CONNECTED, which only a real window
 * proves (verify/probe-video-pause.js does).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { rendererSource } = require('./renderer-source');
const { mainProcessSource } = require('./main-source');

const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/[^\n]*/gm, '');
const MAIN = strip(mainProcessSource());
const RENDERER = strip(rendererSource());
const HTML = fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer.html'), 'utf8');

test('main holds ONE pause for the app\'s life, made with no store (V3: never saved)', () => {
  assert.match(MAIN, /const videoPause = createVideoPause\(\{\s*onChange:/);
  assert.doesNotMatch(MAIN, /createVideoPause\(\{[^}]*store/);
});

test('a change is pushed to every watched window; Home gets ONE push per toggle, the ask\'s own (Miguel G2)', () => {
  const made = MAIN.match(/const videoPause = createVideoPause\(\{[\s\S]*?\n\}\);/);
  assert.ok(made, 'the pause is made in main');
  assert.match(made[0], /onChange: \(\) => \{\s*if \(playback\) playback\.recheck\(\);\s*\}/);
  assert.doesNotMatch(made[0], /syncSoon|homeController/, 'the controller publishes after the ask; a second sync here pushed Home twice');
});

test('the playback push carries the pause, so a window opened later asks it on load (V3)', () => {
  assert.match(MAIN, /registerPlaybackHandlers\(\{[\s\S]{0,200}?videosPaused: \(\) => videoPause\.get\(\) \}\)/);
});

test('Home\'s controller gets the pause as its machine deps', () => {
  assert.match(MAIN, /machine: \{ videosPaused: \(\) => videoPause\.get\(\), setVideosPaused: \(on\) => videoPause\.set\(on\) \}/);
});

test('the page feeds the play rule main\'s pause and lean itself (#226: no video at all while lean)', () => {
  assert.match(RENDERER, /bgPlayback\.videosPaused = s\.videosPaused === true;/);
  assert.match(RENDERER, /videosPaused: bgPlayback\.videosPaused,/);
  assert.match(RENDERER, /lean: leanOn,[^\n]*\n\s*\}/, 'the background play rule is fed lean, not the old focused rule');
  assert.doesNotMatch(RENDERER, /leanHeld\(\)/, 'the focused-in-lean rule is gone with #226 L1');
});

test('an unloaded video (no src) never counts as a broken one', () => {
  assert.match(RENDERER, /if \(el !== bgVideoEl \|\| !el\.getAttribute\('src'\)\) return;/);
});

test('#226 L1: lean paints the lean colour on #bg in ONE rule, and no picture, video or veil shows', () => {
  assert.match(HTML, /--lean-colour: color-mix\(in srgb, var\(--bg\) 32%, #07080b\);/);
  // a light look mixes toward near-white instead (dark text must read on it: the light veil's rule); one rule per look mode
  assert.match(HTML, /html\[data-look-mode="light"\] body\.lean \{ --lean-colour: color-mix\(in srgb, var\(--bg\) 32%, #f4f4f6\); \}/);
  assert.strictEqual((HTML.match(/--lean-colour:/g) || []).length, 2, 'one place per look mode to swap A / B / C');
  assert.match(HTML, /body\.lean #bg \{ background-image: none !important; background-color: var\(--lean-colour\); \}/);
  assert.match(HTML, /body\.lean #bg::after, body\.lean #bg > \.bg-video \{ display: none; \}/);
});
