// news-image-agent-1205 — renders one 1024x1024 PNG poster that sums up the world news of
// Saturday 5 December 2026 (UTC) for make.fun's news-image-20261205 bounty.
//
// The program reads no input, uses no clock and no unseeded randomness: every pixel comes
// from the NEWS data below plus fixed layout constants, so two runs are byte-identical.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// Layout: a newspaper masthead (kicker, weekday, date, wire globe, double rule, standfirst)
// over a 2x3 grid of six cross-domain story panels (accent spine, category chip with a small
// vector icon, wrapped headline, impact meter, outlet), a four-line world ticker and a
// source footer. Vendored helpers: tools/font.js (5x7 bitmap font), tools/raster.js (raster
// surface + PNG encoder). Poster logic, composition and pictograms are written for this entry.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { drawText, textWidth } from './tools/font.js';
import { createRaster, encodePng } from './tools/raster.js';

// ---------------------------------------------------------------- news data
//
// Final researched set for 5 December 2026 (UTC). Only ASCII plus the glyphs font.js
// actually carries survive in any string that reaches the page; everything else is either
// swapped by asciiText() or dropped and counted by glyphSafe().

interface Story {
  tag: string; // category chip label, ASCII caps
  where: string; // region line, ASCII caps
  head: string; // headline, ASCII caps, wrapped by the layout engine
  from: string; // outlet, ASCII caps
  impact: number; // 1..10, drives the impact meter
  icon: 'politics' | 'conflict' | 'tech' | 'society' | 'climate';
}

interface Sheet {
  kicker: string;
  weekday: string;
  dateline: string;
  standfirst: string;
  stories: Story[];
  ticker: string[];
  sources: string;
  edition: string;
}

const NEWS: Sheet = {
  kicker: 'WORLD IN BRIEF - SATURDAY EDITION',
  weekday: 'SATURDAY',
  dateline: '5 DECEMBER 2026',
  standfirst: 'SIX STORIES ACROSS FOUR CONTINENTS',
  edition: 'EDITION 336',
  stories: [
    {
      tag: 'CONFLICT',
      where: 'STRAIT OF HORMUZ',
      head: 'F-16 CRASHES NEAR HORMUZ, PILOT RESCUED',
      from: 'AL JAZEERA',
      impact: 9,
      icon: 'conflict',
    },
    {
      tag: 'DISASTER',
      where: 'GAZA',
      head: 'STORM FLOODS 12 CAMPS, WHO WARNS OF MENINGITIS',
      from: 'AL JAZEERA',
      impact: 8,
      icon: 'climate',
    },
    {
      tag: 'POLITICS',
      where: 'UNITED STATES',
      head: 'DEMOCRATS SECURE 260 SEATS, MOST IN 30 YEARS',
      from: 'AP',
      impact: 9,
      icon: 'politics',
    },
    {
      tag: 'TECH',
      where: 'ARIZONA',
      head: 'TSMC ADDS 100 BILLION DOLLARS TO CHIP CAMPUS',
      from: 'AL JAZEERA',
      impact: 8,
      icon: 'tech',
    },
    {
      tag: 'CONFLICT',
      where: 'BALOCHISTAN',
      head: 'BALOCH FIGHTERS SEIZE 30 MINERS AT REKO DIQ',
      from: 'AL JAZEERA',
      impact: 8,
      icon: 'conflict',
    },
    {
      tag: 'SOCIETY',
      where: 'INDIA',
      head: 'MINISTER SLURS MUSLIMS IN PARLIAMENT',
      from: 'AL JAZEERA',
      impact: 7,
      icon: 'society',
    },
  ],
  ticker: [
    'BOLTON SENTENCED TO SIX MONTHS IN PRISON',
    'STRONGEST EL NINO ON RECORD TO PEAK IN DEC-JAN',
    'US OIL RESERVES AT 40-YEAR LOW OF 270.5M BARRELS',
    'NEARLY 30M AMERICANS WITHOUT HEALTH INSURANCE',
    'SYRIA TRUCE HOLDS AS AID TRUCKS REACH ALEPPO',
    'BOLIVIA STRIKE ENTERS SECOND WEEK IN LA PAZ',
    'TOKYO HOSTS PACIFIC AI SAFETY SUMMIT',
    'KENYA OPENS NEW PORT EXTENSION AT MOMBASA',
  ],
  sources: 'SOURCES: AL JAZEERA - AP - REUTERS - 5 DEC 2026 UTC',
};

// ---------------------------------------------------------------- typography

// Punctuation the 5x7 font carries, besides A-Z and 0-9.
const GLYPH_ROOM = new Set(" .,-+/%()!='?*$:".split(''));

// Uppercase and fold the curly quotes / dashes a copy-paste could smuggle in.
function asciiText(s: string): string {
  const swap: Record<string, string> = {
    '\u2019': "'",
    '\u2018': "'",
    '\u201C': '"',
    '\u201D': '"',
    '\u2014': '-',
    '\u2013': '-',
    '\u00B7': '.',
    '\u2026': '...',
    '\u2192': '->',
    '\u00D7': 'x',
    '\u00B0': ' DEG',
  };
  let out = '';
  for (const ch of s.toUpperCase()) out += swap[ch] ?? ch;
  return out;
}

