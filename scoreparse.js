/* 드럼 악보 PDF 읽기(score2.py와 같은 규칙). mupdf.js가 준 선·글자로 마디·음표·반복을 찾고 연주 순서를 만든다. */
import { extractPage } from './extract.js';

const MUSIC_HINT = ['MScore', 'Bravura', 'Leland', 'Opus', 'Helsinki', 'Maestro', 'Petrucci', 'Engraver', 'Sonata',
  'Emmentaler', 'Reprise', 'Jazz', 'Inkpen', 'Norfolk', 'Broadway', 'Finale'];
const SONATA_SIG = new Set([...'œŒ‰∑¿≈Ó']);
const HEAD_FILLED = new Set(['œ', String.fromCodePoint(0xE0A4)]);
const HEAD_X = new Set([...'¿yYOT', ...[0xE0A9, 0xE0B3, 0xE0A8, 0xE0B4, 0xE0A2].map(c => String.fromCodePoint(c))]);
const HEADS = new Set([...HEAD_FILLED, ...HEAD_X]);
const RESTS = new Set([...'ŒÓ‰≈®∑î']); for (let c = 0xE4E0; c < 0xE500; c++) RESTS.add(String.fromCodePoint(c));
const MAC_HI = 'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';
const macChar = o => o < 128 ? String.fromCharCode(o) : [...MAC_HI][o - 128];
const norm = o => (o >= 0xF020 && o <= 0xF0FF) ? o - 0xF000 : o;
const baseFont = f => f.replace(/^[A-Z]{6}\+/, '');
const isDigit = s => /^[0-9]+$/.test(s);
const median = a => { const b = [...a].sort((x, y) => x - y), n = b.length; return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : NaN; };

function classifyFonts(pagesRaw) {
  const cnt = new Map();
  for (const pr of pagesRaw) for (const s of pr.spans) {
    const f = baseFont(s.font); if (!cnt.has(f)) cnt.set(f, new Map());
    const m = cnt.get(f);
    for (const c of s.chars) { const o = norm(c.c.codePointAt(0)); m.set(o, (m.get(o) || 0) + 1); }
  }
  const info = {};
  for (const [f, m] of cnt) {
    let tot = 0, uni = 0, mac = 0, smufl = 0;
    for (const [k, v] of m) {
      tot += v; const ch = String.fromCodePoint(k);
      if (SONATA_SIG.has(ch)) uni += v;
      if (k < 256 && SONATA_SIG.has(macChar(k)) && !SONATA_SIG.has(ch)) mac += v;
      if (k >= 0xE000 && k <= 0xF8FF) smufl += v;
    }
    const named = MUSIC_HINT.some(h => f.includes(h));
    if (smufl > 0.3 * tot) info[f] = ['smufl', false];
    else if (mac > uni && mac >= 3) info[f] = ['sonata', true];
    else if (uni >= 3 || named) info[f] = ['sonata', false];
    else info[f] = ['text', false];
  }
  return info;
}

