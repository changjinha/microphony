/**
 * Microphony — engine/render.js
 * Scene → audio. Pure (no DOM, no Worker API): the Worker, the self-checks and any later tool call the same functions.
 * 장면 → 소리. 순수 함수: Worker, 자기 점검, 이후의 도구가 같은 함수를 호출.
 *
 * Engine boundary / 엔진 경계
 *   An engine takes (scene, source) and adds that source's contribution to the output on the listener's clock.
 *   Phase 1 has one engine, `paths` (basis + provider + translation → pathengine.js). A mode engine
 *   (frequency, decay, coupling per mode) or an offline 2-D grid solver registers here under another name and is
 *   chosen by `engineFor(scene)`; the scene document, signal handling, windowing and export stay the same.
 *   엔진은 (장면, 음원)을 받아 청자 시계 위의 출력에 그 음원의 몫을 더함. 모드 엔진이나 격자 시뮬레이션은 다른 이름으로 등록.
 */

import { isMoving, sceneDuration, sourcePositionAt } from '../core/scene.js';
import { convolveMulti } from '../dsp/fft.js';
import { makeBuiltin } from '../dsp/signals.js';
import { buildBasis } from './basis.js';
import { makeProvider } from './listener.js';
import { renderMoving, staticIR } from './pathengine.js';
import { makeTranslation } from './translate.js';

export const ENGINES = { paths: { staticIR, renderMoving } };
export const engineFor = () => 'paths';

/** Everything that depends on the scene but not on the signals. / 신호와 무관하게 장면만으로 정해지는 것 */
export function prepare(scene, { maxPaths, resources } = {}) {
  const sr = scene.sampleRate;
  const basis = buildBasis(scene.world, sr);
  const tr = makeTranslation(scene, sr, resources);
  const maxDelay = scene.render.irLength;
  const provider = makeProvider(scene, basis, { maxDist: basis.c * maxDelay, ...(maxPaths ? { maxPaths } : {}) });
  return { scene, sr, basis, tr, provider, maxDelay, irCache: new Map() };
}

/** Impulse response of a fixed source at `pos` (cached per position). / 위치 pos의 고정 음원 임펄스 응답 */
export function sourceIR(ctx, pos) {
  const key = Array.from(pos).join(',');
  let ir = ctx.irCache.get(key);
  if (!ir) { ir = staticIR(ctx.provider, ctx.basis, ctx.tr, pos, ctx.maxDelay); ctx.irCache.set(key, ir); }
  return ir;
}

/** Mono samples of one source's signal. `signals` maps a file signal's id to { channels }. / 음원 하나의 모노 신호 */
export function sourceSamples(scene, src, signals) {
  const sig = scene.signals.find((s) => s.id === src.signal);
  if (!sig) return null;
  let chans;
  if (sig.kind === 'builtin') chans = [makeBuiltin(sig.builtin.type, sig.builtin.params, scene.sampleRate)];
  else chans = signals?.get(sig.id)?.channels;
  if (!chans?.length) return null;
  if (src.channel === 'mix') {
    if (chans.length === 1) return { sig, x: chans[0] };
    const x = new Float32Array(chans[0].length);
    for (const c of chans) for (let i = 0; i < x.length; i++) x[i] += c[i] / chans.length;
    return { sig, x };
  }
  return { sig, x: chans[Math.min(chans.length - 1, src.channel)] };
}

/**
 * Render the scene, or the part of it EMITTED inside `window` = [t0, t1] seconds. Output sample 0 is listener time t0.
 * `resources` carries what the scene refers to but does not contain (the HRIR model).
 * Returns { channels: [L, R], sampleRate, stats }.
 * 장면 전체, 또는 [t0, t1] 사이에 방출된 부분을 렌더. 출력 표본 0은 청자 시각 t0.
 */
