/* 분석 작업 스레드(모듈 워커): 화면이 멈추지 않도록 무거운 계산을 여기서 함 */
import * as mupdf from './mupdf.js';
import { runAnalysis } from './run.js';

self.onmessage = e => {
  const { id, pdf, pcm, bpmHint } = e.data;
  let last = 0;
  const progress = (p, stage) => { const now = Date.now(); if (now - last > 150 || p >= 1) { last = now; self.postMessage({ id, type: 'progress', p, stage }); } };
  try {
    const res = runAnalysis(mupdf, new Uint8Array(pdf), pcm, bpmHint, progress);
    self.postMessage({ id, type: 'done', res });
  } catch (err) {
    self.postMessage({ id, type: 'error', message: String(err && err.message || err) });
  }
};
self.postMessage({ type: 'ready' });
