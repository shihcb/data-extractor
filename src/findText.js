// Find and replace's matching (the PDF editor): what counts as the same
// words. Always regardless of case, and of what doesn't change a word:
// accents ("cafe" finds "café", "strasse" "Straße"), ligatures (ﬁ), curly quotes, the many
// dashes, odd spaces (no-break, thin) and how many there are. Words that
// were read off a picture (OCR) also forgive what Tesseract mixes up: 0 / O,
// 1 / l / I / |, "rn" for "m", "vv" for "w", and spaces it dropped or added
// ("Google Play" finds "GooglePlay").
//
// Each kept letter remembers where it came from, so a match is a stretch of
// the original text, and replace all swaps exactly that stretch.

const QUOTE1 = /[‘’‚‛′`´]/g;
const QUOTE2 = /[“”„‟″]/g;
const DASH = /[‐-―−﹘﹣－]/g;
const SPACE = /[\s  -   　]/;
const GONE = /[­​-‍⁠﻿]|\p{M}/u; // soft hyphen, zero-width, accents

// One letter as it's compared (lowercase, its accents off, ligatures spread)
function plain(ch) {
  // (a plain letter is itself: taken apart and put through five patterns,
  // every letter of every line on every draw of a long PDF — 3,700 lines —
  // took ~190ms a draw while the find box was open)
  if (ch < '\u0080') return ch === '`' ? "'" : ch.toLowerCase();
  return ch
    .normalize('NFKD')
    .replace(QUOTE1, "'")
    .replace(QUOTE2, '"')
    .replace(DASH, '-')
    .toLowerCase()
    // (letters that don't come apart into a plain one and its accent:
    // "strasse" finds "Straße", "oresund" "Øresund", "lodz" "Łódź")
    .replace(/[ßæœøđł]/g, (c) => SPREAD[c]);
}
const SPREAD = { 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'đ': 'd', 'ł': 'l' };

// What an OCR'd letter is taken as: the ones Tesseract mixes up, as one
const ocrLetter = (c) => (c === '0' ? 'o' : '1il|!'.includes(c) ? 'l' : c);

// `text` as it's compared, with where each of its letters came from
// (`from[k]` is the original index of folded letter k; `to[k]` the index
// just past it)
export function fold(text, { ocr = false } = {}) {
  let s = '';
  const from = [];
  const to = [];
  let lastSpace = true; // (spaces at the start dropped)
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const end = i + ch.length;
    if (SPACE.test(ch)) {
      // A run of spaces is one; in OCR'd words, none at all
      if (!ocr && !lastSpace) { s += ' '; from.push(i); to.push(end); }
      lastSpace = true;
      i = end;
      continue;
    }
    for (const c of plain(ch)) {
      if (GONE.test(c)) continue;
      // In OCR'd words a letter read for a pair (and the other way round)
      // is spread into the pair: "m" as "rn", "w" as "vv" — both sides fold
      // the same way, so either reading matches. (The pair made one letter,
      // "order number" became "ordemumber" with its space gone, and
      // "number" wasn't found in it; nor "name" in "your name".)
      const l = ocr ? ocrLetter(c) : c;
      const put = ocr && l === 'm' ? 'rn' : ocr && l === 'w' ? 'vv' : l;
      s += put;
      // (one entry per unit of the folded string: an emoji takes two)
      for (let u = 0; u < put.length; u++) { from.push(i); to.push(end); }
    }
    lastSpace = false;
    i = end;
  }
  if (s.endsWith(' ')) { s = s.slice(0, -1); from.pop(); to.pop(); }
  return { s, from, to };
}