function findStaves(hl) {
  const rows = new Map();
  for (const [y, x0, x1] of hl) { const k = Math.round(y * 10) / 10; if (!rows.has(k)) rows.set(k, []); rows.get(k).push([x0, x1]); }
  const ys = [];
  for (const [y, segs] of rows) {
    segs.sort((a, b) => a[0] - b[0] || a[1] - b[1]); let cur = null; const spans = [];
    for (const [a, b] of segs) { if (cur && a <= cur[1] + 3) cur[1] = Math.max(cur[1], b); else { if (cur) spans.push(cur); cur = [a, b]; } }
    spans.push(cur);
    for (const [a, b] of spans) if (b - a > 60) ys.push([y, a, b]);
  }
  ys.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
  const staves = [], used = new Set();
  for (let i = 0; i < ys.length; i++) {
    if (used.has(i)) continue; const [y, a] = ys[i];
    for (let j = i + 1; j < ys.length; j++) {
      const s = ys[j][0] - y;
      if (s < 3.2) continue; if (s > 8) break;
      if (Math.abs(ys[j][1] - a) > 15) continue;
      const grp = [i, j];
      while (grp.length < 5) {
        const last = ys[grp[grp.length - 1]][0];
        let m = -1;
        for (let q = 0; q < ys.length; q++) if (!used.has(q) && Math.abs(ys[q][0] - (last + s)) < 0.22 * s && Math.abs(ys[q][1] - a) < 15) { m = q; break; }
        if (m < 0) break; grp.push(m);
      }
      if (grp.length === 5) {
        grp.forEach(g => used.add(g));
        staves.push({ top: y, bot: ys[grp[4]][0], sp: (ys[grp[4]][0] - y) / 4, x0: Math.min(...grp.map(g => ys[g][1])), x1: Math.max(...grp.map(g => ys[g][2])) });
        break;
      }
    }
  }
  staves.sort((a, b) => a.top - b.top);
  return staves;
}

