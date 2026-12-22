'use strict';
/**
 * #206: the chat view's "Claude is working" line says what the turn is doing.
 *
 *   app/chat-display.js workingLine({ program, doing })  picks the text: the CLI's own status (OSC 7501) when it is working and says
 *                                                         something, else the last tool call's short form, else the plain line
 *   host/chat-feed.js toolShortForm(name, input)          the short form: the tool and its target, never a command line
 *   host/chat-feed.js snapshot().doing                    the main session's last tool call in this turn, null outside one
 *
 * The invariant: the line is never a guess and never shows "undefined" or "null".
 */
const test = require('node:test');
const assert = require('node:assert');
const fc = require('fast-check');

const { workingLine, WORKING_PLAIN } = require('../app/chat-display');
const { createChatFeed, toolShortForm } = require('../host/chat-feed');

const working = (msg) => ({ state: 'working', kind: null, msg, progress: null });

test('the CLI\'s own status comes first when it is working and says something', () => {
  assert.strictEqual(workingLine({ program: working('Running the tests'), doing: 'Read: a.js' }), 'Claude is working · Running the tests');
});

test('with no word from the CLI, the last tool call\'s short form', () => {
  assert.strictEqual(workingLine({ program: working(null), doing: 'Read: a.js' }), 'Claude is working · Read: a.js');
  assert.strictEqual(workingLine({ program: null, doing: 'Bash' }), 'Claude is working · Bash');
});

test('with neither, the plain line as before', () => {
  assert.strictEqual(WORKING_PLAIN, 'Claude is working…');
  assert.strictEqual(workingLine({ program: null, doing: null }), WORKING_PLAIN);
  assert.strictEqual(workingLine({}), WORKING_PLAIN);
  assert.strictEqual(workingLine(), WORKING_PLAIN);
});

test('a status that is not "working" is not the task (a blocked or done message is about something else)', () => {
  for (const state of ['blocked', 'done', 'error', 'idle']) {
    assert.strictEqual(workingLine({ program: { state, msg: 'Allow Bash?' }, doing: 'Bash' }), 'Claude is working · Bash', state);
  }
});

test('the text is one line: newlines and runs of spaces become one space; blank counts as absent', () => {
  assert.strictEqual(workingLine({ program: working('  Building\n\nthe\tapp  '), doing: null }), 'Claude is working · Building the app');
  assert.strictEqual(workingLine({ program: working(' \n '), doing: '  ' }), WORKING_PLAIN);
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
  // and an absent value is never printed as a word
  for (const v of [undefined, null, 0, false, {}, []]) {
    const line = workingLine({ program: working(v), doing: v });
    assert.strictEqual(line, WORKING_PLAIN, String(v));
  }
});

test('toolShortForm: a file tool names the file, not the path', () => {
  assert.strictEqual(toolShortForm('Read', { file_path: 'C:\\Users\\x\\app\\renderer.js' }), 'Read: renderer.js');
  assert.strictEqual(toolShortForm('Edit', { file_path: '/home/x/a.md' }), 'Edit: a.md');
  assert.strictEqual(toolShortForm('NotebookEdit', { notebook_path: 'C:/n/b.ipynb' }), 'NotebookEdit: b.ipynb');
});

test('toolShortForm: a search names its pattern', () => {
  assert.strictEqual(toolShortForm('Grep', { pattern: 'chat-working', path: 'C:/x' }), 'Grep: chat-working');
  assert.strictEqual(toolShortForm('Glob', { pattern: '**/*.js' }), 'Glob: **/*.js');
});

test('toolShortForm: a shell call shows its own description, never the command', () => {
  assert.strictEqual(toolShortForm('Bash', { command: 'curl -H "Authorization: SECRET" x', description: 'Fetch the page' }), 'Bash: Fetch the page');
  assert.strictEqual(toolShortForm('Bash', { command: 'echo SECRET' }), 'Bash');
  assert.strictEqual(toolShortForm('PowerShell', { command: 'Get-Item SECRET' }), 'PowerShell');
});

