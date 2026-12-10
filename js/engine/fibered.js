/**
 * Microphony — engine/fibered.js
 * The (κ, τ) plane: one family of homogeneous spaces that holds six of the eight geometries.
 * (κ, τ) 평면: 여덟 기하 중 여섯을 담는 한 가족.
 *
 * (x, y) on a surface of constant curvature κ (sphere κ > 0, plane 0, hyperbolic plane κ < 0), z along a fibre, and
 * going round a loop on the surface shifts z by 2τ × the enclosed area. In polar coordinates about the origin:
 *     ds² = dr² + S(r)²·dφ² + (dz − 2τ·A(r)·dφ)²,     S = sin(√κ·r)/√κ,   A = (1 − cos(√κ·r))/κ
 *
 *                 τ = 0                    τ ≠ 0
 *     κ > 0       S²×R                     squashed 3-sphere (Berger sphere); the round S³ of radius 1/|τ| on κ = 4τ²
 *     κ = 0       flat space E³            Nil
 *     κ < 0       H²×R                     SL₂R~
 *
 * Not everything is continuous. For κ > 0 and τ ≠ 0 the space is closed: the fibre is a circle of circumference
 * 8π|τ|/κ (z and z + 8π|τ|/κ are the same point), which shrinks to nothing as τ → 0 — the space collapses onto the
 * sphere instead of opening up into S²×R. S²×R is the separate case τ = 0 exactly. Everywhere else neighbours
 * sound alike. τ < 0 is the mirror image of τ > 0.
 * κ > 0, τ ≠ 0에서는 공간이 닫혀 있음: 올이 둘레 8π|τ|/κ의 원. τ → 0이면 S²×R로 열리는 것이 아니라 구면으로 찌부러짐.
 *
 * Geodesics from the origin with direction (a·cos α, a·sin α, w): the shadow on the surface has constant curvature
 * k = 2τw/a. With ν² = k² + κ, x = aL/2, Sx = sin(νx)/ν, C = cos(νx) (sinh, cosh for ν² < 0):
 *     chord      sin(√κ·ρ/2) = √κ·|Sx|          tangent–chord angle  tan δ = k·Sx/C
 *     height     z = wL + (2τ/κ)·(2δ − k·a·L)                                  (Gauss–Bonnet)
 * Spreading, in closed form (w = cos β, k' = dk/dβ = −2τ/a², E = k² + κC², T = (Sx − C·x)/ν²):
 *     J = −4·Sx·D/a,   D = Q_L·z_β − Q_β·z_L
 *     Q_L = C·a/2      Q_β = C·w·L/2 − k·k'·T
 *     z_L = w + 2τ·k·a·ν²·Sx²/E      z_β = −a·L + 2τ·ν²·(2k'·C·T + k·w·L·Sx²)/E
 * A path has passed one focal line for every zero of Sx and of D along it (counted along the geodesic): factor (−i)^μ.
 *
 * κ ≤ 0 uses the solver of engine/sl2.js (one direct path, pairs of extra ones). κ > 0 is solved here: for a target
 * at base distance ρ the chord equation leaves u = νx in the bands |sin u| ≥ sin(√κ·ρ/2); on each band the height
 * G(u) is sampled and every crossing of z + j·(fibre length), and of the mirror image's −z + j·(fibre length), is a
 * geodesic. Geometric acoustics, leading term. Checked: on κ = 4τ² it reproduces the exact S³ solution.
 */

import { MIN_DISTANCE, pathGains } from './basis.js';
import { sl2Geodesics } from './sl2.js';

const wrapPi = (x) => x - 2 * Math.PI * Math.round(x / (2 * Math.PI));
const KAPPA_MIN = 1e-7, TAU_MIN = 1e-6;

/** κ and τ of a world, and which solver they call for. / 세계의 κ, τ와 풀이 종류 */
export function fiberedParams(world) {
  const g = world.geometry;
  const kappa = +g.kappa || 0, tau = +g.tau || 0;
  if (Math.abs(tau) < TAU_MIN) return { kappa, tau: 0, kind: kappa > KAPPA_MIN ? 's2r' : kappa < -KAPPA_MIN ? 'h2r' : 'flat', base: 1 / Math.sqrt(Math.max(Math.abs(kappa), 1e-12)) };
  if (kappa > KAPPA_MIN) return { kappa, tau, kind: 'berger', base: 1 / Math.sqrt(kappa), fibre: (8 * Math.PI * Math.abs(tau)) / kappa };
  const k = Math.min(kappa, -KAPPA_MIN); // flat base: a very large hyperbolic plane / 평탄한 바닥은 아주 큰 쌍곡면으로
  return { kappa: k, tau, kind: 'open', base: 1 / Math.sqrt(-k) };
}

