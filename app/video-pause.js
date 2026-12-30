'use strict';
/**
 * "Pause video backgrounds in every window" (#213, documentation/DESIGN_ROUND_2026-12-22.md Lane 3): main's ONE state for it.
 *
 *   V1  set only from Jiandu Home's Machine tab (app/home-controller.js act 'videos-paused')
 *   V2  main tells every project window through the playback push (app/playback-bridge.js videosPaused, recheck); each video
 *       background then holds its first frame (app/bg-media-display.js playbackAction 'still')
 *   V3  held for the app's life and NEVER saved: no store goes in, so every Jiandu start plays videos
 *
 *   createVideoPause({ onChange }) -> { get(), set(on) -> { ok, changed } }
 *     set takes only a real boolean (anything else: { ok: false }); onChange(on) runs once per real change, and one that throws
 *     (a window going away) never undoes it.
 *
 * PURE: no Electron, no disk.
 */
function createVideoPause({ onChange = () => {} } = {}) {
  let paused = false;
  return {
    get: () => paused,
    set(on) {
      if (typeof on !== 'boolean') return { ok: false, changed: false };
      if (on === paused) return { ok: true, changed: false };
      paused = on;
      try { onChange(on); } catch { /* the state stands; the next recheck tells the windows */ }
      return { ok: true, changed: true };
    },
  };
}

module.exports = { createVideoPause };
