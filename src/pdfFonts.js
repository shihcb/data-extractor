import { FONT_WIDTHS } from './fontWidths';
import { TEXT_FONTS } from './textFonts';
// Matching the PDF editor's new words to the PDF's own fonts.
//
// Best: the font the PDF itself uses. PDFs carry their fonts (usually only
// the letters they need), and pdf.js hands them over: the font file, which
// character codes stand for which letters, and where each code sits inside
// the font. A copy of the font is made that takes real letters (below), and
// when every letter of the new words is in it they're typed, shown and
// saved in exactly the original font.
//
// Otherwise: the closest of the standard PDF fonts (Helvetica, Times,
// Courier, each plain / bold / italic), picked from what the font says it
// is (serif, fixed-width, bold, italic) and its name, and squeezed or
// stretched so its letters take the same room as the original's.

// What we know about one of the PDF's fonts (from pdf.js, opened with
// fontExtraProperties so it keeps all of this)
export function fontInfoOf(font, cssFamily = '') {
  if (!font || font instanceof Error) return null;
  const codeOf = new Map(); // letter -> character code in the PDF
  const map = font.toUnicode?._map;
  if (Array.isArray(map)) {
    map.forEach((u, code) => {
      if (typeof u === 'string' && u.length && !codeOf.has(u)) codeOf.set(u, code);
    });
  }
  const spaceCode = codeOf.get(' ');
  const widths = font.widths || null;
  // (a space's width, when it's a likely one: a font with no space of its
  // own — one this editor wrote, its words placed apart — says the width of
  // its missing letter, 0.6em, and words changed again stood far apart)
  const mono = !!font.isMonospace;
  const said = spaceCode !== undefined && widths?.[spaceCode] > 0 ? widths[spaceCode] / 1000 : null;
  const spaceWidth = said !== null && (mono || (said >= 0.15 && said <= 0.45)) ? said : null;
  const usable = !!font.data && !font.missingFile && !font.isType3Font && !font.vertical && codeOf.size > 0;
  const style = pickStandard(font.name || '', cssFamily, {
    bold: font.bold || font.black,
    italic: font.italic,
    serif: font.isSerifFont,
    mono: font.isMonospace,
  });
  // The stand-in closest to it in its letters' widths: one of the fonts
  // the app has (textFonts.js) in place of the standard one, when that one
  // is well off and this one is much nearer — DejaVu Serif's words came
  // out in Times, a fifth narrower and smaller to the eye than the lines
  // around them; now in Merriweather. (Liberation Serif stays Times,
  // Helvetica's look-alikes Helvetica: they are those fonts' widths.)
  // (by name where the design is known: Carlito — what LibreOffice writes
  // for Word's Calibri — is Lato's letters at Calibri's widths; a heading
  // given an "&" came out in Helvetica-Bold, wider and plainer than the
  // headings beside it. Its subset is often too small to go by widths.)
  const face = (/carlito|calibri/i.test(font.name || '') && 'lato') || closestFace(style.base, !!style.bold, (ch) => {
    const code = codeOf.get(ch);
    return code !== undefined && widths?.[code] > 0 ? widths[code] : 0;
  });
  if (face) style.face = face;
  return {
    name: font.name || '',
    loadedName: font.loadedName,
    data: usable ? font.data : null,
    codeOf,
    fontChar: font.toFontChar || [],
    spaceWidth, // as a share of the font size
    style,
  };
}

// (by the lowercase letters it has, eight at least: the root-mean-square
// difference from each candidate's widths, thousandths of an em)
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
export function closestFace(base, bold, widthOf) {
  const std = { Helvetica: 'sans', Times: 'serif', Courier: 'mono' }[base];
  if (!std || std === 'mono') return null;
  const own = [...LETTERS].map(widthOf);
  const has = own.filter(w => w > 0).length;
  if (has < 8) return null;
  const off = (key) => {
    const w = FONT_WIDTHS[key]?.[bold ? 1 : 0];
    if (!w) return Infinity;
    let sum = 0;
    own.forEach((v, i) => { if (v > 0) sum += (v - w[i]) ** 2; });
    return Math.sqrt(sum / has);
  };
  const standard = off(std);
  // (well off: 35 thousandths a letter and more — about 7% of a letter)
  if (standard < 35) return null;
  let best = null;
  TEXT_FONTS.forEach((f) => {
    // (not the geometric ones: near in width, far in look — nor the
    // display serif: a spreadsheet's title in Caladea Bold, given a figure
    // its subset hasn't, came out in Playfair's thick and thin)
    if (!f.file || f.base !== base || f.key === 'poppins' || f.key === 'montserrat' || f.key === 'playfair') return;
    const d = off(f.key);
    if (!best || d < best.d) best = { key: f.key, d };
  });
  return best && best.d < standard * 0.6 ? best.key : null;
}

