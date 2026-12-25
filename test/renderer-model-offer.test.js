'use strict';
/**
 * The new-model banner's page code (PR #291 review fixes), RUN, not only read: each function is cut out of
 * app/renderer.js's real source and run in a vm with stubs for what it calls. renderer.js cannot be required.
 *
 *   Dexter 3  a synchronous typing refusal leaves the banner up
 *   Dexter 4  a turn that starts while the keys go out gets no Enter, and the typed command is cleared
 *   Dexter 8  the banner reads only the live statusLine model, never the transcript's fallback
 *   Dexter 1  a tab whose host reports a provider key, or no guard at all, shows no banner
 *   Miguel S9 an unchanged menu redraw writes nothing
 *
 * Repo-scanning, so deliberately NOT in Stryker's command.
 */
const test = require('node:test');
const assert = require('node:assert');
const vm = require('vm');
const { rendererSource } = require('./renderer-source');
const catalogApi = require('../app/claude-model-catalog');

const JS = rendererSource();

function fnSource(name) {
  const start = JS.indexOf(`function ${name}(`);
  assert.ok(start !== -1, `${name} must exist in renderer.js`);
  const end = JS.indexOf('\n}\n', start);
  return JS.slice(start, end + 2);
}

/** Runs the named renderer functions in a fresh context holding `globals`; answers the context. */
function load(names, globals) {
  const ctx = vm.createContext({ ...globals });
  vm.runInContext(names.map(fnSource).join('\n'), ctx);
  return ctx;
}

function view() {
  return catalogApi.parseCatalog({
    version: 2, fetchedAt: 1,
    catalog: { config: {
      models: [
        { id: 'claude-opus-5-6', name: 'Opus 5.6', section: 'main', runtime: { family: 'opus', max_input_tokens: 1000000 } },
        { id: 'claude-opus-5-5', name: 'Opus 5.5', section: 'overflow', runtime: { family: 'opus', max_input_tokens: 1000000 } },
      ],
      provider_alias_targets: { opus: { default: 'claude-opus-5-6' } },
    } },
  });
}

function bannerEl() {
  return { hidden: true };
}

function offerPage(over = {}) {
  const el = bannerEl();
  const text = { textContent: '' };
  const g = {
    claudeModelCatalog: catalogApi,
    document: { getElementById: (id) => (id === 'model-offer' ? el : id === 'model-offer-text' ? text : null) },
    hostKind: 'claude', pendingModel: null,
    modelOfferSnap: { view: view(), seen: null, dismissed: [] },
    sessionModelGuard: [], modelOfferClosedHere: [], modelOfferShown: null,
    liveModel: 'claude-opus-5-5', sessionModelFallback: null, sessionTurn: 'idle',
    currentModel() { return this.liveModel || this.sessionModelFallback; },
    ...over,
  };
  const ctx = load(['sessionCatalogView', 'renderModelOffer', 'useModelOffer'], g);
  // `currentModel` must read the context's own variables.
  vm.runInContext('function currentModel() { return liveModel || sessionModelFallback; }', ctx);
  return { ctx, el, text };
}

test('the banner shows for an idle first-party tab on an older model of the tier', () => {
  const { ctx, el, text } = offerPage();
  ctx.renderModelOffer();
  assert.strictEqual(el.hidden, false);
  assert.match(text.textContent, /Opus 5\.6 is out\. You run Opus 5\.5 here\./);
});

test('Dexter 8: only the live statusLine model counts; the transcript fallback alone shows no banner', () => {
  const { ctx, el } = offerPage({ liveModel: null, sessionModelFallback: 'claude-opus-5-5' });
  ctx.renderModelOffer();
  assert.strictEqual(el.hidden, true);
});

test('Dexter 1: a provider key or an unknown guard on this tab shows no banner', () => {
  for (const guard of [['ANTHROPIC_BASE_URL'], ['CLAUDE_CODE_USE_BEDROCK'], ['ANTHROPIC_DEFAULT_OPUS_MODEL'], null]) {
    const { ctx, el } = offerPage({ sessionModelGuard: guard });
    ctx.renderModelOffer();
    assert.strictEqual(el.hidden, true, JSON.stringify(guard));
  }
});

