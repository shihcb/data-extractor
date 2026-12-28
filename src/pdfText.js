// Taking a PDF's own words out of a page, so a change really replaces them.
//
// Covering old words with a patch leaves them in the file (copy, search and
// screen readers still find them) and hides whatever was drawn behind them
// (a shaded row, a rule). Here the page's drawing commands are followed
// (where each run of text starts and ends, from its font's widths) and every
// run that lies wholly inside a changed line is taken out, leaving a blank
// move of the same length so the text after it stays put. A run that only
// partly overlaps, or whose width can't be known, is left alone, and the
// caller falls back to the patch for that line.

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);

// The page's commands: [{ op, args, start, end }] (bytes start..end are the
// command with its operands). Inline images are skipped over whole.
export function parseContent(bytes) {
  const ops = [];
  const n = bytes.length;
  let i = 0;
  let args = [];
  const stack = []; // open arrays / dicts
  let start = -1;
  const push = (v) => {
    if (stack.length) stack[stack.length - 1].push(v);
    else args.push(v);
  };
  const keyword = (from) => {
    let j = from;
    while (j < n && !WS.has(bytes[j]) && !DELIM.has(bytes[j])) j++;
    return [String.fromCharCode(...bytes.subarray(from, j)), j];
  };
  while (i < n) {
    const c = bytes[i];
    if (WS.has(c)) { i++; continue; }
    if (c === 37) { // % comment
      while (i < n && bytes[i] !== 10 && bytes[i] !== 13) i++;
      continue;
    }
    if (start < 0) start = i;
    if (c === 40) { // ( literal string )
      const out = [];
      let depth = 1;
      i++;
      while (i < n && depth) {
        const b = bytes[i];
        if (b === 92) { // backslash
          const e = bytes[i + 1];
          const map = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12, 40: 40, 41: 41, 92: 92 };
          if (e in map) { out.push(map[e]); i += 2; } else if (e >= 48 && e <= 55) {
            let v = 0;
            let k = 0;
            i++;
            while (k < 3 && bytes[i] >= 48 && bytes[i] <= 55) { v = v * 8 + bytes[i] - 48; i++; k++; }
            out.push(v & 255);
          } else if (e === 13 || e === 10) {
            i += 2;
            if (e === 13 && bytes[i] === 10) i++;
          } else { i += 2; if (e !== undefined) out.push(e); }
          continue;
        }
        if (b === 40) depth++;
        if (b === 41) { depth--; if (!depth) { i++; break; } }
        out.push(b);
        i++;
      }
      push({ str: Uint8Array.from(out) });
      continue;
    }
    if (c === 60 && bytes[i + 1] === 60) { stack.push([]); i += 2; continue; } // <<
    if (c === 62 && bytes[i + 1] === 62) { const d = stack.pop(); if (d) push({ dict: d }); i += 2; continue; } // >>
    if (c === 60) { // <hex string>
      let hex = '';
      i++;
      while (i < n && bytes[i] !== 62) { if (!WS.has(bytes[i])) hex += String.fromCharCode(bytes[i]); i++; }
      i++;
      if (hex.length % 2) hex += '0';
      const out = new Uint8Array(hex.length / 2);
      for (let k = 0; k < out.length; k++) out[k] = parseInt(hex.substr(k * 2, 2), 16) || 0;
      push({ str: out });
      continue;
    }
    if (c === 91) { stack.push([]); i++; continue; } // [
    if (c === 93) { const a = stack.pop(); if (a) push(a); i++; continue; } // ]
    if (c === 123 || c === 125) { i++; continue; }
    if (c === 47) { // /Name
      const [name, j] = keyword(i + 1);
      push({ name });
      i = j;
      continue;
    }
    const [word, j] = keyword(i);
    if (!word) { i++; continue; }
    i = j;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) { push(Number(word)); continue; }
    if (word === 'true' || word === 'false' || word === 'null') { push(word === 'null' ? null : word === 'true'); continue; }
    if (stack.length) { push({ name: word }); continue; } // stray word in an array
    if (word === 'BI') {
      // Inline image: its data runs to "EI" between white space
      let k = i;
      while (k < n && !(WS.has(bytes[k - 1]) && bytes[k] === 73 && bytes[k + 1] === 68 && (k + 2 >= n || WS.has(bytes[k + 2])))) k++;
      k += 3;
      while (k < n && !(WS.has(bytes[k - 1]) && bytes[k] === 69 && bytes[k + 1] === 73 && (k + 2 >= n || WS.has(bytes[k + 2]) || DELIM.has(bytes[k + 2])))) k++;
      i = Math.min(n, k + 2);
      ops.push({ op: 'BI', args: [], start, end: i });
    } else {
      ops.push({ op: word, args, start, end: i });
    }
    args = [];
    start = -1;
  }
  return ops;
}

