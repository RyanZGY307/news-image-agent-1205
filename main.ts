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
}

// 22x22 pictograms, one per beat, drawn from rects and circles only.
function icon(kind: Story['icon'], x: number, y: number, color: string): void {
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
  } else if (kind === 'society') {
    // people group: three heads, three shoulders, middle figure taller
    SURF.circle(x + 7, y + 9, 3, color);
    SURF.circle(x + 15, y + 6, 4, color);
    SURF.circle(x + 23, y + 9, 3, color);
    SURF.rect(x + 3, y + 13, 9, 7, color);
    SURF.rect(x + 10, y + 11, 10, 9, color);
    SURF.rect(x + 17, y + 13, 9, 7, color);
  }
  return;
  const s = 3; // pixel unit of the pictogram
  const px = (cx: number, cy: number, cw: number, ch: number) => SURF.rect(x + cx * s, y + cy * s, cw * s, ch * s, color);
  if (kind === 'politics') {
    // flag on a pole rising from the roof shoulder
    px(0, 0, 1, 7);
    px(1, 0, 4, 1);
    px(4, 1, 2, 1);
    px(5, 2, 1, 1);
    // domed roof over the chamber
    SURF.circle(x + 5 * s, y + 7 * s, 3 * s, color);
    px(2, 7, 1, 2);
    px(8, 7, 1, 2);
    // entablature beam
    px(0, 10, 11, 1);
    // colonnade
    px(1, 11, 1, 2);
    px(3, 11, 1, 2);
    px(5, 11, 1, 2);
    px(7, 11, 1, 2);
    px(9, 11, 1, 2);
    // steps
    px(0, 13, 11, 1);
  } else if (kind === 'conflict') {
    // starburst rays behind the blades
    px(5, 0, 1, 3);
    px(5, 10, 1, 3);
    px(0, 5, 3, 1);
    px(8, 5, 3, 1);
    px(1, 1, 1, 1);
    px(9, 1, 1, 1);
    px(1, 11, 1, 1);
    px(9, 11, 1, 1);
    // crossed blades
    for (let i = 0; i < 6; i += 1) {
      px(i + 2, i + 2, 2, 2);
      px(7 - i, i + 2, 2, 2);
    }
    // hilts and grip
    px(0, 8, 2, 2);
    px(9, 8, 2, 2);
    px(4, 7, 3, 4);
  } else if (kind === 'society') {
    // three figures under a canopy
    for (let i = 0; i < 3; i += 1) {
      const fx = x + i * 4 * s;
      SURF.rect(fx + s, y, 2 * s, 2 * s, color);
      SURF.rect(fx, y + 3 * s, 4 * s, 5 * s, color);
    }
    SURF.rect(x, y + 9 * s, 11 * s, s, color);
    SURF.rect(x + s, y - s, 9 * s, s, color);
  } else if (kind === 'tech') {
    // die and its frame
    px(3, 3, 6, 6);
    px(2, 2, 8, 1);
    px(2, 10, 8, 1);
    px(2, 2, 1, 8);
    px(10, 2, 1, 8);
    // inner core, one grid unit clear of the die edge
    px(4, 4, 4, 4);
    // left and right pin rows
    px(0, 3, 2, 1);
    px(0, 5, 2, 1);
    px(0, 8, 2, 1);
    px(10, 3, 2, 1);
    px(10, 5, 2, 1);
    px(10, 8, 2, 1);
    // top and bottom pin rows
    px(3, 0, 1, 2);
    px(6, 0, 1, 2);
    px(8, 0, 1, 2);
    px(3, 11, 1, 2);
    px(6, 11, 1, 2);
    px(8, 11, 1, 2);
  } else {
    // sun with rays, upper right
    SURF.circle(x + 8 * s, y + 3 * s, 2 * s, color);
    px(8, 0, 1, 1);
    px(10, 1, 1, 1);
    px(6, 1, 1, 1);
    px(10, 4, 1, 1);
    px(6, 4, 1, 1);
    px(8, 5, 1, 1);
    // cloud body lower left
    SURF.circle(x + 3 * s, y + 7 * s, 2 * s, color);
    SURF.circle(x + 6 * s, y + 6 * s, 2.5 * s, color);
    SURF.circle(x + 9 * s, y + 8 * s, 2 * s, color);
    px(1, 8, 9, 2);
    // rain strokes
    px(2, 11, 1, 2);
    px(4, 12, 1, 2);
    px(6, 11, 1, 2);
    px(8, 12, 1, 2);
    px(10, 11, 1, 2);
  }
}

// A wire globe: disc plus graticule bands whose widths follow the disc's chord at that row.
function globe(cx: number, cy: number, r: number): void {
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
}

// Halftone dots from a fixed LCG seed: texture, never noise, same on every run.
function halftone(): void {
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
}

// ---------------------------------------------------------------- composition

function backdrop(): void {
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
}

function masthead(): void {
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
  SURF.rect(cx - 320, 196, 160, 2, FAINT);
  SURF.rect(cx + 160, 196, 160, 2, FAINT);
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
}

function storyPanel(x: number, y: number, w: number, h: number, s: Story, top = false): void {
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
  put(`${s.impact}/10`, x + 22 + 78, y + h - 44, 2, INK, 'left', 2);
  put('0', x + 22 + 120, y + h - 44, 2, DIM, 'left', 2);
  put('10', x + 22 + 262, y + h - 44, 2, DIM, 'left', 2);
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
}

function footer(): void {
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
  put(measured('ONE DAY - ONE IMAGE - 5 DECEMBER 2026'), W / 2, 990, 2, DIM, 'center', 3);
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