test('toolShortForm: an agent call names its task, else its type', () => {
  assert.strictEqual(toolShortForm('Agent', { subagent_type: 'Explore', description: 'Find the chat CSS' }), 'Agent: Find the chat CSS');
  assert.strictEqual(toolShortForm('Task', { subagent_type: 'Explore' }), 'Task: Explore');
});

test('toolShortForm: an unknown tool is its name; no name is null; a long target is cut', () => {
  assert.strictEqual(toolShortForm('mcp__x__y', { anything: 'SECRET' }), 'mcp__x__y');
  assert.strictEqual(toolShortForm('', {}), null);
  assert.strictEqual(toolShortForm(undefined, { file_path: 'a.js' }), null);
  assert.strictEqual(toolShortForm('Read', null), 'Read');
  assert.strictEqual(toolShortForm('Read', { file_path: 42 }), 'Read');
  assert.ok(toolShortForm('Grep', { pattern: 'x'.repeat(5000) }).length <= 120);
});

test('property: toolShortForm never carries a command, and never says undefined or null', () => {
  const marker = 'CMDMARKER';
  const keys = fc.constantFrom('file_path', 'notebook_path', 'pattern', 'description', 'subagent_type', 'path', 'other');
  fc.assert(fc.property(fc.constantFrom('Bash', 'PowerShell', 'Read', 'Grep', 'Glob', 'Agent', 'Task', 'Other'), fc.dictionary(keys, junk), (name, extra) => {
    const out = toolShortForm(name, { ...extra, command: marker });
    return typeof out === 'string' && out.startsWith(name) && !out.includes(marker) && !BAD.test(out) && !out.includes('\n');
  }));
});

const ev = (event, payload = {}) => ({ event, payload });
const START = ev('SessionStart', { source: 'startup', session_id: 's1' });

test('chat feed: the main session\'s tool call during a turn is the snapshot\'s `doing`; it adds no message', () => {
  const f = createChatFeed();
  f.handle(START);
  assert.strictEqual(f.snapshot().doing, null);
  f.handle(ev('UserPromptSubmit', { prompt: 'fix it' }));
  assert.strictEqual(f.handle(ev('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'C:/a/b.js' } })), true);
  assert.strictEqual(f.snapshot().doing, 'Read: b.js');
  assert.strictEqual(f.handle(ev('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'C:/z/b.js' } })), false, 'the same short form changes nothing');
  assert.strictEqual(f.snapshot().messages.length, 1);
});

test('chat feed: a subagent\'s tool call is not the turn\'s', () => {
  const f = createChatFeed();
  f.handle(START);
  f.handle(ev('UserPromptSubmit', { prompt: 'go' }));
  assert.strictEqual(f.handle(ev('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'x.js' }, agent_id: 'a1', agent_type: 'Explore' })), false);
  assert.strictEqual(f.snapshot().doing, null);
});

test('chat feed: outside a turn a tool call is nothing; the turn\'s end clears `doing`', () => {
  const f = createChatFeed();
  f.handle(START);
  assert.strictEqual(f.handle(ev('PreToolUse', { tool_name: 'Bash', tool_input: { description: 'x' } })), false);
  assert.strictEqual(f.snapshot().doing, null);
  for (const end of [ev('Stop', { last_assistant_message: 'done' }), ev('Notification', { notification_type: 'idle_prompt' }), ev('StopFailure'), ev('SessionEnd', { session_id: 's1' })]) {
    const g = createChatFeed();
    g.handle(START);
    g.handle(ev('UserPromptSubmit', { prompt: 'go' }));
    g.handle(ev('PreToolUse', { tool_name: 'Bash', tool_input: { description: 'Run it' } }));
    assert.strictEqual(g.snapshot().doing, 'Bash: Run it');
    g.handle(end);
    assert.strictEqual(g.snapshot().doing, null, end.event);
  }
  const h = createChatFeed();
  h.handle(START);
  h.handle(ev('UserPromptSubmit', { prompt: 'one' }));
  h.handle(ev('PreToolUse', { tool_name: 'Glob', tool_input: { pattern: '*.js' } }));
  h.handle(ev('UserPromptSubmit', { prompt: 'two' }));
  assert.strictEqual(h.snapshot().doing, null, 'a new prompt starts with no task');
});
