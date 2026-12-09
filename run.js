/* 악보 읽기 + 원곡 맞추기를 한 번에. 작업 스레드와 화면 스레드(예비) 양쪽에서 씀. */
import { parseScore } from './scoreparse.js';
import { analyzeAudio } from './align.js';

export function runAnalysis(mupdf, pdfBytes, pcm, bpmHint, progress) {
  const prog = progress || (() => {});
  prog(0.01, 'score');
  const score = parseScore(mupdf, pdfBytes, { progress: p => prog(0.01 + 0.07 * p, 'score') });
  if (!score.bars.length) return { ok: false, reason: 'noscore' };
  const heads = score.bars.reduce((a, b) => a + b.heads.flat().length, 0);
  if (heads < 8) return { ok: false, reason: 'noscore' };
  const tempoPrinted = score.tempo;
  if (!(score.tempo > 0)) { if (bpmHint > 0) score.tempo = bpmHint; else return { ok: false, reason: 'notempo', bars: score.bars.length }; }
  const al = analyzeAudio(score, pcm, { progress: p => prog(0.08 + 0.92 * p, 'audio') });
  const [num, den] = score.timesig || [4, 4];
  return {
    ok: true,
    map: {
      v: 1, pv: 2, at: Date.now(),
      sizes: score.sizes,
      bars: score.bars.map(b => ({ n: b.n, span: b.span, page: b.page, sys: b.sys, top: +b.top.toFixed(2), bot: +b.bot.toFixed(2), xa: +b.xa.toFixed(2), xb: +b.xb.toFixed(2) })),
      order: score.order,
      T0: al.T0, bpm: al.bpm, num, den,
      tempoPrinted, totalPrinted: score.totalPrinted,
      conf: { contrast: al.contrast, fineContrast: al.fineContrast, nDown: al.nDown, nAtt: al.nAtt },
      marks: score.marks, issues: score.issues,
    },
  };
}