// Row-vector matrices, as PDF writes them: p' = p × m
const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
const apply = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];

// A font's widths (in 1/1000 of its size), per character code, and how many
// bytes each code takes — or null when they can't be known for sure.
function metricsOf(lib, context, fontDict) {
  const { PDFName, PDFArray, PDFNumber } = lib;
  const get = (d, k) => (d ? context.lookup(d.get(PDFName.of(k))) : undefined);
  // (which of its codes is the space, by the font's own letter map — a
  // word processor's subset numbers its letters as they come, the space 6
  // or 3: a run is judged by its words, the spaces at its ends left out)
  const spaceCode = () => {
    try {
      const tu = get(fontDict, 'ToUnicode');
      const text = tu && lib.decodePDFRawStream ? Array.from(lib.decodePDFRawStream(tu).decode(), b => String.fromCharCode(b)).join('') : '';
      if (!text) return null;
      const one = /<([0-9a-fA-F]{2,4})>\s*<0020>/.exec(text.replace(/beginbfrange[\s\S]*?endbfrange/g, ''));
      if (one) return parseInt(one[1], 16);
      for (const m of text.matchAll(/<([0-9a-fA-F]{2,4})>\s*<([0-9a-fA-F]{2,4})>\s*<([0-9a-fA-F]{4})>/g)) {
        const a0 = parseInt(m[1], 16);
        const b0 = parseInt(m[2], 16);
        const u0 = parseInt(m[3], 16);
        if (u0 <= 32 && 32 - u0 <= b0 - a0) return a0 + 32 - u0;
      }
    } catch { /* (not known) */ }
    return null;
  };
  const num = (v) => (v instanceof PDFNumber ? v.asNumber() : undefined);
  const subtype = get(fontDict, 'Subtype')?.toString();
  if (subtype === '/Type0') {
    const enc = get(fontDict, 'Encoding')?.toString();
    // (vertical writing, Identity-V, moves down its column: not measured here)
    if (enc !== '/Identity-H') return null;
    const desc = get(fontDict, 'DescendantFonts');
    const cid = desc instanceof PDFArray ? context.lookup(desc.get(0)) : null;
    if (!cid) return null;
    const dw = num(get(cid, 'DW')) ?? 1000;
    const widths = new Map();
    const w = get(cid, 'W');
    if (w instanceof PDFArray) {
      const a = w.asArray().map(v => context.lookup(v));
      for (let k = 0; k < a.length;) {
        const first = num(a[k]);
        const next = a[k + 1];
        if (next instanceof PDFArray) {
          next.asArray().forEach((v, m) => widths.set(first + m, num(context.lookup(v)) ?? dw));
          k += 2;
        } else {
          const last = num(next);
          const width = num(a[k + 2]);
          for (let c = first; c <= last; c++) widths.set(c, width);
          k += 3;
        }
      }
    }
    const space = spaceCode();
    return { bytes: 2, width: (code) => widths.get(code) ?? dw, space };
  }
  if (subtype === '/Type3') return null; // its own glyph space
  const widthsArr = get(fontDict, 'Widths');
  // A standard font: its widths aren't in the file, but they're known
  if (!(widthsArr instanceof PDFArray)) return standardMetrics(lib, context, fontDict);
  const first = num(get(fontDict, 'FirstChar')) ?? 0;
  const list = widthsArr.asArray().map(v => num(context.lookup(v)) ?? 0);
  const missing = num(get(get(fontDict, 'FontDescriptor'), 'MissingWidth')) ?? 0;
  return { bytes: 1, width: (code) => (code >= first && code < first + list.length ? list[code - first] : missing), space: spaceCode() };
}