export function renderScene(scene, signals, { window, movingBudget = 0, movingWork = 0, movingInterp = 'cubic', movingCtx = null, fade = true, onProgress, resources, ctx = prepare(scene, { resources }) } = {}) {
  const started = Date.now();
  const { sr, basis, tr } = ctx;
  const t0 = window ? window[0] : 0;
  const t1 = window ? window[1] : sceneDuration(scene);
  const maxKern = [...basis.kernels, ...(movingCtx ? movingCtx.basis.kernels : [])].reduce((m, k) => Math.max(m, k.length), 1);
  const outLen = Math.max(1, Math.ceil((t1 - t0) * sr)) + Math.ceil(ctx.maxDelay * sr) + maxKern + 256;
  const out = [new Float32Array(outLen), new Float32Array(outLen)];
  let buses = null;
  const jobs = [];
  for (const src of scene.sources) {
    const s = sourceSamples(scene, src, signals);
    if (!s) continue;
    const start = s.sig.start;
    const a = Math.max(t0, start);
    const b = Math.min(t1, start + s.x.length / sr);
    if (!(b > a)) continue;
    const i0 = Math.round((a - start) * sr);
    const i1 = Math.min(s.x.length, Math.round((b - start) * sr));
    let x = s.x.subarray(i0, i1);
    if (fade && (i0 > 0 || i1 < s.x.length)) { // cut out of the middle: short fades so the cut does not click / 중간에서 자른 경우 짧은 페이드
      x = Float32Array.from(x);
      const f = Math.min(Math.round(0.005 * sr), x.length >> 1);
      for (let i = 0; i < f; i++) { const w = i / f; if (i0 > 0) x[i] *= w; if (i1 < s.x.length) x[x.length - 1 - i] *= w; }
    }
    jobs.push({ src, x, x0: Math.round((a - t0) * sr), tEmit0: start + i0 / sr, gain: Math.pow(10, src.gainDb / 20) });
  }
  let pathCount = 0;
  let dropped = 0;
  let kept = Infinity;
  const pos = new Float64Array(5);
  jobs.forEach((job, ji) => {
    const prog = onProgress ? (f) => onProgress((ji + f) / jobs.length) : undefined;
    if (isMoving(job.src)) {
      if (!buses) buses = tr.type === 'stereo' ? out : Array.from({ length: tr.buses }, () => new Float32Array(outLen + tr.latency));
      const mc = movingCtx || ctx;
      const r = renderMoving({ x: job.x, x0: job.x0, tEmit0: job.tEmit0, posAt: (t, o) => sourcePositionAt(job.src, t, o), provider: mc.provider, basis: mc.basis, tr, buses, gain: job.gain, budget: movingWork ? Math.max(24, Math.floor(movingWork / (job.x.length + maxKern))) : movingBudget, interp: movingInterp, maxDelay: mc.maxDelay, onProgress: prog });
      if (r.total > r.paths) kept = Math.min(kept, r.paths);
      pathCount += r.paths; dropped += r.total - r.paths;
    } else {
      sourcePositionAt(job.src, 0, pos);
      const ir = sourceIR(ctx, pos);
      pathCount += ir.used;
      const y = convolveMulti(job.x, ir.channels, prog);
      for (let ch = 0; ch < 2; ch++) {
        const o = out[ch], v = y[ch];
        const n = Math.min(v.length, outLen - job.x0);
        for (let i = 0; i < n; i++) o[job.x0 + i] += job.gain * v[i];
      }
    }
  });
  if (buses && buses !== out) {
    const fin = tr.finalize(buses);
    for (let ch = 0; ch < 2; ch++) { const o = out[ch], v = fin[ch]; for (let i = 0; i < outLen; i++) o[i] += v[i + tr.latency]; }
  }
  let peak = 0;
  for (const c of out) for (let i = 0; i < outLen; i++) { const v = Math.abs(c[i]); if (v > peak) peak = v; }
  // Drop the silent end (below −100 dB of the peak), but never cut into the emission window. / 끝의 무음을 잘라 냄
  let end = outLen;
  const floor = peak * 1e-5;
  const keep = Math.min(outLen, Math.ceil((t1 - t0) * sr));
  while (end > keep && Math.abs(out[0][end - 1]) <= floor && Math.abs(out[1][end - 1]) <= floor) end--;
  end = Math.min(outLen, end + Math.round(0.01 * sr));
  const notes = [...ctx.provider.notes];
  if (dropped > 0) notes.push({ key: 'note.movingBudget', value: kept });
  if (!Number.isFinite(peak)) notes.push({ key: 'note.nonFinite' });
  return { channels: out.map((c) => c.subarray(0, end)), sampleRate: sr, stats: { paths: pathCount, peak, ms: Date.now() - started, seconds: end / sr, sources: jobs.length, notes } };
}

/**
 * Preview: a short render plus what the monitor draws. `movingWork` bounds the cost of a moving source
 * (paths × samples); the number of paths kept follows from the length of the audition.
 *   mode 'test'   every source emits the chosen built-in test signal at t = 0
 *   mode 'scene'  the part of the scene emitted in [t0, t0 + length]
 * Returns { audio, ir, markers, stats }; `ir` and `markers` belong to the selected source (default: the first).
 * 미리듣기: 짧은 렌더와 모니터가 그릴 것.
 */