/** Signed area of the triangle (origin, p, q) on the surface of curvature κ, counter-clockwise positive. / 삼각형 (원점, p, q)의 부호 있는 넓이 */
export function fiberedTriangleArea(kappa, p, q) {
  const r1 = Math.hypot(p[0], p[1]), r2 = Math.hypot(q[0], q[1]);
  const d = Math.atan2(q[1], q[0]) - Math.atan2(p[1], p[0]);
  const s = Math.sqrt(Math.abs(kappa));
  // tan(κ·area/2) = t₁t₂·sin d / (1 + t₁t₂·cos d) with t = tan(√κ·r/2); tanh and a minus sign for κ < 0
  const [s1, c1, s2, c2] = kappa > 0 ? [Math.sin((s * r1) / 2), Math.cos((s * r1) / 2), Math.sin((s * r2) / 2), Math.cos((s * r2) / 2)] : [Math.sinh((s * r1) / 2), Math.cosh((s * r1) / 2), Math.sinh((s * r2) / 2), Math.cosh((s * r2) / 2)];
  return (2 / Math.abs(kappa)) * Math.atan2(s1 * s2 * Math.sin(d), c1 * c2 + (kappa > 0 ? 1 : -1) * s1 * s2 * Math.cos(d));
}

/** Geodesic of length L, polar angle β from +z (0 < β ≤ π/2), τ > 0 → out = [signed chord ρ̃, height z, angle δ]. */
function forward(kappa, tau, L, beta, out) {
  const w = Math.cos(beta), a = Math.sin(beta);
  const k = (2 * tau * w) / a, x = (a * L) / 2, nu2 = k * k + kappa;
  let Sx, delta;
  if (nu2 > 1e-18) {
    const nu = Math.sqrt(nu2), u = nu * x, su = Math.sin(u), cu = Math.cos(u);
    Sx = su / nu;
    delta = u + wrapPi(Math.atan2(k * Sx, cu) - Math.atan2(su, cu));
  } else if (nu2 < -1e-18) {
    const n = Math.sqrt(-nu2);
    Sx = Math.sinh(n * x) / n;
    delta = Math.atan((k * Sx) / Math.cosh(n * x));
  } else { Sx = x; delta = Math.atan(k * x); }
  const q = Math.sqrt(Math.abs(kappa));
  out[0] = kappa > 0 ? (2 / q) * Math.asin(Math.max(-1, Math.min(1, q * Sx))) : (2 / q) * Math.asinh(q * Sx);
  out[1] = w * L + ((2 * tau) / kappa) * (2 * delta - 2 * k * x);
  out[2] = delta;
}

/** Where the geodesic from the origin with unit direction d has got to after the length L: out = [ρ, φ, z]. / 원점에서 방향 d로 길이 L만큼 간 곳 */
export function fiberedPoint(kappa, tau, L, d, out) {
  const flip = tau < 0 ? -1 : 1; // τ < 0 is the mirror image y → −y / τ < 0은 y → −y 거울상
  const dy = flip * d[1];
  const a = Math.hypot(d[0], dy), m = d[2] < 0 ? -1 : 1; // downward: the mirror image (φ, z) → (−φ, −z) / 아래 방향은 거울상
  if (a < 1e-9) { out[0] = 0; out[1] = 0; out[2] = m * L; return out; }
  const f = [0, 0, 0];
  forward(kappa, Math.abs(tau), L, Math.atan2(a, Math.abs(d[2])), f);
  let ang = Math.atan2(dy, d[0]) + m * f[2];
  if (f[0] < 0) ang += Math.PI;
  out[0] = Math.abs(f[0]); out[1] = flip * ang; out[2] = m * f[1];
  return out;
}

/** D of the header for a geodesic with fixed k, ν, a, w (ν > 0) at the parameter u = ν·a·L/2. */
function spreadD(kappa, tau, k, nu, a, w, u) {
  const x = u / nu, L = (2 * x) / a, C = Math.cos(u), Sx = Math.sin(u) / nu;
  const T = Math.abs(u) < 1e-2 ? ((x * x * x) / 3) * (1 - (u * u) / 10) : (Sx - C * x) / (nu * nu);
  const kb = (-2 * tau) / (a * a), E = k * k + kappa * C * C + 1e-300;
  const QL = (C * a) / 2, zL = w + (2 * tau * k * a * nu * nu * Sx * Sx) / E;
  const Qb = (C * w * L) / 2 - k * kb * T, zb = -a * L + (2 * tau * nu * nu * (2 * kb * C * T + k * w * L * Sx * Sx)) / E;
  return QL * zb - Qb * zL;
}

const ROW = 7; // length, direction (3), J, exists, focal lines passed / 길이, 방향, J, 존재, 지난 초점선 수
const SAMPLES = 48;

