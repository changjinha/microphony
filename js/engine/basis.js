/**
 * Microphony — engine/basis.js
 * The filter basis of the path engine. A path does not carry its own filter; it carries one gain per basis kernel:
 *     path filter = Σ_k gain[k] · kernel_k
 * Kernels = (absorption band b) × (dimension term m), so thousands of paths share a handful of convolutions.
 * 경로 엔진의 필터 기저. 경로는 자기 필터를 갖지 않고 기저 커널마다 이득 하나씩을 가짐.
 *
 * Dimension model / 차원 모델
 *   The n-dimensional free-space Green's function is G ∝ (k/r)^ν · H_ν(kr), ν = n/2 − 1. Its large-kr expansion is
 *       G ∝ r^(−(n−1)/2) · (iω)^((n−3)/2) · [ 1 + a·c/(iω·r) + O((kr)^−2) ],   a = (n−1)(n−3)/8
 *   term m = 0 ("far")  : (iω/ω_ref)^α,      α = (n−3)/2
 *   term m = 1 ("near") : (iω/ω_ref)^(α−1),  path gain × a·c/(ω_ref·r)
 *   The near term vanishes for n = 1 and 3 and makes n = 5 exact; with it the error at kr = 1 is below 0.5 dB / 4°
 *   for every n in 1…5 (far term alone: up to 3 dB / 45°). It can be switched off (world.nearField).
 *   Discrete form: (iω) → (1 − p·z⁻¹)/T with p = exp(−2π·lowCut·T). The leak p keeps the integrators of n < 3
 *   finite at DC; above lowCut the slope is the ideal one (−0.15 dB at 5 kHz, −3.9 dB·α at Nyquist).
 *   Normalised so that n = 3 does nothing and every n has unit gain at (reference.distance, reference.frequency).
 *
 * Focal lines / 초점선
 *   Where geodesics pass focal lines (basis.focal) every dimension term exists twice: as it is and turned by 90°.
 *   Kernel index within a band: m = term + terms·turned, term ∈ {far, near}, turned ∈ {0, 1}. pathGains fills the
 *   unturned ones; turnPath moves a path that has passed μ focal lines to where (−i)^μ puts it.
 *   초점선을 지나는 기하에서는 차원 항마다 그대로인 것과 90° 돌린 것 두 벌. 대역 안의 번호 m = 항 + 항수·돌림.
 *
 * Foci of a sphere factor / 구면 인수의 초점
 *   Near a focus of a sphere factor (S²×R, S²×E², S²×S², S²×H²: engine/focus.js) a path is replaced by sub-paths
 *   that carry an extra factor e^{−iπ/4}·√k per sphere factor near its focus: the same terms with exponent + ½·h,
 *   h = 1 … halves (`halves` from the world: how many sphere factors it has). Index within a band:
 *       m = term + terms·turned + 2·terms·h
 *   pathGains(…, h) writes level h and multiplies by (k_ref/r)^{h/2}; turnPath(…, h) turns it.
 *   구면 인수의 초점 근처: 구면 인수마다 e^{−iπ/4}·√k를 더 지닌 부분 경로. 지수 + ½·h인 같은 항들.
 *
 * Curved geometry × flat axes (world.geometry.flatAxes, engine/lift.js): n = 3 + flatAxes, with the same two terms.
 * Surface × surface (engine/surfaces.js): n = 4.
 * 휜 기하 × 평탄한 축: n = 3 + flatAxes. 곡면 × 곡면: n = 4.
 */

import { curvedDims } from '../core/scene.js';
import { convolve } from '../dsp/fft.js';
import { bandKernels, fractionalKernel, hilbertKernel } from '../dsp/kernels.js';