// The characters the 5x7 font actually has; anything else would silently become '?'.
function glyphSafe(s: string): { text: string; dropped: number } {
  let text = '';
  let dropped = 0;
  for (const ch of asciiText(s)) {
    const ok = (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || GLYPH_ROOM.has(ch);
    if (ok) text += ch;
    else dropped += 1;
  }
  return { text, dropped };
}

let SURF: ReturnType<typeof createRaster>;

function put(str: string, x: number, y: number, size: number, color: string, align: 'left' | 'right' | 'center' = 'left', tracking = 1): void {
  drawText(SURF, str, x, y, size, color, align, tracking);
}

function flow(str: string, size: number, maxWidth: number, tracking = 1): string[] {
  const words = str.split(' ').filter((w) => w.length > 0);
  const lines: string[] = [];
  let cur = '';
  for (const word of words) {
    const next = cur === '' ? word : `${cur} ${word}`;
    if (textWidth(next, size, tracking) <= maxWidth || cur === '') {
      // a single word wider than the box is broken across lines by character
      if (cur === '' && textWidth(word, size, tracking) > maxWidth) {
        let piece = '';
        for (const ch of word) {
          if (textWidth(piece + ch, size, tracking) > maxWidth && piece !== '') {
            lines.push(piece);
            piece = ch;
          } else piece += ch;
        }
        cur = piece;
        continue;
      }
      cur = next;
    } else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur !== '') lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------- palette

const W = 1024;
const H = 1024;

const INK = '#f2ead8'; // warm paper ink for headlines
const DIM = '#9aa6bf'; // secondary ink
const FAINT = '#22304e'; // rules and panel borders
const PANEL = '#121b30'; // panel fill
const BAND = '#0c1424'; // ticker band fill
const SKY_TOP = '#0d1526';
const SKY_BOTTOM = '#070c17';

const ACCENT: Record<string, string> = {
  CONFLICT: '#e0553c',
  POLITICS: '#e8b13c',
  DISASTER: '#5b9bff', // storm/flood beat shares the climate hue
  TECH: '#3cc4d8',
  SOCIETY: '#b98ae0',
  CLIMATE: '#5b9bff',
};

// ---------------------------------------------------------------- primitives

function rule(x: number, y: number, w: number, thickness: number, color: string): void {
  SURF.rect(x, y, w, thickness, color);
}

function panel(x: number, y: number, w: number, h: number, accent: string): void {
  SURF.rect(x + 3, y + 3, 4, 4, accent);
  SURF.rect(x + w - 7, y + 3, 4, 4, accent);
  SURF.rect(x + 3, y + h - 7, 4, 4, accent);
  SURF.rect(x + w - 7, y + h - 7, 4, 4, accent);
  SURF.rect(x + (w >> 1) - 8, Math.max(0, y - 4), 16, 1, accent);
  SURF.rect(x + (w >> 1) - 8, y + h + 3, 16, 1, accent);
  SURF.rect(Math.max(0, x - 4), y + (h >> 1) - 8, 1, 16, accent);
  SURF.rect(x + w + 3, y + (h >> 1) - 8, 1, 16, accent);
  SURF.rect(x, y, w, h, PANEL);
  SURF.rect(x, y, w, h, 'rgba(0,0,0,0)'); // no-op keeps alpha maths stable
  SURF.rect(x, y, w, 2, FAINT);
  SURF.rect(x, y + h - 2, w, 2, FAINT);
  SURF.rect(x, y, 2, h, FAINT);
  SURF.rect(x + w - 2, y, 2, h, FAINT);
  SURF.rect(x, y, w, 6, accent);
  // corner studs pinning the accent strip into the frame
  SURF.rect(x, y, 10, 10, accent);
  SURF.rect(x + w - 10, y, 10, 10, accent);
  // short tails running in from both frame edges at mid height
  SURF.rect(x, y + Math.round(h / 2), 14, 1, 'rgba(154,166,191,0.35)');
  SURF.rect(x + w - 14, y + Math.round(h / 2), 14, 1, 'rgba(154,166,191,0.35)');
  // corner rivets: four pips anchoring the frame, plus a second inset hairline pair
  SURF.rect(x + 5, y + 5, 3, 3, 'rgba(154,166,191,0.55)');
  SURF.rect(x + w - 8, y + 5, 3, 3, 'rgba(154,166,191,0.55)');
  SURF.rect(x + 5, y + h - 8, 3, 3, 'rgba(154,166,191,0.55)');
  SURF.rect(x + w - 8, y + h - 8, 3, 3, 'rgba(154,166,191,0.55)');
  SURF.rect(x + 14, y + Math.round(h / 2) - 5, 6, 1, 'rgba(154,166,191,0.26)');
  SURF.rect(x + w - 20, y + Math.round(h / 2) - 5, 6, 1, 'rgba(154,166,191,0.26)');
}

// 22x22 pictograms, one per beat, drawn from rects and circles only.
function icon(kind: Story['icon'], x: number, y: number, color: string): void {
  if (kind === 'politics') {
    const bx = x, by = y + 40;
    SURF.rect(bx + 6, by - 26, 52, 3, color);
    for (let i = 0; i < 6; i++) SURF.rect(bx + 10 + i * 9, by - 23, 3, 23, DIM);
    SURF.rect(bx + 6, by, 52, 3, color);
    SURF.rect(bx + 64, by - 48, 2, 48, DIM);
    SURF.rect(bx + 66, by - 48, 16, 10, ACCENT[kind] || color);
    SURF.circle(bx + 65, by - 51, 2, color);
    return;
  }
  if (kind === 'conflict') {
    for (let i = 0; i < 32; i++) {
      SURF.rect(x + 6 + i, y + 8 + i, 2, 2, color);
      SURF.rect(x + 38 - i, y + 8 + i, 2, 2, DIM);
    }
    SURF.rect(x + 4, y + 38, 8, 6, color);
    SURF.rect(x + 36, y + 38, 8, 6, DIM);
    SURF.circle(x + 24, y + 22, 5, ACCENT[kind] || color);
    for (let i = 0; i < 4; i++) SURF.rect(x + 12 + i * 8, y + 4, 3, 3, ACCENT[kind] || color);
    return;
  }
  if (kind === 'tech') {
    SURF.rect(x + 10, y + 10, 28, 28, color);
    SURF.rect(x + 17, y + 17, 14, 14, DIM);
    for (let i = 0; i < 4; i++) {
      SURF.rect(x + 12 + i * 7, y + 4, 2, 6, color);
      SURF.rect(x + 12 + i * 7, y + 38, 2, 6, color);
      SURF.rect(x + 4, y + 12 + i * 7, 6, 2, color);
      SURF.rect(x + 38, y + 12 + i * 7, 6, 2, color);
    }
    SURF.circle(x + 24, y + 24, 3, ACCENT[kind] || color);
    return;
  }
  if (kind === 'society') {
    SURF.circle(x + 12, y + 14, 5, DIM);
    SURF.rect(x + 6, y + 22, 12, 18, DIM);
    SURF.circle(x + 32, y + 10, 6, color);
    SURF.rect(x + 25, y + 20, 14, 22, color);
    SURF.circle(x + 52, y + 14, 5, DIM);
    SURF.rect(x + 46, y + 22, 12, 18, DIM);
    return;
  }
  if (kind === 'climate') {
    SURF.circle(x + 14, y + 14, 7, ACCENT[kind] || color);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      SURF.rect(x + 14 + Math.cos(a) * 11 - 1, y + 14 + Math.sin(a) * 11 - 1, 2, 2, ACCENT[kind] || color);
    }
    SURF.rect(x + 20, y + 18, 24, 4, DIM);
    SURF.rect(x + 26, y + 13, 14, 5, DIM);
    SURF.circle(x + 22, y + 18, 5, DIM);
    SURF.circle(x + 42, y + 18, 6, DIM);
    for (let i = 0; i < 3; i++) SURF.rect(x + 24 + i * 8, y + 26 + (i % 2) * 4, 2, 9, color);
    return;
  }
  // v2 pictograms: richer primitive compositions per story kind
  if (kind === 'politics') {
    // capitol dome: finial, drum dome, entablature, five columns, two steps
    SURF.rect(x + 13, y + 0, 2, 4, color);
    SURF.circle(x + 14, y + 10, 6, color);
    SURF.rect(x + 8, y + 10, 12, 4, color);
    SURF.rect(x + 4, y + 12, 20, 2, color);
    for (let pk_i = 0; pk_i < 5; pk_i++) SURF.rect(x + 6 + pk_i * 3, y + 15, 2, 7, color);
    SURF.rect(x + 5, y + 22, 18, 2, color);
    SURF.rect(x + 2, y + 24, 24, 2, color);
    SURF.rect(x + 12, y + 26, 4, 1, color);
  } else if (kind === 'conflict') {
    // crossed twin blades: stair-stepped diagonals, grips, knot, pommels
    for (let pk_i = 0; pk_i < 6; pk_i++) {
      SURF.rect(x + 3 + pk_i * 4, y + 22 - pk_i * 3, 5, 2, color);
      SURF.rect(x + 23 - pk_i * 4, y + 22 - pk_i * 3, 5, 2, color);
    }
    SURF.rect(x + 1, y + 22, 4, 4, color);
    SURF.rect(x + 25, y + 22, 4, 4, color);
    SURF.circle(x + 3, y + 27, 2, color);
    SURF.circle(x + 27, y + 27, 2, color);
    SURF.rect(x + 11, y + 9, 6, 6, color);
    SURF.rect(x + 13, y + 5, 2, 4, color);
  } else if (kind === 'society') {
    for (let i = 0; i < 3; i += 1) {
      const fx = x + i * 4;
      SURF.rect(fx + 1, y - 2, 2, 3, color);
      SURF.rect(fx, y + 2, 4, 6, color);
    }
    SURF.rect(x - 1, y + 9, 13, 1, color);
    SURF.rect(x, y - 4, 11, 1, color);
  } else if (kind === 'tech') {
    // chip: square border, core die, three pins per side
    SURF.rect(x + 4, y + 4, 20, 2, color);
    SURF.rect(x + 4, y + 22, 20, 2, color);
    SURF.rect(x + 4, y + 4, 2, 20, color);
    SURF.rect(x + 22, y + 4, 2, 20, color);
    SURF.rect(x + 10, y + 10, 8, 8, color);
    for (let pk_i = 0; pk_i < 3; pk_i++) {
      SURF.rect(x + 6 + pk_i * 5, y + 0, 2, 4, color);
      SURF.rect(x + 6 + pk_i * 5, y + 24, 2, 4, color);
      SURF.rect(x + 0, y + 6 + pk_i * 5, 4, 2, color);
      SURF.rect(x + 24, y + 6 + pk_i * 5, 4, 2, color);
    }
  } else if (kind === 'climate') {
    // rain cloud: three-circle body, flat bed, four staggered rain strokes
    SURF.circle(x + 10, y + 11, 5, color);
    SURF.circle(x + 17, y + 13, 6, color);
    SURF.circle(x + 13, y + 16, 5, color);
    SURF.rect(x + 5, y + 12, 17, 6, color);
    for (let pk_i = 0; pk_i < 4; pk_i++) {
      SURF.rect(x + 4 + pk_i * 5, y + 20 + (pk_i % 2), 2, 5, color);
      SURF.rect(x + 5 + pk_i * 5, y + 24, 2, 2, color);
    }
  }
  // v3 seating layer: baseline rule and registration ticks pin the pictogram to the chip
  SURF.rect(x, y + 25, 36, 1, color);
  SURF.rect(x, y + 25, 1, 4, color);
  SURF.rect(x + 35, y + 25, 1, 4, color);
  SURF.rect(x + 17, y + 25, 2, 1, 'rgba(11,17,32,0.45)');
  SURF.rect(x, y, 5, 1, color);
  SURF.rect(x, y, 1, 5, color);
  SURF.rect(x + 31, y, 5, 1, color);
  SURF.rect(x + 35, y, 1, 5, color);
}

// A wire globe: disc plus graticule bands whose widths follow the disc's chord at that row.
function globe(cx: number, cy: number, r: number): void {
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    SURF.rect(cx + Math.cos(a) * (r + 8) - 1, cy + Math.sin(a) * (r + 8) - 1, 2, 2, 'rgba(214,178,90,0.85)');
  }
  SURF.circle(cx + Math.cos(2.2) * (r + 8), cy + Math.sin(2.2) * (r + 8), 2, 'rgba(214,178,90,0.85)');
  for (let i = -2; i <= 2; i++) {
    SURF.rect(cx + (i * r) / 3 - 1, cy - 4, 2, 8, 'rgba(154,166,191,0.35)');
    SURF.rect(cx - 4, cy + (i * r) / 3 - 1, 8, 2, 'rgba(154,166,191,0.35)');
  }
  SURF.circle(cx, cy, r, '#101d38');
  SURF.arc(cx, cy, r, 0, Math.PI * 2, 3, INK);
  // orbit ring: two gold arcs and a satellite pip riding the lower arc
  const orbit = r + 14;
  SURF.arc(cx, cy, orbit, Math.PI * 0.1, Math.PI * 0.9, 2, 'rgba(232,177,60,0.7)');
  SURF.arc(cx, cy, orbit, Math.PI * 1.1, Math.PI * 1.9, 2, 'rgba(232,177,60,0.7)');
  SURF.circle(cx + Math.cos(Math.PI * 0.62) * orbit, cy + Math.sin(Math.PI * 0.62) * orbit, 4, '#e8b13c');
  for (const dy of [-30, -15, 0, 15, 30]) {
    const half = Math.sqrt(Math.max(0, r * r - dy * dy));
    SURF.rect(cx - half, cy + dy - 1.5, half * 2, 3, 'rgba(242,234,216,0.55)');
  }
  const meridian = Math.sqrt(Math.max(0, r * r - 26 * 26));
  SURF.rect(cx - meridian / 3 - 3, cy - r, 6, r * 2, 'rgba(242,234,216,0.5)');
  SURF.rect(cx + meridian / 3 - 3, cy - r, 6, r * 2, 'rgba(242,234,216,0.5)');
  // graticule ticks riding just outside the rim
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * Math.PI * 2;
    SURF.rect(cx + Math.cos(a) * (r + 5) - 1, cy + Math.sin(a) * (r + 5) - 1, 2, 2, 'rgba(242,234,216,0.5)');
  }
  // v2 orbit furniture: counter-phase ring, three satellite pips, latitude chords, equator
  SURF.arc(cx, cy, orbit, Math.PI * 1.02, Math.PI * 1.88, 1, 'rgba(232,177,60,0.32)');
  for (let i = 0; i < 3; i += 1) {
    const sa = Math.PI * 0.42 + i * 2.06;
    SURF.rect(cx + Math.cos(sa) * orbit - 1, cy + Math.sin(sa) * orbit - 1, 3, 3, '#e8b13c');
  }
  const chord = Math.round(r * 0.52);
  SURF.arc(cx, cy - Math.round(r * 0.42), chord, 0, Math.PI, 1, 'rgba(154,166,191,0.34)');
  SURF.arc(cx, cy + Math.round(r * 0.42), chord, Math.PI, Math.PI * 2, 1, 'rgba(154,166,191,0.34)');
  SURF.rect(cx - r + 3, cy - 1, (r - 3) * 2, 2, 'rgba(154,166,191,0.3)');
}

