// news-image-agent-1205 — draws one 1024x1024 PNG poster that sums up the world news of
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

import { drawText, textWidth, GLYPH_W, GLYPH_H } from './tools/font.js';
import { createRaster, encodePng } from './tools/raster.js';

// ---------------------------------------------------------------- news data
//
// Placeholder copy for the engineering build; the final build replaces this block with the
// researched 5 December 2026 items (see 制作思路/新闻调研-12月05日.md). Only ASCII + the
// glyphs font.js carries are safe in any string that reaches the page.

interface Story {
  tag: string; // category chip label, ASCII caps
  where: string; // region line, ASCII caps
  head: string; // headline, ASCII caps, wrapped by the layout engine
  from: string; // outlet, ASCII caps
  impact: number; // 1..10, drives the impact meter
  icon: 'politics' | 'conflict' | 'economy' | 'tech' | 'society' | 'climate';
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
  kicker: 'ENGINEERING BUILD - PLACEHOLDER DATA',
  weekday: 'SATURDAY',
  dateline: '5 DECEMBER 2026',
  standfirst: 'SIX STORIES ACROSS FOUR CONTINENTS',
  edition: 'EDITION 336',
  stories: [
    {
      tag: 'CONFLICT',
      where: 'MIDDLE EAST',
      head: 'CEASEFIRE TALKS RESUME AMID FRESH STRIKES',
      from: 'REUTERS',
      impact: 9,
      icon: 'conflict',
    },
    {
      tag: 'POLITICS',
      where: 'EUROPE',
      head: 'SUMMIT ENDS WITH BORDER FUNDING DEAL',
      from: 'AP',
      impact: 7,
      icon: 'politics',
    },
    {
      tag: 'ECONOMY',
      where: 'ASIA PACIFIC',
      head: 'CENTRAL BANK HOLDS RATES AS INFLION COOLS',
      from: 'BLOOMBERG',
      impact: 6,
      icon: 'economy',
    },
    {
      tag: 'TECH',
      where: 'UNITED STATES',
      head: 'CHIP EXPORT RULES RELAXED FOR ALLIES',
      from: 'REUTERS',
      impact: 8,
      icon: 'tech',
    },
    {
      tag: 'CLIMATE',
      where: 'AFRICA',
      head: 'DROUGHT EMERGENCY DECLARED IN HORN',
      from: 'AL JAZEERA',
      impact: 7,
      icon: 'climate',
    },
    {
      tag: 'SOCIETY',
      where: 'SOUTH AMERICA',
      head: 'STRIKE PARALYSES CAPITAL TRANSIT',
      from: 'BBC',
      impact: 5,
      icon: 'society',
    },
  ],
  ticker: [
    'PLACEHOLDER: MARKETS CLOSE MIXED ON RATE OUTLOOK',
    'PLACEHOLDER: AID CONVOYS REACH NORTHERN CITY',
    'PLACEHOLDER: TALKS ON MINERAL SUPPLY CONTINUE',
    'PLACEHOLDER: STORM WARNING EASED ON COAST',
  ],
  sources: 'SOURCES: REUTERS - AP - BBC - AL JAZEERA - 5 DEC 2026 UTC',
};

// ---------------------------------------------------------------- typography

const FONT_OK: Record<string, boolean> = {}; // glyphs font.js can draw, filled lazily

function cleanText(s: string): string {
  const swap: Record<string, string> = {
    '’': "'",
    '‘': "'",
    '“': '"',
    '”': '"',
    '—': '-',
    '–': '-',
    '·': '.',
    '…': '...',
    '→': '->',
    '×': 'x',
    '°': ' DEG',
  };
  let out = '';
  for (const ch of s.toUpperCase()) out += swap[ch] ?? ch;
  return out;
}

