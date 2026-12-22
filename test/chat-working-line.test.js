'use strict';
/**
 * #206: the chat view's "Claude is working" line says what the turn is doing (R4, and R5/R6 of DESIGN_ROUND_2026-12-22 after PR #295's review).
 *
 *   app/chat-display.js workingLine({ program, doing })  picks the text: the CLI's own status (OSC 7501) only when it is the running
 *                                                         shown call's description (Dexter r2 O1), the running call when the CLI
 *                                                         says nothing, else the plain line
 *   host/chat-feed.js toolShortForm(name, input)          a shown tool's short form: its name and what the model wrote about the call
 *   host/chat-feed.js doing() / note(event)               the shown tool running now (null when none), and the frame a hook event sends
 *
 * The invariants: the line is never a guess (a tool is named only while it runs, and only a tool whose end the host always hears), never
 * shows "undefined" or "null", never a command, a pattern or a path.
 */
const test = require('node:test');
const assert = require('node:assert');
const fc = require('fast-check');

const { workingLine, WORKING_PLAIN } = require('../app/chat-display');
const { createChatFeed, toolShortForm, SHOWN_TOOLS, DOING_MAX } = require('../host/chat-feed');
const { buildHarnessSettings } = require('../host/settings-writer');

const working = (msg) => ({ state: 'working', kind: null, msg, progress: null });

// --- the picker --------------------------------------------------------------------------------------------------------------

test('the CLI\'s own status is shown when it is the description of the shown call running now', () => {
  assert.strictEqual(workingLine({ program: working('Run the tests'), doing: 'Bash: Run the tests' }), 'Claude is working · Run the tests');
  assert.strictEqual(workingLine({ program: working('Explore the repo'), doing: 'Agent: Explore the repo' }), 'Claude is working · Explore the repo');
  // a description longer than the host's cut: `doing` ends in "…", the CLI's msg carries the whole of it
  const long = 'Check every file in the tree for the old name and list the ones that still use it, then count them by folder please';
  const cut = toolShortForm('Bash', { description: long + ' and again' });
  assert.ok(cut.endsWith('…'), cut);
  assert.strictEqual(workingLine({ program: working(long + ' and again'), doing: cut }), `Claude is working · ${long} and again`);
});

test('Dexter r2 O1 (measured): a CLI msg that is not the running call\'s description gives the plain line', () => {
  // each msg is what verify/probe-osc-7501.js partC recorded from the real CLI (claude-opus-5-6), markers kept
  // a Grep call: the msg carries the pattern; Grep is never a shown call
  assert.strictEqual(workingLine({ program: working('Searching for probe7501grepmarker'), doing: null }), WORKING_PLAIN);
  // a Bash call with no description: the msg carries the command; the hook side knows only "Bash"
  assert.strictEqual(workingLine({ program: working('Running echo probe7501nodesc'), doing: 'Bash' }), WORKING_PLAIN);
  // after the call's PostToolUse the msg stays for seconds: stale
  assert.strictEqual(workingLine({ program: working('Printing a marker word to the terminal'), doing: null }), WORKING_PLAIN);
  // a turn that ran no tool: text about earlier work, with a path
  assert.strictEqual(workingLine({ program: working('Editing ~\\VibeCode\\x\\CURRENT-feat.md'), doing: null }), WORKING_PLAIN);
  // the msg of one call while another, shown call runs
  assert.strictEqual(workingLine({ program: working('Running rm -rf build'), doing: 'Bash: Delete the build folder' }), WORKING_PLAIN);
  // a msg that only starts like the description, when the description was not cut
  assert.strictEqual(workingLine({ program: working('Run the tests --token=abc'), doing: 'Bash: Run the tests' }), WORKING_PLAIN);
});

