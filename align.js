/* 원곡 맞추기(pipe.py와 같은 계산). 입력: 악보 분석 결과 + 22050Hz 모노 PCM(Float32Array). */
const SR = 22050, NFFT = 2048, HOP = 220, NMEL = 64, FMAX = 8000, FR = SR / HOP;

/* ---- FFT(제자리, 반복형 radix-2) ---- */
const fftCache = new Map();
function fftPlan(n) {
  if (fftCache.has(n)) return fftCache.get(n);
  const rev = new Uint32Array(n), bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0, x = i; for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  const p = { rev, cos, sin }; fftCache.set(n, p); return p;
}
function fft(re, im, inverse) {
  const n = re.length, { rev, cos, sin } = fftPlan(n);
  for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  const sg = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let s = 0; s < n; s += size) {
      for (let k = 0, t = 0; k < half; k++, t += step) {
        const wr = cos[t], wi = sg * sin[t], a = s + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/* ---- 멜 필터(slaney, librosa와 동일) ---- */
function hzToMel(f) { const fsp = 200 / 3, minHz = 1000, minMel = minHz / fsp, ls = Math.log(6.4) / 27; return f >= minHz ? minMel + Math.log(Math.max(f, 1e-10) / minHz) / ls : f / fsp; }
function melToHz(m) { const fsp = 200 / 3, minHz = 1000, minMel = minHz / fsp, ls = Math.log(6.4) / 27; return m >= minMel ? minHz * Math.exp(ls * (m - minMel)) : fsp * m; }
function linspace(a, b, n) { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = a + (b - a) * i / (n - 1); return o; }
function melFilters() {
  const nb = NFFT / 2 + 1, fftf = linspace(0, SR / 2, nb), m0 = hzToMel(0), m1 = hzToMel(FMAX);
  const melf = Array.from(linspace(m0, m1, NMEL + 2), melToHz), filt = [];
  for (let i = 0; i < NMEL; i++) {
    const w = new Float64Array(nb), d0 = melf[i + 1] - melf[i], d1 = melf[i + 2] - melf[i + 1], en = 2 / (melf[i + 2] - melf[i]);
    let lo = -1, hi = -1;
    for (let k = 0; k < nb; k++) { const lower = -(melf[i] - fftf[k]) / d0, upper = (melf[i + 2] - fftf[k]) / d1; const v = Math.max(0, Math.min(lower, upper)) * en; w[k] = v; if (v > 0) { if (lo < 0) lo = k; hi = k; } }
    filt.push({ lo, hi, w });
  }
  return filt;
}
export const bandFreqs = () => Array.from(linspace(hzToMel(0), hzToMel(FMAX), NMEL), melToHz);

/* ---- 멜 스펙트로그램(center=True, 0 채움, periodic hann) — 실수 두 프레임을 복소 FFT 하나로 ---- */
function melspec(y, progress) {
  const pad = NFFT / 2, L = y.length + 2 * pad, nfr = 1 + Math.floor((L - NFFT) / HOP);
  const win = new Float64Array(NFFT); for (let i = 0; i < NFFT; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / NFFT);
  const filt = melFilters(), M = Array.from({ length: NMEL }, () => new Float32Array(nfr));
  const re = new Float64Array(NFFT), im = new Float64Array(NFFT), P1 = new Float64Array(NFFT / 2 + 1), P2 = new Float64Array(NFFT / 2 + 1);
  const at = i => { const j = i - pad; return j >= 0 && j < y.length ? y[j] : 0; };
  for (let f = 0; f < nfr; f += 2) {
    const s1 = f * HOP, s2 = (f + 1) * HOP, two = f + 1 < nfr;
    for (let i = 0; i < NFFT; i++) { re[i] = at(s1 + i) * win[i]; im[i] = two ? at(s2 + i) * win[i] : 0; }
    fft(re, im, false);
    for (let k = 0; k <= NFFT / 2; k++) {
      const k2 = (NFFT - k) % NFFT;
      const ar = (re[k] + re[k2]) / 2, ai = (im[k] - im[k2]) / 2, br = (im[k] + im[k2]) / 2, bi = -(re[k] - re[k2]) / 2;
      P1[k] = ar * ar + ai * ai; P2[k] = br * br + bi * bi;
    }
    for (let m = 0; m < NMEL; m++) {
      const { lo, hi, w } = filt[m]; let a = 0, b = 0;
      for (let k = lo; k <= hi; k++) { a += w[k] * P1[k]; b += w[k] * P2[k]; }
      M[m][f] = a; if (two) M[m][f + 1] = b;
    }
    if (progress && (f & 2047) === 0) progress(f / nfr);
  }
  return M;
}

/* ---- 가벼운 타악기 분리(멜 영역 중앙값 거르기) ---- */
function medTime(row, k) {   // 가장자리 값을 반복해 늘린 뒤 길이 k 창의 중앙값(정렬 창을 밀며)
  const h = k >> 1, n = row.length, out = new Float32Array(n), win = [];
  const val = i => row[Math.min(n - 1, Math.max(0, i))];
  const ins = v => { let lo = 0, hi = win.length; while (lo < hi) { const m = (lo + hi) >> 1; if (win[m] < v) lo = m + 1; else hi = m; } win.splice(lo, 0, v); };
  const del = v => { let lo = 0, hi = win.length; while (lo < hi) { const m = (lo + hi) >> 1; if (win[m] < v) lo = m + 1; else hi = m; } win.splice(lo, 1); };
  for (let i = -h; i <= h; i++) ins(val(i));
  for (let i = 0; i < n; i++) {
    out[i] = win[h];
    if (i + 1 < n) { del(val(i - h)); ins(val(i + h + 1)); }
  }
  return out;
}
function hpssMel(M, kt, kf, margin = 3) {
  const nm = M.length, n = M[0].length, H = M.map(r => medTime(r, kt)), out = M.map(() => new Float32Array(n)), h = kf >> 1, buf = new Float64Array(kf);
  for (let t = 0; t < n; t++) {
    for (let m = 0; m < nm; m++) {
      for (let j = 0; j < kf; j++) buf[j] = M[Math.min(nm - 1, Math.max(0, m - h + j))][t];
      buf.sort(); const P = buf[h], P2 = P * P, H2 = (margin * H[m][t]) ** 2;
      out[m][t] = M[m][t] * (P2 / (P2 + H2 + 1e-20));
    }
  }
  return out;
}

function envBand(M, f, lo, hi) {
  const rows = []; for (let m = 0; m < f.length; m++) if (f[m] >= lo && f[m] < hi) rows.push(m);
  const n = M[0].length; let mx = -Infinity;
  const S = rows.map(m => { const r = new Float64Array(n); for (let t = 0; t < n; t++) { r[t] = 10 * Math.log10(Math.max(M[m][t], 1e-10)); if (r[t] > mx) mx = r[t]; } return r; });
  const fl = mx - 80, e = new Float64Array(n);
  for (const r of S) for (let t = 0; t < n; t++) if (r[t] < fl) r[t] = fl;
  for (let t = 1; t < n; t++) { let s = 0; for (const r of S) s += Math.max(0, r[t] - r[t - 1]); e[t] = s / S.length; }
  let mean = 0; for (let t = 0; t < n; t++) mean += e[t]; mean /= n;
  let v = 0; for (let t = 0; t < n; t++) v += (e[t] - mean) ** 2; const sd = Math.sqrt(v / n) + 1e-9;
  for (let t = 0; t < n; t++) e[t] = (e[t] - mean) / sd;
  return e;
}

export function buildSeq(score) {
  return score.order.map(([i, p]) => {
    const b = score.bars[i], st = Math.min(p - 1, b.nst - 1);
    const xa = b.clefx && b.clefx > b.xa ? b.clefx + 4 : b.xa + 4;
    return { span: b.span, heads: b.heads[st], restx: b.restx[st], xa, xb: b.xb - 3, rest: b.rest, bar: i, pass: p };
  });
}
const HANN11 = Array.from({ length: 11 }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 1) / 12));
function trains(seq, bar, L) {
  const t = [new Float64Array(L), new Float64Array(L), new Float64Array(L)]; let pos = 0;
  for (const b of seq) {
    for (const h of b.heads) {
      const fp = Math.min(Math.max((h.x - b.xa) / Math.max(b.xb - b.xa, 1), 0), 0.999), i = Math.trunc((pos + fp) * bar * FR);
      if (i >= L) continue;
      if (h.k === 'K') t[0][i] = 1; else if (h.k === 'S' || h.k === 'T') t[1][i] = 1; else if (h.k === 'H') t[2][i] = 1;
    }
    pos += b.span;
  }
  return t.map(a => { const o = new Float64Array(L); for (let i = 0; i < L; i++) if (a[i]) for (let j = 0; j < 11; j++) { const q = i + 5 - j; if (q >= 0 && q < L) o[q] += HANN11[j]; } return o; });
}
const median = a => { const b = Float64Array.from(a).sort(), n = b.length; return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : NaN; };
const arange = (a, b, s) => { const n = Math.max(0, Math.ceil((b - a) / s)), o = []; for (let i = 0; i < n; i++) o.push(a + i * s); return o; };
function argmax(a) { let j = 0; for (let i = 1; i < a.length; i++) if (a[i] > a[j]) j = i; return j; }

