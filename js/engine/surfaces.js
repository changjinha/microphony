/**
 * Microphony — engine/surfaces.js
 * Surface × surface: the four-dimensional product of two surfaces of constant curvature.
 * 곡면 × 곡면: 곡률이 일정한 두 곡면의 4차원 곱공간.
 *
 * World M²(κ₁) × M²(κ₂) (geometry type 'surfaces'): (x, y) lie on a surface of curvature κ₁ = geometry.kappa and
 * (z, w) on one of curvature κ₂ = geometry.kappa2 (sphere κ > 0, plane 0, hyperbolic plane κ < 0). The (κ₁, κ₂) plane
 * holds six geometries, neighbours sounding alike:
 *
 *                 κ₂ > 0        κ₂ = 0                  κ₂ < 0
 *     κ₁ > 0      S²×S²         S²×E²                   S²×H²
 *     κ₁ = 0      (S²×E²)       flat space E⁴           E²×H²
 *     κ₁ < 0      (S²×H²)       H²×E²                   H²×H²
 *
 * Its κ₂ = 0 line is the τ = 0 line of the (κ, τ) plane × a flat axis (engine/fibered.js, engine/lift.js): there the
 * two descriptions give the same sound, with (z, w) the flat plane.
 * Coordinates: on each surface a position is the point at geodesic distance |p| from the origin in the direction
 * p/|p|, and the axes elsewhere are the origin's carried along that geodesic — as for S²×R (engine/geometry.js).
 *
 * A geodesic of the product is a geodesic on each surface run at a constant ratio: lengths ℓ₁ and ℓ₂,
 *     length      L = √(ℓ₁² + ℓ₂²)
 *     spreading   J = L · S₁(ℓ₁)·(L/ℓ₁) · S₂(ℓ₂)·(L/ℓ₂),   S(ℓ) = sin(√κ·ℓ)/√κ  (ℓ for κ = 0, sinh for κ < 0)
 *                 (the bundle spreads like flat space in the plane of the two geodesics, ∝ L, and sideways on each
 *                 surface as that surface does; flat space: L³)
 *     amplitude   (flat four-dimensional loss at L: the n = 4 terms of engine/basis.js) × √(ℓ₁/S₁)·√(ℓ₂/S₂)
 *     direction   (v₁·ℓ₁/L, v₂·ℓ₂/L); its x, y, z parts are handed on, the w part is not heard as a direction
 * On a sphere the geodesics to a point at angle θ are ℓ = Rθ + 2πRk and 2πR − Rθ + 2πRk (from the other side); a
 * path of the product is one of each surface, every pairing. Each time ℓ passes a multiple of πR on its sphere the
 * bundle closes to a focal surface and the pulse is multiplied by −i: μ = μ₁ + μ₂ in all (engine/basis.js turnPath).
 *
 * What it gets right and what not / 맞는 것과 아닌 것
 *   The leading term of geometric acoustics for u_tt = c²(Δu − (κ₁ + κ₂)·u/4) (the shift that S²×R and H²×R use, once
 *   per surface). Exact for κ₁ = κ₂ = 0. Checked against the double mode sum on S²×S² away from the focal surfaces,
 *   and S²×H², E²×H², H²×H² against the exact resolvent (Legendre Q on H², summed or integrated over the other
 *   surface's spectrum): within 0.7 % from 300 Hz up at radii 2–5 m; the error falls as 1/f (H²×H² at R 2, 3 m:
 *   7 % at 50 Hz, 3.4 % at 100 Hz) (selfcheck/checks.js). Near a focal surface (a source straight above the
 *   listener's point or its opposite point on a sphere) the arrivals around it are replaced by the uniform form of
 *   engine/focus.js: with one sphere (S²×E², S²×H²) on every lap, within 0.6 % of the exact field on the focal
 *   surface at 300 Hz; with two (S²×S²) on the first focus pair of each sphere only, so that right on a focal
 *   surface the later laps are still floored at 5 cm (6.5 % off there, 0.5 % at 6 cm from it).
 *   기하 음향의 첫 항. S²×S²는 이중 모드 합, H²가 든 셋은 정확한 레졸벤트와 대조(오차는 1/f로 줄어듦).
 *   초점면 근처는 균일 근사(engine/focus.js). S²×S²는 첫 초점 쌍만이라 초점면 바로 위에서는 뒤 바퀴가 5 cm 바닥.
 */

