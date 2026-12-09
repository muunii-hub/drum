/* MuPDF(mupdf.js)로 페이지의 선·사각형·글자를 PyMuPDF get_drawings / rawdict와 같은 꼴로 추출 */
export function extractPage(mupdf, page) {
  const hl = [], vl = [], rects = [], spans = [];
  const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  function handle(path, ctm, width) {
    // 하위 경로별 점 목록
    const subs = []; let cur = null;
    path.walk({
      moveTo(x, y) { cur = { pts: [apply(ctm, x, y)], curve: false, closed: false }; subs.push(cur); },
      lineTo(x, y) { if (!cur) { cur = { pts: [], curve: false, closed: false }; subs.push(cur); } cur.pts.push(apply(ctm, x, y)); },
      curveTo(x1, y1, x2, y2, x3, y3) { if (!cur) return; cur.curve = true; cur.pts.push(apply(ctm, x3, y3)); },
      closePath() { if (cur) { cur.closed = true; } },
    });
    for (const s of subs) {
      const p = s.pts;
      if (s.curve) { // 곡선 도형은 크기만(반복 점 등)
        const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
        rects.push({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), curve: true });
        continue;
      }
      let q = p;
      if (q.length === 5 && Math.abs(q[0][0] - q[4][0]) < 1e-3 && Math.abs(q[0][1] - q[4][1]) < 1e-3) q = q.slice(0, 4);
      if (q.length === 4 && (s.closed || p.length === 5)) {
        // 사각형(re) 또는 사변형(qu) → 감싸는 사각형
        const xs = q.map(v => v[0]), ys = q.map(v => v[1]);
        const r = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
        const w = r.x1 - r.x0, h = r.y1 - r.y0;
        if (w < 7 && h > 3 && h > 3 * w) vl.push([(r.x0 + r.x1) / 2, r.y0, r.y1, w]);
        else if (h < 1.2 && w > 2) hl.push([(r.y0 + r.y1) / 2, r.x0, r.x1, h]);
        rects.push(r);
        continue;
      }
      for (let i = 1; i < p.length; i++) seg(p[i - 1], p[i], width);
      if (s.closed && p.length > 2) seg(p[p.length - 1], p[0], width);
    }
  }
  function seg(a, b, w) {
    if (Math.abs(a[1] - b[1]) < 0.3 && Math.abs(a[0] - b[0]) > 2) hl.push([a[1], Math.min(a[0], b[0]), Math.max(a[0], b[0]), w]);
    else if (Math.abs(a[0] - b[0]) < 0.3 && Math.abs(a[1] - b[1]) > 3) vl.push([a[0], Math.min(a[1], b[1]), Math.max(a[1], b[1]), Math.max(w, 0.1)]);
  }
  const scaleOf = m => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const dev = new mupdf.Device({
    fillPath(path, evenOdd, ctm) { handle(path, ctm, 0); },
    strokePath(path, stroke, ctm) { handle(path, ctm, stroke.getLineWidth() * scaleOf(ctm)); },
  });
  page.run(dev, mupdf.Matrix.identity);
  dev.close();
  // 글자: 줄 안에서 글꼴·크기가 바뀌면 새 묶음(span)
  const st = page.toStructuredText('preserve-whitespace,preserve-ligatures');
  let line = null, span = null;
  st.walk({
    beginLine() { line = []; span = null; },
    onChar(c, origin, font, size, quad) {
      const fname = font.getName();
      if (!span || span.font !== fname || Math.abs(span.size - size) > 1e-3) { span = { font: fname, size, chars: [] }; spans.push(span); }
      const xs = [quad[0], quad[2], quad[4], quad[6]], ys = [quad[1], quad[3], quad[5], quad[7]];
      span.chars.push({ c, ox: origin[0], oy: origin[1], x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
    },
    endLine() { span = null; },
  });
  return { hl, vl, rects, spans };
}