// Where `query` is found in `text`: [start, end) stretches of the original
// text, left to right, not overlapping. Empty when nothing is looked for.
// (`whole`: only where it stands as whole words — not "in" inside
// "invoice", nor "12" inside "2012")
const WORD_CHAR = /[\p{L}\p{N}]/u;
export function findIn(text, query, { ocr = false, whole = false } = {}) {
  const q = fold(query, { ocr }).s;
  if (!q || !text) return [];
  const t = fold(text, { ocr });
  const out = [];
  for (let k = t.s.indexOf(q); k !== -1;) {
    // (its neighbours in the text itself: folded for a scan, the spaces
    // are gone and every word stood inside another)
    const a = t.from[k];
    const b = t.to[k + q.length - 1];
    const inside = whole && ((a > 0 && WORD_CHAR.test(text[a - 1]) && WORD_CHAR.test(q[0]))
      || (b < text.length && WORD_CHAR.test(text[b]) && WORD_CHAR.test(q[q.length - 1])));
    // (nor, in OCR'd words, from half-way through a letter spread in two:
    // "no" isn't in "more" for the "rn" its "m" is compared as)
    const split = ocr && (t.from[k - 1] === a || t.from[k + q.length] === t.from[k + q.length - 1]);
    // (nor twice in one letter that's compared as two: "f" in "ﬀ", "s" in
    // "ß" — replaced, the letter was swapped for the new words twice)
    const again = out.length > 0 && a < out[out.length - 1][1];
    if (inside || split || again) { k = t.s.indexOf(q, k + 1); continue; }
    out.push([a, b]);
    k = t.s.indexOf(q, k + q.length);
  }
  return out;
}

// The replacement in the case of the words it takes the place of — when
// it was typed all in small letters (no say of its own): "total" → "sum"
// makes "TOTAL" "SUM" and "Total" "Sum" (and "Queen Street" "King Avenue"). Finding never minds case, so a
// heading in capitals was otherwise left with small letters in it. Typed
// with a capital anywhere ("Sum", "iPhone"), it goes in as typed.
export function cased(replacement, was) {
  if (!replacement || replacement !== replacement.toLowerCase() || replacement === replacement.toUpperCase()) return replacement;
  const letters = was.match(/\p{L}/gu) || [];
  if (!letters.length) return replacement;
  const upper = letters.filter(ch => ch !== ch.toLowerCase()).length;
  if (letters.length >= 2 && upper === letters.length) return replacement.toUpperCase();
  if (letters[0] !== letters[0].toLowerCase() && upper === 1) return replacement.replace(/\p{L}/u, ch => ch.toUpperCase());
  // (each word with its capital: "Queen Street" → "King Avenue")
  const words = was.split(/\s+/).filter(w => /\p{L}/u.test(w));
  const titled = (w) => { const l = w.match(/\p{L}/gu); return l[0] !== l[0].toLowerCase() && l.slice(1).every(ch => ch === ch.toLowerCase()); };
  if (words.length >= 2 && words.every(titled)) return replacement.replace(/(^|\s)(\P{L}*)(\p{L})/gu, (m, sp, pre, ch) => sp + pre + ch.toUpperCase());
  return replacement;
}

// `text` with every match of `query` swapped for `replacement`
export function replaceIn(text, query, replacement, opts) {
  const hits = findIn(text, query, opts);
  if (!hits.length) return text;
  let out = '';
  let at = 0;
  for (const [a, b] of hits) {
    out += text.slice(at, a) + cased(replacement, text.slice(a, b));
    at = b;
  }
  return out + text.slice(at);
}

// A phrase that runs from the end of one line onto the start of the next
// ("… 41 Queen" / "Street, London"): where it is, and the two lines with
// it replaced. The replacement is shared out as the phrase was when it has
// as many words (its first on the first line, the rest on the next), else
// it all goes on the first line. null when the phrase doesn't span them.
export function replaceAcross(a, b, query, replacement, opts) {
  if (!a || !b) return null;
  const joined = `${a} ${b}`;
  const hit = findIn(joined, query, opts).find(([s, e]) => s < a.length && e > a.length + 1);
  if (!hit) return null;
  const [s, e] = hit;
  const was = joined.slice(s, e);
  const words = (t) => t.trim().split(/\s+/).filter(Boolean);
  const onFirst = words(joined.slice(s, a.length)).length;
  const put = words(cased(replacement, was));
  const shared = put.length === words(was).length && onFirst > 0 && onFirst < put.length;
  const first = shared ? put.slice(0, onFirst).join(' ') : put.join(' ');
  const second = shared ? put.slice(onFirst).join(' ') : '';
  const rest = b.slice(e - a.length - 1);
  return {
    a: (a.slice(0, s) + first).trimEnd(),
    b: (second + (second && rest && !/^[\s.,;:!?)\]]/.test(rest) ? ' ' : '') + rest).trimStart(),
  };
}