// The closest standard PDF font
export function pickStandard(name = '', family = '', flags = {}) {
  // "ABCDEF+Some-FontBold" → "some font bold"
  const spelt = (t) => t.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_,]+/g, ' ').toLowerCase();
  const own = spelt(name.replace(/^[A-Z]{6}\+/, ''));
  const n = `${own} ${spelt(family)}`;
  // (by its own name first: a font this editor wrote into a PDF comes back
  // from pdf.js as "sans-serif" whatever it is — "DejaVuSerif-5845" was
  // taken for Helvetica, and words changed a second time came out sans)
  const SERIF = /serif|times|georgia|garamond|roman|cambria|minion|baskerville|palatino|book ?antiqua|caslon|bodoni|didot|charter|merriweather|playfair|lora|century|constantia|sabon|utopia|tinos|caladea|gelasio|libertin|bookman|goudy|perpetua|rockwell|crimson|cormorant|spectral|alegreya|vollkorn|cardo|plantin|sitka|stix|antiqua|mincho|^cmr\d|\+cmr\d|lmroman/;
  // (Caladea is what LibreOffice writes for Cambria — a document from Word
  // through pandoc: its changed lines came out in Helvetica)
  const serifByName = !/sans/.test(own) && SERIF.test(own);
  const bold = !!flags.bold || /\b(bold|black|heavy|semi ?bold|demi ?bold|extra ?bold|ultra ?bold|bd|w[6-9])\b/.test(n);
  const italic = !!flags.italic || /\b(italic|oblique|slanted|it)\b/.test(n);
  let base = 'Helvetica';
  if (flags.mono || /mono|courier|consol|menlo|typewriter|fixed|\bcode\b|monaco|inconsolata/.test(n) || family === 'monospace') {
    base = 'Courier';
  } else if (
    serifByName || (!/sans/.test(n) && (flags.serif || family === 'serif' || SERIF.test(n)))
  ) {
    base = 'Times';
  }
  return { base, bold, italic };
}

export function standardFontKey({ base, bold, italic }) {
  if (base === 'Times') return bold && italic ? 'TimesRomanBoldItalic' : bold ? 'TimesRomanBold' : italic ? 'TimesRomanItalic' : 'TimesRoman';
  const suffix = bold && italic ? 'BoldOblique' : bold ? 'Bold' : italic ? 'Oblique' : '';
  return `${base}${suffix}`;
}

const BASE_CSS = { Times: '"Times New Roman", Times, serif', Courier: '"Courier New", Courier, monospace' };
// (`face`: one of the add text panel's own fonts, textFonts.js, with the
// standard font it's closest to as the stand-in until it's loaded)
export const cssFont = ({ base, bold, italic, face }) => ({
  fontFamily: `${face ? `"tbx-${face}", ` : ''}${BASE_CSS[base] || 'Helvetica, Arial, sans-serif'}`,
  fontWeight: bold ? 700 : 400,
  fontStyle: italic ? 'italic' : 'normal',
});

// How much a standard font's letters must be squeezed (< 1) or stretched
// (> 1) to take the original's room, kept within reason
export const squeezeFor = (originalWidth, standInWidth) =>
  (originalWidth > 0 && standInWidth > 0 ? Math.min(1.35, Math.max(0.7, originalWidth / standInWidth)) : 1);

