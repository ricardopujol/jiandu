'use strict';
/**
 * WHICH FILE AN AGENT IS WORKING ON (BACKLOG #200, design round 2026-12-22 G3). Read from the hook events the host already gets:
 * the occupancy matcher asks the CLI for PreToolUse of Read / Edit / Write / NotebookEdit (host/settings-writer.js), and each one
 * names its target in `tool_input`.
 *
 *   pickFile(prev, tool, input) -> { path, wrote } | prev     PURE. The rule (Claude's call in the design round):
 *       - Edit / Write: `file_path`, NotebookEdit: `notebook_path` -> that file, and the run has written.
 *       - Read: `file_path` -> that file, but only while the run has written nothing (the last edit wins over a later read).
 *       - Anything else (Bash, Grep, Glob, a SendMessage ...) keeps the previous file. A Bash command is never parsed for a path.
 *       Only an absolute path counts: a relative one would resolve against the host, not the agent (host/agent-occupancy.js).
 *   shownFile(abs, roots) -> string | null    PURE. Repo-relative, with forward slashes, inside the first of `roots` that holds it
 *       (the host passes its folder AS SPELLED and AS THE DISK NAMES IT: the `C:\Users\ricar` junction, PR #294 Miguel 4); else the
 *       full path. Inside means by path SEGMENT: a top-level `..cache` folder is inside (PR #294 Dexter 6).
 *   createAgentFiles({ max }) -> { note(ev, runOf), fileFor(agentId, live), fileOf(name, live), prune(live), size() }
 *       ONE LIFETIME, THE MOOD MACHINE'S (PR #294 Dexter 1 / Miguel 2). An entry belongs to one RUN: `runOf(agent_id)` is the mood
 *       machine's live run for that id ({ id: its run token, name }: host/mood-machine.js runs()), asked AFTER the machine has seen
 *       the event, so the binding is made. `live` is runs() at read time ([{ run, agentId, name }]). An entry counts only while the
 *       run it was written for is in `live` with the same run token, which moves with the run when the machine corrects a crosswise
 *       binding (adopt/swapRun, PR #294 Dexter r2 #1): a run the machine ended by ANY path (SubagentStop, the Agent call's `completed` result, an
 *       interrupt, a reap, SessionEnd) shows no file at once, and a run that comes back on the same agent_id starts with none.
 *       The NAME is the machine's binding (`inv.name`, the card's name), never the hook's `agent_type`, which is unmeasured for a
 *       teammate (PR #294 Dexter 3 / Miguel 11). The name's file is the run of that name whose file changed last. `note` returns
 *       the name whose shown file changed (the host redraws that card), else null. Bounded by `max`; `prune(live)` drops the dead.
 *
 * Absent is null everywhere: never "undefined", never a guess.
 */

const path = require('path');

const WRITE_TOOLS = new Set(['Edit', 'Write']);
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_RUNS = 64;

const absPath = (v) => (typeof v === 'string' && v !== '' && path.isAbsolute(v) ? v : null);

function pickFile(prev, tool, input) {
  const before = prev && typeof prev === 'object' && typeof prev.path === 'string' ? prev : null;
  if (!input || typeof input !== 'object') return before;
  if (WRITE_TOOLS.has(tool) || tool === 'NotebookEdit') {
    const p = absPath(tool === 'NotebookEdit' ? input.notebook_path : input.file_path);
    return p === null ? before : { path: p, wrote: true };
  }
  if (tool === 'Read') {
    const p = absPath(input.file_path);
    if (p === null || (before && before.wrote)) return before;
    return { path: p, wrote: false };
  }
  return before;
}

function relInside(abs, root) {
  const rel = path.relative(root, abs);
  if (rel === '' || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

function shownFile(abs, roots) {
  if (absPath(abs) === null) return null;
  for (const root of Array.isArray(roots) ? roots : [roots]) {
    if (absPath(root) === null) continue;
    const rel = relInside(abs, root);
    if (rel !== null) return rel;
  }
  return abs;
}

const liveRun = (live, agentId, run) => Array.isArray(live) && live.some((i) => i && i.agentId === agentId && i.run === run);

function createAgentFiles({ max = MAX_RUNS } = {}) {
  const cap = Number.isInteger(max) && max > 0 ? max : MAX_RUNS;
  const runs = new Map();          // agent_id -> { run, name, file: { path, wrote }, seq }
  let seq = 0;

  function note(ev, runOf) {
    if (!ev || typeof ev !== 'object' || ev.event !== 'PreToolUse' || typeof runOf !== 'function') return null;
    const p = ev.payload && typeof ev.payload === 'object' ? ev.payload : null;
    if (!p) return null;
    const id = typeof p.agent_id === 'string' && SAFE_ID.test(p.agent_id) ? p.agent_id : null;
    if (id === null) return null;
    const r = runOf(id);
    if (!r || typeof r.name !== 'string' || r.name === '' || r.id === undefined || r.id === null) return null;
    const old = runs.get(id);
    const had = old && old.run === r.id ? old : null;     // the same agent_id on a NEW run (a resume) starts with no file
    const next = pickFile(had ? had.file : null, p.tool_name, p.tool_input);
    if (next === null || (had && next === had.file)) return null;
    const moved = !had || had.file.path !== next.path;
    runs.set(id, { run: r.id, name: r.name, file: next, seq: moved ? ++seq : had.seq });
    while (runs.size > cap) {
      let oldest = null;
      for (const [k, e] of runs) if (oldest === null || e.seq < runs.get(oldest).seq) oldest = k;
      runs.delete(oldest);
    }
    return moved ? r.name : null;
  }

  function fileFor(agentId, live) {
    const e = typeof agentId === 'string' ? runs.get(agentId) : undefined;
    return e && liveRun(live, agentId, e.run) ? e.file.path : null;
  }

  function fileOf(name, live) {
    let best = null;
    for (const [k, e] of runs) if (e.name === name && liveRun(live, k, e.run) && (best === null || e.seq > best.seq)) best = e;
    return best ? best.file.path : null;
  }

  function prune(live) {
    for (const [k, e] of runs) if (!liveRun(live, k, e.run)) runs.delete(k);
  }

  return { note, fileFor, fileOf, prune, size: () => runs.size };
}

module.exports = { pickFile, shownFile, createAgentFiles, MAX_RUNS };
