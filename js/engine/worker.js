/**
 * Microphony — engine/worker.js
 * Module Worker around engine/render.js. The main thread only edits the scene and draws.
 * engine/render.js를 감싼 모듈 Worker. 메인 스레드는 조작과 그리기만 함.
 *
 * in   { type: 'signal', id, channels: Float32Array[] }      audio of a file signal (kept here)
 *      { type: 'dropSignal', id }
 *      { type: 'preview', job, scene, opts }                  → { type: 'preview', job, audio, ir, markers, sourcePos, stats }
 *      { type: 'render', job, scene, window?, fade? }         → { type: 'progress', job, value } … { type: 'render', job, channels, sampleRate, stats }
 *                                                               (window + fade: false = one chunk of a parallel render)
 *      { type: 'hrirBuild', set }                             → { type: 'hrir', model }   (builds the model and keeps it)
 *      { type: 'hrirModel', model | null }                    a model built earlier
 * out  { type: 'error', job, request, message } when a request throws.
 */

import { buildHrirModel } from '../audio/hrir.js';
import { previewScene, renderScene } from './render.js';

const signals = new Map();
const resources = { hrir: null };
const tight = (a) => (a.byteOffset === 0 && a.byteLength === a.buffer.byteLength ? a : a.slice());

self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'signal') signals.set(m.id, { channels: m.channels });
    else if (m.type === 'dropSignal') signals.delete(m.id);
    else if (m.type === 'hrirModel') resources.hrir = m.model;
    else if (m.type === 'hrirBuild') { resources.hrir = buildHrirModel(m.set); self.postMessage({ type: 'hrir', model: resources.hrir }); }
    else if (m.type === 'preview') {
      const r = previewScene(m.scene, signals, { ...m.opts, resources });
      const audio = r.audio.map(tight);
      const ir = r.ir ? r.ir.map(tight) : null;
      self.postMessage({ type: 'preview', job: m.job, audio, ir, markers: r.markers, sourcePos: r.sourcePos, sampleRate: r.sampleRate, stats: r.stats }, [...audio.map((a) => a.buffer), ...(ir ? ir.map((a) => a.buffer) : []), r.markers.buffer]);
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
