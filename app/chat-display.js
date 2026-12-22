'use strict';
/**
 * The chat view's DOM (BACKLOG #157 + #149, documentation/DESIGN_CHAT_VIEW.md): the conversation as bubbles, a Copy
 * button on every code block, command or path, quote and draft plus "Copy reply" on each of Claude's messages, a
 * "Claude is working..." line, the one-line flip note, and the type box.
 *
 *   create({ doc, els, copy, openLink, send, later }) -> { update(state), focusInput(), submit(), keepBottom(change) }
 *
 * `els` are the elements app/renderer.html already holds: { root, log, working, flip, form, input }.
 * `update({ messages, working, doing, program, view: { show, note } })` repaints (`doing` and `program` pick the working line's task,
 * workingLine below); `copy(text)` goes through the clipboard bridge,
 * `openLink(href)` opens a link in the person's browser, `send(text)` types the message into the CLI (the caller
 * puts it on the pty exactly like typing) and answers { ok }.
 *
 * MODEL TEXT IS UNTRUSTED: every node here is built with createElement and textContent from app/chat-blocks.js's
 * blocks. There is no innerHTML, no insertAdjacentHTML, no outerHTML anywhere in this file (test/chat-display.test.js
 * scans for them), a link only exists if chat-blocks vouched for its address, and it opens through `openLink`,
 * never by navigating this page.
 *
 * Loaded as a plain <script> in renderer.html, so it is wrapped: every file there shares ONE global scope (CLAUDE.md).
 */