import { MIN_DISTANCE, pathGains, turnPath } from './basis.js';
import { focusPlan, focusSide, focusWeight, pairFocus, subPath } from './focus.js';

const KAPPA_MIN = 1e-7;
const PATH_CAP = 20000;

/** The two curvatures of a 'surfaces' world, tiny ones taken as flat. / 두 곡률 (아주 작으면 평탄) */
export function surfacesParams(world) {
  const snap = (v) => (Math.abs(+v || 0) < KAPPA_MIN ? 0 : +v);
  return [snap(world.geometry.kappa), snap(world.geometry.kappa2)];
}

/**
 * One surface as the provider sees it: how many geodesics join two points, and what each one is. On a sphere with a
 * focus plan the first focus pair is followed by its M sub-paths (engine/focus.js): half-order level 1, direction
 * spread around the focus (sgn along the way to the point, crs across it).
 * 한 곡면: 두 점을 잇는 측지선들. 구면이고 초점 계획이 있으면 첫 초점 쌍의 부분 경로 M개가 뒤따름.
 */
function family(kappa, laps, plan, pairs) {
  const R = kappa === 0 ? Infinity : 1 / Math.sqrt(Math.abs(kappa));
  const M = kappa > 0 && plan ? plan.M : 0;
  const n = kappa > 0 ? 2 * laps + pairs * M : 1, turn = 2 * Math.PI * R;
  // fills len[], sgn[] (direction: towards the point or away from it), crs[] (across), fac[] = √(ℓ/S), mu[], half[] / 길이, 방향, 인수, 초점 횟수, 반차수
  const len = new Float64Array(n), sgn = new Float64Array(n), crs = new Float64Array(n), fac = new Float64Array(n), mu = new Int32Array(n), half = new Int32Array(n);
  const put = (i, ell, s) => {
    const side = kappa > 0 ? R * Math.abs(Math.sin(ell / R)) : kappa < 0 ? R * Math.sinh(ell / R) : ell;
    len[i] = ell; sgn[i] = s;
    fac[i] = ell < 1e-9 ? 1 : Math.sqrt(ell / Math.max(side, Math.min(MIN_DISTANCE, ell)));
    mu[i] = kappa > 0 ? Math.floor(ell / (Math.PI * R)) : 0;
  };
  const sub = [0, 0];
  return {
    n, len, sgn, crs, fac, mu, half,
    set(d) {
      if (kappa <= 0) { put(0, d, 1); return; }
      for (let k = 0; k < laps; k++) { put(2 * k, d + k * turn, 1); put(2 * k + 1, turn - d + k * turn, -1); }
      if (!M) return;
      // the focus pairs (the first `pairs`): the uniform form within W of the focus / 초점 쌍: W 안에서 균일 근사
      const side = focusSide(Math.min(Math.PI, d / R));
      for (let p = 0; p < pairs; p++) {
        const m = pairFocus(side, p), lo = side.odd ? 2 * p : 2 * p + 1, hi = side.odd ? 2 * p + 1 : 2 * p + 2, live = hi < 2 * laps;
        const beta = live ? focusWeight(plan, R * side.psi) : 0;
        if (live) { fac[lo] *= 1 - beta; fac[hi] *= 1 - beta; }
        const u = side.odd ? 1 : -1; // the earlier arrival goes towards the point (A) or away from it (B) / 먼저 도착이 A인지 B인지
        for (let j = 0; j < M; j++) {
          const i = 2 * laps + p * M + j;
          subPath(plan, m, side.psi, beta, j, sub);
          len[i] = sub[0]; fac[i] = sub[1]; mu[i] = m - 1; half[i] = 1;
          sgn[i] = -plan.cos[j] * u; crs[i] = plan.sin[j];
        }
      }
    },
  };
}

/**
 * Point listener in M²(κ₁) × M²(κ₂). `makeBase(at, κ)` gives a surface seen from the point `at` = [a, b]:
 * (p, out) → out = [distance, vx, vy], the unit direction to p in the frame at `at` (engine/geometry.js).
 * 곡면 × 곡면의 점 청자.
 */
