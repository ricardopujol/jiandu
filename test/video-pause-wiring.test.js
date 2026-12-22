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
  assert.match(MAIN, /registerPlaybackHandlers\(\{[\s\S]{0,400}?videosPaused: \(\) => videoPause\.get\(\) \}\)/);
});

test('Home\'s controller gets the pause and the windows\' own count as its machine deps (V6)', () => {
  assert.match(MAIN, /machine: \{ videosPaused: \(\) => videoPause\.get\(\), setVideosPaused: \(on\) => videoPause\.set\(on\),\s*movingWindows: \(\) => \(playback \? playback\.movingWindows\(\) : null\) \}/);
});

test('V6 (Dexter 3, 4): each page reports what it shows; a change in the count is pushed to an open Home', () => {
  assert.match(MAIN, /registerPlaybackHandlers\(\{[\s\S]{0,300}?onMovingChange: \(\) => \{ if \(homeWindow\.isOpen\(\)\) homeController\.syncSoon\(\); \},/);
  const preload = fs.readFileSync(path.join(__dirname, '..', 'app', 'preload.js'), 'utf8');
  assert.match(preload, /report: \(moving\) => ipcRenderer\.send\('playback:report', \{ moving: moving === true \? true : moving === false \? false : null \}\)/);
  const fn = RENDERER.slice(RENDERER.indexOf('function reportMoving()'), RENDERER.indexOf('function pausedNoteText'));
  assert.ok(fn.length > 100, 'the slice found the function');
  assert.match(fn, /bgMedia\.movesNow\(\{ lean: leanOn, video: !!bgVideoEl, imageAnimates: bgImageUrl \? bgImageAnimated : false \}\)/);
  assert.match(fn, /if \(moving === movingReported\) return;/, 'only a change is sent');
  // every place the layer changes says so: the play rule (lean, the pause), a video removed (refused, replaced), an image painted
  assert.match(RENDERER, /function syncBackgroundPlayback\(\) \{[\s\S]*?reportMoving\(\);\s*\}/);
  assert.match(RENDERER, /function removeBackgroundVideo\(\) \{[\s\S]*?bgVideoEl = null;\s*showPausedNote\(\);\s*reportMoving\(\);\s*\}/);
  assert.match(RENDERER, /bgImageUrl = url;\s*reportMoving\(\);/);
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
  assert.match(HTML, /body\.lean #bg \{ background-image: none !important; background-color: var\(--lean-colour, color-mix\(in srgb, var\(--bg\) 32%, #07080b\)\); \}/);
  assert.match(HTML, /body\.lean #bg::after, body\.lean #bg > \.bg-video[^{]*\{ display: none; \}/);
});

test('V5 (Dexter 2, Miguel G3): the lean colour comes from the guarded leanColourOf, not a CSS mix per look mode', () => {
  // the CSS mix toward #f4f4f6 took #767676 on #ffffff to 4.26:1; the guard lives in JS, so no CSS rule sets --lean-colour
  assert.doesNotMatch(HTML, /--lean-colour:/, 'renderer.js sets it; the CSS only reads it');
  assert.match(RENDERER, /bgMedia\.leanColourOf\(theme, document\.documentElement\.getAttribute\('data-look-mode'\) === 'light'\)/);
  assert.match(RENDERER, /root\.setProperty\('--lean-colour', hex\)/);
  assert.match(RENDERER, /function paintPlainColour\(theme\) \{[\s\S]*?paintLeanColour\(theme\);\s*\}/, 'every theme paints it');
  assert.match(RENDERER, /setAttribute\('data-look-mode'[^\n]*\n\s*if \(lastTheme\) paintLeanColour\(lastTheme\);/, 'a mode change paints it');
});

test('V4 (Dexter 1, Miguel Y1): the pause holds an animated picture on a canvas still, and every pause change re-decides the image', () => {
  const paint = RENDERER.slice(RENDERER.indexOf('function paintBackgroundImage('), RENDERER.indexOf('function syncBackgroundImage('));
  assert.ok(paint.length > 300, 'the slice found the function');
  assert.match(paint, /bgImageHeld = !!url && imageHeldNow\(\);/);
  assert.match(paint, /c\.className = 'bg-still';/);
  assert.match(paint, /if \(token !== bgStillToken \|\| !imageHeldNow\(\)\) return;/, 'a late load after the pause ended draws nothing');
  assert.match(RENDERER, /function syncBackgroundImage\(\) \{\s*if \(bgImageUrl && imageHeldNow\(\) !== bgImageHeld\) paintBackgroundImage\(bgImageUrl\);\s*\}/);
  assert.match(RENDERER, /function syncBackgroundPlayback\(\) \{[\s\S]*?syncBackgroundImage\(\);[\s\S]*?\n\}/, 'the pause push reaches the image');
  assert.match(HTML, /body\.lean #bg > \.bg-still[^{]*\{ display: none; \}|body\.lean #bg > \.bg-still \{ display: none; \}|\.bg-video, body\.lean #bg > \.bg-still \{ display: none; \}/);
});

test('V7: the picture\'s motion is the host\'s reading of its content, carried on the style message; the file name decides nothing', () => {
  const host = fs.readFileSync(path.join(__dirname, '..', 'host', 'host.js'), 'utf8');
  assert.match(host, /animated: r\.kind === 'image' \? fileMotion\(r\.background\) : null,/);
  assert.match(host, /cliTheme: RUNNING_CLI_THEME,\s*animated: styleResolved\.animated \}/, 'the hello carries it too');
  assert.match(RENDERER, /animated: bgMedia\.imageMotionOf\(msg\.style \|\| msg\)/);
  assert.match(RENDERER, /bgImageAnimated = media\.tag === 'video' \? null : animated;/);
  assert.doesNotMatch(RENDERER, /mayAnimate\(bgImageUrl\)|mayAnimate\(url\)/, 'no extension guess for the background');
});