export function previewScene(scene, signals, { mode = 'test', testType = 'impulse', t0 = 0, length = 3, selected = null, movingWork = 15e6, resources } = {}) {
  let sc = scene;
  let window = [t0, t0 + length];
  if (mode === 'test') {
    const test = { id: '__test', name: 'test', kind: 'builtin', builtin: { type: testType, params: {} }, channels: 1, duration: 0, start: 0 };
    const x = makeBuiltin(testType, {}, scene.sampleRate);
    test.duration = x.length / scene.sampleRate;
    sc = { ...scene, signals: [test], sources: scene.sources.map((s) => ({ ...s, signal: '__test', channel: 'mix', motion: s.motion.start != null ? { ...s.motion, start: 0 } : s.motion })) };
    window = [0, test.duration];
  }
  const ctx = prepare(sc, { maxPaths: 200000, resources });
  // Moving sources are the expensive case. In a preview they get the strongest paths only, a 2-point interpolator and
  // one absorption band (the value nearest 1 kHz); the full render uses everything. / 움직이는 음원은 미리듣기에서 경량화
  let movingCtx = null;
  if (sc.sources.some(isMoving) && ctx.basis.bands > 1) {
    const abs = sc.world.medium.absorption;
    let best = 0;
    abs.freqs.forEach((f, i) => { if (Math.abs(Math.log(f / 1000)) < Math.abs(Math.log(abs.freqs[best] / 1000))) best = i; });
    movingCtx = prepare({ ...sc, world: { ...sc.world, medium: { ...sc.world.medium, absorption: { freqs: [abs.freqs[best]], dBPerMeter: [abs.dBPerMeter[best]] } } } }, { maxPaths: 200000, resources });
  }
  const result = renderScene(sc, signals, { window, movingWork, movingInterp: 'linear', movingCtx, ctx });
  const src = sc.sources.find((s) => s.id === selected) || sc.sources[0];
  let ir = null;
  let markers = new Float32Array(0);
  let sourcePos = null;
  if (src) {
    const pos = sourcePositionAt(src, window[0], new Float64Array(5));
    sourcePos = Array.from(pos);
    const r = sourceIR(ctx, pos);
    ir = r.channels.map((c) => trimTail(c));
    markers = pickMarkers(ctx, r.paths, ctx.provider.kind === 'wall' ? 5000 : 600);
  }
  return { audio: result.channels, sampleRate: result.sampleRate, ir, markers, sourcePos, stats: { ...result.stats, provider: { kind: ctx.provider.kind, count: ctx.provider.count, patches: ctx.provider.patches || 0 }, basis: { K: ctx.basis.K, n: ctx.basis.n } } };
}

function trimTail(c) {
  let peak = 0;
  for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (v > peak) peak = v; }
  let end = c.length;
  while (end > 1 && Math.abs(c[end - 1]) <= peak * 1e-4) end--;
  return c.slice(0, Math.min(c.length, end + 480));
}

/** The strongest paths as [x, y, z, gain, delay] rows for the monitor. / 가장 센 경로들을 모니터용 행으로 */
function pickMarkers(ctx, P, limit) {
  const { provider, basis, maxDelay } = ctx;
  const K = basis.K;
  const idx = [];
  const strength = new Float32Array(P.count);
  for (let i = 0; i < P.count; i++) {
    if (P.delay[i] > maxDelay) continue;
    let s = 0;
    for (let k = 0; k < K; k += basis.modes) s += Math.abs(P.gain[i * K + k]);
    strength[i] = s / basis.bands;
    idx.push(i);
  }
  let chosen = idx;
  if (idx.length > limit) {
    if (provider.kind === 'wall') { const step = idx.length / limit; chosen = Array.from({ length: limit }, (_, j) => idx[Math.floor(j * step)]); } else chosen = idx.sort((a, b) => strength[b] - strength[a]).slice(0, limit);
  }
  const out = new Float32Array(chosen.length * 5);
  const p = [0, 0, 0];
  chosen.forEach((i, j) => { provider.marker(i, P, p); out[j * 5] = p[0]; out[j * 5 + 1] = p[1]; out[j * 5 + 2] = p[2]; out[j * 5 + 3] = strength[i]; out[j * 5 + 4] = P.delay[i]; });
  return out;
}