export function analyzeAudio(score, y, opts = {}) {
  const prog = opts.progress || (() => {}), kt = opts.kt || 71, kf = opts.kf || 9;
  const f = bandFreqs();
  let M = melspec(y, p => prog(0.05 + 0.45 * p));
  prog(0.5); M = hpssMel(M, kt, kf); prog(0.62);
  const eK = envBand(M, f, 30, 150), eS = envBand(M, f, 150, 2500), eH = envBand(M, f, 5000, 8000);
  const [num, den] = score.timesig || [4, 4], bpmS = score.tempo;
  const seq = buildSeq(score), Nplay = seq.reduce((a, b) => a + b.span, 0);
  const LAG0 = Math.trunc(5 * FR), NLAG = LAG0 + Math.trunc(40 * FR), nE = eK.length + LAG0;
  const maxL = Math.trunc((Nplay * num * (4 / den) * 60 / (bpmS * 0.97) + 60) * FR) + 2;
  let n = 1; while (n < nE + maxL) n *= 2;
  // 원곡 쪽 FFT는 한 번만
  const E = [eK, eS, eH].map(e => { const re = new Float64Array(n), im = new Float64Array(n); for (let i = 0; i < e.length; i++) re[i + LAG0] = e[i]; fft(re, im, false); return { re, im }; });
  const W = [1, 1, 0.5];
  const re = new Float64Array(n), im = new Float64Array(n), re2 = new Float64Array(n), im2 = new Float64Array(n), cr = new Float64Array(n), ci = new Float64Array(n);
  function scAt(bpm) {
    const bar = num * (4 / den) * 60 / bpm, L = Math.trunc((Nplay * bar + 60) * FR), T = trains(seq, bar, L);
    re.fill(0); im.fill(0); re2.fill(0); im2.fill(0);
    for (let i = 0; i < L; i++) { re[i] = T[0][i]; im[i] = T[1][i]; re2[i] = T[2][i]; }
    fft(re, im, false); fft(re2, im2, false);
    for (let k = 0; k < n; k++) {
      const k2 = (n - k) % n;
      const Kr = (re[k] + re[k2]) / 2, Ki = (im[k] - im[k2]) / 2, Sr = (im[k] + im[k2]) / 2, Si = -(re[k] - re[k2]) / 2, Hr = re2[k], Hi = im2[k];
      // Σ w·E·conj(T)
      let r = 0, i_ = 0;
      r += W[0] * (E[0].re[k] * Kr + E[0].im[k] * Ki); i_ += W[0] * (E[0].im[k] * Kr - E[0].re[k] * Ki);
      r += W[1] * (E[1].re[k] * Sr + E[1].im[k] * Si); i_ += W[1] * (E[1].im[k] * Sr - E[1].re[k] * Si);
      r += W[2] * (E[2].re[k] * Hr + E[2].im[k] * Hi); i_ += W[2] * (E[2].im[k] * Hr - E[2].re[k] * Hi);
      cr[k] = r; ci[k] = i_;
    }
    fft(cr, ci, true);
    const C = new Float64Array(NLAG); for (let j = 0; j < NLAG; j++) C[j] = cr[j] / L;
    return C;
  }
  const maxOf = a => { let m = -Infinity; for (const v of a) if (v > m) m = v; return m; };
  const g1 = arange(bpmS * 0.97, bpmS * 1.03, 0.1), s1 = g1.map((b, i) => { prog(0.62 + 0.25 * i / g1.length); return maxOf(scAt(b)); });
  const b1 = g1[argmax(s1)], g2 = arange(b1 - 0.15, b1 + 0.151, 0.01), s2 = g2.map((b, i) => { prog(0.87 + 0.1 * i / g2.length); return maxOf(scAt(b)); });
  const bpm = g2[argmax(s2)], C = scAt(bpm), i0 = argmax(C);
  let T0 = (i0 - LAG0) / FR; const beat = 60 / bpm * (4 / den), bar = num * beat;
  const cand = [];
  for (let kk = -6; kk <= 6; kk++) {
    if (!kk) continue; const j = Math.trunc(Math.round((T0 + kk * beat) * FR)) + LAG0;
    if (j >= 0 && j < C.length) { let m = -Infinity; for (let q = Math.max(0, j - 4); q < Math.min(C.length, j + 5); q++) m = Math.max(m, C[q]); cand.push([kk, m]); }
  }
  let sec = cand[0]; for (const c of cand) if (c[1] > sec[1]) sec = c;
  const contrast = C[i0] / sec[1];
  // 마디 첫 박 킥으로 정밀 위치
  const DB = []; let pos = 0;
  for (const b of seq) {
    const hs = b.heads.filter(h => 'KSH'.includes(h.k));
    if (hs.length && b.span === 1) {
      const x1 = Math.min(...hs.map(h => h.x));
      if (x1 - b.xa < 0.1 * (b.xb + 3 - b.xa) && !b.restx.some(r => r < x1 - 1) && hs.some(h => h.k === 'K' && Math.abs(h.x - x1) < 2)) DB.push(pos);
    }
    pos += b.span;
  }
  const fineVal = T => { let s = 0, c = 0; for (const p of DB) { const i = Math.round((T + p * bar) * FR); if (i >= 1 && i < eK.length - 1) { s += Math.max(eK[i - 1], eK[i], eK[i + 1]); c++; } } return c ? s / c : -1e9; };
  const T0c = T0, Ts = arange(T0c - beat / 2, T0c + beat / 2 + 1e-9, 0.005), Rv = Ts.map(fineVal), jb = argmax(Rv);
  T0 = Ts[jb];
  let far = -Infinity; Ts.forEach((t, j) => { if (Math.abs(t - T0) > 0.04 && Rv[j] > far) far = Rv[j]; });
  const fineContrast = far > 0 ? Rv[jb] / far : 9.9;
  // 파형 급상승으로 마지막 보정(±35ms)
  const w4 = Math.trunc(0.004 * SR), cs = new Float64Array(y.length + 1);
  for (let i = 0; i < y.length; i++) cs[i + 1] = cs[i] + y[i] * y[i];
  const hL = Math.floor(w4 / 2), hR = w4 - 1 - Math.floor((w4 - 1) / 2);   // np.convolve 'same' 정렬
  const le = i => { const a = Math.max(0, i - hL), b = Math.min(y.length, i + hR + 1); return 10 * Math.log10((cs[b] - cs[a]) / w4 + 1e-12); };
  const att = [], W_ = Math.trunc(0.035 * SR);
  for (const p of DB) {
    const i = Math.trunc((T0 + p * bar) * SR);
    if (W_ + w4 < i && i < y.length - W_ - w4) {
      const s0 = i - W_ - w4, len = 2 * W_ + w4; let best = -Infinity, bj = 0;
      for (let j = 0; j < len - w4; j++) { const r = le(s0 + j + w4) - le(s0 + j); if (r > best) { best = r; bj = j; } }
      if (best > 6) att.push((bj + Math.floor(w4 / 2) - W_) / SR);
    }
  }
  const T0env = T0, T0w = T0 + (att.length >= 5 ? median(att) : 0);
  prog(1);
  return { bpm, bpmScore: bpmS, T0coarse: T0c, T0env, T0: T0w, contrast, second: sec[0], fineContrast, num, den, Nplay, nDown: DB.length, nAtt: att.length, attMed: att.length ? median(att) * 1000 : null };
}