export function parseScore(mupdf, bytes, opts = {}) {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf');
  const np = doc.countPages(), raws = [], sizes = [];
  for (let i = 0; i < np; i++) { const pg = doc.loadPage(i); const b = pg.getBounds(); sizes.push({ w: b[2] - b[0], h: b[3] - b[1] }); raws.push(extractPage(mupdf, pg)); if (opts.progress) opts.progress((i + 1) / np); }
  const finfo = classifyFonts(raws);
  const out = { pages: [], sizes, tempo: null, timesig: null, marks: [], fonts: Object.fromEntries(Object.entries(finfo).map(([k, v]) => [k, v[0]])) };
  raws.forEach((raw, pno) => {
    const { hl, vl, rects } = raw;
    const staves = findStaves(hl);
    const glyphs = [], texts = [];
    for (const s of raw.spans) {
      const f = baseFont(s.font); const [kind, mac] = finfo[f] || ['text', false];
      const chars = s.chars.map(c => {
        const o = norm(c.c.codePointAt(0)); let ch = (mac && o < 256) ? macChar(o) : String.fromCodePoint(o);
        if (o >= 0xE080 && o <= 0xE089) ch = String(o - 0xE080);
        return [ch, c];
      });
      if (kind === 'sonata' || kind === 'smufl') for (const [ch, c] of chars) if (ch.trim()) glyphs.push({ ch, x: (c.x0 + c.x1) / 2, x0: c.x0, x1: c.x1, y: c.oy });
      const t = chars.map(([ch]) => ch).join('');
      if (t.trim()) texts.push({ t: t.trim(), x0: Math.min(...s.chars.map(c => c.x0)), x1: Math.max(...s.chars.map(c => c.x1)), y0: Math.min(...s.chars.map(c => c.y0)), y1: Math.max(...s.chars.map(c => c.y1)), music: kind !== 'text' });
    }
    // 템포·표시글자
    const lineText = new Map();
    for (const t of texts) { const k = Math.round(t.y1); if (!lineText.has(k)) lineText.set(k, []); lineText.get(k).push(t); }
    for (const k of [...lineText.keys()].sort((a, b) => a - b)) {
      const s = lineText.get(k).sort((a, b) => a.x0 - b.x0).map(t => t.t).join('');
      const m = s.match(/=\s*(\d{2,3}(?:\.\d+)?)/);
      if (m && out.tempo == null) out.tempo = parseFloat(m[1]);
      for (const kw of ['D.S', 'D.C', 'Coda', 'CODA', 'Fine', 'To Coda', 'Segno']) if (s.includes(kw)) out.marks.push([pno + 1, kw, s.slice(0, 40)]);
    }
    // 줄(시스템) 묶기
    const vspan = (i, j) => { const a = staves[i], b = staves[j], tol = 0.35 * a.sp; return vl.some(([x, y0, y1]) => Math.abs(y0 - a.top) < tol && Math.abs(y1 - b.bot) < tol); };
    const systems = []; let i = 0;
    while (i < staves.length) { let j = i; while (j + 1 < staves.length && staves[j + 1].top - staves[j].bot < 14 * staves[j].sp && vspan(i, j + 1)) j++; systems.push(staves.slice(i, j + 1)); i = j + 1; }
    const page = { systems: [] };
    const headsAll = glyphs.filter(g => HEADS.has(g.ch));
    for (const sysSt of systems) {
      const st0 = sysSt[0], sp = st0.sp, tol = 0.3 * sp;
      const isBar = (x, y0, y1, st) => {
        if (!(Math.abs(y0 - st.top) < tol || sysSt.some(s2 => Math.abs(y0 - s2.top) < tol))) return false;
        if (!(Math.abs(y1 - st.bot) < tol || sysSt.some(s2 => Math.abs(y1 - s2.bot) < tol))) return false;
        if (!(y0 <= st.top + tol && y1 >= st.bot - tol)) return false;
        for (const h of headsAll) if (Math.abs(h.x - x) < 0.9 * sp && (Math.abs(h.y - y0) < 0.8 * sp || Math.abs(h.y - y1) < 0.8 * sp)) return false;
        return st.x0 - 2 <= x && x <= st.x1 + 2;
      };
      const bl = vl.filter(([x, y0, y1]) => isBar(x, y0, y1, st0)).map(([x, , , w]) => [x, w]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const groups = [];
      for (const [x, w] of bl) { const g = groups[groups.length - 1]; if (g && x - g[g.length - 1][0] < 1.3 * sp) g.push([x, w]); else groups.push([[x, w]]); }
      const dotsNear = (xa, xb, side) => {
        const pts = glyphs.filter(g => '.·•'.includes(g.ch) || g.ch === String.fromCodePoint(0xE044)).map(g => ({ x: g.x, y: g.y }));
        for (const r of rects) { const w = r.x1 - r.x0, h = r.y1 - r.y0; if (0.2 * sp < w && w < 0.9 * sp && 0.2 * sp < h && h < 0.9 * sp) pts.push({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 }); }
        const ok = new Set();
        for (const p of pts) {
          const pos = (p.y - st0.top) / sp, dx = side === 'R' ? p.x - xb : xa - p.x;
          if (dx > 0 && dx < 1.4 * sp && (Math.abs(pos - 1.5) < 0.3 || Math.abs(pos - 2.5) < 0.3)) ok.add(Math.round(pos * 2) / 2);
        }
        return ok.has(1.5) && ok.has(2.5);
      };
      const barsX = groups.map(g => { const xa = g[0][0], xb = g[g.length - 1][0]; return { x: xb, xa, thick: g.some(([, w]) => w > 1.2), repL: dotsNear(xa, xb, 'L'), repR: dotsNear(xa, xb, 'R') }; });
      let edges = [{ x: st0.x0, repR: false, repL: false, thick: false }, ...barsX];
      if (barsX.length && barsX[0].x - st0.x0 < 1.5 * sp) edges = barsX;
      const meas = [];
      for (let e = 0; e + 1 < edges.length; e++) {
        const a = edges[e], b = edges[e + 1], xa = a.x, xb = b.x;
        if (xb - xa < 1.5 * sp) continue;
        const per = [];
        for (const st of sysSt) {
          const sg = glyphs.filter(g => xa < g.x && g.x < xb && st.top - 4 * st.sp < g.y && g.y < st.bot + 2.6 * st.sp);
          const heads = [];
          for (const g of sg) {
            if (!HEADS.has(g.ch)) continue;
            const pos = Math.round((g.y - st.top) / st.sp * 2) / 2;
            const k = HEAD_FILLED.has(g.ch) ? (pos >= 3 ? 'K' : (pos >= 1.0 && pos <= 2.0 ? 'S' : 'T')) : (pos >= 4 ? 'P' : 'H');
            heads.push({ x: Math.round(g.x * 10) / 10, pos, k });
          }
          const rests = sg.filter(g => RESTS.has(g.ch));
          const mid = st.top + 2 * st.sp, sp_ = st.sp;
          const hbarOk = (x0, x1, yc, h) => h > 0.4 * sp_ && x1 - x0 > 4 * sp_ && Math.abs(yc - mid) < 0.5 * sp_ && xa < x0 && x1 < xb;
          const hbar = !heads.length && (rects.some(r => hbarOk(r.x0, r.x1, (r.y0 + r.y1) / 2, r.y1 - r.y0)) || hl.some(([y, x0, x1, w]) => hbarOk(x0, x1, y, w)));
          let num = null;
          if (hbar) {
            const cx = (xa + xb) / 2;
            let cand = glyphs.filter(g => /^[0-9]$/.test(g.ch) && Math.abs(g.x - cx) < 0.25 * (xb - xa) && st.top - 4 * sp_ < g.y && g.y < st.top).map(g => ({ s: g.ch, x: g.x, y: g.y }));
            for (const t of texts) if (isDigit(t.t) && Math.abs((t.x0 + t.x1) / 2 - cx) < 0.25 * (xb - xa) && st.top - 4 * sp_ < t.y1 && t.y1 < st.top + 0.5 * sp_) cand.push({ s: t.t, x: t.x0, y: t.y1 });
            if (cand.length){
              /* 오선에 가장 가까운 줄의 숫자만(위쪽 템포 숫자 등과 섞이지 않게) */
              const ym = Math.max(...cand.map(c => c.y)); cand = cand.filter(c => Math.abs(c.y - ym) < 0.6 * sp_);
              num = parseInt(cand.sort((p, q) => p.x - q.x).map(c => c.s).join(''), 10);
            }
          }
          const clefs = sg.filter(g => g.x < xa + 6 * st.sp && !HEADS.has(g.ch) && !RESTS.has(g.ch) && Math.abs((g.y - st.top) / st.sp - 2) <= 1.6);
          per.push({ heads, rests: rests.length, restx: rests.map(g => Math.round(g.x * 10) / 10), mm: hbar ? num : null, hbar, clefx: clefs.length ? Math.max(...clefs.map(g => g.x1)) : null });
        }
        if (!per.some(p => p.heads.length || p.rests || p.hbar)) continue;
        meas.push({ xa, xb, startRep: !!a.repR, endRep: !!b.repL, endThick: !!b.thick, staves: per });
      }
      const nums = texts.filter(t => /^\d{1,3}$/.test(t.t) && t.x0 < st0.x0 + 3 * sp && st0.top - 5 * sp < t.y1 && t.y1 <= st0.top + 0.5 * sp);
      // 1·2번 괄호
      const hooked = h => vl.some(([x, y0, y1]) => Math.abs(x - h[1]) < 1.0 * sp && Math.abs(y0 - h[0]) < 0.6 * sp && 0.8 * sp < y1 - y0 && y1 - y0 < 4 * sp);
      const cands = [...texts.map(t => [t.t, t.x0, t.x1, t.y0, t.y1]), ...glyphs.filter(g => '12'.includes(g.ch)).map(g => [g.ch, g.x0, g.x1, g.y - sp, g.y])];
      const voltas = new Map();
      for (const [tt, x0, x1, y0, y1] of cands) {
        const m = tt.match(/^([12])\.?$/);
        if (!m || x0 < st0.x0 - sp || !(st0.top - 7 * sp < y1 && y1 < st0.top - 0.5 * sp)) continue;   /* 줄 맨 앞이라도 괄호 선이 있으면 괄호 */
        const line = hl.filter(h => h[0] < y1 && h[0] > y0 - 2 * sp && h[1] - 1.5 * sp < x0 && x0 < h[2] && h[2] - h[1] > 3 * sp && hooked(h));
        if (line.length) { const v = [parseInt(m[1]), Math.min(...line.map(h => h[1])), Math.max(...line.map(h => h[2]))]; voltas.set(v.join(','), v); }
      }
      for (const [v, x, xe] of voltas.values()) {
        for (let k = 0; k < meas.length; k++) {
          const m = meas[k];
          if (m.xa - sp <= x && x < m.xb - sp) { m.voltaStart = v; for (const m2 of meas.slice(k)) if (m2.xa < xe - sp) m2.volta = v; break; }
        }
      }
      if (out.timesig == null) {
        const tsd = glyphs.filter(g => /^[0-9]$/.test(g.ch) && g.x < st0.x0 + 12 * sp && st0.top - sp < g.y && g.y < st0.bot + sp);
        const up = tsd.filter(g => (g.y - st0.top) / sp < 2), dn = tsd.filter(g => (g.y - st0.top) / sp >= 2);
        if (up.length && dn.length) out.timesig = [parseInt(up[0].ch), parseInt(dn[0].ch)];
        else if (glyphs.some(g => 'cC'.includes(g.ch) && g.x < st0.x0 + 12 * sp)) out.timesig = [4, 4];
      }
      page.systems.push({ staves: sysSt.map(s => ({ top: s.top, bot: s.bot, sp: s.sp })), x0: st0.x0, x1: st0.x1, firstNum: nums.length ? parseInt(nums[0].t) : null, measures: meas });
    }
    out.pages.push(page);
  });
  const bars = [], issues = []; let n = 1;
  out.pages.forEach((p, pi) => p.systems.forEach((s, si) => {
    if (s.firstNum != null && s.firstNum !== n) issues.push(`p${pi + 1} 줄${si + 1}: 인쇄 번호 ${s.firstNum} ≠ 센 번호 ${n}`);
    for (const m of s.measures) {
      const span = Math.max(...m.staves.map(st => st.mm || 1));
      bars.push({ n, span, page: pi, sys: si, top: s.staves[0].top, bot: s.staves[s.staves.length - 1].bot, xa: m.xa, xb: m.xb, nst: m.staves.length,
        heads: m.staves.map(st => st.heads), restx: m.staves.map(st => st.restx), clefx: m.staves[0].clefx,
        rest: m.staves.every(st => !st.heads.length), startRep: m.startRep, endRep: m.endRep, voltaStart: m.voltaStart || null, volta: m.volta || null });
      n += span;
    }
  }));
  out.bars = bars; out.issues = issues; out.totalPrinted = n - 1;
  out.order = playOrder(bars);
  return out;
}

export function playOrder(bars) {
  const N = bars.length, order = []; let i = 0, rep = 0, passn = 1, guard = 0; const taken = new Map();
  const starts = []; bars.forEach((b, k) => { if (b.voltaStart) starts.push([k, b.voltaStart]); });
  for (const [k, v] of starts) {
    if (starts.some(([k2, v2]) => k2 > k && v2 > v)) {
      let e = null; for (let q = k; q < N; q++) if (bars[q].endRep) { e = q; break; }
      if (e != null) for (let q = k; q <= e; q++) bars[q].volta = v;
    }
  }
  const maxv = Math.max(1, ...bars.map(b => b.volta || 1));
  while (i < N && guard < 20000) {
    guard++; const b = bars[i];
    if (b.startRep && passn === 1) rep = i;
    const v = b.volta;
    if (v != null && v !== passn) { i++; continue; }
    order.push([i, passn]);
    let anyV = false; for (let k = rep; k <= i; k++) if (bars[k].volta) { anyV = true; break; }
    const need = anyV ? Math.max(1, maxv - 1) : 1;
    if (b.endRep && (taken.get(i) || 0) < need) { taken.set(i, (taken.get(i) || 0) + 1); passn++; i = rep; continue; }
    if (b.endRep) { passn = 1; rep = i + 1; }
    i++;
    if (v != null && passn > 1 && (i >= N || bars[i].volta == null)) { passn = 1; rep = i; }
  }
  return order;
}
