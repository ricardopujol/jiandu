'use strict';
/**
 * Does a background picture MOVE? (#213 V7, Claude's call): read from the file's CONTENT, never its name, so Jiandu Home's Machine
 * count never says a still PNG, WebP or SVG moves, and the pause draws a canvas still only over a picture that moves.
 *
 *   imageMotion(ext, bytes) -> true (moving) | false (still) | null (not known: cut short, not what its name says, an unknown kind)
 *     gif   more than one image frame
 *     png   an `acTL` chunk before the first `IDAT` (APNG)
 *     webp  a VP8X header with the animation flag, or an `ANIM` chunk
 *     svg   SMIL (<animate, <animateTransform, <animateMotion, <set) or CSS @keyframes / animation
 *     jpg   never moves
 *   fileMotion(file, { fsImpl, cache }) -> the same for a file, read once per picture (its path, size and time): a file that cannot be
 *     read is null. The renderer hides the count line on null, and the pause still holds it (the safe side).
 *
 * PURE apart from fileMotion's one read; never throws.
 */

const fs = require('fs');
const path = require('path');
const { MAX_IMAGE_BYTES } = require('./background-media');

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngMotion(b) {
  if (b.length < 8 || !b.subarray(0, 8).equals(PNG_SIG)) return null;
  let at = 8;
  while (at + 8 <= b.length) {
    const len = b.readUInt32BE(at);
    const type = b.toString('latin1', at + 4, at + 8);
    if (type === 'acTL') return true;
    if (type === 'IDAT') return false;
    at += 12 + len;
  }
  return null;
}

// Sub-blocks (a length byte, then that many bytes) up to the 0 that ends them: the offset after it, or -1 when cut short
function skipSubBlocks(b, at) {
  while (at < b.length) {
    const n = b[at];
    if (n === 0) return at + 1;
    at += 1 + n;
  }
  return -1;
}

function gifMotion(b) {
  if (b.length < 13 || !/^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return null;
  let at = 13;
  if (b[10] & 0x80) at += 3 * (2 ** ((b[10] & 0x07) + 1));
  let frames = 0;
  while (at < b.length) {
    const block = b[at];
    if (block === 0x3b) return frames >= 1 ? false : null;       // the trailer: every frame was counted
    if (block === 0x21) {
      if (at + 2 > b.length) return null;
      at = skipSubBlocks(b, at + 2);
    } else if (block === 0x2c) {
      frames += 1;
      if (frames > 1) return true;
      if (at + 10 > b.length) return null;
      const flags = b[at + 9];
      at += 10;
      if (flags & 0x80) at += 3 * (2 ** ((flags & 0x07) + 1));
      at = skipSubBlocks(b, at + 1);                              // the LZW minimum code size, then the image data
    } else {
      return null;
    }
    if (at < 0) return null;
  }
  return null;
}

function webpMotion(b) {
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return null;
  let at = 12;
  while (at + 8 <= b.length) {
    const type = b.toString('latin1', at, at + 4);
    const len = b.readUInt32LE(at + 4);
    if (type === 'ANIM' || type === 'ANMF') return true;
    if (type === 'VP8X') {
      if (at + 9 > b.length) return null;
      if (b[at + 8] & 0x02) return true;
      return false;
    }
    if (type === 'VP8 ' || type === 'VP8L') return false;           // a simple WebP: one still image
    at += 8 + len + (len % 2);
  }
  return null;
}

const SVG_MOVES = /<(?:animate|animateTransform|animateMotion|set)[\s/>]|@keyframes\b|[\s;"'{]animation(?:-name)?\s*:/i;
function svgMotion(b) {
  const text = b.toString('utf8');
  if (!/<svg[\s>]/i.test(text)) return null;
  return SVG_MOVES.test(text);
}

function imageMotion(ext, bytes) {
  if (!Buffer.isBuffer(bytes)) return null;
  try {
    switch (typeof ext === 'string' ? ext.toLowerCase() : '') {
      case 'png': case 'apng': return pngMotion(bytes);
      case 'gif': return gifMotion(bytes);
      case 'webp': return webpMotion(bytes);
      case 'svg': return svgMotion(bytes);
      case 'jpg': case 'jpeg': return false;
      default: return null;
    }
  } catch {
    return null;
  }
}

const sharedCache = new Map();      // `${file}|${size}|${mtimeMs}` -> the answer; one picture's at a time per file
function fileMotion(file, { fsImpl = fs, cache = sharedCache } = {}) {
  if (typeof file !== 'string' || !file) return null;
  try {
    const st = fsImpl.statSync(file);
    if (!st.isFile() || st.size > MAX_IMAGE_BYTES) return null;
    const key = `${file}|${st.size}|${st.mtimeMs}`;
    if (cache.has(key)) return cache.get(key);
    const answer = imageMotion(path.extname(file).slice(1), fsImpl.readFileSync(file));
    for (const k of [...cache.keys()]) if (k.startsWith(`${file}|`)) cache.delete(k);
    cache.set(key, answer);
    return answer;
  } catch {
    return null;
  }
}

module.exports = { imageMotion, fileMotion };
