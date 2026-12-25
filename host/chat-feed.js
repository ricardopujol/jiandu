'use strict';
/**
 * The conversation the chat view shows (BACKLOG #157, documentation/DESIGN_CHAT_VIEW.md).
 *
 *   createChatFeed({ now }) -> { note(event) -> frame | null, handle(event) -> changed, doing() -> string | null,
 *                                snapshot() -> { messages, working, doing },
 *                                pendingHistory() -> path | null, seedHistory(messages) -> changed }
 *
 *   note(event) is what the host calls: { type: 'chat', chat: snapshot() } when the conversation or `working` changed,
 *   { type: 'chat-doing', doing } when only the task changed (a small frame: a tool call never re-sends the messages,
 *   PR #295 Miguel I1), else null. handle(event) answers only whether the conversation or `working` changed.
 *
 * Built from the CLI's own hooks and from nothing else, the way host/prompt-keeper.js is:
 *   UserPromptSubmit.prompt         -> a "you" message
 *   Stop.last_assistant_message     -> a Claude message (the CLI's recommended source, over parsing the transcript)
 * A tool call, its result, a dialog and everything a subagent says never become a message: the chat is Ricardo <-> Claude.
 * The one thing a tool call gives is `doing` (#206, R5 of DESIGN_ROUND_2026-12-22): the tool the main session is running
 * NOW, as a short form (toolShortForm), for the "Claude is working" line. Only a tool in SHOWN_TOOLS counts: one whose
 * PreToolUse, PostToolUse AND PostToolUseFailure all reach the host (host/settings-writer.js; test/chat-working-line.test.js
 * pins it), so its end is always heard. It is set at the PreToolUse and cleared at that call's Post / PostToolUseFailure, at
 * a new prompt and at the turn's end. A tool the host never hears about can never be named as if it were running.
 * A refused call (a deny rule, a blocking hook) gets no Post: a later main-session call of any tool ends it (R2-1, see the
 * PreToolUse case for the parallel-subagent exception).
 * A prompt that is another session's message (`<cross-session-message ...>`) is a one-line note and its content is
 * dropped. `working` is true from a prompt until the turn's Stop, StopFailure, SessionEnd or Notification idle_prompt
 * (Esc fires no Stop); each of those clears `doing` too.
 *
 * Earlier messages come from the transcript, which is internal to the CLI and "can break on any release": a resume
 * asks for it ONCE (pendingHistory), host/chat-transcript.js parses it tolerantly, and seedHistory puts what it found
 * BEFORE what the hooks already gave, never repeating a line.
 *
 * The text is untrusted model/user text: it is cut to TEXT_MAX here and is never parsed as HTML anywhere
 * (app/chat-blocks.js builds DOM nodes; no innerHTML).
 */

const TEXT_MAX = 20000;
const MESSAGE_CAP = 200;
const CROSS_SESSION = /^\s*<cross-session-message\b/;
const HARNESS_PROMPT = /^\s*<(?:task-notification|teammate-message)\b/;
const NOTE_TEXT = 'A message from another session arrived';
const CUT_EARLIER = '[Part of this turn\'s earlier text was cut here. The whole of it is in the terminal.]';
const closingPart = (parts) => parts[parts.length - 1];

const DOING_MAX = 120;

const isMain = (p) => !(typeof p.agent_id === 'string' && p.agent_id !== '');

// #206: one line, at most DOING_MAX code points; anything that is not a non-blank string is absent (null), never "undefined".
const oneLine = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
// R5: the tools whose whole life the host hears (Pre, Post and PostToolUseFailure all hooked), and what each shows besides its name.
// Only what the model wrote ABOUT the call is shown, never the call's own arguments (a command, a pattern, a path can hold a secret,
// PR #295 Dexter 2): a shell call's description, an agent call's description or type. Read, Grep, Glob, Edit, Write and the rest are
// not here: their PostToolUseFailure (and for Read / Grep / Glob their PostToolUse) is not hooked, so their end could go unheard.
const SHOWN_TOOLS = new Map([
  ['Bash', (i) => oneLine(i.description)],
  ['Agent', (i) => oneLine(i.description) || oneLine(i.subagent_type)],
  ['Task', (i) => oneLine(i.description) || oneLine(i.subagent_type)],
]);
// The shown calls that run side by side for minutes (parallel subagents), so a later call does not by itself end them (R2-1).
const AGENT_KINDS = new Set(['Agent', 'Task']);