/** Slot layout of the squashed sphere for B bands: { off, n, count }. / 찌그러진 구면의 경로 자리 배치 */
export function bergerSlots(kappa, tau, B) {
  const off = [], n = [];
  let count = 0;
  for (let m = 0; m < B; m++) { const N = Math.ceil((m + 1) * (kappa / (8 * tau * tau) + 0.5)) + 1; off.push(count); n.push(N); count += 4 * N; }
  return { off, n, count };
}

/**
 * All geodesics of the squashed sphere (κ > 0, τ > 0) from the origin to the point at base distance rho, angle phi,
 * height qz, in the first B bands. A path keeps its slot while the target moves: band, upward or mirrored, how many
 * times round the fibre (modulo the slots of the band), rising or falling crossing.
 */
export function bergerGeodesics(kappa, tau, rho, phi, qz, slots, rows) {
  const q = Math.sqrt(kappa), P = (8 * Math.PI * tau) / kappa;
  const Sh = Math.min(1 - 1e-9, Math.max(1e-9, Math.sin(Math.min(Math.PI / 2, (q * rho) / 2))));
  const u0 = Math.asin(Sh);
  rows.fill(0);
  const st = { k: 0, nu: 0, w: 0, a: 0, L: 0, dgeo: 0, z: 0 };
  const at = (u) => {
    const sn = Math.sin(u), cs = Math.cos(u), abs = Math.max(Math.abs(sn), Sh);
    const nu = (q * abs) / Sh, k = Math.sqrt(Math.max(0, nu * nu - kappa));
    const s = (2 * u) / nu, n = Math.hypot(k, 2 * tau), y = (k / nu) * sn;
    st.k = k; st.nu = nu; st.w = k / n; st.a = (2 * tau) / n; st.L = s / st.a;
    st.dgeo = Math.atan2(Math.abs(y), sn < 0 ? -cs : cs);
    st.z = st.w * st.L + ((2 * tau) / kappa) * (2 * (u + wrapPi(Math.atan2(y, cs) - Math.atan2(sn, cs))) - k * s);
    return st.z;
  };
  const g = new Float64Array(SAMPLES), dEnd = new Float64Array(SAMPLES), muAt = new Int32Array(SAMPLES);
  // focal lines passed by the geodesic that `at` was last called for, up to its parameter u: zeros of Sx (u = π, 2π, …)
  // and sign changes of D along it / 지난 초점선의 수: Sx의 영점과 D의 부호 변화
  const countFocal = (u) => {
    let mu = Math.floor(u / Math.PI), prev = -1;
    const steps = Math.ceil((24 * u) / Math.PI) + 8;
    for (let n = 1; n <= steps; n++) { const d = spreadD(kappa, tau, st.k, st.nu, st.a, st.w, (u * n) / steps); if (d * prev < 0) mu++; if (d !== 0) prev = d; }
    return mu;
  };
  for (let m = 0; m < slots.off.length; m++) {
    const lo = m * Math.PI + u0, hi = (m + 1) * Math.PI - u0, du = (hi - lo) / (SAMPLES - 1), N = slots.n[m];
    let gmin = Infinity, gmax = -Infinity;
    for (let i = 0; i < SAMPLES; i++) {
      const u = lo + i * du;
      g[i] = at(u); if (g[i] < gmin) gmin = g[i]; if (g[i] > gmax) gmax = g[i];
      // the count only changes along the band where D at the end point changes sign: recount there, carry it otherwise
      // 띠를 따라가며 끝점의 D 부호가 바뀌는 곳에서만 다시 셈
      dEnd[i] = spreadD(kappa, tau, st.k, st.nu, st.a, st.w, u);
      muAt[i] = i > 0 && dEnd[i] * dEnd[i - 1] > 0 ? muAt[i - 1] : countFocal(u);
    }
    for (let mir = 0; mir < 2; mir++) {
      const s = mir ? -1 : 1;
      const j0 = Math.ceil((gmin - s * qz) / P), j1 = Math.min(Math.floor((gmax - s * qz) / P), j0 + N - 1);
      for (let j = j0; j <= j1; j++) {
        const t = s * qz + j * P, res = ((j % N) + N) % N;
        let rising = false, falling = false;
        for (let i = 0; i < SAMPLES - 1 && !(rising && falling); i++) {
          const up = g[i] < t && g[i + 1] >= t, down = g[i] > t && g[i + 1] <= t;
          if (!(up && !rising) && !(down && !falling)) continue;
          let a = lo + i * du, b = a + du;
          for (let it = 0; it < 32; it++) { const mid = 0.5 * (a + b); if ((at(mid) > t) === up) b = mid; else a = mid; }
          const u = 0.5 * (a + b);
          at(u);
          const D = spreadD(kappa, tau, st.k, st.nu, st.a, st.w, u);
          const mu = D * dEnd[i] > 0 ? muAt[i] : D * dEnd[i + 1] > 0 ? muAt[i + 1] : countFocal(u);
          const alpha = (mir ? -phi : phi) - st.dgeo;
          const o = (slots.off[m] + (mir * N + res) * 2 + (up ? 0 : 1)) * ROW;
          rows[o] = st.L;
          rows[o + 1] = st.a * Math.cos(alpha); rows[o + 2] = s * st.a * Math.sin(alpha); rows[o + 3] = s * st.w;
          rows[o + 4] = (-4 * (Math.sin(u) / st.nu) * D) / st.a;
          rows[o + 5] = 1; rows[o + 6] = mu;
          if (up) rising = true; else falling = true;
        }
      }
    }
  }
  return rows;
}