// How a stand-in takes the original's room: squeezed when it's wider; when
// it's narrower by more than a little, its letters spaced out instead
// (letter-spaced print, an ID card's typed name: stretched to fit, the
// letters went fat and squat). `track` is the space added after each
// letter, in the units of the widths given (from the first letter's start
// to the last one's end, so it's spread over the gaps between them).
export function fitWidth(originalWidth, standInWidth, letters, tracked = false) {
  if (!(originalWidth > 0 && standInWidth > 0)) return { squeeze: 1, track: 0 };
  // (by half as much again: letter-spaced print. Under that it's a wider
  // typeface — DejaVu's bold for a stand-in Times, a quarter wider — and
  // is stretched a little, an eighth at most, not made to fill the room:
  // spaced out, two changed words in a sentence read as "s i x t y  d a y
  // s"; stretched all the way, fat. The words after them close up.)
  // (`tracked`: known to be letter-spaced — its letters came one by one —
  // so any room over is spacing, however wide the stand-in)
  if (originalWidth > standInWidth * (tracked ? 1.06 : 1.5) && letters > 1) {
    // (no more than a letter and a half between letters: a wrong reading
    // mustn't fly apart)
    const track = Math.min((originalWidth - standInWidth) / (letters - 1), (standInWidth / letters) * 1.5);
    return { squeeze: 1, track };
  }
  return { squeeze: Math.min(1.125, squeezeFor(originalWidth, standInWidth)), track: 0 };
}

// How tall a standard font's capitals stand, as a share of its size: a
// line read from a picture is sized so its letters stand as tall as the
// picture's (Courier's capitals are far shorter for its size than
// Helvetica's: sized alike, typed names came out small)
export const capHeightOf = ({ base }) => (base === 'Courier' ? 0.571 : base === 'Times' ? 0.662 : 0.718);

// The same, measured on screen for a CSS font (in ems), for the preview
const measureCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
const measured = new Map();
// `cache: false` for text being typed (a new key each letter, and the PDF's
// own font may still be loading)
export function cssWidthEm(css, text, { cache = true } = {}) {
  const key = `${css.fontFamily}|${css.fontWeight}|${css.fontStyle}|${text}`;
  if (cache && measured.has(key)) return measured.get(key);
  const ctx = measureCanvas?.getContext('2d');
  if (!ctx) return 0;
  ctx.font = `${css.fontStyle} ${css.fontWeight} 100px ${css.fontFamily}`;
  const w = ctx.measureText(text).width / 100;
  if (cache) measured.set(key, w);
  return w;
}

// ── A copy of the PDF's font that understands real letters ─────────────
//
// pdf.js puts a font's letters under private codes of its own, so typing
// "a" in that font shows nothing. This rewrites the font's character map
// (its "cmap" table) so each letter sits under its real Unicode instead:
// then the very same font can be typed in, shown and saved with real text.

const u16 = (dv, o) => dv.getUint16(o);
const u32 = (dv, o) => dv.getUint32(o);

function tablesOf(data) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const n = u16(dv, 4);
  const tables = [];
  for (let i = 0; i < n; i++) {
    const r = 12 + i * 16;
    const tag = String.fromCharCode(data[r], data[r + 1], data[r + 2], data[r + 3]);
    const offset = u32(dv, r + 8);
    const length = u32(dv, r + 12);
    tables.push({ tag, bytes: data.subarray(offset, offset + length) });
  }
  return { version: u32(dv, 0), tables };
}

// Every code the font's cmap knows → its glyph
function readCmap(cmap) {
  const dv = new DataView(cmap.buffer, cmap.byteOffset, cmap.byteLength);
  const glyphOf = new Map();
  const subs = u16(dv, 2);
  for (let i = 0; i < subs; i++) {
    const at = u32(dv, 4 + i * 8 + 4);
    const format = u16(dv, at);
    if (format === 4) {
      const segX2 = u16(dv, at + 6);
      const ends = at + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      for (let s = 0; s < segX2; s += 2) {
        const end = u16(dv, ends + s);
        const start = u16(dv, starts + s);
        const delta = u16(dv, deltas + s);
        const range = u16(dv, ranges + s);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let g;
          if (!range) g = (c + delta) & 0xffff;
          else {
            const raw = u16(dv, ranges + s + range + 2 * (c - start));
            g = raw ? (raw + delta) & 0xffff : 0;
          }
          if (g && !glyphOf.has(c)) glyphOf.set(c, g);
        }
      }
    } else if (format === 12) {
      const groups = u32(dv, at + 12);
      for (let k = 0; k < groups; k++) {
        const g0 = at + 16 + k * 12;
        const start = u32(dv, g0);
        const end = u32(dv, g0 + 4);
        const glyph = u32(dv, g0 + 8);
        for (let c = start; c <= end; c++) if (!glyphOf.has(c)) glyphOf.set(c, glyph + (c - start));
      }
    }
  }
  return glyphOf;
}