/** @param halves  how many sphere factors the world has (0 … 2): levels of half-order kernels for their foci / 구면 인수의 수 */
export function buildBasis(world, sampleRate, { halves = 0 } = {}) {
  const curved = !!world.geometry && world.geometry.type !== 'euclid';
  // a sound-speed field bends the paths (engine/field.js): three-dimensional, and caustics need the second kernel / 음속장: 3차원, 초점선용 둘째 커널
  const bent = !curved && world.shape?.type === 'free' && !!world.medium?.field && world.medium.field.type !== 'none';
  const focal = world.geometry?.type === 's2r' || world.geometry?.type === 'nil' || world.geometry?.type === 'sl2' || world.geometry?.type === 'fibered' || world.geometry?.type === 'sol' || world.geometry?.type === 'surfaces' || world.geometry?.type === 'solvable' || bent; // geodesics pass focal lines there: a second kernel carries the 90° phase / 초점선을 지나는 기하: 위상 90° 커널이 하나 더 필요
  // curved geometries are three-dimensional, plus the flat axes laid on top of them (engine/lift.js) / 휜 기하는 3차원 + 그 위에 얹은 평탄한 축
  const n = bent ? 3 : curved ? curvedDims(world) : Math.min(5, Math.max(1, world.dimension));
  const alpha = (n - 3) / 2;
  const a = ((n - 1) * (n - 3)) / 8;
  const c = world.medium.soundSpeed;
  const fRef = world.reference.frequency;
  const wT = (2 * Math.PI * fRef) / sampleRate;
  const p = Math.exp((-2 * Math.PI * world.medium.lowCut) / sampleRate);

  const abs = world.medium.absorption;
  const flat = abs.dBPerMeter.every((v) => Math.abs(v - abs.dBPerMeter[0]) < 1e-12);
  const crossovers = flat ? [] : abs.freqs.slice(0, -1).map((f, i) => Math.sqrt(f * abs.freqs[i + 1]));
  const bands = bandKernels(crossovers, sampleRate);
  const bandDb = flat ? [abs.dBPerMeter[0] || 0] : abs.dBPerMeter;

  const useNear = world.nearField !== false && Math.abs(a) > 1e-9;
  const dim = [fractionalKernel(alpha, p, wT)];
  if (useNear) dim.push(fractionalKernel(alpha - 1, p, wT));
  const terms = dim.length;
  if (focal) {
    // A pulse that has passed one focal line (a caustic where the bundle of geodesics closes in one direction only)
    // is multiplied by −i at every positive frequency. With a delay written e^{+iωτ} that is the waveform
    // −1/(π(t − τ)): minus the usual Hilbert transform. Checked against the mode sum on S²×R (engine/geometry.js).
    // 초점선을 한 번 지난 펄스: 양의 주파수마다 −i. 파형으로는 −1/(π(t − τ)), 즉 보통의 힐베르트 변환에 음의 부호.
    const turn = hilbertKernel(FOCAL_DELAY).map((v) => -v);
    for (let d = 0; d < terms; d++) {
      const k = dim[d];
      const delayed = new Float32Array(FOCAL_DELAY + k.length); delayed.set(k, FOCAL_DELAY);
      dim[d] = delayed;
      dim.push(k.length === 1 ? turn.map((v) => v * k[0]) : convolve(k, turn));
    }
  }
  // half-order levels: the same terms with exponent + h/2, as they are and turned / 반차수 단계: 지수 + h/2인 같은 항, 그대로와 돌린 것
  const H = focal ? Math.max(0, Math.min(2, halves | 0)) : 0;
  const order = dim.map((_, m) => alpha - (m % terms)); // exponent of each kernel / 커널마다의 지수
  // Each is the term's own kernel (with its leak, so lowCut acts on it as on the term) times an exact (iω)^{h/2}
  // without a leak: a half-order differentiator needs none, and a leak there would bend its slope up to ~5·lowCut.
  // 각 커널 = 그 항의 커널(누설 포함) × 누설 없는 정확한 (iω)^{h/2}. 미분기에는 누설이 필요 없음.
  for (let h = 1; h <= H; h++) {
    const turn = hilbertKernel(FOCAL_DELAY).map((v) => -v), up = fractionalKernel(h / 2, 1, wT);
    const plain = [];
    for (let d = 0; d < terms; d++) {
      const own = fractionalKernel(alpha - d, p, wT), k = own.length === 1 ? up.map((v) => v * own[0]) : convolve(own, up);
      plain.push(k);
      const delayed = new Float32Array(FOCAL_DELAY + k.length); delayed.set(k, FOCAL_DELAY);
      dim.push(delayed); order.push(alpha - d + h / 2);
    }
    for (let d = 0; d < terms; d++) { dim.push(convolve(plain[d], turn)); order.push(alpha - d + h / 2); }
  }
  const modes = dim.length;

  const kernels = [];
  const shift = []; // delay built into kernel k, in samples; subtracted from the path delay / 커널에 들어 있는 지연
  for (let b = 0; b < bands.kernels.length; b++) {
    for (let m = 0; m < modes; m++) {
      const bk = bands.kernels[b];
      const dk = dim[m];
      kernels.push(dk.length === 1 && dk[0] === 1 ? bk : bk.length === 1 ? dk : convolve(bk, dk));
      shift.push(order[m] / 2); // 0 for n = 3 / n = 3이면 0
    }
  }
  return {
    n, alpha, a, c, sampleRate,
    K: kernels.length, bands: bands.kernels.length, modes, terms, kernels, shift,
    focal,
    halves: H,
    focusNodes: H ? focusNodeCount(FOCUS_ZONE[H], c, sampleRate) : 0,
    kRef: (2 * Math.PI * fRef) / c,
    latency: bands.delay + (focal ? FOCAL_DELAY : 0), // integer samples common to every kernel / 모든 커널에 공통인 정수 지연
    exponent: (n - 1) / 2,
    rRef: world.reference.distance,
    nearCoef: (a * c) / (2 * Math.PI * fRef),
    bandNeper: bandDb.map((d) => (d * Math.LN10) / 20),
    identity: kernels.length === 1 && kernels[0].length === 1 && kernels[0][0] === 1,
  };
}