/** A shown tool's call as "Tool: what it is for", or "Tool" with no description; null for a tool not in SHOWN_TOOLS. */
function toolShortForm(name, input) {
  const tool = oneLine(name);
  if (!SHOWN_TOOLS.has(tool)) return null;
  const target = SHOWN_TOOLS.get(tool)(input && typeof input === 'object' ? input : {});
  const out = Array.from(target ? `${tool}: ${target}` : tool);          // code points: a cut never halves a character (Dexter 5)
  return out.length <= DOING_MAX ? out.join('') : `${out.slice(0, DOING_MAX - 1).join('')}…`;
}
const cut = (text) => (text.length <= TEXT_MAX ? { text, truncated: false }
  : { text: text.slice(0, TEXT_MAX).replace(/[\uD800-\uDBFF]$/, ''), truncated: true });

function createChatFeed({ now = Date.now } = {}) {
  let messages = [];
  let working = false;
  let running = [];            // R5: the main session's shown tool calls now running, oldest first: { id (tool_use_id or null), tool, text }; only while `working`
  let seq = 0;
  let transcriptPath = null;
  let wantHistory = false;
  let mainId = null;
  let lastClosing = null;      // the Stop hook's closing text of the newest reply (the message itself may later be expanded to the whole turn)
  let lastReply = null;        // the id of that reply
  let stopReply = null;        // the id of the reply the LATEST Stop pushed, else null: a Stop that adds no reply must not expand an older one (PR #226 Dexter R2-3)

  function push(role, raw) {
    const { text, truncated } = cut(raw);
    messages.push({ id: ++seq, role, text, truncated, at: now() });
    if (messages.length > MESSAGE_CAP) messages = messages.slice(messages.length - MESSAGE_CAP);
  }

  function reset() {
    const changed = messages.length > 0 || working;
    messages = [];
    working = false;
    running = [];
    stopReply = null;
    return changed;
  }

  function apply(event, p) {
    // Whose conversation this is: the session id of the first start. Another `claude` whose hooks reach this pipe (a `claude -p` a skill
    // spawns) carries its own id and must neither wipe this chat nor add to it. /clear and a resume are new ids on the SAME process, so
    // they are adopted; a plain startup with a different id while one is live is foreign (PR #226 Miguel I6).
    const sid = typeof p.session_id === 'string' && p.session_id !== '' ? p.session_id : null;
    if (event === 'SessionStart' && sid !== null && mainId !== null && sid !== mainId && p.source !== 'resume' && p.source !== 'clear') return false;
    if (event !== 'SessionStart' && sid !== null && mainId !== null && sid !== mainId) return false;
    if (event === 'SessionStart') {
      if (sid !== null && p.source !== 'compact') mainId = sid;
      else if (sid !== null && mainId === null) mainId = sid;
      if (typeof p.transcript_path === 'string' && p.transcript_path !== '') transcriptPath = p.transcript_path;
      if (p.source === 'compact') return false;
      wantHistory = p.source === 'resume' && transcriptPath !== null;
      return reset();
    }
    if (!isMain(p)) return false;
    // A turn's end clears its running calls too (a denied or interrupted call fires no Post).
    if (event === 'Stop' || event === 'StopFailure' || event === 'SessionEnd' || (event === 'Notification' && p.notification_type === 'idle_prompt')) running = [];
    const useId = typeof p.tool_use_id === 'string' && p.tool_use_id !== '' ? p.tool_use_id : null;
    switch (event) {
      case 'PreToolUse': {
        const text = working ? toolShortForm(p.tool_name, p.tool_input) : null;
        // the same call heard twice (two hook entries can match one tool) is one call: by its id, or with no id the same newest call
        const seen = useId !== null ? running.some(r => r.id === useId) : running.length > 0 && running[running.length - 1].id === null && running[running.length - 1].text === text;
        // PR #295 Dexter r2 R2-1: a call that a deny rule or a blocking hook refused gets NO Post (mood-machine.js noteTool says the
        // same), so a later call of the main session, of ANY tool (Read and Grep are hooked for occupancy), ends the older ones -- the
        // mood machine's own rule. One exception keeps parallel subagents named: an Agent/Task call stays while no call has ended
        // since it began (they start together in one burst, and none ends before the burst is out); once a sibling has ended, the
        // next call proves its group is over. Wrongly ending a read-only Bash that runs beside another call only under-reports:
        // the plain line, never a stale name.
        if (!seen) running = running.filter(r => AGENT_KINDS.has(r.tool) && !r.passed);
        if (text !== null && !seen) running.push({ id: useId, tool: oneLine(p.tool_name), text, passed: false });
        return false;        // the task is not the conversation: note() sends it in its own frame
      }
      case 'PostToolUse':
      case 'PostToolUseFailure': {
        // that call ended: by its id, else (no id) the newest running call of the same tool
        const tool = oneLine(p.tool_name);
        let at = useId !== null ? running.findIndex(r => r.id === useId) : -1;
        if (at < 0 && useId === null) at = running.map(r => r.tool).lastIndexOf(tool);
        if (at >= 0) running.splice(at, 1);
        for (const r of running) r.passed = true;      // a call ended while these ran: the next call is a later group
        return false;
      }
      case 'UserPromptSubmit': {
        working = true;
        running = [];
        if (typeof p.prompt !== 'string' || p.prompt.trim() === '') return true;
        if (CROSS_SESSION.test(p.prompt)) push('note', NOTE_TEXT);
        else if (HARNESS_PROMPT.test(p.prompt)) return true;     // a background task's or a teammate's notice starts a turn but isn't the person's words
        else push('user', p.prompt);
        return true;
      }
      case 'Stop': {
        const was = working;
        working = false;
        stopReply = null;
        const said =typeof p.last_assistant_message === 'string' ? p.last_assistant_message : '';
        if (said.trim() === '') return was;
        const last = messages[messages.length - 1];
        // Stop can fire more than once around one turn ending: a second identical reply with no prompt between is the same reply.
        if (last && last.role === 'assistant' && lastClosing === cut(said).text) return was;
        push('assistant', said);
        lastClosing = cut(said).text;
        lastReply = seq;
        stopReply = seq;
        return true;
      }
      // Esc interrupts a turn and fires no Stop; Claude Code's idle_prompt is the only word that it is back at the prompt (host/turn-state.js)
      case 'Notification': {
        if (p.notification_type !== 'idle_prompt') return false;
        const was = working;
        working = false;
        return was;
      }
      case 'StopFailure':
      case 'SessionEnd': {
        const was = working;
        working = false;
        if (event === 'SessionEnd' && sid !== null && sid === mainId) mainId = null;
        return was;
      }
      default:
        return false;
    }
  }

  function handle(ev) {
    if (!ev || typeof ev !== 'object' || typeof ev.event !== 'string') return false;
    return apply(ev.event, ev.payload && typeof ev.payload === 'object' ? ev.payload : {});
  }

  const doing = () => (running.length > 0 ? running[running.length - 1].text : null);

  function note(ev) {
    const was = doing();
    if (handle(ev)) return { type: 'chat', chat: snapshot() };
    const now = doing();
    return now !== was ? { type: 'chat-doing', doing: now } : null;
  }

  const snapshot = () => ({ messages: messages.map(m => ({ ...m })), working, doing: doing() });

  const key = (m) => `${m.role}\u0000${m.text}`;

  // `file` is the transcript the history was read from: a read that resolves after the conversation moved on to another one's
  // transcript (a second /resume) belongs to the old one and is dropped, leaving the new read to seed (PR #226 Dexter 11).
  function seedHistory(history, file) {
    if (!wantHistory) return false;
    if (typeof file === 'string' && file !== transcriptPath) return false;
    wantHistory = false;
    if (!Array.isArray(history)) return false;
    const old = history.filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim() !== '');
    // The hooks' first line may already be in the transcript (it was written while we read): stop before it.
    let upTo = old.length;
    if (messages.length) {
      // the LAST match: the transcript is in order and the hooks' line is its newest, so an earlier identical "yes" is not it
      const at = old.findLastIndex(m => key(m) === key(messages[0]));
      if (at >= 0) upTo = at;
    }
    const prefix = old.slice(0, upTo);
    if (prefix.length === 0) return false;
    lastReply = null;                      // ids are re-issued below
    stopReply = null;
    const keep = messages;
    messages = [];
    for (const m of prefix) push(m.role, m.text);
    // Re-id what the hooks gave so ids still only grow.
    for (const m of keep) messages.push({ ...m, id: ++seq });
    if (messages.length > MESSAGE_CAP) messages = messages.slice(messages.length - MESSAGE_CAP);
    return true;
  }

  /**
   * Stop.last_assistant_message is only the turn's LAST text block. host/chat-transcript.js lastTurnTexts reads every text block of the turn
   * from the transcript; this swaps the reply `id` (lastReplyId() at the Stop) for them, joined in order into one bubble. The hook's closing
   * text is always the final block: the Stop can fire before the transcript's last line is flushed, and the closing block must not be lost.
   * Nothing readable (no blocks) leaves the reply as the hook gave it. -> changed
   */
  function expandReply(id, blocks) {
    const i = messages.findIndex(m => m.id === id && m.role === 'assistant');
    if (i < 0 || !Array.isArray(blocks)) return false;
    const parts = blocks.filter(b => typeof b === 'string' && b.trim() !== '');
    if (parts.length === 0) return false;
    const closing = id === lastReply && lastClosing !== null ? lastClosing : messages[i].text;   // not the current text: it may already be expanded
    if (cut(parts[parts.length - 1]).text.trim() !== closing.trim()) parts.push(closing);
    else parts[parts.length - 1] = closing;
    let text;
    let truncated = false;
    const joined = parts.join('\n\n');
    if (joined.length <= TEXT_MAX) text = joined;
    else {
      // Over the cap: the CLOSING message is the answer and stays whole; the cut comes out of the earlier text, whose head is kept, with a
      // note in the text where it was cut (PR #226 Dexter R2-2). No room left for even that (a closing message near the cap) keeps the closing alone.
      const tail = `\n\n${CUT_EARLIER}\n\n${closingPart(parts)}`;
      const room = TEXT_MAX - tail.length;
      if (room > 0) text = parts.slice(0, -1).join('\n\n').slice(0, room).replace(/[\uD800-\uDBFF]$/, '') + tail;
      else ({ text, truncated } = cut(closingPart(parts)));
    }
    if (text === messages[i].text) return false;
    messages[i] = { ...messages[i], text, truncated: truncated || messages[i].truncated };
    return true;
  }

  return {
    note,
    handle,
    doing,
    expandReply,
    lastReplyId: () => stopReply,
    transcriptPath: () => transcriptPath,
    snapshot,
    pendingHistory: () => (wantHistory ? transcriptPath : null),
    seedHistory,
  };
}

module.exports = { createChatFeed, toolShortForm, SHOWN_TOOLS: [...SHOWN_TOOLS.keys()], TEXT_MAX, MESSAGE_CAP, DOING_MAX };
