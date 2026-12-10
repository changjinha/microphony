/**
 * Microphony — audio/hrir.js
 * Measured head-related impulse responses: reading a set, and turning it into the compact model the translation uses.
 * Pure (no DOM): the model is built in the Worker. parseHrirName is copied from Flexatone's js/audio/hrir-store.js.
 * 측정된 머리 전달 임펄스 응답: 세트 읽기와, 번역 단계가 쓰는 압축 모델 만들기.
 *
 * A set = stereo WAV files (left ear, right ear), one per direction, with the direction in the file name:
 *   azi_45,0_ele_-15,0.wav    (SADIE II)           azimuth counter-clockwise
 *   H-10e045a.wav             (MIT KEMAR, full)    elevation first, azimuth clockwise
 *   az45_el-15.wav, az045el10.wav, 45_-15.wav      generic: azimuth, then elevation (counter-clockwise by default)
 * SOFA files (HDF5 containers) are not read.
 *
 * Model / 모델
 *   Each response is split into an onset delay and a time-aligned remainder. The aligned responses of both ears are
 *   approximated by a few principal components:  h(direction, ear) ≈ Σ_q c_q(direction, ear) · basis_q,
 *   keeping enough components for 99.5 % of the energy (at most 24). A path then needs only one delay per ear and
 *   Q weights — the same "delay + weights on a few buses" form the sphere model uses, so thousands of paths and
 *   moving sources cost no convolution per path. Delays and weights are tabulated on a 3° grid of directions,
 *   interpolated from the three nearest measured directions.
 *   응답을 시작 지연과 시간 정렬된 나머지로 나누고, 정렬된 응답을 주성분 몇 개로 근사. 경로는 귀마다 지연 하나와 가중치 Q개만 필요.
 */

import { getSincTable, SINC_HALF, SINC_PHASES, SINC_TAPS } from '../dsp/kernels.js';
import { resample } from './wav.js';

export const HRIR_MIN_FILES = 12;

/**
 * Direction in a file name: { az, el } in degrees with az POSITIVE TO THE RIGHT, or null.
 * `ccw` = the generic patterns count the azimuth counter-clockwise (to the left), as SOFA does.
 * 파일 이름의 방향 (az는 오른쪽이 +). ccw = 일반 패턴의 방위가 반시계(왼쪽) 방향.
 */
export function parseHrirName(name, { ccw = true } = {}) {
  const base = String(name || '').replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]+$/i, '');
  const num = (x) => Number(String(x).replace(',', '.'));
  const wrap = (a) => { let v = ((a % 360) + 360) % 360; if (v > 180) v -= 360; return v; };
  let m = base.match(/azi_(-?\d+(?:[.,]\d+)?)_ele_(-?\d+(?:[.,]\d+)?)/i);
  if (m) return { az: wrap(-num(m[1])), el: num(m[2]) }; // SADIE: counter-clockwise / 반시계
  m = base.match(/^[HLR]?(-?\d+)e(\d+)a$/i);
  if (m) return { az: wrap(num(m[2])), el: num(m[1]) }; // KEMAR: clockwise / 시계
  m = base.match(/az[a-z_]*?(-?\d+(?:[.,]\d+)?)[ _-]*el[a-z_]*?(-?\d+(?:[.,]\d+)?)/i) || base.match(/^(-?\d+(?:[.,]\d+)?)[ _](-?\d+(?:[.,]\d+)?)$/);
  if (m) return { az: wrap(ccw ? -num(m[1]) : num(m[1])), el: num(m[2]) };
  return null;
}

const ALIGN = 8; // index of the onset in every aligned response / 정렬된 응답에서 시작점의 위치
const LENGTH = 192; // samples kept after alignment (4 ms at 48 kHz) / 정렬 뒤 남기는 길이
const STEP = 3; // degrees of the direction table / 방향 표의 간격
const D2R = Math.PI / 180;

/** First crossing of 15 % of the peak, with a fraction from linear interpolation. / 최대값의 15 %를 처음 넘는 지점 */
function onsetOf(h) {
  let peak = 0;
  for (let i = 0; i < h.length; i++) { const v = Math.abs(h[i]); if (v > peak) peak = v; }
  if (!peak) return 0;
  const th = 0.15 * peak;
  for (let i = 0; i < h.length; i++) {
    const v = Math.abs(h[i]);
    if (v >= th) { const p = i ? Math.abs(h[i - 1]) : 0; return i - 1 + (v > p ? (th - p) / (v - p) : 1); }
  }
  return 0;
}