// The 14 standard fonts' widths (pdf-lib's copies of Adobe's metrics), for
// a font that names one and leaves its widths out (pdf-lib's own
// StandardFonts, ReportLab…): only WinAnsiEncoding, by far the usual one,
// and none with Differences; a code outside it is unknown (null).
const STANDARD = {
  Arial: 'Helvetica', ArialMT: 'Helvetica', 'Arial-BoldMT': 'Helvetica-Bold', 'Arial-ItalicMT': 'Helvetica-Oblique',
  'Arial-BoldItalicMT': 'Helvetica-BoldOblique', 'Arial,Bold': 'Helvetica-Bold', 'Arial,Italic': 'Helvetica-Oblique',
  'Arial,BoldItalic': 'Helvetica-BoldOblique', 'Helvetica-Italic': 'Helvetica-Oblique', 'Helvetica-BoldItalic': 'Helvetica-BoldOblique',
  TimesNewRoman: 'Times-Roman', TimesNewRomanPSMT: 'Times-Roman', 'TimesNewRoman,Bold': 'Times-Bold',
  'TimesNewRomanPS-BoldMT': 'Times-Bold', 'TimesNewRoman,Italic': 'Times-Italic', 'TimesNewRomanPS-ItalicMT': 'Times-Italic',
  'TimesNewRoman,BoldItalic': 'Times-BoldItalic', 'TimesNewRomanPS-BoldItalicMT': 'Times-BoldItalic',
  CourierNew: 'Courier', CourierNewPSMT: 'Courier', 'CourierNew,Bold': 'Courier-Bold', 'CourierNewPS-BoldMT': 'Courier-Bold',
  'Courier-Italic': 'Courier-Oblique', 'Courier-BoldItalic': 'Courier-BoldOblique',
};
const LATIN = new Set(['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique', 'Helvetica', 'Helvetica-Bold',
  'Helvetica-Oblique', 'Helvetica-BoldOblique', 'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic']);
let winAnsiNames = null; // code → glyph name
function standardMetrics(lib, context, fontDict) {
  const { PDFName, PDFDict } = lib;
  const get = (d, k) => (d ? context.lookup(d.get(PDFName.of(k))) : undefined);
  const base = get(fontDict, 'BaseFont')?.decodeText?.() ?? get(fontDict, 'BaseFont')?.toString().slice(1);
  if (!base) return null;
  const plain = base.replace(/^[A-Z]{6}\+/, '');
  const name = STANDARD[plain] || plain;
  // (the two symbol fonts, in their own encodings: an arrow from one in
  // the middle of a line — "LHR → EDI" — left everything after it
  // unplaced, so the words after it stayed in the file under their patch)
  if ((name === 'ZapfDingbats' || name === 'Symbol') && lib.standardFonts && !(get(fontDict, 'Encoding') instanceof PDFDict)) {
    const { Font, Encodings } = lib.standardFonts;
    const names = new Map();
    Object.values(Encodings[name].unicodeMappings).forEach(([code, glyph]) => { if (!names.has(code)) names.set(code, glyph); });
    const font = Font.load(name);
    return { bytes: 1, width: (code) => { const g = names.get(code); return g ? font.getWidthOfGlyph(g) ?? null : null; } };
  }
  if (!LATIN.has(name)) return null;
  let enc = get(fontDict, 'Encoding');
  if (enc instanceof PDFDict) {
    if (enc.get(PDFName.of('Differences'))) return null;
    enc = get(enc, 'BaseEncoding');
  }
  if (enc?.toString() !== '/WinAnsiEncoding' || !lib.standardFonts) return null;
  const { Font, Encodings } = lib.standardFonts;
  if (!winAnsiNames) {
    winAnsiNames = new Map();
    Object.values(Encodings.WinAnsi.unicodeMappings).forEach(([code, glyph]) => { if (!winAnsiNames.has(code)) winAnsiNames.set(code, glyph); });
  }
  const font = Font.load(name);
  return { bytes: 1, width: (code) => { const g = winAnsiNames.get(code); return g ? font.getWidthOfGlyph(g) ?? null : null; } };
}

const fmt = (v) => (Math.abs(v) < 1e-6 ? '0' : String(Math.round(v * 1000) / 1000));

