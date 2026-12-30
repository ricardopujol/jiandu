'use strict';
/**
 * The main process's headless-verification code (moved out of app/main.js, unchanged in behaviour): the screenshot capture, the
 * vault probe and Jiandu Home's probe reach. Nothing here runs unless a probe or the screenshot path asks for it.
 *
 *   capture(wc, file)                 a page's PNG, retried while capturePage answers empty, checked on disk; returns its size
 *   stripFileFor(file)                <name>.png -> <name>.strip.png
 *   startVaultProbe({ value, secretsOf, readClipboard })   the vault probe, 2.5 s after the call
 *   homeProbeApi({ homeWindow, showHome, metrics })          the Home probe's reach (verify/probe-home.js, verify/probe-home-memory.js)
 *
 * No Electron here: what it touches is handed in, so this loads under plain node.
 */
const fs = require('fs');

async function capture(wc, file) {
  // RETRIED. capturePage intermittently returns an empty image -- observed
  // several times in a row while the host, the hooks and the renderer all
  // reported healthy, so it is the capture and not the page. Reporting it
  // as a probe failure sent me looking for a product bug that was not
  // there, more than once.
  let png = null;
  for (let attempt = 1; attempt <= 4 && !(png && png.length); attempt++) {
    if (attempt > 1) {
      console.log(`[main] capturePage came back empty, retry ${attempt - 1}`);
      await new Promise(r => setTimeout(r, 700));
    }
    try {
      png = (await wc.capturePage()).toPNG();
    } catch (err) {
      console.log('[main] capturePage threw:', err.message);
    }
  }
  if (!png || png.length === 0) throw new Error('capturePage returned an empty image 4 times');
  fs.writeFileSync(file, png);
  // Verify before exiting. app.exit() is a hard exit that has been
  // observed truncating the file to zero bytes even after a synchronous
  // write, and a 0-byte PNG reads as "the GUI rendered nothing" rather
  // than as the write race it actually is.
  const onDisk = fs.statSync(file).size;
  if (onDisk !== png.length) throw new Error(`wrote ${png.length}B but file is ${onDisk}B`);
  return onDisk;
}

// The strip's file next to the view's: <name>.png -> <name>.strip.png
const stripFileFor = (file) => file.replace(/(\.png)?$/i, '.strip.png');

// Headless verification of the secret store. The unit tests inject a fake
// cipher, so they say nothing about whether DPAPI actually works here; this
// exercises the real safeStorage and the real OS clipboard. It prints only
// BOOLEANS -- never the secret, which would defeat the thing being tested.
// `secretsOf()` is read when the timer fires, not at the call: registerIpc runs before startProject makes the launch window's record
// (PR #256 Miguel B2).
function startVaultProbe({ value, secretsOf, readClipboard }) {
  setTimeout(() => {
    const secrets = secretsOf();     // the launch window's service (null before it exists)
    if (secrets === null) { console.log('[vault-probe] no secret service for the launch window'); return; }
    console.log('[vault-probe] available:', secrets.available());
    const added = secrets.add({ label: 'probe entry', secret: value });
    console.log('[vault-probe] stored:', added.ok, added.error || '');
    const listed = secrets.list();
    console.log('[vault-probe] listed:', listed.length);
    console.log('[vault-probe] list-leaks:', JSON.stringify(listed).includes(value));
    if (added.ok) {
      const shown = secrets.reveal(added.entry.id);
      console.log('[vault-probe] revealed-matches:', shown.ok && shown.secret === value);
      secrets.copy(added.entry.id);
      console.log('[vault-probe] clipboard-matches:', readClipboard() === value);
      // Deliberately NOT removed. The probe's strongest assertion is that the
      // file holds no plaintext, and deleting the entry first made that
      // assertion pass against an empty 25-byte vault -- vacuously true.
      console.log('[vault-probe] left-on-disk: true');
    }
  }, 2500);
}