test('Dexter 3: a refusal that comes back before requestSwitch returns leaves the banner up', () => {
  const { ctx, el } = offerPage();
  ctx.renderModelOffer();
  const offer = ctx.modelOfferShown;
  assert.ok(offer);
  // typeAndCheck refuses at once (typingBusy, a shell tab): onRefused runs inside the call, which still returns true.
  vm.runInContext('function requestSwitch(kind, raw, onRefused, opts) { lastSwitch = { kind, raw, opts }; onRefused(); return true; }', ctx);
  ctx.useModelOffer(offer);
  assert.deepStrictEqual([...ctx.modelOfferClosedHere], []);
  assert.strictEqual(el.hidden, false, 'the banner is still up');
  assert.strictEqual(ctx.lastSwitch.raw, 'opus');
  assert.strictEqual(ctx.lastSwitch.opts.idleOnly, true, 'Dexter 4: the banner asks for the idle re-check');
});

test('Dexter 3: a plan refusal (false) leaves the banner up; a request that goes out closes it here', () => {
  const { ctx, el } = offerPage();
  ctx.renderModelOffer();
  const offer = ctx.modelOfferShown;
  vm.runInContext('function requestSwitch() { return false; }', ctx);
  ctx.useModelOffer(offer);
  assert.strictEqual(el.hidden, false);
  vm.runInContext('function requestSwitch() { return true; }', ctx);
  ctx.useModelOffer(offer);
  assert.deepStrictEqual([...ctx.modelOfferClosedHere], ['claude-opus-5-6']);
  assert.strictEqual(el.hidden, true);
});

function typingPage(turnAtEnter) {
  const sent = [];
  const timers = [];
  const ctx = load(['typePlanned'], {
    PTY_STEP_MS: 120, sessionTurn: 'idle', sent, timers,
    send: (s) => sent.push(JSON.parse(s).data),
    setTimeout: (fn) => timers.push(fn),
  });
  // typeAndCheck read the box back as exactly the command; meanwhile the turn may have changed.
  vm.runInContext('function typeAndCheck(enterInsert, command, done) { sessionTurn = turnAtEnter; done({ ok: true }); }', ctx);
  ctx.turnAtEnter = turnAtEnter;
  return { ctx, sent, timers };
}

test('Dexter 4: a turn that started while the keys went out gets no Enter; the typed command is cleared', () => {
  const { ctx, sent, timers } = typingPage('turn');
  let result = null;
  ctx.typePlanned(false, '/model opus', (r) => { result = r; }, { idleOnly: true });
  timers.forEach(fn => fn());
  assert.ok(!sent.includes('\r'), 'no Enter into a running turn');
  assert.deepStrictEqual(sent, ['\x05', '\x15']);
  assert.strictEqual(result.ok, false);
});

test('Dexter 4: still idle at the Enter, it is sent; without idleOnly the top bar keeps its old path', () => {
  const idle = typingPage('idle');
  let r1 = null;
  idle.ctx.typePlanned(false, '/model opus', (r) => { r1 = r; }, { idleOnly: true });
  assert.deepStrictEqual(idle.sent, ['\r']);
  assert.strictEqual(r1.ok, true);
  const bar = typingPage('turn');
  bar.ctx.typePlanned(false, '/model opus', () => {});
  assert.deepStrictEqual(bar.sent, ['\r']);
});

test('Miguel S9: an unchanged menu redraw does not rewrite the menu', () => {
  let writes = 0;
  let html = '';
  const el = {
    classList: { toggle() {} },
    get innerHTML() { return html; },
    set innerHTML(v) { writes += 1; html = v; },
  };
  const ctx = load(['sessionCatalogView', 'renderClaudeChoices'], {
    claudeModelCatalog: catalogApi,
    document: { getElementById: () => el },
    modelOfferSnap: { view: view(), seen: null, dismissed: [] },
    sessionModelGuard: [], modelChoicesHtml: null,
    currentModel: () => 'claude-opus-5-5',
    catalogueChoicesHtml: (rows) => rows.tiers.map(t => t.value).join(','),
    aliasChoicesHtml: () => 'aliases',
    Date,
  });
  ctx.renderClaudeChoices();
  ctx.renderClaudeChoices();
  assert.strictEqual(writes, 1);
  assert.strictEqual(html, 'opus');
  ctx.sessionModelGuard = ['ANTHROPIC_BASE_URL'];
  ctx.renderClaudeChoices();
  assert.strictEqual(html, 'aliases', 'a provider tab falls back to the four aliases');
});