(function (root) {

const markdown = () => (typeof module !== 'undefined' && module.exports ? require('./chat-blocks') : root.chatBlocks);
const COPIED_MS = 1500;
const STICK_PX = 40;           // within this of the bottom, new messages keep the view at the bottom
const WORKING_HEAD = 'Claude is working';
const WORKING_PLAIN = `${WORKING_HEAD}…`;

// #206: the "Claude is working" line's text. The task is, in order: the CLI's own status (OSC 7501, app/program-status-display.js clean())
// when it is `working` and says something; else the tool running now (host/chat-feed.js `doing`); else the plain line.
// Never a guess: a value that is not a non-blank string is absent, so "undefined" or "null" can never reach the screen. A CLI status that
// is known and not `working` (blocked on a dialog, idle after a denial or Esc) names no tool either (PR #295 Dexter 3, R5).
// A lone surrogate (a status cut mid-character upstream, Dexter 5) is dropped, so no half character reaches the line.
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const oneLine = (s) => (typeof s === 'string' ? s.replace(LONE, '').replace(/\s+/g, ' ').trim() : '');
// PR #295 Dexter r2 O1, MEASURED (verify/probe-osc-7501.js partC, claude-opus-5-6): the CLI's working msg is free text that can carry a
// secret or be stale -- "Searching for <the Grep pattern>", "Running <the command>" for a Bash call with no description, the last call's
// description for seconds after that call's PostToolUse, and on a turn that ran no tool, text about earlier work with a file path in it.
// So the msg is shown ONLY when it is the description of the shown call running now (`doing` is "<Tool>: <description>", the
// description cut to host/chat-feed.js DOING_MAX with a closing "…"); any other msg gives the plain line. A blank msg leaves `doing`.
const describes = (said, doing) => {
  const at = doing.indexOf(': ');
  if (at < 0) return false;
  const told = doing.slice(at + 2);
  return told.endsWith('…') ? told.length > 1 && said.startsWith(told.slice(0, -1)) : said === told;
};
function workingLine({ program, doing } = {}) {
  const known = !!program && typeof program === 'object';
  if (known && program.state !== 'working') return WORKING_PLAIN;
  const now = oneLine(doing);
  const said = known ? oneLine(program.msg) : '';
  const task = said ? (describes(said, now) ? said : '') : now;
  return task ? `${WORKING_HEAD} · ${task}` : WORKING_PLAIN;
}

function create({ doc, els, copy, openLink, send, later = (fn, ms) => setTimeout(fn, ms) }) {
  const md = markdown();
  let shown = null;            // the message signature last painted: ids and text lengths (null: nothing painted yet)
  const nodes = [];            // the painted message nodes, in order (the first `shown.length` of the log's children)
  let empty = null;            // the "nothing yet" line while there is no message

  const el = (tag, cls, txt) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };

  function copyButton(label, getText, cls = '', idle = 'Copy') {
    const b = el('button', `chat-copy ${cls}`.trim(), idle);
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', async (ev) => {
      ev.preventDefault();
      let ok = false;
      try { const r = await copy(getText()); ok = !r || r.ok !== false; } catch { ok = false; }
      b.textContent = ok ? 'Copied' : 'Couldn\'t copy';
      b.classList.toggle('chat-copy-ok', ok);
      later(() => { b.textContent = idle; b.classList.remove('chat-copy-ok'); }, COPIED_MS);
    });
    return b;
  }

  function inlines(list, parent) {
    for (const n of list) {
      if (n.t === 'text') parent.append(doc.createTextNode(n.v));
      else if (n.t === 'code') {
        const wrap = el('span', 'chat-inline');
        wrap.append(el('code', 'chat-code', n.v));
        if (n.copy) wrap.append(copyButton('Copy this command or path', () => n.copyText, 'chat-copy-inline'));
        parent.append(wrap);
      } else if (n.t === 'strong' || n.t === 'em') {
        const e = el(n.t === 'strong' ? 'strong' : 'em');
        inlines(n.c, e);
        parent.append(e);
      } else if (n.t === 'link') {
        const a = el('a', 'chat-link');
        a.setAttribute('href', n.href);
        a.setAttribute('rel', 'noopener noreferrer');
        a.title = n.href;
        inlines(n.c, a);
        a.addEventListener('click', (ev) => { ev.preventDefault(); openLink(n.href); });
        parent.append(a);
      }
    }
  }

  function blocks(list, parent) {
    for (const b of list) {
      if (b.type === 'heading') {
        const h = el('div', `chat-h chat-h${Math.min(b.level, 4)}`);
        h.setAttribute('role', 'heading');
        h.setAttribute('aria-level', String(Math.min(b.level + 1, 6)));
        inlines(b.inlines, h);
        parent.append(h);
      } else if (b.type === 'paragraph') {
        const p = el('p', 'chat-p');
        inlines(b.inlines, p);
        parent.append(p);
      } else if (b.type === 'draft') {
        const wrap = el('div', 'chat-draft');
        blocks(b.blocks, wrap);
        wrap.append(copyButton('Copy this draft', () => b.text));
        parent.append(wrap);
      } else if (b.type === 'code') {
        const box = el('div', 'chat-codeblock');
        const bar = el('div', 'chat-codebar');
        bar.append(el('span', 'chat-lang', b.lang), copyButton('Copy this code', () => b.text));
        const pre = el('pre', 'chat-pre');
        pre.append(el('code', '', b.text));
        box.append(bar, pre);
        parent.append(box);
      } else if (b.type === 'quote') {
        const box = el('div', 'chat-quotebox');
        const q = el('blockquote', 'chat-quote');
        blocks(b.blocks, q);
        box.append(q, copyButton('Copy this quote', () => b.text));
        parent.append(box);
      } else if (b.type === 'list') {
        const l = el(b.ordered ? 'ol' : 'ul', 'chat-list');
        if (b.ordered && Number.isInteger(b.start) && b.start !== 1) l.start = b.start;
        for (const it of b.items) {
          const li = el('li', 'chat-li');
          inlines(it.inlines, li);
          blocks(it.blocks, li);
          l.append(li);
        }
        parent.append(l);
      } else if (b.type === 'table') {
        const t = el('table', 'chat-table');
        const head = el('tr');
        for (const c of b.head) { const th = el('th'); inlines(c, th); head.append(th); }
        t.append(head);
        for (const r of b.rows) { const tr = el('tr'); for (const c of r) { const td = el('td'); inlines(c, td); tr.append(td); } t.append(tr); }
        parent.append(t);
      } else if (b.type === 'hr') parent.append(el('hr', 'chat-hr'));
    }
  }

  function message(m) {
    if (m.role === 'note') return el('div', 'chat-msg chat-note', m.text);
    const box = el('div', `chat-msg ${m.role === 'user' ? 'chat-user' : 'chat-claude'}`);
    box.dataset.id = String(m.id);
    box.append(el('div', 'chat-who', m.role === 'user' ? 'You' : 'Claude'));
    if (m.role === 'user') box.append(el('div', 'chat-text', m.text));
    else {
      const body = el('div', 'chat-body');
      blocks(md.parseMarkdown(m.text), body);
      box.append(body);
    }
    if (m.truncated === true) box.append(el('div', 'chat-cut', 'This message was cut here. The whole of it is in the terminal.'));
    if (m.role === 'assistant') {
      const actions = el('div', 'chat-actions');
      actions.append(copyButton('Copy the whole reply', () => m.text, 'chat-copy-reply', 'Copy reply'));
      box.append(actions);
    }
    return box;
  }

  // The working line is a live region (role="status"). Its head, "Claude is working", never changes, so a screen reader says it once per
  // turn; the task after it is aria-hidden, so a new tool call is not read out each time (PR #295 Miguel L6). The tooltip holds the
  // whole line, for what the ellipsis cuts.
  let workingTail = null;
  function paintWorking(line) {
    if (!workingTail || workingTail.parentNode !== els.working) {
      workingTail = el('span', 'chat-working-task');
      workingTail.setAttribute('aria-hidden', 'true');
      els.working.replaceChildren(doc.createTextNode(WORKING_HEAD), workingTail);
    }
    const tail = line.slice(WORKING_HEAD.length);
    if (workingTail.textContent !== tail) workingTail.textContent = tail;
    if (els.working.title !== line) els.working.title = line;
  }

  const signature = (messages) => messages.map(m => `${m.id}:${m.text.length}`);
  const same = (a, b) => b !== null && a.length === b.length && a.every((x, i) => x === b[i]);

  function update(state) {
    const view = state && state.view ? state.view : { show: 'terminal', note: null };
    const messages = state && Array.isArray(state.messages) ? state.messages : [];
    const becameVisible = view.show === 'chat' && els.root.hidden;
    els.root.hidden = view.show !== 'chat';
    els.flip.hidden = !view.note;
    els.flip.textContent = view.note || '';
    els.working.hidden = !(view.show === 'chat' && state && state.working === true);
    if (!els.working.hidden) paintWorking(workingLine({ program: state.program, doing: state.doing }));
    const log = els.log;
    const sig = signature(messages);
    if (same(sig, shown)) {
      // A hidden element has no scroll height: coming into view starts at the newest message, not the top.
      if (becameVisible) log.scrollTop = log.scrollHeight;
      return;
    }
    // Only what changed is touched (PR #226 Miguel I3): ids only grow, so the messages that were already painted and still lead the list keep
    // their nodes (a screen reader reads only the addition to this log, a selection or a focused Copy button survives), and only the tail
    // from the first difference is rebuilt.
    const prev = shown || [];
    let keep = 0;
    while (keep < prev.length && keep < sig.length && prev[keep] === sig[keep]) keep++;
    shown = sig;
    const atBottom = becameVisible || log.scrollHeight - log.scrollTop - log.clientHeight <= STICK_PX;
    if (empty && (messages.length > 0 || keep === 0)) { empty.remove(); empty = null; }
    for (const n of nodes.splice(keep)) n.remove();
    if (messages.length === 0) {
      empty = el('div', 'chat-empty', 'Nothing to show yet. Your prompts and Claude\'s replies will appear here, without the tool lines.');
      log.append(empty);
    }
    for (const m of messages.slice(keep)) { const n = message(m); nodes.push(n); log.append(n); }
    if (atBottom) log.scrollTop = log.scrollHeight;
  }

  async function submit() {
    const text = els.input.value;
    if (text.trim() === '') return;
    let r;
    try { r = await send(text); } catch { r = { ok: false }; }
    // The box is cleared only when the send says it went: a refusal keeps the person's text and says why in one line.
    const sent = !!r && r.ok === true;
    if (sent) { els.input.value = ''; els.input.style.height = ''; }
    if (els.sendNote) {
      const note = !sent && r && typeof r.note === 'string' ? r.note : '';
      els.sendNote.textContent = note;
      els.sendNote.hidden = note === '';
    }
  }

  // R8 (#191): the log has no scrollbar and the keyboard sits in the type box, so the box's PageUp / PageDown page the log, and with the
  // box empty Ctrl+Home / Ctrl+End jump to the log's top / bottom (with text in it they keep moving the caret, as in any text box).
  function scrollKey(ev) {
    if (ev.isComposing || ev.altKey || ev.metaKey || ev.shiftKey) return false;
    const log = els.log;
    const page = Math.max(40, log.clientHeight - STICK_PX);
    let to = null;
    if (!ev.ctrlKey && ev.key === 'PageUp') to = log.scrollTop - page;
    else if (!ev.ctrlKey && ev.key === 'PageDown') to = log.scrollTop + page;
    else if (ev.ctrlKey && els.input.value === '' && ev.key === 'Home') to = 0;
    else if (ev.ctrlKey && els.input.value === '' && ev.key === 'End') to = log.scrollHeight;
    if (to === null) return false;
    ev.preventDefault();
    log.scrollTop = Math.max(0, to);
    return true;
  }

  els.form.addEventListener('submit', (ev) => { ev.preventDefault(); submit(); });
  els.input.addEventListener('input', () => { if (els.sendNote) { els.sendNote.textContent = ''; els.sendNote.hidden = true; } });
  els.input.addEventListener('keydown', (ev) => {
    if (scrollKey(ev)) return;
    if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return;
    ev.preventDefault();
    submit();
  });

  // PR #233 F11 (Miguel M1): a change that grows the log (a zoom step) under a reader at the bottom keeps them there, by the same STICK_PX rule
  // update() follows new messages with, so the next reply is still followed. A reader scrolled up is left where they were.
  function keepBottom(change) {
    const log = els.log;
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight <= STICK_PX;
    change();
    if (atBottom) log.scrollTop = log.scrollHeight;
  }

  return { update, submit, keepBottom, focusInput: () => els.input.focus() };
}

const api = { create, workingLine, COPIED_MS, WORKING_PLAIN, WORKING_HEAD };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.chatDisplay = api;

})(typeof window !== 'undefined' ? window : globalThis);
