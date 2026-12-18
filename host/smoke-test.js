'use strict';
/**
 * Host smoke test — verifies the pty actually boots `claude` and that a
 * WebSocket client receives real TUI output. Runs without Electron.
 * Needs a `claude` that is installed and logged in.
 *
 *   node host/smoke-test.js
 */

const { spawn } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const { launchEnv } = require('./launch-target');

const PORT = 7699; // isolated from the default dev port
const TIMEOUT_MS = 20000;

// The keys a person sets to choose WHAT is smoke-tested: which claude binary, which ConPTY (PR #287 Dexter 3).
const PASS_THROUGH = ['CLAUDE_CUSTOM_BIN', 'CLAUDE_CUSTOM_CONPTY'];

/**
 * The host's environment. launchEnv's clean slate (what bin/claude-custom.js starts the app with): run from a terminal inside
 * Jiandu, the inherited CLAUDE_CUSTOM_* would point this host at that session's folder, port and token. Then the PASS_THROUGH keys
 * the caller set, and this test's own port and token (the host takes the token from CLAUDE_CUSTOM_TOKEN; host/gatekeeper.js
 * refuses a client without it).
 */
function smokeEnv(env, { cwd, port, token }) {
  const out = launchEnv(env, cwd);
  for (const k of PASS_THROUGH) if (typeof env[k] === 'string' && env[k] !== '') out[k] = env[k];
  out.CLAUDE_CUSTOM_PORT = String(port);
  out.CLAUDE_CUSTOM_TOKEN = token;
  return out;
}

function run() {
  const WebSocket = require('ws');
  let received = '';
  let host;

  function finish(code, msg) {
    console.log('\n' + msg);
    try { host && host.kill(); } catch {}
    process.exit(code);
  }

  const TOKEN = crypto.randomBytes(24).toString('hex');
  host = spawn(process.execPath, [path.join(__dirname, 'host.js')], {
    env: smokeEnv(process.env, { cwd: process.cwd(), port: PORT, token: TOKEN }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  host.stdout.on('data', (d) => process.stdout.write('[host] ' + d));
  host.stderr.on('data', (d) => process.stderr.write('[host!] ' + d));

  const deadline = setTimeout(() => {
    finish(1, 'FAIL: timed out with ' + received.length + ' bytes received');
  }, TIMEOUT_MS);

  setTimeout(() => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/?token=${TOKEN}`);

    ws.on('open', () => {
      console.log('[test] attached');
      ws.send(JSON.stringify({ type: 'resize', cols: 100, rows: 30 }));
    });

    ws.on('message', (data) => {
      received += data.toString('utf8');

      // Wait for the Ink TUI itself, NOT merely for bytes. Startup emits plain
      // warning text with ANSI colour before Ink ever draws, so a byte-count
      // threshold passes while proving nothing about terminal fidelity. The
      // prompt glyph and a box rule together mean the TUI is genuinely drawing.
      const hasPrompt = /❯/.test(received);
      const hasBoxDrawing = /[─│╭╮╯╰┌┐└┘━┃]/.test(received);
      if (hasPrompt && hasBoxDrawing) {
        clearTimeout(deadline);

        const hasAnsi = /\x1b\[/.test(received);

        console.log('\n--- first 300 bytes (escaped) ---');
        console.log(JSON.stringify(received.slice(0, 300)));
        console.log('---------------------------------');
        console.log('bytes received :', received.length);
        console.log('ANSI sequences :', hasAnsi ? 'yes' : 'NO');
        console.log('box drawing    :', hasBoxDrawing ? 'yes' : 'not yet');

        ws.close();
        finish(hasAnsi ? 0 : 1, hasAnsi
          ? 'PASS: pty is hosting a live TUI and streaming to the client'
          : 'FAIL: no ANSI output — pty may not be running a TUI');
      }
    });

    ws.on('error', (e) => finish(1, 'FAIL: websocket error — ' + e.message));
  }, 1200);
}

if (require.main === module) run();

module.exports = { smokeEnv };