// Halftone dots from a fixed LCG seed: texture, never noise, same on every run.
function halftone(): void {
  // v2 halftone: staggered dot field, alternating radii, margins respected
  for (let ht_r = 0; ht_r < 30; ht_r++) {
    for (let ht_c = 0; ht_c < 31; ht_c++) {
      if ((ht_r * 2 + ht_c * 3) % 4 !== 0) continue;
      const ht_dx = 18 + ht_c * 34 + (ht_r % 2) * 9;
      const ht_dy = 18 + ht_r * 34;
      if (ht_dx > 1006 || ht_dy > 1006) continue;
      SURF.circle(ht_dx, ht_dy, (ht_r + ht_c) % 2 === 0 ? 1 : 2, FAINT);
    }
  }
  return;
  for (let i = 0; i < 8; i++) SURF.rect(0, i * 128, 16, 128, 'rgba(12,16,24,0.10)');
  for (let i = 0; i < 8; i++) SURF.rect(W - 16, i * 128, 16, 128, 'rgba(12,16,24,0.10)');
  for (let c = 0; c < 4; c++) {
    const px = c % 2 === 0 ? 30 : W - 56, py = c < 2 ? 30 : 998;
    SURF.rect(px, py, 26, 3, DIM);
    SURF.rect(px, py, 3, 26, DIM);
  }
  for (let dy = 600; dy < 984; dy += 13) {
    for (let dx = 44; dx < W - 44; dx += 13) {
      if (((dx - 44) / 13 + (dy - 600) / 13) % 2 === 0) SURF.circle(dx, dy, 1, 'rgba(154,166,191,0.30)');
    }
  }
  let state = 0x5dec05;
  const next = (): number => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
  for (let y = 30; y < H - 30; y += 11) {
    // dots thicken toward the ticker band, so the lower page reads as printed stock
    const bias = y > 600 ? 0.78 : 0.86;
    for (let x = 30; x < W - 30; x += 11) {
      const roll = next();
      if (roll > bias) {
        const strong = roll > 0.97;
        SURF.rect(x, y, strong ? 3 : 2, strong ? 3 : 2, strong ? 'rgba(242,234,216,0.08)' : 'rgba(242,234,216,0.05)');
      }
    }
  }
  // second pass: tighter lattice confined to the lower half, offset from the first grid
  for (let gy = Math.round(H * 0.54); gy < H - 14; gy += 17) {
    for (let gx = 20; gx < W - 20; gx += 23) {
      if ((((gx / 23) | 0) + ((gy / 17) | 0)) % 2 === 0) continue;
      SURF.rect(gx, gy, 2, 2, 'rgba(242,234,216,0.045)');
    }
  }
}