// A cmap from [codePoint, glyph] pairs (format 4 for the basic plane, 12 for the rest)
function buildCmap(pairs) {
  // Letters in a row whose glyphs are in a row too share one range (one per
  // letter overflowed the table's 16-bit sizes for a big CJK font)
  const ranges = [];
  [...pairs].sort((p, q) => p[0] - q[0]).forEach(([c, g]) => {
    const last = ranges[ranges.length - 1];
    if (last && c === last.end + 1 && g - c === last.delta && (c > 0xffff) === (last.end > 0xffff)) last.end = c;
    else if (!last || c !== last.end) ranges.push({ start: c, end: c, delta: g - c });
  });
  // Format 4 (the letters up to U+FFFE) while it fits; past that everything
  // goes in format 12, and format 4 holds just its closing range
  let bmp = ranges.filter(r => r.end < 0xffff);
  const fits = 16 + (bmp.length + 1) * 8 <= 0xffff;
  const wide = fits ? ranges.filter(r => r.start > 0xffff) : ranges.filter(r => r.end !== 0xffff);
  if (!fits) bmp = [];
  const segCount = bmp.length + 1;
  const f4Len = 16 + segCount * 8;
  const f12Len = wide.length ? 16 + wide.length * 12 : 0;
  const subs = wide.length ? 2 : 1;
  const head = 4 + subs * 8;
  const out = new Uint8Array(head + f4Len + f12Len);
  const dv = new DataView(out.buffer);
  dv.setUint16(2, subs);
  dv.setUint16(4, 3); dv.setUint16(6, 1); dv.setUint32(8, head);
  if (wide.length) { dv.setUint16(12, 3); dv.setUint16(14, 10); dv.setUint32(16, head + f4Len); }
  // format 4: one segment per range, then the closing 0xFFFF
  let o = head;
  const pow = 2 ** Math.floor(Math.log2(segCount));
  dv.setUint16(o, 4); dv.setUint16(o + 2, f4Len);
  dv.setUint16(o + 6, segCount * 2); dv.setUint16(o + 8, pow * 2);
  dv.setUint16(o + 10, Math.log2(pow)); dv.setUint16(o + 12, segCount * 2 - pow * 2);
  const ends = o + 14;
  const starts = ends + segCount * 2 + 2;
  const deltas = starts + segCount * 2;
  const offsets = deltas + segCount * 2;
  bmp.forEach((r, i) => {
    dv.setUint16(ends + i * 2, r.end);
    dv.setUint16(starts + i * 2, r.start);
    dv.setUint16(deltas + i * 2, r.delta & 0xffff);
    dv.setUint16(offsets + i * 2, 0);
  });
  const last = bmp.length;
  dv.setUint16(ends + last * 2, 0xffff); dv.setUint16(starts + last * 2, 0xffff);
  dv.setUint16(deltas + last * 2, 1); dv.setUint16(offsets + last * 2, 0);
  if (wide.length) {
    o = head + f4Len;
    dv.setUint16(o, 12); dv.setUint32(o + 4, f12Len); dv.setUint32(o + 12, wide.length);
    wide.forEach((r, i) => {
      dv.setUint32(o + 16 + i * 12, r.start); dv.setUint32(o + 20 + i * 12, r.end); dv.setUint32(o + 24 + i * 12, r.start + r.delta);
    });
  }
  return out;
}

function checksum(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    sum = (sum + (((bytes[i] << 24) | ((bytes[i + 1] || 0) << 16) | ((bytes[i + 2] || 0) << 8) | (bytes[i + 3] || 0)) >>> 0)) >>> 0;
  }
  return sum;
}

