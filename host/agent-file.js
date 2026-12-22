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
 *   shownFile(abs, root) -> string | null    PURE. Repo-relative, with forward slashes, when inside `root`; else the full path.
 *       No disk call: a path spelled through a junction is shown in full rather than guessed into the repo.
 *   createAgentFiles({ max }) -> { note(ev) -> names[], fileOf(agent), fileFor(agentId), size() }
 *       One entry per RUN (agent_id), so two runs of one name each keep their own (#142 b instance cards). The name's file is the
 *       run whose file changed last. A run's SubagentStop takes its file away (a sleeping card shows no stale file), SessionEnd
 *       takes all. `note` returns the names whose shown file changed, so the host redraws only those cards. Bounded by `max`.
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

function shownFile(abs, root) {
  if (absPath(abs) === null) return null;
  if (absPath(root) === null) return abs;
  const rel = path.relative(root, abs);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return abs;
  return rel.split(path.sep).join('/');
}

function createAgentFiles({ max = MAX_RUNS } = {}) {
  const cap = Number.isInteger(max) && max > 0 ? max : MAX_RUNS;
  const runs = new Map();          // agent_id -> { agent, file: { path, wrote }, seq }
  let seq = 0;

  function note(ev) {
    if (!ev || typeof ev !== 'object') return [];
    const p = ev.payload && typeof ev.payload === 'object' ? ev.payload : null;
    if (!p) return [];
    if (ev.event === 'SessionEnd') {
      const names = [...new Set([...runs.values()].map((r) => r.agent))];
      runs.clear();
      return names;
    }
    const id = typeof p.agent_id === 'string' && SAFE_ID.test(p.agent_id) ? p.agent_id : null;
    if (id === null) return [];
    if (ev.event === 'SubagentStop') {
      const had = runs.get(id);
      if (!had) return [];
      runs.delete(id);
      return [had.agent];
    }
    if (ev.event !== 'PreToolUse') return [];
    const agent = typeof p.agent_type === 'string' && p.agent_type !== '' ? p.agent_type : null;
    if (agent === null) return [];
    const had = runs.get(id);
    const next = pickFile(had ? had.file : null, p.tool_name, p.tool_input);
    if (next === null || (had && next === had.file)) return [];
    const moved = !had || had.file.path !== next.path;
    runs.set(id, { agent, file: next, seq: moved || !had ? ++seq : had.seq });
    while (runs.size > cap) {
      let oldest = null;
      for (const [k, r] of runs) if (oldest === null || r.seq < runs.get(oldest).seq) oldest = k;
      runs.delete(oldest);
    }
    return moved ? [agent] : [];
  }

  function fileOf(agent) {
    let best = null;
    for (const r of runs.values()) if (r.agent === agent && (best === null || r.seq > best.seq)) best = r;
    return best ? best.file.path : null;
  }

  function fileFor(agentId) {
    const r = typeof agentId === 'string' ? runs.get(agentId) : undefined;
    return r ? r.file.path : null;
  }

  return { note, fileOf, fileFor, size: () => runs.size };
}

module.exports = { pickFile, shownFile, createAgentFiles, MAX_RUNS };