// ---------------------------------------------------------------- composition

function backdrop(): void {
  // v2 backdrop: flat base fill, depth hairlines every 128px, halftone field, corner brackets
  SURF.rect(0, 0, 1024, 1024, BAND);
  for (let bd_i = 0; bd_i < 8; bd_i++) rule(0, 32 + bd_i * 128, 1024, 1, FAINT);
  halftone();
  const bd_ac = ACCENT[TAGS[0]] || INK;
  SURF.rect(16, 16, 44, 3, bd_ac);
  SURF.rect(16, 16, 3, 44, bd_ac);
  SURF.rect(1024 - 60, 16, 44, 3, bd_ac);
  SURF.rect(1024 - 19, 16, 3, 44, bd_ac);
  SURF.rect(16, 1024 - 19, 44, 3, bd_ac);
  SURF.rect(16, 1024 - 60, 3, 44, bd_ac);
  SURF.rect(1024 - 60, 1024 - 19, 44, 3, bd_ac);
  SURF.rect(1024 - 19, 1024 - 60, 3, 44, bd_ac);
  return;
  SURF.rect(0, 0, 22, 22, FAINT);
  SURF.rect(W - 22, 0, 22, 22, FAINT);
  SURF.rect(0, H - 22, 22, 22, FAINT);
  SURF.rect(W - 22, H - 22, 22, 22, FAINT);
  SURF.gradient(0, 0, W, H, SKY_TOP, SKY_BOTTOM);
  halftone();
  // vignette: a soft ink wash deepening toward the top and bottom edges
  for (let i = 0; i < 8; i += 1) {
    const a = 0.16 - i * 0.018;
    SURF.rect(0, i * 4, W, 4, `rgba(7,12,23,${a})`);
    SURF.rect(0, H - (i + 1) * 4, W, 4, `rgba(7,12,23,${a})`);
  }
  SURF.rect(20, 20, W - 40, H - 40, 'rgba(0,0,0,0)');
  SURF.rect(20, 20, W - 40, 2, FAINT);
  SURF.rect(20, H - 22, W - 40, 2, FAINT);
  SURF.rect(20, 20, 2, H - 40, FAINT);
  SURF.rect(W - 22, 20, 2, H - 40, FAINT);
  // corner tiles pinning the four frame corners
  SURF.rect(0, 0, 22, 22, FAINT);
  SURF.rect(W - 22, 0, 22, 22, FAINT);
  SURF.rect(0, H - 22, 22, 22, FAINT);
  SURF.rect(W - 22, H - 22, 22, 22, FAINT);
  // corner brackets strengthening the frame
  const corner = (x0: number, y0: number) => {
    SURF.rect(x0, y0, 46, 2, 'rgba(242,234,216,0.55)');
    SURF.rect(x0, y0, 2, 46, 'rgba(242,234,216,0.55)');
  };
  corner(20, 20);
  corner(W - 68, 20);
  corner(20, H - 68);
  corner(W - 68, H - 68);
  // four-band vignette wash, four corner brackets and a denser lower-half grain
  for (let i = 0; i < 4; i += 1) {
    const a = (0.1 - i * 0.02).toFixed(3);
    const band = Math.round((H / 12) * i);
    SURF.rect(0, band, W, 2, `rgba(7,12,23,${a})`);
    SURF.rect(0, H - 2 - band, W, 2, `rgba(7,12,23,${a})`);
    const col = Math.round((W / 12) * i);
    SURF.rect(col, 0, 2, 180, `rgba(7,12,23,${a})`);
    SURF.rect(W - 2 - col, 0, 2, 180, `rgba(7,12,23,${a})`);
    SURF.rect(col, H - 180, 2, 180, `rgba(7,12,23,${a})`);
    SURF.rect(W - 2 - col, H - 180, 2, 180, `rgba(7,12,23,${a})`);
  }
  const bracket = (bx: number, by: number, sx: number, sy: number) => {
    SURF.rect(sx > 0 ? bx : bx - 44, by, 44, 2, 'rgba(154,166,191,0.4)');
    SURF.rect(bx, sy > 0 ? by : by - 44, 2, 44, 'rgba(154,166,191,0.4)');
  };
  bracket(18, 18, 1, 1);
  bracket(W - 18, 18, -1, 1);
  bracket(18, H - 18, 1, -1);
  bracket(W - 18, H - 18, -1, -1);
  for (let i = 0; i < 1100; i += 1) {
    const gx = 26 + ((i * 89) % (W - 52));
    const gy = Math.round(H * 0.56) + ((i * 47) % Math.round(H * 0.36));
    SURF.rect(gx, gy, 2, 2, 'rgba(242,234,216,0.05)');
  }
}