test('property: a CLI msg reaches the line only when it is the running call\'s description', () => {
  fc.assert(fc.property(fc.string(), fc.oneof(fc.constant(null), fc.string()), (msg, doing) => {
    const line = workingLine({ program: working(msg), doing });
    if (line === WORKING_PLAIN) return true;
    const task = line.slice('Claude is working · '.length);
    if (typeof doing !== 'string') return false;
    // either the msg was blank and `doing` itself is shown, or the msg is `doing`'s description (whole, or past the host's cut)
    const d = doing.replace(/\s+/g, ' ').trim();
    const told = d.includes(': ') ? d.slice(d.indexOf(': ') + 2) : null;
    return task === d || (told !== null && (task === told || (told.endsWith('…') && task.startsWith(told.slice(0, -1)))));
  }), { numRuns: 500 });
  // generated msgs almost never equal the description, so pin the agreeing case with generated text too
  fc.assert(fc.property(fc.string().filter(s => s.trim() !== '' && !s.includes('…')), (desc) => {
    const one = desc.replace(/\s+/g, ' ').trim();
    return workingLine({ program: working(desc), doing: `Bash: ${one}` }) === `Claude is working · ${one}`;
  }));
});

test('with no word from the CLI, the tool running now', () => {
  assert.strictEqual(workingLine({ program: working(null), doing: 'Bash: Run it' }), 'Claude is working · Bash: Run it');
  assert.strictEqual(workingLine({ program: null, doing: 'Bash' }), 'Claude is working · Bash', 'no 7501 status known at all (an older host or the OS ConPTY)');
});

test('with neither, the plain line as before', () => {
  assert.strictEqual(WORKING_PLAIN, 'Claude is working…');
  assert.strictEqual(workingLine({ program: null, doing: null }), WORKING_PLAIN);
  assert.strictEqual(workingLine({}), WORKING_PLAIN);
  assert.strictEqual(workingLine(), WORKING_PLAIN);
});

test('R5 / Dexter 3: a CLI status that is known and not "working" names no tool (a denied or interrupted call fires no Post)', () => {
  for (const state of ['blocked', 'done', 'error', 'idle']) {
    assert.strictEqual(workingLine({ program: { state, msg: 'Allow Bash?' }, doing: 'Bash: Delete the build folder' }), WORKING_PLAIN, state);
  }
});

test('the text is one line: newlines and runs of spaces become one space; blank counts as absent', () => {
  assert.strictEqual(workingLine({ program: working('  Building\n\nthe\tapp  '), doing: 'Bash: Building the app' }), 'Claude is working · Building the app');
  assert.strictEqual(workingLine({ program: working(' \n '), doing: '  ' }), WORKING_PLAIN);
});

test('Dexter 5: a status cut mid-character upstream leaves no half character on the line', () => {
  const { clean } = require('../app/program-status-display');
  const line = workingLine({ program: clean({ state: 'working', msg: 'x'.repeat(299) + '😀' }), doing: toolShortForm('Bash', { description: 'x'.repeat(299) + '😀' }) });
  assert.doesNotMatch(line, /[\uD800-\uDBFF]$/);
  assert.ok(line.endsWith('x'));
  assert.strictEqual(workingLine({ doing: '\uDC00Bash' }), 'Claude is working · Bash', 'a lone low surrogate too');
  assert.strictEqual(workingLine({ doing: 'Bash: 😀' }), 'Claude is working · Bash: 😀', 'a whole pair stays');
});