/**
 * Point listener for τ ≠ 0 (the caller sends τ = 0 to the product geometries). `base(src, out)` gives the surface
 * part: out = [distance, vx, vy], the unit direction to the source in the listener's frame (engine/geometry.js).
 * τ ≠ 0인 경우의 점 청자. τ = 0은 호출하는 쪽에서 곱공간으로 보냄.
 */
export function makeFiberedProvider(scene, basis, base, { maxDist = Infinity, maxPaths = 400000 } = {}) {
  const { world, listener } = scene;
  const prm = fiberedParams(world);
  const { kappa } = prm, tau = Math.abs(prm.tau), flip = prm.tau < 0 ? -1 : 1;
  const c = basis.c, K = basis.K, bands = basis.bands;
  const far = Number.isFinite(maxDist) ? maxDist : 100;
  const notes = [];
  let count, solve;
  if (prm.kind === 'berger') {
    const cap = Math.min(maxPaths, 6000);
    let B = Math.max(1, Math.ceil(((tau + Math.sqrt(kappa) / 2) * far) / Math.PI) + 1);
    let slots = bergerSlots(kappa, tau, B);
    while (slots.count > cap && B > 1) slots = bergerSlots(kappa, tau, --B);
    if (B < Math.ceil(((tau + Math.sqrt(kappa) / 2) * far) / Math.PI) + 1) notes.push({ key: 'note.fibreTruncated', value: B });
    count = slots.count;
    solve = (rho, phi, z, rows) => bergerGeodesics(kappa, tau, rho, phi, z, slots, rows);
  } else {
    const lam = Math.sqrt(-kappa);
    const pairs = Math.max(0, Math.min(Math.floor((maxPaths - 1) / 2), 200, Math.floor((tau * far) / Math.PI)));
    count = 1 + 2 * pairs;
    const six = new Float64Array(count * 6);
    solve = (rho, phi, z, rows) => {
      sl2Geodesics(lam, tau, rho, phi, z, pairs, six);
      for (let i = 0; i < count; i++) { for (let n = 0; n < 6; n++) rows[i * ROW + n] = six[i * 6 + n]; rows[i * ROW + 6] = i; }
    };
  }
  const rows = new Float64Array(count * ROW);
  const b = [0, 0, 0];
  const lp = listener.position;
  return {
    count, K, notes, kind: 'point', images: count,
    evaluate(src, P) {
      base(src, b);
      // moving the listener to the origin shifts the fibre by −2τ × area(origin, listener, source) / 청자를 원점으로 옮길 때 올 방향의 밀림
      const zRel = src[2] - lp[2] - 2 * prm.tau * fiberedTriangleArea(kappa, lp, src);
      solve(b[0], flip * Math.atan2(b[2], b[1]), zRel, rows);
      for (let i = 0; i < count; i++) {
        const o = i * ROW;
        if (!rows[o + 5]) { P.delay[i] = Infinity; for (let n = 0; n < K; n++) P.gain[i * K + n] = 0; continue; }
        const L = Math.max(MIN_DISTANCE, rows[o]), mu = rows[o + 6];
        P.delay[i] = L / c;
        const f = L / Math.sqrt(Math.max(Math.abs(rows[o + 4]), MIN_DISTANCE * L));
        pathGains(basis, L, mu & 2 ? -f : f, P.gain, i * K);
        if (mu & 1) for (let n = 0; n < bands; n++) { P.gain[i * K + n * 2 + 1] = P.gain[i * K + n * 2]; P.gain[i * K + n * 2] = 0; }
        P.dir[i * 3] = rows[o + 1]; P.dir[i * 3 + 1] = flip * rows[o + 2]; P.dir[i * 3 + 2] = rows[o + 3];
      }
      return P;
    },
    marker(i, P, out) {
      const r = P.delay[i] * c;
      out[0] = lp[0] + P.dir[i * 3] * r; out[1] = lp[1] + P.dir[i * 3 + 1] * r; out[2] = lp[2] + P.dir[i * 3 + 2] * r;
    },
  };
}
