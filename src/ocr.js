// Reading words from a picture of text (Tesseract, run in the browser).
//
// Some PDFs show text as pictures: Apple Mail prints an email's header
// (From, Subject, Date, To) that way, and a scanned or photographed page is
// one picture of everything on it — no text there to change. The PDF editor
// reads those pictures so they can be changed like text. Everything
// Tesseract needs is served by the app from /ocr/ (see vite.config.js) and
// only fetched the first time a picture is read.

import { loadLibrary } from './utils';

const BASE = `${import.meta.env.BASE_URL}ocr/`;

// The language read: English, and with it the page's own once that's been
// told (`languageOf`, from a page's first reading) — kept for the lines and
// pictures read after it, till another page says otherwise
let lang = 'eng';
let workerLang = 'eng';
// The commonest little words of each language it can read besides English
// (as an English reading gives them: without their accents), and English's
// own. A page is in a language when its words are found there more than in
// any other, English included, and a fair few of them.
const LITTLE_WORDS = {
  eng: 'the and of to in is for that with on you this from by are was your have not be at as or it an will our all can no do we if',
  fra: 'le la les des du de un une et est pour dans que qui sur avec vous nous votre notre pas ce cette au aux par plus sont ont il elle en ne se',
  deu: 'der die das und ist nicht mit den dem ein eine einer fur von zu auf sie wir ihr ihre im am auch bei oder wird sind des als nach uber',
  spa: 'el la los las de del y en que por para con un una es su sus al lo como mas se no este esta son nos le fue ha sin sobre',
  ita: 'il lo la gli le di del della dei e in che per con un una non si da al alla sono piu come nel nella questo questa ha suo anche',
  por: 'o a os as de do da dos das e em que para com um uma nao se por no na ao mais como seu sua foi sao este esta pelo pela ou',
  nld: 'de het een en van in is op te dat die voor met niet zijn aan er ook als bij naar uw wij u of door over dit deze worden wordt',
};
const LITTLE = Object.fromEntries(Object.entries(LITTLE_WORDS).map(([k, v]) => [k, new Set(v.split(' '))]));
export function languageOf(text) {
  // (words of two letters and more: a list's bullets read as "o", English's
  // own "a" and a stray "e" made a shopping list Portuguese)
  const words = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z]{2,}/g) || [];
  if (words.length < 12) return null;
  const hits = Object.fromEntries(Object.keys(LITTLE).map(k => [k, 0]));
  words.forEach((w) => { for (const k in LITTLE) if (LITTLE[k].has(w)) hits[k]++; });
  const [best, n] = Object.entries(hits).sort((p, q) => q[1] - p[1])[0];
  const second = Math.max(...Object.entries(hits).filter(([k]) => k !== best).map(([, v]) => v));
  if (n >= 5 && n >= words.length * 0.12 && n > second * 1.25) return best;
  // No one language: a page in several (a notice in three tongues, a
  // multilingual form), read with them together ("deu+fra+ita") — read as
  // English alone, every one of them lost its accents. Told by little
  // words English doesn't share (not "per", "over", "com", "van", "am":
  // an English invoice's "per unit" and three .com addresses made it
  // Portuguese and Italian), each counted once, and only when they
  // outnumber English's by half again and are a fair part of the page.
  const foreign = (w) => !LITTLE.eng.has(w) && !ENGLISH_TOO.has(w);
  const own = Object.fromEntries(Object.keys(LITTLE).map(k => [k, 0]));
  let others = 0;
  words.forEach((w) => {
    if (!foreign(w)) return;
    const inThese = Object.keys(LITTLE).filter(k => k !== 'eng' && LITTLE[k].has(w));
    if (!inThese.length) return;
    others++;
    if (inThese.length === 1) own[inThese[0]]++;
  });
  if (others < Math.max(6, hits.eng * 1.2) || others < words.length * 0.08) return null;
  // (those showing words no other has; failing that — a line or two in
  // each of many — the most seen; in one order always, so pages of one
  // document don't differ by it and get read twice)
  const several = Object.entries(own).filter(([, v]) => v >= 3).map(([k]) => k);
  const seen = Object.entries(hits).filter(([k, v]) => k !== 'eng' && v >= 2).map(([k]) => k);
  const picked = several.length >= 2 ? several : seen;
  return picked.length >= 2 ? picked.sort().join('+') : null;
}
// Little words of the other languages that are English words too
const ENGLISH_TOO = new Set('per come non com over door met van am den plus par est son sin die me he we so do pour ne se sur des an more as no on'.split(' '));

// A PDF just opened says its language by its own text (when it has some):
// the pictures of text on it — an email's header — are read in it from the
// first, and each PDF starts afresh (English, till its words say otherwise)
export function readingIn(text) {
  const spoken = languageOf(text || '');
  lang = spoken && spoken !== 'eng' ? `eng+${spoken}` : 'eng';
}

let workerPromise = null;
function ocrWorker() {
  if (!workerPromise) {
    workerPromise = loadLibrary(() => import('tesseract.js'))
      .then(({ createWorker }) => createWorker('eng', 1, {
        workerPath: `${BASE}worker.min.js`,
        corePath: BASE,
        langPath: BASE,
        gzip: true,
        workerBlobURL: false,
      }))
      .catch((err) => {
        workerPromise = null;
        // (its own files — fetched at the first read, never before — not
        // to be had: said as it is. Offline before a first read, a scan
        // answered "couldn't find words to change on this scan")
        if (err?.code === 'library') throw err;
        const e = new Error(typeof navigator !== 'undefined' && navigator.onLine === false
          ? 'reading a scan needs a connection the first time — after that it works offline'
          : "couldn't load the scan reader — check your connection");
        e.code = 'library';
        e.cause = err;
        throw e;
      });
  }
  return workerPromise;
}

// One read at a time, each with its own layout setting (one line, or a
// whole page): a page read and a line read can't mix their settings
let queue = Promise.resolve();
let mode = null;
// The reader is put away once nothing's been read for three minutes: its
// worker (the engine and a language's data, tens of MB) was kept for as
// long as the page stayed open after a single scan. The next read starts
// a fresh one (its files are saved by then: a second or two).
const REST_MS = 180000;
let restTimer = null;
function restLater() {
  clearTimeout(restTimer);
  restTimer = setTimeout(() => {
    queue = queue.then(async () => {
      const going = workerPromise;
      if (!going) return;
      workerPromise = null;
      mode = null;
      workerLang = 'eng';
      (await going).terminate();
    }).catch(() => {});
  }, REST_MS);
}
function read(canvas, psm) {
  clearTimeout(restTimer);
  const run = queue.then(async () => {
    const worker = await ocrWorker();
    try {
      if (workerLang !== lang) {
        await worker.reinitialize(lang, 1);
        workerLang = lang;
        mode = null;
      }
      if (mode !== psm) {
        await worker.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1' });
        mode = psm;
      }
      const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
      return data;
    } catch (err) {
      // A worker that failed (out of memory on a phone, say) isn't used
      // again: the next read starts a fresh one
      workerPromise = null;
      mode = null;
      workerLang = 'eng'; // (a fresh one starts in English)
      // (and English is read next: a language whose file can't be had —
      // offline — failed every reading after it)
      lang = 'eng';
      worker.terminate().catch(() => {});
      throw err;
    }
  });
  queue = run.catch(() => {});
  queue.then(restLater);
  return run;
}

const linesOf = (data) => (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines));
const wordsOf = (line) => line.words.map(w => ({ text: tidy(w.text.trim()), sure: w.confidence, bbox: w.bbox, symbols: w.symbols || [] })).filter(w => w.text);