// Strings that do not themselves contain the words: whatever the line shows that matches came from this code, not the input.
const BAD = /undefined|null|\[object /;
const text = fc.string().filter(s => !BAD.test(s));
const junk = fc.oneof(fc.constant(undefined), fc.constant(null), text, fc.integer(), fc.boolean(), fc.dictionary(text, text), fc.array(text));

test('property: whatever arrives, the line starts with "Claude is working" and never says undefined or null', () => {
  const program = fc.oneof(junk, fc.record({ state: fc.oneof(fc.constantFrom('working', 'blocked', 'idle'), junk), msg: junk }));
  fc.assert(fc.property(program, junk, (p, doing) => {
    const line = workingLine({ program: p, doing });
    return typeof line === 'string' && line.startsWith('Claude is working') && !BAD.test(line) && !line.includes('\n');
  }));
  for (const v of [undefined, null, 0, false, {}, []]) {
    assert.strictEqual(workingLine({ program: working(v), doing: v }), WORKING_PLAIN, String(v));
  }
});

// --- the short form ----------------------------------------------------------------------------------------------------------

test('R5: the shown tools are exactly the ones whose PreToolUse, PostToolUse and PostToolUseFailure all reach the host', () => {
  // the always-on entries only: a shown tool must not depend on an opt-in entry (host/host.js turns them on today, but need not)
  const s = buildHarnessSettings({ helperPath: 'h.exe', pipeName: 'p' });
  const hooked = (event, tool) => (s.hooks[event] || []).some(e => new RegExp(`^(?:${e.matcher})$`).test(tool));
  for (const tool of SHOWN_TOOLS) {
    for (const event of ['PreToolUse', 'PostToolUse', 'PostToolUseFailure']) assert.ok(hooked(event, tool), `${tool} ${event} is hooked`);
  }
  // ...and a tool the host hears only half of is never shown (its end could go unheard: Dexter 1)
  for (const tool of ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'PowerShell', 'WebFetch', 'Skill', 'mcp__x__y', 'TaskStop']) {
    assert.ok(!SHOWN_TOOLS.includes(tool), tool);
    assert.strictEqual(toolShortForm(tool, { file_path: 'C:/a/b.js', pattern: 'p', description: 'd', command: 'c' }), null, tool);
  }
});

test('a shell call shows its own description, never the command', () => {
  assert.strictEqual(toolShortForm('Bash', { command: 'curl -H "Authorization: SECRET" x', description: 'Fetch the page' }), 'Bash: Fetch the page');
  assert.strictEqual(toolShortForm('Bash', { command: 'echo SECRET' }), 'Bash');
});

test('R6 / Dexter 2: a search\'s pattern never shows (Grep and Glob are not shown at all: their end is not heard)', () => {
  assert.strictEqual(toolShortForm('Grep', { pattern: 'ghp_9fK2xQ7LmB4tR8vN1cZ5wY3hJ6dE0aP2sU4k' }), null);
  assert.strictEqual(toolShortForm('Glob', { pattern: '**/secret-*.env' }), null);
});

test('an agent call names its task, else its type', () => {
  assert.strictEqual(toolShortForm('Agent', { subagent_type: 'Explore', description: 'Find the chat CSS' }), 'Agent: Find the chat CSS');
  assert.strictEqual(toolShortForm('Task', { subagent_type: 'Explore' }), 'Task: Explore');
});

test('odd inputs: no name is null; no input is the name; a long description is cut by code point, never mid-character', () => {
  assert.strictEqual(toolShortForm('', {}), null);
  assert.strictEqual(toolShortForm(undefined, { description: 'a' }), null);
  assert.strictEqual(toolShortForm('Bash', null), 'Bash');
  assert.strictEqual(toolShortForm('Bash', { description: 42 }), 'Bash');
  const long = toolShortForm('Bash', { description: '😀'.repeat(500) });
  assert.strictEqual(Array.from(long).length, DOING_MAX);
  assert.ok(long.endsWith('…'));
  assert.doesNotMatch(long, /[\uD800-\uDBFF]…$/, 'the cut keeps whole characters');
});

test('property: toolShortForm never carries a command, and never says undefined or null', () => {
  const marker = 'CMDMARKER';
  const keys = fc.constantFrom('file_path', 'pattern', 'description', 'subagent_type', 'path', 'other');
  fc.assert(fc.property(fc.constantFrom(...SHOWN_TOOLS, 'Read', 'Grep', 'Other'), fc.dictionary(keys, junk), (name, extra) => {
    const out = toolShortForm(name, { ...extra, command: marker });
    if (!SHOWN_TOOLS.includes(name)) return out === null;
    return typeof out === 'string' && out.startsWith(name) && !out.includes(marker) && !BAD.test(out) && !out.includes('\n');
  }));
});

// --- the feed ----------------------------------------------------------------------------------------------------------------