// The Home probe's reach (only with the probe driver's port and token): the window's state, and a real click or typing in its page.
function homeProbeApi({ homeWindow, showHome, metrics = () => [] }) {
  const page = async (js) => { const w = homeWindow.win(); return w ? w.webContents.executeJavaScript(js) : null; };
  return {
    async state() {
      const w = homeWindow.win();
      const dom = w ? await page(`({ title: document.title, cards: [...document.querySelectorAll('.card')].map((c) => ({ key: c.dataset.key,
        cls: c.className, state: (c.querySelector('.state') || {}).textContent || '',
        ask: (c.querySelector('.confirm .question') || {}).textContent || null, note: (c.querySelector('.card-note') || {}).textContent || null,
        form: !!c.querySelector('.lane-form'), section: (c.closest('[data-section]') || { dataset: {} }).dataset.section || null,
        band: (() => { const b = c.querySelector('.band'); if (!b) return null; const s = getComputedStyle(b);
          return { bg: s.backgroundColor, text: getComputedStyle(b.querySelector('.label')).color, accent: s.borderBottomColor,
            height: b.getBoundingClientRect().height, pic: !!b.querySelector('canvas, img, video') }; })(),
        pic: (() => { const l = c.querySelector('.card-pic'); if (!l || getComputedStyle(l).display === 'none') return null;
          const cv = l.querySelector('canvas.still'); const r = l.getBoundingClientRect(); const cr = c.getBoundingClientRect();
          return { shown: !!cv && cv.getAttribute('data-painted') === '1', decodes: cv ? Number(cv.getAttribute('data-decodes')) : null,
            loadstarts: cv ? Number(cv.getAttribute('data-loadstarts')) : null, veil: getComputedStyle(l, '::after').opacity,
            veilColour: getComputedStyle(l, '::after').backgroundColor,
            status: Object.fromEntries(['ok', 'accent', 'bad'].map((k) => [k, getComputedStyle(c).getPropertyValue('--card-' + k).trim()])),
            height: r.height, fits: Math.abs(r.width - c.clientWidth) < 1.5 && Math.abs(r.height - c.clientHeight) < 1.5,
            clicks: getComputedStyle(l).pointerEvents }; })(),
        body: (() => { const b = c.querySelector('.actions button, .lane-form button'); const s = b ? getComputedStyle(b) : null;
          return { root: getComputedStyle(c.querySelector('.root')).color, state: getComputedStyle(c.querySelector('.state')).color,
            button: s ? { bg: s.backgroundColor, color: s.color, border: s.borderTopColor } : null }; })(),
        cleanup: [...c.querySelectorAll('.cleanup-line, .spike-question')].map((n) => n.textContent) })),
        heads: [...document.querySelectorAll('[data-section]:not([hidden]) .section-head')].map((h) => h.textContent),
        summary: document.getElementById('summary').textContent,
        empty: (document.querySelector('.empty') || {}).textContent || null, notice: document.getElementById('notice').textContent,
        filter: document.getElementById('filter').value, url: location.href, homeDisplay: typeof window.homeDisplay,
        media: document.querySelectorAll('img, video').length,
        stillBytes: Number(document.getElementById('cards').getAttribute('data-still-bytes')) || 0,
        canvasBytes: [...document.querySelectorAll('canvas.still')].reduce((n, cv) => n + cv.width * cv.height * 4, 0) })`) : null;
      return { open: homeWindow.isOpen(), visible: homeWindow.isVisible(), focused: !!w && w.isFocused(), bounds: w ? w.getBounds() : null, dom };
    },
    // a real click on the card's button (`act` is its data-act), as a person would make it
    async click(key, act) {
      const r = await page(`(() => { const c = [...document.querySelectorAll('.card')].find((x) => x.dataset.key === ${JSON.stringify(key)});
        const b = c && c.querySelector('[data-act=' + JSON.stringify(${JSON.stringify(act)}) + ']'); if (!b) return false; b.click(); return true; })()`);
      return r === true ? { ok: true } : { ok: false, error: 'no such button' };
    },
    async type(text) {
      const r = await page(`(() => { const f = document.getElementById('filter'); f.value = ${JSON.stringify(text)};
        f.dispatchEvent(new Event('input')); return true; })()`);
      return r === true ? { ok: true } : { ok: false, error: 'Home is not open' };
    },
    async show() { showHome(); return { ok: true }; },
    // PR #265 Dexter: a real double click on a card's button: mouse input at its centre, the second press 80 ms after the first, as
    // a person's double click arrives; whatever is under the pointer then gets the second click
    async dblClick(key, act) {
      const w = homeWindow.win();
      if (!w) return { ok: false, error: 'Home is not open' };
      const at = await page(`(() => { const c = [...document.querySelectorAll('.card')].find((x) => x.dataset.key === ${JSON.stringify(key)});
        const b = c && c.querySelector('[data-act=' + JSON.stringify(${JSON.stringify(act)}) + ']'); if (!b) return null;
        b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      if (!at) return { ok: false, error: 'no such button' };
      const press = (clickCount) => {
        w.webContents.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount });
        w.webContents.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount });
      };
      press(1);
      await new Promise((r) => setTimeout(r, 80));
      press(2);
      return { ok: true, at };
    },
    // H-PR3: a value typed into a card's New lane form field, with the event a person's typing raises
    async field(key, field, value) {
      const r = await page(`(() => { const c = [...document.querySelectorAll('.card')].find((x) => x.dataset.key === ${JSON.stringify(key)});
        const f = c && c.querySelector('[data-field=' + JSON.stringify(${JSON.stringify(field)}) + ']'); if (!f) return false; f.value = ${JSON.stringify(value)};
        f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`);
      return r === true ? { ok: true } : { ok: false, error: 'no such field' };
    },
    // the page sets location (a renderer navigation, as a dropped link makes one); Miguel B1's guard must leave home.html in place
    async navigate(url) {
      const r = await page(`(() => { location.href = ${JSON.stringify(url)}; return true; })()`);
      return r === true ? { ok: true } : { ok: false, error: 'Home is not open' };
    },
    // Home's own close, as its close button makes it (H5: with no window left, Jiandu quits)
    async close() { const w = homeWindow.win(); if (!w) return { ok: false, error: 'Home is not open' }; w.close(); return { ok: true }; },
    // PR #289 Miguel G1 (D3 review): keyboard focus on a card's button (focusVisible: as Tab gives it), and the ring it shows. The
    // probe's window sits off the desktop and is never brought to the front (that would take the person's keyboard), so the page is
    // told it has focus through DevTools' focus emulation, and that is let go after.
    async focus(key, act) {
      const w = homeWindow.win();
      if (!w) return { ok: false, error: 'no such button' };
      const dbg = w.webContents.debugger;
      const mine = !dbg.isAttached();
      if (mine) dbg.attach('1.3');
      let r = null;
      try {
        await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
        r = await this.focusIn(key, act);
      } finally {
        try { await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false }); } catch { /* the page is gone */ }
        if (mine) { try { dbg.detach(); } catch { /* already detached */ } }
      }
      return r;
    },
    async focusIn(key, act) {
      const r = await page(`(() => { const c = [...document.querySelectorAll('.card')].find((x) => x.dataset.key === ${JSON.stringify(key)});
        const b = c && c.querySelector('[data-act=' + JSON.stringify(${JSON.stringify(act)}) + ']'); if (!b) return null;
        b.focus({ focusVisible: true }); const s = getComputedStyle(b);
        return { ok: true, visible: b.matches(':focus-visible'), outline: s.outlineWidth + ' ' + s.outlineStyle + ' ' + s.outlineColor }; })()`);
      return r && r.ok === true ? r : { ok: false, error: 'no such button' };
    },
    // PR #289 Miguel Y1: Home's memory, from the app metrics (KB): its renderer, and the GPU process where video decoders live
    async memory() {
      const w = homeWindow.win();
      if (!w) return { ok: false, error: 'Home is not open' };
      const pid = w.webContents.getOSProcessId();
      const all = metrics() || [];
      const kb = (m) => (m ? { pid: m.pid, workingSetKB: m.memory.workingSetSize, privateKB: m.memory.privateBytes } : null);
      return { ok: true, home: kb(all.find((m) => m.pid === pid)), gpu: kb(all.find((m) => m.type === 'GPU')) };
    },
    // #213 V1: the tab row and the Machine tab, used as a person would: `tab` clicks that tab, `toggle` clicks the pause switch; the
    // answer is what the page shows after (the switch, the count line or null when hidden, the note)
    async machine({ tab = null, toggle = false } = {}) {
      const r = await page(`(() => {
        const tab = ${JSON.stringify(typeof tab === 'string' ? tab : null)};
        if (tab) { const t = document.querySelector('#tabs [data-tab=' + JSON.stringify(tab) + ']'); if (!t) return null; t.click(); }
        const sw = document.getElementById('pause-videos');
        if (${toggle === true} && sw) sw.click();
        const line = document.getElementById('moving-count');
        const filter = document.getElementById('filter');
        return { ok: true, tab: document.body.getAttribute('data-tab'), machineShown: !document.getElementById('machine-panel').hidden,
          projectsShown: !document.getElementById('projects-panel').hidden, filterShown: getComputedStyle(filter).display !== 'none',
          switch: sw ? { checked: sw.checked, disabled: sw.disabled, label: (document.querySelector('label[for="pause-videos"]') || {}).textContent || '' } : null,
          count: line && !line.hidden ? line.textContent : null, note: (document.getElementById('machine-note') || {}).textContent || '' };
      })()`);
      return r && r.ok === true ? r : { ok: false, error: 'Home is not open' };
    },
    // 2026-12-19 D1, D2: a picture of Home's page for a live look (capture: retried while empty, checked on disk)
    async shot(file) {
      if (typeof file !== 'string' || !/\.png$/i.test(file)) return { ok: false, error: 'homeShot needs a .png file' };
      const w = homeWindow.win();
      if (!w) return { ok: false, error: 'Home is not open' };
      return { ok: true, file, bytes: await capture(w.webContents, file) };
    },
  };
}

module.exports = { capture, stripFileFor, startVaultProbe, homeProbeApi };