const FOCAL_DELAY = 511; // samples; the 90° kernel is good from about 80 Hz at 48 kHz / 위상 90° 커널은 48 kHz에서 약 80 Hz부터 정확

export const MIN_DISTANCE = 0.05; // metres; closer than this a point source is treated as this far / 이보다 가까우면 이 거리로 취급

/**
 * Write the K basis gains of a path of length r (metres); `base` carries wall losses and weights. With h > 0 the path
 * goes on the half-order level h and is multiplied by (k_ref/r)^{h/2} (engine/focus.js).
 * 길이 r 경로의 기저 이득. h > 0이면 반차수 단계 h에 쓰고 (k_ref/r)^{h/2}를 곱함.
 */
export function pathGains(basis, r, base, out, off, h = 0) {
  const spread = base * Math.pow(r / basis.rRef, -basis.exponent) * (h ? Math.pow(basis.kRef / r, h / 2) : 1);
  const { bands, modes, terms, bandNeper, nearCoef } = basis;
  const at = 2 * terms * h;
  for (let b = 0; b < bands; b++) {
    const g = bandNeper[b] === 0 ? spread : spread * Math.exp(-bandNeper[b] * r);
    const o = off + b * modes;
    for (let m = 0; m < modes; m++) out[o + m] = 0;
    out[o + at] = g;
    if (terms === 2) out[o + at + 1] = (g * nearCoef) / r;
  }
}

/**
 * A path that has passed μ focal lines is multiplied by (−i)^μ: after pathGains, move its gains to the turned kernels
 * (μ odd) and flip the sign (μ = 2, 3 mod 4). Needs basis.focal when μ is odd.
 * 초점선을 μ번 지난 경로: (−i)^μ. pathGains 다음에 불러, 홀수면 돌린 커널로 옮기고 μ = 2, 3 (mod 4)이면 부호를 뒤집음.
 */
export function turnPath(basis, gain, off, mu, h = 0) {
  if (!(mu & 3)) return;
  const { bands, modes, terms } = basis;
  const sign = mu & 2 ? -1 : 1;
  for (let b = 0; b < bands; b++) for (let d = 0; d < terms; d++) {
    const k = off + b * modes + 2 * terms * h + d, g = sign * gain[k];
    if (mu & 1) { gain[k + terms] = g; gain[k] = 0; } else gain[k] = g;
  }
}

/**
 * How strong a path is: Σ |gain| over the far terms of every band, turned or not. A sub-path near a focus (half-order
 * level) is one of about `focusNodes` that share its pair's level, so it counts that many times: a path budget then
 * keeps or drops a focus pair whole instead of dropping its sub-paths first.
 * 경로의 세기. 초점 근처 부분 경로는 쌍의 세기를 나눠 가지므로 그 수만큼 곱해 셈 (예산이 쌍을 통째로 다루도록).
 */
export function pathStrength(basis, gain, off) {
  let s = 0;
  const level = 2 * basis.terms;
  for (let k = 0; k < basis.K; k += basis.terms) s += Math.abs(gain[off + k]) * ((k % basis.modes) >= level ? basis.focusNodes || 1 : 1);
  return s;
}

/**
 * How many sub-paths a focus pair gets (engine/focus.js): the mean over φ is resolved while 2M > k·W, up to 20 kHz
 * (or 0.45·sample rate). / 초점 쌍의 부분 경로 수
 */
export function focusNodeCount(W, c, sampleRate) {
  const fTop = Math.min(20000, 0.45 * sampleRate);
  return Math.ceil(((2 * Math.PI * fTop) / c) * W * 0.5) + 8;
}
export const FOCUS_ZONE = [1, 1, 0.3]; // W in metres, by the number of sphere factors (engine/focus.js) / 구면 인수 수에 따른 W