// The font again, with this cmap in place of its own
function withCmap(data, cmap) {
  const { version, tables } = tablesOf(data);
  const list = tables.map(t => (t.tag === 'cmap' ? { tag: 'cmap', bytes: cmap } : t));
  const n = list.length;
  const headerLen = 12 + n * 16;
  const size = list.reduce((s, t) => s + ((t.bytes.length + 3) & ~3), headerLen);
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  const pow = 2 ** Math.floor(Math.log2(n));
  dv.setUint32(0, version); dv.setUint16(4, n);
  dv.setUint16(6, pow * 16); dv.setUint16(8, Math.log2(pow)); dv.setUint16(10, n * 16 - pow * 16);
  let at = headerLen;
  list.forEach((t, i) => {
    const r = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[r + k] = t.tag.charCodeAt(k);
    dv.setUint32(r + 4, checksum(t.bytes));
    dv.setUint32(r + 8, at);
    dv.setUint32(r + 12, t.bytes.length);
    out.set(t.bytes, at);
    at += (t.bytes.length + 3) & ~3;
  });
  return out;
}

// The real-letter copy of a font, and which letters it has (once per font)
export function unicodeFontOf(info) {
  if (!info?.data) return null;
  if (info.unicode !== undefined) return info.unicode;
  let result = null;
  try {
    const { tables } = tablesOf(info.data);
    const cmap = tables.find(t => t.tag === 'cmap');
    if (cmap) {
      const glyphOf = readCmap(cmap.bytes);
      const pairs = [];
      const letters = new Set();
      info.codeOf.forEach((code, letter) => {
        const chars = [...letter];
        if (chars.length !== 1) return;
        const fc = info.fontChar[code];
        const g = typeof fc === 'number' ? glyphOf.get(fc) : undefined;
        const cp = letter.codePointAt(0);
        if (g && !letters.has(cp)) {
          letters.add(cp);
          pairs.push([cp, g]);
        }
      });
      pairs.sort((a, b) => a[0] - b[0]);
      if (pairs.length) result = { data: withCmap(info.data, buildCmap(pairs)), letters };
    }
  } catch {
    result = null;
  }
  info.unicode = result;
  return result;
}

// The text as the real-letter copy can write it: as it is, or with the
// ligatures the subset has in place of letters it hasn't ("five" set with
// an fi ligature: the subset holds "ﬁ" and no "f" — pdf.js reads it back
// as "fi", and the words, unchanged, couldn't be written in their own
// font: a piece only moved along its line came out in Times). Null when
// it can't.
const LIGATURES = [['ffi', '\ufb03'], ['ffl', '\ufb04'], ['fi', '\ufb01'], ['fl', '\ufb02'], ['ff', '\ufb00']];
export function ligatedFor(info, text) {
  if (originalCanWrite(info, text)) return text;
  const u = info?.unicode;
  if (!u || !text) return null;
  let t = text;
  LIGATURES.forEach(([seq, lig]) => { if (u.letters.has(lig.codePointAt(0))) t = t.split(seq).join(lig); });
  return t !== text && originalCanWrite(info, t) ? t : null;
}

// The font to write these words in: the line's own when its subset has
// the letters, else another subset of the same typeface in the file that
// has them (a browser cuts one font into several: the slanted words' copy
// held "adeinv", the paragraph's the whole alphabet — "nine" made "ten"
// went into Times-Italic). The fonts' key, or null.
const bare = (name) => String(name || '').replace(/^[A-Z]{6}\+/, '');
export function writerKey(fonts, key, text) {
  const info = fonts?.[key];
  if (!info || !text) return null;
  if (ligatedFor(info, text)) return key;
  if (!info.name || /-\d{3,}$/.test(info.name)) return null;
  const name = bare(info.name);
  for (const k of Object.keys(fonts)) {
    const o = fonts[k];
    if (k !== key && o?.family && o.name && bare(o.name) === name && ligatedFor(o, text)) return k;
  }
  return null;
}

// Whether the real-letter copy can write all of this text (spaces aside)
export function originalCanWrite(info, text) {
  const u = info?.unicode;
  if (!u || !text) return false;
  for (const ch of text) {
    if (ch === ' ' || ch === ' ') continue;
    if (!u.letters.has(ch.codePointAt(0))) return false;
  }
  return true;
}
