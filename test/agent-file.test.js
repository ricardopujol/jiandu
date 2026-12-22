'use strict';
/**
 * BACKLOG #200 (G3): which file an agent works on. host/agent-file.js picks it from the hook events the host already gets.
 * Rule (Claude's call, design round 2026-12-22): the last Edit/Write target, else the last Read; a Bash call (or any other tool)
 * keeps the previous file. Absent is null, never a guess.
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fc = require('fast-check');
const { pickFile, shownFile, createAgentFiles, MAX_RUNS } = require('../host/agent-file');

const ROOT = path.resolve('/repo');
const at = (...p) => path.join(ROOT, ...p);
const OUT = path.resolve('/elsewhere/notes.md');

test('pickFile: an Edit, Write or NotebookEdit target is the file, and it is a write', () => {
  assert.deepStrictEqual(pickFile(null, 'Edit', { file_path: at('a.js') }), { path: at('a.js'), wrote: true });
  assert.deepStrictEqual(pickFile(null, 'Write', { file_path: at('b.js') }), { path: at('b.js'), wrote: true });
  assert.deepStrictEqual(pickFile(null, 'NotebookEdit', { notebook_path: at('n.ipynb') }), { path: at('n.ipynb'), wrote: true });
});

test('pickFile: a Read is the file only while the run has written nothing', () => {
  assert.deepStrictEqual(pickFile(null, 'Read', { file_path: at('r.js') }), { path: at('r.js'), wrote: false });
  const read = { path: at('r.js'), wrote: false };
  assert.deepStrictEqual(pickFile(read, 'Read', { file_path: at('s.js') }), { path: at('s.js'), wrote: false });
  const wrote = { path: at('w.js'), wrote: true };
  assert.strictEqual(pickFile(wrote, 'Read', { file_path: at('s.js') }), wrote, 'an edit wins over a later read');
  assert.deepStrictEqual(pickFile(wrote, 'Edit', { file_path: at('x.js') }), { path: at('x.js'), wrote: true }, 'a newer edit moves it');
});

test('pickFile: Bash, Grep, Glob and every other tool keep the previous file', () => {
  const prev = { path: at('a.js'), wrote: true };
  for (const tool of ['Bash', 'Grep', 'Glob', 'SendMessage', 'Agent', 'WebFetch', undefined, null, 42]) {
    assert.strictEqual(pickFile(prev, tool, { file_path: at('z.js'), command: 'cat ' + at('z.js') }), prev, String(tool));
  }
  assert.strictEqual(pickFile(null, 'Bash', { command: 'ls' }), null);
});

test('pickFile: no guess from a missing, empty, relative or non-string path', () => {
  const prev = { path: at('a.js'), wrote: false };
  for (const input of [undefined, null, 'x', 7, {}, { file_path: '' }, { file_path: 'rel/a.js' }, { file_path: 3 },
    { file_path: null }, { notebook_path: at('n.ipynb') }]) {
    assert.strictEqual(pickFile(prev, 'Edit', input), prev, JSON.stringify(input));
    assert.strictEqual(pickFile(null, 'Read', input), null, JSON.stringify(input));
  }
});

test('shownFile: repo-relative with forward slashes inside the root, the full path outside, null for nothing', () => {
  assert.strictEqual(shownFile(at('app', 'model-catalog.js'), ROOT), 'app/model-catalog.js');
  assert.strictEqual(shownFile(OUT, ROOT), OUT);
  assert.strictEqual(shownFile(ROOT, ROOT), ROOT, 'the root itself is not a file inside it');
  assert.strictEqual(shownFile(path.resolve('/repo2/a.js'), ROOT), path.resolve('/repo2/a.js'), 'a sibling sharing a prefix is outside');
  assert.strictEqual(shownFile(at('a.js'), undefined), at('a.js'), 'no root: the full path');
  for (const bad of [null, undefined, '', 5, {}]) assert.strictEqual(shownFile(bad, ROOT), null);
});

const pre = (agentId, agentType, tool, input) => ({ event: 'PreToolUse', payload: { agent_id: agentId, agent_type: agentType, tool_name: tool, tool_input: input } });

test('the tracker: a run\'s file is its name\'s file; a change names the agent, a same-file call names nobody', () => {
  const t = createAgentFiles();
  assert.deepStrictEqual(t.note(pre('a1', 'dexter', 'Read', { file_path: at('a.js') })), ['dexter']);
  assert.strictEqual(t.fileOf('dexter'), at('a.js'));
  assert.strictEqual(t.fileFor('a1'), at('a.js'));
  assert.deepStrictEqual(t.note(pre('a1', 'dexter', 'Read', { file_path: at('a.js') })), []);
  assert.deepStrictEqual(t.note(pre('a1', 'dexter', 'Bash', { command: 'npm test' })), []);
  assert.strictEqual(t.fileOf('dexter'), at('a.js'), 'Bash keeps it');
  assert.deepStrictEqual(t.note(pre('a1', 'dexter', 'Edit', { file_path: at('a.js') })), [], 'the same path, now a write: nothing to redraw');
  assert.deepStrictEqual(t.note(pre('a1', 'dexter', 'Read', { file_path: at('b.js') })), [], 'a read after a write changes nothing');
  assert.strictEqual(t.fileOf('dexter'), at('a.js'));
  assert.strictEqual(t.fileOf('miguel'), null);
  assert.strictEqual(t.fileFor('nope'), null);
});

test('the tracker: the main session\'s own call (no agent_id) and a nameless one touch no card', () => {
  const t = createAgentFiles();
  assert.deepStrictEqual(t.note({ event: 'PreToolUse', payload: { tool_name: 'Edit', tool_input: { file_path: at('a.js') } } }), []);
  assert.deepStrictEqual(t.note(pre('a1', '', 'Edit', { file_path: at('a.js') })), []);
  assert.deepStrictEqual(t.note(pre('a/../x', 'dexter', 'Edit', { file_path: at('a.js') })), [], 'an id of a strange shape is nobody');
  for (const ev of [null, undefined, {}, { event: 'PreToolUse' }, { event: 'PreToolUse', payload: 'x' }]) assert.deepStrictEqual(t.note(ev), []);
  assert.strictEqual(t.fileOf('dexter'), null);
});

test('the tracker: two runs of one name, the newest change is the name\'s; each run keeps its own', () => {
  const t = createAgentFiles();
  t.note(pre('a1', 'builder', 'Edit', { file_path: at('one.js') }));
  t.note(pre('a2', 'builder', 'Read', { file_path: at('two.js') }));
  assert.strictEqual(t.fileOf('builder'), at('two.js'));
  assert.strictEqual(t.fileFor('a1'), at('one.js'));
  assert.strictEqual(t.fileFor('a2'), at('two.js'));
  t.note(pre('a1', 'builder', 'Edit', { file_path: at('three.js') }));
  assert.strictEqual(t.fileOf('builder'), at('three.js'));
});

test('the tracker: a run that stops takes its file with it; SessionEnd clears every one', () => {
  const t = createAgentFiles();
  t.note(pre('a1', 'dexter', 'Edit', { file_path: at('a.js') }));
  t.note(pre('a2', 'miguel', 'Read', { file_path: at('b.js') }));
  assert.deepStrictEqual(t.note({ event: 'SubagentStop', payload: { agent_id: 'a1', agent_type: 'dexter' } }), ['dexter']);
  assert.strictEqual(t.fileOf('dexter'), null);
  assert.deepStrictEqual(t.note({ event: 'SubagentStop', payload: { agent_id: 'a1', agent_type: 'dexter' } }), [], 'twice is nothing');
  t.note(pre('a3', 'dexter', 'Read', { file_path: at('c.js') }));
  assert.deepStrictEqual(t.note({ event: 'SessionEnd', payload: {} }).sort(), ['dexter', 'miguel']);
  assert.strictEqual(t.fileOf('dexter'), null);
  assert.strictEqual(t.fileOf('miguel'), null);
});

test('the tracker: an agent named like an Object prototype key is just a name', () => {
  const t = createAgentFiles();
  assert.strictEqual(t.fileOf('__proto__'), null);
  assert.strictEqual(t.fileOf('toString'), null);
  t.note(pre('a1', '__proto__', 'Read', { file_path: at('a.js') }));
  assert.strictEqual(t.fileOf('__proto__'), at('a.js'));
});

test('property: the tracker stays bounded, and every name it answers for got that path from one of its own runs', () => {
  const ids = fc.constantFrom('a1', 'a2', 'a3', 'a4', 'a5', 'a6');
  const names = fc.constantFrom('dexter', 'miguel', 'builder');
  const tools = fc.constantFrom('Read', 'Edit', 'Write', 'Bash', 'Grep');
  const files = fc.constantFrom('a.js', 'b.js', 'c.js', 'rel.js');
  const ev = fc.oneof(
    fc.record({ kind: fc.constant('pre'), id: ids, name: names, tool: tools, file: files, abs: fc.boolean() }),
    fc.record({ kind: fc.constant('stop'), id: ids, name: names }),
    fc.record({ kind: fc.constant('end') }),
  );
  fc.assert(fc.property(fc.array(ev, { maxLength: 60 }), fc.integer({ min: 1, max: 4 }), (evs, max) => {
    const t = createAgentFiles({ max });
    const nameOfRun = new Map();
    const given = new Map();     // name -> every path any of its runs was handed
    for (const e of evs) {
      if (e.kind === 'pre') {
        if (nameOfRun.has(e.id) && nameOfRun.get(e.id) !== e.name) continue;   // one run, one name (as the CLI does)
        nameOfRun.set(e.id, e.name);
        const file = e.abs ? at(e.file) : e.file;
        t.note(pre(e.id, e.name, e.tool, { file_path: file }));
        if (e.abs && ['Read', 'Edit', 'Write'].includes(e.tool)) (given.get(e.name) || given.set(e.name, new Set()).get(e.name)).add(file);
      } else if (e.kind === 'stop') {
        t.note({ event: 'SubagentStop', payload: { agent_id: e.id, agent_type: e.name } });
        nameOfRun.delete(e.id);
      } else {
        t.note({ event: 'SessionEnd', payload: {} });
        nameOfRun.clear();
      }
      if (t.size() > max) return false;
      for (const n of ['dexter', 'miguel', 'builder']) {
        const f = t.fileOf(n);
        if (f !== null && !(given.get(n) && given.get(n).has(f))) return false;
        if (f !== null && !path.isAbsolute(f)) return false;
      }
    }
    return true;
  }), { numRuns: 300 });
});

test('MAX_RUNS is a sane default bound', () => {
  assert.ok(Number.isInteger(MAX_RUNS) && MAX_RUNS >= 16);
});
