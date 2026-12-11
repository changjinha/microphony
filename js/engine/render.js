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

import { ENVELOPE_HOP, makeSourcePositionAt, runWeight, sceneAt, sourceEnvelopes, sourceGainAt, sourceMoves, sourcePassthrough, switchTracks, worldEnvelopes, worldKey } from '../core/envelope.js';
import { normalizeScene, sceneDuration, sourcePositionAt } from '../core/scene.js';
import { convolveMulti } from '../dsp/fft.js';
import { makeBuiltin } from '../dsp/signals.js';
import { buildBasis, pathStrength } from './basis.js';
import { sphereFactors } from './geometry.js';
import { makeProvider } from './listener.js';
import { renderMoving, staticIR } from './pathengine.js';
import { makeTranslation } from './translate.js';
import { worldAxes } from './world.js';

export const ENGINES = { paths: { staticIR, renderMoving } };
export const engineFor = () => 'paths';

/** Everything that depends on the scene but not on the signals. / 신호와 무관하게 장면만으로 정해지는 것 */
export function prepare(scene, { maxPaths, resources } = {}) {
  const sr = scene.sampleRate;
  const basis = buildBasis(scene.world, sr, { halves: sphereFactors(scene.world) });
  const tr = makeTranslation(scene, sr, resources);
  const maxDelay = scene.render.irLength;
  const provider = makeProvider(scene, basis, { maxDist: basis.c * maxDelay, ...(maxPaths ? { maxPaths } : {}) });
  return { scene, sr, basis, tr, provider, maxDelay, irCache: new Map() };
}

/**
 * Impulse response of a fixed source at `pos` (cached per position). `opts` as staticIR's: the factor on the direct
 * path, or the direct path alone (passthrough). / 위치 pos의 고정 음원 임펄스 응답
 */
export function sourceIR(ctx, pos, opts = {}) {
  const key = `${opts.direct ?? 1}|${opts.directOnly ? 1 : 0}|${Array.from(pos).join(',')}`;
  let ir = ctx.irCache.get(key);
  if (!ir) { ir = staticIR(ctx.provider, ctx.basis, ctx.tr, pos, ctx.maxDelay, opts); ctx.irCache.set(key, ir); }
  return ir;
}

/**
 * Passthrough (scene source field `passthrough` p ∈ [0, 1], with its envelope; a follower of a pair uses its
 * leader's). THE ONE PLACE WHERE SOUND DOES NOT GO THROUGH THE WORLD. For a source emitting x(t):
 *     out = p(t)·x(t) on its own ear, unchanged + world( (1 − p(t))·x ) along the direct path + world(x) along all others
 * "Its own ear": channel 0 → left, 1 → right, 'mix' or any other channel → both. No delay, no filter, no distance
 * loss, no translation, whatever the listener's yaw; only the source's gain (and the block weight of an envelope
 * render, so the runs still add up to it once). The direct path is the first to arrive (pathengine.js directPath).
 * p = 0 is the plain render; p = 1 with a stereo file as a pair of sources in open flat space gives back the file.
 * Not physics: between 0 and 1 the undelayed file and the direct sound delayed by r/c are mixed and can comb; the
 * direct sound is near 26 dB above the 1 m level when the source sits on the listener (5 cm, MIN_DISTANCE); nothing
 * is matched or compensated.
 * 통과: 세계를 거치지 않는 유일한 길. 직접음의 p만큼을 신호 그대로(지연·필터·거리·번역 없음) 제 귀로 보내고, 나머지와
 * 다른 모든 경로는 세계를 지남. 0과 1 사이에서는 지연 없는 신호와 r/c 늦은 직접음이 섞여 빗살 필터가 생길 수 있음. 보정 없음.
 */
function passEars(channel) { return channel === 0 ? [1, 0] : channel === 1 ? [0, 1] : [1, 1]; }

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
 *
 * Envelopes on the world, the listener, the translation or the render length (core/envelope.js): emission time is cut
 * into blocks of `hop` seconds; neighbouring blocks whose envelope values are equal are rendered together, each run
 * through the scene as it is at its time, weighted by raised cosines that add up to 1, and the runs are added.
 * `contexts(scene)` → { ctx, movingCtx } prepares a run's scene (default: prepare). Block centres sit on a grid fixed
 * in absolute emission time, so a render cut into chunks adds up to the render made whole.
 * 세계·청자·번역·렌더 길이의 엔벨로프: 방출 시간을 hop초 블록으로 나눠, 값이 같은 이웃 블록은 묶어서 그 시각의 장면으로
 * 렌더하고 합이 1인 코사인 가중치로 더함. 블록 중심은 절대 방출 시각의 격자 위에 있어 조각 렌더의 합이 통째 렌더와 같음.
 */