const ev = (event, payload = {}) => ({ event, payload });
const START = ev('SessionStart', { source: 'startup', session_id: 's1' });
const turn = () => { const f = createChatFeed(); f.handle(START); f.handle(ev('UserPromptSubmit', { prompt: 'go' })); return f; };
const pre = (tool, input, id) => ev('PreToolUse', { tool_name: tool, tool_input: input, ...(id ? { tool_use_id: id } : {}) });
const post = (tool, id, event = 'PostToolUse') => ev(event, { tool_name: tool, ...(id ? { tool_use_id: id } : {}) });

test('R5 / Dexter 4: a tool is named from its PreToolUse to its PostToolUse, not after', () => {
  const f = turn();
  f.handle(pre('Bash', { description: 'Run the tests' }, 't1'));
  assert.strictEqual(f.doing(), 'Bash: Run the tests');
  f.handle(post('Bash', 't1'));
  assert.strictEqual(f.doing(), null, 'Claude writing its answer after the call is not "Bash: Run the tests"');
});

test('R5 / Dexter 3: a failed call ends too', () => {
  const f = turn();
  f.handle(pre('Bash', { description: 'Build' }, 't1'));
  f.handle(post('Bash', 't1', 'PostToolUseFailure'));
  assert.strictEqual(f.doing(), null);
});

test('R5 / Dexter 1: a hooked tool that ends is not left standing for an unhooked one, and an unhooked one is never named', () => {
  const f = turn();
  f.handle(pre('Read', { file_path: 'C:/x/app/a.js' }));          // hooked (occupancy), but not shown
  assert.strictEqual(f.doing(), null);
  f.handle(pre('Bash', { description: 'Quick check' }, 'b1'));
  f.handle(post('Bash', 'b1'));
  // ...then PowerShell runs for three minutes: no hook reaches the host, and the line names nothing
  assert.strictEqual(f.doing(), null);
});

test('two calls at once: the newer is named; when it ends the older one still running is', () => {
  const f = turn();
  f.handle(pre('Agent', { description: 'Explore the repo' }, 'a1'));
  f.handle(pre('Bash', { description: 'Run the tests' }, 'b1'));
  assert.strictEqual(f.doing(), 'Bash: Run the tests');
  f.handle(post('Bash', 'b1'));
  assert.strictEqual(f.doing(), 'Agent: Explore the repo');
  f.handle(post('Agent', 'a1'));
  assert.strictEqual(f.doing(), null);
});

test('Dexter r2 R2-1: a refused call (no Post) is not named once the turn moves on to a later call of any tool', () => {
  // a deny rule or a blocking hook: PreToolUse fires, no PostToolUse / PostToolUseFailure ever does
  for (const next of [pre('Read', { file_path: 'C:/x/a.js' }), pre('Grep', { pattern: 'x' }), pre('Edit', { file_path: 'a' }),
    pre('Bash', { description: 'List the folder' }, 'b2'), pre('Agent', { description: 'Explore' }, 'a9')]) {
    const f = turn();
    f.handle(pre('Bash', { description: 'Delete the build folder', command: 'rm -rf build' }, 'b1'));
    f.handle(next);
    const now = f.doing();
    assert.notStrictEqual(now, 'Bash: Delete the build folder', next.payload.tool_name);
    assert.ok(now === null || !now.includes('Delete the build folder'), next.payload.tool_name);
    if (next.payload.tool_use_id) f.handle(post(next.payload.tool_name, next.payload.tool_use_id));
    assert.strictEqual(f.doing(), null, `after ${next.payload.tool_name} ends, nothing runs: the refused call is not named again`);
    assert.strictEqual(f.snapshot().working, true, 'the turn goes on');
  }
});

test('Dexter r2 R2-1: a refused Agent call ends at the first later call once a call has ended', () => {
  const f = turn();
  f.handle(pre('Agent', { description: 'Refused helper' }, 'a1'));   // blocked by a hook: no Post
  f.handle(pre('Bash', { description: 'Check the tree' }, 'b1'));
  f.handle(post('Bash', 'b1'));
  f.handle(pre('Read', { file_path: 'a.js' }));
  assert.strictEqual(f.doing(), null);
});