// Letters and numbers Tesseract mixes up, put right by the word around
// them (same length, so its letters' places hold): in a number, O → 0 and
// l / I / | → 1 ("1O5", "$4l.20"); in a word, 0 → O ("C0MPANY", "g0ld").
// Only where the rest of the word leaves no doubt: mostly one or the other.
// A capital I read as a small l, a bar or a bracket at a word's start
// ("lllegal", "ltem", "[tem", "|nvoice"): no word starts with l and another
// consonant (or with ll and one), so there it's an I. Short ones are left
// (lb, ltd, lvl). On test scans "Illegal" came back "lllegal" on 7 of 13
// and "Item" as "ltem" / "[tem" on 3.
// (A bar or a bracket only before what's left of a common I-word — "[tem",
// "|nvoice": "[note" opens a note and "|total" follows a table's rule; and
// ll + vowel only for Illegal / Illustrate / Illuminate: "llevar", "Lloyd".)
const I_WORDS = '(?:tems?|nvoic|nc\\b|ncome|nsur|nter|nform|nclud|nstall|nstruct|ndex|ssue|llegal|mport|mmediate|dentif)';
const capitalI = (text) => text
  .replace(/(^|[^\p{L}\p{N}])l(?=(?:[bcdfghjkmnpqrstvwxz]|l[bcdfghjklmnpqrstvwxz])[a-z]{2,})/gu, '$1I')
  .replace(/(^|[^\p{L}\p{N}])l(?=l(?:egal|ustrat|uminat))/gu, '$1Il')
  // (a round bracket read as a curly one at one end: "{large)")
  .replace(/\{([^{}()]*)\)/g, '($1)')
  .replace(/\(([^{}()]*)\}/g, '($1)')
  .replace(new RegExp(`(^|\\s)[[|](?=${I_WORDS})`, 'g'), '$1I');
// (a line's first word: "item  Qty  Unit price" → "Item"; where the word
// after it has its capital)
export const headingI = (text) => text.replace(/^i(?=(?:tems?|nvoice|ssued?|ncome|nstructions?)\s+\p{Lu})/u, 'I');
export function tidy(text) {
  return capitalI(text).replace(/[\p{L}\p{N}|][\p{L}\p{N}|.,:/-]*/gu, (w) => {
    const digits = (w.match(/\p{N}/gu) || []).length;
    const mixed = (w.match(/[OoIl|]/g) || []).length;
    if (mixed && digits >= 2 && digits > mixed && !/[^\p{N}OoIl|.,:/-]/u.test(w)) {
      return w.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
    }
    const zeros = (w.match(/0/g) || []).length;
    const letters = (w.match(/\p{L}/gu) || []).length;
    if (zeros && letters >= 2 && zeros < letters && !/[^\p{L}0]/u.test(w)) {
      return w.replace(/0/g, w === w.toUpperCase() ? 'O' : 'o');
    }
    return w;
  });
}
// Where a line's baseline is at x (it may slope: a scan is rarely straight)
const baselineAt = (line, x) => {
  const b = line.baseline;
  // (none found: the line's bottom)
  if (!b || b.has_baseline === false || !Number.isFinite(b.y0) || !Number.isFinite(b.y1)) return line.bbox.y1;
  if (b.x1 === b.x0) return (b.y0 + b.y1) / 2;
  return b.y0 + ((x - b.x0) * (b.y1 - b.y0)) / (b.x1 - b.x0);
};

// Reads the line of text in `canvas`. Returns its words and where they sit,
// in the canvas's pixels: the baseline's height, where the text starts and
// ends, and how tall its letters stand above the baseline — or null.
export async function readLine(canvas) {
  const data = await read(canvas, '7');
  const line = linesOf(data).find(l => l.text.trim()) || null;
  // Specks at the ends read as lone marks or letters ("~ From:", "h From:"):
  // short words Tesseract isn't sure of are dropped from either end
  const words = line ? wordsOf(line) : [];
  const speck = (w) => w.text.length <= 2 && (w.sure < 60 || !/[\p{L}\p{N}]/u.test(w.text));
  while (words.length > 1 && speck(words[0])) words.shift();
  while (words.length > 1 && speck(words[words.length - 1])) words.pop();
  const text = line ? words.map(w => w.text).join(' ') : (data.text || '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (!line) return { text };
  const { bbox } = line;
  const left = words.length ? words[0].bbox.x0 : bbox.x0;
  return {
    text,
    sure: words.length ? words.reduce((t, w) => t + w.sure, 0) / words.length : 0, // how sure Tesseract is (0–100)
    baseline: baselineAt(line, left), // (where its words start)
    left,
    right: words.length ? words[words.length - 1].bbox.x1 : bbox.x1,
    top: bbox.y0,
  };
}

// Reads a picture of a few lines of text (an email header's value that ran
// onto a second line): each line, top to bottom, in the canvas's pixels —
// { text, sure (how sure Tesseract is, 0–100), x0, x1, y0, y1 (its baseline
// at its ends), cap (how tall its letters stand) } — or [] when nothing reads. Specks at a line's ends go.
export async function readBlock(canvas) {
  const data = await read(canvas, '6');
  const out = [];
  for (const line of linesOf(data)) {
    const ws = wordsOf(line);
    const speck = (w) => w.text.length <= 2 && (w.sure < 60 || !/[\p{L}\p{N}]/u.test(w.text));
    while (ws.length > 1 && speck(ws[0])) ws.shift();
    while (ws.length > 1 && speck(ws[ws.length - 1])) ws.pop();
    // (believable, as on a page: sure of, or long runs of letters and
    // numbers — sideways or smudged print reads as short words it isn't)
    const alnum = (t) => (t.match(/[\p{L}\p{N}]/gu) || []).length;
    const believable = (w) => alnum(w.text) > 0 && (w.sure >= 50 || (alnum(w.text) >= w.text.length * 0.8 && w.text.length >= 6));
    const chars = ws.reduce((t, w) => t + w.text.length, 0);
    if (!ws.length || ws.filter(believable).reduce((t, w) => t + w.text.length, 0) < chars * 0.5) continue;
    const b = line.baseline;
    const slope = b && b.has_baseline !== false && Number.isFinite(b.y0) && b.x1 !== b.x0 ? (b.y1 - b.y0) / (b.x1 - b.x0) : 0;
    const x0 = ws[0].bbox.x0;
    const x1 = ws[ws.length - 1].bbox.x1;
    // Its baseline and height from its own words (as for a page's lines)
    const at = (w, y) => y - slope * ((w.bbox.x0 + w.bbox.x1) / 2 - x0);
    const bottoms = ws.map(w => at(w, w.bbox.y1)).sort((p, q) => p - q);
    const tops = ws.map(w => at(w, w.bbox.y0)).sort((p, q) => p - q);
    // The line's own baseline where Tesseract found one (a picture's line is
    // one line: its words' bottoms reach down to the tails of g, p and _ —
    // one long word, an email address, made its letters a quarter too tall)
    const found = b && b.has_baseline !== false && Number.isFinite(b.y0) && b.x1 !== b.x0;
    const base = found ? baselineAt(line, x0) : bottoms[Math.floor((bottoms.length - 1) * 0.3)];
    const top = tops[Math.ceil((tops.length - 1) / 2)];
    const sure = ws.reduce((t, w) => t + w.sure, 0) / ws.length;
    out.push({ text: tidyAddress(ws.map(w => w.text).join(' ')), sure, x0, x1, y0: base, y1: base + slope * (x1 - x0), cap: Math.max(2, base - top) });
  }
  return out.sort((p, q) => p.y0 - q.y0);
}

// A scan made plain black on white (inkWorker.js), in place; left as it
// was if that can't be done
// (`grow`: enlarged sharply on the way — the canvas takes the new size)
async function plainInk(canvas, grow = 1, rules = true) {
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const worker = new Worker(new URL('./inkWorker.js', import.meta.url), { type: 'module' });
    const made = await new Promise((resolve, reject) => {
      worker.onmessage = (e) => resolve(e.data);
      worker.onerror = reject;
      worker.postMessage({ id: 1, width: image.width, height: image.height, data: image.data, grow, rules }, [image.data.buffer]);
    }).finally(() => worker.terminate());
    if (made.width !== canvas.width || made.height !== canvas.height) {
      canvas.width = made.width;
      canvas.height = made.height;
    }
    canvas.getContext('2d', { willReadFrequently: true }).putImageData(new ImageData(new Uint8ClampedArray(made.data.buffer), made.width, made.height), 0, 0);
  } catch {
    // Read as it is (enlarged plainly, if it was to be)
    if (grow > 1 && canvas.width) {
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext('2d').drawImage(canvas, 0, 0);
      canvas.width = Math.round(copy.width * grow);
      canvas.height = Math.round(copy.height * grow);
      canvas.getContext('2d').drawImage(copy, 0, 0, canvas.width, canvas.height);
      copy.width = copy.height = 0;
    }
  }
}

// A copy of `canvas` made plain black on white (for a second reading)
export async function inkCopy(canvas) {
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  copy.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0);
  // (its rules left in: a close-up's letters stand tall on a short canvas)
  await plainInk(copy, 1, false);
  return copy;
}

