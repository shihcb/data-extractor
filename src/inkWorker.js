// A scan made plain black on white for reading (OCR), off the page's own
// thread (a whole page is millions of pixels). Sauvola's method: each
// pixel is ink when it's darker than a threshold set from the average and
// the spread of the pixels around it, t = mean × (1 + k (sd / 128 − 1)).
// Where the light is even and plain (paper) the spread is small and the
// threshold drops well below the average, so the grain of a photo or a
// scanner's noise stays white; across a letter's edge the spread is large
// and the threshold sits near the average, so faded print and print in a
// shadow still come out as clear ink. (The old rule, "darker than the
// average by 10", turned a noisy page's paper into black specks: on test
// scans it read 58% of the words, this 99.5%.)
// The window grows with the picture (the page is drawn bigger or smaller),
// and the sums come from running totals (a column's, then along the row),
// so it needs little more memory than the picture itself.
// A small picture drawn `grow` times larger, sharply (Lanczos, three lobes:
// each new pixel weighs the six old ones around it, along rows then down
// columns): the browser's own enlarging blurs small print's strokes into
// each other — 10px print on a screenshot read 51 of 64 test words drawn
// larger by the browser, 62 enlarged this way.
function enlarged(src, W0, H0, W, H) {
  const lanczos = (x) => {
    if (!x) return 1;
    if (x <= -3 || x >= 3) return 0;
    const p = Math.PI * x;
    return (3 * Math.sin(p) * Math.sin(p / 3)) / (p * p);
  };
  // For each new place along a side `to` long (from `from`): the first of
  // its six old pixels and their six weights (summing to 1)
  const taps = (from, to) => {
    const first = new Int32Array(to);
    const weights = new Float32Array(to * 6);
    for (let i = 0; i < to; i++) {
      const at = ((i + 0.5) * from) / to - 0.5;
      const f = Math.floor(at) - 2;
      first[i] = f;
      let sum = 0;
      for (let k = 0; k < 6; k++) { const w = lanczos(at - (f + k)); weights[i * 6 + k] = w; sum += w; }
      for (let k = 0; k < 6; k++) weights[i * 6 + k] /= sum;
    }
    return { first, weights };
  };
  const across = taps(W0, W);
  const down = taps(H0, H);
  const rows = new Float32Array(W * H0);
  for (let y = 0; y < H0; y++) {
    const o = y * W0;
    for (let x = 0; x < W; x++) {
      let v = 0;
      const f = across.first[x];
      for (let k = 0; k < 6; k++) v += src[o + Math.min(W0 - 1, Math.max(0, f + k))] * across.weights[x * 6 + k];
      rows[y * W + x] = v;
    }
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const f = down.first[y];
    for (let x = 0; x < W; x++) {
      let v = 0;
      for (let k = 0; k < 6; k++) v += rows[Math.min(H0 - 1, Math.max(0, f + k)) * W + x] * down.weights[y * 6 + k];
      out[y * W + x] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return out;
}

self.onmessage = (e) => {
  const { id, width: W0, height: H0, grow = 1 } = e.data;
  let { data } = e.data;
  const g0 = new Uint8Array(W0 * H0);
  for (let i = 0; i < W0 * H0; i++) g0[i] = (77 * data[i * 4] + 150 * data[i * 4 + 1] + 29 * data[i * 4 + 2]) >> 8;
  // (asked for larger: the grey picture enlarged, and a new one to fill)
  const W = grow > 1 ? Math.round(W0 * grow) : W0;
  const H = grow > 1 ? Math.round(H0 * grow) : H0;
  const g = grow > 1 ? enlarged(g0, W0, H0, W, H) : g0;
  if (grow > 1) data = new Uint8ClampedArray(W * H * 4);
  const R = Math.max(15, Math.min(40, Math.round(Math.min(W, H) / 100)));
  const K = 0.2;
  // A grainy photo (dim light, a phone's small sensor): every pixel off
  // from its neighbour, and the grain's darker dots came out as ink all
  // over — a page plain to the eye read as nothing at all. How grainy is
  // told from pixels a little apart (the usual step between them: print's
  // edges are few, so the middle one is the grain's); over a few grey
  // levels, the picture is smoothed first, each pixel the average of the
  // square around it, wider the grainier it is. Clean scans are left
  // exactly as they were.
  {
    const stride = Math.max(1, Math.floor((W * H) / 400000));
    const usualStep = (d) => {
      const steps = new Uint32Array(256);
      let n = 0;
      for (let i = 0; i + d < W * H; i += stride) { steps[Math.abs(g[i] - g[i + d])]++; n++; }
      let m = 0;
      for (let c = 0; m < 255 && (c += steps[m]) < n / 2;) m++;
      return m;
    };
    // (six pixels apart: a small photo is drawn larger to be read, and
    // its grain's dots with it — next-door pixels then differ by nothing)
    const grain = usualStep(6);
    const r = grain >= 20 ? 3 : grain >= 10 ? 2 : grain >= 5 ? 1 : 0;
    if (r) {
      // (rows, then columns: running sums)
      const tmp = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) {
        const o = y * W;
        let sum = 0;
        let cnt = 0;
        for (let x = 0; x <= Math.min(r, W - 1); x++) { sum += g[o + x]; cnt++; }
        for (let x = 0; x < W; x++) {
          tmp[o + x] = sum / cnt;
          if (x + r + 1 < W) { sum += g[o + x + r + 1]; cnt++; }
          if (x - r >= 0) { sum -= g[o + x - r]; cnt--; }
        }
      }
      for (let x = 0; x < W; x++) {
        let sum = 0;
        let cnt = 0;
        for (let y = 0; y <= Math.min(r, H - 1); y++) { sum += tmp[y * W + x]; cnt++; }
        for (let y = 0; y < H; y++) {
          g[y * W + x] = sum / cnt;
          if (y + r + 1 < H) { sum += tmp[(y + r + 1) * W + x]; cnt++; }
          if (y - r >= 0) { sum -= tmp[(y - r) * W + x]; cnt--; }
        }
      }
    }
  }
  // Light print on a dark ground (a dark page, a table's dark heading
  // row): there the ink is the lighter pixels. Told tile by tile (two
  // windows across): the ground is what most of a tile is, so where most of
  // it sits in the darker half of its own range (and it has a range: print
  // on it), the ground is dark. Eased between the tiles' middles, and only
  // where the pixel's own neighbourhood is dark too, so it follows a dark
  // band's edge and not the tiles'. (Read as it was, a dark page lost its
  // numbers: 56 of 64 test words, and a dark heading row most of its own.)
  const T = R * 2;
  const tw = Math.ceil(W / T);
  const th = Math.ceil(H / T);
  const dark = new Float32Array(tw * th);
  let anyDark = false;
  const hist = new Uint32Array(256);
  for (let ty = 0; ty < th; ty++) {
    for (let tx = 0; tx < tw; tx++) {
      hist.fill(0);
      const x1 = Math.min(W, (tx + 1) * T);
      const y1 = Math.min(H, (ty + 1) * T);
      for (let y = ty * T; y < y1; y++) for (let x = tx * T; x < x1; x++) hist[g[y * W + x]]++;
      const n = (x1 - tx * T) * (y1 - ty * T);
      let lo = 0;
      let hi = 255;
      for (let c = 0; lo < 255 && (c += hist[lo]) < n * 0.03;) lo++;
      for (let c = 0; hi > 0 && (c += hist[hi]) < n * 0.03;) hi--;
      if (hi - lo < 60) { dark[ty * tw + tx] = lo + hi < 200 ? 0.5 : 0; continue; } // (plain: as its neighbours say)
      const mid = (lo + hi) >> 1;
      let below = 0;
      for (let v = 0; v <= mid; v++) below += hist[v];
      if (below > n * 0.6) { dark[ty * tw + tx] = 1; anyDark = true; }
    }
  }
  const darkAt = (x, y) => {
    const gy = Math.min(th - 1, Math.max(0, (y + 0.5) / T - 0.5));
    const gx = Math.min(tw - 1, Math.max(0, (x + 0.5) / T - 0.5));
    const y0 = Math.floor(gy);
    const x0 = Math.floor(gx);
    const y1 = Math.min(th - 1, y0 + 1);
    const x1 = Math.min(tw - 1, x0 + 1);
    const fy = gy - y0;
    const fx = gx - x0;
    return (dark[y0 * tw + x0] * (1 - fx) + dark[y0 * tw + x1] * fx) * (1 - fy)
      + (dark[y1 * tw + x0] * (1 - fx) + dark[y1 * tw + x1] * fx) * fy;
  };
  // Each column's sum (and sum of squares) over rows y - R .. y + R
  const col = new Float64Array(W);
  const col2 = new Float64Array(W);
  const addRow = (y, sign) => {
    const o = y * W;
    for (let x = 0; x < W; x++) {
      const v = g[o + x];
      col[x] += sign * v;
      col2[x] += sign * v * v;
    }
  };
  for (let y = 0; y <= Math.min(R, H - 1); y++) addRow(y, 1);
  for (let y = 0; y < H; y++) {
    const rows = Math.min(H, y + R + 1) - Math.max(0, y - R);
    let sum = 0;
    let sum2 = 0;
    for (let x = 0; x <= Math.min(R, W - 1); x++) { sum += col[x]; sum2 += col2[x]; }
    for (let x = 0; x < W; x++) {
      const n = rows * (Math.min(W, x + R + 1) - Math.max(0, x - R));
      const mean = sum / n;
      const sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
      const k = (y * W + x) * 4;
      const f = 1 + K * (sd / 128 - 1);
      const v = anyDark && mean < 128 && darkAt(x, y) >= 0.5
        ? (255 - g[y * W + x] <= (255 - mean) * f ? 0 : 255)
        : (g[y * W + x] <= mean * f ? 0 : 255);
      data[k] = data[k + 1] = data[k + 2] = v;
      data[k + 3] = 255;
      // Slide along the row
      if (x + R + 1 < W) { sum += col[x + R + 1]; sum2 += col2[x + R + 1]; }
      if (x - R >= 0) { sum -= col[x - R]; sum2 -= col2[x - R]; }
    }
    // Slide the columns down a row
    if (y + R + 1 < H) addRow(y + R + 1, 1);
    if (y - R >= 0) addRow(y - R, -1);
  }
  // A table's ruled lines, a box's sides, a form's underlines: taken out
  // (runs of ink far longer than any letter's stroke, along rows and down
  // columns). Inside ruled cells Tesseract read nothing at all — it takes
  // a grid for a drawing: a bordered table gave 0 of its 32 words.
  // (Far longer than a letter whatever the print's size — a rule runs the
  // width of its table — and thin across: at three windows long, a small
  // read area lost its letters' stems and dashes, a heading its uprights.)
  if (e.data.rules !== false) {
    const LONG = Math.max(R * 8, 300);
    const THICK = Math.max(6, Math.round(R * 0.6));
    const ink = (x, y) => !data[(y * W + x) * 4];
    // Thin across at most of the places tried along it
    const thin = (count, at) => {
      let tried = 0;
      let ok = 0;
      for (let i = 0; i < count; i += 8) { tried++; if (at(i) <= THICK) ok++; }
      return ok >= tried * 0.8;
    };
    const ruled = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      let run = 0;
      for (let x = 0; x <= W; x++) {
        if (x < W && ink(x, y)) { run++; continue; }
        if (run >= LONG) {
          const x0 = x - run;
          const across = (i) => { let n = 0; for (let yy = Math.max(0, y - THICK); yy <= Math.min(H - 1, y + THICK); yy++) if (ink(x0 + i, yy)) n++; return n; };
          if (thin(run, across)) for (let i = x0; i < x; i++) ruled[y * W + i] = 1;
        }
        run = 0;
      }
    }
    for (let x = 0; x < W; x++) {
      let run = 0;
      for (let y = 0; y <= H; y++) {
        if (y < H && ink(x, y)) { run++; continue; }
        if (run >= LONG) {
          const y0 = y - run;
          const across = (i) => { let n = 0; for (let xx = Math.max(0, x - THICK); xx <= Math.min(W - 1, x + THICK); xx++) if (ink(xx, y0 + i)) n++; return n; };
          if (thin(run, across)) for (let i = y0; i < y; i++) ruled[i * W + x] = 1;
        }
        run = 0;
      }
    }
    for (let i = 0; i < W * H; i++) if (ruled[i]) { const k = i * 4; data[k] = data[k + 1] = data[k + 2] = 255; }
  }
  self.postMessage({ id, data, width: W, height: H }, [data.buffer]);
};