export function renderScene(scene, signals, opts = {}) {
  const list = worldEnvelopes(scene);
  if (!list.length) return renderOnce(scene, signals, opts);
  const started = Date.now();
  const sr = scene.sampleRate;
  const t0 = opts.window ? opts.window[0] : 0;
  const t1 = opts.window ? opts.window[1] : sceneDuration(scene);
  const H = opts.hop || ENVELOPE_HOP;
  const runs = [];
  for (let j = Math.floor(t0 / H); j <= Math.ceil(t1 / H); j++) {
    const key = worldKey(list, j * H);
    const last = runs[runs.length - 1];
    if (last && last.key === key) last.j1 = j; else runs.push({ key, j0: j, j1: j });
  }
  const contexts = opts.contexts || ((s) => ({ ctx: prepare(s, { resources: opts.resources }) }));
  const onGrid = (t) => t0 + Math.round((t - t0) * sr) / sr; // run windows on the output's sample grid / 출력 표본 격자 위의 창
  const switching = switchTracks(scene).length > 0;
  const parts = [];
  const extra = [];
  runs.forEach((run, ri) => {
    const wa = onGrid(Math.max(t0, (run.j0 - 1) * H)), wb = onGrid(Math.min(t1, (run.j1 + 1) * H));
    if (!(wb > wa)) return;
    const at = run.j0 * H;
    const snap = sceneAt(scene, at, normalizeScene);
    // a world a switch track made may not take this listener (a wall listener in an open world): say when, do not change it / 전환으로 생긴 세계가 이 청자를 받지 못하면 그 시각을 알림
    try {
      if (switching && !extra.some((n) => n.key === 'note.outside') && outsideWalls(snap, at)) extra.push({ key: 'note.outside', value: +Math.max(t0, at).toFixed(2) });
      const { ctx, movingCtx = null } = contexts(snap);
      const r = renderOnce(snap, signals, {
        ...opts, window: [wa, wb], fadeWindow: [t0, t1], weight: runWeight(run.j0, run.j1, H), ctx, movingCtx,
        onProgress: opts.onProgress ? (f) => opts.onProgress((ri + f) / runs.length) : undefined,
      });
      parts.push({ off: Math.round((wa - t0) * sr), r });
    } catch (err) {
      if (!switching) throw err;
      throw new Error(`${err?.message || err} (t = ${Math.max(t0, at).toFixed(2)} s)`);
    }
  });
  const len = Math.max(1, ...parts.map((p) => p.off + p.r.channels[0].length));
  const out = [new Float32Array(len), new Float32Array(len)];
  let paths = 0, sources = 0;
  const notes = [...extra];
  for (const { off, r } of parts) {
    for (let ch = 0; ch < 2; ch++) { const o = out[ch], v = r.channels[ch]; for (let i = 0; i < v.length; i++) o[off + i] += v[i]; }
    paths = Math.max(paths, r.stats.paths); sources = Math.max(sources, r.stats.sources);
    for (const n of r.stats.notes) if (!notes.some((x) => x.key === n.key)) notes.push(n);
  }
  let peak = 0;
  for (const c of out) for (let i = 0; i < len; i++) { const v = Math.abs(c[i]); if (v > peak) peak = v; }
  return { channels: out, sampleRate: sr, stats: { paths, peak, ms: Date.now() - started, seconds: len / sr, sources, notes, runs: parts.length } };
}

/**
 * Is the listener or a source (where it is at time t) outside the walls of a flat world? A switch track can put a
 * position that was inside one shape outside another; nothing is moved, the render says so (note.outside).
 * 평탄한 세계에서 청자나 음원이 벽 밖에 있는가: 전환 트랙이 만든 경우 옮기지 않고 알림만.
 */