// Ink on `canvas` (black on white) that none of `lines` covers, in spots
// the size of the page's print (`usual`: a word's height), each read as a
// line of its own. Found on a small copy (a quarter of a letter to a
// cell): cells with ink and no line over them, joined where they touch.
async function leftovers(canvas, lines, usual) {
  // (nothing read: nothing for a spot to stand beside)
  if (!lines.length) return [];
  const cell = Math.max(2, Math.round(usual / 4));
  const sw = Math.ceil(canvas.width / cell);
  const sh = Math.ceil(canvas.height / cell);
  if (sw < 4 || sh < 4 || sw * sh > 4e6) return [];
  const small = document.createElement('canvas');
  small.width = sw;
  small.height = sh;
  const sctx = small.getContext('2d', { willReadFrequently: true });
  sctx.fillStyle = '#fff';
  sctx.fillRect(0, 0, sw, sh);
  // (made small by halves, each pixel its four's average: in one step a
  // thin stroke — a "1" — falls between the pixels looked at and is gone)
  let from = canvas;
  let fw = canvas.width;
  let fh = canvas.height;
  const steps = [];
  while (fw / 2 >= sw * 1.5 && fh / 2 >= sh * 1.5 && steps.length < 4) {
    const half = document.createElement('canvas');
    fw = Math.ceil(fw / 2);
    fh = Math.ceil(fh / 2);
    half.width = fw;
    half.height = fh;
    const hctx = half.getContext('2d');
    hctx.fillStyle = '#fff';
    hctx.fillRect(0, 0, fw, fh);
    hctx.drawImage(from, 0, 0, fw, fh);
    steps.push(half);
    from = half;
  }
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(from, 0, 0, sw, sh);
  steps.forEach((c) => { c.width = c.height = 0; });
  const px = sctx.getImageData(0, 0, sw, sh).data;
  small.width = small.height = 0;
  const free = new Uint8Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) free[i] = px[i * 4] < 235 ? 1 : 0;
  // (a line's room: its letters, their tails, and a little around)
  for (const l of lines) {
    const top = Math.min(l.y0, l.y1) - l.cap * 1.5;
    const bottom = Math.max(l.y0, l.y1) + l.cap * 0.6;
    const x0 = Math.max(0, Math.floor((l.x0 - l.cap * 0.5) / cell));
    const x1 = Math.min(sw - 1, Math.ceil((l.x1 + l.cap * 0.5) / cell));
    for (let y = Math.max(0, Math.floor(top / cell)); y <= Math.min(sh - 1, Math.ceil(bottom / cell)); y++) free.fill(0, y * sw + x0, y * sw + x1 + 1);
  }
  // Spots: cells that touch (corners too, and across one empty cell
  // sideways: a figure's digits stand a little apart)
  const spots = [];
  const stack = [];
  for (let start = 0; start < sw * sh && spots.length < 120; start++) {
    if (free[start] !== 1) continue;
    const box = { x0: sw, y0: sh, x1: 0, y1: 0, n: 0 };
    free[start] = 2;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop();
      const x = i % sw;
      const y = (i - x) / sw;
      box.n++;
      if (x < box.x0) box.x0 = x;
      if (x > box.x1) box.x1 = x;
      if (y < box.y0) box.y0 = y;
      if (y > box.y1) box.y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= sw || ny >= sh || (Math.abs(dx) === 2 && dy)) continue;
          const j = ny * sw + nx;
          if (free[j] === 1) { free[j] = 2; stack.push(j); }
        }
      }
    }
    // (only spots the size of a short piece of print count toward the
    // most looked at: a grainy page's specks used them all up)
    const bw = (box.x1 - box.x0 + 1) * cell;
    const bh = (box.y1 - box.y0 + 1) * cell;
    // A column of cells whose rows run together on the small copy (a
    // statement's cheque numbers, a row apart by less than two cells: one
    // tall spot, passed over — the whole column missing): taken row by row
    // along the print already read beside it, each cut close above and below
    if (bh > usual * 1.9 && bw >= usual * 0.2 && bw <= usual * 8) {
      // (only where its ink comes in bands with next to none between — a
      // column's rows: an upright stroke, a page's dark edge, a logo are
      // inked all the way down, and each of their "rows" read as a sure I)
      const inked = [];
      for (let y = box.y0; y <= box.y1; y++) {
        let n = 0;
        for (let x = box.x0; x <= box.x1; x++) if (free[y * sw + x] === 2) n++;
        inked.push(n);
      }
      const most = Math.max(...inked);
      const thin = inked.filter(n => n <= most * 0.6).length;
      if (thin < inked.length * 0.15) continue;
      const rows = [];
      lines.forEach((l) => {
        const base = (l.y0 + l.y1) / 2;
        if (base < box.y0 * cell + l.cap * 0.5 || base > (box.y1 + 1) * cell + l.cap * 0.3) return;
        if (rows.some(r => Math.abs(r.base - base) < l.cap * 0.5)) return;
        rows.push({ base, cap: l.cap });
      });
      rows.sort((p, q) => p.base - q.base).forEach((r) => {
        if (spots.length >= 120 || rows.indexOf(r) >= 40) return;
        const y0 = Math.max(box.y0, Math.floor((r.base - r.cap * 1.15) / cell));
        const y1 = Math.min(box.y1, Math.ceil((r.base + r.cap * 0.25) / cell) - 1);
        // (its own ink's ends on that row, not the column's)
        let x0 = sw;
        let x1 = -1;
        for (let y = y0; y <= y1; y++) for (let x = box.x0; x <= box.x1; x++) if (free[y * sw + x] === 2) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
        if (x1 >= x0) spots.push({ x0, y0, x1, y1, n: 0, tight: true });
      });
      continue;
    }
    if (bh < usual * 0.45 || bh > usual * 1.9 || bw < usual * 0.2 || bw > usual * 8 || bh > bw * 8 || bw > bh * 14) continue;
    // (and only on a row with print already read, about its size — told
    // before anything is read: a page of shapes cost a reading a spot)
    const foot = (box.y1 + 1) * cell;
    if (!lines.some(l => Math.abs((l.y0 + l.y1) / 2 - foot) < l.cap * 0.8 && bh > l.cap * 0.5 && bh < l.cap * 2)) continue;
    spots.push(box);
  }
  const out = [];
  let tried = 0;
  for (const b of spots) {
    const w = (b.x1 - b.x0 + 1) * cell;
    if (++tried > 120) break;
    const m = Math.round(usual * 0.5);
    // (a row cut from a column: little room above and below, or the rows
    // over and under it show)
    const mv = b.tight ? Math.round(usual * 0.12) : m;
    const x0 = Math.max(0, b.x0 * cell - m);
    const y0 = Math.max(0, b.y0 * cell - mv);
    const x1 = Math.min(canvas.width, (b.x1 + 1) * cell + m);
    const y1 = Math.min(canvas.height, (b.y1 + 1) * cell + mv);
    const crop = document.createElement('canvas');
    crop.width = x1 - x0;
    crop.height = y1 - y0;
    crop.getContext('2d').drawImage(canvas, x0, y0, crop.width, crop.height, 0, 0, crop.width, crop.height);
    let found = null;
    try { found = await readLine(crop); } catch { found = null; }
    // (a lone figure a line's reading makes nothing of — a "1" most of
    // all: read as one character, its place taken from its ink)
    if ((!found || !(found.sure >= 85)) && w <= usual * 1.2) {
      try {
        const one = await read(crop, '10');
        const sym = linesOf(one).flatMap(l => l.words)[0];
        // (an upright stroke is a 1, read as l, I or | — where a figure
        // stands over or under it: a column of quantities, not a list's "I")
        const mid = (b.x0 + b.x1 + 1) * cell / 2;
        const figures = [...lines, ...out].some(l => /^\d+$/.test(l.text.trim()) && l.x0 - l.cap < mid && l.x1 + l.cap > mid);
        const ch = sym ? sym.text.trim().replace(/^[lI|]$/, figures ? '1' : '$&') : '';
        if (/^\d$/.test(ch) && sym.confidence >= 85) {
          // (sure enough not to be read again as a line: the close-ups'
          // vote made the 1 an l or a | again)
          found = { text: ch, sure: Math.max(90, sym.confidence), left: b.x0 * cell - x0, right: (b.x1 + 1) * cell - x0, top: b.y0 * cell - y0, baseline: (b.y1 + 1) * cell - y0 };
        }
      } catch { /* (left unread) */ }
    }
    crop.width = crop.height = 0;
    if (!found || !(found.sure >= 85) || !Number.isFinite(found.baseline) || !/[\p{L}\p{N}]/u.test(found.text) || found.text.length > 14) continue;
    const cap = Math.max(2, found.baseline - found.top);
    if (cap < usual * 0.35 || cap > usual * 1.8) continue;
    // Only on a row with print already read, and of its size: a table's
    // cell beside its row's others. A photo's shapes read as a sure "f" or
    // "A" stand on no line of print.
    const base = y0 + found.baseline;
    if (!lines.some(l => Math.abs((l.y0 + l.y1) / 2 - base) < l.cap * 0.5 && cap > l.cap * 0.6 && cap < l.cap * 1.6)) continue;
    out.push({ text: tidyAddress(found.text), x0: x0 + found.left, x1: x0 + found.right, y0: y0 + found.baseline, y1: y0 + found.baseline, cap, mono: false, sure: found.sure, slope: 0, words: [] });
  }
  return out;
}

