// A tiny raster surface: the same primitives render.js uses, backed by a plain
// pixel buffer instead of a canvas, plus a PNG encoder built on node:zlib.
//
// Why this exists: the shipped screenshots must be pictures of *this* game, so
// the headless screenshot tool drives render.js through this surface and gets
// exactly what a player would see, minus the browser.

import { deflateSync } from 'node:zlib';

export function parseColor(color) {
  if (color[0] === '#') {
    return [
      parseInt(color.slice(1, 3), 16),
      parseInt(color.slice(3, 5), 16),
      parseInt(color.slice(5, 7), 16),
      1,
    ];
  }
  const m = color.match(/rgba?\(([^)]+)\)/);
  if (!m) return [255, 0, 255, 1];
  const parts = m[1].split(',').map((v) => parseFloat(v));
  return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
}

function blend(dst, dstOff, r, g, b, a) {
  if (a >= 1) {
    dst[dstOff] = r;
    dst[dstOff + 1] = g;
    dst[dstOff + 2] = b;
    dst[dstOff + 3] = 255;
    return;
  }
  const da = dst[dstOff + 3] / 255;
  const outA = a + da * (1 - a);
  dst[dstOff] = Math.round((r * a + dst[dstOff] * da * (1 - a)) / outA);
  dst[dstOff + 1] = Math.round((g * a + dst[dstOff + 1] * da * (1 - a)) / outA);
  dst[dstOff + 2] = Math.round((b * a + dst[dstOff + 2] * da * (1 - a)) / outA);
  dst[dstOff + 3] = Math.round(outA * 255);
}

export function createRaster(w, h) {
  const buf = Buffer.alloc(w * h * 4, 0);
  const px = (x, y) => (y * w + x) * 4;

  const fillColumnRange = (x0, x1, y0, y1, color) => {
    const [r, g, b, a] = parseColor(color);
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
        blend(buf, px(x, y), r, g, b, a);
      }
    }
  };

  return {
    w, h, buf,

    // axis-aligned rectangle
    rect(x, y, rw, rh, color) {
      fillColumnRange(Math.round(x), Math.round(x + rw), Math.round(y), Math.round(y + rh), color);
    },

    // vertical two-stop gradient across the given box
    gradient(x, y, gw, gh, top, bottom) {
      const [r0, g0, b0, a0] = parseColor(top);
      const [r1, g1, b1] = parseColor(bottom);
      for (let yy = Math.max(0, y); yy < Math.min(h, y + gh); yy++) {
        const t = gh === 0 ? 0 : (yy - y) / gh;
        fillColumnRange(x, x + gw, yy, yy + 1, `rgba(${Math.round(r0 + (r1 - r0) * t)},${Math.round(g0 + (g1 - g0) * t)},${Math.round(b0 + (b1 - b0) * t)},${a0})`);
      }
    },

    // filled disc (supersampled edges keep it from looking like a polygon)
    circle(cx, cy, r, color) {
      if (r <= 0) return;
      const x0 = Math.floor(cx - r), x1 = Math.ceil(cx + r);
      const y0 = Math.floor(cy - r), y1 = Math.ceil(cy + r);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          // coverage of the pixel centre, 4 samples for a smoother rim
          let hit = 0;
          for (const [ox, oy] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]]) {
            const dx = x + 0.5 + ox - cx, dy = y + 0.5 + oy - cy;
            if (dx * dx + dy * dy <= r * r) hit++;
          }
          if (hit) {
            const [cr, cg, cb, ca] = parseColor(color);
            blend(buf, px(x, y), cr, cg, cb, ca * (hit / 4));
          }
        }
      }
    },

    // stroked arc, used for the swing and the day/night dial
    arc(cx, cy, r, a0, a1, width, color) {
      const inner = r - width / 2, outer = r + width / 2;
      const steps = Math.ceil((Math.abs(a1 - a0) * r) + width * 4) + 8;
      for (let i = 0; i <= steps; i++) {
        const a = a0 + ((a1 - a0) * i) / steps;
        const sx = cx + Math.cos(a) * inner, sy = cy + Math.sin(a) * inner;
        const ex = cx + Math.cos(a) * outer, ey = cy + Math.sin(a) * outer;
        const len = Math.hypot(ex - sx, ey - sy);
        const n = Math.max(1, Math.ceil(len));
        for (let k = 0; k <= n; k++) {
          const t = k / n;
          fillColumnRange(sx + (ex - sx) * t, sx + (ex - sx) * t + 1, sy + (ey - sy) * t, sy + (ey - sy) * t + 1, color);
        }
      }
    },
  };
}

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

// Encodes an RGBA pixel buffer as a non-interlaced 8-bit PNG.
export function encodePng(rgba, w, h) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // colour type: RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}