/**
 * Build the model from a set { name, sampleRate, items: [{ az, el, L, R }] } (az right-positive, degrees).
 * Returns a plain object that can be posted between threads and stored.
 * 세트에서 모델을 만듦. 스레드 사이로 보내거나 저장할 수 있는 평범한 객체를 돌려줌.
 */
export function buildHrirModel(set, sampleRate = 48000) {
  const items = (set.items || []).filter((x) => Number.isFinite(x.az) && Number.isFinite(x.el) && x.L?.length && x.R?.length);
  if (items.length < 4) throw new Error('an HRIR set needs at least 4 directions');
  const N = items.length;
  const T = getSincTable(SINC_TAPS);
  const onset = new Float64Array(2 * N);
  const V = new Float32Array(2 * N * LENGTH); // aligned responses: rows 0…N−1 left ear, N…2N−1 right ear / 정렬된 응답
  const padded = (h) => { const p = new Float32Array(h.length + 2 * SINC_TAPS); p.set(h, SINC_TAPS); return p; };
  for (let i = 0; i < N; i++) {
    for (let ear = 0; ear < 2; ear++) {
      let h = ear ? items[i].R : items[i].L;
      if (set.sampleRate !== sampleRate) h = resample(h, set.sampleRate, sampleRate);
      const o = onsetOf(h);
      onset[ear * N + i] = o;
      const p = padded(h);
      const row = (ear * N + i) * LENGTH;
      for (let n = 0; n < LENGTH; n++) {
        const pos = o - ALIGN + n + SINC_TAPS;
        const j = Math.floor(pos);
        const base = j - SINC_HALF;
        if (base < 0 || base + SINC_TAPS > p.length) continue;
        const r = Math.round((pos - j) * SINC_PHASES) * SINC_TAPS;
        let acc = 0;
        for (let t = 0; t < SINC_TAPS; t++) acc += p[base + t] * T[r + t];
        V[row + n] = acc * (n >= LENGTH - 24 ? (LENGTH - n) / 24 : 1);
      }
    }
  }
  // principal components by orthogonal iteration on C = Σ v·vᵀ / 직교 반복으로 주성분 구하기
  const L = LENGTH;
  const C = new Float64Array(L * L);
  for (let r = 0; r < 2 * N; r++) { const o = r * L; for (let a = 0; a < L; a++) { const va = V[o + a]; if (va === 0) continue; for (let b = a; b < L; b++) C[a * L + b] += va * V[o + b]; } }
  for (let a = 0; a < L; a++) for (let b = 0; b < a; b++) C[a * L + b] = C[b * L + a];
  let trace = 0;
  for (let a = 0; a < L; a++) trace += C[a * L + a];
  const M = Math.min(24, 2 * N, L);
  let Q = new Float64Array(M * L);
  for (let q = 0; q < M; q++) for (let a = 0; a < L; a++) Q[q * L + a] = Math.sin((q + 1) * (a + 0.5) * 0.37) + (a === q ? 1 : 0);
  const Z = new Float64Array(M * L);
  const ortho = (A) => {
    for (let q = 0; q < M; q++) {
      for (let pass = 0; pass < 2; pass++) for (let p = 0; p < q; p++) { let d = 0; for (let a = 0; a < L; a++) d += A[q * L + a] * A[p * L + a]; for (let a = 0; a < L; a++) A[q * L + a] -= d * A[p * L + a]; }
      let nrm = 0; for (let a = 0; a < L; a++) nrm += A[q * L + a] ** 2;
      nrm = Math.sqrt(nrm) || 1; for (let a = 0; a < L; a++) A[q * L + a] /= nrm;
    }
  };
  ortho(Q);
  for (let it = 0; it < 40; it++) {
    for (let q = 0; q < M; q++) for (let a = 0; a < L; a++) { let s = 0; const ca = a * L, qo = q * L; for (let b = 0; b < L; b++) s += C[ca + b] * Q[qo + b]; Z[q * L + a] = s; }
    Q.set(Z); ortho(Q);
  }
  const lambda = new Float64Array(M);
  for (let q = 0; q < M; q++) { let s = 0; for (let a = 0; a < L; a++) { let z = 0; for (let b = 0; b < L; b++) z += C[a * L + b] * Q[q * L + b]; s += z * Q[q * L + a]; } lambda[q] = s; }
  const order = Array.from({ length: M }, (_, q) => q).sort((a, b) => lambda[b] - lambda[a]);
  let nq = 0, got = 0;
  while (nq < M && (nq < Math.min(6, M) || got < 0.995 * trace)) got += lambda[order[nq++]];
  const basis = order.slice(0, nq).map((q) => Float32Array.from(Q.subarray(q * L, (q + 1) * L)));
  const coef = new Float32Array(2 * N * nq);
  for (let r = 0; r < 2 * N; r++) for (let q = 0; q < nq; q++) { let s = 0; const b = basis[q]; for (let a = 0; a < L; a++) s += V[r * L + a] * b[a]; coef[r * nq + q] = s; }

  // delays relative to the mean onset (taken as the arrival at the centre of the head) / 평균 시작점을 머리 중심 도착으로 삼음
  let mean = 0, min = Infinity;
  for (let i = 0; i < 2 * N; i++) { mean += onset[i] / (2 * N); if (onset[i] < min) min = onset[i]; }
  const lead = Math.ceil(mean - min);

  // direction table: 3 nearest measured directions, weighted by inverse angle / 방향 표: 가장 가까운 세 측정 방향
  const ux = new Float64Array(N), uy = new Float64Array(N), uz = new Float64Array(N);
  for (let i = 0; i < N; i++) { const a = items[i].az * D2R, e = items[i].el * D2R; ux[i] = Math.cos(e) * Math.sin(a); uy[i] = Math.cos(e) * Math.cos(a); uz[i] = Math.sin(e); } // x right, y front, z up
  const azN = 360 / STEP, elN = 180 / STEP + 1;
  const width = 2 * nq + 2;
  const table = new Float32Array(azN * elN * width);
  let worst = 0;
  for (let ie = 0; ie < elN; ie++) {
    const e = (-90 + ie * STEP) * D2R;
    for (let ia = 0; ia < azN; ia++) {
      const a = (-180 + ia * STEP) * D2R;
      const x = Math.cos(e) * Math.sin(a), y = Math.cos(e) * Math.cos(a), z = Math.sin(e);
      let i1 = -1, i2 = -1, i3 = -1, d1 = -2, d2 = -2, d3 = -2;
      for (let i = 0; i < N; i++) {
        const d = x * ux[i] + y * uy[i] + z * uz[i];
        if (d > d1) { i3 = i2; d3 = d2; i2 = i1; d2 = d1; i1 = i; d1 = d; } else if (d > d2) { i3 = i2; d3 = d2; i2 = i; d2 = d; } else if (d > d3) { i3 = i; d3 = d; }
      }
      const ang = (d) => Math.acos(Math.max(-1, Math.min(1, d)));
      const a1 = ang(d1);
      if (a1 > worst) worst = a1;
      let w1 = 1, w2 = 0, w3 = 0;
      if (a1 > 0.2 * D2R && i2 >= 0) { w1 = 1 / a1; w2 = 1 / ang(d2); w3 = i3 >= 0 ? 1 / ang(d3) : 0; const s = w1 + w2 + w3; w1 /= s; w2 /= s; w3 /= s; }
      const o = (ie * azN + ia) * width;
      for (let ear = 0; ear < 2; ear++) {
        const r1 = ear * N + i1, r2 = ear * N + Math.max(0, i2), r3 = ear * N + Math.max(0, i3);
        for (let q = 0; q < nq; q++) table[o + ear * nq + q] = w1 * coef[r1 * nq + q] + w2 * coef[r2 * nq + q] + w3 * coef[r3 * nq + q];
        table[o + 2 * nq + ear] = lead + (w1 * onset[r1] + w2 * onset[r2] + w3 * onset[r3]) - mean;
      }
    }
  }
  return {
    name: String(set.name || 'HRIR').slice(0, 80), count: N, sourceRate: set.sampleRate, sampleRate,
    Q: nq, length: L, basis, table, azN, elN, step: STEP, width,
    latency: lead + ALIGN, // whole samples trimmed after rendering / 렌더 뒤 잘라 내는 정수 표본 수
    captured: got / trace, // share of the energy the Q components keep / 성분 Q개가 담는 에너지 비율
    largestGap: worst / D2R, // degrees from a table direction to the nearest measurement / 표의 방향에서 가장 가까운 측정까지의 최대 각
  };
}