// How far a page of print is tilted (radians, clockwise on screen), from
// its ink: slid along a slope, the rows of print pile up into the sharpest
// peaks and gaps when the slope is the print's own. Tried every half
// degree to 15 either way on a small copy, then every tenth around the
// best. 0 when nothing says so clearly.
function tiltOf(ink) {
  const k = Math.min(1, 900 / Math.max(ink.width, ink.height));
  const w = Math.max(1, Math.round(ink.width * k));
  const h = Math.max(1, Math.round(ink.height * k));
  const small = document.createElement('canvas');
  small.width = w;
  small.height = h;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(ink, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  small.width = small.height = 0;
  const xs = [];
  const ys = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4] < 160) { xs.push(x - w / 2); ys.push(y); }
  if (xs.length < 200 || xs.length > w * h * 0.5) return 0;
  const step = Math.max(1, Math.floor(xs.length / 150000));
  const bins = new Int32Array(h + w + 2);
  const score = (deg) => {
    const t = Math.tan((deg * Math.PI) / 180);
    bins.fill(0);
    for (let i = 0; i < xs.length; i += step) bins[Math.round(ys[i] - xs[i] * t + w / 2)]++;
    let sum = 0;
    for (let i = 0; i < bins.length; i++) sum += bins[i] * bins[i];
    return sum;
  };
  const flat = score(0);
  let best = 0;
  let top = flat;
  for (let d = -15; d <= 15; d += 0.5) { const v = score(d); if (v > top) { top = v; best = d; } }
  const rough = best;
  for (let d = rough - 0.4; d <= rough + 0.41; d += 0.1) { const v = score(d); if (v > top) { top = v; best = d; } }
  return Math.abs(best) >= 1 && top > flat * 1.15 ? (best * Math.PI) / 180 : 0;
}
// `canvas` turned back by `tilt` about its middle, on white, grown to hold
// its corners; and where a point of the turned one was on the first
function straightened(canvas, tilt) {
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const out = document.createElement('canvas');
  out.width = Math.ceil(canvas.width * Math.abs(cos) + canvas.height * Math.abs(sin));
  out.height = Math.ceil(canvas.width * Math.abs(sin) + canvas.height * Math.abs(cos));
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate(-tilt);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  // (sizes kept: the first canvas is emptied once it's been turned)
  const [w, h, ow, oh] = [canvas.width, canvas.height, out.width, out.height];
  const back = (x, y) => {
    const dx = x - ow / 2;
    const dy = y - oh / 2;
    return [dx * cos - dy * sin + w / 2, dx * sin + dy * cos + h / 2];
  };
  return { canvas: out, back };
}