export function makeSurfacesProvider(scene, basis, makeBase, { maxDist = Infinity, maxPaths = 400000 } = {}) {
  const { world, listener } = scene;
  const [k1, k2] = surfacesParams(world);
  const c = basis.c, K = basis.K, lp = listener.position;
  const want = (kappa) => (kappa > 0 ? Math.max(1, Number.isFinite(maxDist) ? Math.ceil((maxDist * Math.sqrt(kappa)) / (2 * Math.PI)) + 1 : 8) : 1);
  let l1 = want(k1), l2 = want(k2);
  const notes = [];
  // foci of a sphere factor: the uniform form near its first focus pair (engine/focus.js) / 구면 인수의 첫 초점 쌍에 균일 근사
  const plan1 = k1 > 0 ? focusPlan(basis, 1 / Math.sqrt(k1)) : null, plan2 = k2 > 0 ? focusPlan(basis, 1 / Math.sqrt(k2)) : null;
  const m1 = plan1 ? plan1.M : 0, m2 = plan2 ? plan2.M : 0;
  // one sphere: every lap's focus pair; two spheres: the first pair of each, or the product of the lists grows too
  // long (later laps keep the geometric arrivals, floored at 5 cm) / 구면 하나면 모든 바퀴, 둘이면 첫 쌍만
  const both = k1 > 0 && k2 > 0, u1 = () => (both ? 1 : l1), u2 = () => (both ? 1 : l2);
  const size = () => (k1 > 0 ? 2 * l1 + u1() * m1 : 1) * (k2 > 0 ? 2 * l2 + u2() * m2 : 1);
  const cap = Math.min(maxPaths, PATH_CAP);
  let cut = false;
  while (size() > cap && (l1 > 1 || l2 > 1)) { if (l1 >= l2) l1--; else l2--; cut = true; }
  if (cut) notes.push({ key: 'note.lapsTruncated', value: Math.max(k1 > 0 ? l1 : 0, k2 > 0 ? l2 : 0) });
  const A = family(k1, l1, plan1, u1()), B = family(k2, l2, plan2, u2());
  const count = A.n * B.n;
  const base1 = makeBase([lp[0], lp[1]], k1), base2 = makeBase([lp[2], lp[3] || 0], k2);
  const a = [0, 0, 1], b = [0, 0, 1], p1 = [0, 0], p2 = [0, 0];
  return {
    count, K, notes, kind: 'point', images: count,
    evaluate(src, P) {
      p1[0] = src[0]; p1[1] = src[1]; p2[0] = src[2]; p2[1] = src[3] || 0;
      base1(p1, a); base2(p2, b);
      A.set(a[0]); B.set(b[0]);
      for (let i = 0; i < A.n; i++) for (let j = 0; j < B.n; j++) {
        const o = i * B.n + j;
        const e1 = A.len[i], e2 = B.len[j], L = Math.max(MIN_DISTANCE, Math.hypot(e1, e2)), h = A.half[i] + B.half[j];
        P.delay[o] = L / c;
        pathGains(basis, L, A.fac[i] * B.fac[j], P.gain, o * K, h);
        turnPath(basis, P.gain, o * K, A.mu[i] + B.mu[j], h);
        // along the geodesic (sgn) and, for sub-paths, across it (crs): (vx, vy) and (−vy, vx) / 측지선 방향과 그 가로
        const s1 = A.sgn[i] * e1 / L, c1 = A.crs[i] * e1 / L, s2 = B.sgn[j] * e2 / L, c2 = B.crs[j] * e2 / L;
        P.dir[o * 3] = a[1] * s1 - a[2] * c1; P.dir[o * 3 + 1] = a[2] * s1 + a[1] * c1; P.dir[o * 3 + 2] = b[1] * s2 - b[2] * c2;
      }
      return P;
    },
    /** Along the x, y, z part of the arrival direction, as far as the path is long. / 도착 방향의 x, y, z 성분으로 경로 길이만큼 */
    marker(i, P, out) {
      const r = P.delay[i] * c;
      out[0] = lp[0] + P.dir[i * 3] * r; out[1] = lp[1] + P.dir[i * 3 + 1] * r; out[2] = lp[2] + P.dir[i * 3 + 2] * r;
    },
  };
}
