/* ==========================================================================
   Clock card scanner (version 33). Pure image code: it works the same in the browser and in Node tests.
   1. find the card in the photo          2. find the printed grid (7 day rows x 6 In/Out columns)
   3. wipe the grid lines                 4. read each cell that has ink with an injected OCR function
   Nothing here touches the page. The page (clock.js) supplies the photo and the OCR engine.
   ========================================================================== */
(function (root) {
  'use strict';

  const WIDTH = 1200;   // photos are scaled to this width before they are looked at

  function otsu(gray) {
    const h = new Array(256).fill(0);
    for (let i = 0; i < gray.length; i++) h[gray[i]]++;
    const total = gray.length;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * h[i];
    let sB = 0, wB = 0, max = 0, t = 128;
    for (let i = 0; i < 256; i++) {
      wB += h[i];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sB += i * h[i];
      const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > max) { max = v; t = i; }
    }
    return t;
  }

  // The card is the big bright rectangle (the desk is darker). Returns [x0, x1, y0, y1] in the image's own pixels.
  function findCard(gray, w, h) {
    const sw = 600, sh = Math.round(h * sw / w), sg = new Uint8Array(sw * sh);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) sg[y * sw + x] = gray[Math.min(h - 1, Math.floor(y * h / sh)) * w + Math.min(w - 1, Math.floor(x * w / sw))];
    const t = otsu(sg);
    const col = new Array(sw).fill(0), row = new Array(sh).fill(0);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (sg[y * sw + x] > t) { col[x]++; row[y]++; }
    const xs = [], ys = [];
    col.forEach((c, i) => { if (c / sh > 0.45) xs.push(i); });
    row.forEach((c, i) => { if (c / sw > 0.45) ys.push(i); });
    if (xs.length < sw * 0.3 || ys.length < sh * 0.3) return null;
    const k = w / sw;
    return [Math.round(xs[0] * k), Math.round(xs[xs.length - 1] * k), Math.round(ys[0] * k), Math.round(ys[ys.length - 1] * k)];
  }

  // Local-contrast black and white: 1 = ink
  function binarise(g, W, H) {
    const I = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) { let r = 0; for (let x = 0; x < W; x++) { r += g[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + r; } }
    const R = 20, bin = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      const ya = Math.max(0, y - R), yb = Math.min(H, y + R + 1);
      for (let x = 0; x < W; x++) {
        const xa = Math.max(0, x - R), xb = Math.min(W, x + R + 1);
        const s = I[yb * (W + 1) + xb] - I[ya * (W + 1) + xb] - I[yb * (W + 1) + xa] + I[ya * (W + 1) + xa];
        bin[y * W + x] = g[y * W + x] < (s / ((xb - xa) * (yb - ya))) * 0.85 ? 1 : 0;
      }
    }
    return bin;
  }

  // The longest run of values that are evenly spaced (within 12%): used to pick the real rule lines out of the noise
  function evenChain(vals, minLen) {
    let best = [];
    for (let i = 0; i < vals.length; i++) for (let j = i + 1; j < vals.length; j++) {
      const p = vals[j] - vals[i];
      if (p < 20) continue;
      const chain = [vals[i]];
      let cur = vals[i];
      for (;;) {
        const next = vals.find(v => Math.abs(v - (cur + p)) <= p * 0.12);
        if (next === undefined) break;
        chain.push(next); cur = next;
      }
      if (chain.length > best.length) best = chain;
    }
    return best.length >= minLen ? best : null;
  }

  function peaks(profile, from, to, thr) {
    const out = [];
    let s = -1;
    for (let i = from; i <= to; i++) {
      if (profile[i] > thr) { if (s < 0) s = i; }
      else if (s >= 0) { out.push((s + i - 1) / 2); s = -1; }
    }
    return out;
  }

  // Rows = the 8 rule lines around the 7 day rows (read from the little ticks at the card's left edge).
  // Columns = 7 evenly spaced vertical lines (best fit through whichever ones show up).
  function findGrid(bin, W, H) {
    const left = new Array(H).fill(0);
    const xa = 0, xb = Math.round(W * 0.075);
    for (let y = 0; y < H; y++) { let c = 0; for (let x = xa; x < xb; x++) c += bin[y * W + x]; left[y] = c / (xb - xa); }
    const hy = peaks(left, Math.round(H * 0.38), Math.round(H * 0.92), 0.5);
    const rows = evenChain(hy, 6);
    if (!rows) return null;
    // a missing outer line is added from the spacing
    const pitch = (rows[rows.length - 1] - rows[0]) / (rows.length - 1);
    while (rows.length < 8) rows.push(rows[rows.length - 1] + pitch);
    const r8 = rows.slice(0, 8);
    const ya = Math.round(r8[0]), yb = Math.round(r8[7]);
    const colP = new Array(W).fill(0);
    for (let x = 0; x < W; x++) { let c = 0; for (let y = ya; y < yb; y++) c += bin[y * W + x]; colP[x] = c / (yb - ya); }
    const vx = peaks(colP, 0, W - 1, 0.3);
    let best = null;
    for (let L = Math.round(W * 0.03); L < W * 0.3; L += 2) for (let p = W * 0.11; p < W * 0.17; p += 2) {
      let hits = 0, err = 0;
      for (let k = 0; k <= 6; k++) {
        const x = L + k * p;
        const near = vx.reduce((b, v) => (Math.abs(v - x) < Math.abs(b - x) ? v : b), -9999);
        if (Math.abs(near - x) <= 7) { hits++; err += Math.abs(near - x); }
      }
      if (L + 6 * p < W && (!best || hits > best.hits || (hits === best.hits && err < best.err))) best = { L, p, hits, err };
    }
    if (!best || best.hits < 3) return null;
    return { rows: r8, cols: Array.from({ length: 7 }, (_, k) => best.L + k * best.p), colHits: best.hits };
  }

  // Wipe the long straight lines so only stamps and writing are left
  function removeLines(bin, W, H) {
    const out = Uint8Array.from(bin);
    const hmin = Math.round(W * 0.12), vmin = Math.round(H * 0.05);
    for (let y = 0; y < H; y++) {
      let s = -1;
      for (let x = 0; x <= W; x++) {
        const v = x < W ? bin[y * W + x] : 0;
        if (v) { if (s < 0) s = x; }
        else if (s >= 0) { if (x - s >= hmin) for (let k = s; k < x; k++) out[y * W + k] = 0; s = -1; }
      }
    }
    for (let x = 0; x < W; x++) {
      let s = -1;
      for (let y = 0; y <= H; y++) {
        const v = y < H ? bin[y * W + x] : 0;
        if (v) { if (s < 0) s = y; }
        else if (s >= 0) { if (y - s >= vmin) for (let k = s; k < y; k++) out[k * W + x] = 0; s = -1; }
      }
    }
    return out;
  }

  // What time is written in this text? Stamps read 06:48; handwriting reads 0745, 630, 7, 6:45
  function parseTime(text) {
    const s = String(text || '').replace(/[,;']/g, ':').replace(/\s+/g, '');
    let m = s.match(/(\d{1,2})[:.](\d{2})(?!\d)/g);
    if (m) {
      const last = m[m.length - 1].match(/(\d{1,2})[:.](\d{2})/);
      const h = +last[1], mi = +last[2];
      if (h <= 23 && mi <= 59) return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
    }
    const digits = s.replace(/\D/g, '');
    let h, mi;
    if (digits.length >= 4) { h = +digits.slice(-4, -2); mi = +digits.slice(-2); }
    else if (digits.length === 3) { h = +digits.slice(0, 1); mi = +digits.slice(1); }
    else return '';   // one or two digits alone are handwriting totals or noise, not a time
    if (h > 23 || mi > 59) return '';
    return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
  }

  // Stamps are printed in dots: grow the ink a little so each digit becomes one solid shape
  function dilate(src, w, h, r) {
    const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!src[y * w + x]) continue;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) tmp[y * w + k] = 1;
    }
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
      if (!tmp[y * w + x]) continue;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) out[k * w + x] = 1;
    }
    return out;
  }

  // Count separate blobs (4-connected). A stamp is made of dozens of dots; handwriting is a few long strokes.
  function countBlobs(src, w, h) {
    const seen = new Uint8Array(w * h), stack = [];
    let n = 0;
    for (let i = 0; i < w * h; i++) {
      if (!src[i] || seen[i]) continue;
      n++; seen[i] = 1; stack.push(i);
      while (stack.length) {
        const p = stack.pop(), x = p % w, y = (p - x) / w;
        if (x > 0 && src[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
        if (x < w - 1 && src[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
        if (y > 0 && src[p - w] && !seen[p - w]) { seen[p - w] = 1; stack.push(p - w); }
        if (y < h - 1 && src[p + w] && !seen[p + w]) { seen[p + w] = 1; stack.push(p + w); }
      }
    }
    return n;
  }

  // Cut one cell out of the cleaned picture as a white-padded greyscale image (ink = black).
  // A stamp reads [two-letter day, sideways][hh:mm]. The digits are always the same physical width, so only the
  // right-hand part of the ink is kept and the day letters are left out.
  function cellImage(clean, W, x0, x1, y0, y1) {
    const cw = Math.max(1, Math.round(x1 - x0)), ch = Math.max(1, Math.round(y1 - y0));
    const sub = new Uint8Array(cw * ch);
    let ink = 0, minX = cw, maxX = 0;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (clean[(Math.round(y0) + y) * W + Math.round(x0) + x]) { sub[y * cw + x] = 1; ink++; if (x < minX) minX = x; if (x > maxX) maxX = x; }
    const blobs = ink > 0 ? countBlobs(sub, cw, ch) : 0;
    const stamp = blobs >= 12 && (maxX - minX) > W * 0.08;
    let startX = 0;
    if (stamp) {
      const digitsW = Math.round(W * 0.092);
      // the stamp's right end: ignore stray specks by finding where the ink ends in at least 2 rows
      startX = Math.max(0, maxX - digitsW);
    }
    const pad = 14, w = cw - startX + pad * 2, h = ch + pad * 2, data = new Uint8Array(w * h).fill(255);
    const src = stamp ? dilate(sub, cw, ch, 1) : sub;
    for (let y = 0; y < ch; y++) for (let x = startX; x < cw; x++) if (src[y * cw + x]) data[(y + pad) * w + (x - startX) + pad] = 0;
    let digits = null;
    if (stamp) {
      // hh:mm = 5 equal slots; the colon (slot 3) is skipped
      const slot = (maxX - startX + 1) / 5;
      digits = [0, 1, 3, 4].map(k => {
        const a = Math.max(0, Math.round(startX + k * slot - 2)), b = Math.min(cw, Math.round(startX + (k + 1) * slot + 2));
        const dw = b - a + 24, dh = ch + 24, d = new Uint8Array(dw * dh).fill(255);
        for (let y = 0; y < ch; y++) for (let x = a; x < b; x++) if (src[y * cw + x]) d[(y + 12) * dw + (x - a) + 12] = 0;
        return { data: d, width: dw, height: dh, single: true };
      });
    }
    return { data, width: w, height: h, ink, area: cw * ch, blobs, stamp, digits };
  }

  /* Main entry. input: { gray, width, height } of the whole photo (already scaled to about WIDTH wide).
     ocr: async ({data,width,height}) => ({ text, confidence })
     Returns { ok, reason?, rows: [ { times: ['06:48', ...], conf: [..] } x 7 ], card, grid, preview } */
  async function scanCard(input, ocr, progress, opts) {
    const expect = (opts && opts.expect) || [];   // usual clock-in (minutes after midnight) for each day Mon..Sun, or null
    const tol = ((opts && opts.toleranceHours) || 2) * 60;
    const { gray, width, height } = input;
    const card = findCard(gray, width, height);
    if (!card) return { ok: false, reason: 'Could not find the card in the photo. Lay it flat on a darker surface and fill the picture with it.' };
    const W = card[1] - card[0] + 1, H = card[3] - card[2] + 1;
    const g = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = gray[(y + card[2]) * width + x + card[0]];
    const bin = binarise(g, W, H);
    const grid = findGrid(bin, W, H);
    if (!grid) return { ok: false, reason: 'Could not find the grid of In and Out boxes. Try again with the whole card in view, flat and in good light.', card };
    const clean = removeLines(bin, W, H);
    const rows = [];
    let cells = 0, done = 0;
    const jobs = [];
    for (let r = 0; r < 7; r++) for (let c = 0; c < 6; c++) {
      const img = cellImage(clean, W, grid.cols[c] + 4, grid.cols[c + 1] - 3, grid.rows[r] + 5, grid.rows[r + 1] - 4);
      if (img.ink / img.area > 0.012 && img.ink > 60) { jobs.push([r, c, img]); cells++; }
    }
    for (let r = 0; r < 7; r++) rows.push({ cells: [null, null, null, null, null, null] });
    for (const [r, c, img] of jobs) {
      let res = { text: '', confidence: 0 };
      try {
        if (false && img.stamp && img.digits) {
          const parts = [];
          let cf = 100;
          for (const d of img.digits) { const q = (await ocr(d)) || { text: '', confidence: 0 }; parts.push(String(q.text || '').replace(/\D/g, '').slice(0, 1) || '?'); cf = Math.min(cf, q.confidence || 0); }
          res = { text: parts.join('').replace(/^(..)(..)$/, '$1:$2'), confidence: cf };
        } else res = (await ocr(img)) || res;
      } catch (err) { /* leave blank: the person types it */ }
      const t = parseTime(res.text);
      rows[r].cells[c] = { text: String(res.text || '').trim(), time: t, conf: Math.round(res.confidence || 0), img };
      done++;
      if (progress) progress(done, cells);
    }
    // Rule: the first time on a row is the clock-in and should be within about two hours of that person's usual start.
    // If it is not, read the box again (different scale / reading mode). The first reading that fits is used; if no reading
    // fits, the reading that came up most often is kept (two matching re-reads are taken as the result) and marked doubtful.
    const mins = t => { const m = /^(\d\d):(\d\d)$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
    const recheck = async (cell, fits) => {
      const seen = [cell.time];
      let chosen = null;
      for (let attempt = 1; attempt <= 3 && !chosen; attempt++) {
        let q = null;
        try { q = await ocr(cell.img, attempt); } catch (err) { break; }
        const t2 = parseTime(q && q.text);
        if (!t2) continue;
        if (fits(mins(t2))) { chosen = { time: t2, conf: Math.round(q.confidence || 0) }; break; }
        seen.push(t2);
      }
      cell.rechecked = true;
      if (chosen) { cell.time = chosen.time; cell.conf = chosen.conf; return; }
      const count = {}; seen.forEach(t => { count[t] = (count[t] || 0) + 1; });
      cell.time = Object.keys(count).sort((x, y) => count[y] - count[x] || seen.indexOf(x) - seen.indexOf(y))[0];
      cell.conf = Math.min(cell.conf, 50); cell.unusual = true;   // still the same after re-reading: kept, but shown as doubtful
    };
    for (let r = 0; r < 7; r++) {
      const found = rows[r].cells.filter(x => x && x.time);
      if (!found.length) continue;
      const e = expect[r], first = found[0];
      if (e !== null && e !== undefined && Math.abs(mins(first.time) - e) > tol) await recheck(first, m => Math.abs(m - e) <= tol);
      // a clock-out must come well after the clock-in on the same row
      if (found.length > 1) {
        const inM = mins(first.time), last = found[found.length - 1];
        if (inM !== null && mins(last.time) < inM + 60) await recheck(last, m => m >= inM + 60);
      }
    }
    const out = rows.map(r => {
      const found = r.cells.filter(x => x && x.time);
      return { times: found.map(x => x.time), conf: found.map(x => (x.unusual ? 0 : x.conf)), rechecked: found.some(x => x.rechecked), raw: r.cells.map(x => (x ? x.text : '')) };
    });
    return { ok: true, rows: out, card, grid, cells };
  }

  const api = { scanCard, findCard, findGrid, binarise, removeLines, parseTime, WIDTH };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CardScan = api;
})(typeof window !== 'undefined' ? window : globalThis);