// Reads a whole page (a scan, a photo): its lines, in the canvas's pixels.
// A line with a wide gap in it (a table's columns, a label and its value
// far apart) comes back as separate pieces, so each can change on its own.
// Each: { text, x0, x1 (where it starts and ends), y0, y1 (its baseline's
// height there, so its slope too), cap (how tall its letters stand above
// the baseline), mono (the letters all take the same room: a typewriter or
// receipt printer) }.
// `grow`: the canvas is a small picture at its own size, to be read `grow`
// times larger (everything that comes back is in the larger one's pixels).
export async function readPage(canvas, { grow = 1 } = {}) {
  // The page as it was, kept for reading single lines again (see rereadLine)
  let raw = document.createElement('canvas');
  raw.width = Math.round(canvas.width * grow);
  raw.height = Math.round(canvas.height * grow);
  const rawCtx = raw.getContext('2d');
  rawCtx.imageSmoothingQuality = 'high';
  rawCtx.drawImage(canvas, 0, 0, raw.width, raw.height);
  await plainInk(canvas, grow);
  // A page photographed askew (over a degree) is straightened first: read
  // as it lay, one tilted 5° gave half its words (32 of 64 on a test
  // page). Its lines come back in the straightened picture's pixels, as
  // `raw` and `ink` are; `back` says where a point of it is on the page.
  let back = (x, y) => [x, y];
  const tilt = tiltOf(canvas);
  if (tilt) {
    // (one at a time, each emptied once turned: four whole pages at once
    // is more than a phone has)
    const inkTurned = straightened(canvas, tilt);
    canvas.width = canvas.height = 0;
    canvas = inkTurned.canvas;
    back = inkTurned.back;
    const rawTurned = straightened(raw, tilt);
    raw.width = raw.height = 0;
    raw = rawTurned.canvas;
  }
  let data = await read(canvas, '3');
  // In another language it can read (French, German, Spanish, Italian,
  // Portuguese, Dutch — told from the page's little words)? Read again
  // with that language's letters and words beside English's: read as
  // English, its accents were lost and words with them misread.
  const spoken = languageOf(linesOf(data).map(l => l.words.map(w => w.text).join(' ')).join(' '));
  const wanted = spoken && spoken !== 'eng' ? `eng+${spoken}` : spoken === 'eng' ? 'eng' : lang;
  if (wanted !== lang) {
    const before = lang;
    lang = wanted;
    // (its language's file not to be had — offline, say: the English
    // reading stands, and English stays for what's read next; left set, every
    // later reading tried for the file again and failed)
    if (lang !== 'eng') {
      try {
        data = await read(canvas, '3');
      } catch {
        lang = before === wanted ? 'eng' : before;
      }
    }
  }
  // A reading it isn't sure of (small or low-resolution print: made black
  // and white, a 7px letter loses what its greys said) is tried again on
  // the page as it was, and the surer of the two is kept — letter for
  // letter: more letters read, and surer of them. A noisy photo's plain
  // reading stays (its grain reads as junk it's unsure of). On test pages
  // of 10 / 12px print at screen resolution, 9px print and a JPEG this
  // took the words right from 49 / 61 / 62 / 62 of 64 to 51 / 62 / 63 / 63.
  const weight = (d) => {
    const ws = linesOf(d).flatMap(l => l.words);
    const n = ws.reduce((t, w) => t + w.text.length, 0);
    return { n, sure: n ? ws.reduce((t, w) => t + w.confidence * w.text.length, 0) / n : 0 };
  };
  const first = weight(data);
  if (first.sure < 87) {
    const again = await read(raw, '3');
    const second = weight(again);
    if (second.sure * second.n > first.sure * first.n * 1.02) data = again;
  }
  // The print's usual height (from the words it's sure of)
  const heights = linesOf(data).flatMap(l => wordsOf(l).filter(w => w.sure >= 60).map(w => w.bbox.y1 - w.bbox.y0)).sort((p, q) => p - q);
  const usual = heights[Math.floor(heights.length / 2)] || 20;
  const out = [];
  for (const line of linesOf(data)) {
    const words = wordsOf(line);
    if (!words.length) continue;
    // A gap wider than about five letters (and than the print is tall)
    // parts columns; a word's space, even a double one (or a word Tesseract
    // boxed short), doesn't
    const per = words.map(w => (w.bbox.x1 - w.bbox.x0) / Math.max(1, w.text.length)).sort((p, q) => p - q);
    const letter = per[Math.floor(per.length / 2)] || usual * 0.6;
    const wide = Math.max(letter * 5, usual * 1.5);
    let piece = [words[0]];
    const pieces = [piece];
    for (let k = 1; k < words.length; k++) {
      if (words[k].bbox.x0 - words[k - 1].bbox.x1 > wide) pieces.push(piece = []);
      piece.push(words[k]);
    }
    // The line's slope (a scan is rarely straight)
    const b = line.baseline;
    const slope = b && b.has_baseline !== false && Number.isFinite(b.y0) && b.x1 !== b.x0 ? (b.y1 - b.y0) / (b.x1 - b.x0) : 0;
    for (const piece of pieces) {
      // Is it text? A word is believable when Tesseract is fairly sure of it,
      // or when it's a long run of letters and numbers (a tracking number,
      // which it's rarely sure of); a piece is kept when most of it is.
      // A photo's background, a barcode's bars and smudges read as short
      // words it isn't sure of: those go, and so do specks at a piece's ends.
      const alnum = (t) => (t.match(/[\p{L}\p{N}]/gu) || []).length;
      const digits = (t) => (t.match(/\p{N}/gu) || []).length;
      // (a currency sign or an & standing alone counts too: "8,50 €" lost
      // its €, "& duck/goose" its &)
      const believable = (w) => (/^[€$£¥&]$/.test(w.text) && w.sure >= 50) || alnum(w.text) > 0 && (w.sure >= 50 || (alnum(w.text) >= w.text.length * 0.8 && (w.text.length >= 6 || digits(w.text) >= 3)));
      const ws = piece.slice();
      while (ws.length && ws[0].text.length <= 2 && !believable(ws[0])) ws.shift();
      while (ws.length && ws[ws.length - 1].text.length <= 2 && !believable(ws[ws.length - 1])) ws.pop();
      const chars = ws.reduce((t, w) => t + w.text.length, 0);
      const sure = ws.filter(believable);
      // (a lone figure it's sure of, on a row with other pieces, is a
      // table's quantity — "2", "6": kept; alone on a line it's a speck)
      const lone = pieces.length > 1 && ws.length === 1 && /^\d$/.test(ws[0].text) && ws[0].sure >= 80;
      if (!ws.length || sure.reduce((t, w) => t + w.text.length, 0) < chars * 0.5 || (sure.reduce((t, w) => t + alnum(w.text), 0) < 2 && !lone)) continue;
      // (a heading's capital I read small at a line's start — "item  Qty
      // Unit price": on every one of seven photographed test pages — when
      // the word after it has its capital)
      // Its words a space apart — or several, where the gap is wider than
      // a space (a table's narrow columns, "2  8.00  16.00"): written again
      // with one space each, the columns closed up to the left
      // (a space's width from the line's own narrower gaps — a fixed-width
      // font's is wider than a proportional one's; not its middle gap: in
      // a table row most gaps are the wide ones)
      const gapsOf = ws.slice(1).map((w, k) => w.bbox.x0 - ws[k].bbox.x1).sort((p, q) => p - q);
      // (a gap under a third of a letter is one word boxed in two, not a
      // space: left out, or every real space on the line looked wide)
      // (capped only where most words have two letters or more: a lone
      // narrow one's width — "I I I", "1 0 1" — says little of a letter's room)
      const cap = ws.filter((w) => w.text.length >= 2).length * 2 >= ws.length ? letter * 1.3 : Infinity;
      const real = gapsOf.filter((g) => g > letter * 0.3);
      const usualGap = gapsOf.length >= 3 && real.length ? Math.min(cap, Math.max(letter * 0.45, real[Math.floor((real.length - 1) / 4)])) : letter * 0.55;
      const spaced = ws.map((w, k) => {
        if (!k) return w.text;
        const gap = w.bbox.x0 - ws[k - 1].bbox.x1;
        // (with too few gaps to know the line's own space, only one over
        // a letter and a half wide is more than a space: a receipt's "GREEN GROCER
        // LTD" came out with two spaces between its words)
        const wide = gapsOf.length >= 3 ? Math.max(letter * 0.9, usualGap * 1.7) : letter * 1.5;
        return ' '.repeat(gap > wide ? Math.min(12, Math.max(1, Math.round(gap / usualGap))) : 1) + w.text;
      }).join('');
      const text = headingI(tidyAddress(spaced));
      const x0 = ws[0].bbox.x0;
      const x1 = ws[ws.length - 1].bbox.x1;
      // Its own baseline and height, from its words (not the whole line's:
      // Tesseract sometimes runs two rows of a table together): the words'
      // bottoms and tops, slid along the slope to its start. Bottoms: a low
      // one (words with a tail below the line sit lower); tops: the middle.
      const at = (w, y) => y - slope * ((w.bbox.x0 + w.bbox.x1) / 2 - x0);
      // (each word's own baseline and capital height, by its letters: a
      // word with a tail — g, p, y, a comma — reaches under the line by
      // about a fifth of its box, and one with no tall letter — "one",
      // "sum" — stands only as high as a small x. A table cell is one word:
      // "Description" came out a third too large and sat low.)
      // (accented letters stand tall too: "número", "été")
      const TAIL = /[gjpqyç,;]/;
      const HIGH = /[A-Z0-9bdfhijklt()[\]{}|!?/$%&@#'"€£\u00C0-\u024F]/;
      const bottomOf = (w) => {
        const h = w.bbox.y1 - w.bbox.y0;
        return TAIL.test(w.text) ? w.bbox.y1 - h * (HIGH.test(w.text) ? 0.225 : 0.29) : w.bbox.y1;
      };
      const topOf = (w) => (HIGH.test(w.text) || !/\p{L}/u.test(w.text) ? w.bbox.y0 : bottomOf(w) - (bottomOf(w) - w.bbox.y0) * (0.718 / 0.523));
      const bottoms = ws.map(w => at(w, bottomOf(w))).sort((p, q) => p - q);
      const tops = ws.map(w => at(w, topOf(w))).sort((p, q) => p - q);
      const base = bottoms[Math.floor((bottoms.length - 1) * 0.3)];
      const top = tops[Math.ceil((tops.length - 1) / 2)]; // (of two, the lower: a smudge above one word can't stretch it)
      // Each letter's room: the same in every word, for a fixed-width font
      // — and fitting that better than a proportional font's widths do (a
      // few plain words came out alike enough by letter count alone)
      const long = ws.filter(w => w.text.length >= 2);
      const spreadOf = (per) => {
        const mean = per.reduce((t, v) => t + v, 0) / (per.length || 1);
        return per.length >= 2 && mean > 0 ? Math.sqrt(per.reduce((t, v) => t + (v - mean) ** 2, 0) / per.length) / mean : 1;
      };
      const spread = spreadOf(long.map(w => (w.bbox.x1 - w.bbox.x0) / w.text.length));
      const spreadProp = spreadOf(long.map(w => (w.bbox.x1 - w.bbox.x0) / proportionalWidth(w.text)));
      // Better, where its letters tell: from one letter to the next
      const byPitch = monoByPitch(ws);
      out.push({
        text,
        x0,
        x1,
        y0: base,
        y1: base + slope * (x1 - x0),
        cap: Math.max(2, base - top),
        // (its longer words and where they are: what its typeface is told from)
        words: ws.filter(w => /^[\p{L}\p{N}]{3,}$/u.test(w.text)).map(w => ({ text: w.text, x0: w.bbox.x0, x1: w.bbox.x1 })),
        mono: byPitch ?? (spread < 0.12 && spread < spreadProp * 0.75),
        sure: ws.reduce((t, w) => t + w.sure, 0) / ws.length,
        // Words far taller than the print: rows packed close together, run
        // into one by Tesseract (worked out again below)
        tallest: Math.max(...ws.map(w => w.bbox.y1 - w.bbox.y0)),
        span: [Math.min(...ws.map(w => w.bbox.y0)), Math.max(...ws.map(w => w.bbox.y1))],
        slope,
      });
    }
  }
  // Specks read as tiny letters (the weave of a cloth under a photographed
  // receipt): far shorter than the page's own print
  const caps = out.map(l => l.cap).sort((p, q) => p - q);
  const typical = caps[Math.floor(caps.length / 2)] || 0;
  // (a piece far taller than the print stays for now, whatever its letters'
  // height came out as: it may be a column of cells, read row by row below)
  const stacked = (l) => l.tallest > usual * 2;
  const kept = out.filter(l => l.cap >= typical * 0.45 || stacked(l));
  // (taller than the lines around them, not than the page's usual print:
  // on a page photographed at an angle the near side's print is larger all
  // along, and its good lines were "worked out again" from crops that cut
  // their first letters — "hank you for your order")
  kept.forEach((l, i) => {
    const near = kept.slice(Math.max(0, i - 2), i + 3).filter(q => q !== l).map(q => q.tallest).sort((p, q) => p - q);
    // (never over half as tall again as the page's print: in a run of such
    // pieces each was only as tall as its neighbours, and none was worked out)
    const local = near.length >= 2 ? Math.min(near[Math.floor((near.length - 1) / 2)], usual * 1.5) : usual;
    l.tall = l.tallest > Math.max(usual, local) * 1.5;
  });
  for (let i = 0; i < kept.length; i++) {
    const l = kept[i];
    // (worked out again as one row: its words' places no longer hold)
    // (a speck by its letters' height as first read: worked out again as a
    // row, small print's true height mustn't cost it its place)
    const speck = l.cap < typical * 0.45;
    if (l.tall) {
      const rows = await refine(canvas, l, usual);
      l.words = [];
      // (a column of cells: each its own line, in its place)
      if (rows) { kept.splice(i, 1, ...rows); i += rows.length - 1; continue; }
      // (not a column after all: a speck, as it was taken for)
      if (speck) { kept.splice(i, 1); i--; continue; }
    } else if (speck) { kept.splice(i, 1); i--; continue; }
    delete l.tall;
    delete l.tallest;
    delete l.span;
  }
  // What nothing read: ink that no line covers. A page's reading leaves
  // out short things standing alone — a table's lone figures ("2", "6").
  // Each such spot the size of print, on a row with print that was read,
  // is read on its own, and kept when it reads surely.
  for (const l of await leftovers(canvas, kept, usual)) kept.push(l);
  // Bold print: its strokes are thicker for its height than the page's
  // usual print (Tesseract doesn't say)
  kept.forEach((l) => { l.stroke = strokeOf(canvas, l); });
  const strokes = kept.map(l => l.stroke).filter(v => v > 0).sort((p, q) => p - q);
  const usualStroke = strokes[Math.floor((strokes.length - 1) / 2)] || 0;
  kept.forEach((l) => {
    l.bold = usualStroke > 0 && l.stroke > Math.max(0.13, usualStroke * 1.3);
    delete l.stroke;
  });
  // Serif print (Times and its kin) or plain (Helvetica's): so the new
  // words are written in the scan's kind of letters
  // (a line with little to tell by — a word or two — goes with the page's
  // other lines: "Email:" before an address came out plain on a serif page)
  const told = kept.map(l => (l.mono ? null : serifOf(canvas, l)));
  const lean = told.reduce((t, k) => t + (k ? (k.serif ? k.letters : -k.letters) : 0), 0);
  kept.forEach((l, i) => {
    if (told[i]) {
      l.serif = told[i].letters >= 10 || !lean ? told[i].serif : lean > 0;
      l.italic = told[i].letters >= 6 && told[i].italic;
    }
    delete l.words;
  });
  return { lines: kept, raw, ink: canvas, back };
}

// Helvetica's widths (in 1/1000 em) for the printable ASCII letters, from
// space to ~: how wide a letter is in an ordinary proportional font
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const helveticaWidth = (ch) => {
  const c = ch.codePointAt(0);
  return c >= 32 && c <= 126 ? HELVETICA[c - 32] / 1000 : 0.556;
};

// About how wide a word is in a proportional font, in ems
function proportionalWidth(text) {
  let w = 0;
  for (const ch of text) w += helveticaWidth(ch);
  return w || 1;
}

// Is a line in fixed-width letters (a typewriter, a receipt printer, an ID
// card's typed name)? Told from one letter to the next: in a fixed-width
// font the step from a letter's middle to the next one's is the same every
// time; in a proportional one it grows and shrinks with the letters (an I
// steps short, an M long) — however widely the letters are spaced out.
// true / false, or null when its letters can't tell (too few, or ones
// alike in width in either kind of font, like most capitals).
export function monoByPitch(words) {
  const seen = [];
  const want = [];
  for (const w of words) {
    const syms = (w.symbols || []).filter(s => s.bbox && s.text && s.text.trim());
    if (syms.length !== [...w.text].length) continue; // (boxes and letters must line up)
    for (let k = 1; k < syms.length; k++) {
      const a = syms[k - 1];
      const b = syms[k];
      seen.push((b.bbox.x0 + b.bbox.x1) / 2 - (a.bbox.x0 + a.bbox.x1) / 2);
      want.push((helveticaWidth(a.text) + helveticaWidth(b.text)) / 2);
    }
  }
  if (seen.length < 5) return null;
  const mean = (v) => v.reduce((t, x) => t + x, 0) / v.length;
  const ms = mean(seen);
  const mw = mean(want);
  if (!(ms > 0)) return null;
  const sd = (v, m) => Math.sqrt(v.reduce((t, x) => t + (x - m) ** 2, 0) / v.length);
  const seenSpread = sd(seen, ms) / ms;
  const wantSpread = sd(want, mw) / mw;
  // Its letters would step alike in a proportional font too: can't tell
  if (wantSpread < 0.1) return null;
  // How closely the steps follow the proportional font's
  const cov = seen.reduce((t, x, k) => t + (x - ms) * (want[k] - mw), 0) / seen.length;
  const follows = cov / ((sd(seen, ms) || 1e-9) * (sd(want, mw) || 1e-9));
  return seenSpread < 0.1 && follows < 0.4;
}

// Is a line's print serif? Its longer words are drawn in both kinds of
// letters — capitals as tall as the scan's, each word stretched to the room
// it takes on the scan — and laid over the scan's ink: the kind that covers
// it better (ink shared over ink in either), less for how far its words had
// to be stretched or squeezed (Times runs narrower than Helvetica), is the
// one. Small copies (capitals 24px), a few words a line.
const KINDS = [
  { serif: false, family: 'Helvetica, Arial, sans-serif', cap: 0.718 },
  { serif: true, family: '"Times New Roman", Times, serif', cap: 0.662 },
  // (and each slanted: italic print)
  { serif: false, italic: true, family: 'Helvetica, Arial, sans-serif', cap: 0.718 },
  { serif: true, italic: true, family: '"Times New Roman", Times, serif', cap: 0.662 },
];
let kindCanvas = null;
function serifOf(ink, l) {
  const words = (l.words || []).slice().sort((p, q) => q.text.length - p.text.length).slice(0, 5);
  if (!(l.cap > 4)) return { serif: false, letters: 0 };
  const CAP = 24;
  const k = CAP / l.cap;
  const H = Math.round(CAP * 1.5);
  const base = Math.round(CAP * 1.1); // (the baseline, from the top of the copy)
  kindCanvas = kindCanvas || document.createElement('canvas');
  const c = kindCanvas;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const score = [0, 0, 0, 0];
  for (const w of words) {
    const wide = Math.round((w.x1 - w.x0) * k);
    if (wide < 8 || wide > 1200) continue;
    c.width = wide;
    c.height = H;
    const lineBase = l.y0 + (l.slope || 0) * ((w.x0 + w.x1) / 2 - l.x0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, wide, H);
    ctx.drawImage(ink, w.x0, lineBase - base / k, w.x1 - w.x0, H / k, 0, 0, wide, H);
    const scan = ctx.getImageData(0, 0, wide, H).data;
    KINDS.forEach((kind, i) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, wide, H);
      ctx.font = `${kind.italic ? 'italic ' : ''}${l.bold ? 'bold ' : ''}${CAP / kind.cap}px ${kind.family}`;
      ctx.textBaseline = 'alphabetic';
      const m = ctx.measureText(w.text);
      const left = m.actualBoundingBoxLeft || 0;
      const inked = (m.actualBoundingBoxRight || m.width) + left;
      if (!(inked > 0)) return;
      const stretch = wide / inked;
      ctx.setTransform(stretch, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#000';
      ctx.fillText(w.text, left, base);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const drawn = ctx.getImageData(0, 0, wide, H).data;
      let both = 0;
      let either = 0;
      for (let p = 0; p < scan.length; p += 4) {
        const a = scan[p] < 128;
        const b = drawn[p] < 128;
        if (a && b) both++;
        if (a || b) either++;
      }
      if (either) score[i] += (both / either) * (1 - Math.min(0.5, Math.abs(Math.log(stretch)))) * w.text.length;
    });
  }
  const serif = Math.max(score[1], score[3]) > Math.max(score[0], score[2]) * 1.03;
  // (italic only when it fits clearly better than upright: wrongly slanted
  // new words show more than wrongly upright ones)
  const italic = Math.max(score[2], score[3]) > Math.max(score[0], score[1]) * 1.12;
  return { serif, italic, letters: score[0] + score[1] > 0 ? words.reduce((t, w) => t + w.text.length, 0) : 0 };
}

