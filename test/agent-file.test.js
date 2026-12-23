'use strict';
/**
 * BACKLOG #200 (G3): which file an agent works on. host/agent-file.js picks it from the hook events the host already gets.
 * Rule (Claude's call, design round 2026-12-22): the last Edit/Write target, else the last Read; a Bash call (or any other tool)
 * keeps the previous file. Absent is null, never a guess. The run's lifetime and its name are the mood machine's (PR #294 Dexter 1, 3).
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fc = require('fast-check');
const { pickFile, shownFile, createAgentFiles, MAX_RUNS } = require('../host/agent-file');
const { createMoodMachine } = require('../host/mood-machine');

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

test('shownFile (PR #294 Dexter 6): a top-level folder whose name starts with ".." is inside', () => {
  assert.strictEqual(shownFile(at('..cache', 'a.js'), ROOT), '..cache/a.js');
  assert.strictEqual(shownFile(at('..', 'up.js'), ROOT), path.resolve('/up.js'), 'the parent is still outside');
});

test('shownFile (PR #294 Miguel 4): the first of several roots that holds the file wins (a folder spelled two ways)', () => {
  const real = path.resolve('/Users/Ricardo Pujol/p/dev');
  const link = path.resolve('/Users/ricar/p/dev');
  assert.strictEqual(shownFile(path.join(real, 'app', 'a.js'), [link, real]), 'app/a.js', 'the CLI spells it the real way');
  assert.strictEqual(shownFile(path.join(link, 'app', 'a.js'), [link, real]), 'app/a.js', 'the CLI spells it through the junction');
  assert.strictEqual(shownFile(OUT, [link, real]), OUT);
  assert.strictEqual(shownFile(path.join(link, 'a.js'), [null, '', link]), 'a.js', 'a missing root is skipped');
});

// A fake mood machine's live runs: [{ run, agentId, name }], as runs() gives them.
function fakeLive() {
  const live = [];
  let serial = 0;
  return {
    live,
    start: (agentId, name) => { const run = { run: ++serial, agentId, name }; live.push(run); return run; },
    end: (agentId) => { const k = live.findIndex(r => r.agentId === agentId); if (k !== -1) live.splice(k, 1); },
    runOf: (agentId) => { const r = live.find(x => x.agentId === agentId); return r ? { id: r.run, name: r.name } : null; },
  };
}
const pre = (agentId, agentType, tool, input) => ({ event: 'PreToolUse', payload: { agent_id: agentId, agent_type: agentType, tool_name: tool, tool_input: input } });

test('the tracker: a run\'s file is its name\'s file; a change names the agent, a same-file call names nobody', () => {
  const t = createAgentFiles();
  const L = fakeLive();
  L.start('a1', 'dexter');
  assert.strictEqual(t.note(pre('a1', 'dexter', 'Read', { file_path: at('a.js') }), L.runOf), 'dexter');
  assert.strictEqual(t.fileOf('dexter', L.live), at('a.js'));
  assert.strictEqual(t.fileFor('a1', L.live), at('a.js'));
  assert.strictEqual(t.note(pre('a1', 'dexter', 'Read', { file_path: at('a.js') }), L.runOf), null);
  assert.strictEqual(t.note(pre('a1', 'dexter', 'Bash', { command: 'npm test' }), L.runOf), null);
  assert.strictEqual(t.note(pre('a1', 'dexter', 'Edit', { file_path: at('a.js') }), L.runOf), null, 'the same path, now a write');
  assert.strictEqual(t.note(pre('a1', 'dexter', 'Read', { file_path: at('b.js') }), L.runOf), null, 'a read after a write changes nothing');
  assert.strictEqual(t.fileOf('dexter', L.live), at('a.js'));
  assert.strictEqual(t.fileOf('miguel', L.live), null);
  assert.strictEqual(t.fileFor('nope', L.live), null);
});

test('the tracker: the main session\'s own call, a run the machine does not know, and junk touch no card', () => {
  const t = createAgentFiles();
  const L = fakeLive();
  assert.strictEqual(t.note({ event: 'PreToolUse', payload: { tool_name: 'Edit', tool_input: { file_path: at('a.js') } } }, L.runOf), null);
  assert.strictEqual(t.note(pre('a1', 'dexter', 'Edit', { file_path: at('a.js') }), L.runOf), null, 'not a live run of the machine');
  L.start('a/../x', 'dexter');
  assert.strictEqual(t.note(pre('a/../x', 'dexter', 'Edit', { file_path: at('a.js') }), L.runOf), null, 'an id of a strange shape is nobody');
  for (const ev of [null, undefined, {}, { event: 'PreToolUse' }, { event: 'PreToolUse', payload: 'x' }, { event: 'SubagentStop', payload: {} }]) {
    assert.strictEqual(t.note(ev, L.runOf), null);
  }
  assert.strictEqual(t.note(pre('a1', 'dexter', 'Edit', { file_path: at('a.js') }), undefined), null, 'no machine to ask: nothing');
  assert.strictEqual(t.size(), 0);
});

test('the tracker: two runs of one name, the newest change is the name\'s; each run keeps its own', () => {
  const t = createAgentFiles();
  const L = fakeLive();
  L.start('a1', 'builder');
  L.start('a2', 'builder');
  t.note(pre('a1', 'builder', 'Edit', { file_path: at('one.js') }), L.runOf);
  t.note(pre('a2', 'builder', 'Read', { file_path: at('two.js') }), L.runOf);
  assert.strictEqual(t.fileOf('builder', L.live), at('two.js'));
  assert.strictEqual(t.fileFor('a1', L.live), at('one.js'));
  t.note(pre('a1', 'builder', 'Edit', { file_path: at('three.js') }), L.runOf);
  assert.strictEqual(t.fileOf('builder', L.live), at('three.js'));
  L.end('a1');
  assert.strictEqual(t.fileOf('builder', L.live), at('two.js'), 'the run that ended takes its file; the live one\'s shows');
});

test('the tracker: a run the machine ended shows no file at once; the same agent_id on a NEW run starts with none', () => {
  const t = createAgentFiles();
  const L = fakeLive();
  L.start('a1', 'dexter');
  t.note(pre('a1', 'dexter', 'Edit', { file_path: at('a.js') }), L.runOf);
  L.end('a1');
  assert.strictEqual(t.fileOf('dexter', L.live), null);
  assert.strictEqual(t.fileFor('a1', L.live), null);
  L.start('a1', 'dexter');                     // a resume: the CLI runs it again on its old id
  assert.strictEqual(t.fileOf('dexter', L.live), null, 'the old run\'s file is not the new run\'s');
  assert.strictEqual(t.note(pre('a1', 'dexter', 'Read', { file_path: at('a.js') }), L.runOf), 'dexter', 'its own first call shows');
  assert.strictEqual(t.fileOf('dexter', L.live), at('a.js'));
});

test('the tracker: prune drops the runs that are not live, and nothing else', () => {
  const t = createAgentFiles();
  const L = fakeLive();
  L.start('a1', 'dexter');
  L.start('a2', 'miguel');
  t.note(pre('a1', 'dexter', 'Edit', { file_path: at('a.js') }), L.runOf);
  t.note(pre('a2', 'miguel', 'Edit', { file_path: at('b.js') }), L.runOf);
  L.end('a1');
  t.prune(L.live);
  assert.strictEqual(t.size(), 1);
  assert.strictEqual(t.fileOf('miguel', L.live), at('b.js'));
});

test('the tracker (PR #294 Miguel 10): past the bound, the run whose file changed LONGEST ago goes first', () => {
  const t = createAgentFiles({ max: 2 });
  const L = fakeLive();
  for (const id of ['a1', 'a2', 'a3']) L.start(id, 'n' + id);
  t.note(pre('a1', 'x', 'Edit', { file_path: at('1.js') }), L.runOf);
  t.note(pre('a2', 'x', 'Edit', { file_path: at('2.js') }), L.runOf);
  t.note(pre('a1', 'x', 'Edit', { file_path: at('1b.js') }), L.runOf);   // a1 is now the newer
  t.note(pre('a3', 'x', 'Edit', { file_path: at('3.js') }), L.runOf);
  assert.strictEqual(t.size(), 2);
  assert.deepStrictEqual(['a1', 'a2', 'a3'].map(id => t.fileFor(id, L.live)), [at('1b.js'), null, at('3.js')]);
});

test('the tracker: an agent named like an Object prototype key is just a name', () => {
  const t = createAgentFiles();
  const L = fakeLive();
  assert.strictEqual(t.fileOf('__proto__', L.live), null);
  L.start('a1', '__proto__');
  t.note(pre('a1', '__proto__', 'Read', { file_path: at('a.js') }), L.runOf);
  assert.strictEqual(t.fileOf('__proto__', L.live), at('a.js'));
});

// The real mood machine, wired as host/host.js wires it: the machine sees the event first, then the tracker asks it.
function wired() {
  let clock = 1_000_000;
  const m = createMoodMachine({ now: () => clock });
  const t = createAgentFiles();
  const runOf = (agentId) => { const i = m.runs().find(x => x.agentId === agentId); return i ? { id: i.run, name: i.name } : null; };
  const send = (event, payload) => { const ev = { event, payload }; m.handle(ev); return t.note(ev, runOf); };
  return { m, t, send, fileOf: (name) => t.fileOf(name, m.runs()), fileFor: (id) => t.fileFor(id, m.runs()),
    advance: (ms) => { clock += ms; m.tick(); } };
}

test('PR #294 Dexter r2 #1: a crosswise binding the spawn\'s result corrects keeps the live run\'s file, and its edit still wins', () => {
  const w = wired();
  w.send('PreToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_A', tool_input: { subagent_type: 'dexter' } });
  w.send('PreToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_B', tool_input: { subagent_type: 'dexter' } });
  // run B speaks first and is bound to A's record; run A gets B's
  w.send('PreToolUse', { tool_name: 'Edit', tool_use_id: 'e1', tool_input: { file_path: at('fb.js') }, agent_id: 'ab', agent_type: 'dexter' });
  w.send('PreToolUse', { tool_name: 'Edit', tool_use_id: 'e2', tool_input: { file_path: at('fa.js') }, agent_id: 'aa', agent_type: 'dexter' });
  // B's spawn result names its real agent: adopt() swaps the bindings, and B ends (no SubagentStop yet)
  w.send('PostToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_B', tool_input: { subagent_type: 'dexter' }, tool_response: { status: 'completed', agentId: 'ab' } });
  assert.strictEqual(w.fileFor('aa'), at('fa.js'), 'run A is still working: its file stays');
  assert.strictEqual(w.fileFor('ab'), null, 'run B ended');
  assert.strictEqual(w.fileOf('dexter'), at('fa.js'));
  w.send('PreToolUse', { tool_name: 'Read', tool_use_id: 'r1', tool_input: { file_path: at('g.js') }, agent_id: 'aa', agent_type: 'dexter' });
  assert.strictEqual(w.fileFor('aa'), at('fa.js'), 'a later Read does not beat the edit of the same run');
});

test('PR #294 Dexter r2 #2: a run the machine reaps for silence shows no file', () => {
  const { STALL_MS: REAP_MS } = require('../host/mood-machine');   // the stall clock is the reap limit for a silent run
  assert.ok(Number.isFinite(REAP_MS) && REAP_MS > 0);
  const w = wired();
  w.send('PreToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_1', tool_input: { subagent_type: 'dexter' } });
  w.send('PreToolUse', { tool_name: 'Edit', tool_use_id: 'e1', tool_input: { file_path: at('x.js') }, agent_id: 'a1', agent_type: 'dexter' });
  assert.strictEqual(w.fileOf('dexter'), at('x.js'));
  w.advance(REAP_MS + 1000);
  assert.ok(!w.m.runs().some(i => i.agentId === 'a1'), 'the machine reaped the run');
  assert.strictEqual(w.fileOf('dexter'), null);
  assert.strictEqual(w.fileFor('a1'), null);
});

test('PR #294 Dexter 1: a run that ends through the Agent call\'s `completed` result, with NO SubagentStop, shows no file', () => {
  const w = wired();
  w.send('PreToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_1', tool_input: { subagent_type: 'dexter' } });
  assert.strictEqual(w.send('PreToolUse', { tool_name: 'Edit', tool_use_id: 'e1', tool_input: { file_path: at('app', 'x.js') }, agent_id: 'a1', agent_type: 'dexter' }), 'dexter');
  assert.strictEqual(w.fileOf('dexter'), at('app', 'x.js'));
  w.send('PostToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_1', tool_input: { subagent_type: 'dexter' }, tool_response: { status: 'completed', agentId: 'a1' } });
  assert.notStrictEqual(w.m.stateOf('dexter'), 'working', 'the machine ended the run');
  assert.strictEqual(w.fileOf('dexter'), null, 'the finished card shows no file');
  // the next run of the name: no file until its own first file call
  w.send('PreToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_2', tool_input: { subagent_type: 'dexter' } });
  w.send('PreToolUse', { tool_name: 'Bash', tool_use_id: 'b2', tool_input: { command: 'ls' }, agent_id: 'a2', agent_type: 'dexter' });
  assert.strictEqual(w.fileOf('dexter'), null);
  w.send('PreToolUse', { tool_name: 'Read', tool_use_id: 'r2', tool_input: { file_path: at('app', 'y.js') }, agent_id: 'a2', agent_type: 'dexter' });
  assert.strictEqual(w.fileOf('dexter'), at('app', 'y.js'));
});

test('PR #294 Dexter 1: an interrupted spawn and SessionEnd end the file with the run', () => {
  const w = wired();
  w.send('PreToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_1', tool_input: { subagent_type: 'dexter' } });
  w.send('PreToolUse', { tool_name: 'Edit', tool_use_id: 'e1', tool_input: { file_path: at('x.js') }, agent_id: 'a1', agent_type: 'dexter' });
  w.send('PostToolUseFailure', { tool_name: 'Agent', tool_use_id: 'toolu_1', is_interrupt: true });
  assert.strictEqual(w.fileOf('dexter'), null);
  w.send('PreToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_2', tool_input: { subagent_type: 'miguel' } });
  w.send('PreToolUse', { tool_name: 'Edit', tool_use_id: 'e2', tool_input: { file_path: at('y.js') }, agent_id: 'a2', agent_type: 'miguel' });
  assert.strictEqual(w.fileOf('miguel'), at('y.js'));
  w.send('SessionEnd', {});
  assert.strictEqual(w.fileOf('miguel'), null);
});

test('PR #294 Dexter 3: a teammate\'s file is on the card it was spawned as, whatever its hooks call it', () => {
  const w = wired();
  w.send('PreToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_m', tool_input: { subagent_type: 'mutation-tester', name: 'mortimer-release' } });
  w.send('PostToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_m', tool_input: { subagent_type: 'mutation-tester', name: 'mortimer-release' },
    tool_response: { status: 'teammate_spawned', agent_id: 'mortimer-release@team', name: 'mortimer-release' } });
  const name = w.send('PreToolUse', { tool_name: 'Edit', tool_use_id: 'e1', tool_input: { file_path: at('a.js') },
    agent_id: 'amortimer-release-5a5bc27d7582b9b2', agent_type: 'mortimer-release' });
  assert.strictEqual(name, 'mutation-tester');
  assert.strictEqual(w.fileOf('mutation-tester'), at('a.js'));
  assert.strictEqual(w.fileOf('mortimer-release'), null);
});

test('property: with SubagentStops dropped at random, a name\'s file only ever comes from a run the machine still lists', () => {
  const names = ['dexter', 'miguel'];
  const step = fc.oneof(
    fc.record({ k: fc.constant('spawn'), name: fc.constantFrom(...names) }),
    fc.record({ k: fc.constant('file'), run: fc.nat(5), tool: fc.constantFrom('Read', 'Edit', 'Bash'), f: fc.constantFrom('a.js', 'b.js') }),
    fc.record({ k: fc.constant('done'), run: fc.nat(5), stop: fc.boolean() }),
    fc.record({ k: fc.constant('end') }),
  );
  fc.assert(fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
    const w = wired();
    const runs = [];        // [{ key, id, name }]
    let n = 0;
    for (const s of steps) {
      if (s.k === 'spawn') {
        const key = 'toolu_' + (++n);
        runs.push({ key, id: 'a' + n, name: s.name });
        w.send('PreToolUse', { tool_name: 'Agent', tool_use_id: key, tool_input: { subagent_type: s.name } });
      } else if (s.k === 'file' && runs[s.run]) {
        const r = runs[s.run];
        w.send('PreToolUse', { tool_name: s.tool, tool_use_id: 't' + (++n), tool_input: { file_path: at(s.f), command: 'x' }, agent_id: r.id, agent_type: r.name });
      } else if (s.k === 'done' && runs[s.run]) {
        const r = runs[s.run];
        if (s.stop) w.send('SubagentStop', { agent_id: r.id, agent_type: r.name });
        w.send('PostToolUse', { tool_name: 'Agent', tool_use_id: r.key, tool_input: { subagent_type: r.name }, tool_response: { status: 'completed', agentId: r.id } });
      } else if (s.k === 'end') {
        w.send('SessionEnd', {});
      }
      const live = w.m.runs();
      for (const name of names) {
        const f = w.fileOf(name);
        if (f !== null && !live.some(i => i.name === name && w.t.fileFor(i.agentId, live) === f)) return false;
      }
    }
    return true;
  }), { numRuns: 200 });
});

test('MAX_RUNS is a sane default bound', () => {
  assert.ok(Number.isInteger(MAX_RUNS) && MAX_RUNS >= 16);
});