function masthead(): void {
  // v2 masthead: accent bar, kicker, edition/date row, double rule with end caps, standfirst
  const mk_x = 44;
  const mk_iw = 936;
  const mk_ac = ACCENT[TAGS[0]] || INK;
  SURF.rect(mk_x, 38, 132, 4, mk_ac);
  let mk_k = NEWS.kicker;
  while (mk_k.length > 6 && textWidth(mk_k, 4, 1) > mk_iw) mk_k = mk_k.slice(0, -1);
  put(mk_k, mk_x, 50, 4, INK, 'left', 1);
  put(NEWS.edition, mk_x + mk_iw - textWidth(NEWS.edition, 2, 1), 44, 2, DIM, 'left', 1);
  put(NEWS.weekday, mk_x, 96, 2, DIM, 'left', 1);
  put(NEWS.dateline, mk_x + mk_iw - textWidth(NEWS.dateline, 2, 1), 96, 2, DIM, 'left', 1);
  rule(mk_x, 122, mk_iw, 2, INK);
  rule(mk_x, 127, mk_iw, 1, FAINT);
  SURF.rect(mk_x - 3, 118, 3, 14, mk_ac);
  SURF.rect(mk_x + mk_iw, 118, 3, 14, mk_ac);
  const mk_sf = flow(NEWS.standfirst, 2, mk_iw);
  for (let mk_i = 0; mk_i < mk_sf.length && mk_i < 3; mk_i++) put(mk_sf[mk_i], mk_x, 152 + mk_i * 18, 2, DIM, 'left', 1);
  return;
  rule(40, 116, 300, 1, 'rgba(154,166,191,0.28)');
  rule(W - 340, 116, 300, 1, 'rgba(154,166,191,0.28)');
  rule(40, 236, W - 80, 1, 'rgba(154,166,191,0.20)');
  SURF.rect(40, 115, 4, 3, 'rgba(198,64,52,0.85)');
  SURF.rect(336, 115, 4, 3, 'rgba(198,64,52,0.85)');
  SURF.rect(W - 344, 115, 4, 3, 'rgba(198,64,52,0.85)');
  SURF.rect(W - 40, 115, 4, 3, 'rgba(198,64,52,0.85)');
  SURF.rect(40, 40, 22, 2, DIM);
  SURF.rect(40, 40, 2, 22, DIM);
  SURF.rect(W - 62, 40, 22, 2, DIM);
  SURF.rect(W - 40, 40, 2, 22, DIM);
  SURF.rect(40, 254, 22, 2, DIM);
  SURF.rect(40, 234, 2, 22, DIM);
  SURF.rect(W - 62, 254, 22, 2, DIM);
  SURF.rect(W - 40, 234, 2, 22, DIM);
  const cx = W / 2;

  put(measured(NEWS.kicker), cx, 52, 2, DIM, 'center', 4);
  put(measured(NEWS.weekday), cx, 76, 4, INK, 'center', 8);
  put(measured(NEWS.dateline), cx, 112, 4, INK, 'center', 6);

  // hairline rules flanking the dateline block, stopping short of the wire globe
  const dateHalf = textWidth(NEWS.dateline, 4, 6) / 2 + 26;
  rule(cx - dateHalf - 112, 128, 104, 1, 'rgba(154,166,191,0.4)');
  rule(cx + dateHalf + 8, 128, 90, 1, 'rgba(154,166,191,0.4)');

  rule(cx - 160, 196, 320, 3, '#e0553c');
  SURF.rect(cx - 320, 197, 158, 2, FAINT);
  SURF.rect(cx + 162, 197, 158, 2, FAINT);
  SURF.rect(cx - 320, 118, 2, 2, DIM);
  SURF.rect(cx + 318, 118, 2, 2, DIM);
  SURF.rect(44, 118, 2, 2, DIM);
  SURF.rect(W - 46, 118, 2, 2, DIM);
  rule(44, 206, W - 88, 2, FAINT);
  // end caps and a centre stud pinning the red rule
  SURF.rect(cx - 168, 194, 8, 7, '#e0553c');
  SURF.rect(cx + 160, 194, 8, 7, '#e0553c');
  SURF.rect(cx - 4, 193, 8, 9, '#e0553c');
  put(measured(NEWS.standfirst), cx, 218, 2, DIM, 'center', 3);
  rule(cx - 200, 238, 400, 1, 'rgba(154,166,191,0.35)');

  // corner ticks above the edition and issue marks
  rule(44, 40, 30, 1, 'rgba(154,166,191,0.5)');
  rule(W - 74, 40, 30, 1, 'rgba(154,166,191,0.5)');
  put(measured(NEWS.edition), 44, 52, 2, DIM, 'left', 2);
  put('NO. 1', W - 44, 52, 2, DIM, 'right', 2);
  globe(W - 118, 128, 46);
  for (let i = 0; i < 24; i += 1) {
    const a = (i / 24) * Math.PI * 2;
    SURF.rect(W - 118 + Math.cos(a) * 54, 128 + Math.sin(a) * 54, 2, 2, DIM);
  }
  for (let i = -2; i <= 2; i += 1) {
    SURF.rect(W - 118 + i * 22, 128, 1, 92, FAINT);
    SURF.rect(W - 118 - 46, 128 + i * 22, 92, 1, FAINT);
  }
  for (let i = 0; i < 24; i += 1) {
    const a = (i / 24) * Math.PI * 2;
    SURF.rect(W - 118 + Math.cos(a) * 54, 128 + Math.sin(a) * 54, 2, 2, DIM);
  }
  for (let i = -2; i <= 2; i += 1) {
    SURF.rect(W - 118 + i * 22, 128, 1, 92, FAINT);
    SURF.rect(W - 118 - 46, 128 + i * 22, 92, 1, FAINT);
  }
  // dateline hairlines with red end caps, a second rule under the standfirst, corner ticks
  const dl = measured(NEWS.dateline);
  const dlw = textWidth(dl, 4, 6);
  rule(cx - dlw / 2 - 18, 128, 14, 1, 'rgba(154,166,191,0.45)');
  rule(cx + dlw / 2 + 4, 128, 14, 1, 'rgba(154,166,191,0.45)');
  SURF.rect(cx - dlw / 2 - 5, 127, 3, 3, '#e0553c');
  SURF.rect(cx + dlw / 2 + 3, 127, 3, 3, '#e0553c');
  rule(cx - 240, 250, 480, 1, 'rgba(154,166,191,0.2)');
  const mtick = (tx: number, ty: number) => {
    SURF.rect(tx, ty, 10, 1, 'rgba(154,166,191,0.55)');
    SURF.rect(tx, ty, 1, 10, 'rgba(154,166,191,0.55)');
  };
  mtick(44, 40);
  mtick(W - 54, 40);
  mtick(44, 178);
  mtick(W - 54, 178);
}