// How thick a line's strokes are for its height: the usual length of the
// ink's runs across its middle rows (crossing a letter's upright, a run is
// as long as the stroke is thick), over the height of its tall letters.
// Read on the page made black on white; 0 when there's too little to tell.
function strokeOf(ink, l) {
  const x0 = Math.max(0, Math.floor(l.x0));
  const x1 = Math.min(ink.width, Math.ceil(l.x1));
  if (x1 - x0 < 4 || l.cap < 6) return 0;
  const counts = [];
  const rows = 6;
  const ctx = ink.getContext('2d', { willReadFrequently: true });
  for (let r = 0; r < rows; r++) {
    // Rows from 30% to 70% of the way up its letters, following its slope
    const up = l.cap * (0.3 + (0.4 * r) / (rows - 1));
    const yAt = (x) => Math.round(l.y0 + ((l.y1 - l.y0) * (x - l.x0)) / Math.max(1, l.x1 - l.x0) - up);
    const y = yAt((x0 + x1) / 2);
    if (y < 0 || y >= ink.height) continue;
    const row = ctx.getImageData(x0, y, x1 - x0, 1).data;
    let run = 0;
    for (let k = 0; k <= x1 - x0; k++) {
      const dark = k < x1 - x0 && row[k * 4] < 128;
      if (dark) run++;
      else if (run) { counts.push(run); run = 0; }
    }
  }
  if (counts.length < 8) return 0;
  counts.sort((p, q) => p - q);
  return counts[Math.floor(counts.length / 2)] / l.cap;
}

