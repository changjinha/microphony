/**
 * Microphony — engine/pathengine.js
 * The path engine: plays a path list. It knows nothing about shapes or listeners — only
 *     path = delay + one gain per basis kernel + arrival direction,
 * plus a basis (engine/basis.js) and a translation (engine/translate.js).
 * 경로 엔진: 경로 목록을 재생. 모양이나 청자를 모르고 경로(지연, 기저 이득, 도착 방향)만 앎.
 *
 *   staticIR      fixed source: all paths are written into one impulse response per output channel.
 *                 Cost is independent of the signal; the signal is then convolved with it.
 *   renderMoving  moving source: the delay of every path changes with time, read from the signal with fractional
 *                 interpolation, so Doppler is not added — it falls out of the changing delay.
 *                 The loop runs over EMISSION time: a sample emitted at t_e from position p(t_e) arrives at
 *                 t_a = t_e + r(p(t_e))/c. That is the exact retarded time at every trajectory sample (no iteration),
 *                 and t_e is interpolated linearly in t_a in between. Output is on the listener's clock.
 *                 Not modelled: the convective amplitude factor of a moving source (a correction of order v/c).
 */

import { TRAJECTORY_RATE } from '../core/scene.js';
import { convolve, convolveMulti } from '../dsp/fft.js';
import { SINC_HALF, SINC_PHASES, SINC_TAPS, getSincTable } from '../dsp/kernels.js';
import { pathStrength } from './basis.js';
import { allocPaths } from './listener.js';

const PAD = 32;

/**
 * The direct sound of a path list: the path that arrives first among those that sound (any gain not 0) within
 * maxDelay; −1 when none does. Used by the passthrough (engine/render.js), which replaces part of it by the signal.
 * One path only: near a focus of a sphere factor, where an arrival is carried by a pair of sub-paths
 * (engine/focus.js), the second one is not counted as direct.
 * 직접음: 소리가 나는 경로 가운데 가장 먼저 도착하는 것 (없으면 −1). 구면 초점 근처의 부분 경로 쌍은 앞의 하나만.
 */
export function directPath(P, K, maxDelay = Infinity) {
  let best = -1, bd = Infinity;
  for (let i = 0; i < P.count; i++) {
    const d = P.delay[i];
    if (d > maxDelay || d >= bd) continue;
    let live = false;
    for (let k = 0; k < K; k++) if (P.gain[i * K + k] !== 0) { live = true; break; }
    if (live) { best = i; bd = d; }
  }
  return best;
}

/**
 * Impulse response of one fixed source. Returns { channels: [L, R], paths, used } — `channels` start at listener
 * time 0 (all latencies removed); paths later than maxDelay seconds are left out.
 * `direct`: the factor on the direct path (directPath; 1 = as it is, 0 = left out); `directOnly`: the other paths
 * are left out. 고정 음원 하나의 임펄스 응답. direct = 직접음에 곱할 값, directOnly = 직접음만.
 */
