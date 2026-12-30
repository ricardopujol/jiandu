'use strict';
/**
 * Agents at a glance (design round 2026-12-22, Lane 2), measured in a real window (heavy: run it through scripts/with-heavy-lock.js).
 *
 * Real hook events go through the real native helper into a real host (claude replaced by cmd.exe: nothing billed), and the page is
 * the real renderer:
 *   G1 (#104) the working agents' faces over the terminal in normal mode: one per WORKING agent (a stressed one is not), each with its
 *      hover "name · state · file"; gone when nobody works.
 *   G3 (#200, decided "B") the file is in the card's HOVER only (no line on the card): repo-relative inside the tab's folder, else the full path;
 *      an agent that only ran Bash has no file line at all.
 *   G2 (#101) a real click (sendInputEvent) on a card opens it in place (larger portrait, state, cause when stressed, "Now:", Open
 *      log); a click on another card moves it; Esc closes; a second click closes; Open log opens the log.
 * Pictures through the app's own capturePage (never the screen) into the folder given as argv[2] (default %TEMP%\cc-try).
 *
 *   node scripts/with-heavy-lock.js node verify/probe-agents-glance.js <evidence folder>
 */
const { spawn } = require('child_process');
const { spawnElectron, noteChild } = require('./lib/launch-electron');
const { createHygieneRegistry } = require('./lib/process-hygiene');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'cc-try'));
let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  -- ${detail}` : ''}`);
  if (!ok) failures++;
};

