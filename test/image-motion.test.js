'use strict';
/**
 * V7 (#213, Claude's call): whether a background picture MOVES is read from its content, not its name, so Home's Machine count never
 * claims a still PNG, WebP or SVG moves. true = moving, false = still, null = not known (a file that cannot be read or parsed):
 * the count line then hides and the pause still draws a still frame.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const fc = require('fast-check');
const { imageMotion, fileMotion } = require('../host/image-motion');
const { tmpDir } = require('./tmp-dir');

// --- real files, built byte by byte -----------------------------------------------------------------------------------------
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}
function png({ apng = false } = {}) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  const idat = zlib.deflateSync(Buffer.from([0, 255, 0, 0]));
  const actl = Buffer.alloc(8); actl.writeUInt32BE(2, 0);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    ...(apng ? [chunk('acTL', actl)] : []), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}
function gif(frames) {
  const head = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([1, 0, 1, 0, 0x80, 0, 0]), Buffer.from([0, 0, 0, 255, 255, 255])]);
  const frame = Buffer.from([0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00,       // graphic control: 0.1 s
    0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00]);
  return Buffer.concat([head, ...Array.from({ length: frames }, () => frame), Buffer.from([0x3b])]);
}
function riff(chunks) {
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...chunks.map(([t, d]) => {
    const len = Buffer.alloc(4); len.writeUInt32LE(d.length);
    return Buffer.concat([Buffer.from(t, 'latin1'), len, d, d.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)]);
  })]);
  const size = Buffer.alloc(4); size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), size, body]);
}
const webpStill = () => riff([['VP8L', Buffer.from([0x2f, 0, 0, 0, 0])]]);
const webpAnimated = () => riff([['VP8X', Buffer.from([0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0])], ['ANIM', Buffer.alloc(6)], ['ANMF', Buffer.alloc(16)]]);
const svgStill = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#123"/></svg>';
const svgAnimated = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="2"><animate attributeName="r" values="2;4;2" dur="2s" repeatCount="indefinite"/></circle></svg>';

test('V7: PNG: still is false, APNG (acTL before IDAT) is true', () => {
  assert.strictEqual(imageMotion('png', png()), false);
  assert.strictEqual(imageMotion('png', png({ apng: true })), true);
  assert.strictEqual(imageMotion('apng', png({ apng: true })), true);
});

test('V7: GIF: one image frame is still, two are moving', () => {
  assert.strictEqual(imageMotion('gif', gif(1)), false);
  assert.strictEqual(imageMotion('gif', gif(2)), true);
});

test('V7: WebP: a plain VP8L is still; VP8X with the animation flag and ANIM is moving', () => {
  assert.strictEqual(imageMotion('webp', webpStill()), false);
  assert.strictEqual(imageMotion('webp', webpAnimated()), true);
});

test('V7: SVG: still unless it holds SMIL animation or CSS keyframes / animation', () => {
  assert.strictEqual(imageMotion('svg', Buffer.from(svgStill)), false);
  assert.strictEqual(imageMotion('svg', Buffer.from(svgAnimated)), true);
  for (const bit of ['<animateTransform attributeName="transform"/>', '<animateMotion path="M0 0"/>', '<set attributeName="x" to="1"/>',
    '<style>@keyframes spin { to { transform: rotate(1turn) } }</style>', '<rect style="animation: spin 2s infinite"/>']) {
    assert.strictEqual(imageMotion('svg', Buffer.from(`<svg>${bit}</svg>`)), true, bit);
  }
  assert.strictEqual(imageMotion('svg', Buffer.from('<svg><settings/><text>animation</text></svg>')), false, 'a word is not an animation');
});

test('V7: JPEG never moves; a truncated or wrong file is unknown (null), never a confident still', () => {
  assert.strictEqual(imageMotion('jpg', Buffer.from([0xff, 0xd8, 0xff])), false);
  assert.strictEqual(imageMotion('gif', gif(2).subarray(0, 30)), null, 'cut inside the first frame');
  assert.strictEqual(imageMotion('png', png().subarray(0, 30)), null, 'cut before IDAT');
  assert.strictEqual(imageMotion('webp', webpAnimated().subarray(0, 14)), null);
  assert.strictEqual(imageMotion('png', Buffer.from('not a png at all')), null);
  assert.strictEqual(imageMotion('gif', null), null);
  assert.strictEqual(imageMotion('bmp', png()), null, 'an extension it does not know');
});

test('V7 PROPERTY: any prefix of a file is never MORE sure than the file, and never throws', () => {
  const files = [['png', png()], ['png', png({ apng: true })], ['gif', gif(1)], ['gif', gif(3)], ['webp', webpStill()], ['webp', webpAnimated()]];
  fc.assert(fc.property(fc.constantFrom(...files), fc.nat(), ([ext, buf], n) => {
    const cut = buf.subarray(0, n % (buf.length + 1));
    const got = imageMotion(ext, cut);
    const whole = imageMotion(ext, buf);
    assert.ok(got === null || got === whole, `${ext} cut at ${cut.length}: ${got} vs ${whole}`);
  }));
  fc.assert(fc.property(fc.constantFrom('png', 'gif', 'webp', 'svg', 'jpg'), fc.uint8Array({ maxLength: 64 }), (ext, bytes) => {
    const got = imageMotion(ext, Buffer.from(bytes));
    assert.ok(got === null || typeof got === 'boolean');
  }));
});

test('V7: fileMotion reads a file once per change (path, size and time), and a file it cannot read is unknown', () => {
  const dir = tmpDir('cc-image-motion-');
  const f = path.join(dir, 'background.gif');
  fs.writeFileSync(f, gif(2));
  let reads = 0;
  const fsImpl = { ...fs, readFileSync: (...a) => { reads += 1; return fs.readFileSync(...a); } };
  const cache = new Map();
  assert.strictEqual(fileMotion(f, { fsImpl, cache }), true);
  assert.strictEqual(fileMotion(f, { fsImpl, cache }), true);
  assert.strictEqual(reads, 1, 'the same picture is not read again');
  fs.writeFileSync(f, gif(1));
  fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  assert.strictEqual(fileMotion(f, { fsImpl, cache }), false, 'a new picture is read again');
  assert.strictEqual(fileMotion(path.join(dir, 'gone.png'), { fsImpl, cache }), null);
  const eperm = { ...fs, readFileSync: () => { throw Object.assign(new Error('busy'), { code: 'EPERM' }); } };
  fs.writeFileSync(path.join(dir, 'b.png'), png());
  assert.strictEqual(fileMotion(path.join(dir, 'b.png'), { fsImpl: eperm, cache: new Map() }), null);
  assert.strictEqual(fileMotion(null), null);
});