function outsideWalls(scene, t) {
  const w = scene.world;
  if (w.geometry.type !== 'euclid' || w.shape.type === 'walls' || w.shape.type === 'group' || w.shape.type === 'torus') return false;
  const axes = worldAxes(w), size = w.shape.size;
  const out = (p) => [0, 1, 2].some((a) => (axes[a] === 'hard' || axes[a] === 'soft' || axes[a] === 'flip') && (p[a] < 0 || p[a] > size[a]));
  if (out(scene.listener.position)) return true;
  const pos = new Float64Array(5);
  return scene.sources.some((src) => out(makeSourcePositionAt(scene, src, sourcePositionAt)(t, pos)));
}

/** One pass through one fixed world (source envelopes included); `weight(tEmit)` scales what is emitted. / 한 세계로 한 번 렌더 */
function renderOnce(scene, signals, { window, fadeWindow, weight, movingBudget = 0, movingWork = 0, movingInterp = 'cubic', movingCtx = null, fade = true, onProgress, resources, ctx = prepare(scene, { resources }) } = {}) {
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
    const tEmit0 = start + i0 / sr;
    // cut out of the middle (of the whole window, when this is one run of an envelope render): short fades so the cut
    // does not click / 중간에서 자른 경우 짧은 페이드 (엔벨로프 렌더에서는 전체 창 기준)
    const fw = fadeWindow || [t0, t1];
    const cutL = fade && i0 > 0 && a <= fw[0] + 0.5 / sr, cutR = fade && i1 < s.x.length && b >= fw[1] - 0.5 / sr;
    const curve = !!sourceEnvelopes(scene, src).gain;
    const gainAt = sourceGainAt(scene, src);
    if (cutL || cutR || curve || weight) {
      x = Float32Array.from(x);
      if (curve || weight) for (let i = 0; i < x.length; i++) { const tt = tEmit0 + i / sr; x[i] *= (curve ? gainAt(tt) : 1) * (weight ? weight(tt) : 1); }
      const f = Math.min(Math.round(0.005 * sr), x.length >> 1);
      for (let i = 0; i < f; i++) { const w = i / f; if (cutL) x[i] *= w; if (cutR) x[x.length - 1 - i] *= w; }
    }
    const pass = sourcePassthrough(scene, src);
    jobs.push({ src, x, x0: Math.round((a - t0) * sr), tEmit0, gain: curve ? 1 : gainAt(0), pass: pass.curve || pass.value > 0 ? pass : null });
  }
  let pathCount = 0;
  let dropped = 0;
  let kept = Infinity;
  const pos = new Float64Array(5);
  const addInto = (y, x0, g) => {
    for (let ch = 0; ch < 2; ch++) {
      const o = out[ch], v = y[ch];
      const n = Math.min(v.length, outLen - x0);
      for (let i = 0; i < n; i++) o[x0 + i] += g * v[i];
    }
  };
  jobs.forEach((job, ji) => {
    const prog = onProgress ? (f) => onProgress((ji + f) / jobs.length) : undefined;
    const pass = job.pass;
    // passthrough: what the direct path still carries, (1 − p)·x; a constant p needs no second signal / 통과: 직접음이 나르는 (1 − p)·x
    let xd = null;
    if (pass?.curve) { xd = new Float32Array(job.x.length); for (let i = 0; i < xd.length; i++) xd[i] = job.x[i] * (1 - pass.at(job.tEmit0 + i / sr)); }
    if (sourceMoves(scene, job.src)) {
      if (!buses) buses = tr.type === 'stereo' ? out : Array.from({ length: tr.buses }, () => new Float32Array(outLen + tr.latency));
      const mc = movingCtx || ctx;
      const base = { x0: job.x0, tEmit0: job.tEmit0, posAt: makeSourcePositionAt(scene, job.src, sourcePositionAt), provider: mc.provider, basis: mc.basis, tr, buses, gain: job.gain, budget: movingWork ? Math.max(24, Math.floor(movingWork / (job.x.length + maxKern))) : movingBudget, interp: movingInterp, maxDelay: mc.maxDelay };
      const r = renderMoving({ ...base, x: job.x, direct: pass ? 'skip' : 'all', onProgress: prog });
      if (pass && (pass.curve || pass.value < 1)) renderMoving({ ...base, x: xd || job.x, gain: job.gain * (pass.curve ? 1 : 1 - pass.value), direct: 'only' });
      if (r.total > r.paths) kept = Math.min(kept, r.paths);
      pathCount += r.paths; dropped += r.total - r.paths;
    } else {
      sourcePositionAt(job.src, 0, pos);
      // a constant p scales the direct path inside one response; a curve needs the direct path on its own / 일정한 p는 응답 하나 안에서, 곡선은 직접음을 따로
      const ir = sourceIR(ctx, pos, pass ? (pass.curve ? { direct: 0 } : { direct: 1 - pass.value }) : {});
      pathCount += ir.used;
      addInto(convolveMulti(job.x, ir.channels, prog), job.x0, job.gain);
      if (xd) addInto(convolveMulti(xd, sourceIR(ctx, pos, { directOnly: true }).channels), job.x0, job.gain);
    }
    if (pass) {
      const [gl, gr] = passEars(job.src.channel);
      const n = Math.min(job.x.length, outLen - job.x0);
      for (let i = 0; i < n; i++) {
        const v = job.gain * job.x[i] * (pass.curve ? pass.at(job.tEmit0 + i / sr) : pass.value);
        if (gl) out[0][job.x0 + i] += v;
        if (gr) out[1][job.x0 + i] += v;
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
export function previewScene(scene, signals, { mode = 'test', testType = 'impulse', t0 = 0, length = 3, selected = null, movingWork = 15e6, resources, at = 0, fade = true } = {}) {
  let sc = scene;
  let window = [t0, t0 + length];
  if (mode === 'test') {
    // the test signal hears the scene frozen as it is at the playhead `at` (every envelope read there) / 테스트 신호는 재생 머리 시각에 멈춘 장면을 들음
    if (scene.envelopes?.some((e) => e.on)) scene = sceneAt(scene, at, normalizeScene, 'all');
    const test = { id: '__test', name: 'test', kind: 'builtin', builtin: { type: testType, params: {} }, channels: 1, duration: 0, start: 0 };
    const x = makeBuiltin(testType, {}, scene.sampleRate);
    test.duration = x.length / scene.sampleRate;
    sc = { ...scene, signals: [test], sources: scene.sources.map((s) => ({ ...s, signal: '__test', channel: 'mix', motion: s.motion.start != null ? { ...s.motion, start: 0 } : s.motion })) };
    window = [0, test.duration];
  }
  // Moving sources are the expensive case. In a preview they get the strongest paths only, a 2-point interpolator and
  // one absorption band (the value nearest 1 kHz); the full render uses everything. / 움직이는 음원은 미리듣기에서 경량화
  const contexts = (s) => {
    const ctx = prepare(s, { maxPaths: 200000, resources });
    let movingCtx = null;
    if (s.sources.some((x) => sourceMoves(s, x)) && ctx.basis.bands > 1) {
      const abs = s.world.medium.absorption;
      let best = 0;
      abs.freqs.forEach((f, i) => { if (Math.abs(Math.log(f / 1000)) < Math.abs(Math.log(abs.freqs[best] / 1000))) best = i; });
      movingCtx = prepare({ ...s, world: { ...s.world, medium: { ...s.world.medium, absorption: { freqs: [abs.freqs[best]], dBPerMeter: [abs.dBPerMeter[best]] } } } }, { maxPaths: 200000, resources });
    }
    return { ctx, movingCtx };
  };
  // the monitor shows the world as it is at the start of the window / 모니터는 창 시작 시각의 세계를 보여 줌
  const scAt = sceneAt(sc, window[0], normalizeScene);
  const { ctx, movingCtx } = contexts(scAt);
  const result = renderScene(sc, signals, { window, movingWork, movingInterp: 'linear', hop: 2 * ENVELOPE_HOP, contexts, fade, ...(scAt === sc ? { ctx, movingCtx } : {}) });
  const src = sc.sources.find((s) => s.id === selected) || sc.sources[0];
  let ir = null;
  let markers = new Float32Array(0);
  let sourcePos = null;
  if (src) {
    const pos = makeSourcePositionAt(sc, src, sourcePositionAt)(window[0], new Float64Array(5));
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
    strength[i] = pathStrength(basis, P.gain, i * K) / basis.bands;
    if (strength[i] === 0) continue; // silent: e.g. the sub-paths of a focus pair far from its focus (engine/focus.js) / 소리 없는 경로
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