const mainSource = (port, helper, pipe, userData, cwd) => `
const { app, BrowserWindow } = require('electron');
const path = require('path'); const fs = require('fs');
const ROOT = ${JSON.stringify(ROOT)};
const CWD = ${JSON.stringify(cwd)};
const SHOTS = ${JSON.stringify(SHOTS)};
const { probeWindowOptions } = require(path.join(ROOT, 'host', 'probe-window'));
app.setPath('userData', ${JSON.stringify(userData)});
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log('[check]', ok ? 'PASS' : 'FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const { spawnSync } = require('child_process');
const HELPER = ${JSON.stringify(helper)};
const PIPE = ${JSON.stringify(pipe)};
const send = (event, payload) => {
  const r = spawnSync(HELPER, ['--pipe', PIPE, '--event', event], { input: JSON.stringify(payload), windowsHide: true });
  if (r.status !== 0) throw new Error('helper exited ' + r.status + ' for ' + event);
};
let n = 0;
const by = (name) => ({ agent_id: 'a' + name.replace(/[^a-z]/g, '') + String(4242 + name.length).padStart(12, '0'), agent_type: name });

app.whenReady().then(async () => {
  const win = new BrowserWindow(probeWindowOptions({ width: 1200, height: 780, show: true, webPreferences: {
    contextIsolation: true, nodeIntegration: false, preload: path.join(ROOT, 'app', 'preload.js') } }));
  win.loadFile(path.join(ROOT, 'app', 'renderer.html'), { query: {
    port: ${JSON.stringify(port)}, cwd: CWD, project: 'probe', token: 'probe-token' } });
  win.webContents.on('console-message', (_e, level, message, line, src) => { if (level >= 2) console.log('[page]', message, src + ':' + line); });
  const js = (code) => Promise.race([win.webContents.executeJavaScript(code),
    new Promise((_, reject) => setTimeout(() => reject(new Error('page call timed out: ' + code.slice(0, 60))), 10000))]);
  const until = async (code, ms = 30000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { const v = await js(code); if (v) return v; } catch (e) { /* page not ready */ } await sleep(100); }
    return null;
  };
  const shot = async (name, rect) => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const img = rect ? await win.webContents.capturePage(rect) : await win.webContents.capturePage();
    const file = path.join(SHOTS, name);
    fs.writeFileSync(file, img.toPNG());
    console.log('[shot] ' + file);
  };
  const clickOn = async (sel) => {
    const p = await js('(() => { const b = document.querySelector(' + JSON.stringify(sel) + '); if (!b) return null; b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect();' +
      ' return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()');
    if (!p) return false;
    win.webContents.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
    win.webContents.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await sleep(60);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await sleep(400);
    return true;
  };
  const card = (name) => '#agents .agent[data-agent="' + name + '"]';

  try {
    check('the renderer and the host are up', await until('typeof renderRoster === "function" && ws && ws.readyState === 1', 90000));
    check('nobody works yet: the faces box is hidden', await until('(() => { const g = document.getElementById("agents-glance"); return !!g && g.hidden; })()', 5000));
    const spawnKey = {};
    for (const name of ['probe-dexter', 'probe-miguel', 'probe-builder', 'probe-stressed']) {
      spawnKey[name] = 'toolu_' + (++n);
      send('PreToolUse', { tool_name: 'Agent', tool_use_id: spawnKey[name], tool_input: { subagent_type: name, description: 'Review the ' + name.slice(6) + ' diff' } });
    }
    send('PreToolUse', { tool_name: 'Read', tool_use_id: 'tu' + (++n), tool_input: { file_path: path.join(CWD, 'app', 'old.js') }, ...by('probe-dexter') });
    send('PreToolUse', { tool_name: 'Edit', tool_use_id: 'tu' + (++n), tool_input: { file_path: path.join(CWD, 'app', 'model-catalog.js') }, ...by('probe-dexter') });
    send('PreToolUse', { tool_name: 'Read', tool_use_id: 'tu' + (++n), tool_input: { file_path: path.join(CWD, 'app', 'later-read.js') }, ...by('probe-dexter') });
    send('PreToolUse', { tool_name: 'Bash', tool_use_id: 'tb1', tool_input: { command: 'npm test' }, ...by('probe-dexter') });
    send('PostToolUse', { tool_name: 'Bash', tool_use_id: 'tb1', tool_input: { command: 'npm test' }, tool_response: { exit_code: 0 }, ...by('probe-dexter') });
    const outside = path.resolve(path.parse(CWD).root, 'elsewhere', 'notes.md');
    send('PreToolUse', { tool_name: 'Read', tool_use_id: 'tu' + (++n), tool_input: { file_path: outside }, ...by('probe-miguel') });
    send('PostToolUse', { tool_name: 'Bash', tool_use_id: 'tu' + (++n), tool_input: { command: 'ls' }, tool_response: { exit_code: 0 }, ...by('probe-builder') });
    send('PostToolUse', { tool_name: 'Bash', tool_use_id: 'tu' + (++n), tool_input: { command: 'npm test' }, tool_response: { exit_code: 1 }, ...by('probe-stressed') });

    // G1: the faces over the terminal.
    const faces = await until('(() => { const g = document.getElementById("agents-glance"); if (!g || g.hidden) return null; const f = [...g.querySelectorAll(".glance-face")];' +
      ' return f.length === 3 ? JSON.stringify(f.map(x => x.title)) : null; })()', 15000);
    // Miguel's last call was a Read: its card says "reading" for the read's 5 s linger (host/mood-machine.js TOOL_LINGER_MS), then "working".
    const titles = faces ? JSON.parse(faces) : [];
    check('G1: one face per WORKING agent (the stressed one is not), with "name · state · file" hovers', titles.length === 3
      && titles[0] === 'probe-builder · working' && titles[1] === 'probe-dexter · working · app/model-catalog.js'
      && new RegExp('^probe-miguel · (reading|working) · ' + outside.replace(/[\\\\.]/g, '\\\\$&') + '$').test(titles[2]), faces);
    // The faces' own initials placeholders (images are off in a fresh profile) are the portraits; no NAME is written beside them.
    const box = JSON.parse(await js('JSON.stringify((() => { const g = document.getElementById("agents-glance").getBoundingClientRect(); const t = document.getElementById("termwrap").getBoundingClientRect();' +
      ' return { left: g.left, right: g.right, top: g.top, width: g.width, height: g.height, termRight: t.right, termTop: t.top, words: document.getElementById("agents-glance").textContent }; })())'));
    check('G1: top right of the terminal, only as wide as its faces, no names written', box.termRight - box.right < 40 && box.top - box.termTop < 60 && box.width < 100 && !/probe/.test(box.words), box);
    // The picture now, before the roster panel is placed (the probe's fallback lifts it over the terminal's right side).
    await shot('agents-glance-strip.png', { x: Math.max(0, Math.floor(box.termRight) - 420), y: Math.max(0, Math.floor(box.termTop)), width: 420, height: 90 });
    await shot('agents-glance-window.png');

    // PR #294 Miguel 5 (lead default): the chat view hides the faces, and its "Show tool lines" switch under them takes a click.
    const chat = JSON.parse(await js('JSON.stringify((() => { document.body.classList.add("chat-on"); const v = document.getElementById("chat-view"); const was = v.hidden; v.hidden = false;' +
      ' const b = document.getElementById("chat-show-tools").getBoundingClientRect(); const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);' +
      ' const out = { faces: getComputedStyle(document.getElementById("agents-glance")).display, hit: !!hit && hit.closest("#chat-show-tools") !== null, w: b.width };' +
      ' v.hidden = was; document.body.classList.remove("chat-on"); return out; })())'));
    check('Miguel 5: with the chat view on, no faces over it and "Show tool lines" is clickable', chat.faces === 'none' && chat.hit && chat.w > 0, chat);
    // With develop's new-model offer (#291) up, alone and under the terminal bar, the faces are not covered by it.
    const offer = JSON.parse(await js('JSON.stringify((() => { const o = document.getElementById("model-offer"); const was = o.hidden; const bar = document.body.classList.contains("bar-open"); o.hidden = false;' +
      ' const gap = (open) => { document.body.classList.toggle("bar-open", open); return Math.round(document.getElementById("agents-glance").getBoundingClientRect().top - o.getBoundingClientRect().bottom); };' +
      ' const out = { alone: gap(false), underBar: gap(true) }; o.hidden = was; document.body.classList.toggle("bar-open", bar); return out; })())'));
    check('the faces sit below the new-model offer, with and without the terminal bar', offer.alone >= 0 && offer.underBar >= 0, offer);
    // Miguel 9: the faces box itself takes no click; a face does.
    const pe = JSON.parse(await js('JSON.stringify({ box: getComputedStyle(document.getElementById("agents-glance")).pointerEvents, face: getComputedStyle(document.querySelector("#agents-glance .glance-face")).pointerEvents })'));
    check('Miguel 9: the faces box lets clicks through, a face does not', pe.box === 'none' && pe.face === 'auto', pe);

    // G3 "B": the file is in the card's hover; no file line on any card.
    const files = JSON.parse(await js('JSON.stringify(["probe-dexter", "probe-miguel", "probe-builder"].map((a) => { const c = document.querySelector(\\'#agents .agent[data-agent="\\' + a + \\'"]\\'); return c ? c.getAttribute("title") : "no card"; }))'));
    check('G3 B: no file line on any card', await js('!document.querySelector("#agents .agent-file")'));
    check('G3 B: dexter\\'s hover is the last EDIT (a later Read and a Bash keep it), repo-relative', files[0] === 'app/model-catalog.js', files[0]);
    check('G3 B: miguel\\'s hover is a Read outside the repo, the full path', files[1] === outside, files[1]);
    check('G3 B: an agent that only ran Bash has no hover', files[2] === null, files[2]);

    // The roster on screen (a fresh profile keeps it in the panel store).
    await js('(() => { try { commitPlacement(DTm.show(settledLayout(), "agents"), { justThisTab: true, select: "agents" }); selectModule("agents"); } catch (e) {} return true; })()');
    await js('setRosterTab("active")');
    const onScreen = '(() => { const r = document.getElementById("agents").getBoundingClientRect(); return r.width > 100 && r.height > 100; })()';
    if (!await until(onScreen, 5000)) {
      await js('(() => { const p = document.querySelector("[data-panel=agents]"); document.body.appendChild(p); Object.assign(p.style, { position: "fixed", right: "0", top: "40px", width: "380px", height: "700px", display: "flex", flexDirection: "column", zIndex: 50, background: "var(--bg, #111)" }); p.hidden = false; return true; })()');
    }
    check('the roster is on screen', await until(onScreen, 10000));

    // G2: open in place.
    check('G2: a click on dexter\\'s card lands', await clickOn(card('probe-dexter') + ' .state'));
    const open1 = await until('(() => { const c = document.querySelector(' + JSON.stringify(card('probe-dexter')) + '); if (!c || c.dataset.open !== "true") return null; const o = c.querySelector(".agent-open");' +
      ' const f = c.querySelector(".face").getBoundingClientRect(); return JSON.stringify({ text: o && o.innerText, face: Math.round(f.width), log: !!c.querySelector("[data-card-log]"), others: document.querySelectorAll("#agents .agent").length }); })()', 5000);
    const o1 = open1 ? JSON.parse(open1) : {};
    check('G2: the card opens in place, larger portrait, state, "Now:", Open log; the other cards stay', !!open1 && o1.face >= 60 && /Now: Review the dexter diff/.test(o1.text) && o1.log && o1.others === 4, open1);
    check('G2: the log did NOT open on the card click', await js('!(agentLog && agentLog.open)'));
    const openRect = JSON.parse(await js('JSON.stringify((() => { const b = document.querySelector("[data-panel=agents]").getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left)), y: Math.max(0, Math.floor(b.top)), width: Math.ceil(b.width), height: Math.min(Math.ceil(b.height), window.innerHeight - Math.max(0, Math.floor(b.top))) }; })())'));
    await shot('agents-glance-open-card.png', openRect);

    check('G2: a click on the stressed card lands', await clickOn(card('probe-stressed') + ' .state'));
    const open2 = await until('(() => { const a = document.querySelector(' + JSON.stringify(card('probe-dexter')) + '); const b = document.querySelector(' + JSON.stringify(card('probe-stressed')) + ');' +
      ' if (!b || b.dataset.open !== "true") return null; const c = b.querySelector(".agent-open-cause"); return JSON.stringify({ dexterOpen: a.dataset.open === "true", cause: c && c.textContent }); })()', 5000);
    check('G2: one card open at a time; a stressed card says its cause in words (#162\\'s sentence)', open2 === JSON.stringify({ dexterOpen: false, cause: 'A Bash call failed' }), open2);
    const panelRect = JSON.parse(await js('JSON.stringify((() => { const b = document.querySelector("[data-panel=agents]").getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left)), y: Math.max(0, Math.floor(b.top)), width: Math.ceil(b.width), height: Math.min(Math.ceil(b.height), window.innerHeight - Math.max(0, Math.floor(b.top))) }; })())'));
    await shot('agents-glance-open-stressed.png', panelRect);

    const where = '(() => { const a = document.activeElement; return a ? a.tagName + "#" + a.id + "." + String(a.className || "") + (a.closest && a.closest("#term") ? " (in #term)" : "") : null; })()';
    const before = await js('(() => { const a = focusBeforeCard; return a ? a.tagName + "#" + a.id + "." + String(a.className || "") + (a.closest && a.closest("#term") ? " (in #term)" : "") : null; })()');
    const focus = await js(where);
    await js('(() => { window.__escSeen = null; document.addEventListener("keydown", (e) => { if (e.key === "Escape") window.__escSeen = e.defaultPrevented; }, { once: true }); return true; })()');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    const closed = await until('!document.querySelector("#agents .agent[data-open]")', 3000);
    check('G2: Esc closes the open card (focus after the click: ' + focus + ')', !!closed, focus);
    check('Miguel 7: the Esc that closed it is spent (defaultPrevented)', await js('window.__escSeen === true'), await js('String(window.__escSeen)'));
    const after = await js(where);
    check('Miguel 7: the keyboard goes back where it was before the card press', before === null || after === before, { before, after });

    await clickOn(card('probe-miguel') + ' .state');
    check('G2: a click opens miguel', !!await until('document.querySelector(' + JSON.stringify(card('probe-miguel')) + ').dataset.open === "true"', 3000));
    await clickOn(card('probe-miguel') + ' .state');
    check('G2: a second click on the same card closes it', !!await until('!document.querySelector("#agents .agent[data-open]")', 3000));

    await clickOn(card('probe-miguel') + ' .state');
    await until('!!document.querySelector(' + JSON.stringify(card('probe-miguel') + ' [data-card-log]') + ')', 3000);
    await clickOn(card('probe-miguel') + ' [data-card-log]');
    check('G2: Open log opens that agent\\'s log', !!await until('agentLog && agentLog.open && agentLog.agent === "probe-miguel"', 3000));

    // PR #294 Dexter 1: dexter's run ends through its Agent call's completed result, with NO SubagentStop: its file goes with it.
    send('PostToolUse', { tool_name: 'Agent', tool_use_id: spawnKey['probe-dexter'], tool_input: { subagent_type: 'probe-dexter' },
      tool_response: { status: 'completed', agentId: by('probe-dexter').agent_id } });
    check('Dexter 1: a run ended by its completed result (no SubagentStop) shows no file',
      !!await until('!/model-catalog/.test(document.querySelector(' + JSON.stringify(card('probe-dexter')) + ').getAttribute("title") || "")', 5000));
    // G1: nobody working -> gone. Each other run stops; its flash and sleep follow; the stop also takes its file.
    for (const name of ['probe-miguel', 'probe-builder']) send('SubagentStop', by(name));
    check('G1: the faces box hides when nobody works', !!await until('document.getElementById("agents-glance").hidden', 10000));
    check('G3: a stopped run\\'s card shows no stale file', await js('!/notes\\\\.md/.test(document.querySelector(' + JSON.stringify(card('probe-miguel')) + ').getAttribute("title") || "")'));
  } catch (err) {
    check('probe ran to completion', false, String(err && err.stack || err));
  }
  console.log('[result]', JSON.stringify({ failed: results.filter(r => !r.ok).length, total: results.length }));
  try { win.destroy(); } catch { /* already gone */ }
  process.exit(results.every(r => r.ok) ? 0 : 1);
});
`;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

