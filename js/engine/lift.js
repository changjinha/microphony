/**
 * Microphony — engine/lift.js
 * A curved three-dimensional geometry × a flat line: four dimensions out of the paths the 3-D geometry already has.
 * 휜 3차원 기하 × 평탄한 직선: 3차원 기하가 이미 가진 경로에서 만드는 4차원.
 *
 * World M³ × R (world.geometry.flatAxes = 1): (x, y, z) lie in the curved geometry M³, w is a flat axis. This gives
 * S³×E, H³×E, S²×E², H²×E², Nil×E, SL₂R~×E, Sol×E and, on the (κ, τ) plane, everything between six of them.
 *
 * A geodesic of the product is a geodesic of M³ (its shadow, length ℓ) climbing along w at a constant slope
 * (height h = w_source − w_listener):
 *     length      L = √(ℓ² + h²)
 *     direction   the shadow's direction × ℓ/L, and h/L along w (dropped on the way to the ears, as in flat n = 4)
 *     spreading   J₄ = J₃(ℓ)·(L/ℓ)²·L        (J₃ = area of the 3-D wavefront per solid angle; flat space: ℓ², L³)
 *     focal lines those of the shadow: the same count μ
 * so the path is that of flat four-dimensional space at distance L — the n = 4 terms of engine/basis.js — times
 * ℓ/√|J₃(ℓ)|, the factor the 3-D provider already puts on its own path.
 *
 * What is exact and what is not / 정확한 것과 아닌 것
 *   The frequency response of M³ × R is the 3-D one integrated over the wavenumber along w:
 *       G₄(h; k) = (1/2π) ∫ dq e^{iqh} G₃(√(k² − q²)).
 *   A 3-D path A·e^{ikℓ}/ℓ becomes A·(flat 4-D response at L) under it, exactly. So the lift adds no approximation
 *   of its own: S³×E and H³×E are exact (as S³ and H³ are, for u_tt = c²(Δu ∓ u/R²)), the others are the leading
 *   term of geometric acoustics exactly as far as their 3-D versions are (engine/geometry.js, nil.js, sl2.js,
 *   fibered.js, sol.js), and wrong on their focal lines in the same way — except S²×E², whose sphere foci the 3-D
 *   S²×R already treats with the uniform form (engine/focus.js); its sub-paths are lifted at their own 4-D length. The n = 4 kernels themselves are the
 *   two-term expansion of engine/basis.js (below 0.5 dB at kr = 1), not the exact Hankel function.
 *   Checked: S³×E against its mode sum; a large radius against flat n = 4 (selfcheck/checks.js).
 *   올림은 자체 근사를 더하지 않음: S³×E, H³×E는 정확하고, 나머지는 3차원판과 같은 정도의 기하 음향 근사.
 *
 * How it is done: the 3-D provider is run on a bare basis (one band, 1/r, a turned kernel) so that each of its paths
 * reads back as (ℓ, direction, ±ℓ/√|J₃|, turned or not); the 4-D path is then written on the real basis.
 * 3차원 제공자를 맨 기저 위에서 돌려 경로마다 (ℓ, 방향, 인수, 돌림 여부)를 읽고, 실제 기저 위에 4차원 경로를 씀.
 */

import { pathGains, turnPath } from './basis.js';

/**
 * The basis the 3-D provider is read through: gain = ±(ℓ/√|J₃|)/ℓ on kernel 0, or on kernel 1 after an odd number of
 * focal lines. With a sphere factor, kernels 2 and 3 carry the sub-paths near its foci (engine/focus.js): there the
 * gain is w·ℓ^{−3/2} (k_ref = 1), w the sub-path's weight, which the 4-D path takes over at its own length L.
 * 3차원 제공자를 읽어 내는 맨 기저. 구면 인수가 있으면 커널 2, 3이 초점 근처의 부분 경로 (이득 w·ℓ^{−3/2}).
 */
const bareBasis = (basis) => { const H = Math.min(1, basis.halves || 0); return { n: 3, c: basis.c, sampleRate: basis.sampleRate, K: 2 + 2 * H, bands: 1, modes: 2 + 2 * H, terms: 1, focal: true, halves: H, kRef: 1, exponent: 1, rRef: 1, nearCoef: 0, bandNeper: [0] }; };

/** The same world without its flat axes. / 평탄한 축을 뗀 같은 세계 */
export const unlifted = (world) => ({ ...world, geometry: { ...world.geometry, flatAxes: 0 } });

/**
 * @param makeInner  (scene3, bareBasis) → the 3-D provider of the same scene without the flat axis
 * 평탄한 축이 하나 얹힌 휜 세계의 점 청자. makeInner는 같은 장면의 3차원 제공자를 만듦.
 */
export function makeLiftedProvider(scene, basis, makeInner) {
  const bare = bareBasis(basis);
  const inner = makeInner({ ...scene, world: unlifted(scene.world) }, bare);
  const { count } = inner;
  const KB = bare.K;
  const Q = { count, delay: new Float64Array(count), gain: new Float32Array(count * KB), dir: new Float32Array(count * 3) };
  const c = basis.c, K = basis.K, lp = scene.listener.position, lw = lp[3] || 0;
  return {
    ...inner, count, K, images: inner.images ?? count,
    evaluate(src, P) {
      inner.evaluate(src, Q);
      const h = (src[3] || 0) - lw;
      for (let i = 0; i < count; i++) {
        const g0 = Q.gain[i * KB], g1 = Q.gain[i * KB + 1], g2 = KB > 2 ? Q.gain[i * KB + 2] : 0, g3 = KB > 2 ? Q.gain[i * KB + 3] : 0, d = Q.delay[i];
        if (!Number.isFinite(d) || (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0)) {
          P.delay[i] = Number.isFinite(d) ? Math.hypot(d * c, h) / c : d;
          for (let k = 0; k < K; k++) P.gain[i * K + k] = 0;
          P.dir[i * 3] = Q.dir[i * 3]; P.dir[i * 3 + 1] = Q.dir[i * 3 + 1]; P.dir[i * 3 + 2] = Q.dir[i * 3 + 2];
          continue;
        }
        const ell = d * c, L = Math.hypot(ell, h), q = ell / L;
        P.delay[i] = L / c;
        if (g2 !== 0 || g3 !== 0) {
          // a sub-path near a focus: half-order level 1 at the 4-D length / 초점 근처 부분 경로: 4차원 길이에서 반차수 단계 1
          pathGains(basis, L, (g3 !== 0 ? g3 : g2) * ell * Math.sqrt(ell), P.gain, i * K, 1);
          if (g3 !== 0) turnPath(basis, P.gain, i * K, 1, 1);
        } else {
          pathGains(basis, L, (g1 !== 0 ? g1 : g0) * ell, P.gain, i * K);
          if (g1 !== 0) turnPath(basis, P.gain, i * K, 1);
        }
        P.dir[i * 3] = Q.dir[i * 3] * q; P.dir[i * 3 + 1] = Q.dir[i * 3 + 1] * q; P.dir[i * 3 + 2] = Q.dir[i * 3 + 2] * q;
      }
      return P;
    },
    /** The shadow of the path's far end: along its arrival direction, as far as the shadow is long. / 경로 끝의 그림자: 도착 방향으로 그림자 길이만큼 */
    marker(i, P, out) {
      const r = Number.isFinite(P.delay[i]) ? P.delay[i] * c : 0;
      out[0] = lp[0] + P.dir[i * 3] * r; out[1] = lp[1] + P.dir[i * 3 + 1] * r; out[2] = lp[2] + P.dir[i * 3 + 2] * r;
    },
  };
}
