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

const WORD_CHAR = /[\p{L}\p{N}]/u;
const THOUSANDS = /[,'’\u00a0\u2009\u202f]/;
const DIGIT = /[0-9]/;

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
export function fold(text, { ocr = false, loose = false } = {}) {
  let s = '';
  const from = [];
  const to = [];
  let lastSpace = true; // (spaces at the start dropped)
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const end = i + ch.length;
    // A number's thousands are one number however they're set apart
    // ("1250" finds "1,250.00", "11 345,49" and "1'250'000", and the
    // other way round): a comma, an apostrophe or a narrow / no-break
    // space between digits, with exactly three digits after it
    if (THOUSANDS.test(ch) && i > 0 && DIGIT.test(text[i - 1]) && DIGIT.test(text[end] || '') && DIGIT.test(text[end + 1] || '')
      && DIGIT.test(text[end + 2] || '') && !DIGIT.test(text[end + 3] || '')) {
      i = end;
      continue;
    }
    if (SPACE.test(ch)) {
      // A run of spaces is one; in OCR'd words, none at all
      if (!ocr && !loose && !lastSpace) { s += ' '; from.push(i); to.push(end); }
      lastSpace = true;
      i = end;
      continue;
    }
    // (`loose`: a date's "12th" is its "12" — the st / nd / rd / th after
    // a figure isn't compared — and "&" is "and")
    if (loose && i > 0 && DIGIT.test(text[i - 1]) && /^(st|nd|rd|th)(?!\p{L})/iu.test(text.slice(i, i + 3))) { i += 2; lastSpace = false; continue; }
    if (loose && ch === '&') {
      for (const c of 'and') { s += c; from.push(i); to.push(end); }
      lastSpace = false;
      i = end;
      continue;
    }
    for (const c of plain(ch)) {
      if (GONE.test(c)) continue;
      // (`loose`: only letters and numbers are compared — see findIn)
      if (loose && !WORD_CHAR.test(c)) continue;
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
// (`loose`: spaces and punctuation don't count, on either side — a code
// typed without its spaces finds it with them ("GB29NWBK" in "GB29 NWBK
// 6016"), "Hosting 12 months" finds "Hosting (12 months)", "12.03.2024"
// finds "12/03/2024". The editor tries it only when the words as typed
// are nowhere in the PDF, and says so: "close matches".)
export function findIn(text, query, { ocr = false, whole = false, loose = false } = {}) {
  const q = fold(query, { ocr, loose }).s;
  if (!q || !text) return [];
  const t = fold(text, { ocr, loose });
  const out = [];
  for (let k = t.s.indexOf(q); k !== -1;) {
    // (its neighbours in the text itself: folded for a scan, the spaces
    // are gone and every word stood inside another)
    const a = t.from[k];
    const b = t.to[k + q.length - 1];
    // (a number's thousands are part of it: "250" isn't whole in "1,250")
    const numBefore = DIGIT.test(q[0]) && THOUSANDS.test(text[a - 1] || '') && DIGIT.test(text[a - 2] || '');
    const numAfter = DIGIT.test(q[q.length - 1]) && THOUSANDS.test(text[b] || '') && /^\d{3}(?!\d)/.test(text.slice(b + 1));
    // (a space typed first or last asks for a word's edge on that side:
    // " very" isn't in "delivery" — the space was dropped in the
    // comparing, and "very" taken out of the middle of words)
    const edged = (/^\s/.test(query) && a > 0 && WORD_CHAR.test(text[a - 1]) && WORD_CHAR.test(q[0]))
      || (/\s$/.test(query) && b < text.length && WORD_CHAR.test(text[b]) && WORD_CHAR.test(q[q.length - 1]));
    // (a number of four figures and more isn't found inside a longer one:
    // "1250.00" was found in "£11,250.00" too, and a replace all made
    // that amount "£11,300.00". A figure — or a figure and a thousands'
    // mark — right before it, or a figure right after it, and it's
    // another number.)
    const long = !ocr && (q.match(/\d/g) || []).length >= 4;
    const inNumber = long && ((DIGIT.test(q[0]) && (DIGIT.test(text[a - 1] || '') || numBefore))
      || (DIGIT.test(q[q.length - 1]) && (DIGIT.test(text[b] || '') || numAfter)));
    const inside = edged || inNumber || (whole && ((a > 0 && WORD_CHAR.test(text[a - 1]) && WORD_CHAR.test(q[0])) || numBefore || numAfter
      || (b < text.length && WORD_CHAR.test(text[b]) && WORD_CHAR.test(q[q.length - 1]))));
    // (nor, in OCR'd words, from half-way through a letter spread in two:
    // "no" isn't in "more" for the "rn" its "m" is compared as)
    const split = ocr && (t.from[k - 1] === a || t.from[k + q.length] === t.from[k + q.length - 1]);
    // (nor twice in one letter that's compared as two: "f" in "ﬀ", "s" in
    // "ß" — replaced, the letter was swapped for the new words twice)
    const again = out.length > 0 && a < out[out.length - 1][1];
    if (inside || split || again) { k = t.s.indexOf(q, k + 1); continue; }
    // (loose: a bracket opened inside the stretch and shut right after it
    // goes with it — "Hosting (12 months)" was left its ")")
    let end = b;
    if (loose) {
      const inside = text.slice(a, b);
      for (const [open, shut] of ['()', '[]', '{}', '“”', '""']) {
        const opened = inside.split(open).length - 1;
        const closed = open === shut ? 0 : inside.split(shut).length - 1;
        if (text[end] === shut && (open === shut ? opened % 2 === 1 : opened > closed)) end++;
      }
    }
    out.push([a, end]);
    k = t.s.indexOf(q, k + q.length);
  }
  return out;
}

// The replacement in the case of the words it takes the place of — when
// it was typed all in small letters (no say of its own): "total" → "sum"
// makes "TOTAL" "SUM" and "Total" "Sum" (and "Queen Street" "King Avenue"). Finding never minds case, so a
// heading in capitals was otherwise left with small letters in it. Typed
// with a capital anywhere ("Sum", "iPhone"), it goes in as typed.
// A close match's marks stay: found with punctuation left out of the
// comparing ("Services means the design" for “Services” means the design,
// "Hosting 12 months" for "Hosting (12 months)"), the words found have
// marks at their edges that weren't typed. Where the new words are as many
// as the old (and as the ones typed), each takes the marks its old word
// had where the typed one had none: “Works” means the planning, "Server
// (24 months)". Else it goes in as typed.
function marked(put, was, query) {
  const split = (t) => t.trim().split(/\s+/).filter(Boolean);
  const [p, w, q] = [split(put), split(was), split(query)];
  if (!p.length || p.length !== w.length || q.length !== w.length) return put;
  const lead = (t) => t.match(/^[^\p{L}\p{N}]*/u)[0];
  const trail = (t) => (/[\p{L}\p{N}]/u.test(t) ? t.match(/[^\p{L}\p{N}]*$/u)[0] : '');
  let changed = false;
  const out = p.map((word, i) => {
    const pre = lead(w[i]) && !lead(q[i]) && !lead(word) && /[\p{L}\p{N}]/u.test(w[i]) ? lead(w[i]) : '';
    const post = trail(w[i]) && !trail(q[i]) && !trail(word) ? trail(w[i]) : '';
    if (pre || post) changed = true;
    return pre + word + post;
  });
  return changed ? out.join(' ') : put;
}
// Letters set one to a box (a form's comb fields: a date, a postcode,
// read as "B S 8" or as a piece a letter): as many new letters as there
// were go one to a box again, in the old ones' places. null otherwise.
export function combed(was, replacement) {
  const old = was.trim().split(/\s+/).filter(Boolean);
  if (old.length < 3 || old.some(w => [...w].length !== 1)) return null;
  // (a date typed with its dots or slashes: its figures alone)
  let put = [...replacement.replace(/\s+/g, '')];
  if (put.length !== old.length) put = put.filter(c => /[\p{L}\p{N}]/u.test(c));
  if (put.length !== old.length) return null;
  const caps = /\p{Lu}/u.test(was) && !/\p{Ll}/u.test(was) && replacement === replacement.toLowerCase();
  let k = 0;
  return was.replace(/\S/gu, () => (caps ? put[k++].toUpperCase() : put[k++]));
}
export function cased(replacement, was, query = '') {
  // (not when the words looked for were typed spaced out themselves)
  const comb = /^\S(\s\S)+$/.test(query.trim()) ? null : combed(was, replacement);
  if (comb) return comb;
  return marked(casedOnly(replacement, was, query), was, query);
}
function casedOnly(replacement, was, query = '') {
  // A number typed plain takes the thousands of the one it replaces:
  // "1250" → "1300" makes "1,250.00" "1,300.00" (and "1'250" "1'300")
  // (its decimals after it, if it has them: "12000.00" → "12,000.00")
  const sep = /^\d{1,3}([,'’\u00a0\u2009\u202f])\d{3}(?:\1\d{3})*(?:[.,]\d+)?$/.exec(was);
  const num = sep && /^(\d{4,})([.,]\d+)?$/.exec(replacement);
  if (num && !(num[2] && num[2][0] === sep[1])) return num[1].replace(/\B(?=(\d{3})+$)/g, sep[1]) + (num[2] || '');
  // A name typed with its capitals, put where the old one stands all in
  // capitals — a CV's heading, "OLIVIA CARTER" found by "Olivia Carter" —
  // goes in in capitals: six letters of capitals at least (not an
  // acronym; one word will do — "MR JUSTICE SMITH" found by "Justice" came
  // out "MR Jutsice SMITH"), the words looked for not typed in capitals
  // themselves (that asks for the case to change), and the new ones in
  // ordinary case (a capital only where a word starts: not "iPhone").
  if (replacement && query && replacement !== replacement.toUpperCase() && query !== query.toUpperCase()) {
    const l = was.match(/\p{L}/gu) || [];
    // (two letters will do where the words looked for were typed with
    // small letters in them: "Ltd" → "Limited" finds "LTD", "Mr" → "Dr"
    // "MR SMITH" — the page's capitals are its own, not an acronym typed)
    const caps = l.length >= (/\p{Ll}/u.test(query) ? 2 : 6) && l.every(ch => ch !== ch.toLowerCase() || ch === ch.toUpperCase()) && l.some(ch => ch !== ch.toLowerCase()) ;
    const plain = replacement.split(/[^\p{L}\p{N}]+/u).filter(Boolean).every(w => w.slice(1) === w.slice(1).toLowerCase());
    if (caps && plain && replacement !== replacement.toLowerCase()) return replacement.toUpperCase();
  }
  // Both typed all in capitals — "LEEDS" → "MANCHESTER", copied from a
  // dateline — where the words found aren't ("Leeds", in the sentences
  // after it): the new ones take the case of what they replace, as words
  // typed small do. Every "Leeds" on the page came out "MANCHESTER".
  // (three letters and more each: not "UK" → "EU")
  const shout = (t) => { const l = t.match(/\p{L}/gu) || []; return l.length >= 3 && l.every(ch => ch === ch.toUpperCase()) && l.some(ch => ch !== ch.toLowerCase()); };
  if (replacement && query && shout(replacement) && shout(query) && (was.match(/\p{L}/gu) || []).some(ch => ch !== ch.toUpperCase())) return cased(replacement.toLowerCase(), was, '');
  // Both typed in ordinary case — "Harbour" → "Harbor", a capital only
  // where a word starts — where the words found stand all in small
  // letters (inside an email or a web address, a common noun in a
  // sentence): the new ones go in small too. "bulletin@oldharbour.example"
  // came out "bulletin@oldHarbor.example".
  if (replacement && query && replacement !== replacement.toLowerCase() && query !== query.toLowerCase()) {
    const titledAll = (t) => t.split(/[^\p{L}\p{N}]+/u).filter(Boolean).every(w => w.slice(1) === w.slice(1).toLowerCase());
    const l = was.match(/\p{L}/gu) || [];
    if (titledAll(replacement) && titledAll(query) && l.length >= 3 && l.every(ch => ch === ch.toLowerCase())) return replacement.toLowerCase();
  }
  if (!replacement || replacement !== replacement.toLowerCase() || replacement === replacement.toUpperCase()) return replacement;
  const letters = was.match(/\p{L}/gu) || [];
  if (!letters.length) return replacement;
  const upper = letters.filter(ch => ch !== ch.toLowerCase()).length;
  if (letters.length >= 2 && upper === letters.length) return replacement.toUpperCase();
  // (a word's first letter, when the word starts with it: "2nd" isn't "2Nd")
  if (letters[0] !== letters[0].toLowerCase() && upper === 1) return replacement.replace(/^([^\p{L}\p{N}]*)(\p{L})/u, (m, pre, ch) => pre + ch.toUpperCase());
  // (each word with its capital: "Queen Street" → "King Avenue")
  const words = was.split(/\s+/).filter(w => /\p{L}/u.test(w));
  const titled = (w) => { const l = w.match(/\p{L}/gu); return l[0] !== l[0].toLowerCase() && l.slice(1).every(ch => ch === ch.toLowerCase()); };
  if (words.length >= 2 && words.every(titled)) return replacement.replace(/(^|\s)([^\p{L}\p{N}]*)(\p{L})/gu, (m, sp, pre, ch) => sp + pre + ch.toUpperCase());
  return replacement;
}

// `text` with every match of `query` swapped for `replacement`
export function replaceIn(text, query, replacement, opts) {
  const hits = findIn(text, query, opts);
  if (!hits.length) return text;
  let out = '';
  let at = 0;
  for (const [a, b] of hits) {
    const put = cased(replacement, text.slice(a, b), query);
    out += text.slice(at, a) + put;
    at = b;
    // (a word taken out leaves one space where it stood, not two — nor one
    // at the line's start: "runs down  page", " first column")
    if (!put && /^[ \u00a0]/.test(text.slice(b)) && (!out || /[ \u00a0]$/.test(out))) at = b + 1;
  }
  return out + text.slice(at);
}

// A word the page broke with a hyphen at a line's end ("… the infor-" /
// "mation architecture"): found whole ("information"), alone or in a
// phrase, and replaced across the two lines — what replaces it goes where
// the word began, the hyphen gone. A hyphen of the word's own ("state-" /
// "of-the-art") is kept in the comparing.
export const BREAK = /\p{L}[-‐\u00ad]$/u;
export const SPLIT = /[\p{L}\p{N}]\/$/u;
function brokenWord(a, b, query, replacement, opts) {
  const head = a.trimEnd();
  const tail = b.trimStart();
  // (or one broken after a slash, nothing added: a unit in a narrow cell,
  // "mL/min/" / "1.73m²", a path, a web address)
  const slash = SPLIT.test(head) && /^[\p{L}\p{N}]/u.test(tail);
  if (!slash && (!BREAK.test(head) || !/^\p{L}/u.test(tail))) return null;
  for (const start of slash ? [head] : [head.slice(0, -1), head]) {
    const joined = start + tail;
    const cut = start.length;
    const hit = findIn(joined, query, opts).find(([s, e]) => s < cut && e > cut);
    if (!hit) continue;
    const [s, e] = hit;
    const was = joined.slice(s, e);
    const words = (t) => t.trim().split(/\s+/).filter(Boolean);
    const onFirst = words(joined.slice(s, cut)).length;
    const put = words(cased(replacement, was, query));
    const shared = put.length === words(was).length && onFirst > 0 && onFirst < put.length;
    const first = shared ? put.slice(0, onFirst).join(' ') : put.join(' ');
    const second = shared ? put.slice(onFirst).join(' ') : '';
    const rest = joined.slice(e);
    return {
      a: (joined.slice(0, s) + first).trimEnd(),
      b: (second + (second && rest && !/^[\s.,;:!?)\]]/.test(rest) ? ' ' : '') + rest).trimStart(),
    };
  }
  return null;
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
  if (!hit) return brokenWord(a, b, query, replacement, opts);
  const [s, e] = hit;
  const was = joined.slice(s, e);
  const words = (t) => t.trim().split(/\s+/).filter(Boolean);
  const onFirst = words(joined.slice(s, a.length)).length;
  const put = words(cased(replacement, was, query));
  const total = words(was).length;
  // (not as many words: each line takes its part of the new ones by its
  // part of the old — "Report date: 21 March" / "2024", flush right, given
  // "Thursday 21 March 2024" had it all on the first line, narrowed into
  // the title beside it, and the second line empty)
  const n = put.length === total ? onFirst
    : onFirst > 0 && onFirst < total && put.length >= 2 ? Math.min(put.length - 1, Math.max(1, Math.round(put.length * onFirst / total))) : put.length;
  const shared = n > 0 && n < put.length;
  const first = shared ? put.slice(0, n).join(' ') : put.join(' ');
  const second = shared ? put.slice(n).join(' ') : '';
  let rest = b.slice(e - a.length - 1);
  // (all of it on the first line: the comma or full stop the second line
  // is left starting with goes after the new words — "…go to John" /
  // "Smith, who handled…" → "…go to Dr. Jane O'Neil" / ", who handled…")
  let tail = '';
  if (!second) {
    // (or the rest of a word the phrase ended inside — "the very" found
    // in "the" / "veryir words": "ir" goes up with it, "their", not
    // "the" / "ir words")
    const mark = rest.match(/^[\p{L}\p{N}]/u) && e - a.length - 1 > 0 && /[\p{L}\p{N}]/u.test(b[e - a.length - 2] || '') ? rest.match(/^\S+/) : rest.match(/^[.,;:!?)\]’”'"]+/);
    if (mark) { tail = mark[0]; rest = rest.slice(tail.length); }
  }
  return {
    a: (a.slice(0, s) + first).trimEnd() + tail,
    b: (second + (second && rest && !/^[\s.,;:!?)\]]/.test(rest) ? ' ' : '') + rest).trimStart(),
  };
}

// A phrase that runs along one row over several pieces — a sentence's
// plain words and its bold ones ("due within" + "thirty days"), a table's
// label and its value ("Total" + "11,345.49"): pdf.js gives each font, and
// each cell, as a piece of its own. `parts` are the pieces' words, left to
// right; `seps` what lies between each two (a space, or nothing where one
// starts as the other ends). `alongHits`: the [first, last] pieces of
// each place the phrase crosses from one piece into another.
function along(parts, seps) {
  let joined = '';
  const starts = [];
  parts.forEach((t, i) => {
    if (i) joined += seps?.[i - 1] ?? ' ';
    starts.push(joined.length);
    joined += t;
  });
  const pieceOf = (pos) => { let k = 0; while (k + 1 < starts.length && starts[k + 1] <= pos) k++; return k; };
  return { joined, starts, pieceOf };
}
export function alongHits(parts, query, opts, seps) {
  const { joined, pieceOf } = along(parts, seps);
  return findIn(joined, query, opts).map(([s, e]) => [pieceOf(s), pieceOf(e - 1)]).filter(([i, j]) => i !== j);
}
// A phrase that runs down three lines or more — a table cell's wrapped
// comment, a narrow column: "check her spelling of" / "longer words before"
// / "handing work in." — starting in the first of `lines` (their words,
// top to bottom): the lines it's on with it replaced, or null. The
// replacement is shared out as the phrase was, each line taking its part
// of the new words by its part of the old ones (as many words: each line
// keeps its count), so the lines stay about as long as they were.
export function replaceDown(lines, query, replacement, opts) {
  if (!lines || lines.length < 3) return null;
  const { joined, starts, pieceOf } = along(lines);
  const hit = findIn(joined, query, opts).find(([s, e]) => pieceOf(s) === 0 && pieceOf(e - 1) >= 2);
  if (!hit) return null;
  const [s, e] = hit;
  const j = pieceOf(e - 1);
  const words = (t) => t.trim().split(/\s+/).filter(Boolean);
  const counts = [];
  for (let k = 0; k <= j; k++) counts.push(words(joined.slice(Math.max(s, starts[k]), Math.min(e, starts[k] + lines[k].length))).length);
  const total = counts.reduce((a, b) => a + b, 0) || 1;
  const put = words(cased(replacement, joined.slice(s, e), query));
  const share = [];
  let given = 0;
  let seen = 0;
  counts.forEach((c, k) => {
    seen += c;
    const upto = Math.max(given, k === j ? put.length : Math.round(put.length * seen / total));
    share.push(put.slice(given, upto));
    given = upto;
  });
  // (fewer new words than lines: they fill the lines from the top, so no
  // empty line is left over words)
  const full = share.filter(w => w.length);
  if (full.length < share.length) share.forEach((_, k) => { share[k] = full[k] || []; });
  let rest = joined.slice(e, starts[j] + lines[j].length);
  // (the comma or full stop after the phrase goes with its last words)
  let last = j;
  while (last > 0 && !share[last].length) last--;
  let tail = '';
  if (!share[j].length) {
    const mark = rest.match(/^[.,;:!?)\]’”'"]+/);
    if (mark) { tail = mark[0]; rest = rest.slice(tail.length); }
  }
  const out = [];
  for (let k = 0; k <= j; k++) {
    const mine = share[k].join(' ') + (k === last ? tail : '');
    if (k === 0) out.push((lines[0].slice(0, s) + share[0].join(' ')).trimEnd() + (last === 0 ? tail : ''));
    else if (k === j) out.push((mine + (mine && rest && !/^[\s.,;:!?)\]]/.test(rest) ? ' ' : '') + rest).trimStart());
    else out.push(mine);
  }
  return { lines: out };
}
// The first such place replaced: the pieces' words after it (null when
// there's none). The replacement is shared out as the phrase was when it
// has as many words (each piece keeps its count: "due within" + "thirty
// days" → "expected in" + "sixty days", the bold words still bold); else
// it all goes in the first piece and the rest give up their part.
export function replaceAlong(parts, query, replacement, opts, seps) {
  const { joined, starts, pieceOf } = along(parts, seps);
  const hit = findIn(joined, query, opts).find(([s, e]) => pieceOf(s) !== pieceOf(e - 1));
  if (!hit) return null;
  const [s, e] = hit;
  const i = pieceOf(s);
  const j = pieceOf(e - 1);
  const words = (t) => t.trim().split(/\s+/).filter(Boolean);
  const counts = [];
  for (let k = i; k <= j; k++) counts.push(words(joined.slice(Math.max(s, starts[k]), Math.min(e, starts[k] + parts[k].length))).length);
  // (comb boxes over several pieces — a letter a piece, or "B S 8" +
  // "1 A B": each new letter in the place of an old one. All in the
  // first piece, a date's eight figures stood tiny in its first box.)
  const comb = combed(joined.slice(s, e), replacement);
  if (comb) {
    const res = parts.slice();
    for (let k = i; k <= j; k++) {
      const a = Math.max(s, starts[k]);
      const b = Math.min(e, starts[k] + parts[k].length);
      res[k] = parts[k].slice(0, a - starts[k]) + comb.slice(a - s, b - s) + parts[k].slice(b - starts[k]);
    }
    return { parts: res, from: i, to: j };
  }
  const put = words(cased(replacement, joined.slice(s, e), query));
  const shared = put.length === counts.reduce((a, b) => a + b, 0) && counts.every(c => c > 0);
  // Two rows (`wrapAt`: the lower row's first piece) and not as many new
  // words: each row takes its part of them by its part of the old ones,
  // the upper in its first piece of the phrase, the lower in its own
  // first — "at two" / "o'clock" given six words had them all on the
  // upper row, set tiny and off the card.
  // (or a raised mark the phrase runs over — `markAt`: the piece after a
  // footnote's number, which stays after the word it followed: "three
  // places.¹ The repairs" given "four places. All of the repairs" had
  // them all before the mark)
  const lower = opts?.wrapAt ?? (opts?.markAt || []).find(m => m > i && m <= j);
  let split = 0;
  if (!shared && lower > i && lower <= j && put.length >= 2) {
    const upper = counts.slice(0, lower - i).reduce((a, b) => a + b, 0);
    const total = counts.reduce((a, b) => a + b, 0);
    if (upper > 0 && upper < total) {
      split = Math.min(put.length - 1, Math.max(1, Math.round(put.length * upper / total)));
      // (where the old words before it end a sentence or a clause, the
      // new ones part at the same mark, the nearest such)
      const end = (words(joined.slice(s, e))[upper - 1] || '').slice(-1);
      if (/[.,;:!?)”’"]/.test(end)) {
        const near = (ok) => put.map((w, k) => (k < put.length - 1 && ok(w) ? k + 1 : 0)).filter(Boolean).sort((x, y) => Math.abs(x - split) - Math.abs(y - split))[0];
        // (or at another mark, when the new words haven't that one)
        const at = near(w => w.endsWith(end)) || near(w => /[.,;:!?]$/.test(w));
        if (at) split = at;
      }
    }
  }
  const out = parts.slice();
  // Two pieces that meet inside a word — small capitals' big first letter
  // and the smaller ones after it ("T" + "HE"), "1" + "st": the first
  // keeps as many letters as it had, the rest go in the second. Shared
  // out by words, "The" → "the very" came out "THE" + "VERY", no space
  // between and the big letters three long; "1st" → "2nd" lost its
  // raised letters.
  // (pieces of two sizes: of one size it's a word in two looks, and goes
  // whole into the first)
  const sized = opts?.sizes && Math.abs(opts.sizes[i] - opts.sizes[j]) > 0.1 * Math.max(opts.sizes[i], opts.sizes[j]);
  if (sized && j === i + 1 && seps?.[i] === '' && starts[j] > s && /\S$/.test(joined.slice(s, starts[j])) && /^\S/.test(joined.slice(starts[j], e))) {
    const all = put.join(' ');
    const n = starts[j] - s;
    if ([...all].length > n) {
      const chars = [...all];
      // (each in the case of the piece it goes in: small capitals'
      // second piece is capitals — "Summary" → "Outline" typed with its
      // capital came out "O" + "utline")
      const caps = (t) => /\p{Lu}/u.test(t) && !/\p{Ll}/u.test(t);
      const tail = chars.slice(n).join('');
      out[i] = parts[i].slice(0, s - starts[i]) + chars.slice(0, n).join('');
      out[j] = (caps(joined.slice(starts[j], e)) ? tail.toUpperCase() : tail) + parts[j].slice(e - starts[j]);
      return { parts: out, from: i, to: j };
    }
  }
  // Words and figures in pieces of their own — a label and its value, a
  // table row's cells ("Coefficient of" / "performance" + "4.62") — and
  // not as many new words: the new figures go where the old ones stood
  // and the new words where the words did, when they come in the same
  // order (runs of words and of figures, piece group by piece group).
  // All in the first piece, "5.10" stood in the label's cell and the
  // value's was left empty.
  let kinds = null;
  if (!shared && !split && j > i) {
    const fig = (w) => /^[^\p{L}]*\d[^\p{L}]*$/u.test(w);
    const kindOf = (ws) => (ws.length && ws.every(fig) ? 'f' : ws.length && !ws.some(fig) ? 'w' : '');
    const olds = [];
    for (let k = i; k <= j; k++) olds.push(kindOf(words(joined.slice(Math.max(s, starts[k]), Math.min(e, starts[k] + parts[k].length)))));
    const groups = [];
    olds.forEach((kind, n) => { const g = groups[groups.length - 1]; if (g && g.kind === kind) g.at.push(n); else groups.push({ kind, at: [n] }); });
    const runs = [];
    put.forEach((w) => { const kind = fig(w) ? 'f' : 'w'; const r = runs[runs.length - 1]; if (r && r.kind === kind) r.words.push(w); else runs.push({ kind, words: [w] }); });
    if (olds.every(Boolean) && groups.length > 1 && groups.length === runs.length && groups.every((g, n) => g.kind === runs[n].kind)) {
      kinds = olds.map(() => '');
      groups.forEach((g, n) => {
        const ws = runs[n].words.slice();
        const total = g.at.reduce((sum, at) => sum + counts[at], 0);
        let left = total;
        g.at.forEach((at, m) => {
          const take = m === g.at.length - 1 ? ws.length : Math.min(ws.length - (g.at.length - 1 - m), Math.max(1, Math.round(ws.length * counts[at] / left)));
          left -= counts[at];
          kinds[at] = ws.splice(0, Math.max(0, take)).join(' ');
        });
      });
    }
  }
  for (let k = i; k <= j; k++) {
    const head = k === i ? parts[k].slice(0, s - starts[k]) : '';
    const tail = k === j ? parts[k].slice(e - starts[k]) : '';
    const mid = kinds ? kinds[k - i] : shared ? put.splice(0, counts[k - i]).join(' ') : split ? (k === i ? put.slice(0, split).join(' ') : k === lower ? put.slice(split).join(' ') : '') : k === i ? put.join(' ') : '';
    // (a piece that starts right where the one before ends — the O of
    // "H2O" — keeps the space its own words began with: there's none
    // between the pieces, and "CO2" met the "and" after it)
    const tight = k > i && seps?.[k - 1] === '';
    out[k] = mid ? head + mid + tail : (head.trimEnd() + (head.trim() && tail.trim() && !/^[\s.,;:!?)\]]/.test(tail) ? ' ' : '') + (tight && !head ? tail : tail.trimStart()));
    if (k === i && !tail) out[k] = out[k].trimEnd();
  }
  // (all of it in the first piece: the full stop or comma the last piece is
  // left starting with goes after it — a space apart from it on the page,
  // "1st March." → "2nd April" read "2nd April .")
  if (!shared && !split && !kinds && j > i && seps?.[j - 1] !== '') {
    const m = /^[.,;:!?)\]%»”’]+/.exec(out[j]);
    if (m && out[i].trim()) {
      out[i] += m[0];
      out[j] = out[j].slice(m[0].length).trimStart();
    }
  }
  return { parts: out, from: i, to: j };
}