// The characters the 5x7 font actually has; anything else would silently become '?'.
function safeText(s: string): { text: string; dropped: number } {
  let text = '';
  let dropped = 0;
  for (const ch of cleanText(s)) {
    if (FONT_OK[ch] === undefined) {
      // drawText falls back to uppercase then '?', so only glyphs it truly has are safe.
      FONT_OK[ch] = keep(ch);
    }
    if (FONT_OK[ch]) text += ch;
    else dropped += 1;
  }
  droppedChars += dropped;
  return { text, dropped };
}

function keep(ch: string): boolean {
  const allowed = ' .,-+/%()!=\'?*$:';
  return (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || allowed.includes(ch);
}

const OVERFLOWS: string[] = [];
const trimNotes: string[] = [];

function line(str: string, x: number, y: number, size: number, color: string, align: 'left' | 'right' | 'center' = 'left', tracking = 1): void {
  drawText(SURF, str, x, y, size, color, align, tracking);
  const w = textWidth(str, size, tracking);
  const x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
  const x1 = x0 + w;
  if (x0 < 24 || x1 > W - 24) OVERFLOWS.push(`y=${y} "${str}" spans ${x0.toFixed(0)}..${x1.toFixed(0)}`);
}

function wrap(str: string, size: number, maxWidth: number, tracking = 1): string[] {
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

// clip a label down to a pixel budget by dropping whole trailing words, so a long
// region string can never ride over the category chip beside it.
function clipToWidth(str: string, size: number, tracking: number, maxWidth: number): string {
  if (textWidth(str, size, tracking) <= maxWidth) return str;
  const words = str.split(' ').filter((w) => w.length > 0);
  let best = '';
  for (let n = words.length - 1; n >= 1; n -= 1) {
    const cand = words.slice(0, n).join(' ');
    if (textWidth(cand, size, tracking) <= maxWidth) {
      best = cand;
      break;
    }
  }
  return best === '' ? words.slice(0, 1).join(' ') : best;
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
  ECONOMY: '#58c08a',
  TECH: '#3cc4d8',
  SOCIETY: '#b98ae0',
  CLIMATE: '#5b9bff',
};

// ---------------------------------------------------------------- primitives

let SURF: ReturnType<typeof createRaster>;

function rule(x: number, y: number, w: number, thickness: number, color: string): void {
  SURF.rect(x, y, w, thickness, color);
}

function panel(x: number, y: number, w: number, h: number, accent: string): void {
  SURF.rect(x, y, w, h, PANEL);
  SURF.rect(x, y, w, 2, FAINT);
  SURF.rect(x, y + h - 2, w, 2, FAINT);
  SURF.rect(x, y, 2, h, FAINT);
  SURF.rect(x + w - 2, y, 2, h, FAINT);
  SURF.rect(x, y, w, 6, accent);
}

// ~40px pictograms, one per beat, drawn from rects and circles only.
function icon(kind: Story['icon'], x: number, y: number, color: string): void {
  const s = 4; // pixel unit of the pictogram
  const px = (cx: number, cy: number, cw: number, ch: number) => SURF.rect(x + cx * s, y + cy * s, cw * s, ch * s, color);
  if (kind === 'politics') {
    // capitol: pediment, architrave, three columns, steps
    px(0, 3, 11, 1);
    px(1, 4, 9, 1);
    px(1, 6, 1, 7);
    px(4, 6, 1, 7);
    px(7, 6, 1, 7);
    px(0, 13, 11, 1);
  } else if (kind === 'conflict') {
    for (let i = 0; i < 7; i += 1) {
      px(i, i, 2, 2);
      px(7 - i, i, 2, 2);
    }
    px(2, 10, 7, 1);
  } else if (kind === 'economy') {
    px(0, 9, 2, 4);
    px(3, 6, 2, 7);
    px(6, 3, 2, 10);
  } else if (kind === 'tech') {
    px(3, 3, 6, 6);
    px(2, 2, 8, 1);
    px(2, 9, 8, 1);
    px(2, 2, 1, 8);
    px(9, 2, 1, 8);
    px(5, 4, 2, 4);
  } else if (kind === 'society') {
    // one figure: head, shoulders, body
    SURF.circle(x + 5 * s, y + 3 * s, 2 * s, color);
    px(3, 6, 5, 1);
    px(2, 7, 7, 4);
    px(3, 11, 5, 2);
  } else {
    SURF.arc(x + 5 * s, y + 9 * s, 4 * s, Math.PI, 0, 2 * s, color);
    SURF.arc(x + 9 * s, y + 9 * s, 4 * s, 0, Math.PI, 2 * s, color);
    px(5, 1, 1, 3);
    px(8, 0, 1, 4);
    px(3, 2, 1, 3);
  }
}

// A wire globe: filled disc, graticule bands clipped to the disc's chord at every row and
// column, so nothing pokes outside the sphere.
function globe(cx: number, cy: number, r: number): void {
  SURF.circle(cx, cy, r, '#152342');
  SURF.arc(cx, cy, r, 0, Math.PI * 2, 3, INK);
  const ink = 'rgba(242,234,216,0.5)';
  for (const dy of [-26, -13, 0, 13, 26]) {
    const half = Math.sqrt(Math.max(0, r * r - dy * dy));
    SURF.rect(cx - half, cy + dy - 1.5, half * 2, 3, ink);
  }
  for (const dx of [-14, 0, 14]) {
    const half = Math.sqrt(Math.max(0, r * r - dx * dx));
    SURF.rect(cx + dx - 3, cy - half, 6, half * 2, ink);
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
  const kick = safeText(NEWS.kicker).text;
  const wk = safeText(NEWS.weekday).text;
  const dl = safeText(NEWS.dateline).text;
  const sf = safeText(NEWS.standfirst).text;

  line(safeText(NEWS.edition).text, 44, 50, 2, DIM, 'left', 2);
  line('NO. 1', W - 44, 50, 2, DIM, 'right', 2);
  line(kick, cx, 68, 2, DIM, 'center', 2);
  line(wk, cx, 94, 4, INK, 'center', 8);
  line(dl, cx, 128, 7, INK, 'center', 2);
  rule(cx - 160, 192, 320, 3, '#e0553c');
  rule(44, 202, W - 88, 2, FAINT);
  line(sf, cx, 214, 2, DIM, 'center', 3);
  globe(W - 94, 122, 42);
}

function story(x: number, y: number, w: number, h: number, s: Story): void {
  const accent = ACCENT[s.tag] ?? '#8a93a8';
  panel(x, y, w, h, accent);

  const tag = safeText(s.tag).text;
  const tagW = textWidth(tag, 3, 2) + 80; // 10 pad + 14 gap + 44 icon + 12 pad
  SURF.rect(x + 22, y + 16, tagW, 40, accent);
  line(tag, x + 32, y + 27, 3, '#0b1120', 'left', 2);
  icon(s.icon, x + 32 + textWidth(tag, 3, 2) + 14, y + 20, '#0b1120');

  // region label keeps the tag row when it fits whole; otherwise it folds into the
  // outlet line at the panel foot, so no label is ever cut mid-word.
  const whereFull = safeText(s.where).text;
  const whereRow = textWidth(whereFull, 2, 2) <= w - 16 - 22 - tagW - 8;
  if (whereRow) {
    line(whereFull, x + w - 16, y + 26, 2, DIM, 'right', 2);
  } else {
    trimNotes.push('region folded into the outlet line: ' + s.where);
  }

  const headLines = wrap(safeText(s.head).text, 4, w - 24 - 16, 1);
  const shown = headLines.slice(0, 3);
  if (headLines.length > shown.length) {
    trimNotes.push('headline too long, dropped ' + (headLines.length - shown.length) + ' line(s): ' + s.head);
  }
  shown.forEach((hl, i) => line(hl, x + 22, y + 58 + i * 29, 4, INK, 'left', 1));

  // impact meter: ten squares, filled by the story's impact score
  line('IMPACT', x + 22, y + h - 34, 2, DIM, 'left', 2);
  for (let i = 0; i < 10; i += 1) {
    const mx = x + 22 + 92 + i * 15;
    SURF.rect(mx, y + h - 33, 10, 10, i < s.impact ? accent : 'rgba(154,166,191,0.18)');
  }
  const fromFull = safeText(s.from).text;
  if (whereRow) {
    line(fromFull, x + w - 16, y + h - 34, 2, DIM, 'right', 2);
  } else {
    // fold the region in front of the outlet, dropping trailing region words first so
    // the outlet itself always survives.
    const wWords = whereFull.split(' ').filter((v) => v.length > 0);
    let label = '';
    for (let n = wWords.length; n >= 0; n -= 1) {
      const cand = n === 0 ? fromFull : wWords.slice(0, n).join(' ') + ' - ' + fromFull;
      if (textWidth(cand, 2, 2) <= w - 16 - 22) {
        label = cand;
        break;
      }
    }
    if (label === '') label = clipToWidth(fromFull, 2, 2, w - 16 - 22);
    if (label !== fromFull) trimNotes.push('outlet line clipped: ' + (whereFull + ' - ' + fromFull) + ' -> ' + label);
    line(label, x + w - 16, y + h - 34, 2, DIM, 'right', 2);
  }
}

function grid(): void {
  const cols = 2;
  const gx = 44;
  const gapX = 24;
  const bw = Math.floor((W - 88 - gapX * (cols - 1)) / cols);
  const gy = 248;
  const bh = 181;
  const gapY = 18;
  NEWS.stories.forEach((s, i) => {
    const cx = gx + (i % cols) * (bw + gapX);
    const cy = gy + Math.floor(i / cols) * (bh + gapY);
    story(cx, cy, bw, bh, s);
  });
}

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
  line('WORLD TICKER', x + 22, y + 14, 2, '#e0553c', 'left', 3);
  NEWS.ticker.slice(0, 4).forEach((t, i) => {
    const ty = y + 36 + i * 22;
    SURF.rect(x + 22, ty + 7, 8, 8, ACCENT[TAGS[i % TAGS.length]] ?? '#8a93a8');
    const item = safeText(t).text;
    const shown = item.length > 48 ? `${item.slice(0, 46)}..` : item;
    line(shown, x + 44, ty, 3, INK, 'left', 1);
  });
}

const TAGS = ['CONFLICT', 'POLITICS', 'ECONOMY', 'TECH', 'SOCIETY', 'CLIMATE'];

function footer(): void {
  rule(44, 956, W - 88, 2, FAINT);
  line(safeText(NEWS.sources).text, 44, 970, 2, DIM, 'left', 2);
  line('MAKEFUN', W - 44, 970, 2, DIM, 'right', 3);
  line(safeText('ONE DAY - ONE IMAGE - 5 DECEMBER 2026').text, W / 2, 990, 2, DIM, 'center', 3);
}

// ---------------------------------------------------------------- entry

function limits(bytes: number, width: number, height: number): string[] {
  const out: string[] = [];
  if (bytes > 1048576) out.push(`entry.png is ${bytes.toLocaleString('en-US')} bytes (max 1,048,576)`);
  if (width !== 1024 || height !== 1024) out.push(`entry.png is ${width}x${height} pixels (max 1024x1024)`);
  return out;
}

let droppedChars = 0;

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

  const problems = limits(png.length, W, H).concat(OVERFLOWS.map((o) => `text outside the safe area: ${o}`)).concat(trimNotes.map((t) => `layout trim: ${t}`));
  for (const p of problems) console.error(`main.ts: ${p}`);
  console.log(`entry.png written: ${out} (${png.length.toLocaleString('en-US')} bytes, ${W}x${H})`);
  console.log(`stories: ${NEWS.stories.length}, ticker lines: ${NEWS.ticker.length}, dropped glyph slots: ${droppedChars}, overflow warnings: ${OVERFLOWS.length}`);
}

main();