async function run() {
  const helper = process.env.CLAUDE_CUSTOM_HELPER || path.join(ROOT, '.harness', 'hook-helper.exe');
  const mainHelper = fs.existsSync(helper) ? helper : path.join(ROOT, '..', 'dev', '.harness', 'hook-helper.exe');
  if (!fs.existsSync(mainHelper)) { check('the native hook helper exists', false, mainHelper); return; }

  const hygiene = createHygieneRegistry();
  hygiene.install();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-agents-glance-'));
  const port = String(await freePort());
  const sessionId = 'agentsglance' + process.pid;
  const pipe = `claude-custom-${sessionId}`;
  const env = {
    ...process.env,
    CLAUDE_CUSTOM_BIN: process.platform === 'win32' ? 'C:\\Windows\\System32\\cmd.exe' : '/bin/sh',
    CLAUDE_CUSTOM_CWD: tmp, CLAUDE_CUSTOM_PORT: port, CLAUDE_CUSTOM_TOKEN: 'probe-token',
    CLAUDE_CUSTOM_SESSION_ID: sessionId, CLAUDE_CUSTOM_HELPER: mainHelper,
    CLAUDE_CUSTOM_PORTRAITS: path.join(tmp, 'forge'), CLAUDE_CUSTOM_UPLOADS: path.join(tmp, 'uploads'),
  };
  delete env.ELECTRON_RUN_AS_NODE;

  const host = spawn(process.execPath, [path.join(ROOT, 'host', 'host.js')], { cwd: ROOT, env });
  noteChild(host);
  hygiene.registerChild(host);
  let hostOut = '';
  host.stdout.on('data', d => { hostOut += d; });
  host.stderr.on('data', d => { hostOut += d; });
  const cleanup = () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ } };
  try {
    await new Promise((resolve, reject) => {
      const t = setInterval(() => {
        if (/hook bridge listening on/.test(hostOut) && /listening on ws:/.test(hostOut)) { clearInterval(t); resolve(); }
        else if (/EADDRINUSE|ReferenceError|TypeError|SyntaxError/.test(hostOut)) { clearInterval(t); reject(new Error('host failed:\n' + hostOut)); }
      }, 100);
      setTimeout(() => { clearInterval(t); reject(new Error('host did not listen within 20s:\n' + hostOut)); }, 20000);
    });

    const mainFile = path.join(tmp, 'probe-main.js');
    fs.writeFileSync(mainFile, mainSource(port, mainHelper, pipe, path.join(tmp, 'userdata'), tmp));
    const electron = spawnElectron(require('electron'), [mainFile], { cwd: ROOT, env }, { keepEnv: ['CLAUDE_CUSTOM_BIN', 'CLAUDE_CUSTOM_CWD', 'CLAUDE_CUSTOM_PORT', 'CLAUDE_CUSTOM_PORTRAITS', 'CLAUDE_CUSTOM_TOKEN', 'CLAUDE_CUSTOM_UPLOADS', 'CLAUDE_CUSTOM_SESSION_ID', 'CLAUDE_CUSTOM_HELPER'] });
    hygiene.registerChild(electron);
    electron.stdout.on('data', d => process.stdout.write(d));
    electron.stderr.on('data', d => { if (/probe|\[page\]|SyntaxError|TypeError|ReferenceError/.test(String(d))) process.stderr.write(d); });
    const killer = setTimeout(() => {
      console.log('FAIL: probe timed out after 200s');
      try { require('../host/kill-tree').killPidTree(electron.pid); } catch { /* the sweep below still runs */ }   // kill-ok(held-handle): our own child
      hygiene._emergencyCleanup('timeout');
    }, 200000);
    const code = await new Promise((resolve) => electron.on('exit', resolve));
    clearTimeout(killer);
    check('the window probe passed', code === 0, `exit ${code}`);
    if (code !== 0) console.log('---- host log (tail) ----\n' + hostOut.split('\n').slice(-25).join('\n'));
  } finally {
    hygiene._emergencyCleanup('done');
    cleanup();
  }
}

run().then(() => {
  console.log(failures ? `\nprobe-agents-glance: ${failures} FAILED` : '\nprobe-agents-glance: every check held');
  process.exit(failures ? 1 : 0);
}).catch((err) => {
  console.log('FAIL: probe could not run:', err && err.stack || err);
  process.exit(1);
});
