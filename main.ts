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
}

// 22x22 pictograms, one per beat, drawn from rects and circles only.
function icon(kind: Story['icon'], x: number, y: number, color: string): void {
  const s = 3; // pixel unit of the pictogram
  const px = (cx: number, cy: number, cw: number, ch: number) => SURF.rect(x + cx * s, y + cy * s, cw * s, ch * s, color);
  if (kind === 'politics') {
    px(1, 4, 9, 1);
    px(1, 6, 1, 6);
    px(4, 6, 1, 6);
    px(7, 6, 1, 6);
    px(0, 12, 9, 1);
  } else if (kind === 'conflict') {
    for (let i = 0; i < 7; i += 1) {
      px(i, i, 2, 2);
      px(7 - i, i, 2, 2);
    }
    px(2, 10, 7, 1);
  } else if (kind === 'tech') {
    px(3, 3, 6, 6);
    px(2, 2, 8, 1);
    px(2, 9, 8, 1);
    px(2, 2, 1, 8);
    px(9, 2, 1, 8);
    px(5, 4, 2, 4);
  } else if (kind === 'society') {
    SURF.circle(x + 4 * s, y + 4 * s, 2 * s, color);
    SURF.circle(x + 10 * s, y + 4 * s, 2 * s, color);
    SURF.circle(x + 7 * s, y + 6 * s, 2 * s, color);
    px(1, 10, 6, 2);
    px(7, 10, 6, 2);
  } else {
    SURF.arc(x + 5 * s, y + 9 * s, 4 * s, Math.PI, 0, 2 * s, color);
    SURF.arc(x + 9 * s, y + 9 * s, 4 * s, 0, Math.PI, 2 * s, color);
    px(5, 1, 1, 3);
    px(8, 0, 1, 4);
    px(3, 2, 1, 3);
  }
}

// A wire globe: disc plus graticule bands whose widths follow the disc's chord at that row.
function globe(cx: number, cy: number, r: number): void {
  SURF.circle(cx, cy, r, '#101d38');
  SURF.arc(cx, cy, r, 0, Math.PI * 2, 3, INK);
  for (const dy of [-30, -15, 0, 15, 30]) {
    const half = Math.sqrt(Math.max(0, r * r - dy * dy));
    SURF.rect(cx - half, cy + dy - 1.5, half * 2, 3, 'rgba(242,234,216,0.55)');
  }
  const meridian = Math.sqrt(Math.max(0, r * r - 26 * 26));
  SURF.rect(cx - meridian / 3 - 3, cy - r, 6, r * 2, 'rgba(242,234,216,0.5)');
  SURF.rect(cx + meridian / 3 - 3, cy - r, 6, r * 2, 'rgba(242,234,216,0.5)');
}

// Halftone dots from a fixed LCG seed: texture, never noise, same on every run.
function halftone(): void {
  let state = 0x5dec05;
  const next = (): number => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
  for (let y = 30; y < H - 30; y += 11) {
    for (let x = 30; x < W - 30; x += 11) {
      if (next() > 0.86) SURF.rect(x, y, 2, 2, 'rgba(242,234,216,0.05)');
    }
  }
}

// ---------------------------------------------------------------- composition

function backdrop(): void {
  SURF.gradient(0, 0, W, H, SKY_TOP, SKY_BOTTOM);
  halftone();
  SURF.rect(20, 20, W - 40, H - 40, 'rgba(0,0,0,0)');
  SURF.rect(20, 20, W - 40, 2, FAINT);
  SURF.rect(20, H - 22, W - 40, 2, FAINT);
  SURF.rect(20, 20, 2, H - 40, FAINT);
  SURF.rect(W - 22, 20, 2, H - 40, FAINT);
}

function masthead(): void {
  const cx = W / 2;

  put(measured(NEWS.kicker), cx, 52, 2, DIM, 'center', 4);
  put(measured(NEWS.weekday), cx, 76, 4, INK, 'center', 8);
  put(measured(NEWS.dateline), cx, 112, 4, INK, 'center', 6);
  rule(cx - 160, 196, 320, 3, '#e0553c');
  rule(44, 206, W - 88, 2, FAINT);
  put(measured(NEWS.standfirst), cx, 218, 2, DIM, 'center', 3);
  put(measured(NEWS.edition), 44, 52, 2, DIM, 'left', 2);
  put('NO. 1', W - 44, 52, 2, DIM, 'right', 2);
  globe(W - 118, 128, 46);
}

function storyPanel(x: number, y: number, w: number, h: number, s: Story): void {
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

  // impact meter: ten squares, filled by the story's impact score
  put('IMPACT', x + 22, y + h - 44, 2, DIM, 'left', 2);
  for (let i = 0; i < 10; i += 1) {
    SURF.rect(x + 114 + i * 15, y + h - 43, 10, 10, i < s.impact ? accent : 'rgba(154,166,191,0.18)');
  }
  put(measured(s.from), x + w - 16, y + h - 44, 2, DIM, 'right', 2);
}

function grid(): void {
  const cols = 2;
  const gx = 44;
  const gapX = 24;
  const bw = Math.floor((W - 88 - gapX * (cols - 1)) / cols);
  const gy = 240;
  const bh = 178;
  const gapY = 14;
  NEWS.stories.forEach((s, i) => {
    const cx = gx + (i % cols) * (bw + gapX);
    const cy = gy + Math.floor(i / cols) * (bh + gapY);
    storyPanel(cx, cy, bw, bh, s);
  });
}

// Bullet colours cycle through the category palette in story order.
const TAGS = ['CONFLICT', 'POLITICS', 'DISASTER', 'TECH', 'SOCIETY', 'CLIMATE'];

function ticker(): void {
  const x = 44;
  const y = 812;
  const w = W - 88;
  const h = 128;
  SURF.rect(x, y, w, h, BAND);
  SURF.rect(x, y, w, 2, FAINT);
  SURF.rect(x, y + h - 2, w, 2, FAINT);
  SURF.rect(x, y, 2, h, FAINT);
  SURF.rect(x + w - 2, y, 2, h, FAINT);
  put('WORLD TICKER', x + 22, y + 14, 2, '#e0553c', 'left', 3);
  NEWS.ticker.slice(0, 4).forEach((t, i) => {
    const ty = y + 36 + i * 22;
    SURF.rect(x + 22, ty + 7, 8, 8, ACCENT[TAGS[i % TAGS.length]] ?? '#8a93a8');
    const item = measured(t);
    const limit = w - 44 - 16;
    let shown = item;
    if (textWidth(shown, 3, 1) > limit) {
      overflow += 1;
      shown = `${item.slice(0, 44)}..`;
      while (textWidth(shown, 3, 1) > limit && shown.length > 3) shown = `${shown.slice(0, -3)}..`;
    }
    put(shown, x + 44, ty, 3, INK, 'left', 1);
  });
}

function footer(): void {
  rule(44, 956, W - 88, 2, FAINT);
  put(measured(NEWS.sources), 44, 970, 2, DIM, 'left', 2);
  put('MAKEFUN', W - 44, 970, 2, DIM, 'right', 2);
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