test('Dexter r2 R2-1: parallel subagents stay named while they run; a later group ends them all', () => {
  const f = turn();
  f.handle(pre('Agent', { description: 'One' }, 'a1'));
  f.handle(pre('Agent', { description: 'Two' }, 'a2'));
  f.handle(pre('Task', { description: 'Three' }, 'a3'));
  assert.strictEqual(f.doing(), 'Task: Three');
  f.handle(post('Task', 'a3'));
  assert.strictEqual(f.doing(), 'Agent: Two');
  f.handle(post('Agent', 'a2'));
  assert.strictEqual(f.doing(), 'Agent: One');
  // a1 never got its Post, and the main session calls again: its group is over
  f.handle(pre('Grep', { pattern: 'x' }));
  assert.strictEqual(f.doing(), null);
});

test('a call heard twice (two hook entries) ends with its one Post; with no ids the newest of that tool ends', () => {
  const f = turn();
  f.handle(pre('Agent', { description: 'x' }, 'a1'));
  f.handle(pre('Agent', { description: 'x' }, 'a1'));
  f.handle(post('Agent', 'a1'));
  assert.strictEqual(f.doing(), null);
  const g = turn();
  g.handle(pre('Bash', { description: 'one' }));
  g.handle(pre('Bash', { description: 'one' }));
  g.handle(pre('Agent', { description: 'two' }));
  g.handle(post('Bash'));
  assert.strictEqual(g.doing(), 'Agent: two');
  g.handle(post('Agent'));
  assert.strictEqual(g.doing(), null);
});

test('a subagent\'s tool call is not the turn\'s; outside a turn a tool call is nothing', () => {
  const f = turn();
  f.handle(ev('PreToolUse', { tool_name: 'Bash', tool_input: { description: 'x' }, agent_id: 'a1', agent_type: 'Explore' }));
  assert.strictEqual(f.doing(), null);
  const g = createChatFeed();
  g.handle(START);
  g.handle(pre('Bash', { description: 'x' }));
  assert.strictEqual(g.doing(), null);
});

test('the turn\'s end and a new prompt clear the task; a dialog in the middle does not (Miguel L1)', () => {
  for (const end of [ev('Stop', { last_assistant_message: 'done' }), ev('Notification', { notification_type: 'idle_prompt' }), ev('StopFailure'),
    ev('SessionEnd', { session_id: 's1' }), ev('UserPromptSubmit', { prompt: 'two' })]) {
    const g = turn();
    g.handle(pre('Bash', { description: 'Run it' }));
    g.handle(end);
    assert.strictEqual(g.doing(), null, end.event);
  }
  const h = turn();
  h.handle(pre('Bash', { description: 'Run it' }));
  h.handle(ev('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }));
  assert.strictEqual(h.doing(), 'Bash: Run it', 'a permission prompt is not the end of the call');
});

test('Miguel I1: a task change is a small chat-doing frame with no messages; a conversation change is the whole chat', () => {
  const f = createChatFeed();
  assert.strictEqual(f.note(START), null);
  const prompt = f.note(ev('UserPromptSubmit', { prompt: 'go' }));
  assert.strictEqual(prompt.type, 'chat');
  assert.strictEqual(prompt.chat.messages.length, 1);
  assert.strictEqual(f.note(pre('Read', { file_path: 'a.js' })), null, 'a tool that is not shown sends nothing');
  const started = f.note(pre('Bash', { description: 'Run it' }, 't1'));
  assert.deepStrictEqual(started, { type: 'chat-doing', doing: 'Bash: Run it' });
  assert.deepStrictEqual(f.note(post('Bash', 't1')), { type: 'chat-doing', doing: null });
  assert.strictEqual(f.note(post('Bash', 't1')), null, 'nothing changed: nothing sent');
  const stop = f.note(ev('Stop', { last_assistant_message: 'done' }));
  assert.strictEqual(stop.type, 'chat');
  assert.strictEqual(stop.chat.doing, null);
});

test('the snapshot (hello) carries the task too', () => {
  const f = turn();
  f.handle(pre('Bash', { description: 'Run it' }));
  assert.strictEqual(f.snapshot().doing, 'Bash: Run it');
});