// How alike two readings are (0..1): 1 less their edit distance, as a
// share of the longer
function alike(a, b) {
  a = a.toLowerCase();
  b = b.toLowerCase();
  if (!a || !b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

// A piece whose words reached over several rows: the rows of ink across
// its width are found (where the dark pixels are, row by row, along its
// slope), each is read as one line, and the row that reads most like the
// piece is where it really is — its baseline, height and (cleaner) words.
async function refine(canvas, l, usual) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const W = canvas.width;
  const H = canvas.height;
  const pad = Math.round(usual * 0.5);
  const yA = Math.max(0, Math.floor(l.span[0] - pad));
  const yB = Math.min(H - 1, Math.ceil(l.span[1] + pad));
  const xA = Math.max(0, Math.floor(l.x0));
  const xB = Math.min(W - 1, Math.ceil(l.x1));
  if (yB - yA < 4 || xB - xA < 4) return;
  const tilt = Math.abs(l.slope * (xB - xA));
  const top = Math.max(0, Math.floor(yA - tilt));
  const img = ctx.getImageData(xA, top, xB - xA + 1, Math.min(H, Math.ceil(yB + tilt + 1)) - top);
  // Dark pixels in each row, along the slope
  const counts = [];
  for (let y = yA; y <= yB; y++) {
    let n = 0;
    for (let x = xA; x <= xB; x += 2) {
      const yy = Math.round(y + l.slope * (x - l.x0)) - top;
      if (yy < 0 || yy >= img.height) continue;
      if (img.data[(yy * img.width + (x - xA)) * 4] < 128) n++;
    }
    counts.push(n);
  }
  const most = Math.max(...counts);
  if (!most) return;
  // Rows of ink: runs above a little of the most, small gaps bridged
  const bands = [];
  let start = -1;
  let gap = 0;
  const bridge = Math.max(3, usual * 0.15);
  counts.forEach((n, i) => {
    if (n > most * 0.08) {
      if (start < 0) start = i;
      gap = 0;
    } else if (start >= 0 && ++gap > bridge) {
      bands.push([start, i - gap]);
      start = -1;
      gap = 0;
    }
  });
  if (start >= 0) bands.push([start, counts.length - 1 - gap]);
  // Rows so close their ink touches: a run taller than a row and a half is
  // parted at its emptiest row (away from its ends), again until none is
  for (let k = 0; k < bands.length; k++) {
    const [b0, b1] = bands[k];
    if (b1 - b0 <= usual * 1.5) continue;
    let cut = -1;
    for (let r = Math.ceil(b0 + usual * 0.4); r <= b1 - usual * 0.4; r++) if (cut < 0 || counts[r] < counts[cut]) cut = r;
    if (cut < 0) continue;
    bands.splice(k, 1, [b0, cut - 1], [cut + 1, b1]);
    k--;
  }
  let best = null;
  const rows = [];
  for (const [b0, b1] of bands) {
    if (b1 - b0 < usual * 0.35) continue;
    // That row, cut out straight (a little room around it) and read
    const m = Math.round(usual * 0.3);
    const cy0 = Math.max(0, yA + b0 - m - Math.ceil(tilt));
    const cy1 = Math.min(H, yA + b1 + m + Math.ceil(tilt));
    const crop = document.createElement('canvas');
    crop.width = xB - xA + 1 + 2 * m;
    crop.height = cy1 - cy0;
    const cctx = crop.getContext('2d');
    cctx.fillStyle = '#ffffff';
    cctx.fillRect(0, 0, crop.width, crop.height);
    cctx.drawImage(canvas, xA, cy0, xB - xA + 1, cy1 - cy0, m, 0, xB - xA + 1, cy1 - cy0);
    let found = null;
    try { found = await readLine(crop); } catch { found = null; }
    crop.width = crop.height = 0;
    if (!found?.text || !Number.isFinite(found.baseline)) continue;
    const score = alike(found.text, l.text);
    rows.push({ found, cx: xA - m, cy: cy0 });
    if (!best || score > best.score) best = { score, found, cx: xA - m, cy: cy0 };
  }
  // None of its rows reads like it: a column of short cells one under the
  // other (a table's quantities, "2 / 6 / 1 / 3") taken for one upright
  // word and read as nonsense ("Ww rr ODN"). When each row reads surely on
  // its own, they're the lines — one each, in its place.
  if (best && best.score < 0.5 && rows.length >= 2 && rows.every(r => r.found.sure >= 80 && /[\p{L}\p{N}]/u.test(r.found.text))) {
    return rows.map(({ found, cx, cy }) => {
      const cap = Math.max(2, found.baseline - found.top);
      return { text: tidyAddress(found.text), x0: cx + found.left, x1: cx + found.right, y0: cy + found.baseline, y1: cy + found.baseline, cap, mono: false, sure: found.sure, slope: 0, words: [] };
    });
  }
  if (!best || best.score < 0.5) return;
  const { found, cx, cy } = best;
  // Only ever closer in: a row read taller than the piece (big print, with
  // a dark edge of the photo above it) keeps the piece's own place
  const cap = found.baseline - found.top;
  if (!(cap > 0) || cap > l.cap * 1.05) return;
  const x0 = cx + found.left;
  const x1 = cx + found.right;
  const base = cy + found.baseline; // (at its start)
  l.text = tidyAddress(found.text);
  l.x0 = x0;
  l.x1 = x1;
  l.y0 = base;
  l.y1 = base + l.slope * (x1 - x0);
  l.cap = Math.max(2, cap);
  if (Number.isFinite(found.sure)) l.sure = found.sure;
}

// One line of a page, read again on its own: cut from the page as it was
// (not made black on white), its letters drawn about 48px tall (or `size`), read as a
// single line. A second look from another angle: for each line, the reading
// Tesseract is surer of is the one kept. Returns { text, sure } or null.
export async function rereadLine(raw, l, size = 48) {
  const cap = Math.max(4, l.cap);
  const k = Math.max(0.25, Math.min(4, size / cap));
  const top = Math.min(l.y0, l.y1) - cap * 1.6;
  const bottom = Math.max(l.y0, l.y1) + cap * 0.7;
  const x0 = Math.max(0, l.x0 - cap * 0.6);
  const x1 = Math.min(raw.width, l.x1 + cap * 0.6);
  const y0 = Math.max(0, top);
  const y1 = Math.min(raw.height, bottom);
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  const pad = Math.round(cap * k * 0.5);
  const crop = document.createElement('canvas');
  crop.width = Math.round((x1 - x0) * k) + 2 * pad;
  crop.height = Math.round((y1 - y0) * k) + 2 * pad;
  const ctx = crop.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, crop.width, crop.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(raw, x0, y0, x1 - x0, y1 - y0, pad, pad, crop.width - 2 * pad, crop.height - 2 * pad);
  try {
    const found = await readLine(crop);
    return found?.text ? { text: found.text, sure: found.sure ?? 0 } : null;
  } finally {
    crop.width = crop.height = 0;
  }
}

// The reading most of a line's readings agree with (the one closest to all
// the others, letter by letter): on faded print each reading gets different
// letters wrong, and how sure Tesseract says it is didn't tell which was
// right — what most readings share usually is. Readings of a different line
// (a neighbour crept into the cut) don't count. Ties go to the surer one.
export function agreedReading(readings) {
  const all = readings.filter(r => r && r.text);
  if (all.length < 3) return all.sort((p, q) => (q.sure ?? 0) - (p.sure ?? 0))[0] || null;
  const same = all.filter(r => alike(r.text, all[0].text) >= 0.4);
  if (same.length < 3) return all[0];
  let best = null;
  for (const r of same) {
    const far = same.reduce((t, o) => (o === r ? t : t + (1 - alike(r.text, o.text))), 0);
    if (!best || far < best.far - 1e-9 || (Math.abs(far - best.far) < 1e-9 && (r.sure ?? 0) > (best.r.sure ?? 0))) best = { r, far };
  }
  return best.r;
}

// Several readings of one line voted on letter by letter: each reading is
// lined up against the one most agree with (agreedReading), and every
// letter (and every gap or extra letter) goes the way most readings go.
// Faded or tiny print gets different letters wrong in each reading
// ("Dade", "Dale", "Date"); a whole reading picked as it stands kept its
// own mistakes. Readings of a different line don't vote.
export function votedReading(readings) {
  // One reading far surer than all the others (25 and more), and no two of
  // those agreeing with each other: it stands as it is. A statement's
  // "31Jul2018", read right and 89 sure, was outvoted letter by letter by
  // four close-ups 24 to 60 sure and all different (the dashed rule over
  // it in their crop) into "3102018". Where the less sure ones agree —
  // "Cappuccino" three times against one sure "Cappuccing" — they still
  // outvote it.
  const all0 = readings.filter(r => r && r.text).slice().sort((p, q) => (q.sure ?? 0) - (p.sure ?? 0));
  if (all0.length >= 2 && (all0[0].sure ?? 0) - (all0[1].sure ?? 0) >= 25) {
    const rest = all0.slice(1).map(r => r.text.replace(/\s+/g, ' ').trim());
    if (new Set(rest).size === rest.length) return all0[0];
  }
  const pivot = agreedReading(readings);
  if (!pivot) return null;
  const all = readings.filter(r => r && r.text && (r === pivot || alike(r.text, pivot.text) >= 0.6));
  if (all.length < 3) return pivot;
  const p = pivot.text;
  // For each of the pivot's letters, and each gap before it (and the end),
  // what each reading has there
  const at = Array.from({ length: p.length }, () => new Map());
  const gaps = Array.from({ length: p.length + 1 }, () => new Map());
  const vote = (m, key) => m.set(key, (m.get(key) || 0) + 1);
  for (const r of all) {
    const t = r.text;
    // Edit distance table, then walked back to line t up against p
    const d = Array.from({ length: p.length + 1 }, () => new Uint16Array(t.length + 1));
    for (let i = 0; i <= p.length; i++) d[i][0] = i;
    for (let j = 0; j <= t.length; j++) d[0][j] = j;
    for (let i = 1; i <= p.length; i++) {
      for (let j = 1; j <= t.length; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (p[i - 1] === t[j - 1] ? 0 : 1));
      }
    }
    const letter = new Array(p.length).fill('');
    const extra = new Array(p.length + 1).fill('');
    let i = p.length;
    let j = t.length;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (p[i - 1] === t[j - 1] ? 0 : 1)) {
        letter[i - 1] = t[j - 1]; i--; j--;
      } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
        letter[i - 1] = ''; i--; // (left out in this reading)
      } else {
        extra[i] = t[j - 1] + extra[i]; j--;
      }
    }
    letter.forEach((c, k) => vote(at[k], c));
    extra.forEach((c, k) => vote(gaps[k], c));
  }
  const best = (m) => [...m.entries()].sort((x, y) => y[1] - x[1])[0][0];
  let text = best(gaps[0]);
  for (let k = 0; k < p.length; k++) text += best(at[k]) + best(gaps[k + 1]);
  text = headingI(tidyAddress(tidy(text.replace(/\s+/g, ' ').trim())));
  return text ? { text, sure: pivot.sure } : pivot;
}

