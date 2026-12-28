import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, CopyPlus, CornerDownLeft, Highlighter, ArrowLeft, ArrowRight, ArrowUp, Bold, Check, ChevronDown, FileUp, Italic, Minus, Pipette, Plus, ScanSearch, Search, Sparkles, Strikethrough, TextCursorInput, Trash2, Underline, ZoomIn, ZoomOut } from 'lucide-react';
import { closePdf, loadPdfLib, loadPdfjs, openPdf, renderPage, isPasswordError, refusedWords, whyRefused } from '../pdf';
import { inkCopy, readBlock, readLine, readPage, rereadLine, votedReading, headerLabel, headingI, tidyAddress, readingIn } from '../ocr';
import { BREAK, SPLIT, alongHits, fold, replaceAlong, findIn, replaceIn, replaceAcross, replaceDown } from '../findText';
import { removeText } from '../pdfText';
import { baseName, canvasToBlob, isPdfFile, loadLibrary, dragLeft, saveFiles, shortName, useDoneFlags, usePastedFiles, workShown } from '../utils';
import { MOTION, MOTION_MS, canAnimate, motionEase, prefersReducedMotion } from '../motion';
import { whenStill } from '../engine';
import { useToast } from '../toastContext';
import { capHeightOf, cssFont, cssWidthEm, fitWidth, fontInfoOf, ligatedFor, originalCanWrite, standardFontKey, unicodeFontOf, writerKey } from '../pdfFonts';
import { checkPage, cloudKey, setCloudKey, setSmart, sizeFor, smartOn } from '../cloud';
import Modal from './Modal';
import SlideSwap from './SlideSwap';
import AutoHeight from './AutoHeight';
import BoxRow from './BoxRow';
import Collapse from './Collapse';
import Count from './Count';
import SlideText from './SlideText';
import FadeText from './FadeText';
import FlipRow from './FlipRow';
import WorkSpin from './WorkSpin';
import MotionList from './MotionList';
import usePop from './usePop';
import { FONT_BASES, TEXT_FONTS, fontOf, loadTextFont } from '../textFonts';

// Changing text in a PDF the reliable way (what browser PDF editors do):
// the old words are covered with a patch the colour of the paper behind
// them, and the new words are written on top in a standard font close to
// the original, at the same spot and size. Everything else is untouched.

const PAGE_CSS_WIDTH = 820;
const PAD = 0.12; // patch margin, as a share of the font size
const ZOOM_MAX = 5;
const ZOOM_STEP = 1.5;
const clampZoom = (z) => Math.min(ZOOM_MAX, Math.max(1, z));

let nextDocId = 1;

// Where a font's baseline sits in a line exactly one font size tall, as a
// share of the font size (measured once per font): the text on screen is
// placed so its baseline lands on the PDF's own, not centred in its box.
const baselines = new Map();
function baselineOf(css) {
  const key = `${css.fontFamily}|${css.fontWeight}|${css.fontStyle}`;
  if (baselines.has(key)) return baselines.get(key);
  const probe = document.createElement('div');
  Object.assign(probe.style, {
    position: 'absolute', left: '-9999px', top: '0', visibility: 'hidden',
    fontSize: '100px', lineHeight: '1', whiteSpace: 'nowrap', ...css,
  });
  probe.textContent = 'Hg';
  const mark = document.createElement('span');
  Object.assign(mark.style, { display: 'inline-block', width: '0', height: '0', verticalAlign: 'baseline' });
  probe.appendChild(mark);
  document.body.appendChild(probe);
  const ratio = mark.offsetTop / 100;
  probe.remove();
  const value = ratio > 0 && ratio < 1.5 ? ratio : 0.8;
  baselines.set(key, value);
  return value;
}

// The paper colour around the words (the most common colour in their box)
// and the ink colour (a solid stroke's), read from the drawn page.
function sampleColors(img, box, paperOnly = false) {
  const scaleX = img.naturalWidth / 100;
  const scaleY = img.naturalHeight / 100;
  const x = Math.max(0, Math.floor(box.left * scaleX) - 2);
  const y = Math.max(0, Math.floor(box.top * scaleY) - 2);
  const w = Math.min(img.naturalWidth - x, Math.ceil(box.width * scaleX) + 4);
  const h = Math.min(img.naturalHeight - y, Math.ceil(box.height * scaleY) + 4);
  return colorsIn(img, x, y, w, h, paperOnly);
}

// The same, from a region of any picture or canvas, in its pixels
// (the counting arrays are kept and wiped, not made anew for every line)
// (and only the colours met are wiped and gone through after, not all
// 32,768 each time; `paperOnly`: the ink is known from the PDF itself, so
// only the paper is looked for. A replace all over 3,600 lines spent 5.5 of
// its 12 seconds here; the rest is the pages' pictures being decoded.)
const COUNTS = new Uint32Array(32768);
const FIRST_AT = new Int32Array(32768).fill(-1);
const MET = new Uint16Array(32768);

function colorsIn(source, x, y, w, h, paperOnly = false) {
  if (w <= 0 || h <= 0) return { bg: [255, 255, 255], ink: [0, 0, 0] };
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, x, y, w, h, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  canvas.width = canvas.height = 0;
  const at4 = (i, j) => (j * w + i) * 4;
  // (counted in typed arrays: a string and an array made for every pixel
  // took most of a second on a long header, on the page's thread)
  // Every pixel votes (every other one on a big region): letters cover far
  // less of their box than the paper does (its edge alone was a table
  // cell's border, and a grey patch)
  const step = w * h > 250000 ? 2 : 1;
  const counts = COUNTS;
  const firstAt = FIRST_AT;
  let met = 0;
  for (let j = 0; j < h; j += step) {
    for (let i = 0; i < w; i += step) {
      const k = at4(i, j);
      const key = ((data[k] >> 3) << 10) | ((data[k + 1] >> 3) << 5) | (data[k + 2] >> 3);
      if (firstAt[key] < 0) { firstAt[key] = k; MET[met++] = key; }
      counts[key]++;
    }
  }
  // (the most common; of two as common, the one with the lower key, as
  // going through them all in order gave)
  let bestKey = -1;
  for (let m = 0; m < met; m++) {
    const key = MET[m];
    if (bestKey < 0 || counts[key] > counts[bestKey] || (counts[key] === counts[bestKey] && key < bestKey)) bestKey = key;
  }
  const at = bestKey < 0 ? -1 : firstAt[bestKey];
  const bg = at >= 0 ? [data[at], data[at + 1], data[at + 2]] : [255, 255, 255];
  for (let m = 0; m < met; m++) { counts[MET[m]] = 0; firstAt[MET[m]] = -1; }
  let ink = bg[0] + bg[1] + bg[2] > 382 ? [0, 0, 0] : [255, 255, 255];
  if (paperOnly) return { bg, ink };
  // How far each inner pixel is from the paper
  const iw = Math.max(0, w - 4);
  const ih = Math.max(0, h - 4);
  const dist = new Float32Array(iw * ih);
  let far = -1;
  for (let j = 0; j < ih; j++) {
    for (let i = 0; i < iw; i++) {
      const k = at4(i + 2, j + 2);
      const d = (data[k] - bg[0]) ** 2 + (data[k + 1] - bg[1]) ** 2 + (data[k + 2] - bg[2]) ** 2;
      dist[j * iw + i] = d;
      if (d > far) far = d;
    }
  }
  if (far < 900) return { bg, ink };
  // The ink: a solid stroke's colour, not the one pixel furthest from the
  // paper (on a scan, a speck far darker than the faded print around it):
  // of the clearly inked pixels, one three quarters of the way to the darkest
  // (the distances themselves put in order — numbers alone, quickly — and
  // the first pixel at the one wanted taken: the pixels were sorted by a
  // function asked about every pair)
  let count = 0;
  for (let n = 0; n < dist.length; n++) if (dist[n] >= far * 0.5) count++;
  const far2 = new Float32Array(count);
  let c = 0;
  for (let n = 0; n < dist.length; n++) if (dist[n] >= far * 0.5) far2[c++] = dist[n];
  far2.sort();
  const wanted = far2[Math.floor((count - 1) * 0.75)];
  let n = 0;
  while (n < dist.length && dist[n] !== wanted) n++;
  const k = at4((n % iw) + 2, Math.floor(n / iw) + 2);
  ink = [data[k], data[k + 1], data[k + 2]];
  return { bg, ink };
}

const rgbCss = (c) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
// How opaque a CSS colour is (0 for 'transparent' or anything unread)
const alphaOf = (c) => {
  const m = /rgba?\(([^)]*)\)/.exec(c || '');
  if (!m) return 0;
  const parts = m[1].split(/[\s,/]+/).filter(Boolean);
  return parts.length > 3 ? parseFloat(parts[3]) : 1;
};

// What the stand-in fonts write: Western European letters and the usual
// signs (WinAnsi)
const WRITABLE = /[\u0020-\u007e\u00a0-\u00ff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/;

// Characters the standard fonts can't write become "?" (they only cover
// Western European letters and common symbols).
// (a letter the font hasn't, in plain letters where it has a plain form —
// a ligature typed or pasted ("ﬁ" → "fi"), a fraction ("½" → "1/2"), a
// circled or full-width figure, a minus sign, an arrow: read the same,
// where "?" was written; pdf.js reads a page's micro sign as the Greek mu,
// which the standard fonts haven't: "9 µg/L" was saved "9 ?g/L")
const PLAIN = { 'μ': 'µ', '−': '-', '‐': '-', '‑': '-', '‒': '-', '⁄': '/', '∕': '/', '→': '->', '←': '<-', '↔': '<->', '≤': '<=', '≥': '>=', '≠': '!=', '′': "'", '″': '"', '∗': '*', '⋅': '·' };
function plainOf(ch) {
  const t = [...(PLAIN[ch] || ch.normalize('NFKD'))].map(c => PLAIN[c] || c).join('');
  return t !== ch && !/[\u0300-\u036f]/.test(t) ? t : '';
}
function encodable(font, text, deep = false) {
  let out = '';
  let lost = false;
  // (a font file of ours writes a letter it hasn't as a blank: asked first)
  const kit = font.embedder?.font;
  const miss = (ch) => {
    const alt = deep ? '' : plainOf(ch);
    const got = alt ? encodable(font, alt, true) : null;
    if (got && !got.lost) { out += got.text; return; }
    out += '?';
    lost = true;
  };
  for (const ch of text) {
    if (kit?.hasGlyphForCodePoint && ch.trim() && !kit.hasGlyphForCodePoint(ch.codePointAt(0))) { miss(ch); continue; }
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      miss(ch);
    }
  }
  return { text: out, lost };
}

// Every piece of text on a page, at any angle and on rotated pages too:
// where it is in the PDF (for writing) and where it's drawn (for showing,
// in % of the drawn page, with its angle on screen). Only text written top
// to bottom is left out: the standard fonts can't write it.
// The pieces pdf.js reads come as the PDF wrote them: often a line in bits
// (each word placed on its own, a ligature on its own, "justi" "fi" "ed").
// Pieces in the same font and size, on the same baseline, one right after
// the other, become one line to change — a space put back where there's a
// gap a space wide.
// Letter-spaced words come from pdf.js with a space between every letter
// ("T r a c k e d"): put back together, so they read and match as words
const unspaced = (str) => (/^(?:\S ){2,}\S$/.test(str) && str.length <= 31 ? str.replace(/ /g, '') : str);
// (and letters a font couldn't name come as \0s)
const printable = (str) => [...str].filter((ch) => { const c = ch.charCodeAt(0); return c > 31 && c !== 127; }).join('');

// Right-to-left words (Hebrew, Arabic) are typed in reading order but
// written to the page left to right as they're drawn: the right-to-left runs
// turned round (numbers and Latin words inside them kept as they read), the
// way a browser lays a line out. Whether the line reads right to left goes
// by its first letter that has a direction.
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const LTR = /[A-Za-z0-9\u00c0-\u024f\u0370-\u03ff\u0400-\u04ff]/;
function visualOrder(text) {
  if (!RTL.test(text)) return { text, rtl: false };
  const chars = [...text];
  const first = chars.find(ch => RTL.test(ch) || LTR.test(ch));
  const rtl = !!first && RTL.test(first);
  // The runs of the other direction (with the spaces between their words)
  const other = rtl ? LTR : RTL;
  const flip = (list) => {
    const out = [];
    for (let k = 0; k < list.length;) {
      if (!other.test(list[k])) { out.push(list[k]); k++; continue; }
      let end = k;
      for (let j = k; j < list.length; j++) {
        if (other.test(list[j])) end = j;
        else if (!/[\s.,:\-/]/.test(list[j])) break;
      }
      out.push(...list.slice(k, end + 1).reverse());
      k = end + 1;
    }
    return out;
  };
  // Right to left: the whole line turned round, its left-to-right runs put
  // back; left to right: just its right-to-left runs turned round
  return { text: (rtl ? flip(chars.reverse()) : flip(chars)).join(''), rtl };
}

// (`inks`: where each run of the page's text starts and the colour it's
// filled with — a word in another colour inside a line of one font (a blue
// link in a sentence) starts a piece of its own, as a bold word does:
// one line, it came out all one ink once changed)
function linesOf(content, inks, runs, walls) {
  const lines = [];
  // (the run it's in: the one starting at it, else the last one starting
  // before it on its baseline — LibreOffice's words after a link start a
  // space into their run, and with no ink of their own joined the link)
  const inkAt = (e, f) => {
    if (!inks) return null;
    let best = null;
    inks.forEach((q) => {
      if (Math.abs(q.y - f) >= 0.5 || q.x > e + 0.5) return;
      if (!best || q.x > best.x) best = q;
    });
    return best ? best.ink : null;
  };
  const sameInk = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 12;
  // pdf.js hands a line of one font over whole, whatever its colours: it's
  // parted here where a run in another colour starts inside it — at the
  // letter nearest that spot (measured in the page's own font, as pdf.js
  // loaded it), moved to a word's edge when one is within two letters
  const parted = (item) => {
    const [a, b, , , e, f] = item.transform || [];
    const w = item.width;
    if (!inks || !item.str || !(w > 0) || Math.abs(b) > Math.abs(a) * 0.01 || !(a > 0) || typeof document === 'undefined') return [item];
    // (and the run it starts in, when that begins a little before it — at
    // a space pdf.js left out: Chromium's lines after a bold or italic word)
    const size = Math.hypot(item.transform[2], item.transform[3]) || 12;
    const on = inks.filter(q => Math.abs(q.y - f) < 0.5 && q.x > e - 1.5 * size && q.x < e + w - 0.5).sort((p, q) => p.x - q.x);
    const lead = on.filter(q => q.x <= e - 0.5);
    const runs = [...lead.slice(-1), ...on.filter(q => q.x > e - 0.5)];
    const cuts = [];
    const cols = [runs[0]?.ink || null]; // (each piece's own ink)
    const leads = [0]; // (the spaces its run starts with, when they aren't in its words)
    const before = []; // (the letters before each cut, spaces apart)
    let cur = null;
    let letters = 0;
    runs.forEach((r) => {
      if (cur && r.x - e > 0.5 && !sameInk(r.ink, cur)) { cuts.push(r.x - e); before.push(letters); cols.push(r.ink); leads.push(r.lead || 0); }
      cur = r.ink;
      letters += r.n || 0;
    });
    if (!cuts.length) return [item];
    // (exact when the runs' letters are the line's: counted)
    const counted = letters === [...item.str].filter(ch => /\S/.test(ch)).length;
    const ctx = (parted.canvas || (parted.canvas = document.createElement('canvas'))).getContext('2d');
    ctx.font = `100px "${item.fontName}", sans-serif`;
    const chars = [...item.str];
    const upTo = chars.map((_, k) => ctx.measureText(chars.slice(0, k).join('')).width);
    const total = ctx.measureText(item.str).width || 1;
    const out = [];
    let from = 0;
    let fromX = 0;
    // (a piece is its words: the spaces at its ends aren't its room — with
    // them, "Visit" was spaced out to fill it and met the link after it)
    const space = (ctx.measureText(' ').width / total) * w;
    const piece = (str, x0, x1, ink, skipped = 0) => {
      // (parted by counting, its words start at their first letter: the
      // run's own spaces before it are still room to pass over — without,
      // "for details." sat a space to the left, against the link)
      const lead = (str.length - str.trimStart().length) || (counted ? skipped : 0);
      const trail = str.length - str.trimEnd().length;
      if (!str.trim()) return;
      // (`pad`: the room its end spaces took — the save takes the old words
      // out by the run they were in, spaces and all)
      // (as wide as its share of the line's letters: by the cuts alone it
      // came out a few points long, and was spaced out to fill them)
      const own = Math.min(Math.max(0.1, x1 - x0 - (lead + trail) * space), (ctx.measureText(str.trim()).width / total) * w * 1.02);
      out.push({ ...item, str: str.trim(), width: own, transform: [...item.transform.slice(0, 4), e + x0 + lead * space, f], pad: [lead * space, x1 - x0 - lead * space - own], ink });
    };
    cuts.forEach((cut, c) => {
      let k = from;
      if (counted) {
        let seen = 0;
        k = chars.length;
        for (let j = 0; j < chars.length; j++) {
          if (!/\S/.test(chars[j])) continue;
          if (seen === before[c]) { k = j; break; }
          seen++;
        }
      } else {
        for (let j = from; j <= chars.length; j++) if (Math.abs((upTo[j] ?? total) / total - cut / w) < Math.abs((upTo[k] ?? total) / total - cut / w)) k = j;
        const edge = (j) => j > 0 && j < chars.length && (/\s/.test(chars[j - 1]) !== /\s/.test(chars[j]) || /\s/.test(chars[j - 1]));
        const near = [0, -1, 1, -2, 2].map(d => k + d).find(j => j > from && edge(j));
        if (near !== undefined) k = near;
      }
      if (k <= from || k >= chars.length) return;
      piece(chars.slice(from, k).join(''), fromX, cut, cols[c], leads[c]);
      from = k;
      fromX = cut;
    });
    piece(chars.slice(from).join(''), fromX, w, cols[cols.length - 1], leads[leads.length - 1]);
    return out;
  };
  // Letter-spaced words of several words ("L E T T E R S PA C E D H E A D
  // I N G" from pdf.js: a space after every letter, the words' own spaces
  // lost among them) are read back from the page's runs, which have the
  // real spaces: "LETTER SPACED HEADING". Only when the letters agree.
  const respaced = (item) => {
    const tokens = item.str.trim().split(/\s+/);
    if (!runs || tokens.length < 4 || tokens.filter(t => [...t].length === 1).length / tokens.length < 0.7) return item.str;
    const [, , , , e, f] = item.transform;
    const said = runs.filter(q => Math.abs(q.y - f) < 0.5 && q.x > e - 0.5 && q.x < e + (item.width || 0) + 0.5).sort((p, q) => p.x - q.x).map(q => q.t).join('');
    if (said.replace(/\s/g, '') !== item.str.replace(/\s/g, '')) return item.str;
    item.tracked = true;
    return said.replace(/\s+/g, ' ').trim();
  };
  content.items.flatMap(parted).forEach((item0, i) => {
    if (!item0.str || item0.dir === 'ttb') return;
    const item = { ...item0 };
    item.str = unspaced(printable(respaced(item)));
    // (a short word of a letter-spaced line this editor wrote — a run of
    // its own with a character spacing — comes from pdf.js a letter at a
    // time: "A SPACED LINE THAT I S" for "…IS", and written again so)
    if (runs && /(^| )\S \S( |$)/.test(item.str)) {
      const [, , , , e0, f0] = item.transform;
      runs.filter(q => q.tc > 0 && Math.abs(q.y - f0) < 0.5 && q.x > e0 - 0.5 && q.x < e0 + (item.width || 0) + 0.5).forEach((q) => {
        const w = (q.t || '').trim();
        if (/\s/.test(w) || [...w].length < 2 || [...w].length > 3) return;
        const apart = [...w].join(' ');
        const at = ` ${item.str} `.indexOf(` ${apart} `);
        if (at >= 0 && !` ${item.str} `.includes(` ${w} `)) item.str = `${` ${item.str} `.slice(0, at + 1)}${w}${` ${item.str} `.slice(at + 1 + apart.length)}`.trim();
      });
    }
    // (two spaces in a row — a note's "3  The fee…" — come as one: read
    // back from the page's run when the line is that one run, its spaces
    // as they are (no word spacing). Written again with one, the words
    // after it stood a space to the left, or the line was stretched.)
    if (runs && / /.test(item.str)) {
      const [, , , , e0, f0] = item.transform;
      const own = runs.filter(q => Math.abs(q.y - f0) < 0.5 && Math.abs(q.x - e0) < 0.5);
      if (own.length === 1 && !own[0].tw && / {2}/.test(own[0].t || '') && own[0].t.replace(/ +/g, ' ').trim() === item.str.trim()) item.str = own[0].t.trimEnd();
    }
    // A space placed on its own (wide word spacing) carries the line on
    // over it, so the next word joins the line instead of starting another
    if (!item.str.trim()) {
      const last = lines[lines.length - 1];
      const [a0, b0, c, d, e, f] = item.transform;
      const size = Math.hypot(a0, b0) > 0 ? (a0 * d - b0 * c) / Math.hypot(a0, b0) : Math.hypot(c, d);
      if (!last || Math.abs(last.size - size) > size * 0.02) return;
      // (pdf.js puts one "space" across a column's gap too — a table's label
      // to its value, 169pt wide: carried on over it, "Date Issued" and
      // "Oct 2, 2026" were one line, and tapping the date changed both)
      if ((item.width || 0) > size * 1.5) return;
      const cos = Math.cos(last.angle);
      const sin = Math.sin(last.angle);
      const along = (e - last.e) * cos + (f - last.f) * sin;
      const up = -(e - last.e) * sin + (f - last.f) * cos;
      const gap = along - (last.reach ?? last.width);
      if (Math.abs(up) < size * 0.1 && gap > -size * 0.25 && gap < size * 0.6) {
        if (!/\s$/.test(last.str)) last.str += ' ';
        // (how far the line reaches with it: its width only grows once a word follows)
        last.reach = Math.max(last.reach ?? last.width, along + (item.width || 0));
      }
      return;
    }
    const [a, b, c, d, e, f] = item.transform;
    // Mirrored text can't be retyped in place
    if (a * d - b * c <= 0) return;
    // the font's height: across the baseline — not along the letters'
    // uprights, which a page that slants them (Chromium's italic when the
    // font has none: a sheared matrix) makes 3% longer: changed, such
    // words were written 3% larger and wider than the ones beside them
    const size = Math.hypot(a, b) > 0 ? (a * d - b * c) / Math.hypot(a, b) : Math.hypot(c, d);
    if (!(size > 0)) return;
    const angle = Math.atan2(b, a); // its baseline's direction, in the PDF
    // Slanted by the page itself (Chromium's italic when the font has no
    // italic of its own: the upright letters, sheared): italic words all
    // the same — read as upright, they were written back upright
    const slant = (a * c + b * d) / ((Math.hypot(a, b) || 1) * size) > 0.1;
    const width = item.width || size * item.str.length * 0.5;
    const last = lines[lines.length - 1];
    const ink = item.ink || inkAt(e, f);
    if (last && last.fontName === item.fontName && Math.abs(last.size - size) < size * 0.02 && Math.abs(last.angle - angle) < 0.01
      && !!last.slant === slant && !(ink && last.ink && !sameInk(ink, last.ink))) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const dx = e - last.e;
      const dy = f - last.f;
      const along = dx * cos + dy * sin;
      const up = -dx * sin + dy * cos;
      const gap = along - (last.reach ?? last.width);
      // (not over a table's upright rule: "A-100" and "Widget" in cells
      // side by side, 6pt apart, were one line — and changed, its patch
      // covered the rule between them)
      const walled = !angle && walls?.length && gap > 0.5 && walls.some(wl => wl.x > last.e + (last.reach ?? last.width) - 0.5 && wl.x < e + 0.5 && wl.y0 < f + size * 0.5 && wl.y1 > f);
      if (!walled && Math.abs(up) < size * 0.1 && gap > -size * 0.25 && gap < size * 0.6) {
        delete last.reach;
        const spaced = /\s$/.test(last.str) || /^\s/.test(item.str);
        last.str += (gap > size * 0.15 && !spaced ? ' ' : '') + item.str;
        last.width = Math.max(last.width, along + width);
        if (ink) last.ink = ink;
        last.pad = [last.pad?.[0] || 0, item.pad?.[1] || 0];
        return;
      }
    }
    lines.push({ i, str: item.str, e, f, size, angle, width, fontName: item.fontName, ink, pad: item.pad, slant, tracked: item.tracked });
  });
  lines.forEach((l) => { l.str = l.str.trimEnd(); });
  // A line an upright rule goes through (pdf.js hands the words of two
  // narrow cells over as one piece: "A-100 Widget") is parted there, at
  // the space before the run of text that starts past the rule
  const cells = (l) => {
    if (l.angle || !runs?.length || !/\S\s+\S/.test(l.str)) return [l];
    const on = runs.filter(r => Math.abs(r.y - l.f) < 0.5 && r.x > l.e - 1 && r.x < l.e + l.width);
    let wall = (walls || []).filter(wl => wl.x > l.e + 1 && wl.x < l.e + l.width - 1 && wl.y0 < l.f + l.size * 0.5 && wl.y1 > l.f).sort((p, q) => p.x - q.x)[0];
    // (or a gap of a tab's width between two of its runs — a list's
    // number and its words, "1." and "Finish the…": written back with one
    // space between them, the words stood 14pt to the left)
    if (!wall) {
      const along = on.filter(r => (r.t || '').trim() && r.x1 !== undefined).sort((p, q) => p.x - q.x);
      for (let k = 1; k < along.length && !wall; k++) {
        const gap = along[k].x - Math.max(...along.slice(0, k).map(r => r.x1));
        // (over half an em too, where neither run has a space of its own
        // at the gap — two boxes set side by side: a recipe's "225 g" at
        // the right of its column and "caster sugar" after it, 0.7em on.
        // One line, its amount changed, the words after it moved and the
        // amounts no longer stood under one another.)
        const bare = !/\s$/.test(along[k - 1].t || '') && !/^\s/.test(along[k].t || '');
        if (gap > (bare ? 0.55 : 1.2) * l.size && gap < 12 * l.size) wall = { x: along[k].x - gap / 2 };
      }
    }
    // (or a tab's leader — a run of dots up to the amount or page number
    // at the line's end: "Design ......... 12,500.00" was one line, and
    // its amount moved when the words before the dots changed)
    let led = false;
    let marked = false;
    if (!wall) {
      const along = on.filter(r => (r.t || '').trim() && r.x1 !== undefined).sort((p, q) => p.x - q.x);
      for (let k = 0; k + 1 < along.length && !wall; k++) {
        if (/^[.…·_\-\s]{6,}$/.test(along[k].t) && /[.…·_-]{6}/.test(along[k].t) && !/^[.…·_\-\s]+$/.test(along[k + 1].t)) { wall = { x: along[k + 1].x - 0.05 }; led = true; }
      }
    }
    // (or a list's mark set as a run of its own — "(a)", "(ii)", "3.", a
    // judgment's "[3]", a clause's "1.1" —
    // and its words a tab on: one line with them, a justified entry wasn't
    // told as justified, and came back ragged, the tab a single space)
    if (!wall || !wall.y1) {
      const along = on.filter(r => (r.t || '').trim()).sort((p, q) => p.x - q.x);
      // (a mark starts its row: after words on its line — "Signed for the
      // board:" and then "O. Carter", written a word a run by an earlier
      // save — "O." is an initial; parted from the name, their underline
      // was no line's and stayed behind when they moved)
      const starts = !lines.some(o => o !== l && !o.angle && Math.abs(o.f - l.f) < 0.5 && o.e < l.e && l.e - (o.e + (o.reach ?? o.width)) < 1.2 * l.size);
      if (starts && along.length > 1 && (!wall || wall.x < along[1].x) && Math.abs(along[0].x - l.e) < 0.5 && /^(\(?([a-z]{1,4}|\d{1,3})[.)]|\[\d{1,3}\]|\d{1,2}(\.\d{1,2}){1,3}\.?)$/i.test(along[0].t.trim()) && along[1].x - along[0].x > 1.2 * l.size
        // (and more than a space after the mark's end, where its run says it: a
        // wide mark — "[2]" in 9pt — with its words one space on, a word a run
        // in a file this editor saved, was parted from them)
        && (along[0].x1 === undefined || along[1].x - along[0].x1 > 0.45 * l.size)) { wall = { x: along[1].x - 0.05 }; marked = true; }
    }
    if (!wall) return [l];
    const after = on.filter(r => r.x > wall.x && (r.t || '').trim()).sort((p, q) => p.x - q.x)[0];
    // (after a list's mark, the mark itself: not a space set as a run of its own)
    const before = on.filter(r => r.x < wall.x && (!marked || (r.t || '').trim())).sort((p, q) => q.x - p.x)[0];
    // (a mark whose run's width isn't known: about half an em a letter)
    const before0 = on.filter(r => r.x < wall.x).sort((p, q) => q.x - p.x)[0];
    if (marked && before0 && before0.x1 === undefined) before0.x1 = Math.min(wall.x - 0.1, before0.x + 0.5 * l.size * before0.t.trim().length);
    // (the mark itself, where spaces set one by one stand between it and its words)
    if (marked && before && before.x1 === undefined) before.x1 = Math.min(wall.x - 0.1, before.x + 0.5 * l.size * before.t.trim().length);
    if (!after || !before || !(before.x1 < wall.x + 0.5)) return [l];
    // (its first word's start: a letter the run can't name comes as a gap —
    // "Mr  ohn" for "Mr John")
    const head = after.t.trim().split(/\s+/)[0].slice(0, 4);
    const share = (wall.x - l.e) / l.width;
    let cut = -1;
    for (let k = 0; k < l.str.length; k++) {
      if (!(/\s/.test(l.str[k]) || (led && k > 0 && /[.…·_-]/.test(l.str[k - 1]))) || !l.str.slice(k).trimStart().startsWith(head)) continue;
      if (cut < 0 || Math.abs(k / l.str.length - share) < Math.abs(cut / l.str.length - share)) cut = k;
    }
    if (cut <= 0) return [l];
    const left = { ...l, str: l.str.slice(0, cut).trimEnd(), width: Math.max(0.1, before.x1 - l.e), pad: [l.pad?.[0] || 0, 0] };
    const right = { ...l, i: `${l.i}c`, str: l.str.slice(cut).trim(), e: after.x, width: Math.max(0.1, l.e + l.width - after.x), pad: [0, l.pad?.[1] || 0] };
    delete left.just;
    delete right.just;
    return [left, ...cells(right)];
  };
  return justified(lines.flatMap(cells), runs, walls);
}

// A justified line set word by word (Chromium's narrow columns: every
// space stretched, to over 0.6em, so each word came as a line of its own):
// three words or more in a row on one baseline, in one font and ink, the
// gaps between them all the same (within an eighth) and under 2em, are one
// line. A column's gutter is another width than the spaces either side of
// it, and parts the lines there. Two words alone tell nothing, and stay.
function justified(lines, runs, walls) {
  const out = [];
  let run = [];
  const gapTo = (a, b) => b.e - (a.e + a.width);
  // (two words of one run of the page's text, however far apart: a word
  // processor spreads a justified paragraph's line that ends in a line
  // break — "Mr John Smith and Ms Olivia Carter" over an address — right
  // across the column, one run with the same big move at every space.
  // Each word was a piece of its own: a name replaced over them went
  // into the first, narrowed and set small, the old run left in the file
  // under its cover.)
  const oneRun = (a, b) => !!runs && runs.some(r => Math.abs(r.y - a.f) < 0.5 && r.x1 !== undefined && r.x <= a.e + 0.5 && r.x1 >= b.e + b.width - 0.5);
  // (or two words this editor wrote with its mark — a word spacing on a
  // run of one word: a line it spread right across the column on an
  // earlier save, a word a run. Read back a piece a word, "In the very
  // High Court of Justice" less its "very" kept a hole where it stood.)
  const markOf = (a) => !!runs && runs.some(r => Math.abs(r.y - a.f) < 0.5 && Math.abs(r.x - a.e) < 0.5 && r.tw > 0.02 * a.size && !/\s/.test((r.t || '').trim()));
  // (single words only: a whole line of a narrow column, its first word
  // marked, and the line beside it in the next column are no one line)
  const sameLine = (a, b) => oneRun(a, b) || (markOf(a) && markOf(b) && !/\s/.test(a.str.trim()) && !/\s/.test(b.str.trim()));
  const close = () => {
    // (not a row of figures: a table's cells, each at the right of its
    // column and a cell's padding apart — "1", "£3,200.00", "20%",
    // "£3,200.00" — are as evenly set as a justified line's words; joined,
    // a price made longer pushed the amounts after it out of their columns)
    const figures = run.filter(l => /^[\d£$€¥.,%()+\-–−:/×x]+$/.test(l.str.trim())).length;
    if (run.length >= 3 && figures * 2 < run.length) {
      const first = run[0];
      const last = run[run.length - 1];
      // (`just`: its words' own widths and the gaps between them — changed,
      // it's spread out to its width again)
      out.push({ ...first, str: run.map(l => l.str).join(' '), width: last.e + last.width - first.e, pad: [first.pad?.[0] || 0, last.pad?.[1] || 0], just: { words: run.reduce((n, l) => n + l.width, 0), gaps: run.length - 1, ...(run.some((l, k) => k > 0 && gapTo(run[k - 1], l) >= 2 * l.size) ? { hard: true } : null) } });
    } else out.push(...run);
    run = [];
  };
  lines.forEach((l) => {
    const last = run[run.length - 1];
    const fits = last && !l.angle && !last.angle && l.fontName === last.fontName && Math.abs(l.size - last.size) < l.size * 0.02 && Math.abs(l.f - last.f) < l.size * 0.1
      && !!l.slant === !!last.slant && (!l.ink || !last.ink || (Math.abs(l.ink[0] - last.ink[0]) + Math.abs(l.ink[1] - last.ink[1]) + Math.abs(l.ink[2] - last.ink[2]) < 12));
    const gap = fits ? gapTo(last, l) : 0;
    // (pieces of several words set evenly and wide apart are boxes in a
    // row — "Serves 8–10", "Prep 20 min", "Bake 45–50 min" — and joined
    // as a "justified line" they lost their gaps when changed, then were
    // spread out word by word)
    // (a piece of several words in a justified line has spaces as wide as
    // the gaps around it — the page gave it whole because they're small)
    const wide = fits && gap > 0.15 * l.size && (gap < (/\s/.test(l.str.trim()) || /\s/.test(last.str.trim()) ? 0.6 : 2) * l.size || (gap < 40 * l.size && sameLine(last, l)));
    const even = wide && (run.length < 2 || Math.abs(gap - gapTo(run[run.length - 2], last)) < 0.125 * gap);
    if (!even) {
      // (the word before may start a new run with this one: its gap to it
      // is what the next ones must match)
      const carry = wide && run.length === 2 ? run.pop() : null;
      close();
      if (carry) run.push(carry);
    }
    run.push(l);
  });
  close();
  // Two words alone, set wide apart, that start and end where another line
  // of their font does (the column's own edges): a justified line of two
  // words — "new        information" between two full lines
  // (a line of three words or more, within three lines of them: a table's
  // "Widget" and its "2" ended where a sentence far up the page did)
  // (how far apart the page set a line's letters, in ems: the middle gap
  // between its runs of one letter, or its run's character spacing)
  const spacedOf = (l) => {
    if (!runs || l.angle) return 0;
    if (l.spaced !== undefined) return l.spaced;
    const on = runs.filter(r => Math.abs(r.y - l.f) < 0.5 && r.x > l.e - 0.5 && r.x < l.e + l.width - 0.5 && r.x1 !== undefined).sort((p, q) => p.x - q.x);
    const one = (r) => [...(r.t || '')].length === 1 && /\S/.test(r.t);
    const tc = on.find(r => (r.t || '').trim())?.tc;
    const gaps = [];
    for (let k = 1; k < on.length; k++) if (one(on[k]) && one(on[k - 1])) gaps.push(on[k].x - on[k - 1].x1);
    gaps.sort((p, q) => p - q);
    l.spaced = tc > 0.008 * l.size ? tc / l.size : gaps.length >= (/^\S \S$/.test(l.str.trim()) ? 1 : 2) && on.filter(r => (r.t || '').trim()).every(one) ? gaps[gaps.length >> 1] / l.size : 0;
    return l.spaced;
  };
  const edges = out.filter(l => !l.angle && l.str.trim().split(/\s+/).length >= 3).map(l => [l.fontName, l.e, l.e + l.width, l.f]);
  // (words of letter-spaced print — a heading, "ANNUAL REVIEW" at 0.3em,
  // a spaced line of several: the gap between two is a space and two
  // letter-spacings, over the 0.6em that joins words. Pieces, the second
  // took a mark of its own — flush right — and grew leftwards over the
  // first.)
  for (let i = 0; i + 1 < out.length;) {
    const a = out[i];
    const b = out[i + 1];
    const near = !a.angle && !b.angle && a.fontName === b.fontName && Math.abs(a.size - b.size) < a.size * 0.02 && Math.abs(a.f - b.f) < a.size * 0.1
      && !!a.slant === !!b.slant && !a.just && !b.just && gapTo(a, b) > 0.15 * a.size
      && (!a.ink || !b.ink || (Math.abs(a.ink[0] - b.ink[0]) + Math.abs(a.ink[1] - b.ink[1]) + Math.abs(a.ink[2] - b.ink[2]) < 12));
    // (not over a table's upright rule: two heading cells' spaced words,
    // one made longer up to the rule and saved, were one line on the next
    // open)
    const walled = !!walls?.length && walls.some(wl => wl.x > a.e + a.width - 0.5 && wl.x < b.e + 0.5 && wl.y0 < a.f + a.size * 0.5 && wl.y1 > a.f);
    if (near && !walled && spacedOf(a) >= 0.1 && Math.abs(spacedOf(a) - spacedOf(b)) < 0.02 && gapTo(a, b) < (0.6 + 2 * spacedOf(a)) * a.size) {
      // (a word of two letters comes as "I S")
      const two = (t) => (/^\S \S$/.test(t.trim()) ? t.trim().replace(' ', '') : t);
      out.splice(i, 2, { ...a, str: `${two(a.str)} ${two(b.str)}`, width: b.e + b.width - a.e, pad: [a.pad?.[0] || 0, b.pad?.[1] || 0], spaced: a.spaced });
    } else i++;
  }
  const done = [];
  for (let i = 0; i < out.length; i++) {
    const a = out[i];
    const b = out[i + 1];
    const pair = b && !a.angle && !b.angle && a.fontName === b.fontName && Math.abs(a.size - b.size) < a.size * 0.02 && Math.abs(a.f - b.f) < a.size * 0.1
      && !!a.slant === !!b.slant && gapTo(a, b) > 0.6 * a.size && gapTo(a, b) < 12 * a.size;
    if (pair && oneRun(a, b)) {
      done.push({ ...a, str: `${a.str} ${b.str}`, width: b.e + b.width - a.e, pad: [a.pad?.[0] || 0, b.pad?.[1] || 0], just: { words: a.width + b.width, gaps: 1, ...(gapTo(a, b) >= 2 * a.size ? { hard: true } : null) } });
      i++;
    } else if (pair && edges.some(([font, x0, x1, y]) => font === a.fontName && Math.abs(y - a.f) > 0.5 && Math.abs(y - a.f) < 3.2 * a.size && Math.abs(x0 - a.e) < 1 && Math.abs(x1 - (b.e + b.width)) < 1.5 && x1 - x0 > (a.width + b.width) * 1.02)) {
      done.push({ ...a, str: `${a.str} ${b.str}`, width: b.e + b.width - a.e, pad: [a.pad?.[0] || 0, b.pad?.[1] || 0], just: { words: a.width + b.width, gaps: 1 } });
      i++;
    } else if (pair && sameLine(a, b)) {
      // (two words with the editor's mark and no column's edges to be told
      // by: a line it spread across — after the edges' rule: a narrow
      // column's "new      information" is no hard line)
      done.push({ ...a, str: `${a.str} ${b.str}`, width: b.e + b.width - a.e, pad: [a.pad?.[0] || 0, b.pad?.[1] || 0], just: { words: a.width + b.width, gaps: 1, ...(gapTo(a, b) >= 2 * a.size ? { hard: true } : null) } });
      i++;
    } else done.push(a);
  }
  return done;
}

function itemsOf(page, content, viewport, n, fonts, inks, runs, walls) {
  const items = [];
  linesOf(content, inks, runs, walls).forEach((item) => {
    const { i, e, f, size, angle } = item;
    const style = content.styles[item.fontName] || {};
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const ascent = style.ascent || 0.8;
    const descent = style.descent || -0.2;
    // The font as pdf.js read it (once per font): its own file and letters
    if (!(item.fontName in fonts)) {
      let font = null;
      try {
        if (page.commonObjs.has(item.fontName)) font = page.commonObjs.get(item.fontName);
      } catch {
        font = null;
      }
      fonts[item.fontName] = fontInfoOf(font, style.fontFamily);
    }
    const info = fonts[item.fontName];
    // A list's bullet from a symbol font (a private-use character: no
    // letter anyone could type) isn't a line to change: it opened as a box
    // with an empty square in it, was counted as text and stopped Tab
    // (where it stands is kept — `marks`: the words after it start an entry)
    if (/^[\uE000-\uF8FF\s]+$/u.test(item.str)) { if (item.str.trim()) (items.marks = items.marks || []).push({ x: e, y: f }); return; }
    // A space at the end isn't a word to change (nor room it takes)
    const trailing = item.str.length - item.str.replace(/\s+$/, '').length;
    item.str = item.str.slice(0, item.str.length - trailing);
    let width = Math.max(size * 0.1, item.width - trailing * (info?.spaceWidth || 0.278) * size);
    // (as far as its last run of letters reaches on the page, when that's
    // a little further than pdf.js says: its width for words this editor
    // wrote comes some 8% short — the piece after them no longer "ran on",
    // and their underline no longer fitted)
    if (runs && !angle) {
      let end = 0;
      runs.forEach((q) => {
        if (Math.abs(q.y - f) < 0.5 && q.x > e - 0.5 && q.x < e + width - 0.5 && q.x1 > end && !/\s$/.test(q.t)) end = q.x1;
      });
      if (end - e > width * 1.03 && end - e < width * 1.3) width = end - e;
    }
    // (and for a font this editor wrote on an earlier save — pdf-lib's
    // name, ending in a run of digits — by the font's own letters as the
    // browser measures them: a link of 115pt read as 98, so the words after
    // it no longer ran on from it, and were left behind when it moved)
    // (its last word, from where that starts: the font has no space of
    // its own to measure, and each word's start in the file is exact)
    if (runs && !angle && /-\d{3,}$/.test(info?.name || '') && typeof document !== 'undefined') {
      try {
        const face = `100px "${item.fontName}"`;
        let last = null;
        runs.forEach((q) => { if (Math.abs(q.y - f) < 0.5 && q.x > e - 0.5 && q.x < e + width - 0.5 && (q.t || '').trim() && (!last || q.x > last.x)) last = q; });
        const word = last ? last.t.trim() : '';
        if (word && !/\s/.test(word) && item.str.endsWith(word) && document.fonts.check(face)) {
          const ctx = (itemsOf.canvas || (itemsOf.canvas = document.createElement('canvas'))).getContext('2d');
          ctx.font = face;
          // (as narrow as the page sets it — `Tz`: at full width a narrowed
          // piece reached over the start of the next, which then no longer
          // ran on from it and stayed behind when it moved)
          // (with the run's letter-spacing, between its letters; and a piece
          // that is that one word is as wide as the word, however short
          // pdf.js has it — a bold "Olivia" on a letter-spaced page read
          // 10pt wide for 37: the name after it no longer ran on from it)
          const real = last.x + ((ctx.measureText(word).width / 100) * size + (last.tc || 0) * Math.max(0, [...word].length - 1)) * (last.h || 1) - e;
          if (real > width * 1.02 && (real < width * 1.3 || word === item.str.trim())) width = real;
          // (pdf.js counts the letter-spacing after a run's last letter in
          // its width; the page's own lines, as read, end at their last
          // letter: a spaced line came back a spacing longer each save)
          const tail = (last.tc || 0) * (last.h || 1);
          if (tail > 0 && width - real > 0.5 * tail && width - real < 1.5 * tail) width = real;
        }
        // (and its space: the font has none — as far as from one word's
        // end, as the browser measures the word, to where the next starts
        // in the file. By the usual 0.278em each word after a change stood
        // half a point further left.)
        // (over all its lines, the narrow end of them: a justified line's
        // gaps are stretched — by the first line met, a column's stretched
        // space was the font's, every line's words "took" a fifth more
        // room, and a paragraph made shorter took no words up)
        if (info && !(info.spaceWidth > 0) && (info.spaceGaps || (info.spaceGaps = [])).length < 300 && document.fonts.check(face)) {
          const along = runs.filter(q => Math.abs(q.y - f) < 0.5 && q.x > e - 0.5 && q.x < e + width - 0.5 && (q.t || '').trim() && !/\s/.test(q.t.trim())).sort((p, q) => p.x - q.x);
          const ctx = (itemsOf.canvas || (itemsOf.canvas = document.createElement('canvas'))).getContext('2d');
          ctx.font = face;
          for (let k = 1; k < along.length; k++) {
            // (a narrowed line's words and gaps are narrowed alike: its gap
            // as it'd be at full width — taken as it stands it passed for
            // the font's space, and every other line for justified)
            const h = along[k - 1].h || 1;
            // (less the run's own letter-spacing — a `Tc` after each of the
            // word's letters and after the space: counted in, a letter-spaced
            // page's space was a twelfth of an em too wide, every line "took"
            // 15pt more room than it has, and no word fitted back up)
            const spaced = (along[k - 1].tc || 0) * ([...along[k - 1].t.trim()].length + 1) * h;
            const gap = (along[k].x - along[k - 1].x - spaced - (ctx.measureText(along[k - 1].t.trim()).width / 100) * size * h) / (size * h);
            if (gap > 0.12 && gap < 0.5) info.spaceGaps.push(gap);
          }
          if (info.spaceGaps.length) {
            const sorted = info.spaceGaps.slice().sort((p, q) => p - q);
            info.spaceGuess = sorted[Math.floor(sorted.length * 0.1)];
          }
        }
      } catch {
        // (as pdf.js said)
      }
    }
    // Its box's corners in the PDF: along the baseline, and up from it
    const at = (along, up) => viewport.convertToViewportPoint(e + along * cos - up * sin, f + along * sin + up * cos);
    const tl = at(0, ascent * size);
    const tr = at(width, ascent * size);
    const bl = at(0, descent * size);
    const br = at(width, descent * size);
    const xs = [tl[0], tr[0], bl[0], br[0]];
    const ys = [tl[1], tr[1], bl[1], br[1]];
    items.push({
      id: `${n}-${i}`,
      page: n - 1,
      str: item.str,
      // In PDF units, for writing
      pdf: { x: e, y: f, size, width, ascent, descent, angle },
      // (a piece parted from a longer run: the run's own reach, for the save)
      // (and its box: what covers its old words when it's moved — by its own
      // width, cut a little short, a sliver of its last letter showed)
      ...(item.pad && (item.pad[0] || item.pad[1]) ? {
        run: { x: e - item.pad[0], width: width + item.pad[0] + item.pad[1] },
        runBox: boxFor({ x: e - item.pad[0], y: f, size, width: width + item.pad[0] + item.pad[1], ascent, descent, angle }, { transform: viewport.transform, width: viewport.width, height: viewport.height }),
      } : null),
      // In % of the drawn page, for showing (turned about its top-left corner)
      box: {
        left: (tl[0] / viewport.width) * 100,
        top: (tl[1] / viewport.height) * 100,
        width: (Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) / viewport.width) * 100,
        height: (Math.hypot(bl[0] - tl[0], bl[1] - tl[1]) / viewport.height) * 100,
        turn: (Math.atan2(tr[1] - tl[1], tr[0] - tl[0]) * 180) / Math.PI,
        // Straight around it, for reading the colours behind it
        sample: {
          left: (Math.min(...xs) / viewport.width) * 100,
          top: (Math.min(...ys) / viewport.height) * 100,
          width: ((Math.max(...xs) - Math.min(...xs)) / viewport.width) * 100,
          height: ((Math.max(...ys) - Math.min(...ys)) / viewport.height) * 100,
        },
        fontSize: ((size * viewport.scale) / viewport.width) * 100, // in cqw
      },
      fontKey: item.fontName,
      font: item.slant ? { ...(info?.style || { base: 'Helvetica', bold: false }), italic: true } : info?.style || { base: 'Helvetica', bold: false, italic: false },
      ...(item.slant ? { slant: true } : null),
      ...(item.tracked ? { tracked: true } : null),
      // (letters set wider or narrower by the page — `Tz`: this editor's
      // own stand-ins, stretched to the original's width — keep that when
      // written again in their font: a bold phrase changed on a second
      // save came out a tenth narrower)
      ...(() => {
        const h = !angle && runs ? runs.find(q => q.h && Math.abs(q.y - f) < 0.5 && Math.abs(q.x - e) < 0.5)?.h : 0;
        return h && h > 0.7 && h < 1.3 ? { hscale: h } : null;
      })(),
      ...(item.just ? { just: { ...item.just, width } } : null),
    });
  });
  // A line the page gave whole is justified too when it starts and ends
  // where another line of its font does within three lines of it — both
  // of three words or more, their words not the same (a table's repeated
  // rows aren't a column's edges): changed, it's spread to its width again
  items.forEach((a) => {
    if (a.just || !a.pdf || a.pdf.angle || a.str.trim().split(/\s+/).length < 3) return;
    // (nor rows that differ by their figures alone — "Region 1 of the
    // north", "Region 2 of the north": as long as each other by their
    // words, not by a column's edges; made shorter, a cell's words were
    // spread out to its old width)
    const bare = (t) => t.replace(/\d+/g, '#');
    // (nor a line the page set in one go with its spaces as they are — one
    // run of text from its start to its end, no word spacing and no moves
    // between its letters (`adj`): a table's
    // descriptions, two of which are as long as each other by chance.
    // "Standing order Rent" less its last word was spread out to its old
    // width.)
    const whole = runs?.find(r => Math.abs(r.y - a.pdf.y) < 0.5 && Math.abs(r.x - a.pdf.x) < 0.5);
    // (or with a space left as it is — `loose`: a hair of kerning somewhere
    // in the run isn't a stretch; two lines of a table's cell ended 0.6pt
    // from each other and were spread to their old width when changed)
    if (whole && !whole.tw && (!whole.adj || whole.adj <= 2 || whole.loose) && whole.x1 !== undefined && Math.abs(whole.x1 - a.pdf.x - a.pdf.width) < 0.5 + 0.01 * a.pdf.width && /\S \S/.test(whole.t || '')) return;
    // (the PDF's own font and this editor's copy of it — named …-1234 — are
    // one typeface: a justified line left alone lost its neighbour when
    // the line under it was changed and saved, and came back ragged)
    const face = (q) => String(fonts?.[q.fontKey]?.name || q.fontKey).replace(/^[A-Z]{6}\+/, '').replace(/-\d{3,}$/, '');
    const copy = (q) => /-\d{3,}$/.test(fonts?.[q.fontKey]?.name || '');
    // (or two fonts of one name — a standard font, the page's and the one
    // this editor wrote a changed line in: "Helvetica" both)
    const named = (p, q) => !!fonts?.[p.fontKey]?.name && fonts[p.fontKey].name === fonts?.[q.fontKey]?.name;
    const flush = items.some(b => b !== a && b.pdf && !b.pdf.angle && (b.fontKey === a.fontKey || ((copy(a) || copy(b)) && face(a) === face(b)) || named(a, b)) && bare(b.str) !== bare(a.str) && b.str.trim().split(/\s+/).length >= 3
      && Math.abs(b.pdf.size - a.pdf.size) < 0.02 * a.pdf.size && Math.abs(b.pdf.y - a.pdf.y) > 0.5 && Math.abs(b.pdf.y - a.pdf.y) < 3.2 * a.pdf.size
      && Math.abs(b.pdf.x - a.pdf.x) < 1 && Math.abs(b.pdf.x + b.pdf.width - a.pdf.x - a.pdf.width) < 0.75);
    // (ending within three quarters of a point: at a point and a half two
    // lines of a ragged block of four passed for flush by chance — spread
    // to their old width once changed, and no longer re-broken as ragged)
    if (flush) a.just = { width: a.pdf.width, whole: true };
  });
  // A paragraph's first line, set in: justified when it's a row of its own
  // and ends where a row under it does, that row starting up to 3.5em
  // further left — a row may be several pieces (a bold run in it), which
  // the test above can't see. Written back with ordinary spaces, each of
  // its words stood 3pt further left than the one before.
  const flat = items.filter(q => q.pdf && !q.pdf.angle && q.pdf.width > 0).sort((p, q) => (Math.abs(p.pdf.y - q.pdf.y) > 0.5 ? q.pdf.y - p.pdf.y : p.pdf.x - q.pdf.x));
  const rows = [];
  flat.forEach((q) => {
    const row = rows[rows.length - 1];
    const last = row?.[row.length - 1];
    const gap = last ? q.pdf.x - (last.pdf.x + last.pdf.width) : 0;
    if (last && Math.abs(last.pdf.y - q.pdf.y) <= 0.5 && gap > -0.15 * q.pdf.size && gap < 0.75 * q.pdf.size) row.push(q);
    else rows.push([q]);
  });
  rows.forEach((row) => {
    const a = row[0];
    if (row.length !== 1 || a.just || a.str.trim().split(/\s+/).length < 5) return;
    const end = a.pdf.x + a.pdf.width;
    const under = rows.some((r) => {
      const l = r[r.length - 1];
      const dy = a.pdf.y - r[0].pdf.y;
      return r !== row && r[0].fontKey === a.fontKey && Math.abs(r[0].pdf.size - a.pdf.size) < 0.02 * a.pdf.size && dy > 0.9 * a.pdf.size && dy < 1.7 * a.pdf.size
        && Math.abs(l.pdf.x + l.pdf.width - end) < 1.5 && a.pdf.x - r[0].pdf.x > 1 && a.pdf.x - r[0].pdf.x < 3.5 * a.pdf.size
        && r.reduce((n, q) => n + q.str.trim().split(/\s+/).length, 0) >= 5;
    });
    if (under) a.just = { width: a.pdf.width, whole: true };
  });
  return items;
}

// Lines set flush right (a column of amounts, a date at the right margin):
// a line whose right end lines up with other lines' right ends more than
// its start does with their starts — or as much, when it's a number. Its
// new words keep that right end (shorter, they'd otherwise hang left of
// the column). Straight lines only.
const NUMBER_LIKE = /^[\s$€£¥+\-−(]*\d[\d\s.,:%/()\-−]*[A-Za-z$€£¥%]{0,3}$/;
// The pieces of each row of a page, left to right (two and more: a
// sentence's plain and bold words, a table's cells), and what lies between
// each two — a space, or nothing where one starts as the other ends. Kept
// per list of items (worked out on every draw while find is open).
// The baseline of the line each piece sits on: its own — or, raised or
// lowered beside the words it belongs to (the "st" of "1st", the 2 of
// "H2O": smaller, starting where the piece before it ends, its baseline
// within 0.6em of that one's), the line's; and so on along the line (the
// words after a superscript are on the line too). With their own
// baselines these were lines apart: nothing after a changed "since 1"
// moved along, and "1st March" wasn't found.
const BASES = new WeakMap();
function basesOf(items) {
  if (BASES.has(items)) return BASES.get(items);
  const out = new Map();
  const lines = items.filter(q => q.pdf && !q.added && !q.pdf.angle && q.pdf.width > 0).sort((a, b) => a.pdf.x - b.pdf.x);
  lines.forEach((q, i) => {
    let y = q.pdf.y;
    for (let k = i - 1; k >= 0; k--) {
      const b = lines[k];
      const em = Math.max(q.pdf.size, b.pdf.size);
      const gap = q.pdf.x - (b.pdf.x + b.pdf.width);
      if (gap <= -0.15 * em || gap >= 0.6 * em) continue;
      const by = out.get(b.id);
      // (the same line already, or one of the two is the small one beside the other)
      const small = Math.min(q.pdf.size, b.pdf.size) < 0.85 * em;
      if (Math.abs(by - q.pdf.y) <= 0.5 || (small && Math.abs(b.pdf.y - q.pdf.y) < 0.6 * em && Math.abs(by - q.pdf.y) < 0.75 * em)) { y = by; break; }
    }
    out.set(q.id, y);
  });
  BASES.set(items, out);
  return out;
}

const ROWS = new WeakMap();
function rowsOf(items) {
  if (ROWS.has(items)) return ROWS.get(items);
  const bases = basesOf(items);
  const base = (q) => bases.get(q.id) ?? q.pdf.y;
  const lines = items
    .filter(q => q.pdf && q.box && !q.added && !q.pdf.angle && q.pdf.width > 0 && (!q.picture || q.read))
    .sort((a, b) => (Math.abs(base(a) - base(b)) > 0.5 ? base(b) - base(a) : a.pdf.x - b.pdf.x));
  const rows = [];
  lines.forEach((q) => {
    const row = rows[rows.length - 1];
    const before = row?.items[row.items.length - 1];
    if (before && Math.abs(base(before) - base(q)) <= 0.5) {
      row.seps.push(q.pdf.x - (before.pdf.x + before.pdf.width) < 0.1 * Math.max(q.pdf.size, before.pdf.size) ? '' : ' ');
      row.items.push(q);
    } else rows.push({ items: [q], seps: [] });
  });
  const out = rows.filter(r => r.items.length > 1);
  ROWS.set(items, out);
  return out;
}

// Rows whose pieces aren't quite on one baseline — a form's label set a
// point or two higher than the figures beside it in their boxes ("Total
// for year" and "42,650.00"): the pieces within three tenths of the
// smaller's size of the first one's baseline, side by side (none over
// another), on two baselines and more. For find only: a phrase over them
// wasn't found at all.
const NEAR = new WeakMap();
function nearRows(items) {
  if (NEAR.has(items)) return NEAR.get(items);
  const bases = basesOf(items);
  const base = (q) => bases.get(q.id) ?? q.pdf.y;
  const lines = items
    .filter(q => q.pdf && q.box && !q.added && !q.pdf.angle && q.pdf.width > 0 && (!q.picture || q.read))
    .sort((a, b) => base(b) - base(a));
  const out = [];
  const used = new Set();
  lines.forEach((first) => {
    if (used.has(first)) return;
    const group = lines.filter(q => !used.has(q) && Math.abs(base(q) - base(first)) <= Math.max(0.5, 0.3 * Math.min(q.pdf.size, first.pdf.size)));
    group.forEach(q => used.add(q));
    if (group.length < 2 || group.every(q => Math.abs(base(q) - base(first)) <= 0.5)) return;
    group.sort((a, b) => a.pdf.x - b.pdf.x);
    if (group.some((q, k) => k && q.pdf.x < group[k - 1].pdf.x + group[k - 1].pdf.width - 0.5)) return;
    out.push({ items: group, seps: group.slice(1).map((q, k) => (q.pdf.x - (group[k].pdf.x + group[k].pdf.width) < 0.1 * Math.max(q.pdf.size, group[k].pdf.size) ? '' : ' ')), near: group.map(base) });
  });
  NEAR.set(items, out);
  return out;
}

// A table's row with a cell on two lines and the cells beside it set
// half-way down — a flight's number beside "London Heathrow (LHR)" /
// "Terminal 5", a label wrapped on two lines beside its value ("Total
// amount" / "payable" and "£549,871.20"): the two lines (one under the
// other, starting together, a line's depth apart) and the pieces whose
// baseline lies between theirs, read along — the two lines in their
// place, one after the other. For find only; `near` tells the two lines
// (0) from the pieces beside them (1): a phrase must take in both.
const TALL = new WeakMap();
function tallRows(items) {
  if (TALL.has(items)) return TALL.get(items);
  const bases = basesOf(items);
  const base = (q) => bases.get(q.id) ?? q.pdf.y;
  const lines = items.filter(q => q.pdf && q.box && !q.added && !q.pdf.angle && q.pdf.width > 0 && (!q.picture || q.read));
  const out = [];
  lines.forEach((A) => {
    const size = A.pdf.size;
    const B = lines
      .filter(q => q !== A && base(A) - base(q) > 0.7 * size && base(A) - base(q) < 1.9 * size && Math.abs(q.pdf.x - A.pdf.x) < size && q.pdf.size <= size * 1.05)
      .sort((x, y) => base(y) - base(x))[0];
    if (!B) return;
    const x0 = Math.min(A.pdf.x, B.pdf.x);
    const x1 = Math.max(A.pdf.x + A.pdf.width, B.pdf.x + B.pdf.width);
    const between = lines
      .filter(q => q !== A && q !== B && base(q) < base(A) - 0.15 * size && base(q) > base(B) + 0.15 * size && (q.pdf.x + q.pdf.width <= x0 + 0.5 || q.pdf.x >= x1 - 0.5));
    // (the pieces on one baseline, the one most of them stand on: a raised
    // mark after the second line's words is none of them)
    const on = (q) => between.filter(o => Math.abs(base(o) - base(q)) <= 0.5);
    const lead = between.slice().sort((x, y) => on(y).length - on(x).length || y.pdf.size - x.pdf.size)[0];
    const mids = (lead ? on(lead) : []).filter(q => q.pdf.size >= 0.75 * size).sort((x, y) => x.pdf.x - y.pdf.x);
    if (!mids.length || mids.length > 12) return;
    if (mids.some((q, k) => k && q.pdf.x < mids[k - 1].pdf.x + mids[k - 1].pdf.width - 0.5)) return;
    const row = [...mids.filter(q => q.pdf.x < x0), A, B, ...mids.filter(q => q.pdf.x >= x0)];
    out.push({ items: row, seps: row.slice(1).map(() => ' '), near: row.map(q => (q === A || q === B ? 0 : 1)) });
  });
  TALL.set(items, out);
  return out;
}

// Every line of the page as a row — one piece or several on a baseline —
// with the row under it (the nearest lower one of its size that lies
// under it sideways): what a phrase runs on to at a row's end.
const FLOWS = new WeakMap();
function flowsOf(items) {
  if (FLOWS.has(items)) return FLOWS.get(items);
  const multi = rowsOf(items);
  const inRow = new Set(multi.flatMap(r => r.items));
  const bases = basesOf(items);
  const rows = [...multi, ...items
    .filter(q => q.pdf && q.box && !q.added && !q.pdf.angle && q.pdf.width > 0 && (!q.picture || q.read) && !inRow.has(q))
    .map(q => ({ items: [q], seps: [] }))].map((r) => {
    const first = r.items[0];
    const last = r.items[r.items.length - 1];
    return { ...r, x0: first.pdf.x, x1: last.pdf.x + last.pdf.width, y: bases.get(first.id) ?? first.pdf.y, size: Math.max(...r.items.map(q => q.pdf.size)) };
  });
  rows.forEach((a) => {
    let b = null;
    rows.forEach((q) => {
      const down = a.y - q.y;
      if (q === a || !(down > a.size * 0.5 && down < a.size * 3.5) || Math.abs(q.size - a.size) > 0.02 * a.size || !(q.x0 < a.x1 && q.x1 > a.x0)) return;
      if (!b || q.y > b.y) b = q;
    });
    a.under = b;
  });
  FLOWS.set(items, rows);
  return rows;
}

// A row's parts, cut where its pieces stand far apart (over 1.5em: the
// next column on the same baseline), each with the part under it — an
// ingredient's amount and name ("225 g" + "unsalted butter,") over the
// name's second line ("softened"), beside a method's lines level with
// them: as one row with the next column's words, the phrase broke off
// there. Only the parts of rows that were cut, or whose part under was.
const PARTS = new WeakMap();
function partFlows(items) {
  if (PARTS.has(items)) return PARTS.get(items);
  const bases = basesOf(items);
  const segs = [];
  flowsOf(items).forEach((r) => {
    let from = 0;
    for (let k = 1; k <= r.items.length; k++) {
      const a = r.items[k - 1];
      const b = r.items[k];
      if (b && b.pdf.x - (a.pdf.x + a.pdf.width) <= 1.5 * Math.max(a.pdf.size, b.pdf.size)) continue;
      const part = r.items.slice(from, k);
      segs.push({ items: part, seps: r.seps.slice(from, k - 1), cut: from > 0 || k < r.items.length, x0: part[0].pdf.x, x1: a.pdf.x + a.pdf.width, y: bases.get(part[0].id) ?? part[0].pdf.y, size: Math.max(...part.map(q => q.pdf.size)) });
      from = k;
    }
  });
  const out = [];
  segs.forEach((a) => {
    let b = null;
    segs.forEach((q) => {
      const down = a.y - q.y;
      if (q === a || !(down > a.size * 0.5 && down < a.size * 3.5) || Math.abs(q.size - a.size) > 0.02 * a.size || !(q.x0 < a.x1 && q.x1 > a.x0)) return;
      if (!b || q.y > b.y) b = q;
    });
    if (b && (a.cut || b.cut)) out.push({ ...a, under: b });
  });
  PARTS.set(items, out);
  return out;
}

const LEADS = /^([.…·_-])\1{5,}/;
function markAligned(items, pageMid, walls = []) {
  const lines = items.filter(it => it.pdf && !it.picture && !it.added && Math.abs(it.pdf.angle || 0) < 0.01 && it.pdf.width > 0);
  // A tab's leader that is a piece of its own — a menu's dots after the
  // dish's name in bold, up to the price — and what stands right after it
  // are held by their right ends: the name made longer or shorter, the
  // dots are made up again (`reflow`) and the price stays where it is.
  // Pushed along as words that run on, the price left its column.
  lines.forEach((a) => {
    if (LEADS.test(a.str)) { a.align = 'right'; return; }
    const before = lines.find(b => b !== a && /([.…·_-])\1{5,}\s*$/.test(b.str) && Math.abs(b.pdf.y - a.pdf.y) <= 0.5 && Math.abs(a.pdf.x - b.pdf.x - b.pdf.width) < 0.6 * a.pdf.size);
    if (before && a.str.trim().split(/\s+/).length < 4) a.align = 'right';
  });
  lines.forEach((a) => {
    if (a.align) return;
    // (a piece that runs on from the one before it on its line — a
    // sentence after its bold word — is held by its start, wherever its
    // end lines up: grown leftwards, it was written over that word)
    const em = a.pdf.size;
    if (lines.some((b) => { const gap = a.pdf.x - (b.pdf.x + b.pdf.width); return b !== a && Math.abs(b.pdf.y - a.pdf.y) <= 0.5 && gap > -0.15 * em && gap < 0.6 * em; })) return;
    // (nor the words that go on after another piece in a justified row —
    // its spaces stretched, the gap is wider than a space: up to 1.6em on
    // from a piece of its size, where a piece of the row is justified.
    // "of 41 Queen Street, London (the" after a bold name ended at the
    // margin and was "flush right": the name before it was set tiny.)
    if (lines.some((b) => { const gap = a.pdf.x - (b.pdf.x + b.pdf.width); return b !== a && Math.abs(b.pdf.y - a.pdf.y) <= 0.5 && gap > -0.15 * em && gap < 1.6 * em && Math.abs(b.pdf.size - em) < 0.5 && lines.some(c => c.just && Math.abs(c.pdf.y - a.pdf.y) <= 0.5 && c.pdf.x <= b.pdf.x); })) return;
    // (nor one after a raised mark — a footnote's words after its number)
    if (lines.some((b) => { const gap = a.pdf.x - (b.pdf.x + b.pdf.width); return b !== a && b.pdf.size < 0.85 * em && b.pdf.y - a.pdf.y > 0.5 && b.pdf.y - a.pdf.y < 0.6 * em && gap > -0.15 * em && gap < 0.6 * em; })) return;
    // (nor a raised or lowered mark itself — the "st" of "1st")
    if (lines.some((b) => { const gap = a.pdf.x - (b.pdf.x + b.pdf.width); return b !== a && em < 0.85 * b.pdf.size && Math.abs(b.pdf.y - a.pdf.y) > 0.5 && Math.abs(b.pdf.y - a.pdf.y) < 0.6 * b.pdf.size && gap > -0.15 * b.pdf.size && gap < 0.4 * b.pdf.size; })) return;
    let lefts = 0;
    let near = 0;
    let rights = 0;
    let mids = 0;
    let twins = 0;
    // (a letter-spaced line is centred with the space after its last
    // letter, which its width as read leaves out: its middle is half of
    // that further right — spaced capitals, centred among centred lines,
    // were 1.5pt off them all and "flush right")
    const midOf = (q) => q.pdf.x + (q.pdf.width + (q.letter ? q.letter * q.pdf.size : 0)) / 2;
    const mid = midOf(a);
    const endOf = (q) => q.pdf.x + q.pdf.width + (q.letter ? q.letter * q.pdf.size : 0);
    lines.forEach((b) => {
      if (b === a) return;
      const sameL = Math.abs(b.pdf.x - a.pdf.x) < 0.75;
      // (a letter-spaced line ends a spacing past its last letter)
      const sameR = Math.abs(endOf(b) - endOf(a)) < 0.75;
      if (sameL) lefts++;
      if (sameR) rights++;
      // (a line of its own width, start to end: it says nothing of which
      // end the line is held by)
      if (sameL && sameR) twins++;
      if (Math.abs(midOf(b) - mid) < 0.75) {
        mids++;
        if (Math.abs(b.pdf.y - a.pdf.y) < 4 * Math.max(em, b.pdf.size)) near++;
      }
    });
    // (a justified line is flush both ways: held by its start, as a
    // paragraph's line is — in a newsletter's last column, whose right
    // edge more lines share than its left, they grew leftwards into the
    // gutter and weren't run on)
    if (a.just) return;
    // (nor a line of prose — six words or more: a justified paragraph's
    // first line, set in, shares its right end with the lines under it and
    // its start with none: it grew leftwards, out past the margin)
    // (it may still be centred — a certificate's "held at …, from 4 to 8
    // March 2024": no line starts or ends where it does, and its middle
    // is the page's or other lines'; held by its start, made longer it
    // ran off to the right among centred lines)
    // (prose: six words and more with a line of its paragraph over or
    // under it — a line's depth off, about as long, over the same stretch.
    // A payslip's "Payslip — pay date 28 March 2024" at the right margin,
    // alone, is no paragraph's line: held by its start, made longer it
    // was narrowed against the margin.)
    // (only a line that starts right of the page's middle is let off: a
    // bullet's line whose end met a table column's was held by it)
    const prose = a.str.trim().split(/\s+/).length >= 6 && (pageMid === undefined || a.pdf.x < pageMid || lines.some(b => b !== a && Math.abs(b.pdf.y - a.pdf.y) > 0.5 && Math.abs(b.pdf.y - a.pdf.y) < 1.8 * em
      && Math.abs(b.pdf.size - em) < 0.15 * em && b.pdf.width > 0.6 * a.pdf.width && b.pdf.x < a.pdf.x + a.pdf.width && b.pdf.x + b.pdf.width > a.pdf.x));
    // (centred among centred lines — two and more share its middle, one of
    // them close by, three of them, or the middle the page's — though one line somewhere
    // happens to end, or start, where it does: a judge's name under
    // "Before:" was "flush right" by one such line and grew leftwards)
    // (two centred lines as wide as each other — an invitation's venue
    // and its dress code — share both ends: not counted against it)
    // (only on the page's own middle: a column of amounts as wide as each
    // other share both ends and a middle too)
    const tw = pageMid !== undefined && Math.abs(mid - pageMid) < 1 ? 2 * twins : 0;
    const amid = mids >= 2 && mids > lefts + rights - tw && lefts + rights - tw <= 1 && (near || mids >= 3 || (pageMid !== undefined && Math.abs(mid - pageMid) < 1));
    // (not a line in a table's cell — an upright rule each side — that
    // starts at the cell's padding and whose middle isn't the cell's: a
    // heading cell's "UNIT COST", flush left, happened to have the page's
    // middle and a title's; made longer it grew both ways, small)
    const offCell = () => {
      if (!walls.length) return false;
      const cross = walls.filter(wl => wl.y0 < a.pdf.y + em * 0.5 && wl.y1 > a.pdf.y);
      const left = Math.max(-Infinity, ...cross.filter(wl => wl.x < a.pdf.x + 0.5).map(wl => wl.x));
      const right = Math.min(Infinity, ...cross.filter(wl => wl.x > a.pdf.x + a.pdf.width - 0.5).map(wl => wl.x));
      return Number.isFinite(left) && Number.isFinite(right) && Math.abs((left + right) / 2 - mid) > 2 && a.pdf.x - left < 1.5 * em;
    };
    if (amid && !offCell()) a.align = 'center';
    // (words whose right end one other line shares, starting about where
    // two and more lines start — a margin a padding's width off theirs:
    // one chance meeting. "Plain left" in a band at the left margin ended
    // where "Balance" under it does, was held by its right end and, made
    // longer, ran off the paper's left edge.)
    // (a long value in a column of right-held ones — an address under a
    // name and over a date, each ending where the others do and starting
    // somewhere else: no paragraph's lines. Six words made it "prose",
    // held by its start: made shorter it stood left of its column.)
    else if (prose && !lefts && rights >= 2 && (() => {
      const mates = lines.filter(b => b !== a && Math.abs(endOf(b) - endOf(a)) < 0.75 && Math.abs(b.pdf.y - a.pdf.y) < 4.5 * em && Math.abs(b.pdf.size - em) < 0.1 * em && b.str.trim().split(/\s+/).length < 6);
      return mates.length >= 2 && mates.every(b => Math.abs(b.pdf.x - a.pdf.x) > 2 && mates.every(o => o === b || Math.abs(o.pdf.x - b.pdf.x) > 2));
    })()) a.align = 'right';
    else if (!prose && rights && (rights > lefts || (rights === lefts && a.str.length <= 16 && NUMBER_LIKE.test(a.str)))
      && !(rights === 1 && !NUMBER_LIKE.test(a.str) && lines.filter(b => b !== a && Math.abs(b.pdf.x - a.pdf.x) < 2.5).length >= 2)) a.align = 'right';
    // Centred: its middle lines up with other lines' middles and neither
    // end does with theirs — or, on its own, with the page's middle
    // (one line's middle somewhere else on the page is chance: two, or one
    // close over or under it — a footnote whose middle met a table cell's
    // was "centred", and made long ran off the paper's left edge)
    else if (!lefts && !rights && (mids >= 2 || near || (pageMid !== undefined && Math.abs(mid - pageMid) < 1))) a.align = 'center';
    // (or with the middle of all there is on the page — a spreadsheet's
    // title over its grid, set to the left on the paper: a few words
    // alone on their row, set in two ems and more both sides of what's
    // under them. Held by its start, made longer it stood off-centre.)
    else if (!lefts && !rights && a.str.trim().split(/\s+/).length <= 5 && lines.length >= 6) {
      const x0 = Math.min(...lines.map(b => b.pdf.x));
      const x1 = Math.max(...lines.map(b => b.pdf.x + b.pdf.width));
      const alone = !lines.some(b => b !== a && Math.abs(b.pdf.y - a.pdf.y) < 0.6 * em);
      if (alone && Math.abs(mid - (x0 + x1) / 2) < 1 && a.pdf.x - x0 > 2 * em && x1 - a.pdf.x - a.pdf.width > 2 * em) a.align = 'center';
    }
  });
  // Centred in its cell: alone between two upright rules, its middle
  // half-way between them (within a point) and well in from both — a
  // table's heading over its column, with no other line's middle to go by.
  // Made longer it grew rightwards from its start, to the cell's side.
  if (walls.length) {
    lines.forEach((a) => {
      if (a.align || a.just || a.str.trim().split(/\s+/).length >= 6) return;
      const em = a.pdf.size;
      const cross = walls.filter(wl => wl.y0 < a.pdf.y + em * 0.5 && wl.y1 > a.pdf.y);
      const end = a.pdf.x + a.pdf.width;
      const left = Math.max(-Infinity, ...cross.filter(wl => wl.x < a.pdf.x + 0.5).map(wl => wl.x));
      const right = Math.min(Infinity, ...cross.filter(wl => wl.x > end - 0.5).map(wl => wl.x));
      if (!Number.isFinite(left) || !Number.isFinite(right)) return;
      if (Math.abs((left + right) / 2 - (a.pdf.x + end) / 2) > 1 || a.pdf.x - left < 0.8 * em) return;
      if (lines.some(b => b !== a && Math.abs(b.pdf.y - a.pdf.y) <= 0.5 && b.pdf.x > left && b.pdf.x < right)) return;
      a.align = 'center';
    });
  }
  // A number ending within 8pt of where a column of right-held lines ends
  // (a boxed total, set in from the amounts over it) is held by its right
  // end too: grown rightwards, "1,345.49" went through its box's side
  const ends = lines.filter(l => l.align === 'right').map(l => l.pdf.x + l.pdf.width);
  lines.forEach((a) => {
    if (a.align || a.str.length > 16 || !NUMBER_LIKE.test(a.str)) return;
    const end = a.pdf.x + a.pdf.width;
    const em = a.pdf.size;
    if (ends.filter(x => Math.abs(x - end) < 8).length < 2) return;
    if (lines.some((b) => { const gap = a.pdf.x - (b.pdf.x + b.pdf.width); return b !== a && Math.abs(b.pdf.y - a.pdf.y) <= 0.5 && gap > -0.15 * em && gap < 0.6 * em; })) return;
    a.align = 'right';
  });
  // A header's or footer's right-hand words ("Confidential" opposite the
  // report's name): the last piece on its row, well apart from the one
  // before it, ending as far from the page's right edge as the row's first
  // piece starts from its left — held by its right end. Nothing else ends
  // just there, and made longer it ran off the paper.
  // A figure set against the right side of its box (a payslip's net pay,
  // alone in a ruled box: no column of amounts ends where it does): an
  // upright rule within 1.2em of its right end and none as near its
  // start — held by its right end. "£3,178.06" made "£13,178.06" grew
  // rightwards into the box's side.
  if (walls.length) {
    lines.forEach((a) => {
      if (a.align || a.just || a.rowMid || a.str.length > 16 || !NUMBER_LIKE.test(a.str)) return;
      const em = a.pdf.size;
      const cross = walls.filter(wl => wl.y0 < a.pdf.y + em * 0.5 && wl.y1 > a.pdf.y);
      const end = a.pdf.x + a.pdf.width;
      const right = Math.min(Infinity, ...cross.filter(wl => wl.x > end - 0.5).map(wl => wl.x));
      const left = Math.max(-Infinity, ...cross.filter(wl => wl.x < a.pdf.x + 0.5).map(wl => wl.x));
      if (right - end > 1.2 * em || a.pdf.x - left < 3 * em) return;
      if (lines.some(b => b !== a && Math.abs(b.pdf.y - a.pdf.y) <= 0.5 && b.pdf.x < a.pdf.x && a.pdf.x - b.pdf.x - b.pdf.width < 0.6 * em)) return;
      a.align = 'right';
    });
  }
  // A centred row of several pieces — a paper's authors, each name with
  // its raised mark; a line with a bold word in it: its middle is the
  // page's, it starts well in from the margin, and nothing else starts
  // where it does. Its pieces are held as one (`rowMid`: the pushes move
  // each by what the pieces before it grew, less half of what the row
  // did) — a name made longer left the row standing off to one side.
  if (pageMid !== undefined) {
    const margin = Math.min(...lines.map(b => b.pdf.x));
    const seen = new Set();
    [...lines].sort((p, q) => p.pdf.x - q.pdf.x).forEach((a) => {
      if (seen.has(a)) return;
      const group = [a];
      let more = true;
      while (more) {
        more = false;
        const last = group[group.length - 1];
        const next = lines.filter(b => !group.includes(b) && !seen.has(b) && Math.abs(b.pdf.y - a.pdf.y) < 0.6 * Math.max(a.pdf.size, b.pdf.size)
          && b.pdf.x - last.pdf.x - last.pdf.width > -0.15 * a.pdf.size && b.pdf.x - last.pdf.x - last.pdf.width < 1.2 * a.pdf.size).sort((p, q) => p.pdf.x - q.pdf.x)[0];
        if (next) { group.push(next); more = true; }
      }
      group.forEach(b => seen.add(b));
      if (group.length < 2 || group.some(b => b.just || LEADS.test(b.str))) return;
      const x0 = group[0].pdf.x;
      const lastOf = group[group.length - 1];
      // (with the space after a letter-spaced row's last letter)
      const end = lastOf.pdf.x + lastOf.pdf.width + (lastOf.letter ? lastOf.letter * lastOf.pdf.size : 0);
      // (the page's widest line may be such a row — an invitation's line
      // of spaced capitals in two pieces — where three lines and more are
      // centred on its middle: it needn't be set in from the margin)
      const rowMiddle = (x0 + end) / 2;
      const among = lines.filter(b => !group.includes(b) && b.align === 'center' && Math.abs(b.pdf.x + (b.pdf.width + (b.letter ? b.letter * b.pdf.size : 0)) / 2 - rowMiddle) < 1).length >= 3;
      if (Math.abs(rowMiddle - pageMid) > 1.5 || (x0 - margin < 2 * a.pdf.size && !among)) return;
      if (lines.some(b => !group.includes(b) && Math.abs(b.pdf.x - x0) < 1)) return;
      if (group.reduce((n, b) => n + b.str.trim().split(/\s+/).length, 0) > 16) return;
      const id = group[0].id;
      group.forEach((b) => { delete b.align; b.rowMid = id; });
    });
  }
  // A row of several pieces set flush right — an invoice's "No." and its
  // number in bold, under the word INVOICE: it ends where two and more
  // right-held lines end, starts right of the page's middle, and nothing
  // else starts where it does. Held by its right end as one (`rowEnd`:
  // the pushes move each piece left by what it and the pieces after it
  // grew) — the number, made longer, ran out past the margin.
  if (pageMid !== undefined) {
    const seen = new Set();
    [...lines].sort((p, q) => p.pdf.x - q.pdf.x).forEach((a) => {
      if (seen.has(a) || a.rowMid) return;
      const group = [a];
      let more = true;
      while (more) {
        more = false;
        const last = group[group.length - 1];
        const next = lines.filter(b => !group.includes(b) && !seen.has(b) && !b.rowMid && Math.abs(b.pdf.y - a.pdf.y) < 0.6 * Math.max(a.pdf.size, b.pdf.size)
          && b.pdf.x - last.pdf.x - last.pdf.width > -0.15 * a.pdf.size && b.pdf.x - last.pdf.x - last.pdf.width < 0.6 * a.pdf.size).sort((p, q) => p.pdf.x - q.pdf.x)[0];
        if (next) { group.push(next); more = true; }
      }
      group.forEach(b => seen.add(b));
      if (group.length < 2 || group.some(b => b.just || LEADS.test(b.str))) return;
      const x0 = group[0].pdf.x;
      const end = group[group.length - 1].pdf.x + group[group.length - 1].pdf.width;
      if (x0 < pageMid || group.reduce((n, b) => n + b.str.trim().split(/\s+/).length, 0) > 8) return;
      if (lines.filter(b => !group.includes(b) && b.align === 'right' && Math.abs(b.pdf.x + b.pdf.width - end) < 0.75).length < 2) return;
      // (near it: a table's cell further down the page may start there by chance)
      if (lines.some(b => !group.includes(b) && Math.abs(b.pdf.x - x0) < 1 && Math.abs(b.pdf.y - a.pdf.y) < 4 * a.pdf.size)) return;
      const id = group[0].id;
      group.forEach((b) => { delete b.align; b.rowEnd = id; });
    });
  }

  if (pageMid !== undefined) {
    lines.forEach((a) => {
      if (a.align) return;
      const row = lines.filter(b => Math.abs(b.pdf.y - a.pdf.y) <= 0.5);
      // (alone on its row — a letter's date, a note at the right: right of
      // the page's middle and ending as far from the right edge as the
      // page's lines start from the left, with three or more of them
      // starting there. Held by its start, at the margin already, "Short"
      // made "A little longer" was narrowed and set small, the row empty
      // to its left.)
      if (row.length < 2) {
        if (a.str.trim().split(/\s+/).length >= 6 || a.pdf.x < pageMid) return;
        const margin = Math.min(...lines.map(b => b.pdf.x));
        if (lines.filter(b => Math.abs(b.pdf.x - margin) < 1).length < 3) return;
        // (a letter-spaced line ends a spacing past its last letter, to
        // the browser that set it flush right)
        if (Math.abs(2 * pageMid - (a.pdf.x + a.pdf.width + (a.letter ? a.letter * a.pdf.size : 0)) - margin) > 1.5) return;
        a.align = 'right';
        return;
      }
      const first = row.reduce((m, b) => (b.pdf.x < m.pdf.x ? b : m));
      const end = a.pdf.x + a.pdf.width;
      // (never a line of six words or more: the widest line of a block of
      // prose beside another block reaches furthest right on the page —
      // it grew leftwards into the gap between the two)
      if (a.str.trim().split(/\s+/).length >= 6) return;
      if (first === a || row.some(b => b !== a && b.pdf.x + b.pdf.width > a.pdf.x - 2 * a.pdf.size)) return;
      // (or ending where the page's words reach furthest right, or past
      // it: a header's "Draft 3" at a right tab stop set outside the
      // margin — held by its start it had no room at all, and its new
      // words went down the margin one under another)
      const reach = Math.max(0, ...lines.filter(b => b !== a).map(b => b.pdf.x + b.pdf.width));
      if (a.pdf.x < pageMid || (Math.abs(2 * pageMid - end - first.pdf.x) > 1.5 && end < reach - 1.5)) return;
      a.align = 'right';
    });
  }
}

// ── Pictures of text ──────────────────────────────────────────────────
// Some PDFs draw lines of text as pictures (Apple Mail prints an email's
// From / Subject / Date / To that way). Each short, wide picture on a page
// becomes an item too: tapped, its words are read (OCR) and can be changed
// like any text — it's covered whole, and the new words written on its line.

const applyM = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const compose = (a, b) => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

// Where each picture is drawn on the page, in the PDF's units
// The same walk also notes where each run of text starts and the colour
// it's filled with (`out.inks`): a line's ink exactly as the PDF has it,
// not guessed from the drawn page's pixels (small or thin print came out
// paler there, and a new line "matched" to it came out grey)
async function picturesOf(page, OPS) {
  const list = await page.getOperatorList();
  const out = [];
  const inks = [];
  out.inks = inks;
  const runs = [];
  out.runs = runs;
  // Thin rules drawn along the page (an underline under a link or under
  // underlined words is one: a filled bar or a stroked line, not part of
  // the text): where each is, how thick, and its colour
  const rules = [];
  const dots = [];
  out.rules = rules;
  const walls = [];
  out.walls = walls;
  const edges = []; // (an outlined box's top and bottom: the wrap's lines don't go through them)
  out.edges = edges;
  let stroke = [0, 0, 0];
  let lineW = 1;
  let dash = null; // (the dash pattern strokes are drawn with, if any)
  const dashed = [];
  const ruled = (op, box) => {
    if (!box || !OPS) return;
    const filled = op === OPS.fill || op === OPS.eoFill || op === OPS.fillStroke || op === OPS.eoFillStroke;
    const stroked = op === OPS.stroke || op === OPS.closeStroke;
    if (!filled && !stroked) return;
    if (Math.abs(ctm[1]) > 0.001 || Math.abs(ctm[2]) > 0.001) return;
    const a = applyM(ctm, box[0], box[1]);
    const b = applyM(ctm, box[2], box[3]);
    const x0 = Math.min(a[0], b[0]);
    const x1 = Math.max(a[0], b[0]);
    const thick = Math.abs(b[1] - a[1]) + (stroked ? lineW * Math.abs(ctm[3]) : 0);
    const colour = stroked ? stroke : fill;
    // (an upright rule — a table's cell border: a wall words don't cross)
    const across = x1 - x0 + (stroked ? lineW * Math.abs(ctm[0]) : 0);
    if (colour && across > 0 && across <= 2 && Math.abs(b[1] - a[1]) >= 3) {
      walls.push({ x: (x0 + x1) / 2, y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) });
      return;
    }
    // (a box drawn in outline — a form's field, a payslip's net pay box:
    // its two sides are walls too)
    if (stroked && !filled && colour && x1 - x0 >= 8 && Math.abs(b[1] - a[1]) >= 8) {
      const y0 = Math.min(a[1], b[1]);
      const y1 = Math.max(a[1], b[1]);
      walls.push({ x: x0, y0, y1 }, { x: x1, y0, y1 });
      edges.push({ x0, x1, y: y0 }, { x0, x1, y: y1 });
      return;
    }
    // (a leader drawn as one dashed stroke — ReportLab's `setDash`, a
    // form's dotted rule from a label to its value: a row of marks at the
    // dash's pitch, as a browser's dots are. A value made longer was
    // written over it, the dots showing between its words.)
    if (stroked && !filled && colour && dash && dash.length && dash[0] > 0 && Math.abs(b[1] - a[1]) < 0.01 && x1 - x0 >= 10 && lineW * Math.abs(ctm[3]) <= 2) {
      const sx = Math.abs(ctm[0]);
      const h = lineW * Math.abs(ctm[3]);
      dashed.push({ x0, x1, y: a[1] - h / 2, s: h, w: dash[0] * sx, pitch: (dash[0] + (dash[1] ?? dash[0])) * sx, ink: colour });
      return;
    }
    // (a dot of a dotted leader — a browser's dotted border: a row of tiny
    // filled squares)
    if (filled && !stroked && colour && x1 - x0 > 0.05 && x1 - x0 <= 1.6 && thick > 0.05 && thick <= 1.6) { dots.push({ x: x0, y: Math.min(a[1], b[1]), s: Math.max(x1 - x0, thick), ink: colour }); return; }
    if (!colour || thick <= 0 || x1 - x0 < 3) return;
    // (a taller filled box may be a highlight behind some words: `tall`)
    if (thick > 2 && (!filled || thick > 40)) return;
    // (not one in white: the paper's colour — a cover, this editor's own
    // from an earlier save; read as a "highlight" behind some of a line's
    // words, the line was no longer re-broken with its paragraph)
    if (thick > 2 && Array.isArray(colour) && colour.length >= 3 && colour.slice(0, 3).every(c => c >= (Math.max(...colour.slice(0, 3)) > 1 ? 247 : 0.97))) return;
    // (a filled bar in another colour drawn right over an earlier rule
    // hides it — this editor's cover over an underline whose words changed
    // on an earlier save: the rule under it isn't on the page any more, nor
    // is the cover a rule. Read again, the old underline was a second
    // "part" of its line, under the wrong words.)
    if (filled && !stroked) {
      const y = (a[1] + b[1]) / 2;
      const same = (p, q) => Array.isArray(p) && Array.isArray(q) && p.length === q.length && p.every((v, k) => Math.abs(v - q[k]) < (Math.max(...p, ...q) > 1 ? 3 : 0.012));
      const hidden = rules.filter(r => !same(r.ink, colour) && r.x0 >= x0 - 0.5 && r.x1 <= x1 + 0.5 && Math.abs(r.y - y) + r.h / 2 <= thick / 2 + 0.3);
      if (hidden.length) {
        hidden.forEach(r => rules.splice(rules.indexOf(r), 1));
        if (thick <= 2) return;
      }
    }
    rules.push({ x0, x1, y: (a[1] + b[1]) / 2, h: thick, ink: colour, ...(thick > 2 ? { tall: true } : null) });
  };
  let ctm = [1, 0, 0, 1, 0, 0];
  let fill = [0, 0, 0];
  let mode = 0; // text drawn (3, 7: invisible — a searchable scan's words)
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = tm;
  let leading = 0;
  let fontSize = 1;
  let charSpace = 0;
  let wordSpace = 0;
  let hScale = 1;
  const stack = [];
  const hex = (h) => (typeof h === 'string' && /^#[0-9a-f]{6}$/i.test(h) ? [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16)) : null);
  const moveTo = (x, y) => { tlm = compose(tlm, [1, 0, 0, 1, x, y]); tm = tlm; };
  // A run noted where it starts, then the text position moved past it (a
  // colour changed mid-line starts its words where the last ones ended)
  const shown = (glyphs) => {
    // (only a run with letters in it: one this editor blanked on an
    // earlier save — a move as long as its old words — still stood for
    // their colour there, and parted the new words at the old spots)
    // (its letters as they read; a glyph with no letter of its own counts one)
    const said = (Array.isArray(glyphs) ? glyphs : []).map(g => (!g || typeof g === 'number' ? '' : g.isSpace ? ' ' : (g.unicode ?? '?'))).join('');
    // (and how many letters it has, spaces apart: a line is parted between
    // two runs by counting them — a space isn't one, whether the font
    // calls it a space or not: Chromium's don't)
    const n = [...said].filter(ch => /\S/.test(ch)).length;
    // (`adj`: the largest move between its letters, in thousandths — a
    // word processor justifies a line that way, in one run)
    const adj = Math.max(0, ...(Array.isArray(glyphs) ? glyphs : []).filter(g => typeof g === 'number').map(g => Math.abs(g)));
    // (`js`: every space of it widened by the same move — a word
    // processor's justified line, told with no neighbour to go by: a
    // paragraph of two lines has one justified line and its last)
    let js = false;
    let js1 = false;
    let loose = false;
    // (a little is enough — a line stretched by a twenty-fifth of an em a
    // space: an abstract's second line came back ragged)
    if (adj > 2 && Array.isArray(glyphs)) {
      const moves = [];
      glyphs.forEach((g, k) => {
        // (by what it reads as: a subset's letter at code 32 "is a space" to pdf.js)
        if (!g || typeof g === 'number' || !(g.unicode === ' ' || (g.isSpace && !g.unicode))) return;
        let t = 0;
        for (let q = k - 1; q >= 0 && typeof glyphs[q] === 'number'; q--) t += glyphs[q];
        for (let q = k + 1; q < glyphs.length && typeof glyphs[q] === 'number'; q++) t += glyphs[q];
        moves.push(t);
      });
      if (moves.length >= 3) {
        const lo = Math.min(...moves);
        const hi = Math.max(...moves);
        js = hi < -8 && hi - lo < 0.15 * -hi + 3;
        // (or a hair, at five spaces and more and all alike: a line that
        // nearly filled its measure as it was — changed, it alone came back
        // ragged in the middle of a justified paragraph)
        if (!js && moves.length >= 5 && hi <= -3 && hi - lo <= 2) js = true;
      }
      // (one or two spaces, each moved: enough beside a justified piece)
      // (or more of them, each widened by whatever: a heading run into its
      // paragraph, "1.  Minutes of the last meeting." with its two spaces
      // after the number — its letters were stretched to the old width)
      if (moves.length) js1 = Math.max(...moves) < -8;
      if (moves.length >= 2) loose = Math.max(...moves) > -0.5;
    }
    if (mode !== 3 && mode !== 7 && said) {
      const m = compose(ctm, tm);
      // (every run with what it says, spaces too: letter-spaced words are
      // read back from them)
      runs.push({ x: m[4], y: m[5], t: said, at: runs.length, ...(Math.abs(hScale - 1) > 0.005 ? { h: hScale } : null), ...(wordSpace > 0.01 ? { tw: wordSpace } : null), ...(charSpace > 0.01 ? { tc: charSpace } : null), ...(js1 ? { js1 } : null), ...(loose ? { loose } : null), ...(adj > 0.5 ? { adj } : null), ...(js ? { js } : null) });
      // (`lead`: the spaces it starts with — its first letter is that far in)
      if (fill && n) inks.push({ x: m[4], y: m[5], ink: fill, n, lead: said.length - said.trimStart().length });
    }
    let tx = 0;
    (Array.isArray(glyphs) ? glyphs : []).forEach((g) => {
      if (typeof g === 'number') tx -= (g / 1000) * fontSize * hScale;
      else if (g) tx += (((g.width || 0) / 1000) * fontSize + charSpace + (g.isSpace ? wordSpace : 0)) * hScale;
    });
    if (tx) tm = compose(tm, [1, 0, 0, 1, tx, 0]);
    // (where it ends, as its letters' widths add up)
    const last = runs[runs.length - 1];
    if (last && last.x1 === undefined && mode !== 3 && mode !== 7 && said) last.x1 = compose(ctm, tm)[4];
  };
  list.fnArray.forEach((fn, i) => {
    const args = list.argsArray[i];
    // (the text state goes with the rest: a piece's letter stretch, set
    // inside a saved state, was still on for every run after it)
    if (fn === OPS.save) stack.push({ ctm, fill, mode, stroke, lineW, hScale, charSpace, wordSpace, dash });
    else if (fn === OPS.restore) ({ ctm, fill, mode, stroke = stroke, lineW = lineW, hScale = hScale, charSpace = charSpace, wordSpace = wordSpace, dash = dash } = stack.pop() || { ctm, fill, mode });
    else if (fn === OPS.transform) ctm = compose(ctm, args);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push({ ctm, fill, mode }); if (args?.[0]) ctm = compose(ctm, args[0]); }
    else if (fn === OPS.paintFormXObjectEnd) ({ ctm, fill, mode } = stack.pop() || { ctm, fill, mode });
    else if (fn === OPS.setFillRGBColor) fill = hex(args?.[0]);
    else if (fn === OPS.setStrokeRGBColor) stroke = hex(args?.[0]);
    else if (fn === OPS.setStrokeColorN || fn === OPS.setStrokeColor) stroke = null;
    else if (fn === OPS.setLineWidth) lineW = args?.[0] ?? 1;
    else if (fn === OPS.setDash) dash = Array.isArray(args?.[0]) && args[0].length ? args[0].slice() : null;
    else if (fn === OPS.constructPath) ruled(args?.[0], args?.[2]);
    else if (fn === OPS.setFillColorN || fn === OPS.setFillColor) fill = null; // (a pattern: no one colour)
    else if (fn === OPS.setTextRenderingMode) mode = args?.[0] ?? 0;
    else if (fn === OPS.beginText) { tm = [1, 0, 0, 1, 0, 0]; tlm = tm; }
    else if (fn === OPS.setTextMatrix) { const a = args?.[0] || args; tm = [a[0], a[1], a[2], a[3], a[4], a[5]]; tlm = tm; }
    else if (fn === OPS.moveText) moveTo(args[0], args[1]);
    else if (fn === OPS.setLeadingMoveText) { leading = -args[1]; moveTo(args[0], args[1]); }
    else if (fn === OPS.setLeading) leading = args[0];
    else if (fn === OPS.nextLine) moveTo(0, -leading);
    else if (fn === OPS.setFont) fontSize = args?.[1] || fontSize;
    else if (fn === OPS.setCharSpacing) charSpace = args?.[0] || 0;
    else if (fn === OPS.setWordSpacing) wordSpace = args?.[0] || 0;
    else if (fn === OPS.setHScale) hScale = (args?.[0] ?? 100) / 100;
    else if (fn === OPS.showText || fn === OPS.showSpacedText) shown(args?.[0]);
    else if (fn === OPS.nextLineShowText) { moveTo(0, -leading); shown(args?.[0]); }
    else if (fn === OPS.nextLineSetSpacingShowText) { wordSpace = args?.[0] || 0; charSpace = args?.[1] || 0; moveTo(0, -leading); shown(args?.[2]); }
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
      const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => applyM(ctm, x, y));
      const xs = pts.map(p => p[0]);
      const ys = pts.map(p => p[1]);
      // Only pictures square to the page: straight, or turned a quarter or half
      // (a sideways picture on a page turned to show it upright reads fine)
      const square = (Math.abs(ctm[1]) < 1e-3 && Math.abs(ctm[2]) < 1e-3) || (Math.abs(ctm[0]) < 1e-3 && Math.abs(ctm[3]) < 1e-3);
      if (!square) return;
      // (and its own pixels per PDF unit, along its width as drawn: a small
      // one is read enlarged)
      const px = typeof args?.[1] === 'number' ? args[1] : args?.[0]?.width;
      const wide = Math.hypot(ctm[0], ctm[1]);
      out.push({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), dots: px > 0 && wide > 0 ? px / wide : 0 });
    }
  });
  // Rows of dots: a leader from a contents line's words to its page number
  out.leaders = [];
  dots.sort((p, q) => q.y - p.y || p.x - q.x);
  for (let i = 0; i < dots.length;) {
    let j = i;
    while (j + 1 < dots.length && Math.abs(dots[j + 1].y - dots[i].y) < 0.3 && dots[j + 1].x - dots[j].x < 5 && dots[j + 1].x > dots[j].x) j++;
    if (j - i >= 5) out.leaders.push({ x0: dots[i].x, x1: dots[j].x + dots[j].s, y: dots[i].y, s: dots[i].s, pitch: (dots[j].x - dots[i].x) / (j - i), ink: dots[i].ink });
    i = j + 1;
  }
  out.leaders.push(...dashed);
  return out;
}

// A text-like item's box on screen, from where it sits in the PDF
function boxFor(pdf, view) {
  const { x, y, size, width, ascent, descent, angle = 0 } = pdf;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const at = (along, up) => applyM(view.transform, x + along * cos - up * sin, y + along * sin + up * cos);
  const tl = at(0, ascent * size);
  const tr = at(width, ascent * size);
  const bl = at(0, descent * size);
  const scale = Math.hypot(view.transform[0], view.transform[1]);
  return {
    left: (tl[0] / view.width) * 100,
    top: (tl[1] / view.height) * 100,
    width: (Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) / view.width) * 100,
    height: (Math.hypot(bl[0] - tl[0], bl[1] - tl[1]) / view.height) * 100,
    turn: (Math.atan2(tr[1] - tl[1], tr[0] - tl[0]) * 180) / Math.PI,
    fontSize: ((size * scale) / view.width) * 100,
  };
}

// A new line's own look, set in the add text panel: { font ('sans' |
// 'serif' | 'mono'; none: like the text near it), bold, italic, size (pt),
// move: [right, up] in pt }. The line as it's then drawn: on screen and in
// the saved PDF alike (so they can't disagree). A font other than the
// nearby one's, or bold / italic it doesn't have, is a standard font.
const SIZE_MIN = 4;
const SIZE_MAX = 200;
function styled(item, style) {
  if (!style) return item;
  // One of the PDF's own lines takes a look too: its font, bold / italic
  // and colour, and (not a picture of text, covered whole where it is) its
  // size and place — `moved`: its old words are covered where they were,
  // the new ones drawn apart; `restyled`: in another font, so no longer
  // squeezed to the old words' room
  const own = !item.added;
  const place = !own || !item.picture;
  const pdf = { ...item.pdf };
  let moved = false;
  if (place && style.size > 0 && style.size !== pdf.size) {
    if (own) {
      const was = pdf.width;
      pdf.width *= style.size / pdf.size;
      moved = true;
      // (held by its right end or its middle: that stays where it was)
      const shift = item.align === 'right' ? was - pdf.width : item.align === 'center' ? (was - pdf.width) / 2 : 0;
      if (shift) { pdf.x += shift * Math.cos(pdf.angle || 0); pdf.y += shift * Math.sin(pdf.angle || 0); }
    }
    pdf.size = style.size;
  }
  const [right = 0, up = 0] = (place && style.move) || [];
  if (right || up) {
    moved = moved || own;
    const cos = Math.cos(pdf.angle || 0);
    const sin = Math.sin(pdf.angle || 0);
    pdf.x += right * cos - up * sin;
    pdf.y += right * sin + up * cos;
  }
  // "match": in the look of the line nearest it (taken when pressed)
  const like = style.match && !own ? style.like : null;
  if (like) {
    if (!(style.size > 0)) pdf.size = like.size;
    pdf.ascent = like.ascent;
    pdf.descent = like.descent;
  }
  let { font, fontKey } = like ? { font: like.font, fontKey: like.fontKey } : item;
  // (a font from the menu: a standard one, or one of ours with the
  // standard font closest to it as its stand-in)
  const picked = fontOf(style.font);
  const base = FONT_BASES[style.font] || picked?.base;
  // (the stand-in picked for the PDF's font stays through bold / italic)
  const face = picked?.file ? picked.key : (!base ? font.face : undefined);
  const bold = style.bold ?? !!font.bold;
  const italic = style.italic ?? !!font.italic;
  if (base || bold !== !!font.bold || italic !== !!font.italic) {
    font = { base: base || font.base, bold, italic, ...(face ? { face } : {}) };
    fontKey = null;
  }
  // (a line with no font of the PDF's — read off a picture or a scan, an
  // annotation's — is restyled by its stand-in changing)
  const restyled = own && (fontKey !== item.fontKey || font !== item.font);
  if (own && !moved && !restyled) return item;
  // (a justified piece pushed along its row still ends where it did: its
  // box is as much narrower — its outline reached past the margin)
  if (own && item.just && typeof style.shove === 'number' && style.shove > 0) pdf.width = Math.max(0.1, pdf.width - style.shove);
  // (`shoved`: moved along its line by the pieces before it, not by hand)
  return { ...item, pdf, font, fontKey, box: boxFor(pdf, item.view), ...(own ? { moved, restyled, ...(style.shove ? { shoved: style.shove } : null) } : {}) };
}
// How wide pdf-lib writes `text`: letter after letter. Its own measure of a
// standard font takes the font's kerning pairs off, but it writes the
// letters unkerned — words came out some 2% wider than reckoned (the
// space after a changed piece a third short, a link met the words after
// it, and another reader found no space there at all).
const drawnWidth = (font, text, size) => (font?.embedder?.font?.getXAxisKerningForPair
  ? [...text].reduce((n, ch) => n + font.widthOfTextAtSize(ch, size), 0)
  : font.widthOfTextAtSize(text, size));

// (empty parts dropped, so "nothing set" is null and compares equal)
function cleanStyle(style) {
  if (!style) return null;
  const out = {};
  if (style.font && style.font !== 'auto' && fontOf(style.font)) out.font = style.font;
  if (typeof style.bold === 'boolean') out.bold = style.bold;
  if (typeof style.italic === 'boolean') out.italic = style.italic;
  if (style.size > 0) out.size = Math.round(style.size * 2) / 2;
  if (Array.isArray(style.color)) out.color = style.color.slice(0, 3);
  if (style.underline) out.underline = true;
  if (style.strike) out.strike = true;
  if (style.mark) out.mark = true;
  if (style.match) {
    out.match = true;
    if (style.like) out.like = style.like;
  }
  if (style.move && (style.move[0] || style.move[1])) out.move = [Math.round(style.move[0] * 100) / 100, Math.round(style.move[1] * 100) / 100];
  return Object.keys(out).length ? out : null;
}
// A line's ink: the colour picked for it, else the one it was given (the
// nearby line's)
const inkOf = (colors, style) => style?.color || colors.ink;
// The add text panel's colours (and any other, from the picker)
const INKS = [
  ['Black', [0, 0, 0]],
  ['Grey', [107, 114, 128]],
  ['Red', [220, 38, 38]],
  ['Blue', [37, 99, 235]],
  ['Green', [22, 163, 74]],
  ['White', [255, 255, 255]],
];
// Underlined / struck through: a rule 0.06em thick, its top 0.1em under
// the baseline / its middle 0.28em over it — the same on screen (CSS) and
// in the saved PDF (a filled bar), in the line's ink
const RULE = 0.06;
const UNDER = 0.1;
const STRIKE = 0.28;
const ruleCss = (style) => (style?.underline || style?.strike ? {
  textDecorationLine: `${style.underline ? 'underline' : ''} ${style.strike ? 'line-through' : ''}`.trim(),
  textDecorationThickness: `${RULE}em`,
  textUnderlineOffset: `${UNDER}em`,
  textDecorationSkipInk: 'none',
} : null);
// Highlighted: the line's box filled in marker yellow, behind its words
const MARK = [255, 233, 92];
const sameInk = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const hexOf = (c) => `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`;
const sameStyle = (a, b) => JSON.stringify(cleanStyle(a)) === JSON.stringify(cleanStyle(b));

// A page's items in reading order: top to bottom, and along a row left to
// right (pictures, read lines and new lines were added at the end, so Tab
// jumped from the body back up to an email's header)
// The pages whose lines are drawn with them when a PDF opens (the rest
// follow once all is still)
const FIRST_LINE_PAGES = 3;

function byRows(items) {
  // Into rows first (a line within half a height of the row's last is on
  // it), then along each: compared pair by pair, three cells of a slightly
  // tilted table each "on the row" of the next had no one order
  const sorted = items.slice().sort((a, b) => (a.box?.top ?? 0) - (b.box?.top ?? 0));
  const rows = [];
  // (or on the row's baseline, whatever its height: small capitals after a
  // big one, a superscript, start higher or lower than the words they
  // stand among — by their tops "Small Caps Heading" read "S C H MALL APS
  // EADING", and Tab went through it in that order)
  const bases = basesOf(items);
  const onLine = (a, b) => bases.has(a.id) && bases.has(b.id) && Math.abs(bases.get(a.id) - bases.get(b.id)) <= 0.5;
  sorted.forEach((it) => {
    const row = rows[rows.length - 1];
    const first = row?.[row.length - 1].box || {};
    const box = it.box || {};
    if (row && row.some(r => onLine(r, it))) { row.push(it); return; }
    // (not one that lies under a line of the row: on a tilted, tightly set
    // table the next row's first cell came within reach of this row's
    // last, and so on down the page — the table read column by column)
    const under = row && row.some((r) => r.box && it.box && it.box.left < r.box.left + r.box.width && r.box.left < it.box.left + it.box.width);
    if (row && !under && Math.abs((box.top ?? 0) - (first.top ?? 0)) <= Math.min(box.height || 1, first.height || 1) * 0.5) row.push(it);
    else rows.push([it]);
  });
  return rows.flatMap(row => row.sort((a, b) => (a.box?.left ?? 0) - (b.box?.left ?? 0)));
}

// Two columns of print (a newsletter, a paper) are read one after the
// other, not row by row across both: copy text gave "left line ⇥ right
// line", and Tab / find's Enter hopped from column to column. Only where
// it's plainly print: a gutter no line of the block crosses, four lines or
// more each side, most of them four words or more and nearly as wide as
// their column (a form's labels and values, a table's cells and amounts,
// two address blocks are none of that: their rows stay rows), the two
// sides side by side and much alike in width. A page is taken block by
// block (parted by a line across the gutter — a heading — or a blank
// stretch), so a table under the columns keeps its rows. Kept per list of
// items: the page is drawn again on every key.
const ORDERS = new WeakMap();
function readingOrder(items) {
  let order = ORDERS.get(items);
  if (!order) { order = columnOrder(items); ORDERS.set(items, order); }
  return order;
}

function columnOrder(items) {
  const boxed = items.filter(it => it.box);
  if (boxed.length < 8 || boxed.some(it => Math.abs(it.box.turn || 0) > 5)) return byRows(items);
  return inColumns(boxed, 0).concat(items.filter(it => !it.box));
}

function inColumns(boxed, depth) {
  if (boxed.length < 7 || depth > 2) return byRows(boxed);
  const middle = (list) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)] || 0;
  const tall = middle(boxed.map(it => it.box.height));
  const wordy = (list) => middle(list.map(it => String(it.str || '').trim().split(/\s+/).length)) >= 4;
  const prose = (list, lines) => {
    const widths = list.map(it => it.box.width);
    return list.length >= lines && wordy(list) && middle(widths) >= Math.max(...widths) * 0.6;
  };
  const span = (list) => [Math.min(...list.map(it => it.box.top)), Math.max(...list.map(it => it.box.top + it.box.height))];
  const from = Math.min(...boxed.map(it => it.box.left));
  const to = Math.max(...boxed.map(it => it.box.left + it.box.width));
  let best = null;
  for (let x = from + (to - from) * 0.25; x <= from + (to - from) * 0.75; x += 1) {
    const crossing = (it) => it.box.left < x - 0.75 && it.box.left + it.box.width > x + 0.75;
    if (boxed.filter(crossing).length > boxed.length * 0.5) continue;
    // Blocks, top to bottom: parted by a line across the gutter (a block
    // of its own, with whatever stands on its row: a page number beside a
    // title) or a blank stretch over a line and a half tall
    const sorted = boxed.slice().sort((a, b) => a.box.top - b.box.top);
    const blocks = [];
    let bottom = -Infinity;
    let head = null;
    // (or a smaller blank stretch, over 0.6 of a line, when what stands
    // under it isn't the columns going on — a line on one side only, or a
    // short one: under three columns of a newsletter came "Contents", its
    // chapters and a table, and all of it was read as the left column's)
    const sideOf = (it) => (it.box.left + it.box.width / 2 < x ? 0 : 1);
    const widest = [0, 1].map(k => Math.max(0, ...boxed.filter(it => sideOf(it) === k).map(it => it.box.width)));
    const goesOn = (it) => {
      const row = sorted.filter(q => Math.abs(q.box.top - it.box.top) <= tall * 0.5);
      return [0, 1].every(k => row.some(q => sideOf(q) === k && q.box.width >= widest[k] * 0.6));
    };
    sorted.forEach((it) => {
      const onHead = head && it.box.top <= head.box.top + head.box.height * 0.5;
      const across = crossing(it);
      const gapped = it.box.top > bottom + tall * 1.5 || (it.box.top > bottom + tall * 0.6 && !goesOn(it));
      if (!onHead && (!blocks.length || across || head || gapped)) blocks.push([]);
      blocks[blocks.length - 1].push(it);
      bottom = Math.max(bottom, it.box.top + it.box.height);
      if (across) head = it;
      else if (!onHead) head = null;
    });
    let placed = 0;
    const plan = [];
    blocks.forEach((block) => {
      const left = block.filter(it => it.box.left + it.box.width / 2 < x);
      const right = block.filter(it => it.box.left + it.box.width / 2 >= x);
      const clear = left.length && right.length && !block.some(crossing);
      // (a column's short end — an article's last lines — with a full one
      // beside it)
      let columns = clear && ((prose(left, 4) && prose(right, 3)) || (prose(left, 3) && prose(right, 4)));
      if (columns) {
        const wl = middle(left.map(it => it.box.width));
        const wr = middle(right.map(it => it.box.width));
        const [lt, lb] = span(left);
        const [rt, rb] = span(right);
        columns = Math.min(wl, wr) >= Math.max(wl, wr) * 0.45
          && Math.min(lb, rb) - Math.max(lt, rt) >= Math.min(lb - lt, rb - rt) * 0.5;
      }
      if (columns) placed += block.length;
      plan.push(columns ? { left, right } : { block });
    });
    const mid = (from + to) / 2;
    if (placed && (!best || placed > best.placed || (placed === best.placed && Math.abs(x - mid) < Math.abs(best.x - mid)))) best = { placed, x, plan };
  }
  if (!best) return byRows(boxed);
  // (each side may hold columns of its own, three across — looked for only
  // in the gutter taken: for every one tried, four columns took a second)
  return best.plan.flatMap(b => (b.block ? byRows(b.block) : [...inColumns(b.left, depth + 1), ...inColumns(b.right, depth + 1)]));
}

// A picture's rectangle in % of the drawn page
// Which of a line's words a rule or a highlight lies under / behind: the
// first and last, counted along the line (`[first, last]`), or null. Where
// each letter stands is taken from the page's runs of text on the line (a
// run starts and ends where its words do), evenly between them.
function wordsUnder(it, r, runs) {
  const str = it.str || '';
  if (!/\S/.test(str) || !(it.pdf?.width > 0)) return null;
  const anchors = [[0, it.pdf.x], [str.length, it.pdf.x + it.pdf.width]];
  let cur = 0;
  (runs || []).filter(q => Math.abs(q.y - it.pdf.y) < 0.5 && q.x > it.pdf.x - 0.5 && q.x < it.pdf.x + it.pdf.width && q.x1 !== undefined && (q.t || '').trim())
    .sort((a, b) => a.x - b.x).forEach((q) => {
      const t = q.t.trim();
      const at = str.indexOf(t, cur);
      if (at < 0) return;
      const per = (q.x1 - q.x) / Math.max(1, q.t.length);
      anchors.push([at, q.x + per * (q.t.length - q.t.trimStart().length)], [at + t.length, q.x1 - per * (q.t.length - q.t.trimEnd().length)]);
      cur = at + t.length;
    });
  anchors.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const xAt = (c) => {
    let lo = anchors[0];
    let hi = anchors[anchors.length - 1];
    anchors.forEach((a) => { if (a[0] <= c) lo = a; });
    for (let k = anchors.length - 1; k >= 0; k--) if (anchors[k][0] >= c) hi = anchors[k];
    return hi[0] === lo[0] ? lo[1] : lo[1] + ((hi[1] - lo[1]) * (c - lo[0])) / (hi[0] - lo[0]);
  };
  let first = -1;
  let last = -1;
  let bare = false;
  let k = 0;
  for (const m of str.matchAll(/\S+/g)) {
    const x0 = xAt(m.index);
    const x1 = xAt(m.index + m[0].length);
    const shared = Math.min(x1, r.x1) - Math.max(x0, r.x0);
    if (shared > 0.5 * (x1 - x0)) {
      if (first < 0) first = k;
      last = k;
      // (stopping short of the comma or full stop its last word ends with)
      const marks = /[.,;:!?)\]»”’]+$/.exec(m[0]);
      bare = !!marks && r.x1 < (xAt(m.index + m[0].length - marks[0].length) + x1) / 2;
    }
    k++;
  }
  return first < 0 ? null : [first, last, bare];
}
// The same words in the line as it reads now: its old words matched to
// its new ones in order (the longest run of them both have); a word of the
// stretch that's gone or replaced is where the new words between its
// matched neighbours stand. `[first, last]` among the new words, or null.
function wordsNow(was, now, span) {
  if (!span) return null;
  const O = was.trim().split(/\s+/).filter(Boolean);
  const N = now.trim().split(/\s+/).filter(Boolean);
  if (!N.length || !O.length || O.length * N.length > 40000) return null;
  const d = Array.from({ length: O.length + 1 }, () => new Uint16Array(N.length + 1));
  for (let i = O.length - 1; i >= 0; i--) for (let j = N.length - 1; j >= 0; j--) d[i][j] = O[i] === N[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
  const to = new Array(O.length).fill(-1);
  for (let i = 0, j = 0; i < O.length && j < N.length;) {
    if (O[i] === N[j]) { to[i] = j; i++; j++; } else if (d[i + 1][j] >= d[i][j + 1]) i++; else j++;
  }
  const [a, b] = span;
  let first = to[a];
  if (first < 0) { first = 0; for (let i = a - 1; i >= 0; i--) if (to[i] >= 0) { first = to[i] + 1; break; } }
  let last = to[b];
  if (last < 0) { last = N.length - 1; for (let i = b + 1; i < O.length; i++) if (to[i] >= 0) { last = to[i] - 1; break; } }
  return last >= first ? [first, last] : null;
}
// (where words `first`…`last` of a text start and end, as letter counts)
function wordChars(text, span, bare = false) {
  const all = [...text.matchAll(/\S+/g)];
  const a = all[span[0]];
  const b = all[span[1]];
  if (!a || !b) return null;
  const marks = bare ? /[.,;:!?)\]»”’]+$/.exec(b[0]) : null;
  return [a.index, b.index + b[0].length - (marks && marks[0].length < b[0].length ? marks[0].length : 0)];
}
function rectFor(r, view) {
  const a = applyM(view.transform, r.x0, r.y1);
  const b = applyM(view.transform, r.x1, r.y0);
  return {
    left: (Math.min(a[0], b[0]) / view.width) * 100,
    top: (Math.min(a[1], b[1]) / view.height) * 100,
    width: (Math.abs(b[0] - a[0]) / view.width) * 100,
    height: (Math.abs(b[1] - a[1]) / view.height) * 100,
  };
}

// The pictures that look like a line of text, as items
function pictureItems(pictures, texts, view, n) {
  const items = [];
  // How the page shows: its scale, and the PDF point under a spot on screen
  const [a, b, c, d, e0, f0] = view.transform;
  const scale = Math.hypot(a, b);
  const det = a * d - b * c;
  const toPdf = (vx, vy) => [(d * (vx - e0) - c * (vy - f0)) / det, (-b * (vx - e0) + a * (vy - f0)) / det];
  pictures.forEach((r, k) => {
    const rect = rectFor(r, view);
    // Its size as it shows (a sideways picture on a turned page shows upright)
    const w = ((rect.width / 100) * view.width) / scale;
    const h = ((rect.height / 100) * view.height) / scale;
    // A line of text: short and wide (not a photo, a logo block or a rule)
    if (h < 2 || h > 60 || w < 6 || w / h < 1.6) return;
    // Real text already there: nothing to read
    if (texts.some(t => t.pdf.x >= r.x0 && t.pdf.x <= r.x1 && t.pdf.y >= r.y0 && t.pdf.y <= r.y1)) return;
    // Until it's read: a box over the whole picture, its baseline a fifth up
    // from its bottom as it shows, running left to right as it shows
    const left = (rect.left / 100) * view.width;
    const bottom = ((rect.top + rect.height) / 100) * view.height;
    const [x, y] = toPdf(left, bottom - h * scale * 0.2);
    const [x2, y2] = toPdf(left + 1, bottom - h * scale * 0.2);
    const pdf = { x, y, size: h * 0.8, width: w, ascent: 1, descent: -0.25, angle: Math.atan2(y2 - y, x2 - x) };
    items.push({
      id: `${n}-p${k}`,
      page: n - 1,
      str: '',
      picture: { ...r, rect },
      view,
      pdf,
      box: { ...boxFor(pdf, view), sample: rect },
      fontKey: null,
      font: { base: 'Helvetica', bold: false, italic: false },
    });
  });
  return items;
}

// ── Text in annotations ───────────────────────────────────────────────
// Words that sit on the page in an annotation, not in the page itself: a
// filled-in form field, or a text box added in Preview / iPhone Markup.
// pdf.js leaves them out of the page's text (a receipt's number and memo
// typed into its fields couldn't be tapped), but reads each one's lines,
// where they start in its box and their size. Each line becomes an item
// like any other; saved changed, the annotation is taken off the page and
// the new words written in its place.
const annotFont = (name = '') => ({
  base: /cour/i.test(name) ? 'Courier' : /ti(ro|mes)/i.test(name) ? 'Times' : 'Helvetica',
  bold: /bold|bd/i.test(name),
  italic: /ital|obl|it$/i.test(name),
});

function annotItems(annots, view, n) {
  const items = [];
  annots.forEach((a) => {
    const text = a.subtype === 'FreeText' || (a.subtype === 'Widget' && a.fieldType === 'Tx' && !a.hidden);
    // (hidden or not printed: not what the page shows)
    if (!text || (a.annotationFlags & 2) || !a.rect || !Array.isArray(a.textContent)) return;
    const lines = a.textContent.map(l => printable(String(l || ''))).filter(l => l.trim());
    if (!lines.length) return;
    const [x0, y0, x1, y1] = a.rect;
    const h = Math.abs(y1 - y0);
    // (a field sized to fit, 0: about as tall as its box allows)
    const size = a.defaultAppearanceData?.fontSize > 0 ? a.defaultAppearanceData.fontSize : Math.max(4, Math.min(h * 0.7, 12));
    const font = annotFont(a.defaultAppearanceData?.fontName);
    const [tx, ty] = Array.isArray(a.textPosition) ? a.textPosition : [2, h - size];
    const c = a.defaultAppearanceData?.fontColor;
    lines.forEach((line, k) => {
      const str = line.trimEnd();
      const x = Math.min(x0, x1) + tx;
      const y = Math.min(y0, y1) + ty - k * size * 1.15;
      const width = Math.max(size * 0.5, cssWidthEm(cssFont(font), str) * size);
      const pdf = { x, y, size, width, ascent: 0.8, descent: -0.2, angle: 0 };
      items.push({
        id: `${n}-a${a.id}-${k}`,
        page: n - 1,
        str,
        annot: { id: a.id, ink: c ? [c[0], c[1], c[2]] : null },
        view,
        pdf,
        box: { ...boxFor(pdf, view), sample: rectFor({ x0: x, y0: y - size * 0.2, x1: x + width, y1: y + size * 0.8 }, view) },
        fontKey: null,
        font,
      });
    });
  });
  return items;
}

// Takes an annotation (pdf.js's id, "12R") off a page; a form field's
// box takes its field with it (or, one of several boxes, just itself)
function dropAnnot(pdf, page, id, PDFRef) {
  const m = /^(\d+)R(\d*)$/.exec(id);
  if (!m) return false;
  const num = Number(m[1]);
  const gen = Number(m[2] || 0);
  const same = (ref) => ref instanceof PDFRef && ref.objectNumber === num && ref.generationNumber === gen;
  try {
    const form = pdf.getForm();
    const field = form.getFields().find(f => f.acroField.getWidgets().some(w => same(pdf.context.getObjectRef(w.dict))));
    if (field && field.acroField.getWidgets().length === 1) {
      form.removeField(field);
      return true;
    }
  } catch {
    // No form to speak of: just the annotation
  }
  const annots = page.node.Annots();
  if (!annots) return false;
  for (let k = 0; k < annots.size(); k++) {
    if (same(annots.get(k))) {
      annots.remove(k);
      return true;
    }
  }
  return false;
}

// The page's own line nearest a point (in the PDF's units): from the
// nearest point of each line, not just its start
function nearestLine(items, x, y, skip = null) {
  return items
    .filter(item => !item.picture && !item.added && item.id !== skip)
    .map((item) => {
      const { x: lx, y: ly, width, angle: la = 0, size: ls } = item.pdf;
      const cos = Math.cos(la);
      const sin = Math.sin(la);
      const along = Math.max(0, Math.min(width, (x - lx) * cos + (y - ly) * sin));
      const up = (y - ly) * cos - (x - lx) * sin - ls * 0.35; // from the middle of its letters
      return { item, far: Math.hypot((x - lx) * cos + (y - ly) * sin - along, up) };
    })
    .sort((p, q) => p.far - q.far)[0]?.item;
}

// The delete button over the line being changed (or last tapped): a small
// trash just above its start, popping in and out (the pop); it keeps its
// spot while it pops out. Pressing it keeps the keys in the line's box
// (desktop), so the line goes in one step, not saved first.
function LineDelete({ box, show, lineId, glide, onDelete, onCopy, onNext }) {
  const ref = useRef(null);
  const kept = useRef(box);
  if (box) kept.current = box;
  usePop(ref, !!show && !!box);
  const at = kept.current;
  // A line at the very top of its page: the buttons go under it (over it,
  // the page's edge cut them off). Measured when the line changes, not as
  // it's typed in.
  const spot = useRef(null);
  const [under, setUnder] = useState(false);
  useLayoutEffect(() => {
    const h = spot.current?.parentElement?.clientHeight;
    if (!h || !box) return;
    setUnder((box.top / 100) * h < 40);
  }, [box?.top, box?.left, show]); // eslint-disable-line react-hooks/exhaustive-deps
  // They glide with their line when an undo, a redo or a step in size puts
  // it elsewhere (they were at the new spot 450ms before the line): a
  // piece added on top, from the old spot's offset to none, as the line's
  // (`glide` counts those; another line picked, they pop there as before)
  const last = useRef(null);
  const seen = useRef(glide);
  const until = useRef(0);
  useLayoutEffect(() => {
    const el = spot.current;
    const prev = last.current;
    // (with the shift that puts them over or under the line: carried
    // across the 40px line by an undo, they jumped the 42px between)
    const now = el && box ? { id: lineId, x: el.offsetLeft, y: el.offsetTop + (under ? 6 : -el.offsetHeight - 6) } : null;
    last.current = now;
    if (glide !== seen.current) { seen.current = glide; until.current = performance.now() + 150; }
    if (!now || !prev || !canAnimate(el)) return;
    const dx = prev.x - now.x;
    const dy = prev.y - now.y;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    // (on to a line close by — the new one under it from Shift + Enter, its
    // copy — they glide too: they hopped the 10px down to it. A line picked
    // further off, they're just there)
    if (prev.id === now.id ? performance.now() > until.current : Math.hypot(dx, dy) > 120) return;
    const adds = typeof KeyframeEffect !== 'undefined' && 'composite' in KeyframeEffect.prototype;
    el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { ...MOTION, composite: adds ? 'add' : 'replace' });
  });
  return (
    <div
      ref={spot}
      className={`pdf-line-delete-spot ${under ? 'under' : ''}`}
      // (never past the page's right edge: a line starting there — a column
      // of amounts — had its copy button cut off)
      style={at ? { left: `min(${at.left}%, calc(100% - 104px))`, top: `${under ? at.top + (at.height || 0) : at.top}%` } : { display: 'none' }}
    >
      <div ref={ref} className="pdf-line-tools">
      <button
        type="button"
        className="btn btn-icon pdf-line-delete"
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => { e.stopPropagation(); if (e.detail) e.currentTarget.blur(); onDelete(); }}
        title="Delete this text"
        aria-label="Delete this text"
        tabIndex={show ? 0 : -1}
      >
        <Trash2 size={13} />
      </button>
      {/* (a copy of it, just under it) */}
      <button
        type="button"
        className="btn btn-icon pdf-line-delete pdf-line-copy"
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => { e.stopPropagation(); if (e.detail) e.currentTarget.blur(); onCopy(); }}
        title="Duplicate this text (Ctrl + D)"
        aria-label="Duplicate this text"
        tabIndex={show ? 0 : -1}
      >
        <CopyPlus size={13} />
      </button>
      {/* (a new line under it, to type in: Shift + Enter, for a phone) */}
      <button
        type="button"
        className="btn btn-icon pdf-line-delete pdf-line-copy"
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => { e.stopPropagation(); if (e.detail) e.currentTarget.blur(); onNext(); }}
        title="New line under this one (Shift + Enter)"
        aria-label="New line under this one"
        tabIndex={show ? 0 : -1}
      >
        <CornerDownLeft size={13} />
      </button>
      </div>
    </div>
  );
}

// The font menu (the instagram repo's import files menu): a button with the
// font's name and a chevron that turns over, and under it a card that pops
// in (the pop) holding every font, each written in itself (their files
// fetched as it opens). A tap picks one and shuts it; a tap anywhere else,
// or Escape, shuts it; the arrow keys go up and down it.
// Each name is shown in its font as a drawing of it (fontNames.js, made by
// scripts/font-names.mjs, fetched once add text opens): no font is loaded
// until one is picked (fetching and adding all 14 to the page restyled it,
// ~300ms on a slowed phone, just as the menu was reached for).
let namesLoad = null;
function FontMenu({ value, onPick, ready }) {
  const [open, setOpen] = useState(false);
  const [names, setNames] = useState(null);
  // The card laid out (still see-through) once add text has opened and all
  // is still: laid out with the panel, it made the panel's opening slow
  const [laid, setLaid] = useState(false);
  useEffect(() => {
    if (!ready || laid) return undefined;
    let off = false;
    whenStill().then(() => { if (!off) setLaid(true); });
    return () => { off = true; };
  }, [ready, laid]);
  // (opened before that: laid out first, then opened a frame on, so the
  // pop still runs from its start)
  // (counted from when the card is really in the page: on a busy page the
  // frames passed before it was, and it went in already open, with no pop)
  const [wanted, setWanted] = useState(false);
  const toggle = () => {
    if (open || laid) { setOpen(o => !o); return; }
    setLaid(true);
    setWanted(true);
  };
  useLayoutEffect(() => {
    if (!laid || !wanted) return undefined;
    void menuRef.current?.offsetWidth;
    const f = requestAnimationFrame(() => { setWanted(false); setOpen(true); });
    return () => cancelAnimationFrame(f);
  }, [laid, wanted]);
  useEffect(() => {
    if (!ready || names) return undefined;
    let off = false;
    namesLoad = namesLoad || import('../fontNames').then(m => m.default).catch(() => { namesLoad = null; return null; });
    namesLoad.then((n) => { if (!off && n) setNames(n); });
    return () => { off = true; };
  }, [ready, names]);
  const wrapRef = useRef(null);
  const menuRef = useRef(null);
  const btnRef = useRef(null);
  const current = fontOf(value) || TEXT_FONTS[0];
  // Its panel shut (Ctrl + F, the PDF closed) shuts it too: left open in
  // the closed panel, it came back open and took the next Escape
  useEffect(() => { if (!ready) setOpen(false); }, [ready]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    // Escape shuts it wherever the keys are (opened by a tap or a click,
    // the button lets go of them: Escape went to the page and the menu
    // stayed), and only it: not the line being typed too
    const esc = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
      if (wrapRef.current?.contains(document.activeElement)) btnRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  const keys = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(menuRef.current?.querySelectorAll('.font-menu-item') || [])];
    const at = items.indexOf(document.activeElement);
    const next = items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
    next?.focus({ preventScroll: true });
  };
  let group = null;
  return (
    <div ref={wrapRef} className="font-menu" onKeyDown={keys}>
      <button
        ref={btnRef}
        type="button"
        className={`btn font-menu-btn ${open ? 'active' : ''}`}
        onClick={(e) => { if (e.detail) e.currentTarget.blur(); toggle(); }}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Font"
      >
        <span className="font-menu-name">{current.label}</span>
        <ChevronDown size={14} className="font-menu-chevron" />
      </button>
      {/* (always laid out, on its own layer and see-through while shut:
          opening is the pop as a CSS transition the phone's compositor runs
          alone — shown from nothing, it was laid out and painted first, a
          frame of ~130ms on a slowed phone, while the engine's pop waited) */}
      <div ref={menuRef} className={`font-menu-card ${laid ? '' : 'unlaid'} ${open ? 'show' : ''}`} role="menu" aria-label="Fonts" aria-hidden={!open} inert={!open}>
        {TEXT_FONTS.map((f) => {
          const head = f.group && f.group !== group ? f.group : null;
          group = f.group;
          return (
            <React.Fragment key={f.key}>
              {head ? <div className="font-menu-group" aria-hidden="true">{head}</div> : null}
              <button
                type="button"
                role="menuitemradio"
                aria-checked={f.key === current.key}
                className={`font-menu-item ${f.key === current.key ? 'on' : ''}`}
                tabIndex={open ? 0 : -1}
                style={f.base && !f.file ? cssFont({ base: f.base, bold: false, italic: false }) : undefined}
                onClick={(e) => {
                  setOpen(false);
                  onPick(f.key);
                  // (by keys: back to the menu's button; by a tap, the keys
                  // stay in the line being typed)
                  if (!e.detail) btnRef.current?.focus({ preventScroll: true });
                }}
              >
                {f.file && names?.[f.key] ? (
                  <span className="font-name">
                    <svg viewBox={`0 ${-names[f.key].a} ${names[f.key].w} ${names[f.key].h}`} style={{ width: `${names[f.key].w / 100}em`, height: `${names[f.key].h / 100}em` }} aria-hidden="true" focusable="false">
                      <path d={names[f.key].d} fill="currentColor" />
                    </svg>
                    <span className="sr-only">{f.label}</span>
                  </span>
                ) : <span>{f.label}</span>}
                {f.key === current.key ? <Check size={13} /> : null}
              </button>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

// A picture opened in the editor (any the browser can show: JPG, PNG, WEBP,
// HEIC on an iPhone or Mac…): one page the shape of the picture, A4's long
// side, the picture drawn upright (a phone's turn applied) at its full size.
// With no text of its own it's read like a scanned page.
const isPicture = (f) => !!f && ((f.type || '').startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|heic|heif|tiff?|avif)$/i.test(f.name || ''));
async function pictureToPdf(file) {
  let src = null;
  let url = null;
  try {
    src = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // (a picture createImageBitmap won't take: through an <img>)
    url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error('not a picture'); });
    src = img;
  }
  try {
    const w = src.width || src.naturalWidth;
    const h = src.height || src.naturalHeight;
    if (!w || !h) throw new Error('not a picture');
    const k = Math.min(1, 6000 / Math.max(w, h)); // (a phone's memory)
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // (see-through parts: on white, as printed)
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    // A PNG stays sharp-edged; a photo is a JPG
    const png = /png|gif|bmp/i.test(file.type || file.name || '');
    const blob = await canvasToBlob(canvas, png ? 'image/png' : 'image/jpeg', 0.92);
    canvas.width = canvas.height = 0;
    const { PDFDocument } = await loadPdfLib();
    const pdf = await PDFDocument.create();
    const data = new Uint8Array(await blob.arrayBuffer());
    const pic = png ? await pdf.embedPng(data) : await pdf.embedJpg(data);
    const scale = 842 / Math.max(w, h);
    const page = pdf.addPage([w * scale, h * scale]);
    page.drawImage(pic, { x: 0, y: 0, width: w * scale, height: h * scale });
    const out = await pdf.save();
    return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
  } finally {
    src?.close?.();
    if (url) URL.revokeObjectURL(url);
  }
}

let nextAdded = 1;

// Where each line was last drawn (by its id): a line is one element while
// it's typed in and another once it isn't, and a glide starts from where
// the line was, whichever drew it
const DRAWN = new Map();
// (how many lines' widths were measured to glide in this turn of the page)
const WIDE = { n: 0 };

// Glides a line's element from how it was drawn (`prev`: its style) to how
// it is now: pieces added on top of where it's drawn — `translate` from the
// old spot's offset to none, `scale` from old size / new to 1, about the
// corner it's held by — so a second one mid-way carries on, and the line's
// own turn and squeeze stay its `transform`'s.
function glideLine(el, prev, drawn) {
  if (!el || !prev || !drawn || !canAnimate(el)) return;
  const page = el.offsetParent;
  if (!page) return;
  const pct = (v) => (typeof v === 'string' && v.endsWith('%') ? parseFloat(v) : null);
  const by = (key) => { const a = pct(prev[key]); const b = pct(drawn[key]); return a === null || b === null ? null : a - b; };
  const pw = page.clientWidth;
  const ph = page.clientHeight;
  const left = by('left');
  const right = by('right');
  let dx = ((left ?? (right === null ? 0 : -right)) / 100) * pw;
  const dy = ((by('top') ?? 0) / 100) * ph;
  // (its size as a scale easing to 1: a size can't be added to — a step up
  // would be a negative size)
  const grown = prev['--fs'] && drawn['--fs'] ? prev['--fs'] / drawn['--fs'] : 1;
  // (a centred line is held by its middle, but its scale is about its
  // box's own middle — the drawn right end: slid back by half the growth)
  if (drawn.transformOrigin === '50% 0') dx += ((grown - 1) * el.offsetWidth) / 2;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(grown - 1) < 0.002) return;
  // (where the browser can't add a piece on top, each starts over)
  const adds = typeof KeyframeEffect !== 'undefined' && 'composite' in KeyframeEffect.prototype;
  if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { ...MOTION, composite: adds ? 'add' : 'replace' });
  if (Math.abs(grown - 1) >= 0.002) el.animate([{ scale: `${grown}` }, { scale: '1' }], { ...MOTION, composite: adds ? 'accumulate' : 'replace' });
}

// The line being typed in: its box glides too when its size or place is
// changed by the panel's steps, an undo or a redo (a phone opens a line to
// type on the first tap: resized there, it jumped)
function LineInput({ glide, itemId, style, ...rest }) {
  const ref = useRef(null);
  const seen = useRef(glide);
  const until = useRef(0);
  useLayoutEffect(() => {
    const prev = DRAWN.get(itemId);
    DRAWN.set(itemId, style);
    if (glide !== seen.current) { seen.current = glide; until.current = performance.now() + 150; }
    if (performance.now() <= until.current) glideLine(ref.current, prev, style);
  });
  return <input ref={ref} style={style} {...rest} />;
}

// A line on the page, and its change. A change comes and goes through a
// blank: the patch fades in over the old words first, then the new words
// fade in on it (and the other way round as it goes, keeping how it looked)
// — never both words at once: the patch easing in on its own while the
// words switched at once (and a cross-fade too) showed old and new words
// jumbled over each other (an undo or a replace all, most of all). The
// browser's own animations, not the motion engine: that one clears a
// settled element's transform, which turns the line with its text.
function TextItem({ edited, instant, glide, coverBg, editStyle, plainStyle, content, className, ...rest }) {
  const ref = useRef(null);
  const kept = useRef(null);
  const anims = useRef([]);
  const was = useRef(edited);
  const [leaving, setLeaving] = useState(false);
  const [, bump] = useState(0);
  // (`instant`: the same words in a new look or place — nothing to blank,
  // so it comes and goes at once)
  const quick = useRef(false);
  if (edited) { kept.current = { style: editStyle, content, cover: coverBg }; quick.current = !!instant; }
  // (one of the PDF's lines gliding back to where and how large it was:
  // its changed words stay for the glide, drawn where the line belongs)
  const home = useRef(false);
  const homeTimer = useRef(0);
  const due = useRef(false);
  const glideSeen = useRef(glide);
  const glideUntil = useRef(0);
  useEffect(() => () => clearTimeout(homeTimer.current), []);
  const stopAll = () => {
    anims.current.forEach(x => x.cancel());
    anims.current = [];
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || was.current === edited) return;
    was.current = edited;
    // Changed back mid-way (undone while it came in, redone while it went):
    // carried on from how the patch and the words are drawn now. Started
    // over, the words flashed to full and faded, or the patch vanished and
    // showed the old words before fading back in
    const w = el.firstElementChild;
    const midway = anims.current.some(a => a.playState === 'running');
    let patchFrom = null;
    let patchOn = edited ? 0 : 1;
    let wordsOn = edited ? 0 : 1;
    if (midway) {
      const cs = getComputedStyle(el);
      patchFrom = { backgroundColor: cs.backgroundColor, boxShadow: cs.boxShadow };
      const full = alphaOf(kept.current.style.background);
      // (a patch that covers nothing has nothing to wait for)
      patchOn = full ? Math.min(1, alphaOf(cs.backgroundColor) / full) : (edited ? 1 : 0);
      // (new words in a fresh element aren't drawn yet: from nothing)
      wordsOn = w && w.getAnimations().length ? +getComputedStyle(w).opacity : (edited ? 0 : 1);
    }
    stopAll();
    clearTimeout(homeTimer.current);
    if (quick.current || !canAnimate(el)) {
      // Its look alone put back, to another place or size: the words it
      // had stay while they glide home (TextItem's glide, below) — gone at
      // once, the page's own showed there and nothing glided
      const k = kept.current?.style;
      const moved = k && plainStyle && ['left', 'right', 'top', '--fs'].some(key => k[key] !== plainStyle[key]);
      // (only as an undo's glide: nudged back by the arrows, or its size
      // typed back, there's no glide and they'd linger for nothing)
      if (!edited && moved && due.current && canAnimate(el)) {
        home.current = true;
        setLeaving(true);
        homeTimer.current = setTimeout(() => { home.current = false; if (!was.current) setLeaving(false); }, MOTION.duration);
        return;
      }
      home.current = false;
      setLeaving(false);
      bump(n => n + 1); // (drawn as it is now, not as it was)
      return;
    }
    home.current = false;
    const on = { backgroundColor: kept.current.style.background, boxShadow: kept.current.style.boxShadow };
    const off = { backgroundColor: 'transparent', boxShadow: 'none' };
    if (edited) {
      setLeaving(false);
      const patchGoes = !midway || patchOn < 0.99;
      anims.current = [
        patchGoes && el.animate([patchFrom ?? off, on], { ...MOTION, fill: 'backwards' }),
        w?.animate([{ opacity: wordsOn }, { opacity: 1 }], { ...MOTION, delay: patchGoes ? MOTION.duration : 0, fill: 'backwards' }),
      ].filter(Boolean);
    } else {
      setLeaving(true);
      const wordsGo = !!w && wordsOn > 0.01;
      const first = wordsGo && w.animate([{ opacity: wordsOn }, { opacity: 0 }], { ...MOTION, fill: 'forwards' });
      const last = el.animate([patchFrom ?? on, off], { ...MOTION, delay: midway && !wordsGo ? 0 : MOTION.duration, fill: 'forwards' });
      anims.current = [first, last].filter(Boolean);
      last.finished.then(() => { if (!was.current && anims.current.includes(last)) setLeaving(false); }, () => {});
    }
  }, [edited]);
  // Gone: its look dropped while still faded out, then the fade let go —
  // only once leaving has ended (run in the same commit as the change that
  // started it, this cancelled the fade at once and the old words stayed)
  const wasLeaving = useRef(leaving);
  useLayoutEffect(() => {
    const ended = wasLeaving.current && !leaving;
    wasLeaving.current = leaving;
    if (ended && !was.current && anims.current.length) stopAll();
  }, [leaving]);
  // Going from this very render on (its effect hasn't run yet): the words
  // stay so their fade-out has something to fade (rendered empty first,
  // they came back at full strength and vanished at the end instead)
  const going = !edited && (leaving || (was.current && !!kept.current));
  const showing = edited || going;
  // (gliding home: the look it had, where the line belongs, over a cover
  // in the page's colour — or the page's own words showed under them)
  due.current = glide !== glideSeen.current || performance.now() <= glideUntil.current;
  const goingHome = going && !!kept.current && quick.current && (home.current || (!leaving && due.current)) && !!plainStyle
    && ['left', 'right', 'top', '--fs'].some(key => kept.current.style[key] !== plainStyle[key]);
  const drawn = edited ? editStyle : goingHome
    ? { ...kept.current.style, ...plainStyle, ...(kept.current.cover ? { background: kept.current.cover, boxShadow: `0 0 0 0.06em ${kept.current.cover}` } : null) }
    : going ? kept.current.style : plainStyle;
  // Undone or redone into another place or size (a drag, the arrows, the
  // size taken back): it glides there on the curve — it jumped. A piece
  // added on top of where it's drawn (from the old spot's offset to none),
  // so a second undo mid-way carries on from it, and its own turn and
  // squeeze stay its `transform`'s. `glide` counts the undos and redos:
  // only a change of place just after one glides (a drag follows the
  // finger as it is).
  const lineId = rest['data-item'];
  const wide = useRef({ share: null, fs: 0, anim: null, run: null, sig: null });
  useLayoutEffect(() => {
    const prev = DRAWN.get(lineId);
    DRAWN.set(lineId, drawn);
    if (glide !== glideSeen.current) { glideSeen.current = glide; glideUntil.current = performance.now() + 150; }
    if (performance.now() <= glideUntil.current) glideLine(ref.current, prev, drawn);
    // Its box's width glides too, whenever its words change (an undo, a
    // redo, replace all, a new look): the outline of a selected line — and
    // the patch — snapped from one width to the other while the words
    // faded. As a share of the page, so a zoom isn't a change; a line with
    // no change is as wide as its box says (nothing measured: a page of
    // them is drawn on every key). Going, it glides to the width it'll
    // have once gone, and holds it. From the width it's drawn at.
    const el = ref.current;
    const share = (v) => (typeof v === 'string' && v.endsWith('%') ? parseFloat(v) / 100 : null);
    const plain = share(plainStyle?.minWidth);
    const w = wide.current;
    if (!el || plain === null) return;
    // (only when its words or their look changed: drawn again mid-glide —
    // as it is on every key — it's left to finish)
    const sig = edited ? `e|${el.textContent}|${drawn.fontFamily}|${drawn.fontWeight}|${drawn.fontStyle}|${drawn['--fs']}|${drawn.letterSpacing}` : going ? 'g' : 'p';
    if (sig === w.sig) return;
    const first = w.sig === null;
    w.sig = sig;
    // (as it's first drawn, unchanged: as wide as its box says, nothing to
    // measure or count — a page's lines all came in at once, and past the
    // 24th none had a width to glide from at its first change)
    if (first && !edited && !going) { w.share = plain; w.fs = drawn?.['--fs'] || 0; return; }
    // (not more than a few lines at once: each is measured, and a replace
    // all over a long PDF — 1000 lines, 0.7s in one frame — would stall
    // just as its fades start)
    if (!WIDE.n) queueMicrotask(() => { WIDE.n = 0; });
    const many = ++WIDE.n > 24;
    const page = many ? null : el.offsetParent;
    if (!page) { w.anim?.cancel(); w.run?.cancel(); w.anim = w.run = null; w.share = null; return; }
    const pw = page.clientWidth || 1;
    const running = w.anim && w.anim.playState === 'running';
    // (grown with its letters, the same share is another width)
    const k = w.fs && drawn?.['--fs'] ? drawn['--fs'] / w.fs : 1;
    const from = running ? el.offsetWidth / pw : w.share === null ? null : w.share * k;
    w.anim?.cancel();
    w.run?.cancel();
    w.anim = w.run = null;
    const to = edited ? Math.max(plain, el.offsetWidth / pw) : plain;
    w.fs = drawn?.['--fs'] || w.fs;
    w.share = to;
    if (from === null || Math.abs(to - from) * pw < 1 || !canAnimate(el)) return;
    const timing = { ...MOTION, fill: going ? 'forwards' : 'none' };
    w.anim = el.animate([{ width: `${from * 100}%`, minWidth: '0px' }, { width: `${to * 100}%`, minWidth: '0px' }], timing);
    // A line held by its right end or its middle: while its box is narrower
    // than its words they hang out to the right whatever it's held by, and
    // slid sideways as the box glided — the words are slid back by what
    // hangs out (half of it, held by the middle), so they stay put
    const style = drawn || {};
    const part = style.right !== undefined ? 1 : style.transformOrigin === '50% 0' ? 0.5 : 0;
    const words = part ? el.firstElementChild : null;
    if (!words) return;
    const full = words.offsetWidth / pw;
    const out0 = Math.max(0, full - from) * part * pw;
    const out1 = Math.max(0, full - to) * part * pw;
    if (out0 < 0.5 && out1 < 0.5) return;
    w.run = words.animate([{ translate: `${-out0}px 0px` }, { translate: `${-out1}px 0px` }], timing);
  });
  const button = (
    <button
      ref={ref}
      className={`${className} ${showing ? 'edited' : ''}`}
      style={drawn}
      {...rest}
    >
      {edited ? content : going ? kept.current.content : ''}
    </button>
  );
  // (gliding home: the page's own words covered where the line belongs,
  // still — the gliding words' own cover moves and grows with them, and
  // the page's showed around a line coming back from elsewhere or smaller)
  if (!goingHome || !kept.current.cover) return button;
  return (
    <>
      <div
        className="pdf-pic-cover"
        aria-hidden="true"
        style={{
          left: plainStyle.left,
          right: plainStyle.right,
          top: plainStyle.top,
          minWidth: plainStyle.minWidth,
          height: plainStyle.height,
          '--fs': plainStyle['--fs'],
          fontSize: 'calc(var(--fs) * 1cqw)',
          transform: plainStyle.transform,
          transformOrigin: plainStyle.transformOrigin || '0 0',
          background: kept.current.cover,
          boxShadow: `0 0 0 0.06em ${kept.current.cover}`,
        }}
      />
      {button}
    </>
  );
}

// A picture of text's cover: on as soon as it's changed, and on going it
// stays while the new words fade out, then fades itself (gone at once, the
// picture's own words showed under the new ones still fading)
function PicCover({ show, rect, bg, extra }) {
  const ref = useRef(null);
  const kept = useRef(bg);
  const [leaving, setLeaving] = useState(false);
  const was = useRef(show);
  if (show) kept.current = bg;
  useLayoutEffect(() => {
    const el = ref.current;
    if (was.current === show) return;
    was.current = show;
    el?.getAnimations().forEach(a => a.cancel());
    if (show) { setLeaving(false); return; }
    if (!el || !canAnimate(el)) { setLeaving(false); return; }
    setLeaving(true);
    const a = el.animate([{ opacity: 1 }, { opacity: 0 }], { ...MOTION, delay: MOTION.duration, fill: 'forwards' });
    a.finished.then(() => { if (!was.current) setLeaving(false); }, () => {});
  }, [show]);
  if (!show && !leaving) return null;
  return (
    <div
      ref={ref}
      className="pdf-pic-cover"
      style={{ left: `${rect.left}%`, top: `${rect.top}%`, width: `${rect.width}%`, height: `${rect.height}%`, background: rgbCss(kept.current), ...extra }}
    />
  );
}

const BREAKS = /[ \t\r\n]+/;
// A justified line's new words are spread to its width when they fill
// this much of it: 60% — or 85% where they end a sentence. (A paragraph
// of two lines made one — its last line now — was spread across the
// column with gaps a word wide; a narrow column's lines of three or
// four words do fill only two thirds of it, and stay spread.)
const justFill = (text) => (/[.;:!?]["”’)\]]*$/.test(text.trim()) ? 0.85 : 0.6);

export default function PdfEditor({ active }) {
  const [doc, setDoc] = useState(null); // { id, name, bytes, pages: [{ key, num, url, items, width, height }] }
  const [edits, setEdits] = useState({}); // item id -> { text, bg, ink, style? (a new line's look) }
  // Undo / redo, one change at a time: the edits as they were before each
  // change (past) and the ones undone (future)
  const [history, setHistory] = useState({ past: [], future: [] });
  // (`group`: steps of one kind on one line within a second are one step
  // to undo — a colour dragged about its picker)
  const lastStep = useRef({ group: null, at: 0 });
  const changeEdits = (next, group = null) => {
    const t = performance.now();
    const merge = group !== null && lastStep.current.group === group && t - lastStep.current.at < 1000;
    lastStep.current = { group, at: t };
    if (!merge) setHistory(h => ({ past: [...h.past, edits], future: [] }));
    setEdits(next);
  };
  // (counts the undos and redos: a line put back in another place or size
  // glides there, TextItem)
  const [undone, setUndone] = useState(0);
  const undo = () => {
    if (!history.past.length) return;
    setUndone(n => n + 1);
    lastStep.current = { group: null, at: 0 }; // (the next change is a step of its own)
    setHistory(h => ({ past: h.past.slice(0, -1), future: [edits, ...h.future] }));
    setEdits(history.past[history.past.length - 1]);
  };
  const redo = () => {
    if (!history.future.length) return;
    setUndone(n => n + 1);
    lastStep.current = { group: null, at: 0 };
    setHistory(h => ({ past: [...h.past, edits], future: h.future.slice(1) }));
    setEdits(history.future[0]);
  };
  const resetEdits = () => {
    lastStep.current = { group: null, at: 0 };
    setEdits({});
    setHistory({ past: [], future: [] });
  };
  const [editing, setEditing] = useState(null); // item id
  const editingRef = useRef(null);
  editingRef.current = editing;
  const [draft, setDraft] = useState('');
  const [draftColors, setDraftColors] = useState(null); // { bg, ink } of the text being edited
  // The add text panel: the new line it works on (the one being typed, or
  // the last one added or tapped), its look while being typed (saved with
  // its words), the look the next new line starts with, and a line being
  // dragged (where it's drawn meanwhile; one undo step once let go)
  const [picked, setPicked] = useState(null);
  // The line last tapped (any line: the PDF's own, a new one, a picture's
  // words), outlined once it's not being typed in: the trash deletes it
  const [selected, setSelected] = useState(null);
  const [draftStyle, setDraftStyle] = useState(null);
  const [nextStyle, setNextStyle] = useState(null);
  const [dragMove, setDragMove] = useState(null); // { id, right, up }
  const panelPress = useRef(0); // (when the panel was last pressed: a new line's box losing focus to it isn't the end of it)
  const [busy, setBusy] = useState(false);
  const [openingN, setOpeningN] = useState(0); // PDFs being opened (the open button at work)
  const [openLeft, setOpenLeft] = useState(0); // its pages still to draw ("· opening 83" in the stats)
  const [dragging, setDragging] = useState(false);
  const [done, flagDone] = useDoneFlags();
  const inputRef = useRef(null);
  const imgRefs = useRef({});
  // Closing: the box's content holds its height while the pages pop out
  // where they are, then the box goes back to empty (PDF tools' clear)
  const dropBox = useRef(null);
  const scrollRef = useRef(null); // what scrolls inside the box (both ways once zoomed)
  const innerRef = useRef(null);
  const [hold, setHold] = useState(0);
  const holdTimer = useRef(null);
  const holdWhileLeaving = () => {
    const inner = innerRef.current;
    if (!inner) return;
    setHold(inner.offsetHeight);
    clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => setHold(0), MOTION_MS + 100);
  };
  useEffect(() => () => clearTimeout(holdTimer.current), []);
  const docRef = useRef(doc);
  const leavingScroll = useRef(null); // { x, y }: the old pages' scroll, as a new PDF replaces them
  // The old pages leaving as a new PDF opens: held where they were drawn
  // while the box goes back to the top (see openFile)
  useLayoutEffect(() => {
    const at = leavingScroll.current;
    leavingScroll.current = null;
    if (!at || !(at.x || at.y)) return;
    scrollRef.current?.querySelectorAll('.motion-item-leaving').forEach((el) => {
      el.style.translate = `${-at.x}px ${-at.y}px`;
    });
  }, [doc?.id]);
  docRef.current = doc;
  // The document whose pages are popping out (another opened, or closed):
  // they keep showing its changes, in its fonts, until they're gone
  const leavingDoc = useRef(null);
  const editsRef = useRef({});
  const toast = useToast();

  const release = (d) => d?.pages.forEach(p => URL.revokeObjectURL(p.url));
  // Once a document's pages have popped out (they show their pictures until then)
  const releaseLater = (d) => setTimeout(() => release(d), MOTION_MS + 300);

  // The open document, kept for drawing pages sharper when zoomed in
  const viewRef = useRef(null);
  const dropView = () => {
    // Its fonts go once its pages have popped out (they show changed words
    // in them until then)
    const faces = viewRef.current?.faces || [];
    setTimeout(() => faces.forEach(f => document.fonts.delete(f)), MOTION_MS + 300);
    closePdf(viewRef.current?.view);
    viewRef.current = null;
  };
  useEffect(() => () => dropView(), []);

  // Zoom: 1 = the page fits the box's width. Applied straight to the page
  // (no re-render per frame), the spot under your fingers / the middle of
  // the box staying where it is; the buttons ease it on the app's curve.
  const [zoom, setZoomState] = useState(1); // where it's headed (the % shown)
  const zoomNow = useRef(1); // where it's drawn
  // Where it's headed: the buttons step from here (the zoom state lags a
  // ctrl + scroll by 150ms, and a button pressed then stepped from before it)
  const zoomAim = useRef(1);
  const zoomRun = useRef(null); // a button's zoom in flight: { target, ax, ay, pieces }
  const zooming = useRef(false);
  const zoomAnim = useRef(null);
  const applyZoom = (z, ax, ay) => {
    const sc = scrollRef.current;
    const inner = innerRef.current;
    if (!sc || !inner) return;
    const k = z / zoomNow.current;
    if (Math.abs(k - 1) < 1e-9) return;
    const left = sc.scrollLeft;
    const top = sc.scrollTop;
    // Kept on the page under the spot, at the same place on it (the space
    // around and between the pages doesn't grow with them: scaling the
    // scroll alone drifted by hundreds of pixels a few pages down)
    const box = sc.getBoundingClientRect();
    const pageAt = () => {
      let best = null;
      inner.querySelectorAll('.pdf-page').forEach((el) => {
        const r = el.getBoundingClientRect();
        const y = r.top - box.top;
        const far = ay < y ? y - ay : ay > y + r.height ? ay - y - r.height : 0;
        if (!best || far < best.far) best = { el, far };
      });
      return best?.el || null;
    };
    const page = pageAt();
    const before = page?.getBoundingClientRect();
    inner.style.setProperty('--zoom', String(z));
    zoomNow.current = z;
    if (page && before?.width && before.height) {
      const fx = (box.left + ax - before.left) / before.width;
      const fy = (box.top + ay - before.top) / before.height;
      const after = page.getBoundingClientRect();
      // Where that point is now, in the scroller's content
      const px = after.left - box.left + left + fx * after.width;
      const py = after.top - box.top + top + fy * after.height;
      sc.scrollLeft = px - ax;
      sc.scrollTop = py - ay;
      return;
    }
    sc.scrollLeft = (left + ax) * k - ax;
    sc.scrollTop = (top + ay) * k - ay;
  };
  const settleZoom = () => {
    // The pages' height changed with the zoom: the boxes take their new
    // size straight away, not easing after it (see heightMotion)
    requestAnimationFrame(() => { zooming.current = false; });
  };
  const zoomTo = (target, ax, ay) => {
    const sc = scrollRef.current;
    if (!sc) return;
    target = clampZoom(target);
    zoomAim.current = target;
    if (ax === undefined) { ax = sc.clientWidth / 2; ay = sc.clientHeight / 2; }
    setZoomState(target);
    zooming.current = true;
    if (prefersReducedMotion()) {
      cancelAnimationFrame(zoomAnim.current);
      zoomRun.current = null;
      applyZoom(target, ax, ay);
      settleZoom();
      return;
    }
    // A press while it's still zooming adds on top of that zoom (the
    // engine's pieces): started over from where it was, at zero speed, it
    // stalled mid-zoom for a frame or two
    // (each piece's clock starts on the first frame it's drawn in)
    const now0 = null;
    const run = zoomRun.current;
    if (run) {
      run.pieces.push({ offset: run.target - target, start: now0 });
      run.target = target;
      run.ax = ax;
      run.ay = ay;
      return;
    }
    const r = { target, ax, ay, pieces: [{ offset: zoomNow.current - target, start: now0 }] };
    zoomRun.current = r;
    const step = (now) => {
      if (zoomRun.current !== r) return;
      r.pieces.forEach((p) => { if (p.start === null) p.start = now; });
      r.pieces = r.pieces.filter(p => now - p.start < MOTION_MS);
      let z = r.target;
      for (const p of r.pieces) z += p.offset * (1 - motionEase(Math.max(0, (now - p.start) / MOTION_MS)));
      applyZoom(z, r.ax, r.ay);
      if (r.pieces.length) zoomAnim.current = requestAnimationFrame(step);
      else { zoomRun.current = null; settleZoom(); }
    };
    zoomAnim.current = requestAnimationFrame(step);
  };
  // Back to fitting the box, at the top-left of the first page (a new PDF
  // opened where the last one was scrolled to, on its fourth page)
  const resetZoom = () => {
    cancelAnimationFrame(zoomAnim.current);
    zoomRun.current = null;
    zooming.current = false;
    zoomNow.current = 1;
    zoomAim.current = 1;
    innerRef.current?.style.setProperty('--zoom', '1');
    setZoomState(1);
    const sc = scrollRef.current;
    if (sc) { sc.scrollTop = 0; sc.scrollLeft = 0; }
  };

  // Pinch (two fingers) and trackpad pinch / ctrl + wheel zoom around the
  // spot you're zooming on, following your fingers with no easing
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return undefined;
    // Easing boxes inside don't ease while zooming (they'd lag behind)
    sc._heightMotion = { running: () => zooming.current, animatesChanges: () => false };
    let pinch = null;
    const spot = (x, y) => {
      const r = sc.getBoundingClientRect();
      return [x - r.left, y - r.top];
    };
    const onStart = (e) => {
      if (e.touches.length !== 2 || !docRef.current) return;
      const [a, b] = e.touches;
      cancelAnimationFrame(zoomAnim.current);
      zoomRun.current = null;
      zooming.current = true;
      pinch = { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), zoom: zoomNow.current };
    };
    const onMove = (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const [a, b] = e.touches;
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const [ax, ay] = spot((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
      applyZoom(clampZoom(pinch.zoom * (dist / pinch.dist)), ax, ay);
      zoomAim.current = zoomNow.current;
    };
    const onEnd = (e) => {
      if (!pinch || e.touches.length >= 2) return;
      pinch = null;
      setZoomState(zoomNow.current);
      settleZoom();
    };
    let wheelDone = null;
    const onWheel = (e) => {
      if (!e.ctrlKey || !docRef.current) return;
      e.preventDefault();
      cancelAnimationFrame(zoomAnim.current);
      zoomRun.current = null;
      zooming.current = true;
      const [ax, ay] = spot(e.clientX, e.clientY);
      // In pixels (a mouse wheel can count in lines or pages), a notch at a
      // time at most: a wheel's 100px a notch jumped 2.7× at once
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      applyZoom(clampZoom(zoomNow.current * Math.exp(-Math.max(-40, Math.min(40, dy)) * 0.01)), ax, ay);
      zoomAim.current = zoomNow.current;
      clearTimeout(wheelDone);
      wheelDone = setTimeout(() => { setZoomState(zoomNow.current); settleZoom(); }, 150);
    };
    sc.addEventListener('touchstart', onStart, { passive: true });
    sc.addEventListener('touchmove', onMove, { passive: false });
    sc.addEventListener('touchend', onEnd);
    sc.addEventListener('touchcancel', onEnd);
    sc.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      clearTimeout(wheelDone);
      sc._heightMotion = null;
      sc.removeEventListener('touchstart', onStart);
      sc.removeEventListener('touchmove', onMove);
      sc.removeEventListener('touchend', onEnd);
      sc.removeEventListener('touchcancel', onEnd);
      sc.removeEventListener('wheel', onWheel);
    };
  }, []);

  const opening = useRef(0); // the latest file being opened (an older one finishing later is dropped)
  const openFile = useCallback(async (files) => {
    const file = [...files].find(f => isPdfFile(f) || isPicture(f));
    if (!file) {
      // (said, as the other tabs do: a text file dropped here did nothing at all)
      if (files.length) toast("that isn't a PDF or a picture", { warn: true });
      return;
    }
    // (the ticket is taken once it's known to be a PDF: a bad file picked
    // just after a good one threw the good one away)
    let ticket = null;
    let view = null;
    let made = [];
    // (its button at work until the pages are in: every page is drawn first,
    // and a long PDF left the box as it was for seconds — 6.5s for 120
    // pages — with no sign anything had been picked)
    setOpeningN(n => n + 1);
    try {
      // A picture (a photo, a screenshot): made a one-page PDF, then read
      // like a scanned page
      const bytes = isPdfFile(file) ? await file.arrayBuffer() : await pictureToPdf(file);
      const { PDFDocument } = await loadPdfLib();
      try {
        await PDFDocument.load(bytes);
      } catch (err) {
        throw new Error(await whyRefused(bytes, err));
      }
      ticket = ++opening.current;
      // Keeping each font's file and letters, to write new words in it
      view = await openPdf(bytes, undefined, { fontExtraProperties: true });
      const fonts = {};
      const pages = [];
      made = pages;
      let said = performance.now();
      for (let n = 1; n <= view.numPages; n++) {
        // Overtaken (another file, or closed): no more pages drawn for it
        if (ticket !== opening.current) throw new Error('superseded');
        const page = await view.getPage(n);
        const { canvas, viewport } = await renderPage(page, { cssWidth: PAGE_CSS_WIDTH });
        const url = URL.createObjectURL(await canvasToBlob(canvas, 'image/png'));
        const px = canvas.width;
        canvas.width = canvas.height = 0;
        const content = await page.getTextContent();
        // (the page's pictures, and each run of text's colour: read first,
        // a line is parted where its ink changes)
        let pictures = null;
        try {
          const { OPS } = await loadPdfjs();
          pictures = await picturesOf(page, OPS);
        } catch {
          pictures = null;
        }
        const items = itemsOf(page, content, viewport, n, fonts, pictures?.inks, pictures?.runs, pictures?.walls);
        // Lines of text drawn as pictures (an email's header, say)
        // How the PDF's units land on the drawn page (for pictures, new text)
        const pageView = { transform: viewport.transform, width: viewport.width, height: viewport.height };
        // (each line knows it too: restyled or moved, its box is worked out anew)
        items.forEach((it) => { it.view = pageView; });
        // (not on a turned page: its lines are drawn turned, held by their start)
        // A line justified by its own spacing, with no neighbour ending
        // where it does to say so (a paragraph's first line, set in; a
        // line this editor wrote justified on an earlier save — changed
        // again it came out ragged): its spaces widened by the page
        // (`Tw`), or, in a font this editor wrote — its words placed one
        // by one — four words or more a gap apart that's the same all
        // along and wider than the font's space by an eighth and more.
        // Letters set a little apart by the page (a web page's
        // letter-spacing: the browser writes such text a letter at a time,
        // each a bit further on than its width): the line's own spacing
        // (`letter`, in ems), kept when its words change — a changed line
        // stood tighter than the lines around it, a spaced heading lost
        // its spacing.
        if (pictures?.runs) {
          items.forEach((it) => {
            if (!it.pdf || it.pdf.angle || it.picture || it.added || it.str.length < 3) return;
            const on = pictures.runs.filter(r => Math.abs(r.y - it.pdf.y) < 0.5 && r.x > it.pdf.x - 0.5 && r.x < it.pdf.x + it.pdf.width - 0.5 && r.x1 !== undefined).sort((a, b) => a.x - b.x);
            const one = (r) => [...(r.t || '')].length === 1 && /\S/.test(r.t);
            const gaps = [];
            for (let k = 1; k < on.length; k++) if (one(on[k]) && one(on[k - 1])) gaps.push(on[k].x - on[k - 1].x1);
            // (or by the page's own character spacing — `Tc` on the run the
            // line starts in: this editor's lines, saved with theirs)
            const tc = on.find(r => (r.t || '').trim())?.tc;
            // (the page's own figure goes before "its letters stand apart"
            // — `tracked`, a line pdf.js gave a letter at a time: a spaced
            // heading this editor saved came back without its spacing,
            // and on the next change was spaced by guess)
            if (tc > 0.008 * it.pdf.size && tc < 0.6 * it.pdf.size) { it.letter = tc / it.pdf.size; delete it.tracked; return; }
            // (a short word — "AT TWO", "O'CLOCK" on an invitation's second
            // line — by two gaps, when all of it is set letter by letter)
            const short = it.str.length < 8 && on.filter(r => (r.t || '').trim()).every(one);
            // (of its runs of one letter — the spaces between words are runs
            // too, and a line of fourteen short words fell just under: its
            // changed words lost the page's letter-spacing)
            if (gaps.length < (short ? 2 : 6) || gaps.length < 0.6 * on.filter(one).length) return;
            gaps.sort((a, b) => a - b);
            const mid = gaps[gaps.length >> 1];
            if (mid > 0.008 * it.pdf.size && mid < 0.6 * it.pdf.size && gaps[gaps.length >> 2] > 0.5 * mid) it.letter = mid / it.pdf.size;
          });
        }
        const plainGap = new Map();
        items.forEach((it) => {
          if ((it.just && !it.just.whole) || !it.pdf || it.pdf.angle || it.picture || it.added || !pictures?.runs) return;
          const words = it.str.trim().split(/\s+/).length;
          // (two words are enough where the page's `Tw` says it: a bold run
          // of three in a justified row was stretched to its width)
          // (this editor's mark on a line it wrote in a stand-in font: a
          // word spacing of 0.012)
          const std = (r) => r.tw > 0.0115 && r.tw < 0.0125;
          if (words < 2 || (words < 4 && !it.just && !pictures.runs.some(r => (r.tw > 0.02 * it.pdf.size || r.js1 || std(r)) && Math.abs(r.y - it.pdf.y) < 0.5 && Math.abs(r.x - it.pdf.x) < 0.5))) return;
          // (a run that starts with a space a little before the piece — a
          // word processor's run after a bold name, "[<space> -404 <of> …]":
          // the piece's own run)
          const led = (r) => /^\s/.test(r.t || '') && r.x > it.pdf.x - 1.5 * it.pdf.size && r.x <= it.pdf.x && !(r.x1 < it.pdf.x + 1);
          const on = pictures.runs.filter(r => Math.abs(r.y - it.pdf.y) < 0.5 && (r.x > it.pdf.x - 0.5 || led(r)) && r.x < it.pdf.x + it.pdf.width - 0.5 && (r.t || '').trim()).sort((a, b) => a.x - b.x);
          if (!on.length) return;
          const info = fonts?.[it.fontKey];
          if (it.just) {
            // (and the other way: a line in a written font that ends where
            // a neighbour does, its words the font's own space apart, is
            // ragged — two lines of a box ended half a point from each
            // other, and changed again were stretched to its width)
            const sp = info && !(info.spaceWidth > 0) && /-\d{3,}$/.test(info.name || '') ? info.spaceGuess : 0;
            if (!sp || on.length < 2 || on.length !== words || on.some(r => r.x1 === undefined || /\s/.test(r.t.trim()))) return;
            const g = on.slice(1).map((r, k) => (r.x - on[k].x1) / (on[k].h || 1));
            // (not one that carries this editor's own mark, a word spacing
            // on every run: a justified line that needed next to no
            // stretch — its words all but filled the column — was read
            // back as ragged, and made shorter on the next save stood
            // short in the middle of its paragraph)
            if (Math.max(...g) < 1.06 * sp * it.pdf.size && !on.every(r => r.tw > 0.02 * it.pdf.size)) delete it.just;
            return;
          }
          // (this editor's own mark on a justified line it wrote word by
          // word: every run with a word spacing)
          if (on.length > 1 && /-\d{3,}$/.test(fonts?.[it.fontKey]?.name || '') && on.every(r => r.tw > 0.02 * it.pdf.size) && Math.abs(on[0].x - it.pdf.x) < 0.5) { it.just = { width: it.pdf.width, whole: true }; return; }
          if (on.length === 1 && (on[0].tw > 0.02 * it.pdf.size || on[0].js || std(on[0])) && (Math.abs(on[0].x - it.pdf.x) < 0.5 || led(on[0]))) { it.just = { width: it.pdf.width, whole: true }; return; }
          // (a short piece in a justified row — a bold name of two words
          // between the row's plain words: its one space is stretched too.
          // Written back with a plain space, "Carter" stood 4pt to the left.)
          if (on.length === 1 && on[0].js1 && Math.abs(on[0].x - it.pdf.x) < 0.5 && items.some(o => o !== it && o.just && o.pdf && Math.abs(o.pdf.y - it.pdf.y) < 0.5 && Math.abs(o.pdf.size - it.pdf.size) < 0.5)) { it.just = { width: it.pdf.width, whole: true }; return; }
          // (a browser's justified line: a run a word, each with its own
          // space, set a little further apart than they'd run on — by the
          // same bit after every word. Its ragged lines are one run.)
          {
            const extra = on.slice(0, -1).map((r, k) => (/\s$/.test(r.t) && r.x1 !== undefined ? on[k + 1].x - r.x1 : null)).filter(v => v !== null);
            if (extra.length >= 3 && extra.length >= words - 2) {
              const lo = Math.min(...extra);
              const hi = Math.max(...extra);
              if (lo > 0.03 * it.pdf.size && hi - lo < Math.max(0.15 * hi, 0.15) && hi < it.pdf.size) { it.just = { width: it.pdf.width, whole: true }; return; }
            }
          }
          let space = info && !(info.spaceWidth > 0) && /-\d{3,}$/.test(info.name || '') ? info.spaceGuess : 0;
          if (on.length !== words || on.some(r => r.x1 === undefined || /\s/.test(r.t.trim()))) return;
          const gaps = on.slice(1).map((r, k) => (r.x - on[k].x1) / (on[k].h || 1));
          const mean = gaps.reduce((t, g) => t + g, 0) / gaps.length;
          // (any font whose words the page places one by one — a browser's
          // print: its plain space is the narrow end of the even gaps of
          // all its lines (a ragged line's, a paragraph's last). A justified
          // line with no neighbour to be told by — a clause of two lines,
          // the words after a bold term at a clause's start — came back
          // ragged once changed.)
          if (!space && words >= 4) {
            if (!plainGap.has(it.fontKey)) {
              const means = [];
              items.forEach((o) => {
                if (o.fontKey !== it.fontKey || !o.pdf || o.pdf.angle) return;
                const n = o.str.trim().split(/\s+/).length;
                if (n < 3) return;
                const rs = pictures.runs.filter(r => Math.abs(r.y - o.pdf.y) < 0.5 && r.x > o.pdf.x - 0.5 && r.x < o.pdf.x + o.pdf.width - 0.5 && (r.t || '').trim()).sort((a, b) => a.x - b.x);
                if (rs.length !== n || rs.some(r => r.x1 === undefined || /\s/.test(r.t.trim()))) return;
                const g = rs.slice(1).map((r, k) => r.x - rs[k].x1);
                const m = g.reduce((t, v) => t + v, 0) / g.length;
                if (Math.max(...g) - Math.min(...g) < Math.max(0.05 * m, 0.2) && m > 0.1 * o.pdf.size && m < 0.6 * o.pdf.size) means.push(m / o.pdf.size);
              });
              means.sort((a, b) => a - b);
              plainGap.set(it.fontKey, means.length >= 3 ? means[Math.floor(means.length / 10)] : 0);
            }
            space = plainGap.get(it.fontKey);
          }
          if (!space) return;
          if (Math.max(...gaps) - Math.min(...gaps) < Math.max(0.05 * mean, 0.2) && mean > 1.12 * space * it.pdf.size && mean < 2 * it.pdf.size) it.just = { width: it.pdf.width, whole: true };
        });
        // (and the pieces before a justified one on their row — a heading in
        // bold run into its paragraph: told once the words after it are)
        if (pictures?.runs) {
          items.forEach((it) => {
            if (it.just || !it.pdf || it.pdf.angle || it.picture || it.added || it.str.trim().split(/\s+/).length < 2) return;
            if (!items.some(o => o !== it && o.just && o.pdf && Math.abs(o.pdf.y - it.pdf.y) < 0.5 && Math.abs(o.pdf.size - it.pdf.size) < 0.5)) return;
            const on = pictures.runs.filter(r => Math.abs(r.y - it.pdf.y) < 0.5 && r.x > it.pdf.x - 0.5 && r.x < it.pdf.x + it.pdf.width - 0.5 && (r.t || '').trim());
            if (on.length === 1 && on[0].js1) it.just = { width: it.pdf.width, whole: true };
          });
        }
        // In a column this editor saved once, a justified paragraph's lines
        // are no longer told by the rules above: the ones made longer were
        // narrowed to the column's edge (plain spaces, a `Tz`), and the
        // ones left alone have lost the neighbour in their own font that
        // ended where they do. Such a line — narrowed by this editor, or
        // ending where one written by it does — is justified when a line
        // near it in its typeface ends where it does and none near it ends
        // short without ending a sentence (a ragged paragraph has those).
        // Made shorter again, the column came back ragged.
        {
          const face = (q) => String(fonts?.[q.fontKey]?.name || q.fontKey).replace(/^[A-Z]{6}\+/, '').replace(/-\d{3,}$/, '').toLowerCase();
          const ours = (q) => { const info = fonts?.[q.fontKey]; return !info?.family || /-\d{3,}$/.test(info.name || ''); };
          const wordsOf = (q) => q.str.trim().split(/\s+/).length;
          const ok = (q) => q.pdf && !q.pdf.angle && !q.picture && !q.added && q.pdf.width > 0;
          for (let turn = 0; turn < 3; turn++) {
            let more = false;
            items.forEach((it) => {
              if (it.just || !ok(it) || wordsOf(it) < 3) return;
              const narrowed = it.hscale >= 0.745 && it.hscale < 0.99 && ours(it);
              // (a narrowed line in the PDF's own font as this editor wrote
              // it carries the editor's mark when it was justified — told
              // above; with none, it wasn't: a paragraph's last line made
              // longer, narrowed to the column's edge, came back spread
              // right across it)
              if (narrowed && /-\d{3,}$/.test(fonts?.[it.fontKey]?.name || '')) return;
              const em = it.pdf.size;
              const end = it.pdf.x + it.pdf.width;
              const near = items.filter(o => o !== it && ok(o) && wordsOf(o) >= 3 && face(o) === face(it) && Math.abs(o.pdf.y - it.pdf.y) > 0.5 && Math.abs(o.pdf.y - it.pdf.y) < 3.2 * em
                && Math.abs(o.pdf.x - it.pdf.x) < 3.5 * em && Math.abs(o.pdf.size - em) < 0.31 * em);
              const flush = near.filter(o => Math.abs(o.pdf.x + o.pdf.width - end) < 1);
              if (!flush.length || !(narrowed || flush.some(o => ours(o) && o.fontKey !== it.fontKey))) return;
              // (one justified line ending where it does, or two narrowed ones:
              // two entries alone, each fitted to the box's edge, end alike)
              if (!flush.some(o => o.just) && flush.filter(o => o.hscale >= 0.745 && o.hscale < 0.99 && ours(o)).length < 2) return;
              // (in whatever typeface: the lines an earlier save left alone are
              // in the PDF's own, and a ragged one of those says the block is
              // ragged — a sidebar's two entries, each narrowed to the box's
              // edge, "justified" each other and were spread out when changed back)
              const around = items.filter(o => o !== it && ok(o) && wordsOf(o) >= 3 && Math.abs(o.pdf.y - it.pdf.y) > 0.5 && Math.abs(o.pdf.y - it.pdf.y) < 3.2 * em
                && Math.abs(o.pdf.x - it.pdf.x) < 3.5 * em && Math.abs(o.pdf.size - em) < 0.31 * em);
              if (around.some(o => o.pdf.x + o.pdf.width < end - em && !/[.!?:;]["'’”)\]]?\d*\s*$/.test(o.str))) return;
              it.just = { width: it.pdf.width, whole: true };
              more = true;
            });
            if (!more) break;
          }
        }
        // (letters set one to a box — a form's comb field, read as
        // "B S 8": changed, they keep their boxes' pitch, spaced out to
        // the old width as letter-spaced print is)
        items.forEach((it) => {
          if (!it.pdf || it.pdf.angle || it.tracked || it.letter || !/^\S( \S){2,}$/.test(it.str || '')) return;
          if (it.pdf.width >= 1.15 * it.pdf.size * ((it.str.length + 1) / 2)) it.tracked = true;
        });
        // (two letters of a letter-spaced line come as "A T" — `unspaced`
        // wants three: beside a spaced piece of their font and size on
        // their baseline they're one word, spaced as it is)
        items.forEach((it) => {
          if (!it.pdf || it.pdf.angle || it.letter || !/^\S \S$/.test(it.str || '')) return;
          const faceOf = (q) => String(fonts?.[q.fontKey]?.name || q.fontKey).replace(/^[A-Z]{6}\+/, '').replace(/-\d{3,}$/, '');
          // (or in this editor's copy of their font: the piece beside "A T" changed and saved)
          const mate = items.find(o => o !== it && o.pdf && o.letter >= 0.1 && (o.fontKey === it.fontKey || faceOf(o) === faceOf(it)) && Math.abs(o.pdf.size - it.pdf.size) < 0.02 * it.pdf.size && Math.abs(o.pdf.y - it.pdf.y) < 0.5);
          if (!mate || it.pdf.width > (1.4 + 2 * mate.letter) * it.pdf.size) return;
          it.str = it.str.replace(' ', '');
          it.letter = mate.letter;
        });
        // (a line that ends in a tab's leader isn't justified, though a
        // contents' or an agenda's lines all end where their dots do: its
        // words were spread out when the dots were made up again, and the
        // dots ran into the time after them)
        // (a line in the PDF's own font as this editor wrote it — named
        // …-1234 — says itself whether it's justified: the editor's mark,
        // a word spacing on its runs. With none it isn't, whatever ends
        // where it does: a paragraph's last line made longer, its words
        // just filling the column, came back spread right across it)
        if (pictures?.runs) {
          items.forEach((it) => {
            if (!it.just || it.just.hard || !it.pdf || it.pdf.angle || !/-\d{3,}$/.test(fonts?.[it.fontKey]?.name || '')) return;
            const on = pictures.runs.filter(r => Math.abs(r.y - it.pdf.y) < 0.5 && r.x > it.pdf.x - 0.5 && r.x < it.pdf.x + it.pdf.width - 0.5 && (r.t || '').trim());
            if (on.length > 1 && !on.some(r => r.tw > 0.02 * it.pdf.size)) delete it.just;
          });
        }
        items.forEach((it) => { if (it.just && !it.just.hard && /([.…·_-])\1{5,}\s*$/.test(it.str || '')) delete it.just; });
        // (nor words set evenly apart by their letter-spacing — an
        // invitation's line of spaced capitals, centred: its new words
        // were spread to the old width, the gaps between them a word wide)
        items.forEach((it) => { if (it.just && !it.just.whole && !it.just.hard && it.letter >= 0.1) delete it.just; });
        if (!(viewport.rotation % 360)) markAligned(items, (page.view[0] + page.view[2]) / 2, pictures?.walls || []);
        // (turned lines too — a table set sideways: the lines of one angle in
        // their own frame, so a turned amount is held by its right end. Not
        // by the page's middle or its rules: those are the upright page's.)
        if (!(viewport.rotation % 360)) {
          const turned = new Map();
          items.forEach((it) => {
            if (!it.pdf || it.picture || it.added || Math.abs(it.pdf.angle || 0) < 0.01 || !(it.pdf.width > 0)) return;
            const key = Math.round(it.pdf.angle * 100);
            if (!turned.has(key)) turned.set(key, []);
            turned.get(key).push(it);
          });
          turned.forEach((group) => {
            if (group.length < 3) return;
            const cos = Math.cos(group[0].pdf.angle);
            const sin = Math.sin(group[0].pdf.angle);
            const flat = group.map(it => ({ id: it.id, str: it.str, just: it.just, pdf: { ...it.pdf, angle: 0, x: it.pdf.x * cos + it.pdf.y * sin, y: -it.pdf.x * sin + it.pdf.y * cos } }));
            markAligned(flat, undefined, []);
            flat.forEach((f, k) => { if (f.align === 'right') group[k].align = 'right'; });
            // (and by their middles — a poster's date in a tilted circle,
            // three lines one under the other: a line whose middle two
            // others of its angle share, close by, and whose start none
            // does, is centred. "June" made "September" grew to the right
            // and the place under it ran off the circle.)
            flat.forEach((f, k) => {
              if (group[k].align || f.just) return;
              const mid = f.pdf.x + f.pdf.width / 2;
              const near = flat.filter(o => o !== f && Math.abs(o.pdf.y - f.pdf.y) < 4 * Math.max(o.pdf.size, f.pdf.size));
              const mids = near.filter(o => Math.abs(o.pdf.x + o.pdf.width / 2 - mid) < 1).length;
              const lefts = near.filter(o => Math.abs(o.pdf.x - f.pdf.x) < 0.75).length;
              if (mids >= 2 && !lefts) group[k].align = 'center';
            });
          });
        }
        // A line this editor narrowed (and set smaller) to fit long words
        // on an earlier save — a `Tz` of 75–99% in a font it writes: a
        // standard one, or one of its own, named …-1234 — is known as such
        // (`unfit`: its narrowing, and the size the rest of its row has
        // when it's the smaller): made short again, it goes back.
        items.forEach((it) => {
          if (!(it.hscale >= 0.745 && it.hscale < 0.99) || !it.pdf || it.pdf.angle) return;
          const info = fonts?.[it.fontKey];
          if (info?.family && !/-\d{3,}$/.test(info.name || '')) return;
          const sizes = new Map();
          items.forEach((o) => { if (o !== it && o.pdf && !o.pdf.angle && Math.abs(o.pdf.y - it.pdf.y) < 0.5) sizes.set(o.pdf.size, (sizes.get(o.pdf.size) || 0) + 1); });
          const usual = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0];
          const ratio = usual ? it.pdf.size / usual : 1;
          it.unfit = { squeeze: it.hscale, size: ratio >= 0.66 && ratio < 0.99 ? usual : 0 };
        });
        let scan = false;
        let scanBox = null; // (where its pictures are: only that part is read)
        let scanDots = 0; // (its largest picture's own pixels per PDF unit)
        try {
          if (!pictures) throw new Error('no pictures read');
          // Each line's own ink: the run that starts at (or nearest before)
          // its start, on its baseline
          items.forEach((it) => {
            const { x, y, size, angle = 0 } = it.pdf;
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);
            let best = null;
            pictures.inks.forEach((r) => {
              const along = (r.x - x) * cos + (r.y - y) * sin;
              const up = -(r.x - x) * sin + (r.y - y) * cos;
              if (Math.abs(up) > size * 0.3 || along > size * 0.5) return;
              if (!best || along > best.along) best = { along, ink: r.ink };
            });
            if (best) it.ink = best.ink;
          });
          // A rule drawn just under a line's words, about as long as they are
          // and in their ink, is their underline (`item.rule`): it goes
          // with them when they're changed or moved along — left where it
          // was, a link pushed on by longer words before it stood beside
          // its own underline
          // (one through the words' middle, as long as they are, is their
          // strike-through: `item.struck`. One under or through only some of
          // a line's words — LibreOffice's underlined or struck words inside
          // a sentence of one font — is kept as a part of it, `item.parts`:
          // it's carried along when the line is moved or pushed whole; with
          // its words changed there's no telling where it belongs, and it
          // stays.)
          (pictures.rules || []).forEach((r) => {
            const it = items.find((q) => {
              if (!q.pdf || q.pdf.angle) return false;
              const { x, y, size, width } = q.pdf;
              const ink = q.ink || [0, 0, 0];
              // (a highlight: a filled box about a line tall behind some of
              // its words, in any colour but its ink's)
              if (r.tall) return r.h > 0.7 * size && r.h < 1.8 * size && r.y < y + 0.9 * size && r.y > y - 0.3 * size && r.x0 > x - 0.3 * size && r.x1 < x + width + 0.5 * size;
              // (a little past the words' end: pdf.js's width for words this
              // editor wrote is some 8% short of the rule it drew under them)
              return r.y < y + 0.6 * size && r.y > y - 0.3 * size && r.x0 > x - 0.3 * size && r.x1 < x + width * 1.12 + 0.5 * size
                && Math.abs(r.ink[0] - ink[0]) + Math.abs(r.ink[1] - ink[1]) + Math.abs(r.ink[2] - ink[2]) < 90;
            });
            if (!it) return;
            const mine = { ...r, words: wordsUnder(it, r, pictures.runs), box: rectFor({ x0: r.x0 - 0.4, y0: r.y - r.h / 2 - 0.4, x1: r.x1 + 0.4, y1: r.y + r.h / 2 + 0.4 }, pageView), line: rectFor({ x0: r.x0, y0: r.y - r.h / 2, x1: r.x1, y1: r.y + r.h / 2 }, pageView) };
            const whole = r.x1 - r.x0 > 0.6 * it.pdf.width;
            const under = r.y < it.pdf.y + 0.05 * it.pdf.size;
            if (r.tall) (it.parts = it.parts || []).push(mine);
            else if (whole && under && r.y < it.pdf.y - 0.01 * it.pdf.size && !it.rule) it.rule = mine;
            else if (whole && !under && r.y > it.pdf.y + 0.15 * it.pdf.size && !it.struck) it.struck = mine;
            else (it.parts = it.parts || []).push(mine);
          });
          items.push(...pictureItems(pictures, items, pageView, n));
          // A scan or photo of a page: one picture over most of it, and no
          // text of its own (a searchable scan has its words as text already)
          const [vx0, vy0, vx1, vy1] = page.view;
          const area = Math.abs((vx1 - vx0) * (vy1 - vy0));
          // Its pictures (one, or the strips some scanners cut a page into)
          // cover a fifth of the page or more, and hardly any of the page's
          // text lies on them: a scan pasted into a letter, a photographed
          // receipt on a page, a screenshot in a report are read too (it was
          // half the page). Text beside them doesn't count: a scanning app's
          // footer, a fax's header line, a stamp or a typed cover note above
          // the scan made the page "not a scan" and its words couldn't be
          // tapped (it was: no more than two lines of text on the whole page).
          const big = pictures.filter(r => (r.x1 - r.x0) * (r.y1 - r.y0) >= area * 0.03);
          const covered = big.reduce((t, r) => t + (r.x1 - r.x0) * (r.y1 - r.y0), 0);
          const onThem = items.filter(it => !it.picture && it.pdf && big.some(r => it.pdf.x >= r.x0 && it.pdf.x <= r.x1 && it.pdf.y >= r.y0 && it.pdf.y <= r.y1)).length;
          // (up to six: a fax's header lines and a stamp are printed over
          // the scan itself; a searchable scan has every line of it there,
          // and a line read where the page has one already isn't added)
          scan = covered >= area * 0.2 && onThem <= 6;
          if (scan) {
            // (the sharpest of them: drawn smaller for a coarse background,
            // a sharp picture of text on it would lose its detail)
            scanDots = Math.max(0, ...big.map(r => r.dots || 0));
          }
          if (scan) scanBox = [Math.min(...big.map(r => r.x0)), Math.min(...big.map(r => r.y0)), Math.max(...big.map(r => r.x1)), Math.max(...big.map(r => r.y1))];
        } catch {
          // No pictures read: just the text
        }
        try {
          items.push(...annotItems(await page.getAnnotations({ intent: 'display' }), pageView, n));
        } catch {
          // No annotations read: the page's own text
        }
        page.cleanup();
        pages.push({ num: n, url, px, items, marks: items.marks || [], leaders: pictures?.leaders || [], scan, scanBox, scanDots, walls: pictures?.walls || [], edges: pictures?.edges || [], rules: (pictures?.rules || []).filter(r => !r.tall), view: pageView, width: viewport.width, height: viewport.height });
        // How many are left, said in the stats (a few times a second: a
        // long PDF takes seconds, with only the button's spinner to show)
        if (view.numPages - n > 0 && performance.now() - said > 150) {
          said = performance.now();
          setOpenLeft(view.numPages - n);
        }
      }
      // A new document's pages pop in as the old one's pop out
      const id = nextDocId++;
      // Each of the PDF's own fonts, as a copy that takes real letters, for
      // typing, showing and saving new words in it
      // The stand-in faces picked for its fonts (pdfFonts.js's closestFace):
      // each loaded before a line is shown in it; one that can't be had
      // (offline, never fetched) gives way to the standard font
      // (a family's bold and italic take its regular's stand-in — or none,
      // when the regular keeps the standard font: each picked alone, DejaVu
      // Serif got Merriweather and its bold Gelasio, two designs in one
      // sentence)
      const familyOf = (name) => String(name || '').replace(/^[A-Z]{6}\+/, '').replace(/[-_ ,]?(bold|italic|oblique|regular|roman|medium|semibold|black|heavy|light|bd|it)+/gi, '').replace(/[-_\d]+$/, '').toLowerCase();
      const regular = new Map();
      Object.values(fonts).forEach((info) => { if (info?.style && !info.style.bold && !info.style.italic && info.name) regular.set(familyOf(info.name), info.style.face || null); });
      const follow = (info) => {
        const fam = info?.name ? familyOf(info.name) : '';
        return info?.style && (info.style.bold || info.style.italic) && regular.has(fam) ? regular.get(fam) : undefined;
      };
      Object.values(fonts).forEach((info) => {
        const face = follow(info);
        if (face === undefined) return;
        if (face) info.style.face = face; else delete info.style.face;
      });
      pages.forEach(pg => pg.items.forEach((it) => {
        const face = it.fontKey ? follow(fonts[it.fontKey]) : undefined;
        if (face === undefined || !it.font) return;
        if (face) it.font.face = face; else delete it.font.face;
      }));
      const wanted = new Map();
      pages.forEach(pg => pg.items.forEach((it) => { if (it.font?.face) wanted.set(`${it.font.face}|${it.font.bold ? 1 : 0}|${it.font.italic ? 1 : 0}`, it.font); }));
      await Promise.all([...wanted.values()].map(async (f) => {
        const got = await loadTextFont(f.face, !!f.bold, !!f.italic).catch(() => null);
        if (got) return;
        const lost = f.face;
        pages.forEach(pg => pg.items.forEach((it) => { if (it.font?.face === lost) delete it.font.face; }));
        Object.values(fonts).forEach((info) => { if (info?.style?.face === lost) delete info.style.face; });
      }));
      const faces = [];
      await Promise.all(Object.values(fonts).map(async (info, k) => {
        const u = unicodeFontOf(info);
        if (!u || typeof FontFace !== 'function') return;
        try {
          const family = `pdf${id}-${k}`;
          const face = new FontFace(family, u.data);
          await face.load();
          document.fonts.add(face);
          faces.push(face);
          info.family = family;
        } catch {
          // Not a font the browser takes: the stand-in it is
        }
      }));
      // The first pages' pictures decoded before they're shown: decoded as
      // they were first painted, that frame took ~100ms on a slowed phone,
      // just as the buttons and stats began to come in
      await Promise.all(pages.slice(0, 3).map(p => {
        const img = new Image();
        img.src = p.url;
        return img.decode?.().catch(() => {});
      }));
      // A file opened after this one is showing instead: this one goes
      if (ticket !== opening.current) {
        faces.forEach(f => document.fonts.delete(f));
        pages.forEach(p => URL.revokeObjectURL(p.url));
        return;
      }
      made = [];
      pages.forEach(p => { p.key = `${id}-${p.num}`; });
      clearTimeout(holdTimer.current);
      setHold(0);
      // Where the old pages are scrolled to: they pop out where they're
      // drawn as the new PDF opens at the top (put back to the top with the
      // zoom, they leapt up and left by the scroll, then popped)
      const scWas = scrollRef.current;
      leavingScroll.current = docRef.current && scWas ? { x: scWas.scrollLeft, y: scWas.scrollTop } : null;
      resetZoom();
      // Kept open to draw the pages sharper when zoomed in
      dropView();
      viewRef.current = { id, view, faces };
      view = null;
      // (what's read off this PDF's pictures is read in its own language)
      readingIn(pages.slice(0, 5).flatMap(p => p.items.map(it => it.str)).join(' ').slice(0, 20000));
      setDoc(prev => {
        if (prev) {
          leavingDoc.current = { fonts: prev.fonts, edits: editsRef.current };
          releaseLater(prev);
        }
        return { id, name: file.name, bytes, pages, fonts };
      });
      resetEdits();
      offTries.current = 0; // (smart read tries a new PDF afresh)
      setEditing(null);
      // (nothing selected in the new one: the last PDF's selected line's
      // name is a line's here too, and its trash showed over it)
      setSelected(null);
      setPicked(null);
      setDraftStyle(null);
      // (a scanned page is read next, and says so itself if nothing reads)
      if (!pages.some(p => p.items.length || p.scan)) toast('no text to change in this PDF', { warn: true });
    } catch (err) {
      // The pages drawn before it failed
      made.forEach(p => URL.revokeObjectURL(p.url));
      if (ticket !== null && ticket !== opening.current) return;
      if (err?.code === 'library') {
        // Not the file's fault: the PDF reader itself didn't load
        toast(err.message, { warn: true });
        return;
      }
      // (a picture that wouldn't draw isn't "not a PDF")
      if (!isPdfFile(file)) { toast(`couldn't open ${shortName(file.name)}`, { warn: true }); return; }
      toast(`${shortName(file.name)} ${refusedWords(isPasswordError(err) ? 'password' : err?.message)}`, { warn: true });
    } finally {
      closePdf(view);
      setOpeningN(n => n - 1);
      if (ticket === null || ticket === opening.current) setOpenLeft(0);
    }
  }, [toast]);

  usePastedFiles(active, (f) => isPdfFile(f) || isPicture(f), openFile);

  // Zoomed in, the pages in view (and a screen's worth either side) are
  // drawn again at the size they're shown, once the zoom or the scrolling
  // has settled: drawing a page is heavy work, never while things move.
  // (Every page of a long PDF, each a big picture, was too much for a phone.)
  const [scrolled, setScrolled] = useState(0);
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return undefined;
    let t = null;
    const onScroll = () => {
      if (zoomNow.current <= 1) return;
      clearTimeout(t);
      t = setTimeout(() => setScrolled(n => n + 1), 250);
    };
    sc.addEventListener('scroll', onScroll, { passive: true });
    return () => { clearTimeout(t); sc.removeEventListener('scroll', onScroll); };
  }, []);
  useEffect(() => {
    if (!doc) return undefined;
    let stale = false;
    const t = setTimeout(async () => {
      const open = viewRef.current;
      if (!open || open.id !== doc.id) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const sc = scrollRef.current;
      for (const p of doc.pages) {
        if (stale || zooming.current) return;
        const img = imgRefs.current[p.key];
        if (!img) continue;
        const r = img.getBoundingClientRect();
        const view = sc?.getBoundingClientRect();
        if (view && (r.bottom < view.top - view.height || r.top > view.bottom + view.height)) continue;
        const cssWidth = r.width;
        if (!cssWidth || p.maxed || p.px >= cssWidth * dpr * 0.9) continue;
        try {
          // (drawn on the page's thread: not mid-motion — opening a PDF, its
          // stats and buttons were still fading in at this point on a slow
          // phone, and the drawing held up a frame for 120ms)
          await whenStill();
          if (stale || zooming.current) return;
          const page = await open.view.getPage(p.num);
          const { canvas } = await renderPage(page, { cssWidth });
          const url = URL.createObjectURL(await canvasToBlob(canvas, 'image/png'));
          const px = canvas.width;
          canvas.width = canvas.height = 0;
          page.cleanup();
          // Decoded before it replaces the old picture (swapped in raw, a
          // big page's picture was decoded as it was drawn: a blank frame,
          // or a long one, as the page sharpened)
          const pre = new Image();
          pre.src = url;
          await pre.decode().catch(() => {});
          if (stale || viewRef.current !== open) {
            URL.revokeObjectURL(url);
            return;
          }
          setDoc(prev => {
            if (!prev || prev.id !== doc.id) {
              URL.revokeObjectURL(url);
              return prev;
            }
            return { ...prev, pages: prev.pages.map(q => {
              if (q.key !== p.key) return q;
              // The old picture stays until the new one has replaced it
              const old = q.url;
              setTimeout(() => URL.revokeObjectURL(old), 2000);
              // Drawn as big as a page can be: no use drawing it again
              return { ...q, url, px, maxed: px < cssWidth * dpr * 0.9 };
            }) };
          });
        } catch {
          return;
        }
      }
    }, MOTION_MS + 250);
    return () => { stale = true; clearTimeout(t); };
    // Only when the zoom, the scrolling or the document changes (not each sharper page)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, scrolled, doc?.id]);

  useEffect(() => () => release(docRef.current), []);

  const cancelled = useRef(false);
  // A line's colours: as changed, as read sharp (a picture), or from the page
  const colorsFor = (item) => {
    const known = edits[item.id] || item.colors;
    if (known) return known;
    try {
      // (the ink as the PDF fills it, when known: exact — and not looked for)
      const ink = item.ink || item.annot?.ink;
      const seen = sampleColors(imgRefs.current[`${doc.id}-${item.page + 1}`], item.box.sample || item.box, !!ink);
      return ink ? { ...seen, ink } : seen;
    } catch {
      return { bg: [255, 255, 255], ink: [0, 0, 0] };
    }
  };
  // Where a picture not read yet was tapped (how far down it, 0..1): the
  // line there is the one changed once its lines are read
  const tapAt = useRef(null);
  const startEditRef = useRef(null); // (the latest startEdit, for a timer)
  const checkTimer = useRef(null);
  const justKept = useRef(null); // (the line `finish` last saved words for)
  const startEdit = (item, e) => {
    clearTimeout(checkTimer.current); // ("check next" on its way: this line instead)
    if (item.picture && !item.read && e?.currentTarget) {
      const r = e.currentTarget.getBoundingClientRect();
      tapAt.current = { id: item.id, y: r.height ? Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) : 0 };
    }
    const edit = edits[item.id];
    const colors = colorsFor(item);
    cancelled.current = false;
    // A new line left empty (its box gave up focus to the panel) goes
    // when another line opens
    const was = editingRef.current && editingRef.current !== item.id
      ? docRef.current?.pages.flatMap(p => p.items).find(q => q.id === editingRef.current) : null;
    // (not one saved this very moment — Tab, Shift + Enter: its change isn't
    // in yet, and the line just typed was thrown away)
    if (was?.added && !editsRef.current[was.id] && justKept.current !== was.id && !inHistoryRef.current(was.id)) dropAdded(was);
    setDraftColors({ bg: colors.bg, ink: colors.ink });
    setDraft(edit?.text ?? item.str);
    setDraftStyle(edit?.style ?? null);
    setPicked(item.id);
    setSelected(item.id);
    setEditing(item.id);
    if (item.picture && !item.read) readPicture(item);
  };
  startEditRef.current = startEdit;

  // A picture of text, tapped for the first time: its words are read and
  // put in the box (unless you've started typing), and the item takes their
  // size and line, so the new words sit where the old ones were
  // The picture as Tesseract reads it best: drawn fresh from the PDF so its
  // letters stand ~100px tall however small they are on the page (an
  // upscaled crop of the page on screen is a blur of a few pixels), with a
  // white margin around it. Falls back to the page on screen.
  const pictureCanvas = async (item) => {
    const r = item.picture.rect;
    // Its height and length as it shows (on a turned page the PDF's own
    // height of it is its length: it was read far too small to measure)
    const viewScale = Math.hypot(item.view.transform[0], item.view.transform[1]);
    const hUnits = ((r.height / 100) * item.view.height) / viewScale;
    const wUnits = ((r.width / 100) * item.view.width) / viewScale;
    const scale = Math.max(1, Math.min(16, 100 / hUnits, 6000 / wUnits));
    const make = (w, h) => {
      const pad = Math.round(h * 0.25);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w) + 2 * pad);
      canvas.height = Math.max(1, Math.round(h) + 2 * pad);
      canvas.pad = pad;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return { canvas, ctx, pad };
    };
    const open = viewRef.current;
    if (open && open.id === doc.id) {
      try {
        const page = await open.view.getPage(item.page + 1);
        const viewport = page.getViewport({ scale, rotation: page.rotate });
        const left = (r.left / 100) * viewport.width;
        const top = (r.top / 100) * viewport.height;
        // Just the picture (its neighbours would read as more words), then
        // onto the white margin
        const crop = document.createElement('canvas');
        crop.width = Math.max(1, Math.round((r.width / 100) * viewport.width));
        crop.height = Math.max(1, Math.round((r.height / 100) * viewport.height));
        const cropCtx = crop.getContext('2d');
        cropCtx.fillStyle = '#ffffff';
        cropCtx.fillRect(0, 0, crop.width, crop.height);
        await page.render({ canvasContext: cropCtx, canvas: crop, viewport, transform: [1, 0, 0, 1, -left, -top] }).promise;
        const { canvas, ctx, pad } = make(crop.width, crop.height);
        ctx.drawImage(crop, pad, pad);
        crop.width = crop.height = 0;
        // Its pixels back to the PDF's units, through the page's own turn
        canvas.toPdf = (px, py) => viewport.convertToPdfPoint(px - pad + left, py - pad + top);
        return canvas;
      } catch {
        // Drawn from the page on screen instead
      }
    }
    const img = imgRefs.current[`${doc.id}-${item.page + 1}`];
    if (!img?.naturalWidth) return null;
    const sw = (r.width / 100) * img.naturalWidth;
    const sh = (r.height / 100) * img.naturalHeight;
    const k = Math.max(1, Math.min(4, 100 / Math.max(1, sh)));
    const { canvas, ctx, pad } = make(sw * k, sh * k);
    ctx.imageSmoothingQuality = 'high';
    const sx = (r.left / 100) * img.naturalWidth;
    const sy = (r.top / 100) * img.naturalHeight;
    ctx.drawImage(img, sx, sy, sw, sh, pad, pad, canvas.width - 2 * pad, canvas.height - 2 * pad);
    // Its pixels back to the PDF's units: to the drawn page's, then through
    // the page's view (turn and all)
    const [a, b, c, d, e0, f0] = item.view.transform;
    const det = a * d - b * c;
    canvas.toPdf = (px, py) => {
      const vx = (sx + ((px - pad) / (canvas.width - 2 * pad)) * sw) * (item.view.width / img.naturalWidth);
      const vy = (sy + ((py - pad) / (canvas.height - 2 * pad)) * sh) * (item.view.height / img.naturalHeight);
      return [(d * (vx - e0) - c * (vy - f0)) / det, (-b * (vx - e0) + a * (vy - f0)) / det];
    };
    return canvas;
  };

  const reading = useRef(new Map()); // document and picture id -> its read, under way
  const readPicture = (item, opts) => {
    const key = `${doc.id}:${item.id}`;
    if (!reading.current.has(key)) {
      const run = readPictureNow(item, opts).finally(() => reading.current.delete(key));
      reading.current.set(key, run);
    }
    return reading.current.get(key);
  };
  const readPictureNow = async (item, { quiet = false } = {}) => {
    // (drawn and read once nothing moves: reading the pictures as find
    // opened stalled the panel's opening)
    await whenStill();
    const canvas = await pictureCanvas(item);
    if (!canvas) return;
    // Its lines (a header's value can run onto a second line); one line
    // read on its own if the block reads nothing
    let lines = [];
    try {
      lines = await readBlock(canvas);
      if (!lines.length) {
        const found = await readLine(canvas);
        if (found?.text && Number.isFinite(found.baseline) && found.baseline > found.top) {
          lines = [{ text: found.text, x0: found.left, x1: found.right, y0: found.baseline, y1: found.baseline, cap: found.baseline - found.top }];
        }
      }
    } catch (err) {
      if (!quiet) toast(err?.code === 'library' ? err.message : "couldn't read this picture — type the new words", { warn: true });
      lines = [];
    }
    // A line Tesseract wasn't sure of is read again as close-ups at three
    // sizes, from the picture as drawn and made black on white, and the
    // readings vote letter by letter (votedReading): each gets different
    // letters wrong in tiny print ("Dade", "Dale"), most get each one right
    if (lines.some(l => (l.sure ?? 100) < 90)) {
      let ink = null;
      try {
        for (const l of lines) {
          if ((l.sure ?? 100) >= 90) continue;
          if (!ink) ink = await inkCopy(canvas).catch(() => null);
          const readings = [{ text: l.text, sure: l.sure }];
          for (const [from, size] of [[canvas, 48], [ink, 48], [canvas, 32], [canvas, 72]]) {
            if (!from) continue;
            await whenStill();
            readings.push(await rereadLine(from, l, size).catch(() => null));
          }
          const voted = votedReading(readings);
          if (voted?.text) l.text = voted.text;
        }
      } finally {
        if (ink) ink.width = ink.height = 0;
      }
    }
    lines.forEach((l) => { l.text = headerLabel(l.text); });
    if (!lines.length) {
      // Nothing read: typed into as it is (its box was kept see-through
      // while it was being read)
      canvas.width = canvas.height = 0;
      setDoc(prev => (!prev || prev.id !== doc.id ? prev : {
        ...prev,
        pages: prev.pages.map(p => (p.num !== item.page + 1 ? p : { ...p, items: p.items.map(q => (q.id === item.id ? { ...q, read: true } : q)) })),
      }));
      return;
    }
    // Canvas pixels → the PDF's units (the picture was drawn upright on
    // screen, which on a turned page isn't the PDF's own up)
    const { pad } = canvas;
    const toPdf = canvas.toPdf;
    // Each line takes its own band of the picture (to the middle of the
    // gap to the next), which is what's covered when it's changed
    const bands = lines.map((l, i) => {
      const top = i ? (lines[i - 1].y0 + (l.y0 - l.cap)) / 2 : pad;
      const bottom = i < lines.length - 1 ? (l.y0 + (lines[i + 1].y0 - lines[i + 1].cap)) / 2 : canvas.height - pad;
      return [Math.max(pad, top), Math.min(canvas.height - pad, bottom)];
    });
    await whenStill(); // (the colours are read on the page's thread)
    const reads = lines.map((l, i) => {
      // Its baseline from start to end, and how tall its letters stand
      const [sx, sy] = toPdf(l.x0, l.y0);
      const [ex, ey] = toPdf(l.x1, l.y1);
      const [tx, ty] = toPdf(l.x0, l.y0 - l.cap);
      const size = Math.max(2, Math.hypot(tx - sx, ty - sy) / 0.72); // tall letters stand ~0.72 of the size
      const pdf = { x: sx, y: sy, size, width: Math.hypot(ex - sx, ey - sy), ascent: 0.9, descent: -0.22, angle: Math.atan2(ey - sy, ex - sx) };
      const [bt, bb] = bands[i];
      // Its band of the picture, straight in the PDF (its four corners' bounds)
      const corners = [[pad, bt], [canvas.width - pad, bt], [pad, bb], [canvas.width - pad, bb]].map(([px, py]) => toPdf(px, py));
      const own = {
        x0: Math.min(...corners.map(q => q[0])), x1: Math.max(...corners.map(q => q[0])),
        y0: Math.min(...corners.map(q => q[1])), y1: Math.max(...corners.map(q => q[1])),
      };
      const picture = lines.length === 1 ? item.picture : { ...own, rect: rectFor(own, item.view), band: [(bt - pad) / (canvas.height - 2 * pad), (bb - pad) / (canvas.height - 2 * pad)] };
      // Its colours, read sharp from its own band (small letters blur on the page on screen)
      const colors = colorsIn(canvas, pad, Math.round(bt), canvas.width - 2 * pad, Math.max(1, Math.round(bb - bt)));
      return {
        ...item,
        id: lines.length === 1 ? item.id : `${item.id}-${i}`,
        read: true,
        str: l.text,
        colors,
        picture,
        pdf,
        box: { ...boxFor(pdf, item.view), sample: picture.rect },
      };
    });
    canvas.width = canvas.height = 0;
    setDoc(prev => (!prev || prev.id !== doc.id ? prev : {
      ...prev,
      pages: prev.pages.map(p => (p.num !== item.page + 1 ? p : { ...p, items: p.items.flatMap(q => (q.id === item.id ? reads : [q])) })),
    }));
    if (docRef.current?.id !== doc.id) return;
    // The line that was tapped (the tap's height in the picture)
    const at = tapAt.current?.id === item.id ? tapAt.current.y : 0;
    // (its band's place down the drawn picture, which is upright as on screen)
    const pick = reads.find(r => r.picture.band && r.picture.band[0] <= at && at <= r.picture.band[1] + 1e-6) || reads[0];
    // A change typed in before its lines were read goes onto that line (and
    // so do the undo steps that name it)
    if (pick.id !== item.id) {
      const move = (e) => {
        if (!e[item.id]) return e;
        const { [item.id]: change, ...rest } = e;
        return { ...rest, [pick.id]: change };
      };
      setEdits(move);
      setHistory(h => ({ past: h.past.map(move), future: h.future.map(move) }));
    }
    // Still being changed: that line, its words and colours
    if (editingRef.current === item.id) {
      if (pick.id !== item.id) setEditing(pick.id);
      setDraft(d => (d === '' ? pick.str : d));
      if (!editsRef.current[item.id]) setDraftColors(pick.colors);
    }
  };

  // A new line an undo or redo still names isn't dropped (it'd come back
  // with nothing to show it on)
  const inHistory = (id) => history.past.some(e => e[id]) || history.future.some(e => e[id]);
  const inHistoryRef = useRef(inHistory);
  inHistoryRef.current = inHistory;
  // The line being changed, saved; the box closes on blur (Enter, a tap
  // elsewhere), or moves on to the next line (Tab)
  const commit = (item) => {
    if (cancelled.current) { // Escape: the blur that follows doesn't save
      cancelled.current = false;
      return;
    }
    // Tab: already saved, and moved on to another line
    if (editingRef.current !== item.id) return;
    // A new line with nothing in it yet, its box left for the panel (the
    // size box, say): kept open, not dropped
    if (item.added && !draft.trim() && performance.now() - panelPress.current < 800) return;
    setEditing(null);
    finish(item);
  };
  const finish = (item) => {
    // (looked at — left by Enter, a tap elsewhere, Tab or Shift + Enter: no
    // longer marked as maybe misread)
    if (item.unsure) {
      setDoc(prev => (!prev ? prev : {
        ...prev,
        pages: prev.pages.map(q => (q.num !== item.page + 1 ? q : { ...q, items: q.items.map(it => (it.id === item.id ? { ...it, unsure: false } : it)) })),
      }));
    }
    const text = draft;
    if (item.added && !text.trim() && !edits[item.id]) {
      if (!inHistory(item.id)) dropAdded(item);
      return;
    }
    const colors = draftColors;
    const style = cleanStyle(draftStyle);
    const next = { ...edits };
    // (one of the PDF's lines with its words as they were stays a change
    // while it has a look of its own)
    // (nor a picture not read yet: its words aren't known, and kept as ''
    // the change blanked the line once they were)
    if (text === item.str && (item.added || !style || (item.picture && !item.read))) delete next[item.id];
    else next[item.id] = { text, bg: colors.bg, ink: colors.ink, ...(style ? { style } : {}) };
    if (next[item.id]) justKept.current = item.id;
    reflow(next, edits);
    // Only a real change is a step to undo
    // (in any line: words typed at a paragraph line's end all run on to
    // the next line, and the line typed in reads as it did — judged by
    // that line alone, the change was dropped)
    const ids = new Set([...Object.keys(edits), ...Object.keys(next)]);
    if ([...ids].every(id => (edits[id]?.text ?? null) === (next[id]?.text ?? null) && sameStyle(edits[id]?.style, next[id]?.style))) return;
    changeEdits(next);
  };

  const save = async (e) => {
    if (e.detail) e.currentTarget.blur();
    if (!doc || busy) return;
    setBusy(true);
    try {
      await workShown();
      const lib = await loadPdfLib();
      const { PDFDocument, StandardFonts, rgb, degrees, pushGraphicsState, popGraphicsState, setCharacterSqueeze, setCharacterSpacing, setWordSpacing } = lib;
      const pdf = await PDFDocument.load(doc.bytes);
      // Standard fonts, and the PDF's own fonts (written with fontkit), once each
      const fonts = new Map();
      const getFont = async (key) => {
        if (!fonts.has(key)) fonts.set(key, await pdf.embedFont(StandardFonts[key]));
        return fonts.get(key);
      };
      let fontkit = null;
      // A font picked from the add text menu: its file written in (just the
      // letters used)
      const faces = new Map();
      const getFace = async ({ face, bold, italic }) => {
        const id = `${face}-${bold ? 'b' : 'r'}${italic ? 'i' : ''}`;
        if (!faces.has(id)) {
          let font = null;
          try {
            const bytes = await loadTextFont(face, bold, italic);
            if (bytes) {
              fontkit = fontkit || (await loadLibrary(() => import('@pdf-lib/fontkit'), { reload: false })).default;
              pdf.registerFontkit(fontkit);
              font = await pdf.embedFont(bytes, { subset: true });
            }
          } catch {
            font = null;
          }
          faces.set(id, font);
        }
        return faces.get(id);
      };
      const originals = new Map();
      const getOriginal = async (key) => {
        if (!originals.has(key)) {
          let font = null;
          try {
            fontkit = fontkit || (await loadLibrary(() => import('@pdf-lib/fontkit'), { reload: false })).default;
            pdf.registerFontkit(fontkit);
            font = await pdf.embedFont(doc.fonts[key].unicode.data, { subset: false });
          } catch {
            font = null;
          }
          originals.set(key, font);
        }
        return originals.get(key);
      };
      const color = (c) => rgb(c[0] / 255, c[1] / 255, c[2] / 255);
      let lost = false;
      const all = doc.pages.flatMap(p => p.items);
      // The old words themselves come out of the page first (so copy, search
      // and what's drawn behind them are right); a line that can't come out
      // whole gets a patch over it instead
      const gone = new Set();
      // (with the standard fonts' widths, which files using them leave out)
      const textLib = { ...lib, standardFonts: await import('@pdf-lib/standard-fonts').catch(() => null) };
      doc.pages.forEach((p) => {
        const boxes = p.items.filter(item => (edits[item.id] || pushes.has(item.id)) && !item.picture && !item.added && !item.scan && !item.annot).map(item => ({ id: item.id, ...item.pdf, ...item.run, letter: item.letter || 0, gaps: (String(item.str || '').trim().match(/\s+/g) || []).length }));
        if (!boxes.length) return;
        try {
          removeText(textLib, pdf.getPage(p.num - 1), boxes).forEach(id => gone.add(id));
        } catch {
          // Left in: patched over
        }
      });
      // Changed words in an annotation: it comes off the page (nothing to
      // patch over); kept on, it gets the patch like the rest
      const { PDFRef } = await loadPdfLib();
      const dropped = new Set();
      all.forEach((item) => {
        if (!edits[item.id] || !item.annot || gone.has(item.id)) return;
        const off = dropAnnot(pdf, pdf.getPage(item.page), item.annot.id, PDFRef);
        // (every line of it: it's gone whole)
        if (off) {
          dropped.add(`${item.page}:${item.annot.id}`);
          all.forEach((q) => { if (q.annot?.id === item.annot.id && q.page === item.page) gone.add(q.id); });
        }
      });
      // Every patch first, then every line's words: a patch (a moved piece's
      // old spot, a longer line's own) drawn after the words of the piece
      // before it on the line was drawn over them
      const written = new Map(); // (each written line's new width)
      // (and between the two, the highlights carried along with a line:
      // over the patches, under the words — pass 2)
      // Words gone onto two lines (`wrap`): the second is written as a line
      // of its own under the first — a new line's way, covering nothing
      fits.current.forEach((fit, id) => {
        const raw = fit.wrap && !id.includes('~w') ? all.find(q => q.id === id) : null;
        const e = raw && edits[id];
        if (!e || e.style?.move || e.style?.size) return;
        const st = styled(raw, e.style);
        fit.wrap.slice(1).forEach((words, n) => {
        all.push({ ...raw, id: `${id}~w${n}`, added: true, str: '', rule: null, struck: null, parts: null, just: null, annot: null, run: null, pdf: { ...st.pdf, x: st.pdf.x - (fit.lead || 0), y: st.pdf.y - (fit.step || 1.2) * st.pdf.size * (n + 1) }, font: st.font, wrapEdit: { ...e, text: words, style: { ...e.style, match: false, mark: false } } });
        fits.current.set(`${id}~w${n}`, { squeeze: fit.squeeze, size: 0 });
        });
      });
      for (const pass of [0, 2, 1]) for (const raw of all) {
        // (an unchanged line of an annotation taken off: written back as it was)
        const kept = !edits[raw.id] && raw.annot && dropped.has(`${raw.page}:${raw.annot.id}`);
        // (or a piece pushed along its line by a longer one before it)
        let edit = edits[raw.id] || raw.wrapEdit || (kept ? { text: raw.str, ink: raw.annot.ink || [0, 0, 0], bg: [255, 255, 255] } : null) || pushedEdit(raw);
        if (!edit) continue;
        const two = !raw.wrapEdit && !edit.style?.move && !edit.style?.size ? fits.current.get(raw.id)?.wrap : null;
        if (two) edit = { ...edit, text: two[0] };
        // (a new line as its panel set it: font, size, place)
        // (pushed along its line: by the widths written, once they're known)
        const movers = pushFrom.current.get(raw.id);
        const pushed = pass !== 0 && movers && movers.every(m => written.has(m.id))
          ? movers.reduce((t, m) => t + written.get(m.id) - m.pdf.width, movers.extra || 0) : null;
        const [mr = 0, mu = 0] = edit.style?.move || [];
        const fitted = pushStyle(raw.id, edit.style);
        const item = styled(raw, pushed === null ? fitted : { ...fitted, move: [mr + pushed, mu] });
        const page = pdf.getPage(item.page);
        const { x, y, size, width, ascent, descent, angle = 0 } = item.pdf;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const turn = degrees((angle * 180) / Math.PI);
        const at = (along) => ({ x: x + along * cos, y: y + along * sin });
        const patch = (o) => { if (pass === 0) page.drawRectangle(o); };

        // Best: the PDF's own font (its real-letter copy), when it has every letter
        // (or another subset of its typeface that has the letters: `writerKey`)
        const ownKey = writerKey(doc.fonts, item.fontKey, edit.text) || item.fontKey;
        const info = doc.fonts?.[ownKey];
        // (with the subset's ligatures where it hasn't the letters: `ligatedFor`)
        const ownText = ligatedFor(info, edit.text);
        let original = ownText ? await getOriginal(ownKey) : null;
        const kit = original?.embedder?.font;
        if (original && kit?.hasGlyphForCodePoint && [...ownText].some(ch => ch !== ' ' && ch !== '\u00a0' && !kit.hasGlyphForCodePoint(ch.codePointAt(0)))) original = null;

        let runs = []; // [{ text, along }] to write, and how wide it all is
        let newWidth = 0;
        let font;
        // (in the order it's drawn: right-to-left words were saved backwards)
        const { text: drawnText, rtl } = visualOrder(original && ownText ? ownText : edit.text);
        let squeeze = 1;
        let track = 0; // space after each letter (letter-spaced print)
        // (a justified line's words spread over its width again: see lookOf)
        // (pushed along its row, it still ends where it did: that much less wide)
        // (or the first of a wrap's lines in a justified paragraph: `flush`)
        const flushTo = two && !raw.just ? fits.current.get(raw.id)?.flush || 0 : 0;
        const justTo = flushTo || (raw.just && (!item.moved || item.shoved) && !item.restyled && (!lastNow.has(item.id) || raw.just.hard) ? shares.current.get(raw.id)?.width ?? Math.max(0, raw.just.width + (tailRoom.get(raw.id) || 0) - (typeof item.shoved === 'number' ? item.shoved : 0)) : 0);
        const gapsIn = (t) => (t.trim().match(/ /g) || []).length;
        let wordGap = 0; // (added to each space: `Tw`, or the words placed apart)
        if (original) {
          // Word by word, in the font's own codes; the spaces are the PDF's own width
          font = original;
          // (the page's own letter-spacing: after every letter and space)
          if (raw.letter && !item.restyled) track = raw.letter * size;
          const lay = (extra) => {
            runs = [];
            newWidth = 0;
            const space = (info.spaceWidth || info.spaceGuess || 0.278) * size + extra + track;
            let word = '';
            const flush = () => {
              if (!word) return;
              runs.push({ text: word, along: newWidth });
              newWidth += original.widthOfTextAtSize(word, size) + track * [...word].length;
              word = '';
            };
            for (const ch of drawnText) {
              if (ch === ' ' || ch === '\u00a0') { flush(); newWidth += space; } else word += ch;
            }
            flush();
            // (the line ends at its last letter, as the page's own lines
            // are read: the spacing after it is no part of its width — a
            // justified line was spread to end a letter-spacing short)
            if (track > 0 && newWidth > track) newWidth -= track;
          };
          lay(0);
          const gaps = gapsIn(drawnText);
          if (justTo && gaps && newWidth < justTo && newWidth >= justTo * (raw.just?.hard ? 0 : justFill(edit.text))) lay((justTo - newWidth) / gaps);
          else if (raw.hscale && !item.restyled && !fits.current.get(raw.id)?.unfit) {
            squeeze = raw.hscale;
            newWidth *= squeeze;
            runs.forEach((r) => { r.along *= squeeze; });
          }
        } else {
          // Else the closest standard font, squeezed to the original's room
          font = (item.font.face && await getFace(item.font)) || await getFont(standardFontKey(item.font));
          let safe = encodable(font, drawnText);
          // Letters the stand-in can't write at all (another script: a
          // Hebrew line given a new figure the PDF's font hasn't): each
          // letter the PDF's own font has is written in it, only the rest
          // in the stand-in — the whole line was saved as "2025 ????? ????"
          let mixed = null;
          if (safe.lost && info?.unicode?.data) {
            const own = await getOriginal(item.fontKey);
            const ok = own?.embedder?.font;
            if (ok?.hasGlyphForCodePoint) {
              const parts = [];
              let still = false;
              for (const ch of drawnText) {
                const space = ch === ' ' || ch === '\u00a0';
                const mine = !space && ok.hasGlyphForCodePoint(ch.codePointAt(0));
                const other = space || mine ? { text: ch, lost: false } : encodable(font, ch);
                still = still || other.lost;
                const f = space ? null : mine ? own : font;
                const last = parts[parts.length - 1];
                if (last && last.font === f) last.text += other.text; else parts.push({ font: f, text: other.text });
              }
              if (parts.some(q => q.font === own)) { mixed = parts; safe = { text: drawnText, lost: still }; }
            }
          }
          lost = lost || safe.lost;
          // (the old words measured in the stand-in too: any letter it can't
          // write, a minus sign say, threw and the whole save failed)
          const was = item.str ? encodable(font, item.str).text : '';
          const fitTo = raw.just && !raw.just.whole && !item.moved ? raw.just.words + raw.just.gaps * drawnWidth(font, ' ', size) : width;
          let fit = was && !item.restyled && !fits.current.get(raw.id)?.unfit && !raw.just?.hard ? fitWidth(fitTo, drawnWidth(font, was, size), [...was].length, raw.tracked) : { squeeze: 1, track: 0 };
          // (a justified line the page gave whole is wider than its letters
          // by its stretched spaces: they aren't stretched to fill it — its
          // spaces are, again; in the font's own standard face the letters
          // came out 1–2% wide and every word half a point off)
          // (nor narrowed to the room it has left once pushed, when its row
          // is fitted as one: it has the row's factor already — narrowed
          // twice, an italic run stood at 90% beside words at 95%, and the
          // row ended 5pt short of its margin)
          if (raw.just?.whole && !fit.track && (fit.squeeze > 1 || (item.shoved && fits.current.get(raw.id)?.squeeze < 1))) fit = { squeeze: 1, track: 0 };
          // (the page's own letter-spacing, in a stand-in too)
          if (raw.letter && !item.restyled && !fit.track) fit = { squeeze: 1, track: raw.letter * size };
          squeeze = fit.squeeze;
          track = fit.track;
          if (safe.text) runs = [{ text: safe.text, along: 0 }];
          // (not when it's written in two fonts: its words as typed may hold a
          // letter the stand-in can't measure — "ŵ" in a standard font threw,
          // and the whole save failed: "couldn't save: WinAnsi cannot encode")
          newWidth = safe.text && !mixed ? drawnWidth(font, safe.text, size) * squeeze + track * Math.max(0, [...safe.text].length - 1) : 0;
          if (mixed) {
            squeeze = 1;
            track = raw.letter && !item.restyled ? raw.letter * size : 0;
            runs = [];
            let pos = 0;
            mixed.forEach((q) => {
              const n = [...q.text].length;
              if (!q.font) { pos += ((info.spaceWidth || info.spaceGuess || 0.278) * size + track) * n; return; }
              runs.push({ text: q.text, along: pos, font: q.font });
              pos += (q.font === font ? drawnWidth(font, q.text, size) : q.font.widthOfTextAtSize(q.text, size)) + track * n;
            });
            newWidth = pos;
          }
          const gaps = mixed ? 0 : gapsIn(safe.text || '');
          if (justTo && gaps && newWidth < justTo && newWidth >= justTo * (raw.just?.hard ? 0 : justFill(edit.text))) {
            // (`Tw` is scaled with the letters: asked for less by as much)
            wordGap = (justTo - newWidth) / gaps / squeeze;
            newWidth = justTo;
            // (`Tw` only widens a one-byte font's space: one of the app's
            // own faces is written in two-byte codes, so its words are
            // placed apart instead — saved, the line came out ragged)
            if (!font?.embedder?.font?.getXAxisKerningForPair) {
              runs = [];
              let pos = 0;
              safe.text.split(/( +)/).forEach((part) => {
                if (!part) return;
                if (/^ +$/.test(part)) { pos += (drawnWidth(font, part, size) + wordGap * part.length) * squeeze; return; }
                runs.push({ text: part, along: pos });
                pos += drawnWidth(font, part, size) * squeeze;
              });
              wordGap = 0;
            }
          }
        }

        // (fitted to the room it has: its letters narrowed)
        const fit = fits.current.get(raw.id);
        if (fit && fit.squeeze < 1 && !edit.style?.move && !edit.style?.size) {
          squeeze *= fit.squeeze;
          newWidth *= fit.squeeze;
          runs.forEach((r) => { r.along *= fit.squeeze; });
        }
        // (a letter-spaced piece in the PDF's own font is reckoned with a
        // letter-spacing after its last letter; the page's pieces, as read,
        // end at their last letter: by its own width each piece after a
        // rewritten one stood that much further on — half a point a piece
        // along a letter-spaced row)
        // (not a piece spread to its share: that one is as wide as its share)
        if (pass === 0) written.set(raw.id, newWidth);
        // (its drawn underline: painted over where it was; a new one goes
        // under the words as they are now)
        const ruleOver = (r) => page.drawRectangle({ x: r.x0 - 0.4, y: r.y - r.h / 2 - 0.4, width: r.x1 - r.x0 + 0.8, height: r.h + 0.8, color: color(edit.bg), borderWidth: 0 });
        // (a rule through its middle likewise; one over only some of its
        // words is carried along when the line is moved whole)
        const carried = raw.parts && edit.text === raw.str && !item.pdf.angle && (Math.abs(item.pdf.x - raw.pdf.x) > 0.01 || Math.abs(item.pdf.y - raw.pdf.y) > 0.01) ? raw.parts : [];
        if (pass === 0) {
          if (raw.struck) ruleOver(raw.struck);
          carried.forEach(ruleOver);
        } else {
          carried.filter(r => !!r.tall === (pass === 2)).forEach(r => page.drawRectangle({ x: r.x0 + item.pdf.x - raw.pdf.x, y: r.y - r.h / 2 + item.pdf.y - raw.pdf.y, width: r.x1 - r.x0, height: r.h, color: color(r.ink), borderWidth: 0 }));
        }
        if (pass === 0 && raw.rule) {
          page.drawRectangle({ x: raw.rule.x0 - 0.4, y: raw.rule.y - raw.rule.h / 2 - 0.4, width: raw.rule.x1 - raw.rule.x0 + 0.8, height: raw.rule.h + 0.8, color: color(edit.bg), borderWidth: 0 });
        }

        // A right-to-left line keeps its right end where it was
        // (and so does one set flush right)
        const shift = item.picture ? 0 : rtl || item.align === 'right' ? width - newWidth : item.align === 'center' ? (width - newWidth) / 2 : 0;
        if (shift) runs.forEach((r) => { r.along += shift; });
        // A dotted leader drawn as dots (a web page's contents line, an
        // index): where the new words reach over it the dots are covered,
        // and where they stop short of it dots are added — at the leader's
        // own pitch, size and colour. A term made longer was written over
        // its dots; shorter, it left a gap before them.
        if (pass === 0 && !angle && !rtl && !item.picture && edit.text !== raw.str) {
          const leaders = (doc.pages.find(pp => pp.num - 1 === item.page)?.leaders || []).filter(l => l.y > raw.pdf.y - 0.2 * raw.pdf.size && l.y < raw.pdf.y + 0.6 * raw.pdf.size);
          const was0 = raw.pdf.x;
          const was1 = raw.pdf.x + raw.pdf.width;
          const now0 = x + shift;
          const now1 = x + shift + newWidth;
          const ink = (c) => (Array.isArray(c) && c.length >= 3 ? rgb(...c.slice(0, 3).map(v => (Math.max(...c.slice(0, 3)) > 1 ? v / 255 : v))) : rgb(0, 0, 0));
          leaders.forEach((l) => {
            const pad = l.s;
            // (the leader after the words)
            if (l.x0 > was1 - 1 && l.x0 - was1 < 1.5 * raw.pdf.size) {
              const gap = Math.max(1, l.x0 - was1);
              if (now1 + gap > l.x0) page.drawRectangle({ x: l.x0 - pad, y: l.y - pad, width: Math.min(l.x1 + pad, now1 + gap) - l.x0 + pad, height: l.s + 2 * pad, color: color(edit.bg), borderWidth: 0 });
              else for (let dx = l.x0 - l.pitch; dx > now1 + gap - 0.01; dx -= l.pitch) page.drawRectangle({ x: dx, y: l.y, width: l.w || l.s, height: l.s, color: ink(l.ink), borderWidth: 0 });
            }
            // (the leader before them: a page number held by its right end)
            if (l.x1 < was0 + 1 && was0 - l.x1 < 1.5 * raw.pdf.size) {
              const gap = Math.max(1, was0 - l.x1);
              if (now0 - gap < l.x1) page.drawRectangle({ x: Math.max(l.x0 - pad, now0 - gap), y: l.y - pad, width: l.x1 + pad - Math.max(l.x0 - pad, now0 - gap), height: l.s + 2 * pad, color: color(edit.bg), borderWidth: 0 });
              else for (let dx = (l.w ? l.x0 + Math.ceil((l.x1 - l.x0) / l.pitch) * l.pitch : l.x1 - l.s + l.pitch); dx + (l.w || l.s) < now0 - gap + 0.01; dx += l.pitch) page.drawRectangle({ x: dx, y: l.y, width: l.w || l.s, height: l.s, color: ink(l.ink), borderWidth: 0 });
            }
          });
        }
        // A rule or highlight on only some of its words, the words changed:
        // covered where it was, and drawn again under the same words as
        // they stand now (they stayed where they were, and the words moved
        // on under them: "The very underlined part…", the rule from "very")
        if (raw.parts && edit.text !== raw.str && !angle && !rtl && runs.length) {
          const each = [...drawnText.matchAll(/\S+/g)];
          const perWord = runs.length === each.length && runs.every((r, k) => r.text === each[k][0]);
          const spacesIn = (t) => (t.match(/ /g) || []).length;
          const alongAt = (c, end) => {
            if (perWord) {
              const k = each.findIndex(m => (end ? c > m.index && c <= m.index + m[0].length : c >= m.index && c < m.index + m[0].length));
              if (k >= 0) return runs[k].along + (c > each[k].index ? (runs[k].font || font).widthOfTextAtSize(runs[k].text.slice(0, c - each[k].index), size) * squeeze : 0);
            }
            const before = drawnText.slice(0, c);
            return runs[0].along + (drawnWidth(font, encodable(font, before).text, size) + track * [...before].length + wordGap * spacesIn(before)) * squeeze;
          };
          raw.parts.forEach((r) => {
            if (pass === 0) ruleOver(r);
            const now = wordsNow(raw.str, edit.text, r.words);
            const chars = now && wordChars(drawnText, now, r.words?.[2]);
            if (!chars || !!r.tall !== (pass === 2) || pass === 0) return;
            try {
              const p0 = alongAt(chars[0], false);
              const p1 = alongAt(chars[1], true);
              if (p1 > p0) page.drawRectangle({ x: x + p0 - (r.tall ? 0.1 * size : 0), y: r.y - r.h / 2 + y - raw.pdf.y, width: p1 - p0 + (r.tall ? 0.2 * size : 0), height: r.h, color: color(r.ink), borderWidth: 0 });
            } catch { /* (not measured: none drawn) */ }
          });
        }
        const pad = size * PAD;
        if (item.picture) {
          // A picture of text: covered whole (and as far as the new words reach)
          // (stretched to where the new words end, along their own way:
          // on a turned page that isn't the PDF's x — stretched along x, it
          // covered the lines below)
          const { x0, y0, x1, y1 } = item.picture;
          const endX = x + newWidth * cos;
          const endY = y + newWidth * sin;
          const lo = [Math.min(x0, endX), Math.min(y0, endY)];
          const hi = [Math.max(x1, endX), Math.max(y1, endY)];
          // (only along the words: across them it keeps the picture's band)
          if (Math.abs(cos) > Math.abs(sin)) { lo[1] = y0; hi[1] = y1; } else { lo[0] = x0; hi[0] = x1; }
          patch({
            x: lo[0] - 0.5,
            y: lo[1] - 0.5,
            width: hi[0] - lo[0] + 1,
            height: hi[1] - lo[1] + 1,
            color: color(edit.bg),
            borderWidth: 0,
          });
        } else if (!gone.has(item.id) && item.moved) {
        // One of the PDF's lines moved or resized: its old words covered
        // where they were
        const b = { ...raw.pdf, ...raw.run };
        const bp = b.size * PAD;
        const up = b.descent * b.size - bp;
        patch({
          x: b.x - bp * cos - up * sin,
          y: b.y - bp * sin + up * cos,
          width: b.width + bp * 2,
          height: (b.ascent - b.descent) * b.size + bp * 2,
          rotate: turn,
          color: color(edit.bg),
          borderWidth: 0,
        });
        } else if (!gone.has(item.id) && (!item.added || edit.style?.match)) {
        // The patch's corner: back along the baseline and down from it, turned with the text
        const along = Math.min(0, shift) - pad;
        const up = descent * size - pad;
        patch({
          x: x + along * cos - up * sin,
          y: y + along * sin + up * cos,
          width: Math.max(width, newWidth) + pad * 2,
          height: (ascent - descent) * size + pad * 2,
          rotate: turn,
          color: color(edit.bg),
          borderWidth: 0,
        });
        }
        if (pass !== 1) continue;
        // Highlighted: its box filled, as long as its words
        if (edit.style?.mark && !item.picture) {
          const along = Math.min(0, shift) - pad;
          const up = descent * size - pad;
          page.drawRectangle({
            x: x + along * cos - up * sin,
            y: y + along * sin + up * cos,
            width: Math.max(width, newWidth) + pad * 2,
            height: (ascent - descent) * size + pad * 2,
            rotate: turn,
            color: color(MARK),
            borderWidth: 0,
          });
        }
        // (a justified line written in the PDF's own font — its words
        // placed one by one, or narrowed to its room with plain spaces —
        // says so in the file: a word spacing that does nothing in such a
        // font (`Tw` moves only a one-byte font's space), read back as
        // "this line is justified". Opened again, a rewritten row's last
        // piece and an indented clause had no neighbour to be told by, and
        // came back short of their margin.)
        const justMark = original && (raw.just || flushTo) && !item.restyled && !wordGap && (!lastNow.has(item.id) || raw.just?.hard) ? 0.05 * size : 0;
        // (in a stand-in font, where a word spacing does widen the spaces:
        // a hundredth of a point and a bit — nothing to the eye, and read
        // back as the mark. A ReportLab report's justified rows, narrowed to
        // fit longer words, came back ragged when the words were shortened.)
        const stdMark = !original && raw.just && !item.restyled && !wordGap && (!lastNow.has(item.id) || raw.just?.hard) ? 0.012 : 0;
        const spaced = squeeze !== 1 || track || wordGap || justMark || stdMark;
        if (spaced) {
          page.pushOperators(pushGraphicsState());
          if (squeeze !== 1) page.pushOperators(setCharacterSqueeze(squeeze * 100));
          if (track) page.pushOperators(setCharacterSpacing(track));
          if (wordGap || justMark || stdMark) page.pushOperators(setWordSpacing(wordGap || justMark || stdMark));
        }
        // (the PDF's own upright letters, slanted as the page had them)
        const sheared = original && item.slant ? { ySkew: degrees(12) } : null;
        runs.forEach((r) => page.drawText(r.text, { ...at(r.along), size, font: r.font || font, color: color(inkOf(edit, edit.style)), rotate: turn, ...sheared }));
        if (spaced) page.pushOperators(popGraphicsState());
        // Underlined / struck through: a bar as long as the words
        if (newWidth > 0) {
          const bar = (up) => page.drawRectangle({
            x: x + shift * cos - up * sin,
            y: y + shift * sin + up * cos,
            width: newWidth,
            height: RULE * size,
            rotate: turn,
            color: color(inkOf(edit, edit.style)),
            borderWidth: 0,
          });
          if (edit.style?.underline || raw.rule) bar(-(UNDER + RULE) * size);
          if (edit.style?.strike || raw.struck) bar((STRIKE - RULE / 2) * size);
        }
      }
      const out = await pdf.save();
      // Closed (or another PDF opened) while saving: nothing comes of it
      if (docRef.current?.id !== doc.id) return;
      setBusy(false);
      if (await saveFiles([{ blob: new Blob([out], { type: 'application/pdf' }), name: `${baseName(doc.name)}-edited.pdf` }]) === 'cancelled') return;
      flagDone('save');
      if (lost) toast('some characters aren\'t in the font and were saved as "?"', { warn: true });
    } catch (err) {
      toast(`couldn't save${err?.message ? `: ${err.message}` : ''}`, { warn: true });
    } finally {
      setBusy(false);
    }
  };

  // Lines that are their paragraph's last now: the line under each gave
  // all its words up (a paragraph of two lines made one). Such a line
  // isn't spread to its old width, justified though it was — "4.69% fixed
  // until 30 April 2029, then our SVR, currently 7.24%" stood across its
  // cell with gaps a word wide.
  const spills = useRef(new Map()); // (lines grown past their old end onto another ground: the patch only where the old words were)
  const grounds = useRef(new Map()); // (a dark ground's reach either side of a line: `groundOf`)
  const lastNow = useMemo(() => {
    const out = new Set();
    if (!doc) return out;
    const gone = (q) => !!edits[q.id] && !String(edits[q.id].text ?? '').trim();
    doc.pages.forEach((p) => {
      if (!p.items.some(gone)) return;
      flowsOf(p.items).forEach((row) => {
        if (!(row.under && row.under.items.every(gone) && !row.items.every(gone))) return;
        // (a line that ends a sentence: one whose words break off — a
        // column's foot, the sentence going on at the next column's top —
        // is no paragraph's last line, and stays spread as it was)
        // (piece by piece: the lines of three columns on one baseline are
        // one row here — only what stands over the emptied line counts)
        const over = row.items.filter(q => q.pdf.x < row.under.x1 && q.pdf.x + q.pdf.width > row.under.x0);
        const tail = over[over.length - 1];
        if (!tail || !/[.!?:;…]["'”’)\]]*\d*\s*$/.test(String(edits[tail.id]?.text ?? tail.str))) return;
        over.forEach(q => out.add(q.id));
      });
    });
    return out;
  }, [doc, edits]);
  // A justified piece whose row's later pieces all gave their words up (a
  // bold run at the row's end gone down a row as its paragraph re-broke)
  // is the row's last now: its room reaches the row's old end — spread to
  // its own old width, the row ended short in a flush paragraph.
  const tailRoom = useMemo(() => {
    const out = new Map();
    if (!doc) return out;
    const gone = (q) => !!edits[q.id] && !String(edits[q.id].text ?? '').trim();
    doc.pages.forEach((p) => {
      if (!p.items.some(gone)) return;
      flowsOf(p.items).forEach((row) => {
        if (row.items.length < 2) return;
        let k = row.items.length - 1;
        while (k > 0 && gone(row.items[k])) k--;
        const q = row.items[k];
        if (k === row.items.length - 1 || !q.just || gone(q)) return;
        const more = row.x1 - (q.pdf.x + q.pdf.width);
        if (more > 0) out.set(q.id, more);
      });
    });
    return out;
  }, [doc, edits]);
  // How words are shown: in the PDF's own font when it has every letter,
  // else in the closest standard font
  // squeezed or stretched to take the original's room
  const lookOf = (item, text, typing = false, fonts = doc?.fonts) => {
    const stand = cssFont(item.font);
    // (or another subset of its typeface that has the letters: `writerKey`)
    const info = fonts?.[(!typing && text && writerKey(fonts, item.fontKey, text)) || item.fontKey];
    // (with the subset's ligatures where it hasn't the letters)
    if (!typing && info?.family && text && !originalCanWrite(info, text)) text = ligatedFor(info, text) || text;
    // The PDF's own font (its real-letter copy): when it has every letter, or
    // while typing (any letter it lacks shows in the stand-in meanwhile)
    // A justified line stays justified: the room its new words leave is
    // spread over its spaces (`word`, in ems, as the look's squeeze scales
    // it) — when they take 60% of its width or more (85% where they end a
    // sentence: `justFill`), and no more than all
    // of it. Not while it's typed in (the caret would jump about).
    const spread = (css, squeeze, track, base = 0) => {
      // (`hard`: a line the page spread right across its column — one
      // ended by a line break in a justified paragraph: spread again
      // whatever its words fill, as the lines beside it are)
      if (!item.just || typing || (item.moved && !item.shoved) || item.restyled || (lastNow.has(item.id) && !item.just.hard)) return 0;
      const gaps = (text.trim().match(/ /g) || []).length;
      // (pushed along its row by the pieces before it, a justified piece
      // still ends where it did — its margin: that much less wide. Spread
      // to its old width, it ran 40pt past the margin.)
      const room = (shares.current.get(item.id)?.width ?? Math.max(0, item.just.width + (tailRoom.get(item.id) || 0) - (typeof item.shoved === 'number' ? item.shoved : 0))) / item.pdf.size;
      const natural = (cssWidthEm(css.letterSpacing ? { ...css, letterSpacing: undefined } : css, text) + base * gaps) * squeeze + (track || 0) * Math.max(0, [...text].length - 1);
      return gaps && natural < room && natural >= room * (item.just.hard ? 0 : justFill(text)) ? (room - natural) / gaps / squeeze : 0;
    };
    // (`base`: what the PDF's own space is wider or narrower by than the
    // browser's for its font — the save writes the PDF's, and a full line
    // came out 5pt longer on screen than in the saved file)
    const spaced = (look, base = 0) => {
      const word = spread(look.css, look.squeeze, look.track, base) + base;
      return Math.abs(word) > 0.0005 ? { ...look, css: { ...look.css, wordSpacing: `${word.toFixed(4)}em` }, word } : look;
    };
    if (info?.family && (typing || originalCanWrite(info, text))) {
      // (slanted by the page: its upright letters, slanted here too)
      const css = { fontFamily: `"${info.family}", ${stand.fontFamily}`, fontWeight: 400, fontStyle: item.slant ? 'oblique' : 'normal' };
      // (a font that doesn't say how wide its space is: as wide as the
      // spaces of the first of its lines met — the line's width less its
      // words', shared among its gaps; kept with the font, for the save
      // too. By the usual 0.278em a heading's second word was written
      // 1.1pt further on than it stood.)
      if (!(info.spaceWidth > 0) && info.spaceGuess === undefined && !item.just && !item.added && !item.tracked && !item.letter && item.str) {
        const words = item.str.trim().split(/ +/);
        if (words.length > 1) {
          const guess = (item.pdf.width / item.pdf.size - words.reduce((t, w) => t + cssWidthEm(css, w), 0)) / (words.length - 1);
          info.spaceGuess = guess > 0.12 && guess < 0.5 ? guess : null;
        }
      }
      // (a font this editor wrote has no space at all: the browser draws
      // its missing letter there, 0.6 or a whole em wide — however far off,
      // it's put right. Taken for too far off to be believed, every line
      // of a saved file measured a fifth too wide: a paragraph made
      // shorter took no words up, and on screen its words stood apart.)
      const own = info.spaceWidth > 0 ? info.spaceWidth : info.spaceGuess || 0;
      const off = own > 0 ? own - cssWidthEm(css, ' ') : 0;
      // (the page's own letter-spacing, kept: `letter`)
      const lsp = item.letter && !item.restyled ? item.letter : 0;
      return spaced({ css: lsp ? { ...css, letterSpacing: `${lsp.toFixed(4)}em` } : css, text, squeeze: item.hscale && !item.restyled && !fits.current.get(item.id)?.unfit ? item.hscale : 1, ...(lsp ? { track: lsp } : null) }, Math.abs(off) < (info.spaceWidth > 0 ? 0.2 : 1.2) ? off : 0);
    }
    // (a justified line's stand-in is fitted to its words, not to the line
    // with its stretched spaces: it was stretched an eighth to fill them)
    const room = item.just && !item.just.whole ? (item.just.words + item.just.gaps * cssWidthEm(stand, ' ') * item.pdf.size) / item.pdf.size : item.pdf.width / item.pdf.size;
    let fit = item.restyled || fits.current.get(item.id)?.unfit ? { squeeze: 1, track: 0 } : fitWidth(room, cssWidthEm(stand, item.str), [...item.str].length, item.tracked);
    if (item.just?.whole && !fit.track && (fit.squeeze > 1 || (item.shoved && fits.current.get(item.id)?.squeeze < 1))) fit = { squeeze: 1, track: 0 };
    // (nor a line spread right across its column — `hard`: its words'
    // widths as the page gives them reach to the next word, and the
    // stand-in was taken for letter-spaced print: "S i g n e d  f o r")
    if (item.just?.hard) fit = { squeeze: 1, track: 0 };
    if (item.letter && !item.restyled && !fit.track) fit = { squeeze: 1, track: item.letter };
    // (spaced out like the original: letter-spaced print stays letter-spaced)
    return spaced({ css: fit.track ? { ...stand, letterSpacing: `${fit.track.toFixed(4)}em` } : stand, text, squeeze: fit.squeeze, track: fit.track });
  };

  // ── Words that run on ──
  // A sentence with a bold, italic or coloured word in it is several
  // pieces to pdf.js (each font its own), so several lines to change here.
  // One of them changed, longer or shorter, the pieces after it on its
  // line move along by the difference (`pushes`: id → PDF units to the
  // right) — longer, it was written over the next piece ("expected inside"
  // over the start of the bold words after it); shorter, a gap was left.
  // A piece follows the one before when it starts where that one ends
  // (less than 0.6em on, the same baseline): a table's next cell doesn't.
  // Worked out from the changes, never kept in them: a pushed piece is
  // drawn (and saved) as one moved — its old words covered, itself drawn
  // apart — and goes back by itself when the change does.
  // (`pushFrom`: the changed pieces before each pushed one — the save works
  // the push out again from the widths it writes, in the PDF's own font:
  // by the browser's, a space after a changed piece came out a point
  // short, and the saved line read back with its words run together)
  // Room: a changed piece grown longer than the room it has — up to the
  // next thing on its row that isn't part of its sentence (a table's next
  // cell), or half an em short of the page's edge, less what follows it in
  // its sentence — is fitted to it (`fits`: id → { squeeze, size }): its
  // letters narrowed, to 75% at most, then set smaller, to 70% at most
  // (together about half the width); longer still, it runs over as it
  // did. "Extra large widget" for "Widget" lay over the quantity and the
  // price beside it; a longer line at the margin ran off the page.
  const pushFrom = useRef(new Map());
  const fits = useRef(new Map());
  const shares = useRef(new Map()); // id → { dx, width }: a piece's share of a justified row
  // (leaders of dots whose words before them grew: drawn under those words)
  const leadsUnder = useRef(new Set());
  // (a standard font is this editor's stand-in only among lines in the
  // PDF's own fonts — its block has some: in a PDF set all in Helvetica,
  // every line was "one this editor wrote", and a block's widest line
  // never counted as its edge — a form's option made a little longer was
  // narrowed with the row empty beside it)
  const pushes = useMemo(() => {
    const out = new Map();
    const fromMap = new Map();
    const fitMap = new Map();
    shares.current = new Map();
    pushFrom.current = fromMap;
    fits.current = fitMap;
    const spillMap = new Map();
    spills.current = spillMap;
    const under = new Set();
    leadsUnder.current = under;
    if (!doc) return out;
    const widthOf = (item, text) => {
      const look = lookOf(item, text);
      const n = [...text].length;
      const gaps = look.word ? (text.trim().match(/ /g) || []).length : 0;
      return (cssWidthEm(look.css.letterSpacing ? { ...look.css, letterSpacing: undefined } : look.css, text) * (look.squeeze || 1) + (look.track || 0) * Math.max(0, n - 1) + (look.word || 0) * (look.squeeze || 1) * gaps) * item.pdf.size;
    };
    doc.pages.forEach((p) => {
      if (!p.items.some(q => edits[q.id])) return;
      // A turned line (a ticket's number up its stub) made longer is kept
      // on the paper: narrowed, then set smaller, to the room it has along
      // its own way to the page's edge — it ran off the top, its last
      // letters cut.
      {
        const t0 = p.view?.transform;
        if (t0 && !t0[1] && !t0[2] && t0[0] > 0 && t0[3] < 0) {
          const x0 = -t0[4] / t0[0];
          const x1 = (p.width - t0[4]) / t0[0];
          const yTop = -t0[5] / t0[3];
          const yBot = (p.height - t0[5]) / t0[3];
          p.items.forEach((q) => {
            const e = edits[q.id];
            if (!q.pdf?.angle || q.added || q.picture || !e || e.style || !e.text || e.text === q.str) return;
            try {
              const cos = Math.cos(q.pdf.angle);
              const sin = Math.sin(q.pdf.angle);
              const lim = [];
              if (cos > 0.01) lim.push((x1 - q.pdf.x) / cos); else if (cos < -0.01) lim.push((x0 - q.pdf.x) / cos);
              if (sin > 0.01) lim.push((yTop - q.pdf.y) / sin); else if (sin < -0.01) lim.push((yBot - q.pdf.y) / sin);
              const room = Math.max(q.pdf.width, Math.min(...lim) - 0.5 * q.pdf.size);
              const now = widthOf(q, e.text);
              if (!(now > room + 0.5)) return;
              const squeeze = Math.max(0.75, room / now);
              const smaller = now * squeeze > room + 0.5 ? Math.max(0.7, room / (now * squeeze)) : 1;
              const set = smaller < 1 ? Math.round(q.pdf.size * smaller * 2) / 2 : 0;
              fitMap.set(q.id, { squeeze, size: set, ...(now * squeeze * (set ? set / q.pdf.size : 1) > room * 1.03 ? { over: true } : null) });
            } catch { /* (as it is) */ }
          });
        }
      }
      const bases = basesOf(p.items);
      const base = (q) => bases.get(q.id) ?? q.pdf.y;
      const row = p.items
        .filter(q => q.pdf && !q.added && !q.picture && !q.scan && !q.annot && !q.pdf.angle && q.pdf.width > 0)
        .sort((a, b) => (Math.abs(base(a) - base(b)) > 0.5 ? base(b) - base(a) : a.pdf.x - b.pdf.x));
      let by = 0;
      let movers = [];
      const follows = (i) => {
        const q = row[i];
        const before = row[i - 1];
        if (!q || !before) return false;
        // (a line spread right across its cell is a line of its own: two
        // of them side by side — "Signed for the Society", "Accepted by the
        // borrowers" — were fitted as one sentence, both set tiny)
        if (q.just?.hard || before.just?.hard) return false;
        const gap = q.pdf.x - (before.pdf.x + before.pdf.width);
        const em = Math.max(q.pdf.size, before.pdf.size);
        // (in a justified row the gap is a stretched space: up to 1.6em,
        // where a piece of the row before this one is justified)
        const wide = gap < 1.6 * em && Math.abs(q.pdf.size - before.pdf.size) < 0.5 && !q.align && !before.align && row.some(o => o.just && Math.abs(base(o) - base(q)) <= 0.5 && o.pdf.x <= before.pdf.x);
        return Math.abs(base(q) - base(before)) <= 0.5 && gap > -0.15 * em && (gap < 0.6 * em || wide);
      };
      const t = p.view?.transform;
      const sheet = t && !t[1] && t[0] > 0 ? (p.width - t[4]) / t[0] : Infinity;
      // (how far right words may reach: the page's own right margin — as far
      // as its longest line does, or as far in from the right as the lines
      // start from the left, whichever is further — not its very edge: a
      // sentence made longer ran on through the margin to the paper's end)
      const starts = Math.min(...row.map(q => q.pdf.x));
      const reach = Math.max(...row.map(q => q.pdf.x + q.pdf.width));
      const leftEdge0 = t && !t[1] && t[0] > 0 ? -t[4] / t[0] : 0;
      const edge = Number.isFinite(sheet) ? Math.min(sheet, Math.max(reach, sheet - (starts - leftEdge0)) + 0.5 * (row[0]?.pdf.size || 10)) : Infinity;
      // (how far `row[i]`'s new words may reach: see Room, above)
      // The nearest upright rule past a piece's end (`way` 1) or before its
      // start (-1) that crosses its line: a cell's border
      // Words on a dark ground — a band across a card, a tag: where that
      // ground ends each side of the line, read from the page's picture a
      // hundredth of the page at a time (once a line: `grounds`). White
      // letters past it are white on the paper: a badge's heading, made
      // far too long, lost its first letter.
      // (`tint`: a light ground too — a pale band or a tinted cell, any
      // ground that isn't the paper's white: only to tell how a line
      // alone on it is held; words may run off a light ground)
      const groundOf = (o, e, tint) => {
        const sum = Array.isArray(e?.bg) ? e.bg[0] + e.bg[1] + e.bg[2] : 999;
        if (!(sum < 540 || (tint && sum < 742)) || !o.box || o.pdf.angle) return null;
        const key = `${doc.id}:${o.id}${tint ? ':t' : ''}`;
        if (grounds.current.has(key)) return grounds.current.get(key);
        let out = null;
        try {
          const img = imgRefs.current[`${doc.id}-${o.page + 1}`];
          const b = o.box.sample || o.box;
          // (step by step against the step before, not the line's own
          // ground: along a gradient the colour drifts, and the walk
          // stopped half-way along a band — as long as it's still dark)
          let ref = e.bg;
          const same = (left) => {
            const c = sampleColors(img, { ...b, left, width: 0.6 }, true).bg;
            if ((!tint && c[0] + c[1] + c[2] >= 600) || Math.abs(c[0] - ref[0]) + Math.abs(c[1] - ref[1]) + Math.abs(c[2] - ref[2]) >= (tint && sum >= 540 ? 20 : 60)) return false;
            ref = c;
            return true;
          };
          let l = b.left;
          while (l > 0.5 && same(l - 1)) l -= 1;
          for (let k = 0; k < 4 && l > 0.2 && same(l - 0.25); k++) l -= 0.25;
          ref = e.bg;
          let r = b.left + b.width;
          while (r < 99.5 && same(r + 0.4)) r += 1;
          for (let k = 0; k < 4 && r < 99.8 && same(r - 0.35); k++) r += 0.25;
          const unit = o.pdf.width / b.width;
          out = { x0: o.pdf.x - (b.left - l) * unit, x1: o.pdf.x + o.pdf.width + (r - b.left - b.width) * unit };
        } catch { /* (no ground known) */ }
        grounds.current.set(key, out);
        return out;
      };
      // (a line grown past an end of its old box onto another ground: its
      // patch on screen only where the old words were — `spills`. By the
      // page's colour at the new end, read once.)
      const spillAt = (o, e, x0, x1) => {
        if (!Array.isArray(e?.bg) || !o.box || o.pdf.angle || o.picture) return;
        try {
          const b = o.box.sample || o.box;
          const at = (x) => b.left + ((x - o.pdf.x) / o.pdf.width) * b.width;
          const ends = [];
          if (x0 < o.pdf.x - 0.5 * o.pdf.size) ends.push(Math.max(0.2, at(x0)));
          if (x1 > o.pdf.x + o.pdf.width + 0.5 * o.pdf.size) ends.push(Math.min(99, at(x1)) - 0.8);
          for (const left of ends) {
            const key = `${doc.id}:${o.id}:sp${Math.round(left)}`;
            if (!grounds.current.has(key)) {
              const c = sampleColors(imgRefs.current[`${doc.id}-${o.page + 1}`], { ...b, left, width: 0.8 }, true).bg;
              grounds.current.set(key, Math.abs(c[0] - e.bg[0]) + Math.abs(c[1] - e.bg[1]) + Math.abs(c[2] - e.bg[2]) > 30);
            }
            if (grounds.current.get(key)) spillMap.set(o.id, true);
          }
        } catch { /* (the patch as ever) */ }
      };
      const wallBy = (o, way) => {
        let best = null;
        (p.walls || []).forEach((wl) => {
          if (!(wl.y0 < o.pdf.y + o.pdf.size * 0.5 && wl.y1 > o.pdf.y)) return;
          if (way > 0 ? wl.x < o.pdf.x + o.pdf.width - 0.5 : wl.x > o.pdf.x + 0.5) return;
          if (best === null || (way > 0 ? wl.x < best : wl.x > best)) best = wl.x;
        });
        return best;
      };
      // (`lead`: how far back its sentence starts on the row — the second
      // line starts there, at the paragraph's own edge, not under the piece)
      const wrapped = (q, edit, most, from = q.pdf.x, lead = 0) => {
        const words = edit.text.trim().split(BREAKS);
        if (words.length < 2) return null;
        const em = q.pdf.size;
        const x1 = from + most;
        const over = (a0, a1) => a0 < x1 && a1 > from - lead;
        // (as many lines as there's room for under it, six at most: down to
        // the first line of the page's, or rule, in the way)
        // (a line's depth as the paragraph has it — the line over this one,
        // when there's one — else 1.2 × the size)
        const over0 = p.items.find(r => r !== q && r.pdf && !r.added && Math.abs(r.pdf.size - em) < 0.05 * em && r.pdf.y - q.pdf.y > 0.9 * em && r.pdf.y - q.pdf.y < 1.7 * em && r.pdf.x < q.pdf.x + Math.max(2 * em, 0.5 * q.pdf.width) && r.pdf.x + r.pdf.width > from - lead);
        // (starting anywhere over its first half: the line over the first
        // line under a drop capital starts four ems further in — not found,
        // the wrap's line stood 1.2 sizes down in a paragraph set 1.4 apart,
        // and read back, the line over it was "another paragraph")
        const step = over0 ? (over0.pdf.y - q.pdf.y) / em : 1.2;
        // (the line over it, wherever it starts — set in beside a drop
        // capital, a first line's indent — for whether the paragraph is justified)
        const overJ = over0 || p.items.find(r => r !== q && r.pdf && !r.added && r.just && Math.abs(r.pdf.size - em) < 0.05 * em && r.pdf.y - q.pdf.y > 0.9 * em && r.pdf.y - q.pdf.y < 1.7 * em
          && r.pdf.x < q.pdf.x + q.pdf.width && r.pdf.x + r.pdf.width > q.pdf.x + 2 * em);
        const free = (k) => {
          const y = q.pdf.y - step * em * k;
          if (p.items.some(r => r !== q && r.pdf && !r.added && over(r.pdf.x, r.pdf.x + r.pdf.width) && r.pdf.y - 0.25 * r.pdf.size < y + 0.8 * em && r.pdf.y + 0.8 * r.pdf.size > y - 0.25 * em)) return false;
          // (nor through the foot of the box the line stands in — a form's
          // field: its value's second line was written over the box's edge)
          if ((p.edges || []).some(r => over(r.x0, r.x1) && r.y > y - 0.3 * em && r.y < q.pdf.y - 0.1 * em)) return false;
          return !(p.rules || []).some(r => over(r.x0, r.x1) && r.y > y - 0.3 * em && r.y < y + 0.95 * em);
        };
        let lines = 1;
        while (lines < 6 && free(lines)) lines++;
        // (not into a sliver: lines of a word or two, one under another)
        // (but in a table's cell — a wall close on each side — however
        // narrow: its words are meant to wrap there, and the cell is as
        // tall as the row's longest. "Fragile goods inside" stood small
        // on one line with two lines free under it.)
        const celled = wallBy(q, -1) !== null && wallBy(q, 1) !== null;
        if (lines < 2 || (most + lead < 10 * em && !celled)) return null;
        const st = styled(q, edit.style);
        const each = words.map(w => widthOf(st, w));
        const space = Math.max(0, widthOf(st, `${words[0]} ${words[1]}`) - each[0] - each[1]);
        // (filled line by line, the letters narrowed only as far as it
        // takes to get them all in — to 75% at most)
        for (const squeeze of [1, 0.92, 0.84, 0.75]) {
          const out = [];
          let cur = [];
          let wide = 0;
          let ok = true;
          words.forEach((w, k) => {
            const room = (out.length ? most + lead : most) / squeeze;
            const next = wide + (cur.length ? space : 0) + each[k];
            if (cur.length && next > room) {
              out.push(cur.join(' '));
              cur = [w];
              wide = each[k];
            } else {
              cur.push(w);
              wide = next;
            }
            if (wide > room * 1.05 || out.length >= lines) ok = false;
          });
          out.push(cur.join(' '));
          // (`flush`: in a justified paragraph — the line over it is — the
          // first of the lines reaches the column's edge as the others do:
          // a last line made a line longer stood ragged over its new line)
          if (ok && out.length >= 2 && out.length <= lines) return { squeeze, size: 0, wrap: out, width: widthOf(st, out[0]) * squeeze, lead, step, ...(overJ?.just && !overJ.just.hard && !q.just && !lead ? { flush: most } : null) };
        }
        return null;
      };
      const sentenceStart = (i) => {
        let j = i;
        while (j > 0 && follows(j)) j--;
        return Math.min(row[j].pdf.x, row[i].pdf.x);
      };
      // (and no further than its own paragraph does: the rows it stands
      // among, one under the other a line's depth apart in its font — three
      // or more, two of them prose reaching most of the way across. By the
      // page's margin alone, a paragraph's last line made longer ran out to
      // where the header's right-hand words end, 36pt past its paragraph —
      // and, saved, that one long line passed for the column's width: the
      // paragraph was no longer re-broken. One row far longer than the next
      // longest — such a line — doesn't count.)
      let columns = null;
      const columnOf = (q) => {
        if (!columns) {
          columns = new Map();
          const heads = [];
          row.forEach((o, i) => {
            if (follows(i)) return;
            let j = i;
            while (follows(j + 1)) j++;
            let words = 0;
            for (let k = i; k <= j; k++) words += row[k].str.trim().split(/\s+/).length;
            heads.push({ o, ids: row.slice(i, j + 1).map(r => r.id), fonts: new Set(row.slice(i, j + 1).map(r => r.fontKey)), end: row[j].pdf.x + row[j].pdf.width, words, label: /^(\S+\s){0,2}\S+:(\s|$)/.test(o.str.trim()), block: null });
          });
          // (`row` is in reading order: top to bottom)
          heads.forEach((h, i) => {
            const em = h.o.pdf.size;
            for (let k = i + 1; k < heads.length && k < i + 40; k++) {
              const u = heads[k];
              const dy = base(h.o) - base(u.o);
              if (dy > 1.7 * em) break;
              if (dy < 0.9 * em || !(u.fonts.has(h.o.fontKey) || h.fonts.has(u.o.fontKey)) || Math.abs(u.o.pdf.x - h.o.pdf.x) > 3.5 * em) continue;
              const block = h.block || u.block || [];
              [h, u].forEach((x) => { if (x.block && x.block !== block) { x.block.forEach((y) => { y.block = block; block.push(y); }); } else if (!x.block) { x.block = block; block.push(x); } });
              break;
            }
          });
          new Set(heads.map(h => h.block).filter(Boolean)).forEach((block) => {
            if (block.length < 3) return;
            const ends = block.map(h => h.end).sort((a, b) => b - a);
            const em = block[0].o.pdf.size;
            // (only a line this editor wrote: a list whose one long entry
            // is its only full line was held to its next longest)
            const longest = block.find(h => h.end === ends[0]);
            const ours = !!longest && (longest.o.hscale < 0.99 || /-\d{3,}$/.test(doc.fonts?.[longest.o.fontKey]?.name || '') || (!doc.fonts?.[longest.o.fontKey]?.family && block.some(h => doc.fonts?.[h.o.fontKey]?.family)));
            const end = ours && !(longest.o.just && !(longest.o.hscale < 0.99)) && !(longest.o.hscale > 0.76 && longest.o.hscale < 0.99) && ends[0] - ends[1] > 1.5 * em ? ends[1] : ends[0];
            const left = Math.min(...block.map(h => h.o.pdf.x));
            // (not lines that start with a label — "Date of birth: …", "NHS
            // number: …" under "Patient: …": a form's lines, each as long
            // as its value, are no column to hold the longest of them to)
            if (block.filter(h => h.words >= 5 && !h.label && h.end - left >= 0.85 * (end - left)).length < 2) return;
            block.forEach(h => h.ids.forEach(id => columns.set(id, end)));
          });
          // (a paragraph of one or two lines has its story's column: that
          // of the rows in its font that start where it does — a
          // newsletter's last two lines, a picture between them and the
          // paragraphs over them, ran on across the sidebar beside them)
          heads.forEach((h) => {
            if (columns.has(h.ids[0]) || h.words < 3) return;
            // (rows near it — within twenty-five lines: a lone line at a
            // page's foot took the column of a narrow paragraph at its
            // top, and made longer went on two lines with the page free)
            const mate = heads.find(u => u !== h && columns.has(u.ids[0]) && Math.abs(u.o.pdf.x - h.o.pdf.x) < 1 && u.fonts.has(h.o.fontKey) && Math.abs(u.o.pdf.size - h.o.pdf.size) < 0.1
              && Math.abs(base(u.o) - base(h.o)) < 25 * h.o.pdf.size);
            if (mate && h.end <= columns.get(mate.ids[0]) + 1.5 * h.o.pdf.size) h.ids.forEach(id => columns.set(id, columns.get(mate.ids[0])));
          });
        }
        return columns.get(q.id) ?? Infinity;
      };
      const roomFor = (i) => {
        const q = row[i];
        let j = i;
        while (follows(j + 1)) j++;
        const last = row[j];
        const next = row[j + 1] && Math.abs(base(row[j + 1]) - base(q)) <= 0.5 ? row[j + 1] : null;
        // (what follows it in its sentence, as long as it is now: a piece
        // after it whose words went on to the next line takes no room)
        let tail = last.pdf.x + last.pdf.width - q.pdf.x - q.pdf.width;
        for (let k = i + 1; k <= j; k++) {
          const e = edits[row[k].id];
          // (a justified piece after it by its words alone: its stretched
          // spaces give way before the letters before it are narrowed — a
          // bold name made longer was set narrow beside words spread wide)
          if (row[k].just && !e?.style) {
            try { tail -= Math.max(0, row[k].pdf.width - (e && !e.text ? 0 : widthOf({ ...row[k], just: undefined }, e ? e.text : row[k].str))); } catch { /* (as it was) */ }
            continue;
          }
          if (!e || e.text === row[k].str || e.style) continue;
          try { tail -= Math.max(0, row[k].pdf.width - (e.text ? widthOf(row[k], e.text) : 0)); } catch { /* (as it was) */ }
        }
        // (`soft`: to the page's margin — the letters are narrowed for it;
        // `hard`: to the next thing on the row, or the paper's edge — only
        // for that are they set smaller as well: a short label near the
        // margin, made longer, came out tiny to stay inside it)
        // (or a table's upright rule, when the cell beside it is empty)
        const wall = wallBy(last, 1);
        // (or what stands beside it on a line of its own — a box of text the
        // paragraph wraps round, the next column's lines when they aren't
        // level with this one: only what's on its baseline was seen, and
        // the lines beside a floated box were written over it)
        const end = last.pdf.x + last.pdf.width;
        let beside = Infinity;
        row.forEach((o, k) => {
          if (k >= i && k <= j) return;
          const dy = Math.abs(base(o) - base(q));
          // (beside it: their heights overlap by a quarter of the smaller
          // and more — by "three quarters of the larger's size apart", the
          // small print a line under a 26pt title stood "beside" it, and
          // the title made longer was narrowed and set small for it)
          const lap = Math.min(o.pdf.y + 0.75 * o.pdf.size, q.pdf.y + 0.75 * q.pdf.size) - Math.max(o.pdf.y - 0.2 * o.pdf.size, q.pdf.y - 0.2 * q.pdf.size);
          if (dy <= 0.5 || lap < 0.25 * Math.min(o.pdf.size, q.pdf.size) || o.pdf.x < end - 1) return;
          // (held by its right end and made longer, it starts further left
          // now: a listing's price beside its address, both changed, was
          // written over the address's last words)
          let ox = o.pdf.x;
          const oe = edits[o.id];
          if (o.align === 'right' && oe && !oe.style && oe.text && oe.text !== o.str) {
            try { ox = Math.min(ox, o.pdf.x + o.pdf.width - widthOf(o, oe.text)); } catch { /* (as it was) */ }
          }
          if (ox < beside) beside = ox;
        });
        // (an em short of the next thing on its line: at
        // a third, a column's line fitted up against the next column read
        // as one sentence with it when the saved file was opened again —
        // closer than words that run on — and the columns' words were
        // mixed on the next change)
        const hard1 = Math.min(next ? next.pdf.x - 1 * q.pdf.size : sheet - 0.5 * q.pdf.size, wall === null ? Infinity : wall - (0.25 + (q.letter || 0)) * q.pdf.size, beside - 0.5 * q.pdf.size) - q.pdf.x - tail;
        // (nor past the dark ground its words stand on: a tag's white
        // words ran on over the pale picture beside it)
        const ground = groundOf(last, edits[last.id] || edits[q.id]);
        const hard = ground ? Math.min(hard1, ground.x1 - 0.3 * q.pdf.size - q.pdf.x - tail) : hard1;
        // (its paragraph's edge counts with something beside it too — the
        // next column, another block of prose: a block's last line made
        // longer was narrowed out to an em from the block beside it, far
        // past its own lines, where it had room to go on a second line)
        const col = columnOf(q) + 0.05 * q.pdf.size - q.pdf.x - tail;
        const soft = next || wall !== null || Number.isFinite(beside) ? Math.min(hard, col) : Math.min(hard, edge - 0.5 * q.pdf.size - q.pdf.x - tail, col);
        // (a justified line alone on its row ends where the page set it —
        // a line beside a floated picture, shorter than the paragraph's
        // lines under the picture: with nothing level with it to its right
        // it had "room" to the paragraph's edge, and given a word ran on
        // under the picture's caption, longer than the lines over it)
        if (q.just && !q.just.hard && last === q && !tail) return { soft: Math.min(soft, q.pdf.width + 0.05 * q.pdf.size), hard, tail };
        return { soft, hard, tail };
      };
      // A row of several pieces (a sentence's plain words, its bold ones,
      // a link) too long for its room is narrowed as one: every piece by
      // the same factor, to 75% at most, the gaps between them as they
      // were. Fitted piece by piece — each to the room left by what
      // follows it — the changed plain words stood narrow and small
      // beside bold and italic ones at full width.
      const rowFit = new Map(); // id → the factor
      const shareMap = shares.current;
      // A justified row's spare room, shared: over the spaces inside its
      // justified pieces AND the gaps between its pieces — a row of plain
      // words, a bold name and a link has most of its stretch between
      // them ("mentions | Olivia | Carter | and | the": each a piece).
      // A gap between two pieces is a space and the stretch the row had
      // (`e0`: what its pieces' inner spaces were widened by); the row's
      // words changed, every space — inner or between — gets the new
      // stretch. With the gaps kept as they were, such a row ended short
      // of its margin or past it. (`extra`: what the gaps before a piece
      // grew by, for the save's own reckoning of its push.)
      const shareOut = (chain, nats, spaces, back) => {
        const em = chain[0].pdf.size;
        const plain0 = (q) => (q.just ? { ...q, just: { ...q.just, width: 0 } } : q);
        let inner0 = 0;
        let stretch0 = 0;
        chain.forEach((q, k) => {
          if (!spaces[k] || q.unfit) return;
          const n0 = (q.str.trim().match(/ /g) || []).length;
          if (!n0) return;
          inner0 += n0;
          stretch0 += q.pdf.width - Math.min(q.pdf.width, widthOf(plain0(q), q.str));
        });
        const gapsOld = chain.map((q, k) => (k ? q.pdf.x - chain[k - 1].pdf.x - chain[k - 1].pdf.width : 0));
        const bound = gapsOld.map((g, k) => k > 0 && g > 0.15 * em);
        const between = gapsOld.filter((g, k) => bound[k]);
        const e0 = inner0 > 0 ? Math.max(0, stretch0 / inner0) : between.length ? Math.max(0, between.reduce((t, g) => t + g, 0) / between.length - 0.3 * em) : 0;
        const ns = gapsOld.map((g, k) => (bound[k] ? Math.max(Math.min(g, 0.15 * em), g - e0) : g));
        const last = chain[chain.length - 1];
        const pool = last.pdf.x + last.pdf.width - chain[0].pdf.x - nats.reduce((t, w) => t + w, 0) - ns.reduce((t, g) => t + g, 0);
        const n = spaces.reduce((t, c) => t + c, 0) + between.length;
        if (!(n > 0) || pool < -0.5) return false;
        const e = Math.max(0, pool) / n;
        let x = chain[0].pdf.x;
        let extra = 0;
        chain.forEach((q, k) => {
          if (k) { const g = ns[k] + (bound[k] ? e : 0); x += g; extra += g - gapsOld[k]; }
          const width = nats[k] + e * spaces[k];
          shareMap.set(q.id, { dx: x - q.pdf.x, width, movers: chain.slice(0, k), extra, ...(back ? { unfit: !!q.unfit } : null) });
          x += width;
        });
        return true;
      };
      for (let i = 0; i < row.length; i++) {
        if (follows(i) || !follows(i + 1)) continue;
        let j = i;
        while (follows(j + 1)) j++;
        const chain = row.slice(i, j + 1);
        const own = (q) => { const e = edits[q.id]; return e && e.text !== q.str ? e : null; };
        if (!chain.some(own) || chain.some(q => q.rowMid || q.rowEnd || (q.align && q.align !== 'left') || edits[q.id]?.style?.move || edits[q.id]?.style?.size)) continue;
        // (a row an earlier save narrowed as one — every piece of it by one
        // `Tz` — goes back as one when its words fit at full width again:
        // piece by piece only its last did, and "though the delay in the
        // north" stood narrow before "cost the team a month." at full width)
        // (a piece of it that wasn't narrowed and isn't changed — a raised
        // mark — just moves along)
        const narrow = chain.filter(q => q.unfit);
        if (narrow.length && chain.every(q => (q.unfit ? Math.abs(q.unfit.squeeze - narrow[0].unfit.squeeze) < 0.2 : !own(q)))) {
          // (a justified row: back at full width when its words as they
          // are — unspread — fit it, each piece then with its share of the
          // spare room. Measured spread to their old widths, they never
          // "fitted", and the row stayed narrow with one piece spread wide.)
          // (a row with a justified piece in it: its last may be an italic
          // name of three words, not told as justified by itself)
          if (chain.some(q => q.just && !q.just.hard) && !chain.some(q => q.just?.hard)) {
            try {
              const plain = (q) => (q.just ? { ...q, just: { ...q.just, width: 0 } } : q);
              const texts = chain.map(q => (own(q)?.text ?? q.str).trim());
              const nat = chain.map((q, k) => (texts[k] ? widthOf(own(q) ? styled(plain(q), own(q).style) : plain(q), own(q)?.text ?? q.str) / (lookOf(plain(q), own(q)?.text ?? q.str).squeeze || 1) : 0));
              const was = chain.reduce((t, q) => t + q.pdf.width, 0);
              const sum = nat.reduce((t, w) => t + w, 0);
              const spaces = chain.map((q, k) => (q.just && !q.just.hard ? (texts[k].match(/ /g) || []).length : 0));
              if (nat.every(w => w > 0) && sum <= was + 0.5 && shareOut(chain, nat, spaces, true)) continue;
            } catch { /* (the old way, then) */ }
          }
          try {
            const full = chain.map((q) => { const e = own(q); return !q.unfit ? q.pdf.width : e ? (e.text ? widthOf(styled(q, e.style), e.text) / (lookOf(q, e.text).squeeze || 1) : 0) : q.pdf.width / q.unfit.squeeze; });
            const was = chain.reduce((t, q) => t + q.pdf.width, 0);
            const gaps = chain[chain.length - 1].pdf.x + chain[chain.length - 1].pdf.width - chain[0].pdf.x - was;
            const rooms = roomFor(i);
            if (full.reduce((t, w) => t + w, 0) <= Math.max(was, rooms.soft + rooms.tail - gaps) + 0.5) chain.forEach((q, k) => { if (q.unfit) rowFit.set(q.id, { back: full[k] }); });
          } catch { /* (as they are) */ }
          continue;
        }
        if (chain.some(q => q.unfit)) continue;
        try {
          // (a justified piece by its words alone, its spaces unspread: they
          // give way before any letter is narrowed — a bold dateline made
          // longer was narrowed to 85% beside plain words spread 10pt apart)
          // (still a justified piece, with no width to spread to: measured as
          // it's drawn — with its `just` off, the look left its word spacing
          // out and the pieces after it stood a point or two too far on screen)
          const bare = (q) => (q.just ? { ...q, just: { ...q.just, width: 0 } } : q);
          // (a piece before the first changed one isn't pushed, so its
          // spaces give nothing up: it's as wide as it is on the page —
          // counted by its words alone, "3. Audit." was 4pt short, and the
          // row was narrowed that much too little: it ended past its
          // paragraph's edge)
          const first = chain.findIndex(q => own(q));
          const nows = chain.map((q, k) => { const e = own(q); return e ? (e.text ? widthOf(styled(bare(q), e.style), e.text) : 0) : q.just && k > first ? Math.min(q.pdf.width, widthOf(bare(q), q.str)) : q.pdf.width; });
          const sum = nows.reduce((t, w) => t + w, 0);
          const was = chain.reduce((t, q) => t + q.pdf.width, 0);
          const gaps = chain[chain.length - 1].pdf.x + chain[chain.length - 1].pdf.width - chain[0].pdf.x - was;
          const rooms = roomFor(i);
          const total = rooms.soft + rooms.tail + chain[0].pdf.width - chain[0].pdf.width;
          // (the room from the row's start: its first piece's, and what follows)
          // (a justified row ends at its column's edge: its room is to
          // its own end — by the page's margin and half an em, a row of a
          // justified paragraph ended 5pt past the lines around it)
          const lastOne = chain[chain.length - 1];
          // (a row with a justified piece in it: its last may be a single
          // word — "the" — or an italic name, no justified piece by itself)
          const flushRow = chain.some(q => q.just && !q.just.hard) && !chain.some(q => q.just?.hard);
          const room = flushRow ? was : Math.max(was, total - gaps);
          if (sum > was + 0.5 && sum > room + 0.5) {
            const factor = Math.max(0.75, room / sum);
            // (still past the paper's edge, or the next thing on its line:
            // all set smaller by one factor too, to 70% at most — and said
            // when even that isn't enough)
            const most = Math.max(was, rooms.hard + rooms.tail - gaps);
            const smaller = sum * factor > most + 0.5 ? Math.max(0.7, most / (sum * factor)) : 1;
            chain.forEach((q, k) => rowFit.set(q.id, { factor, size: smaller < 1 ? Math.round(q.pdf.size * smaller * 2) / 2 : 0, over: sum * factor * smaller > most * 1.03, now: nows[k] }));
          } else if (flushRow && nows.every(w => w > 0)) {
            // (a justified row of several pieces shares its spare room over
            // all its spaces: each piece as wide as its words and its share,
            // the gaps between pieces as they were. Each piece spread to
            // its own old width, a plain piece made shorter stood spread
            // wide — "The   Defendant   relies   on" — beside an italic
            // name at ordinary spacing.)
            const texts = chain.map(q => (own(q)?.text ?? q.str).trim());
            // (every justified piece by its words, those before the first
            // changed one too: the whole row evenly spaced)
            // (not a heading of a word or two before them — "3.  Audit.",
            // a tab's width inside it: that one stays as it stands)
            const gapsIn = chain.map((q, k) => (q.just && !q.just.hard ? (texts[k].match(/ /g) || []).length : 0));
            const rigid = (k) => k < first && gapsIn[k] < 2;
            const nats = chain.map((q, k) => (k < first && !rigid(k) && q.just && !q.just.hard ? Math.min(q.pdf.width, widthOf(bare(q), q.str)) : nows[k]));
            const spaces = gapsIn.map((n, k) => (rigid(k) ? 0 : n));
            if (sum + gaps >= justFill(texts[texts.length - 1]) * (was + gaps)) shareOut(chain, nats, spaces, false);
          }
        } catch { /* (each piece's own fit, then) */ }
      }
      // A label and its value — "Pension:" and, a tab on, "2,250.00": the
      // label made longer than the gap, the value moves along (when it has
      // room after it) and the label isn't narrowed and set small for a
      // piece that can give way.
      const labelPush = new Map();
      const labelFree = new Set();
      row.forEach((q, i) => {
        const e = edits[q.id];
        const nx = row[i + 1];
        if (!e || e.style || !e.text || e.text === q.str || !/:\s*$/.test(q.str) || !/:\s*$/.test(e.text) || (q.align && q.align !== 'left') || q.rowMid || !nx) return;
        if (Math.abs(base(nx) - base(q)) > 0.5 || (nx.align && nx.align !== 'left') || nx.rowMid || edits[nx.id]?.style) return;
        const em = q.pdf.size;
        const gap = nx.pdf.x - q.pdf.x - q.pdf.width;
        if (gap < 0.6 * em || gap > 3 * em) return;
        try {
          const need = q.pdf.x + widthOf(q, e.text) + Math.min(gap, 0.6 * em) - nx.pdf.x;
          if (need <= 0.5) return;
          const after = row[i + 2] && Math.abs(base(row[i + 2]) - base(q)) <= 0.5 ? row[i + 2].pdf.x : sheet;
          const ne = edits[nx.id];
          const wide = ne && ne.text !== nx.str ? widthOf(nx, ne.text) : nx.pdf.width;
          if (nx.pdf.x + need + wide + em > after) return;
          labelPush.set(nx.id, need);
          labelFree.add(q.id);
        } catch { /* (as it was) */ }
      });
      row.forEach((q, i) => {
        const runsOn = follows(i);
        if (shareMap.has(q.id)) {
          // (its share of a justified row: where it stands and how wide)
          const sh = shareMap.get(q.id);
          const changed = edits[q.id] && edits[q.id].text !== q.str;
          if (Math.abs(sh.dx) > 0.01 || !changed) { out.set(q.id, Math.abs(sh.dx) > 0.01 ? sh.dx : 1e-6); fromMap.set(q.id, Object.assign(sh.movers.slice(), { extra: sh.extra || 0 })); }
          if (sh.unfit) fitMap.set(q.id, { squeeze: 1, size: 0, unfit: true });
          by = 0;
          movers = [];
          return;
        }
        // (a leader of dots is held by its right end: nothing pushes it, nor
        // what stands after it)
        if (!runsOn || LEADS.test(q.str) || (q.align === 'right' && i > 0 && /([.…·_-])\1{5,}\s*$/.test(row[i - 1].str))) { by = 0; movers = []; }
        // (a leader of nothing but dots ends where the amount after it
        // starts: that one longer or shorter, it moves with its start)
        if (LEADS.test(q.str) && i > 0) {
          const pv = row[i - 1];
          const pe = edits[pv.id];
          try { if (pe && !pe.style && pe.text !== pv.str && Math.abs(base(pv) - base(q)) <= 0.5 && widthOf(pv, pe.text) > widthOf(pv, pv.str)) under.add(q.id); } catch { /* (over) */ }
        }
        if (/^([.…·_-])\1{5,}\s*$/.test(q.str)) {
          const nx = row[i + 1];
          const ne = nx && edits[nx.id];
          if (ne && nx.align === 'right' && !ne.style && ne.text !== nx.str && Math.abs(base(nx) - base(q)) <= 0.5 && Math.abs(nx.pdf.x - q.pdf.x - q.pdf.width) < 0.6 * q.pdf.size) {
            // (its own move, not one handed on — nor worked out again in the save)
            try { const own = widthOf(nx, nx.str) - widthOf(nx, ne.text); if (Math.abs(own) > 0.01) out.set(q.id, own); } catch { /* (stays) */ }
          }
        }
        // (a centred row of pieces is held by its middle: each piece by
        // what those before it grew, less half of what the whole row did)
        if (labelPush.has(q.id)) out.set(q.id, labelPush.get(q.id));
        if (q.rowEnd) {
          by = 0;
          movers = [];
          try {
            const mates = row.filter(o => o.rowEnd === q.rowEnd).sort((m, n) => m.pdf.x - n.pdf.x);
            const grew = mates.map((o) => { const e = edits[o.id]; return e && !e.style && e.text !== o.str ? widthOf(o, e.text) - widthOf(o, o.str) : 0; });
            const at = mates.indexOf(q);
            const shift = -grew.slice(at).reduce((t, v) => t + v, 0);
            // (the row longer than the room it has leftwards — up to what
            // stands before it on its line, a wall, or half an em from the
            // paper's edge: narrowed as one about its right end, to 75% at
            // most. An invoice's number made far longer ran back over the
            // firm's name beside it.)
            const first = mates[0];
            const last = mates[mates.length - 1];
            const x1 = last.pdf.x + last.pdf.width;
            const total = x1 - first.pdf.x + grew.reduce((t, v) => t + v, 0);
            const em = q.pdf.size;
            const before = p.items.filter(o => o.pdf && !o.added && !mates.includes(o) && Math.abs(o.pdf.y - first.pdf.y) < 0.6 * Math.max(em, o.pdf.size) && o.pdf.x + o.pdf.width <= first.pdf.x + 1)
              .reduce((m, o) => Math.max(m, o.pdf.x + Math.max(o.pdf.width, edits[o.id] && edits[o.id].text !== o.str && (!o.align || o.align === 'left') ? widthOf(o, edits[o.id].text) : 0)), -Infinity);
            const wl = wallBy(first, -1);
            const leftEdge = t && !t[1] && t[0] > 0 ? -t[4] / t[0] : 0;
            const room = x1 - Math.max(leftEdge + 0.5 * em, wl === null ? -Infinity : wl + 0.25 * em, before + em);
            const f = total > x1 - first.pdf.x + 0.5 && total > room + 0.5 ? Math.max(0.75, room / total) : 1;
            const moved = f < 1 ? x1 + (q.pdf.x + shift - x1) * f - q.pdf.x : shift;
            if (Math.abs(moved) > 0.01 || f < 1) out.set(q.id, Math.abs(moved) > 0.01 ? moved : 1e-6);
            if (f < 1) fitMap.set(q.id, { squeeze: f, size: 0 });
          } catch { /* (stays) */ }
        } else         if (q.rowMid) {
          by = 0;
          movers = [];
          try {
            const mates = row.filter(o => o.rowMid === q.rowMid).sort((m, n) => m.pdf.x - n.pdf.x);
            const grew = mates.map((o) => { const e = edits[o.id]; return e && !e.style && e.text !== o.str ? widthOf(o, e.text) - widthOf(o, o.str) : 0; });
            const at = mates.indexOf(q);
            const shift = grew.slice(0, at).reduce((t, v) => t + v, 0) - grew.reduce((t, v) => t + v, 0) / 2;
            // (the row longer than the room its middle has both ways — up
            // to a wall each side (a card's border) or half an em from the
            // paper's edge: narrowed as one about its middle, to 75% at
            // most. An invitation's spaced row given more words ran out
            // over the card's border lines both sides.)
            const first = mates[0];
            const last = mates[mates.length - 1];
            const x0 = first.pdf.x;
            const x1 = last.pdf.x + last.pdf.width;
            const mid = (x0 + x1) / 2;
            const total = x1 - x0 + grew.reduce((t, v) => t + v, 0);
            const em = q.pdf.size;
            const wl = wallBy(first, -1);
            const wr = wallBy(last, 1);
            const leftEdge = t && !t[1] && t[0] > 0 ? -t[4] / t[0] : 0;
            const room = 2 * Math.min(mid - Math.max(leftEdge + 0.5 * em, wl === null ? -Infinity : wl + 0.25 * em), Math.min(sheet - 0.5 * em, wr === null ? Infinity : wr - 0.25 * em) - mid);
            const f = total > x1 - x0 + 0.5 && Number.isFinite(room) && total > room + 0.5 ? Math.max(0.75, room / total) : 1;
            const moved = f < 1 ? mid + (q.pdf.x + shift - mid) * f - q.pdf.x : shift;
            if (Math.abs(moved) > 0.01 || f < 1) out.set(q.id, Math.abs(moved) > 0.01 ? moved : 1e-6);
            if (f < 1) fitMap.set(q.id, { squeeze: f, size: 0 });
          } catch { /* (stays) */ }
        } else if (Math.abs(by) > 0.01) { out.set(q.id, by); fromMap.set(q.id, movers.slice()); }
        const edit = edits[q.id];
        if (rowFit.has(q.id)) {
          // (narrowed with its row: a piece with no change of its own is
          // drawn as one pushed, where it stands if nothing moved it)
          const { factor, size, over, back, now: reckoned } = rowFit.get(q.id);
          const changed = edit && edit.text !== q.str;
          if (back !== undefined) {
            if (!out.has(q.id) && !changed) { out.set(q.id, 1e-6); fromMap.set(q.id, movers.slice()); }
            fitMap.set(q.id, { squeeze: 1, size: 0, unfit: true });
            by += back - q.pdf.width;
            movers.push(q);
            return;
          }
          if (!out.has(q.id) && !changed) { out.set(q.id, 1e-6); fromMap.set(q.id, movers.slice()); }
          try {
            // (as wide as the row's fit reckoned it — a justified piece by its
            // words: pushed, it's drawn unspread, and by its old width the
            // pieces after it stood a few points too far on screen)
            const now = reckoned ?? (changed ? (edit.text ? widthOf(styled(q, edit.style), edit.text) : 0) : q.pdf.width);
            fitMap.set(q.id, { squeeze: factor, size, ...(over && changed ? { over: true } : null) });
            by += now * factor * (size ? size / q.pdf.size : 1) - q.pdf.width;
            movers.push(q);
          } catch { /* (not measured: nothing moves) */ }
          return;
        }
        // (its own change moves what's after it — unless it was moved or
        // resized by hand, or is held by its right end or its middle)
        if (!edit || edit.text === q.str || edit.style?.move || edit.style?.size) return;
        // (a line an earlier save narrowed and set smaller to fit: once
        // its new words fit the room it takes at full width — at its row's
        // size, or else its own — it goes back to that. Opened from the
        // saved file and made short again, "Fragile" stayed 7.5pt at 75%
        // beside 11pt neighbours.)
        if (q.unfit && (!follows(i) || !q.align || q.align === 'left') && !follows(i + 1) && !edit.style && edit.text) {
          try {
            // (its words as they are, not spread to its width: a justified
            // line measured as wide as it was, over its narrowing, and
            // never went back)
            const bare = q.just ? { ...q, just: { ...q.just, width: 0 } } : q;
            const look = lookOf(bare, edit.text);
            const plain = widthOf(bare, edit.text) / (look.squeeze || 1);
            const up = q.unfit.size ? q.unfit.size / q.pdf.size : 1;
            // (as much over as the re-breaking fills a row to: 0.6%)
            if (plain * up <= q.pdf.width * 1.006 + 0.5) { fitMap.set(q.id, { squeeze: 1, size: up > 1 ? q.unfit.size : 0, unfit: true }); return; }
            if (up > 1 && plain <= q.pdf.width + 0.5) { fitMap.set(q.id, { squeeze: 1, size: 0, unfit: true }); return; }
          } catch { /* (as it was) */ }
        }
        // (alone on a dark band or a pill, with no line of the page's to
        // be told by: held as it stands on that ground — by its middle when
        // it's as far in from both ends, by its right end when it ends
        // close to the ground's and starts well in from its start. "Sold
        // out" in its pill grew to the right; "Status: open" at a band's
        // right end ran off it. Told once, at the line's first change.)
        if (!q.align && !q.rowMid && !q.rowEnd && !q.just && !q.added && !q.pdf.angle && q.onGround === undefined) {
          q.onGround = null;
          const g = groundOf(q, edit, true);
          const alone = !row.some((o, k) => k !== i && Math.abs(base(o) - base(q)) <= 0.5 && g && o.pdf.x + o.pdf.width > g.x0 && o.pdf.x < g.x1);
          if (g && alone && g.x1 - g.x0 < 0.9 * (Number.isFinite(sheet) ? sheet : Infinity)) {
            const em = q.pdf.size;
            const l = q.pdf.x - g.x0;
            const r = g.x1 - q.pdf.x - q.pdf.width;
            if (l > 1.5 * em && Math.abs(l - r) < Math.max(3, 0.12 * (l + r))) q.onGround = 'center';
            else if (r < 1.6 * em && l > 3 * em && l > 3 * r) q.onGround = 'right';
            if (q.onGround) q.align = q.onGround;
          }
        }
        // (held by its right end — an amount in its column: it grows
        // leftwards, and is fitted to the room it has that way, up to the
        // piece before it on its row or the page's left edge. "625.00" and
        // "1,250.00" both made longer ran into each other.)
        if (q.align === 'right') {
          try {
            const before = row[i - 1] && Math.abs(base(row[i - 1]) - base(q)) <= 0.5 ? row[i - 1] : null;
            const bEdit = before && edits[before.id];
            // (a left-held piece before it, grown longer, reaches further)
            // (a leader's room is from where the words before it end now,
            // shorter too; and a leader before an amount gives way to it)
            const bNow = bEdit && before.align !== 'right' && bEdit.text !== before.str ? widthOf(styled(before, bEdit.style), bEdit.text) : 0;
            const bEnd = !before ? 0 : /([.…·_-])\1{5,}\s*$/.test(before.str) ? before.pdf.x + 0.3 * q.pdf.size + widthOf(before, (edits[before.id]?.text ?? before.str).replace(/([.…·_-])\1{2,}\s*$/, ''))
              : LEADS.test(q.str) && bNow ? before.pdf.x + bNow : before.pdf.x + Math.max(before.pdf.width, bNow);
            const leftEdge = t && !t[1] && t[0] > 0 ? -t[4] / t[0] : 0;
            const wall = wallBy(q, -1);
            // (nor further left than the dark ground it stands on reaches)
            const ground = groundOf(q, edit);
            const room = q.pdf.x + q.pdf.width - Math.max(before ? bEnd + 0.3 * q.pdf.size : leftEdge + 0.5 * q.pdf.size, wall === null ? -Infinity : wall + 0.25 * q.pdf.size, ground ? ground.x0 + 0.3 * q.pdf.size : -Infinity);
            const was = widthOf(q, q.str);
            const now = widthOf(styled(q, edit.style), edit.text);
            if (now > was) spillAt(q, edit, q.pdf.x + q.pdf.width - Math.min(now, Math.max(room, was)), q.pdf.x + q.pdf.width);
            if (now > was && now > Math.max(room, was) + 0.5) {
              const need = Math.max(room, was) / now;
              const squeeze = Math.max(0.75, need);
              const smaller = need < 0.75 ? Math.max(0.7, need / 0.75) : 1;
              // (on two lines sooner than smaller, the second flush right too)
              const most = Math.max(room, was);
              const two = smaller < 1 && !q.rule && !q.struck && !q.parts && !q.just ? wrapped(q, edit, most, q.pdf.x + q.pdf.width - most) : null;
              const set = smaller < 1 ? Math.round(q.pdf.size * smaller * 2) / 2 : 0;
              // (still past its room, narrowed and set smaller — a cell far
              // too narrow: said and marked, as for a line held by its
              // start; it ran through its cell's side with no word of it)
              const past = !two && now * squeeze * (set ? set / q.pdf.size : 1) > most * 1.03;
              fitMap.set(q.id, two || { squeeze, size: set, ...(past ? { over: true } : null) });
            }
          } catch {
            // (not measured: as it is)
          }
          return;
        }
        // (held by its middle — a title: it grows both ways, and is fitted
        // to twice the room its nearer side has: up to the piece beside it
        // there, or the margin (narrowed) and the paper's edge (smaller
        // too). "PURCHASE ORDER" made a long title ran off both sides.)
        if (q.align === 'center') {
          try {
            const on = (o) => (o && Math.abs(base(o) - base(q)) <= 0.5 ? o : null);
            const before = on(row[i - 1]);
            const next = on(row[i + 1]);
            const em = q.pdf.size;
            const mid = q.pdf.x + q.pdf.width / 2;
            const leftEdge = t && !t[1] && t[0] > 0 ? -t[4] / t[0] : 0;
            const wl = wallBy(q, -1);
            const wr = wallBy(q, 1);
            const hard0 = 2 * Math.min(
              mid - Math.max(before ? before.pdf.x + before.pdf.width + 0.3 * em : leftEdge + 0.5 * em, wl === null ? -Infinity : wl + 0.25 * em),
              Math.min(next ? next.pdf.x - 0.3 * em : sheet - 0.5 * em, wr === null ? Infinity : wr - 0.25 * em) - mid,
            );
            // (no further than the dark ground it stands on reaches)
            const ground = groundOf(q, edit);
            const onGround = ground ? 2 * Math.min(mid - ground.x0 - 0.3 * em, ground.x1 - 0.3 * em - mid) : Infinity;
            const hard = Math.min(hard0, onGround);
            const soft = Math.min(hard, 2 * Math.min(before ? Infinity : mid - (starts - 0.5 * em), next ? Infinity : edge - 0.5 * em - mid));
            const was = widthOf(q, q.str);
            const now = widthOf(styled(q, edit.style), edit.text);
            const room = Math.max(was, soft);
            if (now > was) spillAt(q, edit, mid - Math.min(now, room) / 2, mid + Math.min(now, room) / 2);
            if (Number.isFinite(room) && now > was && now > room + 0.5) {
              const squeeze = Math.max(0.75, room / now);
              const most = Math.max(was, hard);
              const smaller = now * squeeze > most + 0.5 ? Math.max(0.7, most / (now * squeeze)) : 1;
              // (centred in a table's cell with lines free under it: on as
              // many lines, each centred — a heading over its column, a
              // status in a tall cell — sooner than narrowed or set small)
              const two = (squeeze < 0.9 || smaller < 1) && wl !== null && wr !== null && !q.rule && !q.struck && !q.parts && !q.just ? wrapped(q, edit, room, mid - room / 2) : null;
              fitMap.set(q.id, two || { squeeze, size: smaller < 1 ? Math.round(em * smaller * 2) / 2 : 0 });
            }
          } catch {
            // (not measured: as it is)
          }
          return;
        }
        if (q.align && q.align !== 'left') return;
        try {
          const was = widthOf(q, q.str);
          let now = widthOf(styled(q, edit.style), edit.text);
          // (a leader's dots made up to its old width: what's short of a
          // dot doesn't move the amount after it)
          if (/([.…·_-])\1{5,}\s*$/.test(q.str) && /([.…·_-])\1{2,}\s*$/.test(edit.text) && Math.abs(now - was) < 0.6 * q.pdf.size) now = was;
          const rooms = roomFor(i);
          // (never less than the line took on the page — as the page has
          // it, when the browser makes its old words a little wider: by
          // that, new words narrowed "to their old room" ran a few points
          // past it, over a footnote's mark)
          const held = Math.min(was, q.pdf.width);
          const room = Math.max(held, rooms.soft - by);
          // (grown past its old end onto another ground — a caption running
          // on over a tinted sidebar: on screen its patch, as long as the
          // new words, was a white box on the tint. Told here, by the
          // ground where the new words end; the screen then covers only
          // where the old words were, as the save does.)
          if (now > q.pdf.width + 0.5 * q.pdf.size && Array.isArray(edit.bg) && q.box && !q.pdf.angle && !q.picture) {
            try {
              const b = q.box.sample || q.box;
              const end = Math.min(99, b.left + b.width * Math.min(now, Math.max(room, q.pdf.width)) / q.pdf.width);
              const key = `${doc.id}:${q.id}:sp${Math.round(end)}`;
              if (!grounds.current.has(key)) {
                const c = sampleColors(imgRefs.current[`${doc.id}-${q.page + 1}`], { ...b, left: end - 0.8, width: 0.8 }, true).bg;
                grounds.current.set(key, Math.abs(c[0] - edit.bg[0]) + Math.abs(c[1] - edit.bg[1]) + Math.abs(c[2] - edit.bg[2]) > 30);
              }
              if (grounds.current.get(key)) spillMap.set(q.id, true);
            } catch { /* (the patch as ever) */ }
          }
          // (a centred row's piece makes its own room: the row moves apart)
          if (now > was && now > room + 0.5 && !q.rowMid && !q.rowEnd && !labelFree.has(q.id)) {
            const squeeze = Math.max(0.75, room / now);
            const most = Math.max(held, rooms.hard - by);
            const smaller = now * squeeze > most + 0.5 ? Math.max(0.7, most / (now * squeeze)) : 1;
            fitMap.set(q.id, { squeeze, size: smaller < 1 ? Math.round(q.pdf.size * smaller * 2) / 2 : 0 });
            const fitted = now * squeeze * (smaller < 1 ? (Math.round(q.pdf.size * smaller * 2) / 2) / q.pdf.size : 1);
            // Narrowed as far as it goes and still over its room (a cell
            // too narrow for its new words): they go on two
            // lines, the second under the first, when there's nothing there
            // — no line of the page's, no rule — and both then fit (`wrap`)
            // (rather than set smaller, too: two lines at their own size
            // read better than one at 70%)
            // (still over its own room — its column, the margin —, not only
            // when it would leave the paper: a story's last line ran 35pt
            // past its column, narrowed, with two free lines under it)
            // (or narrowed enough to show — under 90% — with a line free
            // under it: a paragraph's last line given a line's worth of
            // words stood at 76% over an empty row)
            // (not on a dark ground — a name in white on a coloured band:
            // its second line fell off the band, white on the paper. There
            // it's narrowed and set smaller, as with no room under it.)
            // (unless the ground where the new line's foot would be is the
            // same — a page dark all through: read from the page's picture)
            const want = smaller < 1 || now * squeeze > room + 0.5 || squeeze < 0.9;
            let dark = want && Array.isArray(edit.bg) && edit.bg[0] + edit.bg[1] + edit.bg[2] < 540;
            if (dark && q.box) {
              try {
                const b = q.box.sample || q.box;
                const under = sampleColors(imgRefs.current[`${doc.id}-${q.page + 1}`], { ...b, top: b.top + b.height * 2.05, height: b.height * 0.3 }, true).bg;
                if (Math.abs(under[0] - edit.bg[0]) + Math.abs(under[1] - edit.bg[1]) + Math.abs(under[2] - edit.bg[2]) < 45) dark = false;
              } catch { /* (no wrap) */ }
            }
            const two = !dark && want && !by && !follows(i + 1) && !q.rule && !q.struck && !q.parts && !q.just
              // (as wide as the page's own margin allows, not out to the
              // paper's edge: a paragraph's last line made three lines
              // came out wider than the paragraph)
              ? wrapped(q, edit, room, q.pdf.x, q.pdf.x - sentenceStart(i)) : null;
            if (two) {
              fitMap.set(q.id, two);
              now = two.width;
            } else {
              now = fitted;
              // (narrowed, set smaller, nowhere to go on to, and still past
              // its room — off the paper, or over what's beside it: said)
              if (fitted > most * 1.03) fitMap.get(q.id).over = true;
            }
          }
          // (fitted to its room, it's as long as that room on the page: what
          // follows moves by that less the line's width on the page, not
          // less the browser's width for its old words — a footnote's mark
          // was drawn back over the last letters)
          by += now - (fitMap.has(q.id) ? held : was);
          movers.push(q);
        } catch {
          // (not measured: nothing moves)
        }
      });
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, edits]);
  const pushStyle = (id, st0) => {
    // (fitted to its room: set smaller, when narrowing alone wasn't enough)
    const fit = fits.current.get(id);
    const st = fit?.size && !st0?.size ? { ...st0, size: fit.size } : st0;
    const by = pushes.get(id);
    if (!by) return st;
    const [r = 0, u = 0] = st?.move || [];
    // (only pushed along, with no move or size of its own: it stays
    // justified — its spaces spread to its width — as a line in place does)
    return { ...st, move: [r + by, u], ...(!r && !u && !st?.size ? { shove: by || true } : null) };
  };
  // (a pushed piece with no change of its own: its words as they are, in
  // its own colours — read from the page once)
  const pushedColors = useRef(new Map());
  const pushedEdit = (item) => {
    if (!pushes.has(item.id)) return undefined;
    const key = `${doc.id}:${item.id}`;
    if (!pushedColors.current.has(key)) pushedColors.current.set(key, colorsFor(item));
    const c = pushedColors.current.get(key);
    return { text: item.str, bg: c.bg, ink: c.ink };
  };

  // Each changed line's baseline, measured where it's actually drawn, is
  // nudged onto the PDF's own (ascent below the top of its box). In ems, so
  // it holds at any zoom; again once fonts have loaded.
  const alignRuns = useCallback(() => {
    dropBox.current?.querySelectorAll('.pdf-run').forEach((run) => {
      const mark = run.lastElementChild;
      const box = run.parentElement;
      const px = parseFloat(getComputedStyle(box).fontSize);
      if (!mark || !(px > 0)) return;
      // Where the baseline sits from the box's top, in ems, before any
      // nudge. Straight text: measured exactly (to a fraction of a pixel)
      // from where it's drawn, less the nudge already on it; turned text:
      // its layout position (whole pixels). (Both rects carry the box's
      // lift, so it cancels out.)
      const before = parseFloat(run.dataset.nudge || 0);
      // (a page still popping in is drawn at less than full size: undone)
      const rect = box.getBoundingClientRect();
      const scale = box.offsetHeight ? rect.height / box.offsetHeight : 1;
      const baseline = run.dataset.turned
        ? mark.offsetTop / px
        : (mark.getBoundingClientRect().top - rect.top) / (scale || 1) / px - before;
      const nudge = parseFloat(run.dataset.asc) - parseFloat(run.dataset.lift || 0) - baseline;
      run.dataset.nudge = String(nudge);
      const squeeze = parseFloat(run.dataset.squeeze) || 1;
      const t = `translateY(${nudge.toFixed(4)}em)${squeeze !== 1 ? ` scaleX(${squeeze})` : ''}`;
      if (run.style.transform !== t) run.style.transform = t;
      // (stretched a little to the original's width, a stand-in's words
      // are drawn wider than they're laid out: their box is given that
      // much more room — on the side they stretch to — or its patch and
      // outline ended a few points short of the words)
      const extra = squeeze > 1 ? `${(((squeeze - 1) * run.offsetWidth) / px).toFixed(3)}em` : '';
      const origin = run.style.transformOrigin || '';
      const side = origin.startsWith('100%') ? 'marginLeft' : 'marginRight';
      if (origin.startsWith('50%')) {
        const half = extra ? `${(parseFloat(extra) / 2).toFixed(3)}em` : '';
        if (run.style.marginLeft !== half) { run.style.marginLeft = half; run.style.marginRight = half; }
      } else if (run.style[side] !== extra) run.style[side] = extra;
    });
  }, []);
  useLayoutEffect(() => { alignRuns(); });
  useEffect(() => {
    const again = () => alignRuns();
    document.fonts?.addEventListener?.('loadingdone', again);
    return () => document.fonts?.removeEventListener?.('loadingdone', again);
  }, [alignRuns]);

  // ── Scans ──
  // A scanned or photographed page is read once it's open (in the
  // background, a page at a time): each line it finds becomes a line to
  // change like any other, turned with the scan's tilt, in a fixed-width
  // font when the print's letters all take the same room (a receipt).
  useEffect(() => {
    const open = viewRef.current;
    if (!doc || !open || open.id !== doc.id || !doc.pages.some(p => p.scan)) return undefined;
    let stop = false;
    let found = 0;
    let problem = null;
    (async () => {
      for (const p of doc.pages) {
        if (stop || !p.scan) continue;
        // (said in the stats while it lasts: scanned pages still to read)
        setReadLeft(doc.pages.filter(q => q.scan && q.num >= p.num).length);
        // Drawn about 5000px on its long side (small print reads; larger
        // read no better); if that's more than the device can take (a
        // phone's memory), again at a smaller size
        const readAt = async (maxPixels) => {
          let canvas = null;
          try {
            await whenStill();
            const page = await open.view.getPage(p.num);
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(4, 5000 / Math.max(base.width, base.height));
            // A small picture (a screenshot, a low-resolution scan: under
            // two thirds of the pixels it'd be read at) is drawn at its own
            // size and enlarged sharply for the reading (ocr.js, inkWorker.js)
            const grow = p.scanDots > 0 && scale / p.scanDots >= 1.5 ? Math.min(6, scale / p.scanDots) : 1;
            const drawn = await renderPage(page, { scale: scale / grow, maxPixels: maxPixels / (grow * grow) });
            canvas = drawn.canvas;
            page.cleanup();
            if (stop) return null;
            // Only the part its pictures take (the page's own text around
            // them needs no reading, and a smaller picture reads sooner)
            let left = 0;
            let top = 0;
            if (p.scanBox) {
              const [ax, ay] = applyM(drawn.viewport.transform, p.scanBox[0], p.scanBox[1]);
              const [bx, by] = applyM(drawn.viewport.transform, p.scanBox[2], p.scanBox[3]);
              const pad = 8;
              const x0 = Math.max(0, Math.floor(Math.min(ax, bx)) - pad);
              const y0 = Math.max(0, Math.floor(Math.min(ay, by)) - pad);
              const x1 = Math.min(canvas.width, Math.ceil(Math.max(ax, bx)) + pad);
              const y1 = Math.min(canvas.height, Math.ceil(Math.max(ay, by)) + pad);
              if (x1 - x0 > 16 && y1 - y0 > 16 && (x1 - x0) * (y1 - y0) < canvas.width * canvas.height * 0.9) {
                const part = document.createElement('canvas');
                part.width = x1 - x0;
                part.height = y1 - y0;
                part.getContext('2d', { willReadFrequently: true }).drawImage(canvas, -x0, -y0);
                canvas.width = canvas.height = 0;
                canvas = part;
                left = x0 * grow;
                top = y0 * grow;
              }
            }
            const { lines, raw, ink, back } = await readPage(canvas, { grow });
            canvas = null; // (kept, as ink, for reading lines again)
            // (a line's place on the whole page: back from the straightened
            // picture, then from the part that was read)
            const onPage = (x, y) => { const [qx, qy] = back(x, y); return [qx + left, qy + top]; };
            // (its lines are in the enlarged picture's pixels: the page as if drawn that large)
            const viewport = grow > 1 ? page.getViewport({ scale: drawn.viewport.scale * grow, rotation: drawn.viewport.rotation }) : drawn.viewport;
            return { lines, raw, ink, back: onPage, viewport };
          } finally {
            if (canvas) canvas.width = canvas.height = 0;
          }
        };
        let got = null;
        try {
          got = await readAt(12e6);
        } catch (err) {
          if (err?.code === 'library') { problem = err.message; break; }
          try {
            got = await readAt(4e6);
          } catch (again) {
            problem = again?.code === 'library' ? again.message : problem;
          }
        }
        if (stop || viewRef.current !== open) {
          // (its big canvases freed now, not whenever memory's swept: a phone's tight)
          if (got) { got.raw.width = got.raw.height = 0; got.ink.width = got.ink.height = 0; }
          return;
        }
        if (!got) continue;
        const { lines, viewport } = got;
        found += lines.length;
        // Canvas pixels → the PDF's units
        const [a, b, c, d, e0, f0] = viewport.transform;
        const det = a * d - b * c;
        // (a page read straightened: its lines' places taken back onto it first)
        const toPdf = (qx, qy) => {
          const [px, py] = got.back(qx, qy);
          return [(d * (px - e0) - c * (py - f0)) / det, (-b * (px - e0) + a * (py - f0)) / det];
        };
        const items = lines.map((l, k) => {
          const [x, y] = toPdf(l.x0, l.y0);
          const [x1, y1] = toPdf(l.x1, l.y1);
          const font = { base: l.mono ? 'Courier' : l.serif ? 'Times' : 'Helvetica', bold: !!l.bold, italic: !!l.italic };
          // (sized so its capitals stand as tall as the scan's, in the font it's written in)
          let size = Math.max(2, l.cap / viewport.scale / capHeightOf(font));
          // Fixed-width print: every letter takes 0.6 of the size, so the
          // line's length says its size too — and more surely than its
          // height, which tall lower-case letters (d, f, l) overstate: a
          // smaller size the length gives is taken (within reason)
          // (its gaps as one space each: counted in full they made it longer than it is)
          const letters = [...l.text.replace(/\s+/g, ' ')].length;
          if (l.mono && letters >= 4) {
            const bySpan = Math.hypot(x1 - x, y1 - y) / (0.6 * letters - 0.1);
            if (bySpan < size) size = Math.max(size * 0.85, bySpan);
          }
          // (a shallow tail below: printed lines sit close, the patch mustn't cut into the next)
          // (its box reaching as far above its capitals, and below, whatever the font)
          const tall = capHeightOf(font) / 0.718;
          const pdf = { x, y, size, width: Math.hypot(x1 - x, y1 - y), ascent: 0.9 * tall, descent: -0.15 * tall, angle: Math.atan2(y1 - y, x1 - x) };
          return {
            id: `${p.num}-s${k}`,
            page: p.num - 1,
            str: l.text,
            scan: true,
            // (words it may have misread: marked, to be checked — till its
            // close-ups have voted, by how sure the first reading was)
            unsure: (l.sure ?? 0) < 75,
            view: p.view,
            pdf,
            box: boxFor(pdf, p.view),
            fontKey: null,
            font,
          };
        });
        // A line already there as the page's own text (a searchable scan's
        // few invisible lines) isn't added again on top of it
        const own = p.items.filter(it => !it.picture && !it.scan && !it.added && it.pdf);
        const onOwn = (it) => {
          const { x, y, size, width, angle } = it.pdf;
          const mx = x + Math.cos(angle) * width / 2 - Math.sin(angle) * size * 0.3;
          const my = y + Math.sin(angle) * width / 2 + Math.cos(angle) * size * 0.3;
          return own.some(({ pdf: o }) => {
            const dx = mx - o.x;
            const dy = my - o.y;
            const along = dx * Math.cos(o.angle || 0) + dy * Math.sin(o.angle || 0);
            const up = -dx * Math.sin(o.angle || 0) + dy * Math.cos(o.angle || 0);
            return along >= 0 && along <= o.width && up >= -o.size * 0.3 && up <= o.size;
          });
        };
        const fresh = items.filter(it => !onOwn(it));
        // Each line's colours, from the sharp copy it was read from (the
        // page on screen blurs small print: its ink came out grey). A few
        // lines at a time, once nothing moves (it's the page's thread)
        const { raw, ink } = got;
        for (let k = 0; k < items.length; k++) {
          if (stop || viewRef.current !== open) break;
          if (k % 8 === 0) await whenStill();
          const l = lines[k];
          const pad = l.cap * 0.3;
          const x = Math.max(0, Math.floor(l.x0 - pad));
          const y = Math.max(0, Math.floor(Math.min(l.y0, l.y1) - l.cap * 1.25));
          const w = Math.min(raw.width, Math.ceil(l.x1 + pad)) - x;
          const h = Math.min(raw.height, Math.ceil(Math.max(l.y0, l.y1) + l.cap * 0.35)) - y;
          try {
            if (w > 4 && h > 4) items[k].colors = colorsIn(raw, x, y, w, h);
          } catch {
            // (sampled from the page on screen when it's changed)
          }
        }
        if (stop || viewRef.current !== open) {
          raw.width = raw.height = 0;
          ink.width = ink.height = 0;
          return;
        }
        setDoc(prev => (!prev || prev.id !== doc.id ? prev : {
          ...prev,
          pages: prev.pages.map(q => (q.num !== p.num ? q : { ...q, scan: false, read: true, items: [...q.items, ...fresh] })),
        }));
        // Then each line it wasn't sure of, read again on its own (close-ups
        // of the page as it was, and of it made black on white): the
        // readings vote letter by letter, the line's words
        // updating in place (unless it's being changed, or has been)
        try {
          for (let k = 0; k < lines.length; k++) {
            if (stop || viewRef.current !== open) break;
            if ((lines[k].sure ?? 0) >= 90 || !fresh.includes(items[k])) continue;
            // (as a picture's lines are: close-ups at three sizes and in
            // black on white, voted on letter by letter — on a blurred,
            // tilted photo the best whole reading kept "Cappuccing")
            // (its words a space apart, as the close-ups': with its gaps
            // left in, a table row was nothing like them and they got no vote)
            const readings = [{ text: lines[k].text.replace(/\s+/g, ' ').trim(), sure: lines[k].sure }];
            for (const [from, size] of [[raw, 48], [ink, 48], [raw, 32], [raw, 72]]) {
              if (stop || viewRef.current !== open) break;
              readings.push(await rereadLine(from, lines[k], size).catch(() => null));
            }
            const agreed = votedReading(readings);
            if (stop || viewRef.current !== open) continue;
            const id = items[k].id;
            // Still unsure when the readings don't settle: fewer than half
            // of them read the words it ends up with
            // (the vote's words a single space apart: given the first
            // reading's gaps back when they're the same words in number —
            // a table row keeps its columns; compared with gaps folded)
            const one = (t) => t.replace(/\s+/g, ' ').trim();
            const gaps = lines[k].text.match(/\s+/g) || [];
            const voted = agreed ? agreed.text.split(' ') : null;
            const votedText = voted && voted.length === gaps.length + 1 ? voted.map((w, i) => (i ? gaps[i - 1] : '') + w).join('') : agreed?.text;
            const final = one(agreed ? agreed.text : lines[k].text);
            const got = readings.filter(Boolean);
            // (each as the line itself is tidied; and with too few readings
            // to vote — the close-ups failed — it stays as it was)
            const same = (r) => one(headingI(tidyAddress(r.text))) === final;
            const unsure = got.length < 3 ? !!items[k].unsure : got.filter(same).length * 2 < got.length;
            if (unsure !== items[k].unsure) {
              setDoc(prev => (!prev || prev.id !== doc.id ? prev : {
                ...prev,
                pages: prev.pages.map(q => (q.num !== p.num ? q : { ...q, items: q.items.map(it => (it.id === id && !it.cloud ? { ...it, unsure } : it)) })),
              }));
            }
            if (!agreed || final === one(lines[k].text)) continue;
            // (a line already changed keeps the words it was changed from:
            // its "was" and its undo steps name them)
            // (nor one smart read has checked meanwhile: its words are the surer)
            const free = (it) => it.id === id && !it.cloud && editingRef.current !== id && !editsRef.current[id] && !inHistoryRef.current(id);
            setDoc(prev => (!prev || prev.id !== doc.id ? prev : {
              ...prev,
              pages: prev.pages.map(q => (q.num !== p.num ? q : { ...q, items: q.items.map(it => (free(it) ? { ...it, str: votedText } : it)) })),
            }));
          }
        } finally {
          raw.width = raw.height = 0;
          ink.width = ink.height = 0;
        }
      }
      // Nothing came of it (and nothing else on the pages to change): said once
      if (!stop && viewRef.current === open && !found && !doc.pages.some(p => p.items.length)) {
        toast(problem || "couldn't find words to change on this scan", { warn: true });
      }
      if (!stop) setReadLeft(0);
    })();
    return () => { stop = true; setReadLeft(0); };
    // Once per document
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id]);

  // ── Smart read ──
  // A scanned page the app has read is checked by Claude (cloud.js), when
  // it's switched on, there's a key and the device is online: misread
  // words are put right in place and the lines missed are added. A page at
  // a time, after the app's own reading — which stands as it is offline,
  // and whenever a check fails.
  const [smart, setSmartShown] = useState(smartOn);
  const [hasKey, setHasKey] = useState(() => !!cloudKey());
  const [keyOpen, setKeyOpen] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const [checkLeft, setCheckLeft] = useState(0); // pages still to check
  const [checkKick, setCheckKick] = useState(0);
  const smartRef = useRef(smart);
  smartRef.current = smart;
  const checked = useRef(new Set()); // `${doc id}:${page}` checked, or being
  const checking = useRef(false);
  // No way through while the device says it's online (wifi with no
  // internet, the API blocked): tried again after a pause, three times,
  // then left until the device is back online, smart read is switched on
  // again or another PDF opens. Tried again at once each time, it sent a
  // request every 0.7s for as long as the PDF was open.
  const offTries = useRef(0);
  const offTimer = useRef(null);
  useEffect(() => () => clearTimeout(offTimer.current), []);
  const closeKey = useCallback(() => setKeyOpen(false), []);
  const switchSmart = (value) => { offTries.current = 0; setSmart(value); setSmartShown(smartOn()); };
  const saveKey = () => {
    if (!keyDraft.trim()) return;
    setCloudKey(keyDraft);
    setKeyDraft('');
    setHasKey(!!cloudKey());
    switchSmart(true);
  };
  const forgetKey = () => { setCloudKey(''); setHasKey(false); setSmartShown(false); };
  useEffect(() => {
    // (back online: what couldn't get through is tried afresh)
    const on = () => { offTries.current = 0; setOnline(true); setCheckKick(k => k + 1); };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  // One page: drawn at the size Claude takes a picture at (so the places it
  // gives are that picture's pixels), sent with every line known on it
  const checkOne = async (open, docId, num) => {
    await whenStill();
    const page = await open.view.getPage(num);
    const base = page.getViewport({ scale: 1 });
    const [wide] = sizeFor(Math.round(base.width * 4), Math.round(base.height * 4));
    const drawn = await renderPage(page, { scale: wide / base.width, maxPixels: 8e6 });
    page.cleanup();
    let canvas = drawn.canvas;
    try {
      const [w, h] = sizeFor(canvas.width, canvas.height);
      if (w !== canvas.width || h !== canvas.height) {
        const fit = document.createElement('canvas');
        fit.width = w;
        fit.height = h;
        fit.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0, w, h);
        canvas.width = canvas.height = 0;
        canvas = fit;
      }
      const p = docRef.current?.id === docId ? docRef.current.pages.find(q => q.num === num) : null;
      if (!p || viewRef.current !== open) return;
      // Each line's box in the picture (a turned line's: the upright box around it)
      const boxOf = (it) => {
        const x = (it.box.left / 100) * w;
        const y = (it.box.top / 100) * h;
        const bw = (it.box.width / 100) * w;
        const bh = (it.box.height / 100) * h;
        const t = ((it.box.turn || 0) * Math.PI) / 180;
        const xs = [x, x + bw * Math.cos(t), x - bh * Math.sin(t), x + bw * Math.cos(t) - bh * Math.sin(t)];
        const ys = [y, y + bw * Math.sin(t), y + bh * Math.cos(t), y + bw * Math.sin(t) + bh * Math.cos(t)];
        return [Math.max(0, Math.min(...xs)), Math.max(0, Math.min(...ys)), Math.min(w, Math.max(...xs)), Math.min(h, Math.max(...ys))];
      };
      const known = p.items.filter(it => it.box && !it.added);
      const listed = known.filter(it => (it.str || '').trim());
      const jpeg = canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
      const { fixes, missed } = await checkPage({ jpeg, width: w, height: h, lines: listed.map(it => ({ box: boxOf(it), text: it.str })) });
      if (viewRef.current !== open) return;
      // The lines it found that the app's reading missed: lines to change
      // like the rest, in the page's usual typeface, sized by their height
      const view = p.view;
      const [a, b, c, d, e0, f0] = view.transform;
      const det = a * d - b * c;
      const toPdf = (px, py) => {
        const vx = (px * view.width) / w;
        const vy = (py * view.height) / h;
        return [(d * (vx - e0) - c * (vy - f0)) / det, (-b * (vx - e0) + a * (vy - f0)) / det];
      };
      const perPixel = view.width / w / Math.hypot(a, b); // PDF units a picture pixel
      const fonts = new Map();
      for (const it of p.items) if (it.scan && it.font) fonts.set(JSON.stringify(it.font), (fonts.get(JSON.stringify(it.font)) || 0) + 1);
      const font = fonts.size ? JSON.parse([...fonts].sort((x, y) => y[1] - x[1])[0][0]) : { base: 'Helvetica', bold: false, italic: false };
      const boxes = known.map(boxOf);
      const added = [];
      for (const m of missed.slice(0, 200)) {
        const text = m.text.replace(/\s+/g, ' ').trim();
        // (only what the editor's fonts can write back)
        if (!text || /[^ -\u024f\u2000-\u20cf\u2100-\u214f]/.test(text)) continue;
        const l = Math.max(0, m.left);
        const t = Math.max(0, m.top);
        const r = Math.min(w, m.right);
        const bt = Math.min(h, m.bottom);
        if (r - l < 3 || bt - t < 3) continue;
        // (not one lying on a line already there)
        const mx = (l + r) / 2;
        const my = (t + bt) / 2;
        if (boxes.some(q => mx >= q[0] && mx <= q[2] && my >= q[1] && my <= q[3])) continue;
        // Its baseline and capital height from its box: letters with a tail
        // reach under the line, and with no tall letter it stands only as
        // high as a small x
        const tail = /[gjpqy,;]/.test(text);
        const tall = /[A-Z0-9bdfhklt]/.test(text);
        const baseY = tail ? bt - (bt - t) * (tall ? 0.22 : 0.3) : bt;
        const cap = tall ? baseY - t : (baseY - t) / 0.72;
        const [x, y] = toPdf(l, baseY);
        const [x1, y1] = toPdf(r, baseY);
        const high = capHeightOf(font) / 0.718;
        const pdf = { x, y, size: Math.max(2, (cap * perPixel) / capHeightOf(font)), width: Math.hypot(x1 - x, y1 - y), ascent: 0.9 * high, descent: -0.15 * high, angle: Math.atan2(y1 - y, x1 - x) };
        let colors;
        try { colors = colorsIn(canvas, Math.floor(l), Math.floor(t), Math.ceil(r - l), Math.ceil(bt - t)); } catch { /* (sampled from the page on screen) */ }
        added.push({ id: `${num}-c${added.length}`, page: num - 1, str: text, scan: true, cloud: true, unsure: false, view, pdf, box: boxFor(pdf, view), fontKey: null, font, ...(colors ? { colors } : {}) });
        boxes.push([l, t, r, bt]);
      }
      const fixOf = new Map(fixes.map(f => [listed[f.n].id, f.text]));
      const mine = new Set(listed.filter(it => it.scan).map(it => it.id));
      setDoc(prev => (!prev || prev.id !== docId ? prev : {
        ...prev,
        pages: prev.pages.map(q => (q.num !== num ? q : {
          ...q,
          items: [...q.items.map((it) => {
            if (!mine.has(it.id)) return it;
            const text = fixOf.get(it.id);
            // (read right: no longer one to check)
            if (text == null) return { ...it, cloud: true, unsure: false };
            // (a line being changed, or already changed, keeps its words)
            const free = editingRef.current !== it.id && !editsRef.current[it.id] && !inHistoryRef.current(it.id);
            if (!free || !text.trim() || text === it.str) return { ...it, cloud: true };
            return { ...it, str: text, cloud: true, unsure: false };
          }), ...added.filter(n => !q.items.some(it => it.id === n.id))],
        })),
      }));
    } finally {
      canvas.width = canvas.height = 0;
    }
  };
  const readCount = doc ? doc.pages.filter(p => p.read).length : 0;
  useEffect(() => {
    const open = viewRef.current;
    if (!doc || !smart || !online || checking.current || !open || open.id !== doc.id) return;
    if (offTries.current >= 3) return;
    const docId = doc.id;
    const waiting = () => {
      const now = docRef.current;
      if (!now || now.id !== docId || viewRef.current !== open || !smartRef.current || navigator.onLine === false) return [];
      return now.pages.filter(p => p.read && !checked.current.has(`${docId}:${p.num}`));
    };
    if (!waiting().length) return;
    checking.current = true;
    (async () => {
      let said = false;
      let noWay = false;
      try {
        for (;;) {
          const todo = waiting();
          setCheckLeft(todo.length);
          if (!todo.length) break;
          const tag = `${docId}:${todo[0].num}`;
          checked.current.add(tag);
          try {
            await checkOne(open, docId, todo[0].num);
            offTries.current = 0;
          } catch (err) {
            if (viewRef.current !== open) break;
            // (no way through: tried again once the device is back online)
            if (err?.code === 'offline') { checked.current.delete(tag); noWay = true; break; }
            if (err?.code === 'key') {
              checked.current.delete(tag);
              switchSmart(false);
              toast('Claude refused the key', { warn: true });
              setKeyOpen(true);
              break;
            }
            // (said once a PDF: its other pages are still tried)
            if (!said) toast(`smart read couldn't check page ${todo[0].num}${err?.code === 'busy' ? ': Claude is busy' : ''}`, { warn: true });
            said = true;
          }
        }
      } finally {
        checking.current = false;
        setCheckLeft(0);
        clearTimeout(offTimer.current);
        if (noWay && navigator.onLine !== false) {
          offTries.current += 1;
          if (offTries.current < 3) offTimer.current = setTimeout(() => setCheckKick(k => k + 1), 4000 * offTries.current);
          else toast("smart read can't reach Claude — the app's own reading stands", { warn: true });
        } else {
          // (a PDF opened meanwhile: its pages looked at now)
          setCheckKick(k => k + 1);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, smart, online, readCount, checkKick]);

  // ── New text ──
  // Double-click an empty spot on a page (or tap one with "add text" on):
  // a new line starts there, in the size and font of the nearest text,
  // upright on screen. Left empty, it goes again.
  const [readLeft, setReadLeft] = useState(0); // scanned pages still being read
  const [adding, setAdding] = useState(false);
  const addAt = (page, e) => {
    const view = page.view;
    if (!view || !doc) return;
    const r = e.currentTarget.getBoundingClientRect();
    const fx = ((e.clientX - r.left) / r.width) * view.width;
    const fy = ((e.clientY - r.top) / r.height) * view.height;
    const [a, b, c, d, e0, f0] = view.transform;
    const det = a * d - b * c;
    if (!det) return;
    const x = (d * (fx - e0) - c * (fy - f0)) / det;
    const y = (-b * (fx - e0) + a * (fy - f0)) / det;
    // Upright on screen: the page's own turn, undone
    const angle = Math.atan2(-b / det, d / det);
    const near = nearestLine(page.items, x, y);
    const size = near?.pdf.size ?? 12;
    // The tap marks the middle of the letters: the baseline a little below it
    const down = size * 0.35;
    const pdf = {
      x: x + down * Math.sin(angle),
      y: y - down * Math.cos(angle),
      size,
      width: 0,
      ascent: near?.pdf.ascent ?? 0.8,
      descent: near?.pdf.descent ?? -0.2,
      angle,
    };
    const item = {
      id: `${page.num}-new${nextAdded++}`,
      page: page.num - 1,
      str: '',
      added: true,
      view,
      pdf,
      box: boxFor(pdf, view),
      fontKey: near?.fontKey ?? null,
      font: near?.font ?? { base: 'Helvetica', bold: false, italic: false },
    };
    item.colors = { bg: colorsFor(item).bg, ink: near ? colorsFor(near).ink : [0, 0, 0] };
    setDoc(prev => (!prev || prev.id !== doc.id ? prev : {
      ...prev,
      pages: prev.pages.map(p => (p.num !== page.num ? p : { ...p, items: [...p.items, item] })),
    }));
    // (add text stays on: another tap starts another line, as in a text
    // editor; the next line starts in the look last chosen)
    startEdit(item);
    setDraftStyle(nextStyle ? { ...nextStyle, move: undefined } : null);
  };
  // The add text panel's line, and its look as it is now
  const allItems = doc ? doc.pages.flatMap(p => p.items) : [];
  // A long PDF's lines are drawn a few pages at a time: the first pages'
  // with the pages, the rest once all is still, four pages a frame (all
  // 1,200 lines of 40 pages drawn at once froze the opening ~700ms on a
  // slowed phone before the pages could pop in). The page of the line being
  // typed in, or selected, is always drawn.
  const [linesDrawn, setLinesDrawn] = useState({ id: null, upTo: 0 });
  const linesUpTo = doc && linesDrawn.id === doc.id ? linesDrawn.upTo : FIRST_LINE_PAGES;
  useEffect(() => {
    if (!doc || linesUpTo >= doc.pages.length) return undefined;
    let off = false;
    let f = 0;
    whenStill().then(() => {
      if (off) return;
      f = requestAnimationFrame(() => setLinesDrawn({ id: doc.id, upTo: linesUpTo + 4 }));
    });
    return () => { off = true; cancelAnimationFrame(f); };
  }, [doc, linesUpTo]);
  const busyPages = new Set([editing, selected].map(id => (id ? allItems.find(q => q.id === id)?.page : undefined)).filter(n => n !== undefined));
  const linesShown = (p) => p.num - 1 < linesUpTo || busyPages.has(p.num - 1);
  // (a new line, or one of the PDF's own: the one being typed, else the
  // last one tapped)
  const targetId = adding ? (allItems.some(q => q.id === editing) ? editing : picked) : null;
  const target = targetId ? allItems.find(q => q.id === targetId) || null : null;
  // (size and place: not a picture of text, covered whole where it is)
  const canPlace = !target || target.added || !target.picture;
  const typingTarget = !!target && editing === target.id;
  const styleOfTarget = !target ? nextStyle : typingTarget ? draftStyle : edits[target.id]?.style ?? null;
  // A line's look as drawn now (a drag under way included)
  const styleOf = (item, edit, typing) => {
    const st = typing ? draftStyle : edit?.style ?? null;
    if (!dragMove || dragMove.id !== item.id) return st;
    const [r = 0, u = 0] = st?.move || [];
    return { ...st, move: [r + dragMove.right, u + dragMove.up] };
  };
  // A change to the look of `item` (or, with none, of the next new line):
  // while it's typed, kept with its words; once saved, one step to undo
  const setStyleFor = (item, patch) => {
    if (!item) {
      setNextStyle(st => cleanStyle({ ...st, ...patch, move: undefined }));
      return;
    }
    const typing = editingRef.current === item.id;
    const before = typing ? draftStyle : editsRef.current[item.id]?.style ?? null;
    const after = cleanStyle({ ...before, ...patch });
    // (the next line starts like this one — a new one: the PDF's own
    // lines' looks are theirs)
    if (!('move' in patch) && item.added) setNextStyle(cleanStyle({ ...after, move: undefined }));
    if (typing) { setDraftStyle(after); return; }
    const group = 'color' in patch ? `color-${item.id}` : null;
    const edit = editsRef.current[item.id];
    if (!edit) {
      // One of the PDF's lines, untouched till now: a change from here on
      if (item.added || !after || (item.picture && !item.read)) return;
      const colors = colorsFor(item);
      changeEdits({ ...editsRef.current, [item.id]: { text: item.str, bg: colors.bg, ink: colors.ink, style: after } }, group);
      return;
    }
    if (sameStyle(edit.style, after)) return;
    const { style: _drop, ...rest } = edit;
    const next = { ...editsRef.current, [item.id]: after ? { ...rest, style: after } : rest };
    // (its look put back, its words never changed: no change at all)
    if (!after && !item.added && rest.text === item.str) delete next[item.id];
    changeEdits(next, group);
  };
  const setStyle = (patch) => setStyleFor(target, patch);
  // A font from the menu (or bold / italic on one): its file loaded first,
  // so the line is never measured or drawn in the stand-in
  const setStyleRef = useRef(setStyle);
  setStyleRef.current = setStyle;
  const setLook = async (patch) => {
    const key = 'font' in patch ? patch.font : styleOfTarget?.font;
    if (fontOf(key)?.file) {
      const got = await loadTextFont(key, patch.bold ?? shown.bold, patch.italic ?? shown.italic);
      // (a font picked that can't be had — offline before its first use —
      // isn't taken: the button said "Roboto" over words still drawn, and
      // saved, in the stand-in)
      if (!got && 'font' in patch) {
        toast(`couldn't load ${fontOf(key).label} — it needs a connection the first time`, { warn: true });
        return;
      }
    }
    setStyleRef.current(patch);
  };
  const pickFont = (key) => setLook({ font: key === 'auto' ? undefined : key });
  // "match": the line takes the look of the page's own line nearest where it
  // is (font, size, bold / italic, colour) and covers what's under it in
  // the colour around it, so it sits in like the PDF's words (a new line
  // otherwise covers nothing). Pressed again, it's back to its own look.
  const matchLook = (item) => {
    if (!item) {
      setNextStyle(st => cleanStyle({ ...st, match: !st?.match, like: undefined }));
      return;
    }
    const typing = editingRef.current === item.id;
    const edit = editsRef.current[item.id];
    const before = typing ? draftStyle : edit?.style ?? null;
    if (before?.match) {
      setStyleFor(item, { match: undefined, like: undefined });
      return;
    }
    const page = doc.pages[item.page];
    const at = styled(item, before).pdf;
    const near = nearestLine(page.items, at.x, at.y);
    const like = near ? { fontKey: near.fontKey, font: near.font, size: near.pdf.size, ascent: near.pdf.ascent, descent: near.pdf.descent } : null;
    const after = cleanStyle({ ...before, font: undefined, bold: undefined, italic: undefined, size: undefined, color: undefined, match: true, like });
    // The colour under it as it'll be drawn (as long as its words, or two
    // letters), and the nearby line's ink
    const drawn = styled(item, after);
    const text = typing ? draft : edit?.text ?? '';
    const { x, y, size, ascent, descent } = drawn.pdf;
    const w = Math.max(size * 2, cssWidthEm(cssFont(drawn.font), text) * size);
    const was = typing ? draftColors : edit || colorsFor(item);
    let bg = was?.bg || [255, 255, 255];
    try {
      bg = sampleColors(imgRefs.current[`${doc.id}-${item.page + 1}`], rectFor({ x0: x, y0: y + descent * size, x1: x + w, y1: y + ascent * size }, page.view)).bg;
    } catch {
      // (the page not drawn yet: the colour it had)
    }
    const ink = near ? colorsFor(near).ink : was?.ink || [0, 0, 0];
    setNextStyle(cleanStyle({ match: true }));
    if (typing) {
      setDraftStyle(after);
      setDraftColors({ bg, ink });
      return;
    }
    if (!edit) return;
    changeEdits({ ...editsRef.current, [item.id]: { ...edit, bg, ink, style: after } });
  };
  const matched = !!styleOfTarget?.match;
  // The colour picked (none: the nearby line's); pressed again, it's off
  const inkPicked = styleOfTarget?.color || null;
  const customInk = inkPicked && !INKS.some(([, c]) => sameInk(c, inkPicked)) ? inkPicked : null;
  const pickInk = (c) => setStyle({ color: sameInk(c, inkPicked) ? undefined : c });
  // A colour taken off the page itself, under a magnifying glass: with it
  // on, a finger (or the pointer) on a page shows the spot enlarged in a
  // round glass above it, each of the page's dots a square, ringed in the
  // colour at its middle; let go (a click), that colour is the line's. The
  // glass is moved and drawn from the pointer's own events, no state: a
  // redraw of the pages per move would stall it. Escape, or a tap off the
  // pages, puts it away.
  const [picking, setPicking] = useState(false);
  const loupeRef = useRef(null);
  useEffect(() => {
    if (!picking) return undefined;
    const glass = loupeRef.current;
    const canvas = glass?.querySelector('canvas');
    const ctx = canvas?.getContext('2d');
    const copies = new Map();
    const N = 11; // (dots across the glass)
    let colour = null;
    let down = false;
    let tapped = false; // (a finger lifted on a page: its click is still to come)
    document.documentElement.classList.add('pdf-picking');
    const copyOf = (img) => {
      let c = copies.get(img);
      if (!c && img.naturalWidth) {
        const el = document.createElement('canvas');
        el.width = img.naturalWidth;
        el.height = img.naturalHeight;
        const cx = el.getContext('2d', { willReadFrequently: true });
        cx.drawImage(img, 0, 0);
        c = { el, cx };
        copies.set(img, c);
      }
      return c;
    };
    const look = (e) => {
      const page = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.pdf-page');
      const img = page?.querySelector('.pdf-page-img');
      const copy = img && copyOf(img);
      if (!copy || !glass || !ctx) { colour = null; glass?.classList.remove('on'); return false; }
      const r = img.getBoundingClientRect();
      const x = Math.max(0, Math.min(copy.el.width - 1, Math.floor(((e.clientX - r.left) / r.width) * copy.el.width)));
      const y = Math.max(0, Math.min(copy.el.height - 1, Math.floor(((e.clientY - r.top) / r.height) * copy.el.height)));
      const half = (N - 1) / 2;
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(copy.el, x - half, y - half, N, N, 0, 0, canvas.width, canvas.height);
      const d = copy.cx.getImageData(x, y, 1, 1).data;
      colour = [d[0], d[1], d[2]];
      glass.style.setProperty('--picked', `rgb(${colour.join(', ')})`);
      // (over the finger, clear of it; beside the pointer; kept on screen)
      const size = glass.offsetWidth;
      const up = e.pointerType === 'mouse' ? size / 2 + 18 : size / 2 + 56;
      const cx = Math.max(size / 2 + 4, Math.min(window.innerWidth - size / 2 - 4, e.clientX));
      const cy = e.clientY - up < size / 2 + 4 ? e.clientY + up : e.clientY - up;
      glass.style.left = `${cx - size / 2}px`;
      glass.style.top = `${cy - size / 2}px`;
      glass.classList.add('on');
      return true;
    };
    const onDown = (e) => {
      // (the glass's own button, the colours: theirs)
      if (e.target.closest?.('.ink-row')) return;
      // (off the pages: the start of a scroll, or a tap — which its click
      // puts the glass away on)
      if (!look(e)) return;
      down = true;
      e.preventDefault();
      e.stopPropagation();
    };
    const onMove = (e) => { if (down || e.pointerType === 'mouse') look(e); };
    const onUp = (e) => {
      if (!down) return;
      down = false;
      e.preventDefault();
      e.stopPropagation();
      // (a touch the phone took back picks nothing)
      if (e.type === 'pointerup') { tapped = true; look(e); if (colour) setStyleRef.current({ color: colour }); }
      setPicking(false);
    };
    // (the tap that took the colour isn't a tap on the line under it)
    // (a tap anywhere else puts the glass away; a scroll of the page to
    // bring the PDF back into view — the colours are a screen below the
    // box now — doesn't)
    const onClick = (e) => {
      if (e.target.closest?.('.pdf-page')) { e.preventDefault(); e.stopPropagation(); } else if (!e.target.closest?.('.ink-row')) setPicking(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setPicking(false); } };
    const noScroll = (e) => { if (down) e.preventDefault(); };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('touchmove', noScroll, { capture: true, passive: false });
    return () => {
      document.documentElement.classList.remove('pdf-picking');
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onUp, true);
      // (the click comes after the pointer's up — on a phone a moment
      // after: swallowed once, or let go of after 400ms)
      // (put away any other way, no click is owed: the next tap is its own)
      const done = () => { clearTimeout(late); document.removeEventListener('click', onClick, true); document.removeEventListener('click', done, true); };
      const late = setTimeout(done, tapped ? 400 : 0);
      if (tapped) document.addEventListener('click', done, true);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('touchmove', noScroll, { capture: true });
      glass?.classList.remove('on');
      copies.forEach(c => { c.el.width = c.el.height = 0; });
    };
  }, [picking]);
  useEffect(() => { if (!doc || !adding) setPicking(false); }, [doc, adding]);
  // What the panel shows: the line's font and size as drawn (with no line,
  // the next one's: its size "auto", the nearby text's)
  const shownItem = target ? styled(target, styleOfTarget) : null;
  const shown = shownItem
    ? { bold: !!shownItem.font.bold, italic: !!shownItem.font.italic, size: Math.round(shownItem.pdf.size * 2) / 2 }
    : { bold: !!nextStyle?.bold, italic: !!nextStyle?.italic, size: nextStyle?.size ?? null };
  const clampSize = (v) => Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(v * 2) / 2));
  // The size box: typed freely, taken on Enter or leaving it (one undo
  // step, not one per digit); shows the line's size otherwise
  const sizeRef = useRef(null);
  const [sizeText, setSizeText] = useState('');
  useEffect(() => {
    if (document.activeElement !== sizeRef.current) setSizeText(shown.size ? String(shown.size) : '');
  }, [shown.size, targetId]);
  const applySize = () => {
    const v = parseFloat(sizeText);
    if (Number.isFinite(v) && v > 0) {
      const size = clampSize(v);
      setSizeText(String(size));
      if (size !== shown.size) setStyle({ size });
    } else setSizeText(shown.size ? String(shown.size) : '');
  };
  const stepSize = (by) => {
    const from = shown.size ?? (target ? target.pdf.size : 12);
    setUndone(n => n + 1); // (a step in size glides too)
    setStyle({ size: clampSize((by > 0 ? Math.floor(from) : Math.ceil(from)) + by) });
  };
  const nudge = (item, right, up) => {
    const [r = 0, u = 0] = (editingRef.current === item.id ? draftStyle : editsRef.current[item.id]?.style)?.move || [];
    setStyleFor(item, { move: [r + right, u + up] });
  };
  // Dragging a new line (add text on): held and moved like a text box; a
  // press that doesn't move is a tap (opens it to type)
  const dragRef = useRef(null);
  const dragged = useRef(false);
  // One of the PDF's lines, untouched, as it's dragged (or an arrow held):
  // drawn as the change it'll be once let go
  const dragGhost = useRef(null);
  const ghostFor = (item) => {
    if (item.added || editsRef.current[item.id]) { dragGhost.current = null; return; }
    const colors = colorsFor(item);
    dragGhost.current = { id: item.id, edit: { text: item.str, bg: colors.bg, ink: colors.ink } };
  };
  const startDrag = (item, e) => {
    if (!adding || e.button > 0) return;
    ghostFor(item);
    const layer = e.currentTarget.closest('.pdf-text-layer');
    const r = layer?.getBoundingClientRect();
    if (!r?.width) return;
    // CSS pixels → the PDF's units (the drawn page's scale, and its view's)
    const viewScale = Math.hypot(item.view.transform[0], item.view.transform[1]) || 1;
    const k = item.view.width / r.width / viewScale;
    dragRef.current = { id: item.id, item, x: e.clientX, y: e.clientY, k, moved: false, pointer: e.pointerId, el: e.currentTarget };
    dragged.current = false;
  };
  useEffect(() => {
    const move = (e) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointer) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      if (!d.moved) {
        d.moved = true;
        try { d.el.setPointerCapture(d.pointer); } catch { /* (gone) */ }
      }
      e.preventDefault();
      setDragMove({ id: d.id, right: dx * d.k, up: -dy * d.k });
    };
    const up = (e) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointer) return;
      dragRef.current = null;
      if (!d.moved) return;
      dragged.current = true; // (the click that follows isn't a tap)
      setDragMove(null);
      if (e.type === 'pointercancel') return;
      setPicked(d.id);
      nudgeRef.current(d.item, (e.clientX - d.x) * d.k, -(e.clientY - d.y) * d.k);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);
  const nudgeRef = useRef(nudge);
  nudgeRef.current = nudge;
  // An arrow held down: the line keeps moving (a step at once, then on its
  // own after 0.4s, faster the longer it's held), shown as a drag is, and is one
  // step to undo once let go
  const holdRef = useRef(null);
  const startHold = (r, u, e) => {
    if (!target || e.button > 0) return;
    const k = e.shiftKey ? 10 : 1;
    ghostFor(target);
    const h = { item: target, r: r * k, u: u * k, right: 0, up: 0, ticks: 0, timer: null };
    const step = (times) => {
      h.right += h.r * times;
      h.up += h.u * times;
      setDragMove({ id: h.item.id, right: h.right, up: h.up });
    };
    holdRef.current = h;
    step(1);
    const tick = () => {
      h.ticks++;
      step(h.ticks > 40 ? 6 : h.ticks > 15 ? 3 : 1);
      h.timer = setTimeout(tick, 35);
    };
    h.timer = setTimeout(tick, 400);
  };
  const endHold = () => {
    const h = holdRef.current;
    if (!h) return;
    holdRef.current = null;
    clearTimeout(h.timer);
    setDragMove(null);
    nudgeRef.current(h.item, h.right, h.up);
  };
  useEffect(() => () => clearTimeout(holdRef.current?.timer), []);

  // One panel at a time: opening add text closes find first (and the
  // other way round), then opens once it has shut
  const swapTimer = useRef(null);
  const [swapping, setSwapping] = useState(null); // 'add' | 'find' while the other one shuts
  // A panel opened under the box (it takes most of the screen: the panels
  // are below the fold): the page glides down on the curve as it opens,
  // just far enough to show all of it — it opened out of sight, and only
  // its button's outline said so. Pieces added on top, each clock from its
  // first frame.
  const pageGlide = useRef({ pieces: [], frame: 0 });
  const glidePage = (dy) => {
    if (prefersReducedMotion()) { window.scrollBy(0, dy); return; }
    const g = pageGlide.current;
    g.pieces.push({ dy, start: null, done: 0 });
    if (g.frame) return;
    const step = (now) => {
      let by = 0;
      g.pieces.forEach((pc) => {
        if (pc.start === null) pc.start = now;
        const at = motionEase(Math.min(1, (now - pc.start) / MOTION_MS));
        by += pc.dy * (at - pc.done);
        pc.done = at;
      });
      g.pieces = g.pieces.filter(pc => pc.done < 1);
      // (what the page couldn't scroll yet — the panel still opening, the
      // page not that tall so far — is owed to the next frames: dropped, it
      // stopped 13px short of its 24)
      const want = by + (g.short || 0);
      const before = window.scrollY;
      if (want) window.scrollBy(0, want);
      g.short = g.pieces.length ? want - (window.scrollY - before) : 0;
      g.frame = g.pieces.length ? requestAnimationFrame(step) : 0;
    };
    g.frame = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(pageGlide.current.frame), []);
  const openPanel = (which) => {
    // Already on its way (the other one still shutting): let it come in its
    // turn — opened now, both panels moved at once (a line tapped, Ctrl + F)
    if (swapping === which) return;
    clearTimeout(swapTimer.current);
    const other = which === 'add' ? findOpen : adding;
    const open = () => {
      setSwapping(null);
      if (which === 'add') setAdding(true);
      else {
        setFindOpen(true);
        requestAnimationFrame(() => findRef.current?.focus({ preventScroll: true }));
      }
    };
    if (!other) { open(); return; }
    if (which === 'add') setFindOpen(false); else setAdding(false);
    setSwapping(which);
    swapTimer.current = setTimeout(open, MOTION_MS);
  };
  const closePanels = () => {
    clearTimeout(swapTimer.current);
    setSwapping(null);
    setAdding(false);
    setFindOpen(false);
  };
  useEffect(() => () => clearTimeout(swapTimer.current), []);

  // A new line left empty: gone again
  // A line of yours, selected (not typed in): outlined, with its trash, the
  // add text panel open on it
  const selectLine = (item) => {
    setSelected(item.id);
    setPicked(item.id);
    if (!adding) openPanel('add');
  };
  const dropAdded = (item) => {
    setDoc(prev => (!prev ? prev : {
      ...prev,
      pages: prev.pages.map(p => (p.num !== item.page + 1 ? p : { ...p, items: p.items.filter(q => q.id !== item.id) })),
    }));
  };

  // ── Find and replace ──
  // Every line holding the words (any case), as it reads now; replace all
  // is one change to undo. Open, it reads the pictures of text too, one by
  // one, so an email's header can be found.
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  // What counts as the same words (findText.js): never case, accents,
  // curly quotes, dashes or odd spaces; in words read off a picture (OCR),
  // not Tesseract's mix-ups either (0 / O, 1 / l / I, rn / m, dropped spaces)
  const textOf = (item) => edits[item.id]?.text ?? item.str;
  const ocrRead = (item) => !!(item.picture || item.scan);
  const findKey = findOpen && doc ? findText : '';
  const [wholeWords, setWholeWords] = useState(false); // only where the words stand whole
  const matches = new Set();
  // (where each match starts — a line holding the words, the first line or
  // piece of a phrase that runs on: what Enter goes to, once a match, not
  // once for each line it's on)
  const heads = new Set();
  // (and the other lines or pieces of the phrase each one starts: marked
  // stronger with it when Enter goes there)
  const phrases = new Map();
  const phrase = (head, ids) => { const set = phrases.get(head) || new Set(); ids.forEach(id => set.add(id)); phrases.set(head, set); };
  // (how many times the words are there — what the stats say: a line
  // holding them twice is two, a phrase wrapped over two lines one. By
  // lines marked, 61 names on three pages were "matches 75".)
  let found = 0;
  // (what's been asked of a line's words is kept while the same words are
  // looked for: every line was gone through again on every draw — each
  // key, each Enter, each frame of a drag — ~60ms a draw for 3,700 lines)
  const asked = useRef({ key: null, whole: false, plain: new Map(), ocr: new Map() });
  if (asked.current.key !== findKey || asked.current.whole !== wholeWords) asked.current = { key: findKey, whole: wholeWords, plain: new Map(), ocr: new Map() };
  if (findKey.trim()) {
    doc.pages.forEach(p => p.items.forEach((item) => {
      const text = textOf(item);
      const ocr = ocrRead(item);
      const seen = ocr ? asked.current.ocr : asked.current.plain;
      let hit = seen.get(text);
      if (hit === undefined) {
        hit = findIn(text, findKey, { ocr, whole: wholeWords }).length;
        seen.set(text, hit);
      }
      if (hit) { matches.add(item.id); heads.add(item.id); found += hit; }
    }));
  }
  // A phrase of several words that runs from one line's end onto the next
  // line's start (a name, an address wrapped by the page): both lines hold
  // it, and it's replaced across the two
  const spans = [];
  // (and one that runs down three lines or more: a table cell's wrapped
  // comment, a narrow column — "check her spelling of" / "longer words
  // before" / "handing work in." wasn't found at all)
  const chains = [];
  // (or a word the page broke with a hyphen at a line's end: "infor-" /
  // "mation" is found as "information")
  const severalWords = /\S\s+\S/.test(findKey.trim());
  const brokenAt = findKey.trim() ? doc.pages.some(p => p.items.some(q => BREAK.test(textOf(q).trimEnd()) || SPLIT.test(textOf(q).trimEnd()))) : false;
  // (`loose`: the close matches' pass — spaces and punctuation left out)
  const spanPass = (loose) => {
    if (!(severalWords || (brokenAt && !loose))) return;
    const firstWord = findKey.trim().split(/\s+/)[0];
    const manyWords = findKey.trim().split(/\s+/).length >= 3;
    doc.pages.forEach((p, pi) => {
      const rows = p.items.filter(q => q.box && textOf(q).trim());
      rows.forEach((a) => {
        // (only a line whose end could start the phrase: asked of every
        // pair on every draw, a long PDF's find box lagged)
        const tail = textOf(a).slice(-(findKey.length + (loose ? 16 : 4)));
        // (a broken word's first half must be in what's looked for)
        const end = textOf(a).trimEnd();
        const half = BREAK.test(end) ? fold(end.slice(0, -1).split(/\s+/).pop(), { ocr: ocrRead(a) }).s : SPLIT.test(end) ? fold(end.split(/\s+/).pop(), { ocr: ocrRead(a) }).s : '';
        const broken = !loose && !!half && fold(findKey, { ocr: ocrRead(a) }).s.includes(half);
        if (!broken && !(severalWords && findIn(tail, firstWord, { ocr: ocrRead(a), loose }).length)) return;
        // The line under it: the nearest one lower down (not far) that lies
        // under it sideways too — not the next in reading order: in a table
        // or two columns that's the cell beside it, and a row's last cell
        // ran on into the next row's first
        const h = a.box.height || 1;
        let b = null;
        const lower = [];
        rows.forEach((q) => {
          const down = q.box.top - a.box.top;
          if (q === a || !(down > h * 0.5 && down < h * 3.5)) return;
          if (!(q.box.left < a.box.left + a.box.width && q.box.left + q.box.width > a.box.left)) return;
          lower.push(q);
          if (!b || down < b.box.top - a.box.top) b = q;
        });
        // (or, at a column's foot with nothing under it, the top of the next
        // column: the nearest line to its right level with its own
        // column's first, about as wide and as large — "found the" / "very
        // final" over a newsletter's column break wasn't found)
        const across = (q) => !!q && !!replaceAcross(textOf(a), textOf(q), findKey, '', { ocr: ocrRead(a) || ocrRead(q), whole: wholeWords, loose });
        // (what's a little under the column — a heading, the next block —
        // isn't its next line when the phrase doesn't go on there)
        // (the column's foot: no line of its size right under it)
        const foot = !!a.pdf && !rows.some(q => q !== a && q.pdf && Math.abs(q.pdf.size - a.pdf.size) <= 0.02 * a.pdf.size && q.box.top - a.box.top > h * 0.5 && q.box.top - a.box.top < h * 1.8
          && q.box.left < a.box.left + a.box.width && q.box.left + q.box.width > a.box.left);
        // (of the pieces on the line under it — a raised footnote mark at
        // that line's end stands a little higher than its words and was
        // taken for "the nearest" — the one the phrase goes on in)
        if (b && !across(b)) b = lower.filter(q => q !== b && q.box.top - b.box.top < h * 0.7).sort((p, q) => p.box.left - q.box.left).find(across) || null;
        if (!b && foot && !a.pdf.angle) {
          const over = (q, r) => q.box.left < r.box.left + r.box.width && q.box.left + q.box.width > r.box.left;
          let top = a;
          for (let n = 0; n < 200; n++) {
            let up = null;
            rows.forEach((q) => {
              const rise = top.box.top - q.box.top;
              if (q === top || !q.pdf || Math.abs(q.pdf.size - a.pdf.size) > 0.02 * a.pdf.size || !(rise > h * 0.5 && rise < h * 2.2) || !over(q, top)) return;
              if (!up || rise < top.box.top - up.box.top) up = q;
            });
            if (!up) break;
            top = up;
          }
          if (top !== a) {
            rows.forEach((q) => {
              if (!q.pdf || q.box.left <= a.box.left + a.box.width || Math.abs(q.box.top - top.box.top) > h * 0.5) return;
              // (a shorter one may be a paragraph's last line at the column's
              // top: "…on the next" / "page. Paragraph 6 ends here.")
              if (Math.abs(q.pdf.size - a.pdf.size) > 0.02 * a.pdf.size || q.box.width - top.box.width > 0.5 * top.box.width) return;
              if (q.box.left - (a.box.left + a.box.width) > top.box.width * 0.5) return;
              if (!b || q.box.left < b.box.left) b = q;
            });
          }
          // (or the next column starts higher than this one — a heading
          // over the first column only: the line to its right with none
          // of its size over it, higher than this one, that the phrase
          // goes on in)
          if (!across(b)) {
            b = rows.filter(q => q.pdf && !q.pdf.angle && q.box.left > a.box.left + a.box.width && q.box.top < a.box.top
              && Math.abs(q.pdf.size - a.pdf.size) <= 0.02 * a.pdf.size
              && q.box.left - (a.box.left + a.box.width) < Math.max(top.box.width, a.box.width)
              && !rows.some(r => r !== q && r.pdf && Math.abs(r.pdf.size - q.pdf.size) <= 0.02 * q.pdf.size && q.box.top - r.box.top > h * 0.5 && q.box.top - r.box.top < h * 2.2 && over(r, q)))
              .sort((p1, p2) => p1.box.left - p2.box.left).find(across) || null;
          }
        }
        // (or, at a page's foot, the top of the next page: a sentence or
        // a name the page break parted — "…and goes" / "Second page…"
        // wasn't found. One of the page's last four lines (a footer may
        // stand under it) with none of its size right under it, and one
        // of the next page's first four of that size (a header may
        // stand over it) that the phrase goes on in.)
        if (!across(b) && foot && a.pdf && !a.pdf.angle && doc.pages[pi + 1]) {
          const lowest = [...rows].sort((q, r) => r.box.top - q.box.top).slice(0, 4);
          if (lowest.includes(a)) {
            b = doc.pages[pi + 1].items.filter(q => q.box && q.pdf && !q.pdf.angle && textOf(q).trim()).sort((q, r) => q.box.top - r.box.top).slice(0, 4)
              .filter(q => Math.abs(q.pdf.size - a.pdf.size) <= 0.02 * a.pdf.size).find(across) || null;
          }
        }
        if (across(b)) {
          spans.push({ a, b });
          found += 1;
          matches.add(a.id);
          heads.add(a.id);
          phrase(a.id, [b.id]);
          matches.add(b.id);
        } else if (manyWords && a.pdf && !a.pdf.angle) {
          // Down the lines under it, each the nearest lower one that lies
          // under the last sideways, in its size — only when the whole of
          // the second line is in what's looked for
          const below = (x) => {
            const hx = x.box.height || 1;
            let n = null;
            rows.forEach((q) => {
              const down = q.box.top - x.box.top;
              if (q === x || !q.pdf || !(down > hx * 0.5 && down < hx * 3.5)) return;
              if (!(q.box.left < x.box.left + x.box.width && q.box.left + q.box.width > x.box.left)) return;
              if (Math.abs(q.pdf.size - a.pdf.size) > 0.02 * a.pdf.size) return;
              if (!n || down < n.box.top - x.box.top) n = q;
            });
            return n;
          };
          const second = below(a);
          const o = { ocr: ocrRead(a), loose };
          if (second && fold(findKey, o).s.includes(fold(textOf(second), o).s.trim())) {
            const lines = [a, second];
            while (lines.length < 8) {
              const n = below(lines[lines.length - 1]);
              if (!n || lines.includes(n)) break;
              lines.push(n);
            }
            const done = replaceDown(lines.map(textOf), findKey, '', { ocr: lines.some(ocrRead), whole: wholeWords, loose });
            if (done) {
              const on = lines.slice(0, done.lines.length);
              chains.push({ lines: on });
              found += 1;
              on.forEach(q => matches.add(q.id));
              heads.add(a.id);
              phrase(a.id, on.map(q => q.id));
            }
          }
        }
      });
    });
  };
  spanPass(false);
  // A phrase that runs along a row over several pieces (a sentence's plain
  // words and its bold ones, a table's label and its value): each piece
  // holding part of it is marked, and it's replaced across them
  const rowSpans = [];
  // (a row less its raised marks — a footnote's number after a sentence:
  // "…in three places.¹ The repairs were…" is found by "three places. The
  // repairs", the mark staying where it is)
  const unmarked = (row) => {
    const mark = (q, k) => k > 0 && /^[\d*†‡§]{1,3}$/.test(String(q.str || '').trim()) && q.pdf.size < 0.85 * row.items[k - 1].pdf.size && q.pdf.y - row.items[k - 1].pdf.y > 0.1 * row.items[k - 1].pdf.size;
    if (!row.items.some(mark)) return null;
    const items = [];
    const seps = [];
    const markAt = [];
    let gap = '';
    row.items.forEach((q, k) => {
      if (k) gap = gap || row.seps[k - 1];
      if (mark(q, k)) { markAt.push(items.length); return; }
      if (items.length) seps.push(gap);
      items.push(q);
      gap = '';
    });
    return items.length > 1 ? { ...row, items, seps, markAt } : null;
  };
  // (a row of two baselines: only what runs from one to the other counts
  // there — the rest is its own baseline's row's — and only once)
  const crossed = new Set();
  const crosses = (row0, row, i, j) => {
    const at = (q) => row0.near[row0.items.indexOf(q)];
    const part = row.items.slice(i, j + 1);
    if (!part.some(q => Math.abs(at(q) - at(part[0])) > 0.5)) return false;
    const key = part.map(q => q.id).join('\u0001');
    // (nor what another pass found already: a label beside its value's
    // two lines is a phrase down two lines too)
    if (crossed.has(key) || part.every(q => matches.has(q.id))) return false;
    crossed.add(key);
    return true;
  };
  const rowHits = (row0, seen, o) => {
    let row = row0;
    const ask = (r, tag) => {
      const parts = r.items.map(textOf);
      const key = tag + parts.join('\u0001');
      let hits = seen.get(key);
      if (hits === undefined) { hits = alongHits(parts, findKey, o(r), r.seps); seen.set(key, hits); }
      return hits;
    };
    let hits = ask(row, '');
    if (!hits.length) { const bare = unmarked(row0); if (bare) { row = bare; hits = ask(bare, '\u0002'); } }
    return { row, hits };
  };
  if (findKey.trim()) {
    const seen = asked.current.rows || (asked.current.rows = new Map());
    doc.pages.forEach(p => [...rowsOf(p.items), ...nearRows(p.items), ...tallRows(p.items)].forEach((row0) => {
      const got = rowHits(row0, seen, r => ({ ocr: r.items.some(ocrRead), whole: wholeWords }));
      const row = got.row;
      // (a row of two baselines: only what runs from one to the other —
      // the rest is its own baseline's row's)
      const hits = row0.near ? got.hits.filter(([i, j]) => crosses(row0, row, i, j)) : got.hits;
      if (!hits.length) return;
      rowSpans.push({ ...row, hits: hits.length });
      found += hits.length;
      hits.forEach(([i, j]) => { heads.add(row.items[i].id); phrase(row.items[i].id, row.items.slice(i, j + 1).map(q => q.id)); for (let k = i; k <= j; k++) matches.add(row.items[k].id); });
    }));
  }
  // A phrase that runs from a row of several pieces on to the row under it
  // — a sentence with a bold or linked word in it, wrapped by the page:
  // "(the “Supplier”) and Northwind Consulting" / "LLP of 7 Harbour Road"
  // — is found over the two rows' pieces as one row would be, and
  // replaced the same way (`putRow`). Two plain lines are `spans`' own.
  const wrapPass = (loose) => {
    if (!severalWords) return;
    const firstWord = findKey.trim().split(/\s+/)[0];
    const name = loose ? 'wrapsLoose' : 'wraps';
    const seen = asked.current[name] || (asked.current[name] = new Map());
    const had = new Set();
    doc.pages.forEach(p => [...flowsOf(p.items), ...partFlows(p.items)].forEach((A) => {
      const B = A.under;
      if (!B || (A.items.length === 1 && B.items.length === 1)) return;
      const items = [...A.items, ...B.items];
      const nA = A.items.length;
      const parts = items.map(textOf);
      const seps = [...A.seps, ' ', ...B.seps];
      const key = `${nA}\u0001${parts.join('\u0001')}`;
      let hits = seen.get(key);
      if (hits === undefined) {
        const o = { ocr: items.some(ocrRead), whole: wholeWords, loose };
        // (only a row whose end could start the phrase)
        const tail = parts.slice(0, nA).join(' ').slice(-(findKey.length + 16));
        hits = findIn(tail, firstWord, { ocr: o.ocr, loose }).length ? alongHits(parts, findKey, o, seps).filter(([i, j]) => i < nA && j >= nA) : [];
        seen.set(key, hits);
      }
      hits = hits.filter(([i, j]) => !(j === i + 1 && spans.some(sp => sp.a === items[i] && sp.b === items[j])));
      // (once: a row's part and the whole row may both hold it)
      hits = hits.filter(([i, j]) => { const k = items.slice(i, j + 1).map(q => q.id).join('\u0001'); if (had.has(k)) return false; had.add(k); return true; });
      if (!hits.length) return;
      rowSpans.push({ items, seps, hits: hits.length, wrapAt: nA });
      found += hits.length;
      hits.forEach(([i, j]) => { heads.add(items[i].id); phrase(items[i].id, items.slice(i, j + 1).map(q => q.id)); for (let k = i; k <= j; k++) matches.add(items[k].id); });
    }));
  };
  wrapPass(false);
  // Nothing found as typed: once more with spaces and punctuation left out
  // of the comparing (three letters or numbers at least) — a code typed
  // without its spaces, a phrase without its brackets, a date with other
  // marks between its numbers. Said in the stats: "close matches".
  let nearly = false;
  if (findKey.trim() && !matches.size && fold(findKey, { loose: true }).s.length >= 3) {
    const seen = asked.current.loose || (asked.current.loose = new Map());
    const seenRows = asked.current.looseRows || (asked.current.looseRows = new Map());
    doc.pages.forEach((p) => {
      p.items.forEach((item) => {
        const text = textOf(item);
        const key = (ocrRead(item) ? '1' : '0') + text;
        let hit = seen.get(key);
        if (hit === undefined) {
          hit = findIn(text, findKey, { ocr: ocrRead(item), whole: wholeWords, loose: true }).length;
          seen.set(key, hit);
        }
        if (hit) { matches.add(item.id); heads.add(item.id); found += hit; }
      });
      [...rowsOf(p.items), ...nearRows(p.items), ...tallRows(p.items)].forEach((row0) => {
        const got = rowHits(row0, seenRows, r => ({ ocr: r.items.some(ocrRead), whole: wholeWords, loose: true }));
        const row = got.row;
        const hits = row0.near ? got.hits.filter(([i, j]) => crosses(row0, row, i, j)) : got.hits;
        if (!hits.length) return;
        rowSpans.push({ ...row, hits: hits.length });
        found += hits.length;
        hits.forEach(([i, j]) => { heads.add(row.items[i].id); phrase(row.items[i].id, row.items.slice(i, j + 1).map(q => q.id)); for (let k = i; k <= j; k++) matches.add(row.items[k].id); });
      });
    });
    // (and down two lines: "typography with two rounds of revisions" where
    // the page has "…typography, with two rounds of" / "revisions…")
    spanPass(true);
    wrapPass(true);
    nearly = matches.size > 0;
  }
  const putRow = (next, row) => {
    const now = (q) => next[q.id]?.text ?? q.str;
    // (once for each place it crossed: a replacement holding the words
    // looked for would be found there again, for good)
    for (let n = 0; n < row.hits; n++) {
      const parts = row.items.map(now);
      const done = replaceAlong(parts, findText, replaceText, { ocr: row.items.some(ocrRead), whole: wholeWords, loose: nearly, sizes: row.items.map(q => q.pdf.size), wrapAt: row.wrapAt, markAt: row.markAt }, row.seps);
      if (!done) return;
      // (two rows: the lower one doesn't start with the space its first
      // words are left with)
      if (row.wrapAt) {
        const k = done.parts.findIndex((t, i) => i >= row.wrapAt && t.trim());
        if (k >= 0) done.parts[k] = done.parts[k].trimStart();
      }
      done.parts.forEach((t, i) => { if (t !== parts[i]) putText(next, row.items[i], t); });
    }
  };
  // (a line's words set in `next`, as a replace sets them: its look kept)
  const putText = (next, item, text) => {
    const colors = next[item.id] || colorsFor(item);
    const style = next[item.id]?.style;
    if (text === item.str && (item.added || !style)) delete next[item.id];
    else next[item.id] = { text, bg: colors.bg, ink: colors.ink, ...(style ? { style } : {}) };
  };
  // A paragraph's line made longer than its column: its last words go on
  // to the start of the line under it, that one's on to the next, down to
  // the paragraph's last line (which grows, or goes on two lines). Narrowed
  // to the margin and then run over it, a line in the middle of a
  // paragraph had nowhere to go. Only plain paragraphs: a full line alone
  // on its row, the line under it starting where it does (or the first
  // line's indent back) in its font, a line's depth down. Each line it
  // touches is a change like any other, in the same undo step.
  // (words part at ordinary spaces only: a no-break or narrow space holds
  // its two sides together — "11 345,49" went on to the next line as "11" /
  // "345,49", and counted as two words made "Total due: 11 345,49 EUR" a
  // line of prose)
  // (pairs of lines a phrase was replaced across: `first id>second id`)
  const proven2 = useRef(new Set());
  const reflow = (next, was) => {
    // One typeface: the same font, or the PDF's own and the copy of it
    // this editor wrote on an earlier save ("BAAAAA+DejaVuSerif",
    // "DejaVuSerif-205"). A saved file's paragraph is in both — the lines
    // that save changed in the copy — and its words went neither up nor
    // down past a line in the other.
    const faceOf = (key) => String(doc.fonts?.[key]?.name || key).replace(/^[A-Z]{6}\+/, '').replace(/-\d{3,}$/, '').toLowerCase();
    const kin = (a, b) => a === b || faceOf(a) === faceOf(b);
    if (!doc) return;
    const natural = (q, text) => {
      if (!text) return 0;
      // (a justified line's look less its spread — but still known as
      // justified: as a plain line, its stand-in was stretched to fill the
      // line with its stretched spaces, an eighth too wide, and nothing
      // "fitted" on the line above)
      const look = lookOf(q.just ? { ...q, just: { ...q.just, width: 0 } } : q, text);
      return ((cssWidthEm(look.css.letterSpacing ? { ...look.css, letterSpacing: undefined } : look.css, text) + (look.word || 0) * (text.trim().match(/ /g) || []).length) * (q.unfit ? 1 : look.squeeze || 1) + (look.track || 0) * Math.max(0, [...text].length - 1)) * q.pdf.size;
    };
    // (a line an earlier save narrowed to fit is measured at full width:
    // made shorter it took more words up and stayed narrow, where it
    // should go back to full width with the words it has room for)
    const cur = (q) => next[q.id]?.text ?? q.str;
    // A line that ends in a tab's leader (dots up to an amount or a page
    // number, a piece of its own after it): its words changed, it takes as
    // many dots as fill its old width — the amount stays where it is.
    doc.pages.forEach((p) => p.items.forEach((q) => {
      const e = next[q.id];
      // (the space before the dots is the line's own: "Date: ......" came
      // back "Date:......")
      const lead = /^(.*?)(\s?)([.…·_-])\3{5,}\s*$/.exec(q.str || '');
      if (!lead || !lead[1] || e?.style || !q.pdf || q.pdf.angle) return;
      // (or the amount after it made longer or shorter: the dots give way)
      const after = p.items.find(o => o !== q && o.pdf && !o.pdf.angle && o.align === 'right' && Math.abs(o.pdf.y - q.pdf.y) <= 0.5 && Math.abs(o.pdf.x - q.pdf.x - q.pdf.width) < 0.6 * q.pdf.size);
      const ae = after && next[after.id];
      const longer = ae && !ae.style && ae.text && ae.text !== after.str;
      if (!((e && e !== was[q.id] && e.text !== q.str) || (after && ae !== was[after.id] && (longer || e)))) return;
      const text0 = e?.text ?? q.str;
      const words = text0.replace(/\s?([.…·_-])\1{2,}\s*$/, '').trimEnd();
      if (!words) return;
      try {
        const unit = q.pdf.width / natural(q, q.str);
        const dot = natural(q, lead[3].repeat(20)) / 20;
        const give = longer ? natural(after, ae.text) * (after.pdf.width / natural(after, after.str)) - after.pdf.width : 0;
        // (a dot that's all but there counts: a line saved once and changed
        // back came a dot short of its time)
        const n = Math.max(3, Math.floor(((q.pdf.width - give) / unit - natural(q, words + lead[2])) / dot + 0.2));
        const text = !longer && words === lead[1].trimEnd() ? q.str : words + lead[2] + lead[3].repeat(n);
        if (text !== text0) putText(next, q, text);
      } catch { /* (as typed) */ }
    }));
    // A leader that is a piece of its own after the words (a menu's dots
    // after the dish's name in bold; with the price in it or not): the
    // words before it changed, or what follows its dots, it takes as many
    // dots as fill what's left of its old room.
    doc.pages.forEach((p) => p.items.forEach((d) => {
      const m = LEADS.exec(d.str || '');
      if (!m || !d.pdf || d.pdf.angle || d.added) return;
      const de = next[d.id];
      if (de?.style) return;
      const prev = p.items.find(q => q !== d && q.pdf && !q.pdf.angle && q.pdf.width > 0 && Math.abs(q.pdf.y - d.pdf.y) <= 0.5 && d.pdf.x - q.pdf.x - q.pdf.width > -0.15 * d.pdf.size && d.pdf.x - q.pdf.x - q.pdf.width < 0.6 * d.pdf.size);
      const pe = prev && next[prev.id];
      // (grown or shrunk by something to see: a word of the same width —
      // two letters swapped — leaves the dots as they are)
      const grown = pe && !pe.style && pe.text !== prev.str && (() => { try { return Math.abs((pe.text ? natural(prev, pe.text) : 0) - natural(prev, prev.str)) * (prev.pdf.width / natural(prev, prev.str)) > 0.6; } catch { return true; } })();
      // (and the amount after a leader of nothing but dots: longer, the
      // dots give way to it)
      const after = /^([.…·_-])\1{5,}\s*$/.test(d.str) ? p.items.find(q => q !== d && q.pdf && !q.pdf.angle && q.align === 'right' && Math.abs(q.pdf.y - d.pdf.y) <= 0.5 && Math.abs(q.pdf.x - d.pdf.x - d.pdf.width) < 0.6 * d.pdf.size) : null;
      const ae = after && next[after.id];
      const longer = ae && !ae.style && ae.text && ae.text !== after.str;
      // (or a change before or after it taken back: its dots as they were)
      if (!((prev && pe !== was[prev.id] && (grown || de)) || (de && de !== was[d.id] && de.text !== d.str) || (after && ae !== was[after.id] && (longer || de)))) return;
      try {
        let delta = grown ? (pe.text ? natural(prev, pe.text) * (prev.pdf.width / natural(prev, prev.str)) : 0) - prev.pdf.width + 0.35 * d.pdf.size : 0;
        if (longer) delta += natural(after, ae.text) * (after.pdf.width / natural(after, after.str)) - after.pdf.width;
        const unit = d.pdf.width / natural(d, d.str);
        const text0 = de?.text ?? d.str;
        const rest = text0.replace(/^([.…·_-])\1*/, '');
        const dot = natural(d, m[1].repeat(20)) / 20;
        const n = Math.max(3, Math.floor(((d.pdf.width - delta) / unit - natural(d, rest)) / dot + 0.05));
        const text = !grown && !longer && rest === d.str.replace(/^([.…·_-])\1*/, '') ? d.str : m[1].repeat(n) + rest;
        if (text !== text0) putText(next, d, text);
      } catch { /* (as it is) */ }
    }));
    doc.pages.forEach((p) => {
      const touched = p.items.filter(q => next[q.id] && next[q.id] !== was[q.id] && next[q.id].text !== q.str && !next[q.id].style);
      if (!touched.length) return;
      const plain = p.items.filter(q => q.pdf && !q.added && !q.picture && !q.scan && !q.annot && !q.pdf.angle && q.pdf.width > 0);
      // The page's rows: the pieces that run on from one another on one
      // baseline (a sentence's plain words, its bold ones, a link) — the
      // next column's line, a gutter away, is another row
      const rows = [];
      const rowOf = new Map();
      [...plain].sort((a, b) => (Math.abs(a.pdf.y - b.pdf.y) > 0.5 ? b.pdf.y - a.pdf.y : a.pdf.x - b.pdf.x)).forEach((q) => {
        const row = rows[rows.length - 1];
        const last = row?.[row.length - 1];
        const gap = last ? q.pdf.x - (last.pdf.x + last.pdf.width) : 0;
        // (a drop capital isn't the start of the row it stands beside)
        if (last && Math.abs(last.pdf.y - q.pdf.y) <= 0.5 && gap > -0.15 * q.pdf.size && gap < 0.75 * q.pdf.size && last.pdf.size < 1.8 * q.pdf.size) row.push(q);
        else rows.push([q]);
        rowOf.set(q.id, rows[rows.length - 1]);
      });
      // (a footnote's mark — smaller, raised, starting where a row ends —
      // is the end of that row: of another size, it can't go down with the
      // word before it, so that row keeps its words. It was a row of its
      // own, and "…another year.¹" left its ¹ behind after another word.)
      plain.forEach((m) => {
        const own = rowOf.get(m.id);
        if (!own || own.length !== 1) return;
        const host = rows.find((r) => {
          const l = r[r.length - 1];
          const gap = m.pdf.x - (l.pdf.x + l.pdf.width);
          return r !== own && m.pdf.size < 0.85 * l.pdf.size && Math.abs(m.pdf.y - l.pdf.y) > 0.5 && Math.abs(m.pdf.y - l.pdf.y) < 0.6 * l.pdf.size && gap > -0.15 * l.pdf.size && gap < 0.4 * l.pdf.size;
        });
        if (!host) return;
        host.push(m);
        rows.splice(rows.indexOf(own), 1);
        rowOf.set(m.id, host);
      });
      const span = (row) => row[row.length - 1].pdf.x + row[row.length - 1].pdf.width - row[0].pdf.x;
      // (as wide as its words are now, the gaps between its pieces as they were)
      // (a justified piece before the row's first changed one stays as it
      // is on the page, its spaces stretched: it gives no room — by its
      // words alone the row "fitted", and the bold name after it was
      // narrowed where a word more could have gone down)
      const wide = (row, text = cur) => {
        const first = text === cur ? row.findIndex(q => cur(q) !== q.str) : -1;
        return row.reduce((w, q, k) => w + (k < first && q.just ? Math.max(q.pdf.width, natural(q, text(q))) : natural(q, text(q))) + (k ? q.pdf.x - (row[k - 1].pdf.x + row[k - 1].pdf.width) : 0), 0);
      };
      // (a rule or a highlight on only some of a line's words — `parts` —
      // follows its words, so such a line re-breaks too: but the words a
      // part is on stay on their line — `partEnds`: how many of the line's
      // first words must stay for that, and how many words stand before its
      // first part. A sentence with an underlined phrase in it was narrowed
      // as a row where its last word could have gone down.)
      // (nor a line ended by a line break: `hard`)
      const fixed = (q) => !!next[q.id]?.style || q.rule || q.struck || (q.align && q.align !== 'left') || !!q.just?.hard;
      const partEnds = (q, text) => {
        const n = text.trim().split(/\s+/).filter(Boolean).length;
        let keep = 0;
        let free = n;
        (q.parts || []).forEach((r) => {
          const now = r.words ? wordsNow(q.str, text, r.words) : null;
          if (!now) { keep = n; free = 0; return; }
          keep = Math.max(keep, now[1] + 1);
          free = Math.min(free, now[0]);
        });
        return { keep, free };
      };
      // The row a row's words run on to: a line's depth down, starting
      // where it does (or a first line's indent back), its first piece in
      // the font of the row's last
      // A row's block: the rows one under another a line's depth apart, in
      // its font, starting within a few ems of where it does
      const blockOf = (r) => {
        // (in its font: any piece of either — a row that starts with a bold
        // run is still the paragraph's)
        const near = (o, q, way) => o !== q && (o.some(x => kin(x.fontKey, q[0].fontKey)) || q.some(x => kin(x.fontKey, o[0].fontKey))) && Math.abs(o[0].pdf.x - q[0].pdf.x) < 3.5 * q[0].pdf.size
          && way * (o[0].pdf.y - q[0].pdf.y) > 0.9 * q[0].pdf.size && way * (o[0].pdf.y - q[0].pdf.y) < 1.7 * q[0].pdf.size;
        const block = [r];
        [1, -1].forEach((way) => {
          let at = r;
          for (let k = 0; k < 80; k++) {
            const o = rows.find(x => near(x, at, way));
            if (!o) break;
            block.push(o);
            at = o;
          }
        });
        return block;
      };
      const under = (row) => {
        const l = row[row.length - 1];
        const em = l.pdf.size;
        // (set in or out by up to three ems: a paragraph's first line, a
        // numbered entry's lines after its first)
        let b = rows.find(r => r !== row && kin(r[0].fontKey, l.fontKey) && Math.abs(r[0].pdf.size - em) < 0.02 * em
          && l.pdf.y - r[0].pdf.y > 0.9 * em && l.pdf.y - r[0].pdf.y < 1.7 * em
          && (Math.abs(row[0].pdf.x - r[0].pdf.x) < 3 * em
            // (or out by up to six, ending where this row does: the lines
            // beside a drop capital and the first line under it)
            || (row[0].pdf.x - r[0].pdf.x > 0 && row[0].pdf.x - r[0].pdf.x < 6 * em && (Math.abs(r[0].pdf.x + span(r) - row[0].pdf.x - span(row)) < 1.5
              // (or with the capital there to its left: the paragraph's last line may be the one under it)
              || plain.some(o => o.pdf.size >= 1.8 * em && o.pdf.x < row[0].pdf.x && o.pdf.x >= r[0].pdf.x - 1 && o.pdf.y - 0.3 * o.pdf.size < row[0].pdf.y && o.pdf.y + o.pdf.size > row[0].pdf.y)))));
        // (nor into a bullet's entry: a list mark from a symbol font stands
        // just before it on its line — it's no line of the page's, and a
        // CV's one-line bullets were run into one another once the first
        // had been made longer and saved)
        if (b && (p.marks || []).some(m => Math.abs(m.y - b[0].pdf.y) < 0.5 * em && m.x < b[0].pdf.x && b[0].pdf.x - m.x < 4 * em)) b = undefined;
        // (nor over a level rule between the two — a table's next row: a
        // cell's last words went down into the cell under it, "External
        // auditors" before "Book Room 4 for the next meeting")
        if (b && (p.rules || []).some(r => r.y > b[0].pdf.y + 0.7 * em && r.y < l.pdf.y - 0.12 * em && r.x0 < row[0].pdf.x - 1 && r.x1 > row[0].pdf.x + 3 * em)) b = undefined;
        // (nor the next paragraph: further down than the lines of either
        // are from one another — a block quote's last line, made full
        // width by an earlier save, took "Finish the" up out of the
        // numbered list a paragraph's space under it)
        if (b) {
          const pitchOf = (r, way) => {
            const o = rows.find(x => x !== r && x !== row && x !== b && kin(x[0].fontKey, r[0].fontKey) && Math.abs(x[0].pdf.size - em) < 0.02 * em
              && way * (x[0].pdf.y - r[0].pdf.y) > 0.9 * em && way * (x[0].pdf.y - r[0].pdf.y) < 1.7 * em && Math.abs(x[0].pdf.x - r[0].pdf.x) < 3 * em);
            return o ? Math.abs(o[0].pdf.y - r[0].pdf.y) : Infinity;
          };
          const pitch = Math.min(pitchOf(row, 1), pitchOf(b, -1));
          if (l.pdf.y - b[0].pdf.y > 1.12 * pitch) b = undefined;
        }
        // (not a table's cell: something else stands on its line, further
        // along and under this row — a list's last entry ran on into the
        // heading row of the table under it)
        if (b && plain.some(o => !b.includes(o) && Math.abs(o.pdf.y - b[0].pdf.y) < 0.5 * em && o.pdf.x > b[0].pdf.x && o.pdf.x < row[0].pdf.x + span(row))) b = undefined;
        // A column's last line runs on to the top of the next column: a
        // full line, not ended by a full stop, with nothing under it; the
        // nearest row to its right that starts level with its own column's
        // top, about as wide, in its font. (It was narrowed and set
        // smaller, with nowhere to send its words.)
        if (!b && !/[.!?:]$/.test(l.str.trim())) {
          const like = (r, o) => kin(r[0].fontKey, o[0].fontKey) && Math.abs(r[0].pdf.size - o[0].pdf.size) < 0.02 * em;
          let top = row;
          for (let n = 0; n < 200; n++) {
            // (over a paragraph's space too, to the column's own top: by the
            // paragraph's first line, a column's foot ran on into whatever
            // line of the next column stood level with it)
            // (only over prose: past a paragraph's space, a line of five
            // words or more — a contents line under a newsletter's columns
            // went up through "Contents" to the first column's top, and its
            // words made longer were sent to the top of the second column)
            const wordsIn = (r) => r.reduce((n, q) => n + q.str.trim().split(BREAKS).length, 0);
            const up = rows.filter(r => r !== top && like(r, top) && r[0].pdf.y - top[0].pdf.y > 0.9 * em && r[0].pdf.y - top[0].pdf.y < 3.2 * em && Math.abs(r[0].pdf.x - top[0].pdf.x) < 3 * em
              && (r[0].pdf.y - top[0].pdf.y < 1.7 * em || (wordsIn(r) >= 5 && wordsIn(top) >= 5)))
              .sort((p, q) => p[0].pdf.y - q[0].pdf.y)[0];
            if (!up) break;
            top = up;
          }
          const wide0 = span(top);
          if (top !== row && span(row) > 0.85 * wide0) {
            b = rows.filter(r => like(r, row) && r[0].pdf.x > row[0].pdf.x + span(row) && r[0].pdf.x < row[0].pdf.x + span(row) + 0.5 * wide0
              && Math.abs(r[0].pdf.y - top[0].pdf.y) < 0.5 * em && Math.abs(span(r) - wide0) < 0.3 * wide0)
              .sort((p, q) => p[0].pdf.x - q[0].pdf.x)[0];
            // (only into a sentence going on — a small letter first: two
            // blocks side by side, "Our offer…" beside "Their offer…",
            // were joined into one story)
            if (b && !/^\p{Ll}/u.test(b[0].str.trim())) b = undefined;
          }
        }
        if (!b || fixed(l) || fixed(b[0])) return null;
        // (a sentence going on, not a list's next entry or a new paragraph:
        // a line starting with a capital after one ended by a full stop, a
        // colon or a figure stays where it is)
        // (when every line of the block ends so — a list of sentences: in a
        // paragraph a line now and then ends where a sentence does, and
        // "…for another year." / "The detail of…" is one paragraph)
        const ended = (r) => /[.!?:;\d]$/.test(r[r.length - 1].str.trim());
        // (not after a justified row: the page spread it to the margin, so
        // it wrapped there — "…held on 13" / "February were agreed…" is one
        // sentence; taken for two entries, the row was spread wide with the
        // words that belong on it left under it)
        if (/^\p{Lu}/u.test(b[0].str.trim()) && ended(row) && !(row[row.length - 1].just && !row[row.length - 1].just.hard) && blockOf(row).every(ended)) return null;
        // (nor a list's next entry by its mark: "b. Order the materials"
        // under "a. Clear the ground…" took its last words)
        if (/^(\(?[a-z\d]{1,3}[.)]|[•◦▪‣–—*-])\s/iu.test(b[0].str.trim()) && !/^\d{1,3}\.\d/.test(b[0].str.trim())) return null;
        return b;
      };
      // (wrapped by the page: the row under it couldn't have started on it
      // — its first word wouldn't have fitted in the column; a justified
      // line is wrapped by its nature: its spaces are stretched)
      // (or set wider than its words are — its spaces stretched, though no
      // line near it ends where it does to say it's justified: a first
      // line this editor wrote justified on an earlier save)
      const broken = (row, b, column) => row.some(q => q.just) || span(row) > wide(row, q => q.str) * 1.04
        || wide(row, q => q.str) + natural(b[0], ` ${b[0].str.trim().split(BREAKS)[0]}`) > column;
      // (a hyphen at a line's end is the page's own break only where the
      // page breaks words: two such line ends and more. One alone is a
      // word's own hyphen — "set-" / "off" came back "setoff" — and stays.)
      const soft = plain.filter(q => BREAK.test(q.str.trimEnd())).length >= 2;
      const done = new Set();
      touched.sort((a, b) => b.pdf.y - a.pdf.y).forEach((first) => {
        let row = rowOf.get(first.id);
        if (!row || done.has(row)) return;
        let b = under(row);
        if (!b) return;
        // The column: from where the paragraph's lines start (the row
        // under it: its own first line may be set in) to as far as the
        // widest row starting there reaches, in its font — two ragged
        // lines alone don't say how wide their column is. A row's room is
        // from its own start to that edge; a full line reaches 85% of the
        // way across (a paragraph's last line doesn't: nothing runs on
        // from it, nor up into it — a list's entry took the next one's
        // words, a paragraph the next paragraph's).
        const sameColumn = (r, o) => Math.abs(r[0].pdf.x - o[0].pdf.x) < 3.5 * o[0].pdf.size;
        const edgeOf = (r, under0) => {
          const base = under0 && sameColumn(under0, r) ? under0[0].pdf.x : r[0].pdf.x;
          // (the rows of its own block: a contents line further down the
          // page starts at the same margin and runs right across it)
          const block = blockOf(r);
          // (by where they end, a first line set in too; one row far
          // longer than the next longest — a line this editor wrote out
          // past its paragraph on an earlier save — isn't the column's
          // width: with it, every line "would have fitted" one more word,
          // and the paragraph wasn't re-broken again)
          const all = [...new Set([r, ...block])];
          // (an entry of one or two lines has the column of the lines that
          // start where its own do, in its font — a glossary's entries with
          // hanging indents, each a block of its own: by its two lines
          // alone the entry's longer one was "the column", and its second
          // line was narrowed with a third of the column free)
          // (only with a hanging indent — its lines after the first start
          // further in: a CV's one-line bullets, given the column of the
          // bullets around them, took each other's words up)
          if (all.length < 3 && Math.abs(base - r[0].pdf.x) > 0.5 * r[0].pdf.size) {
            const em0 = r[0].pdf.size;
            rows.forEach((o) => {
              if (all.includes(o) || !kin(o[0].fontKey, r[r.length - 1].fontKey) || Math.abs(o[0].pdf.size - em0) > 0.02 * em0) return;
              if (Math.abs(o[0].pdf.x - base) > 1 || o.reduce((n, q) => n + q.str.trim().split(/\s+/).length, 0) < 5) return;
              all.push(o);
            });
          }
          const ends = all.map(o => o[0].pdf.x + span(o) - base).sort((a, b) => b - a);
          const longest = all.find(o => o[0].pdf.x + span(o) - base === ends[0]);
          const ours = !!longest && longest.some(q => q.hscale < 0.99 || /-\d{3,}$/.test(doc.fonts?.[q.fontKey]?.name || '') || (!doc.fonts?.[q.fontKey]?.family && all.some(o => o.some(x => doc.fonts?.[x.fontKey]?.family))));
          // (not a justified line at full width: its end is the column's
          // edge by its nature — a list entry's first line, saved once, was
          // "far longer" than its last line and the entry under it, so it
          // sent its last words down when changed back)
          const flush = !!longest && longest.some(q => q.just) && !longest.some(q => q.hscale < 0.99);
          // (nor a row narrowed to fit — between 76 and 99%: it was fitted
          // to its room, so it ends at the column's edge or short of it. A
          // ragged paragraph's second row, narrowed by an earlier save, was
          // "past its paragraph" beside a shorter first row: that one's end
          // was the column, and it couldn't take its last word back up)
          const fitted = !!longest && longest.some(q => q.hscale > 0.76 && q.hscale < 0.99);
          const wide0 = ours && !flush && !fitted && ends.length >= 3 && ends[0] - ends[1] > 1.5 * r[0].pdf.size ? ends[1] : ends[0];
          return { base, column: wide0, edge: base + wide0 };
        };
        // (or a line this editor left short on an earlier save — in a font
        // it wrote — whose sentence goes on in the row under it: no full
        // stop at its end, a small letter next. Its words made shorter
        // again, "city. The third" stayed alone in the middle of a column.)
        const leftShort = (r, u) => !!u && /-\d{3,}$/.test(doc.fonts?.[r[r.length - 1].fontKey]?.name || '') && !/[.!?:;]$/.test(r[r.length - 1].str.trim())
          && /^\p{Ll}/u.test(u[0].str.trim()) && r[0].pdf.x + span(r) >= e0(r, u).base + 0.6 * e0(r, u).column;
        const e0 = (r, u) => edgeOf(r, u);
        // (a justified line is a full one, however far it reaches: beside
        // a floated box the paragraph's lines are short of its width)
        const full = (r, e, u) => r[0].pdf.x + span(r) >= e.base + 0.85 * e.column || r.some(q => q.just) || leftShort(r, u);
        // A row's room: to its column's edge — a justified line's own end
        // is that — and no further than what stands beside it on a line
        // of its own (the box a paragraph wraps round)
        const roomOf = (r, e) => {
          const end = r[0].pdf.x + span(r);
          let to = r.length === 1 && r[0].just ? end : e.edge;
          const em = r[0].pdf.size;
          plain.forEach((o) => {
            if (r.includes(o) || o.pdf.x < end - 1) return;
            const dy = Math.abs(o.pdf.y - r[0].pdf.y);
            const lap = Math.min(o.pdf.y + 0.75 * o.pdf.size, r[0].pdf.y + 0.75 * em) - Math.max(o.pdf.y - 0.2 * o.pdf.size, r[0].pdf.y - 0.2 * em);
            if (dy <= 0.5 || lap < 0.25 * Math.min(o.pdf.size, em)) return;
            if (o.pdf.x - 0.5 * em < to) to = Math.max(end, o.pdf.x - 0.5 * em);
          });
          return to - r[0].pdf.x;
        };
        let col = edgeOf(row, b);
        let column = roomOf(row, col);
        // (two lines a phrase was found across are one sentence, however
        // short: a recipe's "unsalted butter," / "softened" given a longer
        // ending stayed on one line, narrowed and set small, with its own
        // second line empty under it)
        const proven = proven2.current.has(`${row[row.length - 1].id}>${b[0].id}`);
        // (in a narrow column a row needn't reach most of the way across: three
        // or four words a line, the next word is often a long one)
        // (only in a table's cell — an upright rule close on each side: a
        // list of short entries one under the other, a poem's lines, a
        // code listing look the same by their words, and were run into
        // one another: "plain flour" / "baking powder" made "plain white /
        // flour, sifted / twice baking / powder")
        const celled = (r) => {
          const y = r[0].pdf.y;
          const em0 = r[0].pdf.size;
          const x0 = r[0].pdf.x;
          const x1 = x0 + span(r);
          const by = (p.walls || []).filter(w => w.y0 < y + 0.8 * em0 && w.y1 > y);
          return by.some(w => w.x < x0 && w.x > x0 - 2 * em0) && by.some(w => w.x > x1 - 1 && w.x < x0 + Math.max(span(r), col.column || 0) + 3 * em0);
        };
        const narrow0 = celled(row) && blockOf(row).length >= 3 && /^\p{Ll}/u.test(b[0].str.trim());
        if (!proven && ((!narrow0 && !full(row, col, b)) || !broken(row, b, column))) return;
        // (a code listing isn't re-broken: fixed-width lines one under the
        // other — "total = 0" took "count = count +" up from the line under)
        if (!proven && row.some(q => q.font?.base === 'Courier')) return;
        // (nor lines the page didn't wrap: in a paragraph every line but the
        // last is full — the next line's first word wouldn't have fitted on
        // it. A poem's lines, a list's entries end where their words do: one
        // of the block's rows with room for the word under it says so, and
        // "and takes the sand away" no longer runs on into the next line.)
        if (!proven && !narrow0 && !row.some(q => q.just)) {
          const rowsOf = [...new Set([row, ...blockOf(row)])].sort((r1, r2) => r2[0].pdf.y - r1[0].pdf.y);
          for (let k = 0; k + 1 < rowsOf.length; k++) {
            const r1 = rowsOf[k];
            const r2 = rowsOf[k + 1];
            if (r1.some(q => q.just) || r1[0].pdf.y - r2[0].pdf.y > 1.7 * r1[0].pdf.size) continue;
            // (two rows of one sentence: the row under starts where this one
            // does, in small letters. A slide's bullets stand a line's depth
            // apart — the next entry's capital says nothing about this one,
            // and a bullet of two lines was narrowed with its second line
            // half empty.)
            if (Math.abs(r2[0].pdf.x - r1[0].pdf.x) > r1[0].pdf.size || !/^[^\p{L}\p{N}]*[\p{Ll}\p{N}]/u.test(r2[0].str.trim()) || /[.!?:]$/.test(r1[r1.length - 1].str.trim())) continue;
            const word = r2[0].str.trim().split(BREAKS)[0] || '';
            if (wide(r1, q => q.str) + natural(r2[0], ` ${word}`) < col.column * 0.97) return;
          }
        }
        // (a line of prose: five words or more, unless it's justified — an
        // address's lines, one under the other and about as long, passed
        // for a paragraph: the widest of them is its own "column", and
        // "Acme Trading Ltd" made longer ran on into the street's line)
        // (fewer will do in a narrow column of them — a table cell's wrapped
        // comment, three or four words a line: three rows and more one
        // under the other, the row under going on in small letters. "times
        // tables every" made longer was set tiny in the middle of its cell.)
        const narrowCol = narrow0 && row.reduce((n, q) => n + q.str.trim().split(BREAKS).length, 0) >= 2;
        if (!proven && !narrowCol && !row.some(q => q.just) && row.reduce((n, q) => n + q.str.trim().split(BREAKS).length, 0) < 5) return;
        // (nor into a line that starts with a label — "Ref: …", "Date: …":
        // lines stacked one under the other, the changed one their widest
        // and so its own "column"; "Total due: …" made longer ran on into
        // the "Ref:" line under it)
        if (!proven && /^[^\s:]+(?: [^\s:]+){0,2}: /.test(b[0].str.trim())) return;
        // (nor, when the row is its block's widest — its own "column": it
        // is "full" and "wrapped by the page" whatever it is — into a line
        // that starts with a capital or a figure: a form's options one
        // under the other, an address. "Individual — £45 a year" made
        // "£48.50" sent "year" down to start the "Joint — …" option.)
        // (a line set in or out from it is its own second line — a reference's
        // hanging indent: "[1] J. Smith …" / "12(3):41–58, 2019.")
        // (not under a label — "Present:" in bold, its words a tab on and
        // their second line under them: a hanging paragraph's own line,
        // though it starts with a name)
        const hung = plain.some(o => !row.includes(o) && Math.abs(o.pdf.y - row[0].pdf.y) < 0.5 && o.pdf.x + o.pdf.width < row[0].pdf.x && row[0].pdf.x - o.pdf.x < 14 * row[0].pdf.size && /[:.)]$/.test(o.str.trim()))
          && !plain.some(o => !b.includes(o) && Math.abs(o.pdf.y - b[0].pdf.y) < 0.5 && o.pdf.x < b[0].pdf.x);
        if (!proven && !hung && !row.some(q => q.just) && Math.abs(column - wide(row, q => q.str)) < 0.5 && Math.abs(b[0].pdf.x - row[0].pdf.x) < 0.3 * row[0].pdf.size && !/^[^\p{L}\p{N}]*\p{Ll}/u.test(b[0].str.trim())) return;
        for (let n = 0; n < 60 && row && b; n++) {
          done.add(row);
          if (n) {
            col = edgeOf(row, b);
            column = roomOf(row, col);
            if (!full(row, col, b) && !(celled(row) && blockOf(row).length >= 3 && /^\p{Ll}/u.test(b[0].str.trim()))) return;
          }
          const l = row[row.length - 1];
          const f = b[0];
          const text = cur(l).trim();
          const rest = cur(f).trim();
          const others = wide(row) - natural(l, cur(l));
          // (longer than its column — and than it was: a row the page set a
          // hair over its column as the browser measures it, its widest,
          // sent its last word down when two of its letters were swapped)
          if (wide(row) > column * 1.01 && wide(row) > wide(row, q => q.str) + 0.5) {
            // Too long: its last words go on to the start of the row under it
            const words = text.split(BREAKS).filter(Boolean);
            let keep = words.length;
            // (all of them, when other pieces stay on the row before it)
            const least = Math.max(row.length > 1 ? 0 : 1, l.parts ? partEnds(l, text).keep : 0);
            if (f.parts && !partEnds(f, cur(f)).free && partEnds(f, cur(f)).keep >= cur(f).trim().split(/\s+/).filter(Boolean).length) return;
            while (keep > least && others + natural(l, words.slice(0, keep).join(' ')) > column) keep--;
            if (keep === words.length) return;
            // (no more than the row under it can take or send on in its
            // turn: the room it has left, and its last pieces in the font
            // the row under *it* starts with — past a bold or italic run
            // nothing goes down. The words piled up in such a row, set
            // narrow and small beside full-size bold ones; they stay now,
            // and each row is narrowed by its own growth alone.)
            // (no more than the rows under it can take between them: each
            // one's room left — less when it grew itself —, down to the
            // paragraph's last line, which takes any amount only with room
            // under it to go on to; past a row whose last pieces are in
            // another font than the row under it starts with, only what
            // those pieces hold. Everything sent down a paragraph ended in
            // its last line, or in a row before an italic run, set tiny
            // beside lines at full size: the words stay, and each row is
            // narrowed by its own growth alone.)
            const takes = (r, depth = 0) => {
              const em0 = r[0].pdf.size;
              const lower = rows.find(o => o !== r && r[0].pdf.y - o[0].pdf.y > 0.9 * em0 && r[0].pdf.y - o[0].pdf.y < 3.2 * em0 && Math.abs(o[0].pdf.x - r[0].pdf.x) < 3.5 * em0);
              // (or to the edge its paragraph has — the changed row's: a
              // clause's last line, with the next clause close under it,
              // was measured against that clause's rows and "had no room",
              // so the row over it was narrowed where it could send words on)
              const slack = Math.max(roomOf(r, edgeOf(r, lower)), roomOf(r, col)) - wide(r);
              const on = depth < 60 ? under(r) : null;
              if (!on) {
                const end = r[0].pdf.x + span(r);
                const blocked = plain.some(o => !r.includes(o) && o.pdf.y < r[0].pdf.y && r[0].pdf.y - o.pdf.y < 2.3 * em0 && o.pdf.x < Math.max(end, r[0].pdf.x + 10 * em0) && o.pdf.x + o.pdf.width > r[0].pdf.x);
                return blocked || r.length > 1 ? slack : Infinity;
              }
              let passable = Infinity;
              if (r.length > 1) {
                passable = 0;
                for (let k = r.length - 1; k > 0 && kin(r[k].fontKey, on[0].fontKey); k--) passable += natural(r[k], cur(r[k]));
              }
              return slack + Math.min(passable, Math.max(0, takes(on, depth + 1)));
            };
            const cap = takes(b);
            if (Number.isFinite(cap)) {
              while (keep < words.length && natural(l, words.slice(keep).join(' ')) > cap) keep++;
              if (keep === words.length) return;
            }
            // (not a comma or full stop alone: a piece of its own after an
            // italic run, it went down to start the next row)
            if (!/[\p{L}\p{N}]/u.test(words.slice(keep).join(''))) return;
            putText(next, l, words.slice(0, keep).join(' '));
            // (a word the page broke at the line's end — "infor-" — goes down
            // whole again: joined to its other half, the hyphen gone)
            const moved = words.slice(keep).join(' ');
            putText(next, f, !rest ? moved : BREAK.test(moved) && /^\p{Ll}/u.test(rest) ? (soft ? moved.slice(0, -1) : moved) + rest : `${moved} ${rest}`);
          } else if (wide(row) < wide(row, q => q.str) - 0.5) {
            // Made shorter: words come up from the row under it while they
            // fit, and that row takes from the next, to the paragraph's end
            // (its first piece keeps a word while others follow it)
            // (from the first row under it that has words left: a row
            // emptied before it is passed over, and a row that takes all
            // of the next goes on to the one after — taking from the row
            // right under it only, once one row of a column was emptied
            // every row after it took the whole of the next: the column
            // moved up a line, no row filled out, a blank at its foot)
            const up = (t, w) => (!t ? w : BREAK.test(t) && /^\p{Ll}/u.test(w) ? (soft ? t.slice(0, -1) : t) + w : `${t} ${w}`);
            let line = text;
            let any = false;
            let src = b;
            for (let hop = 0; hop < 40 && src; hop++) {
              const f2 = src[0];
              const below = cur(f2).trim().split(BREAKS).filter(Boolean);
              if (!below.length && src.length === 1) { src = under(src); continue; }
              const most = Math.min(src.length > 1 ? below.length - 1 : below.length, f2.parts ? partEnds(f2, cur(f2)).free : Infinity);
              let took = 0;
              // (to the column's width and a hair — 0.6%, under what sends
              // words down again: by the browser's measure a line the page
              // itself had set full came out 0.3% over, and its last two
              // words weren't taken back)
              while (took < most && others + natural(l, up(line, below[took])) <= column * 1.006) { line = up(line, below[took]); took++; }
              if (!took) break;
              any = true;
              putText(next, f2, below.slice(took).join(' '));
              if (took < below.length || src.length > 1) break;
              src = under(src);
            }
            if (!any) return;
            putText(next, l, line);
          } else return;
          row = b;
          b = under(row);
        }
      });
    });
  };
  const putSpan = (next, { a, b }) => {
    const now = (q) => next[q.id]?.text ?? q.str;
    const done = replaceAcross(now(a), now(b), findText, replaceText, { ocr: ocrRead(a) || ocrRead(b), whole: wholeWords, loose: nearly });
    if (!done) return;
    putText(next, a, done.a);
    putText(next, b, done.b);
    proven2.current.add(`${a.id}>${b.id}`);
  };
  const putChain = (next, { lines }) => {
    const now = (q) => next[q.id]?.text ?? q.str;
    const done = replaceDown(lines.map(now), findText, replaceText, { ocr: lines.some(ocrRead), whole: wholeWords, loose: nearly });
    if (!done) return;
    done.lines.forEach((t, k) => putText(next, lines[k], t));
    for (let k = 0; k + 1 < done.lines.length; k++) proven2.current.add(`${lines[k].id}>${lines[k + 1].id}`);
  };
  // Enter in the find box goes to the next line holding the words (Shift:
  // the one before), in reading order, round and round: the box glides to
  // it (the slide; a second press mid-way adds its piece on top) and it's
  // marked stronger than the rest
  const [findAt, setFindAt] = useState(null); // { key, id }
  const currentMatch = findAt && findAt.key === findKey && matches.has(findAt.id) ? findAt.id : null;
  const currentAlso = (currentMatch && phrases.get(currentMatch)) || null;
  const glide = useRef({ pieces: [], frame: 0 });
  const glideBy = (dx, dy) => {
    const sc = scrollRef.current;
    if (!sc || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) return;
    if (prefersReducedMotion()) { sc.scrollLeft += dx; sc.scrollTop += dy; return; }
    const g = glide.current;
    g.pieces.push({ dx, dy, start: null, done: 0 });
    if (g.frame) return;
    const step = (now) => {
      let mx = 0;
      let my = 0;
      g.pieces.forEach((pc) => {
        if (pc.start === null) pc.start = now; // (its clock starts on the first frame it's drawn in)
        const at = motionEase(Math.min(1, (now - pc.start) / MOTION_MS));
        mx += pc.dx * (at - pc.done);
        my += pc.dy * (at - pc.done);
        pc.done = at;
      });
      g.pieces = g.pieces.filter(pc => pc.done < 1);
      sc.scrollLeft += mx;
      sc.scrollTop += my;
      g.frame = g.pieces.length ? requestAnimationFrame(step) : 0;
    };
    g.frame = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(glide.current.frame), []);
  const findNext = (back = false) => {
    if (!matches.size) return;
    const list = doc.pages.flatMap(p => readingOrder(p.items)).filter(q => heads.has(q.id));
    const i = list.findIndex(q => q.id === currentMatch);
    const item = list[i < 0 ? (back ? list.length - 1 : 0) : (i + (back ? -1 : 1) + list.length) % list.length];
    setFindAt({ key: findKey, id: item.id });
    glideTo(item);
  };
  // The box glides till `item` is at its middle
  const glideTo = (item) => {
    // Where it is in the box: its page as drawn, and its spot on it (its own
    // element may not be drawn yet on a long PDF's later pages)
    const sc = scrollRef.current;
    const page = innerRef.current?.querySelectorAll('.pdf-page')[item.page];
    if (!sc || !page) return;
    const box = sc.getBoundingClientRect();
    const r = page.getBoundingClientRect();
    const at = styled(item, pushStyle(item.id, edits[item.id]?.style)).box;
    const x = r.left + (at.left / 100) * r.width;
    const y = r.top + ((at.top + (at.height || 0) / 2) / 100) * r.height;
    // (where the glide under way will have left it)
    const owed = glide.current.pieces.reduce((o, pc) => ({ x: o.x + pc.dx * (1 - pc.done), y: o.y + pc.dy * (1 - pc.done) }), { x: 0, y: 0 });
    const dy = y - (box.top + box.height / 2) - owed.y;
    // (sideways only when it's out of view: zoomed in)
    const dx = x < box.left + 8 || x > box.right - 40 ? x - (box.left + box.width * 0.2) - owed.x : -owed.x;
    glideBy(dx, dy);
  };
  // "replace": the words in the line Enter went to (the first, with none
  // yet — shown before it's changed), then on to the next
  const replaceOne = () => {
    if (!matches.size) return;
    const item = currentMatch ? doc.pages.flatMap(p => p.items).find(q => q.id === currentMatch) : null;
    if (!item) { findNext(); return; }
    const next = { ...edits };
    // (its own matches first, then a phrase running onto the next line or
    // from the one before: the other way round, a replacement holding the
    // words looked for — "John Smith" → "John Smith Jr" — went in twice)
    putText(next, item, replaceIn(next[item.id]?.text ?? item.str, findText, replaceText, { ocr: ocrRead(item), whole: wholeWords, loose: nearly }));
    const mine = spans.filter(sp => sp.a.id === item.id || sp.b.id === item.id);
    mine.forEach(sp => putSpan(next, sp));
    chains.filter(ch => ch.lines.some(q => q.id === item.id)).forEach(ch => putChain(next, ch));
    // (and one running along its row, over the pieces beside it)
    const along = rowSpans.filter(row => row.items.some(q => q.id === item.id));
    along.forEach(row => putRow(next, row));
    reflow(next, edits);
    const ids = new Set([...Object.keys(edits), ...Object.keys(next)]);
    if (![...ids].every(id => (edits[id]?.text ?? null) === (next[id]?.text ?? null))) changeEdits(next);
    if (!mine.length && !along.length) { findNext(); return; }
    // (on past both lines of the phrase: the second no longer holds it, and
    // the next press went back to the PDF's first match)
    const done = new Set([...mine.flatMap(sp => [sp.a.id, sp.b.id]), ...along.flatMap(row => row.items.map(q => q.id))]);
    const list = doc.pages.flatMap(p => readingOrder(p.items)).filter(q => matches.has(q.id));
    const last = list.reduce((k, q, i) => (done.has(q.id) ? i : k), -1);
    const onward = list.slice(last + 1).concat(list.slice(0, last + 1)).find(q => !done.has(q.id));
    if (onward) { setFindAt({ key: findKey, id: onward.id }); glideTo(onward); } else setFindAt(null);
  };
  // All the words as they read now (changes in, deleted lines out), page by
  // page in reading order; lines on one row (a table's) a tab apart
  const allText = () => doc.pages.map((p) => {
    const rows = [];
    let last = null;
    const bases = basesOf(p.items);
    let lastId = null;
    readingOrder(p.items).forEach((item) => {
      const text = textOf(item).trim();
      if (!text) return;
      const b = styled(item, pushStyle(item.id, edits[item.id]?.style)).box;
      // (on one row: tops close, or the same line's baseline)
      const onLine = lastId !== null && bases.has(item.id) && bases.has(lastId) && Math.abs(bases.get(item.id) - bases.get(lastId)) <= 0.5;
      if (last && (onLine || Math.abs(b.top - last.top) <= Math.min(b.height || 1, last.height || 1) * 0.5)) rows[rows.length - 1] += `\t${text}`;
      else rows.push(text);
      last = b;
      lastId = item.id;
    });
    return rows.join('\n');
  }).filter(Boolean).join('\n\n');
  // (every word as it reads now, for the checks that read a page back:
  // the copy text button that gave it is gone)
  useEffect(() => { window.__pdfEditorText = () => (docRef.current ? allTextRef.current() : ''); return () => { delete window.__pdfEditorText; }; }, []);
  // (and each line as it was read, for the same checks: its words, font,
  // place, ink, and the rules that go with it)
  useEffect(() => {
    window.__pdfEditorLines = () => (docRef.current ? docRef.current.pages.flatMap(p => p.items.map(q => ({
      str: q.str, page: p.num, font: q.font, fontKey: q.fontKey, own: !!docRef.current.fonts?.[q.fontKey]?.family, fontName: docRef.current.fonts?.[q.fontKey]?.name, space: docRef.current.fonts?.[q.fontKey]?.spaceWidth, guess: docRef.current.fonts?.[q.fontKey]?.spaceGuess, pdf: q.pdf, ink: q.ink, align: q.align,
      rule: q.rule ? [q.rule.x0, q.rule.x1, q.rule.y] : undefined, struck: !!q.struck, parts: q.parts?.length, partsAt: q.parts?.map(r => [Math.round(r.x0), Math.round(r.x1), r.words, r.tall ? 'tall' : '', r.color]), just: q.just ? (q.just.whole ? 'whole' : 'words') : undefined, hscale: q.hscale, rowMid: q.rowMid, rowEnd: q.rowEnd, letter: q.letter,
    }))) : []);
    return () => { delete window.__pdfEditorLines; };
  }, []);
  const allTextRef = useRef(allText);
  allTextRef.current = allText;
  // (a long PDF's: every changed line reads its page's picture for its
  // colours — 3,600 lines over 120 pages held the page still for 8s. Past
  // 200 lines it's done in turns, a frame's worth at a time, the button at
  // work meanwhile; still one undo step, made once it's all done)
  const [replacing, setReplacing] = useState(false);
  const replaceAll = async () => {
    if (!matches.size || replacing) return;
    const from = edits;
    const at = doc;
    const next = { ...edits };
    // (each line's own matches first, then phrases running over two lines)
    const todo = doc.pages.flatMap(p => p.items.filter(item => matches.has(item.id)));
    const slow = todo.length > 200;
    if (slow) {
      setReplacing(true);
      await workShown();
    }
    try {
      let since = performance.now();
      for (const item of todo) {
        putText(next, item, replaceIn(next[item.id]?.text ?? item.str, findText, replaceText, { ocr: ocrRead(item), whole: wholeWords, loose: nearly }));
        if (slow && performance.now() - since > 30) {
          await new Promise((r) => { setTimeout(r); });
          if (docRef.current !== at) return; // (its PDF closed meanwhile)
          since = performance.now();
        }
      }
      spans.forEach(sp => putSpan(next, sp));
      chains.forEach(ch => putChain(next, ch));
      rowSpans.forEach(row => putRow(next, row));
      reflow(next, from);
    } finally {
      if (slow) setReplacing(false);
    }
    // (what was changed by hand meanwhile stays: only the lines replaced go in)
    const now = editsRef.current;
    let all = next;
    if (now !== from) {
      all = { ...now };
      new Set([...Object.keys(from), ...Object.keys(next)]).forEach((id) => {
        if (next[id] === from[id]) return;
        if (next[id]) all[id] = next[id];
        else delete all[id];
      });
    }
    // Only a real change is a step to undo
    const ids = new Set([...Object.keys(now), ...Object.keys(all)]);
    if ([...ids].every(id => (now[id]?.text ?? null) === (all[id]?.text ?? null))) return;
    changeEdits(all);
  };
  const pictureIds = doc ? doc.pages.flatMap(p => p.items.filter(item => item.picture && !item.read).map(item => item.id)).join(',') : '';
  useEffect(() => {
    if (!findOpen || !pictureIds) return undefined;
    let stop = false;
    (async () => {
      for (const id of pictureIds.split(',')) {
        if (stop) return;
        const item = docRef.current?.pages.flatMap(p => p.items).find(q => q.id === id);
        if (item && !item.read) await readPicture(item, { quiet: true }).catch(() => {});
      }
    })();
    return () => { stop = true; };
    // Each picture once: read ones drop out of the list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findOpen, pictureIds]);

  // Ctrl + Z / Ctrl + Shift + Z (or Y) undo and redo, Ctrl + F finds; not
  // while typing (the text box has its own undo)
  const keys = useRef({});
  keys.current = { undo, redo, copy: () => duplicateSelected(), open: () => { if (!findOpen) openPanel('find'); else findRef.current?.focus({ preventScroll: true }); }, has: !!doc };
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !keys.current.has || document.body.classList.contains('modal-open')) return;
      const t = e.target;
      const k = e.key.toLowerCase();
      // Typing, only find is the editor's (the browser's own find bar came up)
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (typing && k !== 'f') return;
      if (k === 'd' && !e.shiftKey) keys.current.copy();
      else if (k === 'z' && !e.shiftKey) keys.current.undo();
      else if ((k === 'z' && e.shiftKey) || k === 'y') keys.current.redo();
      else if (k === 'f') {
        keys.current.open();
        requestAnimationFrame(() => { findRef.current?.focus(); findRef.current?.select(); });
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
  const findRef = useRef(null);
  const findBtnRef = useRef(null);
  const addBtnRef = useRef(null);
  // Escape in the panel: closed, and the keys go back to its button (left
  // in the closing field, they kept typing into it)
  const closeFind = () => {
    setFindOpen(false);
    findBtnRef.current?.focus({ preventScroll: true });
  };

  editsRef.current = edits;
  const editCount = Object.keys(edits).length;
  const unsureCount = doc ? doc.pages.reduce((n, p) => n + p.items.filter(item => item.unsure && !edits[item.id]).length, 0) : 0;
  // Letters a changed line can't be saved with: not in the PDF's own font
  // and outside what the stand-in writes (Western European) — another
  // script's. On screen the browser draws them in a font of the device's,
  // so nothing showed until the save, which wrote them as "?": the line is
  // marked as it's changed, and it's said once, naming them.
  const lossy = useMemo(() => {
    const out = new Map();
    if (!doc) return out;
    const ids = Object.keys(edits);
    if (!ids.length) return out;
    const byId = new Map();
    doc.pages.forEach(p => p.items.forEach((q) => { if (edits[q.id]) byId.set(q.id, q); }));
    ids.forEach((id) => {
      const q = byId.get(id);
      const text = edits[id]?.text;
      if (!q || !text || text === q.str) return;
      const own = doc.fonts?.[q.fontKey]?.unicode?.letters;
      let bad = '';
      for (const ch of text) {
        if (!ch.trim() || WRITABLE.test(ch) || own?.has(ch.codePointAt(0)) || bad.includes(ch)) continue;
        // (written in plain letters: "ﬁ" as "fi")
        if (plainOf(ch) && [...plainOf(ch)].every(c => WRITABLE.test(c))) continue;
        bad += ch;
      }
      if (bad) out.set(id, bad);
    });
    return out;
  }, [doc, edits]);
  const lossySaid = useRef('');
  useEffect(() => {
    const all = [...new Set([...lossy.values()].join(''))].join(' ');
    if (all && all !== lossySaid.current) toast(`this PDF's fonts can't write ${all.length > 23 ? `${all.slice(0, 23)}…` : all}: saved as "?"`, { warn: true });
    lossySaid.current = all;
  }, [lossy]);
  // A changed line too long for the room it has and with nowhere to go on
  // to (no room under it for more lines): it runs over what's beside it or
  // off the paper. Marked as the unwritable letters are, and said once.
  const overIds = [...fits.current].filter(([, f]) => f.over).map(([id]) => id).join(',');
  const overSaid = useRef('');
  useEffect(() => {
    if (overIds && overIds !== overSaid.current && overIds.split(',').some(id => !overSaid.current.split(',').includes(id))) toast("that's more than fits on its line: it runs over", { warn: true });
    overSaid.current = overIds;
  }, [overIds]);
  const panelShown = doc ? (findOpen ? 'find' : adding ? 'add' : null) : null;
  useEffect(() => {
    if (!panelShown) return;
    const el = document.querySelector(`.${panelShown}-panel`);
    const inner = el?.firstElementChild;
    if (!el || !inner) return;
    // (to where its foot will be once open, 24px clear of the screen's)
    const owed = pageGlide.current.pieces.reduce((t, pc) => t + pc.dy * (1 - pc.done), 0);
    let dy = el.getBoundingClientRect().top + inner.offsetHeight + 24 - window.innerHeight - owed;
    // (not so far that the line it's opened on — the one picked, or being
    // typed in — leaves the screen's top with its buttons: a line of yours
    // tapped near the box's top was carried under the tabs as its panel
    // came up. The panel's foot is then a scroll away instead.)
    // (add text's panel only — find isn't opened on a line — and only a
    // line that's in sight in the box: one scrolled out of it held the page
    // back for nothing, and the panel opened out of sight again)
    const line = panelShown === 'add' ? dropBox.current?.querySelector('.pdf-text-input, .pdf-text-item.selected, .pdf-text-item.picked') : null;
    const tabs = document.querySelector('.tab-switcher')?.getBoundingClientRect().bottom || 0;
    const at = line?.getBoundingClientRect();
    const sight = scrollRef.current?.getBoundingClientRect();
    if (at && sight && at.top >= sight.top - 2 && at.bottom <= sight.bottom + 2) dy = Math.min(dy, at.top - owed - tabs - 54);
    if (dy > 1) glidePage(dy);
  }, [panelShown]); // eslint-disable-line react-hooks/exhaustive-deps
  // The box shortened for the save's row (the first change): the line just
  // changed, if it was at the box's foot, is brought back up into view —
  // it was left under the edge. And the box's height eases only for that
  // (`save-easing`, 500ms): eased always, it trailed a window being resized
  // and the phone's own bars.
  const hasSave = !!doc && (editCount > 0 || busy);
  // (the easing is on from the very render the save comes or goes in —
  // set a render later, the height had already changed with no transition
  // on, and it snapped — and stays on until 510ms after the last such
  // change: undone inside that, it came off mid-ease and the box jumped)
  const saveFlip = useRef({ has: hasSave, at: -1e9 });
  if (saveFlip.current.has !== hasSave) saveFlip.current = { has: hasSave, at: performance.now() };
  const saveEasing = performance.now() < saveFlip.current.at + MOTION_MS + 60;
  const [, saveSettled] = useState(0);
  const firstSave = useRef(true);
  useLayoutEffect(() => {
    if (firstSave.current) { firstSave.current = false; return undefined; }
    const t = setTimeout(() => saveSettled(n => n + 1), MOTION_MS + 80);
    if (hasSave) {
      const sc = scrollRef.current;
      // (only the line just changed — the one picked, if it's changed: a
      // line picked earlier and left alone, or the first of a replace
      // all's, pulled the box hundreds of px away from what was being read)
      // (or the line gone on to — Tab, Shift + Enter — which is being typed in)
      const line = dropBox.current?.querySelector('.pdf-text-input') || dropBox.current?.querySelector('.pdf-text-item.edited.selected, .pdf-text-item.edited.picked');
      if (sc && line) {
        const at = line.getBoundingClientRect();
        const box = sc.getBoundingClientRect();
        // (the box's foot once it has eased: 59px up from where it is now)
        // (less what a glide already under way still owes: undone and
        // redone inside one ease, the box scrolled twice)
        const owed = glide.current.pieces.reduce((t, pc) => t + pc.dy * (1 - pc.done), 0);
        const over = at.bottom + 16 - (box.bottom - 59) - owed;
        if (over > 0 && at.top < box.bottom && at.bottom > box.top) glideBy(0, over);
      }
    }
    return () => clearTimeout(t);
  }, [hasSave]); // eslint-disable-line react-hooks/exhaustive-deps
  const textCount = doc ? doc.pages.reduce((n, p) => n + p.items.filter(item => !item.added || edits[item.id]).length, 0) : 0;
  // The trash: the selected line goes (a new one, or the PDF's own words
  // covered — one step to undo); with none selected, the PDF closes
  const selectedItem = selected ? allItems.find(q => q.id === selected && (!q.added || edits[q.id] || editing === q.id)) || null : null;
  const deleteSelected = () => {
    const id = selected;
    setSelected(null);
    setPicked(p => (p === id ? null : p));
    const item = docRef.current?.pages.flatMap(p => p.items).find(q => q.id === id);
    if (!item) return;
    if (editingRef.current === id) {
      // The words being typed fade out where they are (the box itself goes
      // at once): a copy of it, gone once faded
      const input = dropBox.current?.querySelector('.pdf-text-input');
      // (from the strength it's drawn at, as every ghost: never from 1 —
      // and none for a box not drawn at all: `0 || 1` flashed it to full)
      const shownAt = input ? parseFloat(getComputedStyle(input).opacity) : 0;
      if (input?.value && canAnimate(input) && shownAt > 0.05) {
        const ghost = document.createElement('div');
        ghost.className = 'pdf-text-input pdf-text-ghost';
        ghost.style.cssText = input.style.cssText;
        ghost.textContent = input.value;
        ghost.setAttribute('aria-hidden', 'true');
        input.parentElement.appendChild(ghost);
        const fade = ghost.animate([{ opacity: shownAt }, { opacity: 0 }], { ...MOTION, fill: 'forwards' });
        fade.onfinish = fade.oncancel = () => ghost.remove();
      }
      cancelled.current = true;
      setEditing(null);
    }
    const now = editsRef.current;
    if (item.added) {
      if (now[id]) {
        const next = { ...now };
        delete next[id];
        changeEdits(next);
      } else if (!inHistory(id)) dropAdded(item);
      return;
    }
    if (now[id]?.text === '') return;
    const colors = now[id] || colorsFor(item);
    changeEdits({ ...now, [id]: { text: '', bg: colors.bg, ink: colors.ink } });
  };
  // A new line one line under `item` (1.3 × its size, along its own down),
  // in its look, with no words yet
  const lineUnder = (item, style) => {
    const drawn = styled(item, style);
    const drop = drawn.pdf.size * 1.3;
    const id = `${item.page + 1}-new${nextAdded++}`;
    if (item.added) {
      // (one of yours: the same line and look, moved down)
      const [r = 0, u = 0] = style?.move || [];
      return { copy: { ...item, id }, look: { ...style, move: [r, u - drop] } };
    }
    // (one of the PDF's: a new line where it's drawn, as it's drawn)
    const a = drawn.pdf.angle || 0;
    const pdf = { ...drawn.pdf, width: 0, x: drawn.pdf.x + drop * Math.sin(a), y: drawn.pdf.y - drop * Math.cos(a) };
    return {
      copy: { id, page: item.page, str: '', added: true, view: item.view, pdf, box: boxFor(pdf, item.view), fontKey: drawn.fontKey, font: drawn.font },
      look: { color: style?.color, underline: style?.underline, strike: style?.strike, mark: style?.mark },
    };
  };
  // Shift + Enter while typing: this line saved, and a new one opened
  // under it in the same look — line after line, as in a text box
  const nextLine = (item) => {
    const text = draft;
    if (!text.trim() || (item.picture && !item.read)) return;
    const colors = draftColors;
    const { copy, look } = lineUnder(item, draftStyle);
    copy.colors = { bg: colors.bg, ink: colors.ink };
    setDoc(prev => (!prev ? prev : {
      ...prev,
      pages: prev.pages.map(p => (p.num !== item.page + 1 ? p : { ...p, items: [...p.items, copy] })),
    }));
    finish(item);
    startEdit(copy);
    setDraftStyle(cleanStyle(look));
  };
  // Several lines pasted into the line being typed (an address, a list):
  // the first goes in at the caret, the rest become new lines under it, one
  // under the other in its look — one step to undo
  const pasteLines = (item, e) => {
    const lines = (e.clipboardData?.getData('text') || '').split(/\r?\n/).map(l => printable(l.replace(/\t/g, ' ')).trimEnd()).filter(l => l.trim()).slice(0, 40);
    if (lines.length < 2 || (item.picture && !item.read)) return;
    e.preventDefault();
    const el = e.currentTarget;
    const from = el.selectionStart ?? draft.length;
    const to = el.selectionEnd ?? from;
    setDraft(draft.slice(0, from) + lines[0] + draft.slice(to));
    const colors = draftColors;
    const added = [];
    const next = { ...editsRef.current };
    let last = { copy: item, look: draftStyle };
    lines.slice(1).forEach((text) => {
      last = lineUnder(last.copy, last.look);
      last.copy.colors = { bg: colors.bg, ink: colors.ink };
      const look = cleanStyle(last.look);
      added.push(last.copy);
      next[last.copy.id] = { text, bg: colors.bg, ink: colors.ink, ...(look ? { style: look } : {}) };
    });
    setDoc(prev => (!prev ? prev : {
      ...prev,
      pages: prev.pages.map(p => (p.num !== item.page + 1 ? p : { ...p, items: [...p.items, ...added] })),
    }));
    changeEdits(next);
  };
  // The selected line's "new line" button: Shift + Enter while it's typed
  // in; else a new line opened under it, in its look
  const lineBelowSelected = () => {
    const item = docRef.current?.pages.flatMap(p => p.items).find(q => q.id === selected);
    if (!item || (item.picture && !item.read)) return;
    if (editingRef.current === item.id) { nextLine(item); return; }
    const edit = editsRef.current[item.id];
    const colors = edit || colorsFor(item);
    const { copy, look } = lineUnder(item, edit?.style || null);
    copy.colors = { bg: colors.bg, ink: colors.ink };
    setDoc(prev => (!prev ? prev : {
      ...prev,
      pages: prev.pages.map(p => (p.num !== item.page + 1 ? p : { ...p, items: [...p.items, copy] })),
    }));
    startEdit(copy);
    setDraftStyle(cleanStyle(look));
  };
  // A copy of the selected line, one line under it, in the same words and
  // look: a new line (one step to undo), selected in its turn unless the
  // first is still being typed in
  const duplicateSelected = () => {
    const item = docRef.current?.pages.flatMap(p => p.items).find(q => q.id === selected);
    if (!item || (item.picture && !item.read)) return;
    const typing = editingRef.current === item.id;
    const edit = editsRef.current[item.id];
    const text = typing ? draft : edit?.text ?? item.str;
    if (!text.trim()) return;
    const style = (typing ? draftStyle : edit?.style) || null;
    const colors = typing ? draftColors : edit || colorsFor(item);
    let { copy, look } = lineUnder(item, style);
    const id = copy.id;
    copy.colors = { bg: colors.bg, ink: colors.ink };
    look = cleanStyle(look);
    setDoc(prev => (!prev ? prev : {
      ...prev,
      pages: prev.pages.map(p => (p.num !== item.page + 1 ? p : { ...p, items: [...p.items, copy] })),
    }));
    changeEdits({ ...editsRef.current, [id]: { text, bg: colors.bg, ink: colors.ink, ...(look ? { style: look } : {}) } });
    if (!typing) { setSelected(id); setPicked(id); }
  };
  const close = () => {
    setSelected(null);
    opening.current++; // (a PDF still loading doesn't show up after it)
    leavingDoc.current = doc ? { fonts: doc.fonts, edits } : null;
    dropView();
    releaseLater(doc);
    holdWhileLeaving();
    setDoc(null);
    resetEdits();
    setEditing(null);
    closePanels();
    setPicked(null);
    setDraftStyle(null);
    setDragMove(null);
    dragRef.current = null;
    // Zoom and scroll back to the start once its pages have popped out
    // where they were (unless another PDF has opened meanwhile)
    setTimeout(() => { if (!docRef.current) resetZoom(); }, MOTION_MS + 50);
  };

  return (
    <div className="tool">
      <p className="tool-desc">tap any text in a PDF to change it</p>
      {/* The same box as PDF tools: a fixed size that scrolls inside (the
          page stays still); the pages pop in and out like PDF tools' cards */}
      <div
        ref={dropBox}
        className={`tool-box pdf-drop editor-drop ${doc ? 'has-pages' : ''} ${dragging ? 'dragging' : ''} ${adding && doc ? 'adding' : ''} ${hasSave ? 'has-save' : ''} ${saveEasing ? 'save-easing' : ''}`}
        // Empty: anywhere opens the picker; with a PDF, only the space around it
        onClick={(e) => { if (!doc || e.target === e.currentTarget || e.target === scrollRef.current || e.target.classList.contains('pdf-drop-inner')) inputRef.current?.click(); }}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={(e) => { if (dragLeft(e)) setDragging(false); }}
        onDrop={(e) => { e.preventDefault(); setDragging(false); openFile(e.dataTransfer?.files || []); }}
        aria-label="Open a PDF"
      >
        {/* Scrolls inside the box, both ways once zoomed in */}
        <div ref={scrollRef} className="editor-scroll">
        <div
          ref={innerRef}
          className={`pdf-drop-inner ${doc || hold ? 'full' : 'drop-box-empty'}`}
          style={hold ? { minHeight: `${hold}px` } : undefined}
        >
          <FadeText k={!doc && !hold ? 'hint' : ''} quiet={!!doc} className="tool-hint">{!doc && !hold ? 'drop, paste or click to open a PDF' : null}</FadeText>
          <MotionList
            items={doc ? doc.pages : []}
            getKey={p => p.key}
            motion="pop"
            className="pdf-pages"
            renderItem={(p, { leaving }) => (
              <div className="tool-box pdf-page" style={{ aspectRatio: `${p.width} / ${p.height}` }}>
                <img
                  // By the page's own key: an old document's pages still popping
                  // out mustn't stand in for (or clear) the new one's
                  ref={el => { if (el) imgRefs.current[p.key] = el; else delete imgRefs.current[p.key]; }}
                  src={p.url}
                  alt={`Page ${p.num}`}
                  className="pdf-page-img"
                  draggable={false}
                />
                <div
                  className="pdf-text-layer"
                  onClick={(e) => {
                    if (leaving || e.target !== e.currentTarget) return;
                    // (a tap on the page itself: nothing selected, or a new line there)
                    setSelected(null);
                    if (adding) addAt(p, e);
                  }}
                  onDoubleClick={(e) => { if (!leaving && e.target === e.currentTarget) addAt(p, e); }}
                >
                  {/* (a page on its way out draws only its changed lines: the
                      rest are empty boxes that show nothing, and drawing them
                      all again froze the first frame of a long PDF closing,
                      ~300ms for 40 pages on a slowed phone) */}
                  {readingOrder(leaving ? p.items.filter(raw => leavingDoc.current?.edits?.[raw.id]) : linesShown(p) ? p.items : []).map(raw => {
                    // (a page on its way out shows its own document's changes)
                    const gone = leaving ? leavingDoc.current : null;
                    const edit = (gone ? gone.edits : edits)[raw.id]
                      || (!gone && dragMove?.id === raw.id && dragGhost.current?.id === raw.id ? dragGhost.current.edit : undefined)
                      // (pushed along by a longer piece before it on its line)
                      || (!gone ? pushedEdit(raw) : undefined);
                    const typing = !gone && editing === raw.id && draftColors;
                    // (a new line as its panel set it: font, size, place, a drag included)
                    const item = gone ? styled(raw, edit?.style) : styled(raw, pushStyle(raw.id, styleOf(raw, edit, !!typing)));
                    // (to move: a new line, or the PDF's line the panel is on)
                    const movable = !gone && adding && (raw.added || (raw.id === targetId && !raw.picture));
                    // (A new line with nothing in it, undone, stays drawn — empty, so
                    // nothing shows and nothing's there to tap — so its words fade
                    // out on undo and back in on redo, like any line's)
                    // (fitted to the room it has: its letters narrowed)
                    const fit = !gone && !typing && edit && !edit.style?.move && !edit.style?.size ? fits.current.get(raw.id) : null;
                    // (or its words on two lines: the first here, the second under it)
                    const look0 = lookOf(fit?.wrap && fit.flush && !item.just ? { ...item, just: { width: fit.flush, whole: true } } : item, typing ? draft : (edit ? (fit?.wrap ? fit.wrap[0] : edit.text) : item.str), !!typing, gone ? gone.fonts : doc?.fonts);
                    // (the whole box with them — its patch too: narrowed inside a
                    // box left as wide, a right-held amount's patch lay over
                    // the end of the amount beside it)
                    const look = look0;
                    const narrowed = fit && fit.squeeze < 1 ? fit.squeeze : 1;
                    // The box runs from the PDF font's ascent to its descent; the
                    // text sits with its baseline on the PDF's (ascent below the
                    // top), however the stand-in font is proportioned
                    // (the text line is exactly 1em tall, moved down by padding
                    // or up by a shift)
                    const { ascent, descent } = item.pdf;
                    const shift = ascent - baselineOf(look.css);
                    const padTop = Math.max(0, shift);
                    const padBottom = Math.max(0, ascent - descent - shift - 1);
                    // (set flush right: held by its right end, growing leftwards)
                    const flushRight = item.align === 'right' && !item.box.turn && !item.picture;
                    // (centred: held by its middle)
                    const centred = item.align === 'center' && !item.box.turn && !item.picture;
                    // (a turned line held by its right end or its middle — a
                    // sideways table's amount, a tilted circle's date: turned
                    // about its start as ever, then slid back along its own
                    // way by what it grew, all of it or half. The layer is a
                    // container: 1cqw is a hundredth of the page's width.)
                    const squeezed = typing ? look.squeeze : narrowed;
                    const turnedHeld = item.box.turn && !item.picture && (item.align === 'right' || item.align === 'center') ? (item.align === 'right' ? 1 : 0.5) : 0;
                    const slide = turnedHeld ? `translateX(calc(${-100 * turnedHeld * (squeezed || 1)}% + ${item.box.width * turnedHeld}cqw)) ` : '';
                    const pos = {
                      ...(turnedHeld ? { textAlign: item.align } : null),
                      ...(flushRight ? { right: `${100 - item.box.left - item.box.width}%`, textAlign: 'right', transformOrigin: '100% 0' } : null),
                      ...(centred ? { textAlign: 'center', transformOrigin: '50% 0' } : null),
                      left: flushRight ? 'auto' : centred ? `${item.box.left + item.box.width / 2}%` : `${item.box.left}%`,
                      top: `${item.box.top}%`,
                      // (narrowed, the box is narrowed with its words: as much wider
                      // first, so its patch still reaches the old words' end — a
                      // wrapped line's first line, shorter than the old words and
                      // narrowed, left their last letter showing beside it)
                      minWidth: `${item.box.width / (!typing && narrowed < 1 ? narrowed : 1)}%`,
                      height: `${padTop + 1 + padBottom}em`,
                      paddingTop: `${padTop}em`,
                      paddingBottom: `${padBottom}em`,
                      '--fs': item.box.fontSize,
                      // Turned with the text (about its top-left corner)
                      // (the shift up goes along the text's own up, so after the turn)
                      // (and squeezed to the original's room, when it's a stand-in)
                      transform: `${centred ? 'translateX(-50%) ' : ''}${item.box.turn ? `rotate(${item.box.turn}deg) ` : ''}${slide}translateY(${Math.min(0, shift)}em)${typing && look.squeeze !== 1 ? ` scaleX(${look.squeeze})` : narrowed !== 1 ? ` scaleX(${narrowed})` : ''}`,
                      ...look.css,
                    };
                    // A picture of text being changed: covered whole on screen too
                    // One of the PDF's lines moved or resized: its old words
                    // covered where they were
                    // (its drawn underline goes with it: the old one covered,
                    // a new one under the words as they are now)
                    const ruledStyle = (raw.rule || raw.struck) && edit ? { ...edit.style, ...(raw.rule ? { underline: true } : null), ...(raw.struck ? { strike: true } : null) } : edit?.style;
                    // (one over only some of its words: carried along when
                    // the line is moved or pushed whole)
                    const dl = item.box.left - raw.box.left;
                    const dt = item.box.top - raw.box.top;
                    const carried = !typing && edit && raw.parts && edit.text === raw.str && !raw.box.turn && (Math.abs(dl) > 0.001 || Math.abs(dt) > 0.001) ? raw.parts : [];
                    // (its words changed: each part under the same words as they
                    // stand now — see the save)
                    const placed = [];
                    if (!typing && edit && raw.parts && edit.text !== raw.str && !raw.box.turn && !fit?.wrap && (!raw.align || raw.align === 'left') && raw.view) {
                      const spacesIn = (t) => (t.match(/ /g) || []).length;
                      const at = (c) => {
                        const before = edit.text.slice(0, c);
                        return (cssWidthEm(look.css, before) + (look.word || 0) * spacesIn(before) + (look.track || 0) * [...before].length) * item.pdf.size * (look.squeeze || 1) * narrowed;
                      };
                      raw.parts.forEach((r, k) => {
                        const now = wordsNow(raw.str, edit.text, r.words);
                        const chars = now && wordChars(edit.text, now, r.words?.[2]);
                        if (!chars) { placed.push({ r, k, rect: null }); return; }
                        const pad = r.tall ? 0.1 * item.pdf.size : 0;
                        const dy = item.pdf.y - raw.pdf.y;
                        placed.push({ r, k, rect: rectFor({ x0: item.pdf.x + at(chars[0]) - pad, x1: item.pdf.x + at(chars[1]) + pad, y0: r.y - r.h / 2 + dy, y1: r.y + r.h / 2 + dy }, raw.view) });
                      });
                    }
                    const ruleCover = (typing || edit) && (raw.rule || raw.struck || carried.length || placed.length) ? [
                      ...placed.map(({ r, k }) => <PicCover key={`${item.id}-part${k}`} show rect={r.box} bg={edit.bg} />),
                      ...placed.filter(o => o.rect).map(({ r, k, rect }) => (
                        <div
                          key={`${item.id}-placed${k}`}
                          className={`pdf-rule ${r.tall ? 'behind' : 'over'}`}
                          style={{ left: `${rect.left}%`, top: `${rect.top}%`, width: `${rect.width}%`, height: `${rect.height}%`, background: rgbCss(r.ink) }}
                        />
                      )),
                      raw.rule ? <PicCover key={`${item.id}-rule`} show rect={raw.rule.box} bg={(typing ? draftColors : edit).bg} /> : null,
                      raw.struck ? <PicCover key={`${item.id}-struck`} show rect={raw.struck.box} bg={(typing ? draftColors : edit).bg} /> : null,
                      ...carried.map((r, k) => <PicCover key={`${item.id}-part${k}`} show rect={r.box} bg={edit.bg} />),
                      ...carried.map((r, k) => (
                        <div
                          key={`${item.id}-carried${k}`}
                          className={`pdf-rule ${r.tall ? 'behind' : ''}`}
                          style={{ left: `${r.line.left + dl}%`, top: `${r.line.top + dt}%`, width: `${r.line.width}%`, height: `${r.line.height}%`, background: rgbCss(r.ink) }}
                        />
                      )),
                    ] : null;
                    // A leader beside the changed words (a row of dots or a dashed
                    // rule up to a value): covered where the new words reach over
                    // it, gone on with at its own pitch where they stop short —
                    // as the save draws it. On screen a shortened label left a
                    // blank up to the old dots, a longer value touched them.
                    const leadEls = [];
                    if (!typing && edit && !edit.style && edit.text !== raw.str && edit.text && !raw.box.turn && !fit?.wrap && raw.view && p.leaders?.length && !raw.picture && !raw.added) {
                      const size = raw.pdf.size;
                      const near = p.leaders.filter(l => l.y > raw.pdf.y - 0.2 * size && l.y < raw.pdf.y + 0.6 * size);
                      if (near.length) {
                        const W = (cssWidthEm(look.css, edit.text) + (look.word || 0) * (edit.text.match(/ /g) || []).length + (look.track || 0) * [...edit.text].length) * item.pdf.size * (look.squeeze || 1) * narrowed;
                        const was0 = raw.pdf.x;
                        const was1 = raw.pdf.x + raw.pdf.width;
                        const now0 = flushRight ? item.pdf.x + item.pdf.width - W : centred ? item.pdf.x + item.pdf.width / 2 - W / 2 : item.pdf.x;
                        const now1 = now0 + W;
                        const marks = (l, from, n, key) => {
                          if (n < 1) return;
                          const w = l.w || l.s;
                          const rect = rectFor({ x0: from, x1: from + n * l.pitch, y0: l.y, y1: l.y + l.s }, raw.view);
                          leadEls.push(<div key={`${item.id}-${key}`} className="pdf-rule over" style={{ left: `${rect.left}%`, top: `${rect.top}%`, width: `${rect.width}%`, height: `${rect.height}%`, background: `repeating-linear-gradient(to right, ${rgbCss(l.ink)} 0 ${(100 * w) / (n * l.pitch)}%, transparent ${(100 * w) / (n * l.pitch)}% ${100 / n}%)` }} />);
                        };
                        const hide = (l, x0, x1, key) => {
                          if (x1 - x0 < 0.2) return;
                          leadEls.push(<PicCover key={`${item.id}-${key}`} show rect={rectFor({ x0, x1, y0: l.y - l.s, y1: l.y + 2 * l.s }, raw.view)} bg={edit.bg} />);
                        };
                        near.forEach((l, k) => {
                          if (l.x0 > was1 - 1 && l.x0 - was1 < 1.5 * size) {
                            const gap = Math.max(1, l.x0 - was1);
                            if (now1 + gap > l.x0) hide(l, l.x0 - l.s, Math.min(l.x1 + l.s, now1 + gap), `lead-a${k}`);
                            else { const n = Math.floor((l.x0 - (now1 + gap) + 0.01) / l.pitch); marks(l, l.x0 - n * l.pitch, n, `lead-a${k}`); }
                          }
                          if (l.x1 < was0 + 1 && was0 - l.x1 < 1.5 * size) {
                            const gap = Math.max(1, was0 - l.x1);
                            const w = l.w || l.s;
                            if (now0 - gap < l.x1) hide(l, Math.max(l.x0 - l.s, now0 - gap), l.x1 + l.s, `lead-b${k}`);
                            else { const start = l.w ? l.x0 + Math.ceil((l.x1 - l.x0) / l.pitch) * l.pitch : l.x1 - l.s + l.pitch; marks(l, start, Math.floor((now0 - gap + 0.01 - w - start) / l.pitch) + 1, `lead-b${k}`); }
                          }
                        });
                      }
                    }
                    const under = (item.moved || (spills.current.get(item.id) && !typing)) && (typing || edit) ? (
                      <PicCover
                        key={`${item.id}-under`}
                        show
                        rect={raw.runBox || raw.box}
                        bg={(typing ? draftColors : edit).bg}
                        extra={{
                          '--fs': raw.box.fontSize,
                          fontSize: 'calc(var(--fs) * 1cqw)',
                          transformOrigin: '0 0',
                          transform: raw.box.turn ? `rotate(${raw.box.turn}deg)` : undefined,
                          // (a tenth of an em higher too: with no words of its
                          // own over it — the line moved, or set smaller to fit —
                          // the tops of the old capitals and tall letters, which
                          // stand a hair over the font's ascent, showed above it)
                          boxShadow: `0 0 0 0.06em ${rgbCss((typing ? draftColors : edit).bg)}, 0 -0.1em 0 0.06em ${rgbCss((typing ? draftColors : edit).bg)}`,
                        }}
                      />
                    ) : null;
                    const cover = item.picture ? (
                      <PicCover
                        key={`${item.id}-cover`}
                        show={!!(typing || edit)}
                        rect={item.picture.rect}
                        bg={typing || edit ? (typing ? draftColors : edit).bg : null}
                      />
                    ) : null;
                    if (typing) {
                      const colors = draftColors;
                      return [cover, under, ruleCover, leadEls, (
                        <LineInput
                          key={item.id}
                          itemId={item.id}
                          glide={undone}
                          className="pdf-text-input"
                          style={{
                            ...pos,
                            background: draftStyle?.mark ? rgbCss(MARK) : item.moved ? 'transparent' : rgbCss(colors.bg),
                            color: rgbCss(inkOf(colors, draftStyle)),
                            ...ruleCss(draftStyle),
                            width: `${cssWidthEm(look.css, draft, { cache: false }) + (look.track || 0) * [...draft].length + 0.3}em`,
                            // A picture still being read: just its outline (its box is the
                            // whole picture, so a caret there stood a few lines tall)
                            ...(item.picture && !item.read ? { color: 'transparent', caretColor: 'transparent', background: 'transparent' } : null),
                          }}
                          value={draft}
                          autoFocus
                          onChange={(e) => setDraft(e.target.value)}
                          onBlur={() => commit(item)}
                          onPaste={(e) => pasteLines(raw, e)}
                          onKeyDown={(e) => {
                            // (Enter choosing a word in an input method isn't the end of the line)
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                            // Ctrl + B / I / U: bold, italic, underline, as in any editor;
                            // Ctrl + D: a copy of the line
                            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
                              const k = e.key.toLowerCase();
                              if (k === 'b' || k === 'i') {
                                e.preventDefault();
                                const now = styled(raw, draftStyle).font;
                                const patch = k === 'b' ? { bold: !now.bold } : { italic: !now.italic };
                                const face = fontOf(draftStyle?.font);
                                const set = () => setStyleFor(raw, patch);
                                if (face?.file) loadTextFont(face.key, patch.bold ?? !!now.bold, patch.italic ?? !!now.italic).then(set, set);
                                else set();
                                return;
                              }
                              if (k === 'u') { e.preventDefault(); setStyleFor(raw, { underline: !draftStyle?.underline }); return; }
                              if (k === 'd') { e.preventDefault(); duplicateSelected(); return; }
                            }
                            // Done from the keyboard: back on the line's own button, not
                            // thrown to the top of the page
                            const refocus = () => requestAnimationFrame(() => document.querySelector(`.pdf-text-item[data-item="${item.id}"]`)?.focus({ preventScroll: true }));
                            if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); nextLine(raw); return; }
                            if (e.key === 'Enter') { e.currentTarget.blur(); refocus(); }
                            if (e.key === 'Tab') {
                              // On to the next line (Shift: the one before), saving this one
                              e.preventDefault();
                              // (not new lines with nothing in them: not shown, nothing to change)
                              const all = doc.pages.flatMap(pg => readingOrder(pg.items)).filter(q => q.id === item.id || !q.added || edits[q.id]);
                              const next = all[all.findIndex(q => q.id === item.id) + (e.shiftKey ? -1 : 1)];
                              finish(item);
                              if (next) startEdit(next);
                              else setEditing(null);
                            }
                            if (e.key === 'Escape') {
                              cancelled.current = true;
                              setEditing(null);
                              refocus();
                              // A new line given nothing: gone again
                              if (item.added && !edits[item.id] && !inHistory(item.id)) dropAdded(item);
                            }
                          }}
                          aria-label="Change text"
                          spellCheck={false}
                        />
                      ), (raw.scan || (raw.picture && raw.read)) && !item.moved ? (
                        // Words read off a scan or a picture, being put right: the
                        // scan's own words shown just under the box that covers
                        // them, to read against (the page's picture, cut to the line)
                        (() => {
                          // (a tilted line: the straight box around it)
                          const around = (bx) => {
                            if (!bx.turn || !raw.view) return bx;
                            const t = (bx.turn * Math.PI) / 180;
                            const pw = (bx.width / 100) * raw.view.width;
                            const ph = (bx.height / 100) * raw.view.height;
                            const xs = [0, pw * Math.cos(t), -ph * Math.sin(t), pw * Math.cos(t) - ph * Math.sin(t)];
                            const ys = [0, pw * Math.sin(t), ph * Math.cos(t), pw * Math.sin(t) + ph * Math.cos(t)];
                            return {
                              left: bx.left + (Math.min(...xs) / raw.view.width) * 100,
                              top: bx.top + (Math.min(...ys) / raw.view.height) * 100,
                              width: ((Math.max(...xs) - Math.min(...xs)) / raw.view.width) * 100,
                              height: ((Math.max(...ys) - Math.min(...ys)) / raw.view.height) * 100,
                            };
                          };
                          const b = raw.box.sample || around(raw.box);
                          const w = Math.min(100, Math.max(b.width, 4));
                          const h = Math.max(b.height, 0.5);
                          return (
                            <div
                              key={`${item.id}-peek`}
                              className="pdf-line-peek"
                              aria-hidden="true"
                              style={{
                                left: `${Math.max(0, Math.min(100 - w, b.left))}%`,
                                // (over the line at a page's foot: under it, the page's edge cut it off)
                                top: `${b.top + h * 2.5 > 100 ? b.top - h * 1.3 : b.top + h}%`,
                                marginTop: b.top + h * 2.5 > 100 ? -5 : undefined,
                                width: `${w}%`,
                                height: `${h * 1.3}%`,
                                backgroundImage: `url(${p.url})`,
                                backgroundSize: `${(100 / w) * 100}% ${(100 / (h * 1.3)) * 100}%`,
                                backgroundPosition: `${w >= 100 ? 0 : (Math.max(0, Math.min(100 - w, b.left)) / (100 - w)) * 100}% ${h * 1.3 >= 100 ? 0 : ((b.top - h * 0.15) / (100 - h * 1.3)) * 100}%`,
                              }}
                            />
                          );
                        })()
                      ) : null];
                    }
                    const bare = !edit?.style?.mark && ((raw.added && !edit?.style?.match) || item.moved || !!spills.current.get(item.id));
                    const COMB = /^\S( \S){2,}$/;
                    const combN = raw.tracked && !raw.pdf?.angle && edit && !edit.style && COMB.test(raw.str || '') && COMB.test(edit.text || '') && edit.text.length === raw.str.length ? (raw.str.length + 1) / 2 : 0;
                    const combPitch = combN ? (raw.pdf.width / raw.pdf.size - 0.6) / (combN - 1) : 0;
                    const combMask = combPitch > 1.1 ? `repeating-linear-gradient(to right, #000 0, #000 0.85em, transparent 0.85em, transparent ${combPitch}em)` : null;
                    const patch = edit?.style?.mark ? MARK : edit?.bg;
                    return [cover, under, ruleCover, leadEls, (
                      <TextItem
                        key={item.id}
                        data-item={item.id}
                        className={`pdf-text-item ${leadsUnder.current.has(raw.id) ? 'lead' : ''} ${!gone && matches.has(item.id) ? 'match' : ''} ${!gone && (item.id === currentMatch || currentAlso?.has(item.id)) ? 'current' : ''} ${!gone && ((raw.unsure && !edit) || lossy.has(raw.id) || (edit && fits.current.get(raw.id)?.over)) ? 'unsure' : ''} ${movable ? 'movable' : ''} ${movable && item.id === targetId ? 'picked' : ''} ${!gone && raw.id === selected && editing !== raw.id ? 'selected' : ''}`}
                        edited={!!edit}
                        // (its words as they were, in a new look or place: nothing to blank)
                        instant={!!edit && !raw.added && edit.text === raw.str}
                        glide={undone}
                        coverBg={edit && !raw.added && edit.bg ? rgbCss(edit.bg) : null}
                        // (the patch reaches a little past its box: the old words' tails
                        // and soft edges peeked out under it; a found line keeps its tint)
                        editStyle={edit ? {
                          ...pos,
                          // (a new line covers nothing, on screen as in the saved
                          // PDF: moved onto another colour, a patch showed as a box)
                          background: bare ? 'transparent' : rgbCss(patch),
                          // (letters a box apart — a form's comb field: the patch
                          // only where the letters stand, a band each, so the
                          // boxes' sides between them stay; in the save the old
                          // letters come out of the page and nothing is covered)
                          ...(combMask ? { maskImage: combMask, WebkitMaskImage: combMask } : null),
                          color: rgbCss(inkOf(edit, edit.style)),
                          boxShadow: `${!gone && matches.has(item.id) ? 'inset 0 0 0 100vmax rgba(250, 204, 21, 0.28), ' : ''}0 0 0 0.06em ${bare ? 'transparent' : rgbCss(patch)}`,
                        } : null}
                        plainStyle={pos}
                        onClick={(e) => {
                          // (the end of a drag isn't a tap)
                          if (dragged.current) { dragged.current = false; return; }
                          if (leaving) return;
                          // A line of yours: the first tap selects it (add
                          // text opens on it: font, match, size, the arrows,
                          // a drag), the next one types in it
                          if (raw.added && selected !== raw.id) { selectLine(raw); return; }
                          startEdit(raw, e);
                        }}
                        onPointerDown={movable ? (e) => startDrag(raw, e) : undefined}
                        onKeyDown={movable ? (e) => {
                          // Arrow keys move it (Shift: 10pt), as in a text editor
                          const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
                          if (!by) return;
                          e.preventDefault();
                          const k = e.shiftKey ? 10 : 1;
                          setPicked(raw.id);
                          nudge(raw, by[0] * k, by[1] * k);
                        } : undefined}
                        title={lossy.has(raw.id) ? `can't be written into this PDF: ${[...lossy.get(raw.id)].join(' ')} (saved as "?")` : edit && fits.current.get(raw.id)?.over ? 'More than fits on its line: it runs over' : edit ? `was: ${item.str || 'a picture of text'}` : item.picture ? 'Change the words in this picture' : raw.unsure ? 'May be misread: tap to check' : 'Change this text'}
                        // (a screen reader hears the line's words: every line
                        // on the page said "Change this text")
                        aria-label={(edit ? edit.text : item.str) ? `Change: ${edit ? edit.text : item.str}${raw.unsure && !edit ? ' (may be misread)' : ''}` : undefined}
                        content={edit ? (
                          // The words, squeezed to the original's room, and a mark on
                          // their baseline: measured once drawn, they're nudged so it
                          // lands exactly on the PDF's (whatever the font's proportions)
                          <span className="pdf-run" style={flushRight || centred ? { ...ruleCss(ruledStyle), transformOrigin: flushRight ? '100% 0' : '50% 0' } : ruleCss(ruledStyle) || undefined} data-asc={ascent} data-lift={Math.min(0, shift)} data-squeeze={look.squeeze} data-turned={item.box.turn ? '1' : undefined}>
                            {look.text}{fit?.wrap ? fit.wrap.slice(1).map((words, n) => <span key={n} className={`pdf-wrap ${flushRight ? 'right' : centred ? 'center' : ''}`} style={{ top: `${(fit.step || 1.2) * (n + 1)}em`, ...(fit.flush ? { wordSpacing: 'normal' } : null), ...(fit.lead ? { left: `${-fit.lead / item.pdf.size / (fit.squeeze || 1)}em` } : null) }}>{words}</span>) : null}<span className="pdf-base" />
                          </span>
                        ) : null}
                      />
                    )];
                  })}
                  {(() => {
                    // The delete button over the selected line, on its page
                    const raw = !leaving && selectedItem && selectedItem.page === p.num - 1 && !dragMove ? selectedItem : null;
                    const box = raw ? styled(raw, pushStyle(raw.id, styleOf(raw, edits[raw.id], editing === raw.id))).box : null;
                    return <LineDelete box={box} show={!!raw} lineId={raw?.id} glide={undone} onDelete={deleteSelected} onCopy={duplicateSelected} onNext={lineBelowSelected} />;
                  })()}
                </div>
              </div>
            )}
          />
        </div>
        </div>
        {/* Zoom: pinch too (or the trackpad / ctrl + scroll) */}
        <div className={`zoom-pill ${doc ? 'show' : ''}`} aria-hidden={!doc}>
          <button className="zoom-btn" onClick={(e) => { if (e.detail) e.currentTarget.blur(); zoomTo(zoomAim.current / ZOOM_STEP); }} disabled={!doc || zoom <= 1} title="Zoom out" aria-label="Zoom out"><ZoomOut size={14} /></button>
          <span className="zoom-num"><Count value={Math.round(zoom * 100)} />%</span>
          <button className="zoom-btn" onClick={(e) => { if (e.detail) e.currentTarget.blur(); zoomTo(zoomAim.current * ZOOM_STEP); }} disabled={!doc || zoom >= ZOOM_MAX} title="Zoom in" aria-label="Zoom in"><ZoomIn size={14} /></button>
        </div>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf,image/*,.heic,.heif"
        hidden
        onChange={(e) => { openFile(e.target.files || []); e.target.value = ''; }}
      />

      {/* The stats: always there, only the numbers change (counting from 0) */}
      {/* Undo · redo | the input buttons | close (the trash); the stats under it */}
      <BoxRow
        empty={!doc}
        stats={!!doc || openLeft > 0}
        actions={(
          <>
            <button className={`btn btn-icon btn-grow ${openingN > 0 ? 'at-work' : ''}`} onClick={(e) => { if (e.detail) e.currentTarget.blur(); inputRef.current?.click(); }} title="Open a PDF" aria-label="Open a PDF" aria-busy={openingN > 0 || undefined}>
              <FileUp size={14} />
              {/* (its word with it while the box is empty; shut to the icon once
                  there's something: the word slide) */}
              <SlideText show={!doc}><span className="btn-grow-word">open PDF</span></SlideText>
              <WorkSpin on={openingN > 0} />
            </button>
            <SlideText show={!!doc}>
              <button
                ref={addBtnRef}
                className={`btn btn-icon ${adding || swapping === 'add' ? 'btn-on' : ''}`}
                onClick={(e) => {
                  if (e.detail) e.currentTarget.blur();
                  if (adding || swapping === 'add') closePanels(); else openPanel('add');
                }}
                disabled={!doc}
                title="Add text: tap a spot on a page (or double-click one)"
                aria-label="Add text"
                aria-pressed={adding || swapping === 'add'}
              >
                <TextCursorInput size={14} />
              </button>
            </SlideText>
            <SlideText show={!!doc}>
              <button
                ref={findBtnRef}
                className={`btn btn-icon ${findOpen || swapping === 'find' ? 'btn-on' : ''}`}
                onClick={(e) => {
                  if (e.detail) e.currentTarget.blur();
                  if (findOpen || swapping === 'find') closePanels(); else openPanel('find');
                }}
                disabled={!doc}
                title="Find and replace (Ctrl + F)"
                aria-label="Find and replace"
                aria-pressed={findOpen || swapping === 'find'}
              >
                <Search size={14} />
              </button>
            </SlideText>
            {/* Smart read (outlined while on): its pop-up switches it and holds the key */}
            <SlideText show={!!doc}>
              <button
                className={`btn btn-icon ${smart ? 'btn-on' : ''}`}
                onClick={(e) => { if (e.detail) e.currentTarget.blur(); setKeyOpen(true); }}
                disabled={!doc}
                title="Smart read: Claude checks scanned pages"
                aria-label="Smart read"
                aria-pressed={smart}
              >
                <Sparkles size={14} />
              </button>
            </SlideText>
          </>
        )}
        history={{ undo, redo, canUndo: history.past.length > 0, canRedo: history.future.length > 0 }}
        onTrash={selectedItem ? deleteSelected : close}
        trashDisabled={!doc}
        trashTitle={selectedItem ? 'Delete this text' : 'Close the PDF'}
        trashKeepsKeys={!!selectedItem}
        held={!!doc}
      >
        <div className="tool-meta tool-stats" aria-live="polite">
          pages <Count value={doc ? doc.pages.length : 0} /> · texts <Count value={textCount} /> · changes <Count value={editCount} />
          {/* While find is open: how many lines hold the words (the word slide) */}
          {/* ("close matches": none as typed, these with spaces and punctuation left out) */}
          <SlideText show={!!doc && findOpen}>{'\u00a0· '}<SlideText show={nearly}>{'close\u00a0'}</SlideText>{'matches\u00a0'}<Count value={found} /></SlideText>
          {/* While scanned pages are read: how many are still to come */}
          {/* Lines read off a scan that may be misread (underlined on the page) */}
          <SlideText show={!!doc && unsureCount > 0}>{'\u00a0· to check\u00a0'}<Count value={unsureCount} /></SlideText>
          {/* While a long PDF opens: how many pages are still to draw */}
          <SlideText show={openLeft > 0}>{'\u00a0· opening\u00a0'}<Count value={openLeft} /></SlideText>
          <SlideText show={!!doc && readLeft > 0}>{'\u00a0· reading\u00a0'}<Count value={readLeft} /></SlideText>
          {/* While smart read checks the pages read: how many are left */}
          <SlideText show={!!doc && checkLeft > 0}>{'\u00a0· checking\u00a0'}<Count value={checkLeft} /></SlideText>
        </div>
      </BoxRow>

      {/* Find and replace: opens like the image options (the panel open) */}
      <Collapse open={!!doc && findOpen} className="options-collapse find-panel">
        <div className="options-panel">
          {/* Two rows: what to find (the whole row; case never counts), then
              what goes in its place */}
          <div className="find-grid">
            <input
              ref={findRef}
              className="text-input find-input"
              value={findText}
              onChange={(e) => setFindText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter') { e.preventDefault(); findNext(e.shiftKey); }
                if (e.key === 'Escape') closeFind();
              }}
              enterKeyHint="next"
              placeholder="find"
              spellCheck={false}
              aria-label="Find"
            />
            {/* (switched on: not "in" inside "invoice") */}
            <button className={`btn ${wholeWords ? 'btn-on' : ''}`} onClick={(e) => { if (e.detail) e.currentTarget.blur(); setWholeWords(v => !v); }} aria-pressed={wholeWords} title="Only where it stands as whole words">
              whole words
            </button>
            <input
              className="text-input"
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter') replaceOne();
                if (e.key === 'Escape') closeFind();
              }}
              placeholder="replace with"
              spellCheck={false}
              aria-label="Replace with"
            />
            <button className="btn" onClick={(e) => { if (e.detail) e.currentTarget.blur(); replaceOne(); }} disabled={!matches.size}>
              replace
            </button>
            <button className={`btn ${replacing ? 'at-work' : ''}`} onClick={(e) => { if (e.detail) e.currentTarget.blur(); replaceAll(); }} disabled={!matches.size || replacing}>
              replace all
              <WorkSpin on={replacing} />
            </button>
          </div>
        </div>
      </Collapse>

      {/* Add text: the new line's font, size and place (the panel open; one
          panel at a time with find). Pressing its buttons keeps the line's
          box typing (desktop), and a new line it took the keys from isn't
          dropped for being empty */}
      <Collapse open={!!doc && adding} className="options-collapse add-panel">
        <div
          className="options-panel text-panel"
          onPointerDownCapture={() => { panelPress.current = performance.now(); }}
          onMouseDown={(e) => { if (e.target.closest('button')) e.preventDefault(); }}
        >
          <FlipRow className="field-grid">
            <FontMenu value={styleOfTarget?.font || 'auto'} onPick={pickFont} ready={adding} />
            {/* (one group: on a phone it wraps under the fonts whole, italic
                left alone on a row of its own otherwise) */}
            <div className="field-grid text-look">
            <button className={`btn btn-icon ${matched ? 'btn-on' : ''}`} onClick={(e) => { if (e.detail) e.currentTarget.blur(); matchLook(target); }} disabled={!!target && !target.added} title="Match the text and background around it" aria-label="Match the text and background around it" aria-pressed={matched}>
              <Pipette size={14} />
            </button>
            <button className={`btn btn-icon ${shown.bold ? 'btn-on' : ''}`} onClick={(e) => { if (e.detail) e.currentTarget.blur(); setLook({ bold: !shown.bold }); }} title="Bold" aria-label="Bold" aria-pressed={!!shown.bold}>
              <Bold size={14} />
            </button>
            <button className={`btn btn-icon ${shown.italic ? 'btn-on' : ''}`} onClick={(e) => { if (e.detail) e.currentTarget.blur(); setLook({ italic: !shown.italic }); }} title="Italic" aria-label="Italic" aria-pressed={!!shown.italic}>
              <Italic size={14} />
            </button>
            <button className={`btn btn-icon ${styleOfTarget?.underline ? 'btn-on' : ''}`} onClick={(e) => { if (e.detail) e.currentTarget.blur(); setStyle({ underline: !styleOfTarget?.underline }); }} title="Underline" aria-label="Underline" aria-pressed={!!styleOfTarget?.underline}>
              <Underline size={14} />
            </button>
            <button className={`btn btn-icon ${styleOfTarget?.strike ? 'btn-on' : ''}`} onClick={(e) => { if (e.detail) e.currentTarget.blur(); setStyle({ strike: !styleOfTarget?.strike }); }} title="Strike through" aria-label="Strike through" aria-pressed={!!styleOfTarget?.strike}>
              <Strikethrough size={14} />
            </button>
            <button className={`btn btn-icon ${styleOfTarget?.mark ? 'btn-on' : ''}`} onClick={(e) => { if (e.detail) e.currentTarget.blur(); setStyle({ mark: !styleOfTarget?.mark }); }} disabled={!!target?.picture} title="Highlight" aria-label="Highlight" aria-pressed={!!styleOfTarget?.mark}>
              <Highlighter size={14} />
            </button>
            </div>
          </FlipRow>
          <FlipRow className="field-grid ink-row">
            {INKS.map(([name, c]) => (
              <button key={name} className={`btn btn-icon ink-btn ${sameInk(c, inkPicked) ? 'btn-on' : ''}`} onClick={(e) => { if (e.detail) e.currentTarget.blur(); pickInk(c); }} title={name} aria-label={`${name} text`} aria-pressed={sameInk(c, inkPicked)}>
                <span className="ink-dot" style={{ background: rgbCss(c) }} />
              </button>
            ))}
            {/* (any other colour: the device's own picker) */}
            <label className={`btn btn-icon ink-btn ink-any ${customInk ? 'btn-on' : ''}`} title="Another colour">
              <span className="ink-dot" style={customInk ? { background: rgbCss(customInk) } : undefined} />
              <input
                type="color"
                value={hexOf(inkPicked || [0, 0, 0])}
                onChange={(e) => {
                  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(e.target.value);
                  if (m) setStyle({ color: [1, 2, 3].map(i => parseInt(m[i], 16)) });
                }}
                aria-label="Another text colour"
              />
            </label>
            <button className={`btn btn-icon ink-btn ${picking ? 'btn-on' : ''}`} onClick={(e) => { if (e.detail) e.currentTarget.blur(); setPicking(v => !v); }} disabled={!doc} title="Pick a colour from the page" aria-label="Pick a colour from the page" aria-pressed={picking}>
              <ScanSearch size={14} />
            </button>
          </FlipRow>
          {/* The magnifying glass (moved by the pointer's own events) */}
          <div ref={loupeRef} className="pdf-loupe" aria-hidden="true"><canvas width={176} height={176} /></div>
          <FlipRow className="field-grid">
            <button className="btn btn-icon" onClick={(e) => { if (e.detail) e.currentTarget.blur(); stepSize(-1); }} disabled={!canPlace || (!!shown.size && shown.size <= SIZE_MIN)} title="Smaller" aria-label="Smaller">
              <Minus size={14} />
            </button>
            <label className="field size-field">
              <input
                ref={sizeRef}
                className="text-input num"
                type="number"
                inputMode="decimal"
                min={SIZE_MIN}
                max={SIZE_MAX}
                step="0.5"
                value={sizeText}
                disabled={!canPlace}
                placeholder="auto"
                onChange={(e) => setSizeText(e.target.value)}
                onBlur={applySize}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') applySize();
                  if (e.key === 'Escape') { setSizeText(shown.size ? String(shown.size) : ''); closePanels(); addBtnRef.current?.focus({ preventScroll: true }); }
                }}
                aria-label="Size in points"
              />
              pt
            </label>
            <button className="btn btn-icon" onClick={(e) => { if (e.detail) e.currentTarget.blur(); stepSize(1); }} disabled={!canPlace || (!!shown.size && shown.size >= SIZE_MAX)} title="Bigger" aria-label="Bigger">
              <Plus size={14} />
            </button>
          </FlipRow>
          <FlipRow className="field-grid">
            {[['left', -1, 0, ArrowLeft], ['up', 0, 1, ArrowUp], ['down', 0, -1, ArrowDown], ['right', 1, 0, ArrowRight]].map(([name, r, u, Icon]) => (
              <button
                key={name}
                className="btn btn-icon hold-btn"
                // (held: it keeps moving; a tap or a key press moves it once)
                onPointerDown={(e) => {
                  // (the finger kept: a phone's own long press — its menu,
                  // a scroll — would otherwise cancel the hold)
                  try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* (gone) */ }
                  startHold(r, u, e);
                }}
                onPointerUp={endHold}
                onPointerLeave={endHold}
                onPointerCancel={endHold}
                onContextMenu={(e) => e.preventDefault()}
                onClick={(e) => { if (e.detail) { e.currentTarget.blur(); return; } const k = e.shiftKey ? 10 : 1; nudge(target, r * k, u * k); }}
                disabled={!target || !canPlace}
                title={`Move ${name} (Shift: 10pt)`}
                aria-label={`Move ${name}`}
              >
                <Icon size={14} />
              </button>
            ))}
          </FlipRow>
          <AutoHeight className="tool-meta">
            <FadeText k={target ? 'move' : 'add'}>
              {target ? 'drag the text on the page, or use the arrows, to move it' : 'tap a spot on a page to add text'}
            </FadeText>
          </AutoHeight>
        </div>
      </Collapse>

      {/* The input and the tools (icons; add text and find switch on and
          off, outlined while on), then save on its own row */}
      {/* The save: there once there's a change to save, gone again when
          there's none (the panel open) */}
      <Collapse open={!!doc && (editCount > 0 || busy)}>
        <FlipRow>
          <button className={`btn ${done.save ? 'btn-done' : ''} ${busy ? 'at-work' : ''}`} onClick={save} disabled={!doc || !editCount || busy} tabIndex={editCount > 0 ? undefined : -1}>
            save PDF
            <WorkSpin on={busy} />
          </button>
        </FlipRow>
      </Collapse>

      {/* Smart read: what it does and sends, its switch, and the key */}
      <Modal open={keyOpen} onClose={closeKey} title="smart read">
        <p className="smart-note">
          Claude checks each scanned page after the app has read it: misread words are put right and missed lines are found.
        </p>
        <p className="smart-note">
          While it&rsquo;s on, a picture of every scanned page you open is sent to Anthropic with your own Claude API key. The key stays on this device. Offline, the app reads on its own.
        </p>
        {/* The key's box and the switch take each other's place with the
            text swap (the one was gone and the other there at once) */}
        <FadeText as="div" k={hasKey ? 'switch' : 'key'} className="smart-row">
        {hasKey ? (
          <div className="tool-actions">
            <button className={`btn ${smart ? 'btn-on' : ''}`} aria-pressed={smart} onClick={() => switchSmart(!smart)}>
              <SlideSwap text={smart ? 'on' : 'off'} />
            </button>
            <button className="btn" onClick={forgetKey}>forget key</button>
          </div>
        ) : (
          <form className="smart-key" onSubmit={(e) => { e.preventDefault(); saveKey(); }}>
            <input
              className="text-input"
              type="password"
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder="Claude API key"
              aria-label="Claude API key"
              autoComplete="off"
              spellCheck={false}
            />
            <button className="btn" type="submit" disabled={!keyDraft.trim()}>save key</button>
          </form>
        )}
        </FadeText>
      </Modal>
    </div>
  );
}