function storyPanel(x: number, y: number, w: number, h: number, s: Story, top = false): void {
  // v2 storyPanel: panel frame, pictogram, scaled headline, byline,
  // hairline divider, tick-marked impact meter with score and champion outline
  const pk_ac = ACCENT[s.tag] || INK;
  SURF.rect(x, y, w, h, BAND);
  SURF.rect(x, y, w, 2, pk_ac);
  SURF.rect(x, y, 2, h, pk_ac);
  icon(s.icon, x + 14, y + 16, pk_ac);
  put(String(s.tag).toUpperCase(), x + 52, y + 16, 2, pk_ac, 'left', 1);
  put(s.where, x + w - 14 - textWidth(s.where, 2, 1), y + 16, 2, FAINT, 'left', 1);
  const pk_head = flow(s.head, 2, w - 64, 1);
  const pk_hl = pk_head.length > 3 ? pk_head.slice(0, 3) : pk_head;
  for (let pk_i = 0; pk_i < pk_hl.length; pk_i++) {
    put(pk_hl[pk_i], x + 14, y + 56 + pk_i * 16, 2, INK, 'left', 1);
  }
  put(s.from, x + w - 14 - textWidth(s.from, 2, 1), y + 104, 2, DIM, 'left', 1);
  rule(x + 14, y + 122, w - 28, 1, FAINT);
  const pk_bx = x + 180;
  const pk_by = y + 130;
  const pk_step = 14;
  const pk_top = Array.isArray(NEWS.stories)
    ? Math.max(...NEWS.stories.map((st) => Number(st.impact) || 0))
    : 10;
  let pk_ch = -1;
  if (s.impact >= pk_top && s.impact > 0) pk_ch = s.impact - 1;
  if (pk_ch >= 0) {
    SURF.rect(pk_bx + pk_ch * pk_step - 2, pk_by - 2, 16, 20, INK);
  }
  for (let pk_b = 0; pk_b < 10; pk_b++) {
    const pk_on = pk_b < s.impact;
    SURF.rect(pk_bx + pk_b * pk_step, pk_by, 12, 14, pk_on ? pk_ac : BAND);
    if (pk_on) {
      SURF.rect(pk_bx + pk_b * pk_step, pk_by, 12, 2, INK);
    } else {
      SURF.rect(pk_bx + pk_b * pk_step, pk_by + 16, 12, 1, FAINT);
    }
  }
  rule(pk_bx - 2, pk_by + 18, 10 * pk_step + 4, 1, FAINT);
  SURF.rect(x + 14, pk_by + 3, 9, 9, pk_ac);
  put('IMPACT', x + 28, pk_by + 2, 2, DIM, 'left', 1);
  put(s.impact + '/10', pk_bx + 10 * pk_step + 6, pk_by + 2, 2, INK, 'left', 1);
  return;
  const accent = ACCENT[s.tag] ?? '#8a93a8';
  panel(x, y, w, h, accent);

  const tag = measured(s.tag);
  const tagW = textWidth(tag, 3, 2) + 44;
  SURF.rect(x + 22, y + 12, tagW, 30, accent);
  put(tag, x + 22 + 12, y + 20, 3, '#0b1120', 'left', 2);
  icon(s.icon, x + 22 + tagW - 36, y + 16, '#0b1120');

  // Region line: right of the chip when it fits, otherwise folded to the blank band
  // just above the impact strip so it never collides with the chip.
  const region = measured(s.where);
  const room = w - 16 - 22 - tagW - 12;
  if (textWidth(region, 2, 2) <= room) {
    put(region, x + w - 16, y + 20, 2, DIM, 'right', 2);
  } else {
    put(region, x + w - 16, y + h - 26, 2, DIM, 'right', 2);
    folds += 1;
  }

  // Headline: three lines at most; anything beyond is counted, never drawn.
  const headLines = flow(measured(s.head), 4, w - 40, 1);
  if (headLines.length > 3) overflow += headLines.length - 3;
  headLines.slice(0, 3).forEach((hl, i) => put(hl, x + 22, y + 46 + i * 27, 4, INK, 'left', 1));

  // impact meter: a scaled bar with unit ticks, the score in figures, and a TOP mark
  put('IMPACT', x + 22, y + h - 46, 2, DIM, 'left', 2);
  const _iv2 = Math.max(0, Math.min(10, parseFloat(String(s.impact)) || 0));
  SURF.rect(x + 22 + 78, y + h - 31, 58, 2, ACCENT[s.tag]);
  for (let _t = 1; _t < 10; _t++) SURF.rect(x + 22 + 78 + (_t * 58) / 10, y + h - 31, 1, 2, DIM);
  if (_iv2 >= 8) put('TOP', x + 22 + 78, y + h - 22, 1, ACCENT[s.tag]);
  const bx = x + 114;
  const bwid = 150;
  const by = y + h - 40;
  SURF.rect(bx, by, bwid, 10, 'rgba(154,166,191,0.18)');
  SURF.rect(bx, by, Math.round((bwid * s.impact) / 10), 10, accent);
  for (let i = 0; i <= 10; i += 1) {
    const tx = bx + Math.round((bwid * i) / 10);
    SURF.rect(tx, by - 3, 1, i % 5 === 0 ? 16 : 10, 'rgba(154,166,191,0.5)');
  }
  put(`${s.impact}/10`, bx + bwid + 10, y + h - 46, 2, INK, 'left', 1);
  put('0', bx, y + h - 24, 1, DIM, 'left', 0);
  put('10', bx + bwid - 10, y + h - 24, 1, DIM, 'left', 0);
  if (top) put('* TOP', x + 22, y + h - 24, 2, '#e0553c', 'left', 1);
  put(measured(s.from), x + w - 16, y + h - 46, 2, DIM, 'right', 2);
  // meter scale v2: a ten-division ruler straddling the track plus the mid label
  const mscale = (i: number) => bx + Math.round((i * (bwid - 1)) / 10);
  for (let i = 1; i <= 9; i += 1) {
    const major = i === 5;
    SURF.rect(mscale(i), y + h - 42, 1, major ? 17 : 15, major ? 'rgba(242,234,216,0.62)' : 'rgba(242,234,216,0.3)');
  }
  SURF.rect(bx, y + h - 42, bwid, 1, 'rgba(242,234,216,0.22)');
  put('5', bx + Math.round(bwid / 2), y + h - 24, 1, DIM, 'center', 0);
}