// An email header's label put right (pictures of text are mostly Mail's
// printed header): a word one letter off a known label, before its colon,
// is that label ("Ta:" → "To:", "Subgect:" → "Subject:")
const LABELS = ['From', 'Subject', 'Date', 'To', 'Cc', 'Bcc', 'Reply-To', 'Sent'];
const oneOff = (a, b) => {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const rest = (x, y) => x.slice(i + (a.length >= b.length ? 1 : 0)) === y.slice(i + (b.length >= a.length ? 1 : 0));
  return rest(a, b);
};
export function headerLabel(text) {
  const m = /^\s*([A-Za-z-]{2,9})\s*:/.exec(text);
  if (!m) return text;
  const word = m[1].toLowerCase();
  const label = LABELS.find(l => l.toLowerCase() === word) || LABELS.filter(l => l.length > 2 || word.length === 2).find(l => oneOff(l.toLowerCase(), word));
  return label ? text.replace(m[1], label) : text;
}

// An email address as Tesseract reads small print: the "@" comes out as
// "gi", "fi" or "id" glued to the name, or goes missing ("norephnfi google
// cam"), ".com" as " cam", and the mail host a letter or two off ("gmall",
// "gaagle"). Where a known mail host stands before something that reads
// as "com", the address is put back together: the host spelled right,
// ".com" after it, and an "@" before it in place of what was read there (if
// the address has none). Common names in front ("noreply") are put right
// too. Only a known host is touched, so ordinary words stay as read.
const MAIL_HOSTS = ['gmail', 'googlemail', 'google', 'icloud', 'yahoo', 'outlook', 'hotmail', 'proton', 'protonmail', 'apple', 'amazon', 'paypal', 'chase', 'venmo', 'microsoft', 'facebook', 'linkedin'];
const MAIL_NAMES = ['noreply', 'no-reply', 'donotreply', 'do-not-reply', 'support', 'receipts', 'billing'];
const distance = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
};
// How far off a reading may be: none for short words, more for long ones
const slack = (word) => (word.length >= 6 ? 2 : word.length >= 4 ? 1 : 0);
const closest = (word, list) => {
  const w = word.toLowerCase();
  let best = null;
  list.forEach((name) => {
    const d = distance(w, name);
    if (d <= slack(name) && (!best || d < best.d)) best = { name, d };
  });
  return best?.name || null;
};
const AT_READ = /(?:[gqfy]i|id|[@©®])$/;
export function tidyAddress(text) {
  // (an address read in two pieces at its "@" — "olivia.carter@ gmail.com"
  // on small print — is one again)
  text = text.replace(/([A-Za-z0-9._+-]+@)\s+((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})(?![A-Za-z0-9@])/g, '$1$2');
  return text.replace(/(\S*?)( ?)([A-Za-z0-9]{2,})[ .,]{0,2}(c[ao0]m|c[o0]rn|c[o0]n|cem)\b/gi, (all, before, gap, word) => {
    // The host at the end of the word, as long a stretch of it as reads as
    // one (anything glued in front is the end of the name and the "@")
    for (let cut = 0; cut <= word.length - 2; cut++) {
      const host = closest(word.slice(cut), MAIL_HOSTS);
      if (!host) continue;
      // ("To:" and the space after it kept: only the word itself is the address)
      const lead = cut ? before + gap : '';
      const name = cut ? word.slice(0, cut) : before;
      // An "@" only where something was read in its place (glued on, or
      // just before a space): "visit google com" stays two words
      if (!name.includes('@') && AT_READ.test(name)) {
        const fixed = name.replace(AT_READ, '').replace(/([A-Za-z]+)$/, (n) => closest(n, MAIL_NAMES) || n);
        return `${lead}${fixed}@${host}.com`;
      }
      return `${lead}${name}${cut ? '' : gap}${host}.com`;
    }
    return all;
  });
}
