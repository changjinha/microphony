/**
 * Microphony — engine/worker.js
 * Module Worker around engine/render.js. The main thread only edits the scene and draws.
 * engine/render.js를 감싼 모듈 Worker. 메인 스레드는 조작과 그리기만 함.
 *
 * in   { type: 'signal', id, channels: Float32Array[] }      audio of a file signal (kept here)
 *      { type: 'dropSignal', id }
 *      { type: 'preview', job, scene, opts }                  → { type: 'preview', job, audio, ir, markers, sourcePos, stats, more }
 *        opts.total > opts.length (scene mode): when no source moves, the rest of [t0, t0 + total] follows in chunks
 *        of MORE_CHUNK s, one per task so a newer message cancels it:
 *                                                             → { type: 'previewMore', job, offset, channels, sampleRate, upTo, done } …
 *        offset = first output sample of the chunk (sample 0 = listener time t0); chunks overlap-add (tails).
 *        The rest hears the scene frozen at t0 + length: envelopes are held there, not followed (the full render
 *        follows everything). / 나머지는 t0 + length 시각에 멈춘 장면으로 (엔벨로프는 따라가지 않음, 전체 렌더는 모두 따름)
 *      { type: 'render', job, scene, window?, fade? }         → { type: 'progress', job, value } … { type: 'render', job, channels, sampleRate, stats }
 *                                                               (window + fade: false = one chunk of a parallel render)
 *      { type: 'hrirBuild', set }                             → { type: 'hrir', model }   (builds the model and keeps it)
 *      { type: 'hrirModel', model | null }                    a model built earlier
 * out  { type: 'error', job, request, message } when a request throws.
 */

import { buildHrirModel } from '../audio/hrir.js';
import { normalizeScene } from '../core/scene.js';
import { sceneAt, sourceMoves } from '../core/envelope.js';
import { prepare, previewScene, renderScene } from './render.js';

const MORE_CHUNK = 10; // seconds per continuation chunk / 이어 계산 한 조각의 길이
let more = null; // the running continuation / 진행 중인 이어 계산

const signals = new Map();
const resources = { hrir: null };
const tight = (a) => (a.byteOffset === 0 && a.byteLength === a.buffer.byteLength ? a : a.slice());

/** One chunk of the continuation, then the next as a new task (a newer preview, waiting in the queue, comes first). / 이어 계산 한 조각 */
function moreStep() {
  const c = more;
  if (!c) return;
  try {
    c.ctx ||= prepare(c.scene, { maxPaths: 200000, resources });
    const b = Math.min(c.end, c.t + MORE_CHUNK);
    const r = renderScene(c.scene, signals, { window: [c.t, b], fade: false, resources, ctx: c.ctx });
    const channels = r.channels.map(tight);
    const done = b >= c.end - 1e-9;
    self.postMessage({ type: 'previewMore', job: c.job, offset: Math.round((c.t - c.t0) * r.sampleRate), channels, sampleRate: r.sampleRate, upTo: b - c.t0, done }, channels.map((a) => a.buffer));
    c.t = b;
    if (done) more = null; else setTimeout(moreStep, 0);
  } catch (err) {
    more = null;
    self.postMessage({ type: 'error', job: c.job, request: 'previewMore', message: String(err?.message || err) });
  }
}

self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'signal') signals.set(m.id, { channels: m.channels });
    else if (m.type === 'dropSignal') signals.delete(m.id);
    else if (m.type === 'hrirModel') resources.hrir = m.model;
    else if (m.type === 'hrirBuild') { resources.hrir = buildHrirModel(m.set); self.postMessage({ type: 'hrir', model: resources.hrir }); }
    else if (m.type === 'preview') {
      more = null;
      const o = m.opts;
      const goOn = o.mode === 'scene' && o.total > o.length + 1e-6 && !m.scene.sources.some((s) => sourceMoves(m.scene, s));
      const r = previewScene(m.scene, signals, { ...o, resources, fade: !goOn });
      const audio = r.audio.map(tight);
      const ir = r.ir ? r.ir.map(tight) : null;
      self.postMessage({ type: 'preview', job: m.job, audio, ir, markers: r.markers, sourcePos: r.sourcePos, sampleRate: r.sampleRate, stats: r.stats, more: goOn ? { head: o.length, total: o.total } : null }, [...audio.map((a) => a.buffer), ...(ir ? ir.map((a) => a.buffer) : []), r.markers.buffer]);
      if (goOn) {
        const t1 = o.t0 + o.length;
        more = { job: m.job, scene: sceneAt(m.scene, t1, normalizeScene, 'all'), t0: o.t0, t: t1, end: o.t0 + o.total, ctx: null };
        setTimeout(moreStep, 0);
      }
    } else if (m.type === 'render') {
      let last = 0;
      const r = renderScene(m.scene, signals, {
        window: m.window || undefined, fade: m.fade !== false, resources,
        onProgress(v) { const now = Date.now(); if (now - last > 80) { last = now; self.postMessage({ type: 'progress', job: m.job, value: v }); } },
      });
      const channels = r.channels.map(tight);
      self.postMessage({ type: 'render', job: m.job, channels, sampleRate: r.sampleRate, stats: r.stats }, channels.map((a) => a.buffer));
    }
  } catch (err) {
    self.postMessage({ type: 'error', job: m.job, request: m.type, message: String(err?.message || err) });
  }
};
self.postMessage({ type: 'ready' });