export function staticIR(provider, basis, tr, srcPos, maxDelay = Infinity, { direct = 1, directOnly = false } = {}) {
  const sr = basis.sampleRate;
  const K = basis.K;
  const P = provider.evaluate(srcPos, allocPaths(provider.count, K));
  let maxD = 0;
  let used = 0;
  for (let i = 0; i < P.count; i++) { const d = P.delay[i]; if (d <= maxDelay) { used++; if (d > maxD) maxD = d; } }
  const len = Math.ceil(maxD * sr) + 2 * PAD + tr.latency + 48;
  const h = Array.from({ length: K }, () => Array.from({ length: tr.buses }, () => new Float32Array(len)));
  const T = getSincTable();
  const W = new Float32Array(tr.buses);
  const D = new Float32Array(tr.groups);
  const per = tr.per;
  const touched = new Uint8Array(K); // kernels that receive any path: the others need no convolution / 경로가 닿은 커널만 합성곱
  const dIdx = direct !== 1 || directOnly ? directPath(P, K, maxDelay) : -1;
  for (let i = 0; i < P.count; i++) {
    const d0 = P.delay[i];
    if (d0 > maxDelay) continue;
    if (directOnly && i !== dIdx) continue;
    const scale = i === dIdx ? direct : 1;
    if (scale === 0) continue;
    tr.project(P.dir[i * 3], P.dir[i * 3 + 1], P.dir[i * 3 + 2], W, D);
    for (let k = 0; k < K; k++) {
      const g = scale * P.gain[i * K + k];
      if (g === 0) continue;
      touched[k] = 1;
      for (let grp = 0; grp < tr.groups; grp++) {
        let d = d0 * sr - basis.shift[k] + D[grp];
        if (d < 0) d = 0;
        const i0 = Math.floor(d);
        const row = Math.round((d - i0) * SINC_PHASES) * SINC_TAPS;
        const base = PAD + i0 - SINC_HALF;
        for (let b = 0; b < per; b++) {
          const w = g * W[grp * per + b];
          if (w === 0) continue;
          const buf = h[k][grp * per + b];
          for (let m = 0; m < SINC_TAPS; m++) buf[base + m] += w * T[row + m];
        }
      }
    }
  }
  const maxKern = basis.kernels.reduce((m, k) => Math.max(m, k.length), 1);
  const buses = [];
  for (let b = 0; b < tr.buses; b++) {
    const acc = new Float32Array(len + maxKern - 1);
    for (let k = 0; k < K; k++) {
      if (!touched[k]) continue;
      const kern = basis.kernels[k];
      if (kern.length === 1) { const g = kern[0]; const src = h[k][b]; for (let i = 0; i < len; i++) acc[i] += g * src[i]; } else { const y = convolve(h[k][b], kern); for (let i = 0; i < y.length; i++) acc[i] += y[i]; }
    }
    buses.push(acc);
  }
  const off = PAD + basis.latency + tr.latency;
  const channels = tr.finalize(buses).map((c) => c.subarray(off));
  return { channels, paths: P, used };
}

const OVERSAMPLE = 4;

/**
 * Render one moving source into the bus buffers (added to what is there).
 * The signal is oversampled 4× once (16-tap windowed sinc); each path then reads it with a 4-point Lagrange
 * interpolator (`interp: 'cubic'`, images below −75 dB) or a 2-point one (`'linear'`, previews: −38 dB at 20 kHz).
 * 신호를 한 번 4배 오버샘플하고, 경로마다 4점(전체 렌더) 또는 2점(미리듣기) 보간으로 읽음.
 * @param o.x         mono signal
 * @param o.x0        bus index at which emission sample 0 would arrive with zero delay
 * @param o.tEmit0    emission time of x[0], seconds
 * @param o.posAt     (t, out) → source position at emission time t
 * @param o.buses     Float32Array per translation bus (bus index n = listener sample n − tr.latency)
 * @param o.budget    keep only this many strongest paths (0 = all)
 * @param o.maxDelay  seconds; paths longer than this are left out
 * @param o.direct    'all' (default), 'skip' (leave the direct path out) or 'only' (the direct path alone). The direct
 *                    path is chosen again for every trajectory segment (directPath at its start, else at its end): when
 *                    another path becomes the first to arrive, the choice jumps to it there (the two arrive together
 *                    at that moment, but their gains and directions may differ).
 *                    직접음 처리: 구간마다 다시 고름. 다른 경로가 먼저 도착하게 되면 그 자리에서 넘어감.
 */
