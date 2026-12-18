'use strict';
/**
 * PR #287 Dexter 2: the hook helper must pass a UTF-8 hook payload through to the host's pipe BYTE-IDENTICAL, whichever runtime
 * built it. Claude Code writes the payload to stdin as raw UTF-8 (JSON.stringify leaves non-ASCII unescaped); a helper that decodes
 * stdin with the console's code page (the .NET Framework default: OEM 437/850 with a console, ANSI 1252 without) turns
 * C:\Users\José into C:\Users\JosÃ© and the host then reads a transcript that does not exist.
 *
 * This compiles helper/hook-helper.cs with the .NET Framework csc.exe that ships with Windows (the fallback build of
 * helper/build.ps1) into a temp folder, and runs it twice: attached to this console, and detached (no console at all).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { tmpDir } = require('./tmp-dir');

const CSC = path.join(process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const SOURCE = path.join(__dirname, '..', 'helper', 'hook-helper.cs');
const skip = process.platform !== 'win32' ? 'the hook helper is Windows only'
  : !fs.existsSync(CSC) ? `no .NET Framework compiler at ${CSC}` : false;

const PAYLOAD = '{"transcript_path":"C:\\\\Users\\\\José\\\\ü\\\\t.jsonl","description":"Revisión del código"}';

let exe = null;
function helperExe() {
  if (exe) return exe;
  const out = path.join(tmpDir('hook-helper-'), 'hook-helper.exe');
  const r = spawnSync(CSC, ['/nologo', '/optimize+', `/out:${out}`, SOURCE], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `csc.exe failed: ${r.stdout}${r.stderr}`);
  exe = out;
  return exe;
}

/**
 * Start a pipe server, run the helper with `payload` bytes on stdin, and resolve the bytes the pipe received once the line has ended
 * AND the helper has exited (so its exe is released before the temp folder goes).
 */
function relay(payload, { detached }) {
  const name = `claude-custom-enc-test-${process.pid}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let ended = false;
    let exited = false;
    let child = null;
    const done = () => { if (ended && exited) resolve(Buffer.concat(chunks)); };
    const server = net.createServer((sock) => {
      sock.on('data', (d) => chunks.push(d));
      sock.on('end', () => { server.close(); ended = true; done(); });
    });
    server.on('error', reject);
    server.listen(`\\\\.\\pipe\\${name}`, () => {
      // kill-test-ok: the helper exits by itself within its 80 ms connect timeout; the promise waits for its exit, and the timer below kills it
      child = spawn(helperExe(), ['--pipe', name, '--event', 'PreToolUse'], { stdio: ['pipe', 'ignore', 'ignore'], detached, windowsHide: true });
      child.on('error', reject);
      child.on('exit', (code) => { if (code !== 0) return reject(new Error(`helper exited ${code}`)); exited = true; done(); });
      child.stdin.end(Buffer.from(payload, 'utf8'));
    });
    setTimeout(() => {
      try { if (child && child.exitCode === null) child.kill(); } catch { /* already gone */ }
      server.close();
      reject(new Error('no line reached the pipe in 15 s'));
    }, 15000).unref();
  });
}

for (const detached of [false, true]) {
  test(`the csc-built helper passes a UTF-8 payload through byte-identical (${detached ? 'no console' : 'with a console'})`, { skip }, async () => {
    const got = await relay(PAYLOAD, { detached });
    const line = got.toString('utf8');
    const msg = JSON.parse(line);
    assert.strictEqual(msg.event, 'PreToolUse');
    assert.strictEqual(msg.payload.transcript_path, 'C:\\Users\\José\\ü\\t.jsonl');
    assert.strictEqual(msg.payload.description, 'Revisión del código');
    assert.ok(got.equals(Buffer.from(`{"event":"PreToolUse","payload":${PAYLOAD}}\n`, 'utf8')), `bytes differ: ${JSON.stringify(line)}`);
  });
}
