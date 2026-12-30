'use strict';
/**
 * BACKLOG #10, the renderer's wiring lines. renderer.js needs a real DOM and no
 * test can load it (see renderer-scope.test.js), so this reads the source, as
 * roster-escape.test.js does. The logic is tested in agent-log-display.test.js;
 * what only THIS file can catch is a wiring line going missing or being
 * reordered so a click on a portrait opens a log instead of taking a drop.
 */
const test = require('node:test');
const { rendererSource } = require('./renderer-source');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const APP = path.join(__dirname, '..', 'app');
const src = rendererSource();
const html = fs.readFileSync(path.join(APP, 'renderer.html'), 'utf8');

function handlerBody(after) {
  const i = src.indexOf(after);
  assert.ok(i !== -1, `renderer.js must contain ${after}`);
  return src.slice(i, src.indexOf('\n});', i));
}

test('the card click handler acts ONLY on what cardClickAgent and the glance module say', () => {
  // The face / button / data-no-card-click decisions live in the display module
  // and are tested behaviourally in agent-log-display.test.js; what only this
  // file can pin is that the handler asks it, with the click's target, and
  // opens nothing on its own. BACKLOG #101: a live card now opens IN PLACE
  // (app/agent-glance-display.js clickAction); the log opens from the open card's
  // link (logClickAgent), and an Inactive card or the explainer opens it as before.
  const body = handlerBody("agentsEl.addEventListener('click'");
  const ask = body.indexOf('cardClickAgent(e.target)');
  assert.ok(ask !== -1, 'the handler must ask cardClickAgent about the click target');
  assert.match(body, /const logOf = window\.agentGlance\.logClickAgent\(e\.target\);\s*if \(logOf\) \{ openAgentLog\(logOf\); return; \}/);
  assert.match(body, /const selecting = !!\(sel && String\(sel\) !== '' && sel\.anchorNode && agentsEl\.contains\(sel\.anchorNode\)\);/,
    'PR #294 Miguel 8: a selection in the roster is measured');
  assert.match(body, /const does = agent \? window\.agentGlance\.clickAction\(\{ agent, \.\.\.window\.agentGlance\.clickedCard\(e\.target\), selecting \}, openCardKey\) : null;/,
    'a card click does what clickAction says, and nothing when cardClickAgent named no agent');
  assert.match(body, /if \(does && does\.log\) openAgentLog\(does\.log\);\s*else if \(does\) setOpenCard\(does\.open\);/);
  assert.strictEqual((body.match(/openAgentLog\(/g) || []).length, 2, 'the log opens from these two answers only');
  assert.ok(!body.includes('dataset.agent'), 'the handler must not decide for itself');
});

test('BACKLOG #101: Esc closes the open card through escCloses, never from the terminal', () => {
  assert.match(src, /if \(!window\.agentGlance\.escCloses\(openCardKey, \{ key: e\.key, inTerminal, editable, handled: e\.defaultPrevented \}\)\) return;\s*e\.preventDefault\(\);\s*setOpenCard\(null\);/,
    'PR #294 Miguel 7: the Esc that closes the card is spent');
  assert.match(src, /agentsEl\.addEventListener\('mousedown', \(\) => \{ focusBeforeCard = document\.activeElement; \}, true\);/);
  assert.match(src, /if \(back && back !== document\.body && back\.isConnected && typeof back\.focus === 'function'\) back\.focus\(\);/,
    'and the keyboard goes back where it was');
  assert.match(src, /const inTerminal = !!\(t && t\.closest && t\.closest\('#term'\)\);/);
});

test('BACKLOG #101 / #200 (G3 "B"): the live card has its file in its hover, no file line, and, when open, the open block', () => {
  assert.match(src, /const cardTitle = window\.agentGlance\.cardTitle\(cause, r\.file\);/);
  assert.match(src, /\(cardTitle \? ` title="\$\{escapeHtml\(cardTitle\)\}"` : ''\)/);
  assert.ok(!src.includes('cardFileHtml'), 'no file line on the card');
  assert.match(src, /\(open \? window\.agentGlance\.openCardHtml\(r, \{ esc: escapeHtml \}\) : ''\)/);
  assert.match(src, /\(open \? ' data-open="true"' : ''\)/);
});

test('PR #294 Dexter 5: the Esc that closes the dev menu is spent, so an open card does not close with it', () => {
  assert.match(src, /window\.addEventListener\('keydown', \(e\) => \{ if \(devOpen && e\.key === 'Escape'\) \{ e\.preventDefault\(\); closeDevMenu\(\);/);
});

test('PR #294 Dexter 4: the open card stays open only while a drawn card has its key', () => {
  assert.match(src, /const wasOpen = openCardKey;\s*openCardKey = null;/);
  assert.match(src, /openCardKey = window\.agentGlance\.keepOpen\(wasOpen, cards\.filter\(\(r\) => !r\.explainer\)\.map\(\(r\) => window\.agentGlance\.cardKey\(r\.agent, r\.instance\)\)\);\s*paintAgents\(cards\.map/);
});

test('BACKLOG #104: every roster paint paints the faces over the terminal, but not while lean hides them (PR #294 Dexter 7)', () => {
  assert.match(src, /function renderRoster\(\) \{\s*mapRefresh\(\);[^\n]*\n\s*paintGlance\(\);/);
  assert.match(src, /function paintGlance\(\) \{\s*if \(leanOn\) return;/);
  assert.ok(html.includes('<script src="./agent-glance-display.js"></script>'));
  assert.ok(html.indexOf('<script src="./lean-display.js"></script>') < html.indexOf('<script src="./agent-glance-display.js"></script>'));
  assert.ok(html.includes('<link rel="stylesheet" href="agents-glance.css" />'));
  const css = fs.readFileSync(path.join(APP, 'agents-glance.css'), 'utf8');
  assert.match(css, /body\.lean #agents-glance/, 'lean has its own strip: this one hides');
  assert.match(css, /#agents-glance\[hidden\]/, 'nobody working: gone');
  assert.match(css, /body\.chat-on #agents-glance \{ display: none; \}/, 'PR #294 Miguel 5 (lead default): not over the chat view');
  assert.match(css, /#agents-glance \{[^}]*pointer-events: none;/, 'Miguel 9: the box takes no click');
  assert.match(css, /#agents-glance \.glance-face \{[^}]*pointer-events: auto;/, 'only a face does');
  assert.match(css, /\.agent \.agent-open-cause \{ color: var\(--bad\); \}/, 'Miguel 6: the stressed colour each look sets');
  assert.ok(!/capitalize/.test(css), 'Miguel 12: "Waiting for you" stays as written');
});

test('the close control and the incoming frames are wired', () => {
  assert.ok(src.includes("closest('[data-agent-log-close]')"));
  assert.ok(/msg\.type === 'agent-log'[\s\S]{0,80}handleAgentLogFrame\(msg\)/.test(src));
});

test('the hidden-rows toggle is wired: the click flips the model and the choice is kept across reopens', () => {
  assert.ok(/closest\('\[data-agent-log-unknown\]'\)[\s\S]{0,200}toggleUnknown\(agentLog\)/.test(src));
  assert.ok(src.includes('agentLogShowUnknown = agentLog.showUnknown'));
  assert.ok(src.includes('openLog(agent, agentLogShowUnknown)'));
});

test('an open log is asked for again after a reattach', () => {
  const at = src.indexOf('ws.onopen = ');
  assert.ok(at !== -1);
  assert.ok(src.slice(at, at + 1500).includes('if (agentLog.open) openAgentLog(agentLog.agent)'));
});

test('the panel markup and the module are in the page, the module before renderer.js', () => {
  assert.ok(html.includes('id="agent-log"'));
  const mod = html.indexOf('<script src="./agent-log-display.js"></script>');
  const rend = html.indexOf('<script src="./renderer.js"></script>');
  assert.ok(mod !== -1 && rend !== -1 && mod < rend);
});

test('renderer.js reaches the module only through its one published name', () => {
  const uses = src.match(/agentLogDisplay\.\w+/g) || [];
  assert.ok(uses.length > 0);
  const known = new Set(['emptyLog', 'openLog', 'closeLog', 'applyFrame', 'renderAgentLog', 'shouldFollow', 'paint', 'cardClickAgent', 'toggleUnknown']);
  for (const u of uses) assert.ok(known.has(u.split('.')[1]), u);
});