export function renderMoving({ x, x0, tEmit0, posAt, provider, basis, tr, buses, gain = 1, budget = 0, interp = 'cubic', maxDelay = Infinity, direct = 'all', onProgress }) {
  const sr = basis.sampleRate;
  const K = basis.K;
  const { shift, modes, bands } = basis;
  const lat = basis.latency;
  const H = Math.round(sr / TRAJECTORY_RATE);
  const OS = OVERSAMPLE;
  const xk = convolveMulti(x, basis.kernels);
  const E = xk[0].length;
  // One array per dimension term: oversampled, bands interleaved, zero-padded at both ends, so the inner loop reads
  // all bands of a term at one position without bounds checks. / 차원 항마다 배열 하나: 오버샘플, 대역 끼워 넣기, 양끝 0 채움
  const pad = H + 16;
  const T = getSincTable(SINC_TAPS);
  const xi = [];
  const tmp = new Float32Array(E + 2 * SINC_TAPS);
  for (let m = 0; m < modes; m++) {
    const a = new Float32Array((E + 2 * pad) * OS * bands);
    for (let b = 0; b < bands; b++) {
      tmp.fill(0); tmp.set(xk[b * modes + m], SINC_TAPS);
      for (let q = 0; q < OS; q++) {
        const row = ((q * SINC_PHASES) / OS) * SINC_TAPS;
        let o = ((pad - 4) * OS + q) * bands + b;
        for (let i = -4; i < E + 4; i++, o += OS * bands) {
          const j = i + SINC_TAPS - SINC_HALF;
          let acc = 0;
          for (let t = 0; t < SINC_TAPS; t++) acc += tmp[j + t] * T[row + t];
          a[o] = acc;
        }
      }
    }
    xi.push(a);
  }
  xk.length = 0;
  // Trajectory samples sit on a grid fixed in absolute emission time, so a scene rendered in chunks interpolates
  // exactly as the same scene rendered whole. / 궤적 표본을 절대 방출 시각의 격자에 두어, 조각으로 나눈 렌더가 통째 렌더와 같게 함
  const eOff = -((((Math.round(tEmit0 * sr) - lat) % H) + H) % H);
  const nSeg = Math.ceil((E + 4 - eOff) / H);
  const outLen = buses[0].length;
  const pos = new Float64Array(5);
  let Pa = allocPaths(provider.count, K);
  let Pb = allocPaths(provider.count, K);
  const evalAt = (e, P) => { posAt(tEmit0 + (e - lat) / sr, pos); provider.evaluate(pos, P); };

  let sel = null;
  if (budget > 0 && provider.count > budget) {
    evalAt(E / 2, Pa);
    const strength = new Float32Array(provider.count);
    for (let i = 0; i < provider.count; i++) strength[i] = pathStrength(basis, Pa.gain, i * K);
    sel = Int32Array.from(Array.from({ length: provider.count }, (_, i) => i).sort((a, b) => strength[b] - strength[a]).slice(0, budget)).sort();
  }
  const nSel = sel ? sel.length : provider.count;
  const G = tr.groups;
  const Wa = new Float32Array(tr.buses), Wb = new Float32Array(tr.buses), Da = new Float32Array(G), Db = new Float32Array(G);
  const offs = x0 - lat; // bus buffers keep the translation latency; the caller trims it / 번역 지연은 호출자가 잘라 냄
  const g0 = new Float64Array(bands), dg = new Float64Array(bands);
  const cubic = interp !== 'linear';
  const per = tr.per;
  let segBuf = new Float32Array(2 * H);
  const B2 = 2 * bands, B3 = 3 * bands;
  const HO = H * OS;

  evalAt(eOff, Pa);
  const only = direct === 'only', skip = direct === 'skip';
  const one = new Int32Array(1);
  for (let seg = 0; seg < nSeg; seg++) {
    const e0 = eOff + seg * H;
    evalAt(e0 + H, Pb);
    let dIdx = -1;
    if (only || skip) { dIdx = directPath(Pa, K, maxDelay); if (dIdx < 0) dIdx = directPath(Pb, K, maxDelay); }
    if (only) one[0] = dIdx;
    const list = only ? (dIdx < 0 ? null : one) : sel;
    const nList = only ? (dIdx < 0 ? 0 : 1) : nSel;
    for (let s = 0; s < nList; s++) {
      const i = list ? list[s] : s;
      if (skip && i === dIdx) continue;
      if (Pa.delay[i] > maxDelay && Pb.delay[i] > maxDelay) continue; // beyond the longest path, as for a fixed source / 고정 음원과 같은 기준
      const gOff = i * K;
      // A path that is silent at one end of the segment (it is being born or dying there) has no meaningful delay or
      // direction at that end: it takes them from the other end. / 구간 한쪽에서 소리가 없는 경로는 다른 쪽의 지연과 방향을 씀
      let za = true, zb = true;
      for (let k = 0; k < K; k++) { if (Pa.gain[gOff + k] !== 0) za = false; if (Pb.gain[gOff + k] !== 0) zb = false; }
      if (za && zb) continue;
      const ia = za ? Pb : Pa, ib = zb ? Pa : Pb;
      const da = ia.delay[i] * sr, db = ib.delay[i] * sr;
      tr.project(ia.dir[i * 3], ia.dir[i * 3 + 1], ia.dir[i * 3 + 2], Wa, Da);
      tr.project(ib.dir[i * 3], ib.dir[i * 3 + 1], ib.dir[i * 3 + 2], Wb, Db);
      for (let g = 0; g < G; g++) {
        const ta0 = offs + e0 + da + Da[g];
        const ta1 = offs + e0 + H + db + Db[g];
        if (!(ta1 > ta0)) continue; // source at or above the speed of sound along this path / 이 경로에서 음속 이상
        const n0 = Math.max(0, Math.ceil(ta0));
        const n1 = Math.min(outLen, Math.ceil(ta1));
        if (n0 >= n1) continue;
        const inv = 1 / (ta1 - ta0);
        if (n1 - n0 > segBuf.length) segBuf = new Float32Array(2 * (n1 - n0));
        const seg = segBuf; // this path's signal for this segment and ear, before it is spread over the buses / 버스로 나누기 전의 신호
        let any = false;
        for (let m = 0; m < modes; m++) { // bands of one dimension term share their read position / 같은 차원 항의 대역들은 읽는 위치가 같음
          let live = false;
          for (let b = 0; b < bands; b++) { const k = gOff + b * modes + m; g0[b] = Pa.gain[k]; dg[b] = Pb.gain[k] - g0[b]; if (g0[b] !== 0 || dg[b] !== 0) live = true; }
          if (!live) continue;
          if (!any) { seg.fill(0, 0, n1 - n0); any = true; }
          const sig = xi[m];
          const pBase = (e0 + shift[m] + pad) * OS; // u in [0, 1) keeps every read inside the padding / 읽기는 항상 채움 범위 안
          if (cubic && bands === 1) {
            const ga = g0[0], gd = dg[0];
            for (let n = n0; n < n1; n++) {
              const u = (n - ta0) * inv;
              const p = pBase + u * HO;
              const j = p | 0;
              const f = p - j, f1 = f + 1, fm = f - 1, f2 = f - 2;
              const v = (sig[j - 1] * (-f * fm * f2) + sig[j + 2] * (f1 * f * fm)) * 0.16666666666666666 + (sig[j] * (f1 * fm * f2) - sig[j + 1] * (f1 * f * f2)) * 0.5;
              seg[n - n0] += v * (ga + u * gd);
            }
          } else if (cubic) {
            for (let n = n0; n < n1; n++) {
              const u = (n - ta0) * inv;
              const p = pBase + u * HO;
              const j = p | 0;
              const f = p - j, f1 = f + 1, fm = f - 1, f2 = f - 2;
              const c0 = -f * fm * f2 * 0.16666666666666666, c1 = f1 * fm * f2 * 0.5, c2 = -f1 * f * f2 * 0.5, c3 = f1 * f * fm * 0.16666666666666666;
              let w = 0;
              for (let b = 0, q = (j - 1) * bands; b < bands; b++, q++) w += (sig[q] * c0 + sig[q + bands] * c1 + sig[q + B2] * c2 + sig[q + B3] * c3) * (g0[b] + u * dg[b]);
              seg[n - n0] += w;
            }
          } else {
            for (let n = n0; n < n1; n++) {
              const u = (n - ta0) * inv;
              const p = pBase + u * HO;
              const j = p | 0;
              const f = p - j;
              let w = 0;
              for (let b = 0, q = j * bands; b < bands; b++, q++) { const a = sig[q]; w += (a + f * (sig[q + bands] - a)) * (g0[b] + u * dg[b]); }
              seg[n - n0] += w;
            }
          }
        }
        if (!any) continue;
        for (let b = 0; b < per; b++) {
          const w0 = Wa[g * per + b] * gain, dw = Wb[g * per + b] * gain - w0;
          if (w0 === 0 && dw === 0) continue;
          const bus = buses[g * per + b];
          for (let n = n0; n < n1; n++) bus[n] += seg[n - n0] * (w0 + (n - ta0) * inv * dw);
        }
      }
    }
    const t = Pa; Pa = Pb; Pb = t;
    if (onProgress && (seg & 7) === 0) onProgress((seg + 1) / nSeg);
  }
  return { paths: nSel, total: provider.count };
}
