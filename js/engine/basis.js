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
 */

import { convolve } from '../dsp/fft.js';
import { bandKernels, fractionalKernel, hilbertKernel } from '../dsp/kernels.js';

export function buildBasis(world, sampleRate) {
  const curved = !!world.geometry && world.geometry.type !== 'euclid';
  // a sound-speed field bends the paths (engine/field.js): three-dimensional, and caustics need the second kernel / 음속장: 3차원, 초점선용 둘째 커널
  const bent = !curved && world.shape?.type === 'free' && !!world.medium?.field && world.medium.field.type !== 'none';
  const focal = world.geometry?.type === 's2r' || world.geometry?.type === 'nil' || world.geometry?.type === 'sl2' || world.geometry?.type === 'fibered' || world.geometry?.type === 'sol' || bent; // geodesics pass focal lines there: a second kernel carries the 90° phase / 초점선을 지나는 기하: 위상 90° 커널이 하나 더 필요
  const n = curved || bent ? 3 : Math.min(5, Math.max(1, world.dimension)); // curved geometries are three-dimensional / 휜 기하는 3차원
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
  if (focal) {
    // A pulse that has passed one focal line (a caustic where the bundle of geodesics closes in one direction only)
    // is multiplied by −i at every positive frequency. With a delay written e^{+iωτ} that is the waveform
    // −1/(π(t − τ)): minus the usual Hilbert transform. Checked against the mode sum on S²×R (engine/geometry.js).
    // 초점선을 한 번 지난 펄스: 양의 주파수마다 −i. 파형으로는 −1/(π(t − τ)), 즉 보통의 힐베르트 변환에 음의 부호.
    const delta = new Float32Array(FOCAL_DELAY + 1); delta[FOCAL_DELAY] = 1;
    dim[0] = delta;
    dim.push(hilbertKernel(FOCAL_DELAY).map((v) => -v));
  }
  const modes = dim.length;

  const kernels = [];
  const shift = []; // delay built into kernel k, in samples; subtracted from the path delay / 커널에 들어 있는 지연
  for (let b = 0; b < bands.kernels.length; b++) {
    for (let m = 0; m < modes; m++) {
      const bk = bands.kernels[b];
      const dk = dim[m];
      kernels.push(dk.length === 1 && dk[0] === 1 ? bk : bk.length === 1 ? dk : convolve(bk, dk));
      shift.push(focal ? 0 : (alpha - m) / 2);
    }
  }
  return {
    n, alpha, a, c, sampleRate,
    K: kernels.length, bands: bands.kernels.length, modes, kernels, shift,
    focal,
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

/** Write the K basis gains of a path of length r (metres); `base` carries wall losses and weights. / 길이 r 경로의 기저 이득 */
export function pathGains(basis, r, base, out, off) {
  const spread = base * Math.pow(r / basis.rRef, -basis.exponent);
  const { bands, modes, bandNeper, nearCoef } = basis;
  for (let b = 0; b < bands; b++) {
    const g = bandNeper[b] === 0 ? spread : spread * Math.exp(-bandNeper[b] * r);
    out[off + b * modes] = g;
    if (modes === 2) out[off + b * modes + 1] = (g * nearCoef) / r;
  }
}