// Takes the words inside `boxes` out of page `page` (a pdf-lib page). A box:
// { id, x, y, angle, width, size, ascent, descent } in the PDF's units, its
// baseline starting at x, y. Returns the ids whose words all came out
// (nothing else of theirs is left on the page); the rest need a patch.
export function removeText(lib, page, boxes) {
  const { PDFName, PDFArray, PDFDict, PDFRawStream, decodePDFRawStream } = lib;
  const clean = new Set();
  if (!boxes.length) return clean;
  const context = page.doc.context;
  const node = page.node;
  const contents = context.lookup(node.get(PDFName.of('Contents')));
  const streams = contents instanceof PDFArray ? contents.asArray().map(r => context.lookup(r)) : [contents];
  if (!streams.length || streams.some(s => !(s instanceof PDFRawStream))) return clean;
  const parts = streams.map(s => decodePDFRawStream(s).decode());
  const total = parts.reduce((t, p) => t + p.length + 1, 0);
  const bytes = new Uint8Array(total);
  let at = 0;
  parts.forEach((p) => { bytes.set(p, at); at += p.length; bytes[at++] = 10; });

  const resources = node.Resources();
  // (the fonts of whatever is being gone through: the page's, or a form's)
  let fontsDict = resources ? context.lookup(resources.get(PDFName.of('Font'))) : null;
  let metrics = new Map();
  const metricsFor = (name) => {
    if (!metrics.has(name)) {
      const ref = fontsDict instanceof PDFDict ? fontsDict.get(PDFName.of(name)) : null;
      const dict = ref ? context.lookup(ref) : null;
      let m = null;
      try { m = dict ? metricsOf(lib, context, dict) : null; } catch { m = null; }
      metrics.set(name, m);
    }
    return metrics.get(name);
  };

  // Each box's own frame: how far along its baseline, and how far up from it
  const frames = boxes.map((b) => {
    const cos = Math.cos(b.angle || 0);
    const sin = Math.sin(b.angle || 0);
    const tol = b.size * 0.35;
    return {
      b,
      local: (p) => { const dx = p[0] - b.x; const dy = p[1] - b.y; return [dx * cos + dy * sin, -dx * sin + dy * cos]; },
      // A run's ends sit on its baseline: on this line's own, not just within
      // its height (the line above's baseline can be that close)
      inside: ([along, up]) => along >= -tol && along <= b.width + tol && Math.abs(up) <= b.size * 0.3,
      // How much of its baseline the taken-out runs cover, and whether any
      // run of text there had to stay
      covered: [],
      kept: false,
    };
  });

  let ctm = [1, 0, 0, 1, 0, 0];
  let ts = { Tc: 0, Tw: 0, Th: 1, TL: 0, font: null, size: 0, rise: 0, Tr: 0 };
  // After a run whose width couldn't be known, where the next one starts
  // isn't known either (until the position is set again): nothing's cut then
  let lost = false;
  const saved = [];
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let cuts = []; // { start, end, text }
  let made = 0;

  const nextLine = (tx, ty) => { tlm = mul([1, 0, 0, 1, tx, ty], tlm); tm = tlm; lost = false; };

  // Follows one run of text; returns how far it moved (text space, already
  // times the horizontal scale), or null when its width can't be known
  const advanceOf = (parts) => {
    const m = metricsFor(ts.font);
    if (!m) return null;
    let tx = 0;
    for (const part of parts) {
      if (typeof part === 'number') { tx -= (part / 1000) * ts.size * ts.Th; continue; }
      if (!part || !part.str) continue;
      const s = part.str;
      for (let k = 0; k + m.bytes <= s.length; k += m.bytes) {
        const code = m.bytes === 2 ? (s[k] << 8) | s[k + 1] : s[k];
        const space = m.bytes === 1 && code === 32 ? ts.Tw : 0;
        const w = m.width(code);
        if (w == null) return null;
        tx += ((w / 1000) * ts.size + ts.Tc + space) * ts.Th;
      }
    }
    return tx;
  };

  // (how far a run's spaces at its start / end carry it: a one-byte font's)
  const spacesOf = (parts, atEnd) => {
    const m = metricsFor(ts.font);
    if (!m || (m.bytes !== 1 && m.bytes !== 2)) return 0;
    // (a two-byte font's — a word processor's: an author's name set after
    // three spaces in its run, "   John Smith", reached back past its line
    // and stayed in the file under its patch)
    if (m.bytes === 2 && m.space == null) return 0;
    const sp = m.bytes === 2 ? m.space : m.space ?? 32;
    const w = m.width(sp);
    if (w == null) return 0;
    const one = ((w / 1000) * ts.size + ts.Tc + (m.bytes === 1 && sp === 32 ? ts.Tw : 0)) * ts.Th;
    const count = (str) => (m.bytes === 2 ? str.length >> 1 : str.length);
    const at = (str, k) => (m.bytes === 2 ? (str[2 * k] << 8) | str[2 * k + 1] : str[k]);
    // (through a space set as a string of its own and the moves beside it
    // — a word processor's justified run, "[<space> -404 <of> …]": the
    // run "started" a space and a move before its line, and stayed in the
    // file under its patch — its words found twice after the next save)
    const list = atEnd ? [...parts].reverse() : parts;
    let total = 0;
    let words = false;
    let any = false;
    for (const part of list) {
      if (typeof part === 'number') { total -= (part / 1000) * ts.size * ts.Th; continue; }
      if (!part || !part.str || !part.str.length) continue;
      const len = count(part.str);
      let n = 0;
      while (n < len && at(part.str, atEnd ? len - 1 - n : n) === sp) n++;
      total += n * one;
      if (n) any = true;
      if (n < len) { words = true; break; }
    }
    return words && any ? total : 0;
  };
  // One run: taken out when it lies wholly inside a box
  const show = (o, parts, lead) => {
    const trm = mul(tm, ctm);
    const tx = advanceOf(parts);
    // (its words, not the spaces it starts or ends with: a justified
    // line's run ends in a space stretched past the line's end — "the
    // year before, and " — and was left in the file under its patch, the
    // old words found twice)
    const head = tx === null ? 0 : spacesOf(parts, false);
    const foot = tx === null ? 0 : spacesOf(parts, true);
    // (raised or lowered text — a superscript — sits off the baseline)
    const from = apply(trm, head, ts.rise);
    const hits = (p) => frames.filter(f => f.inside(f.local(p)));
    if (tx === null || lost) {
      hits(from).forEach((f) => { f.kept = true; });
      if (tx === null) lost = true;
      else tm = mul([1, 0, 0, 1, tx, 0], tm);
      return;
    }
    const to = apply(trm, tx - foot, ts.rise);
    tm = mul([1, 0, 0, 1, tx, 0], tm);
    // Only a run of the line's own size, starting and ending within it: a
    // short run just past its end (a bold "*", a footnote mark) is another
    // line's, however close
    const size = ts.size * Math.hypot(trm[2], trm[3]);
    const within = (f) => {
      const a = f.local(from)[0];
      const z = f.local(to)[0];
      const edge = f.b.size * 0.1;
      return Math.abs(size - f.b.size) <= f.b.size * 0.08 && Math.min(a, z) < f.b.width - edge && Math.max(a, z) > edge;
    };
    const both = hits(from).filter(f => f.inside(f.local(to)) && within(f));
    const hasText = parts.some(p => p && p.str && p.str.length);
    // A run that starts in one changed line and ends in another beside it
    // — the page set a time and the words after it in one go, and the
    // editor holds them as two pieces, both changed or moved: it comes
    // out too, when the lines it passes over (of its size, on its
    // baseline) leave no more than three ems between them. It stayed in
    // the file under the two patches: "11:00 – 11:30" and "Cof" were
    // still found there.
    if (!both.length && hasText && ts.size * ts.Th) {
      const sized = (f) => Math.abs(size - f.b.size) <= f.b.size * 0.08;
      const first = hits(from).filter(sized)[0];
      const last = hits(to).filter(sized)[0];
      if (first && last && first !== last) {
        const on = frames.filter(f => sized(f) && Math.abs(f.local(from)[1]) <= f.b.size * 0.3 && Math.abs((f.b.angle || 0) - (first.b.angle || 0)) < 0.01)
          .map(f => ({ f, x0: first.local([f.b.x, f.b.y])[0] })).sort((p, q) => p.x0 - q.x0);
        const i0 = on.findIndex(o => o.f === first);
        const i1 = on.findIndex(o => o.f === last);
        let joined = i0 >= 0 && i1 > i0;
        for (let k = i0; joined && k < i1; k++) joined = on[k + 1].x0 - (on[k].x0 + on[k].f.b.width) < 3 * size;
        if (joined) {
          for (let k = i0; k <= i1; k++) {
            const f = on[k].f;
            if (ts.Tr === 3 || ts.Tr === 7) f.kept = true;
            const a = f.local(from)[0];
            const z = f.local(to)[0];
            f.covered.push([Math.max(0, Math.min(a, z)), Math.min(f.b.width, Math.max(a, z))]);
          }
          cuts.push({ start: o.start, end: o.end, text: `${lead}[${fmt((-tx * 1000) / (ts.size * ts.Th))}] TJ` });
          return;
        }
      }
    }
    if (!both.length || !hasText || !(ts.size * ts.Th)) {
      // A run reaching into a box from outside it stays: that box needs a patch
      frames.forEach((f) => {
        const a = f.local(from);
        const z = f.local(to);
        const lo = Math.min(a[0], z[0]);
        const hi = Math.max(a[0], z[0]);
        const up = (a[1] + z[1]) / 2;
        if (hasText && hi > f.b.size * 0.15 && lo < f.b.width - f.b.size * 0.15 && up > f.b.descent * f.b.size && up < f.b.ascent * f.b.size) f.kept = true;
      });
      return;
    }
    const f = both[0];
    // Invisible words (a searchable scan's, laid over the page's picture):
    // cut so search finds only the new ones, but the picture's words still
    // show, so the line keeps its patch
    if (ts.Tr === 3 || ts.Tr === 7) f.kept = true;
    const a = f.local(from)[0];
    const z = f.local(to)[0];
    f.covered.push([Math.min(a, z), Math.max(a, z)]);
    // A blank move of the same length keeps everything after it in place
    const move = `[${fmt((-tx * 1000) / (ts.size * ts.Th))}] TJ`;
    cuts.push({ start: o.start, end: o.end, text: `${lead}${move}` });
  };

  // One stream of commands with its cuts made
  const cutOut = (source, list) => {
    const enc = new TextEncoder();
    const out = [];
    let from = 0;
    list.sort((p, q) => p.start - q.start).forEach((c) => {
      out.push(source.subarray(from, c.start), enc.encode(` ${c.text} `));
      from = c.end;
    });
    out.push(source.subarray(from));
    const size = out.reduce((t, p) => t + p.length, 0);
    const joined = new Uint8Array(size);
    let k = 0;
    out.forEach((p) => { joined.set(p, k); k += p.length; });
    return joined;
  };

  // Words in a form (a stamp, a letterhead, a page wrapped whole in one:
  // commands of their own, drawn with `Do`) come out too — of a copy of the
  // form made for this one use, drawn in its place: the form itself may be
  // drawn elsewhere, on this page or another. Left in, the old words stayed
  // under their patch, and copy and search still found them.
  const form = (o, name, xobjects, depth) => {
    if (depth > 3 || !(xobjects instanceof PDFDict)) return;
    const ref = xobjects.get(PDFName.of(name));
    const xo = ref ? context.lookup(ref) : null;
    if (!(xo instanceof PDFRawStream) || xo.dict.get(PDFName.of('Subtype')) !== PDFName.of('Form')) return;
    let inner;
    try { inner = decodePDFRawStream(xo).decode(); } catch { return; }
    const mx = context.lookup(xo.dict.get(PDFName.of('Matrix')));
    const matrix = mx instanceof PDFArray && mx.size() === 6 ? mx.asArray().map(v => (typeof v?.asNumber === 'function' ? v.asNumber() : NaN)) : [1, 0, 0, 1, 0, 0];
    if (matrix.some(v => !Number.isFinite(v))) return;
    const res = context.lookup(xo.dict.get(PDFName.of('Resources')));
    const keep = { ctm, ts: { ...ts }, tm, tlm, lost, fontsDict, metrics, cuts };
    ctm = mul(matrix, ctm);
    if (res instanceof PDFDict) { fontsDict = context.lookup(res.get(PDFName.of('Font'))); metrics = new Map(); }
    cuts = [];
    try {
      walk(inner, res instanceof PDFDict ? context.lookup(res.get(PDFName.of('XObject'))) : xobjects, depth + 1);
    } catch {
      cuts = [];
    }
    const mine = cuts;
    ({ ctm, ts, tm, tlm, lost, fontsDict, metrics, cuts } = keep);
    if (!mine.length) return;
    const entries = {};
    xo.dict.entries().forEach(([k, v]) => {
      const key = k.asString().replace(/^\//, '');
      if (key !== 'Length' && key !== 'Filter' && key !== 'DecodeParms') entries[key] = v;
    });
    const copy = context.register(context.flateStream(cutOut(inner, mine), entries));
    const as = `${name}x${++made}`;
    xobjects.set(PDFName.of(as), copy);
    cuts.push({ start: o.start, end: o.end, text: `/${as} Do` });
  };

  function walk(source, xobjects, depth) {
  for (const o of parseContent(source)) {
    const a = o.args;
    switch (o.op) {
      case 'Do': if (a[0]?.name) form(o, a[0].name, xobjects, depth); break;
      case 'q': saved.push({ ctm, ts: { ...ts } }); break;
      case 'Q': { const s = saved.pop(); if (s) { ctm = s.ctm; ts = s.ts; } break; }
      case 'cm': if (a.length === 6 && a.every(v => typeof v === 'number')) ctm = mul(a, ctm); break;
      case 'BT': tm = [1, 0, 0, 1, 0, 0]; tlm = tm; lost = false; break;
      case 'Tf': ts.font = a[0]?.name ?? null; ts.size = typeof a[1] === 'number' ? a[1] : 0; break;
      case 'Tc': ts.Tc = a[0] || 0; break;
      case 'Tw': ts.Tw = a[0] || 0; break;
      case 'Tz': ts.Th = (a[0] ?? 100) / 100; break;
      case 'TL': ts.TL = a[0] || 0; break;
      case 'Td': nextLine(a[0] || 0, a[1] || 0); break;
      case 'TD': ts.TL = -(a[1] || 0); nextLine(a[0] || 0, a[1] || 0); break;
      case 'Tm': if (a.length === 6) { tlm = a.slice(); tm = tlm; lost = false; } break;
      case 'Ts': ts.rise = a[0] || 0; break;
      case 'Tr': ts.Tr = a[0] || 0; break;
      case 'T*': nextLine(0, -ts.TL); break;
      case 'Tj': show(o, [a[0]], ''); break;
      case 'TJ': show(o, Array.isArray(a[0]) ? a[0] : [], ''); break;
      case "'": nextLine(0, -ts.TL); show(o, [a[0]], 'T* '); break;
      case '"':
        ts.Tw = a[0] || 0;
        ts.Tc = a[1] || 0;
        nextLine(0, -ts.TL);
        show(o, [a[2]], `${fmt(ts.Tw)} Tw ${fmt(ts.Tc)} Tc T* `);
        break;
      default: break;
    }
  }
  }
  walk(bytes, resources ? context.lookup(resources.get(PDFName.of('XObject'))) : null, 0);

  // Which boxes came out whole: their runs cover the baseline, nothing stayed
  frames.forEach((f) => {
    if (f.kept || !f.covered.length) return;
    const spans = f.covered.sort((p, q) => p[0] - q[0]);
    let reach = 0;
    let gap = 0;
    // (the blank between two words the page placed apart is no gap, where
    // the line has a space for it — `gaps`, its spaces: letters set one
    // to a box, read as "B S 8", are three runs a box's width apart; taken
    // for words left behind, the line got a patch over its boxes' sides)
    let free = f.b.gaps || 0;
    for (const [lo, hi] of spans) {
      if (lo > reach) {
        // (nor the letter-spacing between letters the page set one by one —
        // `letter`, in ems: a spaced heading's twelve letters left 3em of
        // "gaps", and every changed spaced line got a patch it didn't need)
        const spacing = (f.b.letter || 0) * f.b.size;
        if (reach > 0 && spacing > 0 && lo - reach <= spacing * 1.3 + 0.3) { /* letter-spacing */ }
        else if (reach > 0 && free > 0 && lo - reach <= 1.6 * f.b.size + 2 * spacing) free--;
        else gap += lo - reach;
      }
      reach = Math.max(reach, hi);
    }
    gap += Math.max(0, f.b.width - reach);
    if (gap <= f.b.width * 0.08 + f.b.size * 0.5) clean.add(f.b.id);
  });
  if (!cuts.length) return clean;

  // The page's commands again, with those runs swapped for their blank moves
  const stream = context.flateStream(cutOut(bytes, cuts));
  node.set(PDFName.of('Contents'), context.register(stream));
  return clean;
}