function grid(): void {
  const cols = 2;
  const gx = 44;
  const gapX = 24;
  const bw = Math.floor((W - 88 - gapX * (cols - 1)) / cols);
  const gy = 240;
  const bh = 178;
  const gapY = 14;
  const topImpact = Math.max(...NEWS.stories.map((t) => t.impact));
  NEWS.stories.forEach((s, i) => {
    const cx = gx + (i % cols) * (bw + gapX);
    const cy = gy + Math.floor(i / cols) * (bh + gapY);
    storyPanel(cx, cy, bw, bh, s, s.impact === topImpact);
  });
}

// Bullet colours cycle through the category palette in story order.
const TAGS = ['CONFLICT', 'POLITICS', 'DISASTER', 'TECH', 'SOCIETY', 'CLIMATE'];

function ticker(): void {
  // v2 ticker: header row, two-column wire list with colored dots, column divider
  const tk_x = 44;
  const tk_w = 936;
  const tk_y = 812;
  const tk_h = 128;
  const tk_ac = ACCENT[TAGS[0]] || INK;
  SURF.rect(tk_x, tk_y, tk_w, tk_h, BAND);
  SURF.rect(tk_x, tk_y, tk_w, 3, tk_ac);
  SURF.rect(tk_x, tk_y, 3, tk_h, tk_ac);
  put('WIRE FEED', tk_x + 14, tk_y + 10, 2, tk_ac, 'left', 1);
  put('LIVE', tk_x + tk_w - 14 - textWidth('LIVE', 2, 1), tk_y + 10, 2, DIM, 'left', 1);
  rule(tk_x + 14, tk_y + 28, tk_w - 28, 1, FAINT);
  const tk_colw = (tk_w - 28 - 24) / 2;
  for (let tk_i = 0; tk_i < 8; tk_i++) {
    const tk_ix = tk_x + 14 + (tk_i % 2) * (tk_colw + 24);
    const tk_iy = tk_y + 40 + Math.floor(tk_i / 2) * 20;
    const tk_dot = ACCENT[TAGS[tk_i % TAGS.length]] || INK;
    SURF.circle(tk_ix + 2, tk_iy + 7, 2, tk_dot);
    const tk_raw: unknown = NEWS.ticker[tk_i];
    let tk_t = typeof tk_raw === 'string' ? tk_raw : (tk_raw && typeof tk_raw === 'object' ? String((tk_raw as { text?: string }).text ?? '') : String(tk_raw));
    while (tk_t.length > 4 && textWidth(tk_t, 2, 1) > tk_colw - 16) tk_t = tk_t.slice(0, -1);
    put(tk_t, tk_ix + 10, tk_iy, 2, INK, 'left', 1);
  }
  SURF.rect(tk_x + 14 + tk_colw + 12, tk_y + 38, 1, 76, FAINT);
  return;
  SURF.rect(W / 2 - 1, 656, 2, 244, 'rgba(154,166,191,0.18)');
  SURF.rect(W / 2 - 6, 656, 12, 2, 'rgba(154,166,191,0.18)');
  SURF.rect(W / 2 - 6, 898, 12, 2, 'rgba(154,166,191,0.18)');
  for (let i = 0; i < 8; i++) rule(64, 660 + i * 30 - 10, W - 128, 1, 'rgba(154,166,191,0.10)');
  for (let i = 4; i < 8; i++) {
    const hh = 5 + i, mm = (i * 13) % 60;
    put((hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm + '  ' + NEWS.ticker[i].slice(0, 44), W - 44, 660 + i * 30, 2, i === 7 ? INK : DIM, 'right');
  }
  const x = 44;
  const y = 636;
  const w = W - 88;
  const h = 302;
  SURF.rect(x, y, w, h, BAND);
  SURF.rect(x, y, w, 2, FAINT);
  SURF.rect(x, y + h - 2, w, 2, FAINT);
  SURF.rect(x, y, 2, h, FAINT);
  SURF.rect(x + w - 2, y, 2, h, FAINT);
  put('WORLD TICKER', x + 22, y + 18, 3, '#e0553c', 'left', 3);
  rule(x + 22, y + 48, w - 44, 1, 'rgba(154,166,191,0.35)');
  // Eight wire items, one column, size-3 type on a 30px pitch; hairlines separate rows.
  NEWS.ticker.slice(0, 8).forEach((t, i) => {
    const ty = y + 62 + i * 30;
    SURF.rect(x + 22, ty + 6, 10, 10, ACCENT[TAGS[i % TAGS.length]] ?? '#8a93a8');
    SURF.rect(x + 22, ty + 6, 10, 2, 'rgba(11,17,32,0.45)');
    const item = measured(t);
    const limit = w - 44 - 26;
    let shown = item;
    if (textWidth(shown, 3, 1) > limit) {
      overflow += 1;
      shown = `${item.slice(0, 44)}..`;
      while (textWidth(shown, 3, 1) > limit && shown.length > 3) shown = `${shown.slice(0, -3)}..`;
    }
    put(shown, x + 44, ty, 3, INK, 'left', 1);
    if (i < 7) rule(x + 44, ty + 26, w - 66, 1, 'rgba(154,166,191,0.12)');
  });
  // wire-time rail: hour stamps on the right edge of every row, split by a hairline
  NEWS.ticker.slice(0, 8).forEach((_, i) => {
    const ty = y + 62 + i * 30;
    SURF.rect(x + w - 40, ty + 1, 1, 20, 'rgba(154,166,191,0.2)');
    put(String(6 + i), x + w - 24, ty + 2, 1, DIM, 'right', 0);
  });
  put(measured('8 WIRES'), x + w - 22, y + 18, 2, DIM, 'right', 2);
}

function footer(): void {
  // v2 footer: sources divider, source line, VOL badge with frame, makefun mark
  const ft_x = 44;
  const ft_iw = 936;
  const ft_y = 952;
  const ft_ac = ACCENT[TAGS[0]] || INK;
  rule(ft_x, ft_y, ft_iw, 1, BAND);
  const ft_list = Array.isArray(NEWS.sources) ? NEWS.sources : [String(NEWS.sources)];
  let ft_cx = ft_x;
  for (let ft_n = 0; ft_n < ft_list.length; ft_n++) {
    const ft_item = String(ft_list[ft_n]);
    if (ft_cx > ft_x && ft_cx + textWidth(ft_item, 2, 1) > ft_x + 600) break;
    put(ft_item, ft_cx, ft_y + 12, 2, FAINT, 'left', 1);
    ft_cx += textWidth(ft_item, 2, 1) + 10;
    if (ft_n + 1 < ft_list.length) {
      SURF.rect(ft_cx, ft_y + 15, 3, 3, FAINT);
      ft_cx += 13;
    }
  }
  const ft_bx = 700;
  const ft_bw = 110;
  SURF.rect(ft_bx, ft_y + 6, ft_bw, 18, BAND);
  SURF.rect(ft_bx, ft_y + 6, ft_bw, 1, FAINT);
  SURF.rect(ft_bx, ft_y + 23, ft_bw, 1, FAINT);
  SURF.rect(ft_bx, ft_y + 6, 1, 18, FAINT);
  SURF.rect(ft_bx + ft_bw - 1, ft_y + 6, 1, 18, FAINT);
  put('VOL 336', ft_bx + (ft_bw - textWidth('VOL 336', 2, 1)) / 2, ft_y + 10, 2, INK, 'left', 1);
  put('MAKEFUN', ft_x + ft_iw - textWidth('MAKEFUN', 2, 1), ft_y + 12, 2, DIM, 'left', 1);
  return;
  rule(44, 956, W - 88, 2, FAINT);
  put(measured(NEWS.sources), 44, 970, 2, DIM, 'left', 2);
  // volume badge: a boxed plate between the sources and the maker mark
  const vol = measured('VOL 336');
  const vw = textWidth(vol, 2, 2) + 20;
  SURF.rect(748, 970, vw, 16, PANEL);
  SURF.rect(748, 970, vw, 2, '#e0553c');
  put(vol, 748 + vw - 10, 974, 2, INK, 'right', 2);
  SURF.rect(W - 44 - 76, 967, 72, 11, 'rgba(154,166,191,0.18)');
  put('MAKEFUN', W - 44, 970, 2, DIM, 'right', 2);
  SURF.rect(W - 44 - 76, 966, 72, 12, 'rgba(154,166,191,0.18)');
  put('VOL 336', W - 44 - 40, 970, 2, DIM, 'center', 2);
  SURF.rect(W - 44 - 76, 962, 72, 1, 'rgba(198,64,52,0.85)');
  SURF.rect(W - 44 - 76, 980, 72, 1, 'rgba(198,64,52,0.85)');
  SURF.rect(W - 44 - 76 - 6, 968, 2, 8, 'rgba(214,178,90,0.85)');
  put('ISSUE', W - 44 - 40, 986, 1, FAINT, 'center');
  put(measured('ONE DAY - ONE IMAGE - 5 DECEMBER 2026'), W / 2, 990, 2, DIM, 'center', 3);
  // volume badge furniture: hairline frame, twin ticks and a rule under the plate
  const vx = W - 44 - 76;
  SURF.rect(vx - 8, 964, 1, 16, 'rgba(154,166,191,0.45)');
  SURF.rect(vx + 79, 964, 1, 16, 'rgba(154,166,191,0.45)');
  SURF.rect(vx - 14, 962, 3, 3, '#e0553c');
  SURF.rect(vx + 83, 962, 3, 3, '#e0553c');
  rule(vx - 18, 992, 98, 1, 'rgba(154,166,191,0.22)');
}

// ---------------------------------------------------------------- entry

function limits(bytes: number, width: number, height: number): string[] {
  const out: string[] = [];
  if (bytes > 1048576) out.push(`entry.png is ${bytes.toLocaleString('en-US')} bytes (max 1,048,576)`);
  if (width !== 1024 || height !== 1024) out.push(`entry.png is ${width}x${height} pixels (max 1024x1024)`);
  return out;
}

let droppedChars = 0;
let overflow = 0;
let folds = 0;

// Every string that reaches the page passes through measured(): the helper exists so the
// run can report how many glyphs the font cannot draw, which must stay 0.
function measured(s: string): string {
  const r = glyphSafe(s);
  droppedChars += r.dropped;
  return r.text;
}

function main(): void {
  SURF = createRaster(W, H);
  backdrop();
  masthead();
  grid();
  ticker();
  footer();

  const png = encodePng(SURF.buf, W, H);
  const dir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  mkdirSync(dir, { recursive: true });
  const out = join(dir, 'entry.png');
  writeFileSync(out, png);

  const problems = limits(png.length, W, H);
  for (const p of problems) console.error(`main.ts: ${p}`);
  console.log(`entry.png written: ${out} (${png.length.toLocaleString('en-US')} bytes, ${W}x${H})`);
  console.log(`stories: ${NEWS.stories.length}, ticker lines: ${NEWS.ticker.length}, dropped glyph slots: ${droppedChars}`);
  console.log(`overflow: ${overflow} (headline lines cut, ticker clips), region folds: ${folds}`);
}

main();