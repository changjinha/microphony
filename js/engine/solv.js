/**
 * Microphony — engine/solv.js
 * The stretch family: spaces in which going along z stretches, squeezes and shears the other axes at a steady rate.
 * 늘임 가족: z 방향으로 갈수록 나머지 축이 일정한 비율로 늘어나고 줄어들고 밀리는 공간들.
 *
 *     ds² = dz² + |e^(−zA)·dx|²        x = (x, y) in three dimensions, (x, y, w) in four (geometry.flatAxes = 1)
 *     A = −diag(stretch) + shear:  A_xy = shear[0],  A_yw = shear[1]          (all in 1/m)
 * so with no shear the length of a step along axis i is e^(stretch_i·z) times its coordinate step. Each such space is
 * a group (x, z)·(x′, z′) = (x + e^(zA)·x′, z + z′) with a metric that the group's own motions leave alone: it is
 * homogeneous, and that motion brings the listener to the origin. Directions are read in the frame e^(zA) (the
 * coordinate axes rescaled to unit length; with shear, the sheared axes), z last.
 *
 *   three dimensions (stretch_x, stretch_y; shear_xy)        four dimensions (stretch_x, stretch_y, stretch_w; shear_xy, shear_yw)
 *     (0, 0)        flat space E³                               (0, 0, 0)        E⁴
 *     (a, a)        hyperbolic space H³, radius 1/a             (a, a, a)        H⁴
 *     (a, −a)       Sol (engine/sol.js, same coordinates)       (a, a, 0)        H³×E         (a, −a, 0)   Sol×E
 *     (a, 0)        H²×R (y is the flat axis)                   (a, a, −2a)      Sol₀⁴        (a, b, −a−b) the Sol⁴ family
 *     shear c       Nil with twist τ = c/2 (x is the fibre)     shear (c, 0)     Nil×E        shear (c, c) Nil⁴
 * Everything between is a homogeneous space too, and neighbours sound alike. These are other coordinates than the
 * ones engine/geometry.js and engine/nil.js use for H³, H²×R and Nil (there: distances from the origin): the same
 * spaces, but a position means another point. S³, S²×R and SL₂R~ are not in this family.
 *
 * Geodesics, unit speed, with p the velocity along x in the frame e^(zA) and s the velocity along z:
 *     ζ′ = −s·A·ζ − p      z′ = s      s′ = −p·A·p      p′ = s·Aᵀ·p          ζ = e^(−zA)·(x_target − x)
 * (ζ is what is left to go, in the frame at the moving point; no exponentials are needed along the way.) There is
 * no closed form in general, so the geodesics to a source are found by shooting, as in engine/sol.js: a geodesic
 * meets the height of the source again and again; for the k-th meeting the miss is sampled on a grid of starting
 * directions, and where all its components change sign a geodesic is refined by Newton's method with n − 1
 * neighbours carried along. The neighbours give the spreading J (wavefront size per solid angle) and the number μ
 * of focal surfaces passed:
 *     pressure = (−i)^μ / √|J|  ×  the dimension terms of engine/basis.js     (geometric acoustics, leading term)
 *
 * What it gets right and what not / 맞는 것과 아닌 것
 *   Checked (selfcheck/checks.js): H³ against 1/(R·sinh(d/R)) and its distance formula; Sol against engine/sol.js;
 *   H²×R against its closed form; Nil against engine/nil.js; H³×E, Sol×E, Nil×E against engine/lift.js; H⁴ against
 *   (R·sinh(d/R))^(−3/2); Sol₀⁴, Sol⁴ and Nil⁴ only as geodesics of the metric with the stated spreading — no exact
 *   solution is known to me there.
 *   Limits: paths longer than 14 / (largest rate) are not looked for; at most 16 are kept; a path that falls between
 *   grid points can be missed (the grid is coarser in four dimensions and when there is shear, where the mirror
 *   symmetry that halves the search is gone); a focal surface where the bundle closes in two directions at once
 *   is not counted (μ counts sign changes of J). The search costs far more than a closed form: slow for moving
 *   sources, slowest in four dimensions with shear.
 *   14 / (가장 큰 비율)보다 긴 경로는 찾지 않고, 최대 16개, 격자 사이의 경로는 놓칠 수 있음. 탐색이 느림.
 */

import { MIN_DISTANCE, pathGains, turnPath } from './basis.js';

const H = 1 / 32, HSCAN = 1 / 16, EPS = 1e-5, REACH = 14, SLOTS = 16, KMAX = 4;
const FLAT = 1e-9;

/** The matrix A of a 'solvable' world, its size and scale. / 세계의 행렬 A와 크기 */
export function solvParams(world) {
  const g = world.geometry, m = g.flatAxes >= 1 ? 3 : 2, st = g.stretch || [], sh = g.shear || [];
  const A = new Float64Array(m * m);
  for (let i = 0; i < m; i++) A[i * m + i] = -(+st[i] || 0);
  A[1] = +sh[0] || 0;
  if (m === 3) A[5] = +sh[1] || 0;
  let rate = 0;
  for (const v of A) rate = Math.max(rate, Math.abs(v));
  const flat = rate <= FLAT, R = flat ? 1 : 1 / rate;
  const diag = Math.abs(A[1]) < 1e-12 && (m === 2 || Math.abs(A[5]) < 1e-12);
  return { m, n: m + 1, A, As: A.map((v) => v * R), rate, R, flat, diag };
}

/** The named members of the family: stretch and shear for a rate a (1/m). / 이름 붙은 기하의 비율 */
export const SOLV_PRESETS = {
  3: { 'E³': [[0, 0, 0], [0, 0]], 'H³': [[1, 1, 0], [0, 0]], Sol: [[1, -1, 0], [0, 0]], 'H²×R': [[1, 0, 0], [0, 0]], Nil: [[0, 0, 0], [1, 0]] },
  4: { 'E⁴': [[0, 0, 0], [0, 0]], 'H⁴': [[1, 1, 1], [0, 0]], 'H³×E': [[1, 1, 0], [0, 0]], 'Sol×E': [[1, -1, 0], [0, 0]], 'Sol₀⁴': [[1, 1, -2], [0, 0]], 'H²×E²': [[1, 0, 0], [0, 0]], 'Nil×E': [[0, 0, 0], [1, 0]], 'Nil⁴': [[0, 0, 0], [1, 1]] },
};
/** Which named geometry the rates make ('' when it is one between). / 지금의 비율이 어느 기하인지 */
export function solvKind(world) {
  const g = world.geometry, four = g.flatAxes >= 1, z = (v) => Math.abs(v) < 1e-9, eq = (a, b) => Math.abs(a - b) < 1e-9;
  const st = (four ? g.stretch.slice(0, 3) : g.stretch.slice(0, 2)).slice().sort((a, b) => a - b), sh = four ? g.shear : [g.shear[0], 0];
  const zeros = st.filter(z).length, sheared = !z(sh[0]) || !z(sh[1]);
  if (sheared) return zeros < st.length ? '' : !four ? 'Nil' : !z(sh[0]) && !z(sh[1]) ? 'Nil⁴' : 'Nil×E';
  if (!four) return zeros === 2 ? 'E³' : zeros === 1 ? 'H²×R' : eq(st[0], st[1]) ? 'H³' : eq(st[0], -st[1]) ? 'Sol' : '';
  if (zeros === 3) return 'E⁴';
  if (zeros === 2) return 'H²×E²';
  const rest = st.filter((v) => !z(v));
  if (zeros === 1) return eq(rest[0], rest[1]) ? 'H³×E' : eq(rest[0], -rest[1]) ? 'Sol×E' : '';
  if (eq(st[0], st[2])) return 'H⁴';
  if (z(st[0] + st[1] + st[2])) return eq(st[0], st[1]) || eq(st[1], st[2]) ? 'Sol₀⁴' : 'Sol⁴';
  return '';
}

/** e^(t·A)·v for a small matrix (scaling by halves, then a short Taylor series each time). / 작은 행렬의 e^(tA)·v */
export function expmv(A, m, t, v) {
  let norm = 0;
  for (const a of A) norm = Math.max(norm, Math.abs(a * t) * m);
  const k = norm > 0.5 ? Math.ceil(Math.log2(norm / 0.5)) : 0, reps = 2 ** k, h = t / reps;
  let u = Array.from(v);
  const term = new Array(m), next = new Array(m);
  for (let r = 0; r < reps; r++) {
    const acc = u.slice();
    for (let i = 0; i < m; i++) term[i] = u[i];
    for (let q = 1; q <= 14; q++) {
      for (let i = 0; i < m; i++) { let s = 0; for (let j = 0; j < m; j++) s += A[i * m + j] * term[j]; next[i] = (s * h) / q; }
      for (let i = 0; i < m; i++) { term[i] = next[i]; acc[i] += next[i]; }
    }
    u = acc;
  }
  return u;
}

/** scene order (x, y, z[, w]) ↔ solver order (x, y[, w], z) */
const toSolver = (p, m, out) => { out[0] = p[0]; out[1] = p[1]; if (m === 3) { out[2] = p[3] || 0; out[3] = p[2]; } else out[2] = p[2]; return out; };

/** The integrator and the search for one matrix (lengths in units of R = 1 / rate). / 한 행렬에 대한 적분기와 탐색 */
function makeSolver(prm) {
  const { m, n, As: A, diag } = prm, S = 2 * m + 2;
  const k1 = new Float64Array(S), k2 = new Float64Array(S), k3 = new Float64Array(S), k4 = new Float64Array(S), tmp = new Float64Array(S);
  // state: ζ (m), z, s, p (m) / 상태
  const a0 = A[0], a1 = A[m + 1], a2 = m === 3 ? A[8] : 0;
  const deriv = diag ? (y, o, dy) => { // no shear: each axis by itself / 밀림이 없으면 축마다 따로
    const s = y[o + m + 1], p0 = y[o + m + 2], p1 = y[o + m + 3];
    dy[0] = -s * a0 * y[o] - p0; dy[1] = -s * a1 * y[o + 1] - p1; dy[m + 2] = s * a0 * p0; dy[m + 3] = s * a1 * p1;
    let pAp = a0 * p0 * p0 + a1 * p1 * p1;
    if (m === 3) { const p2 = y[o + 7]; dy[2] = -s * a2 * y[o + 2] - p2; dy[7] = s * a2 * p2; pAp += a2 * p2 * p2; }
    dy[m] = s; dy[m + 1] = -pAp;
  } : (y, o, dy) => {
    const s = y[o + m + 1];
    let pAp = 0;
    for (let i = 0; i < m; i++) {
      let az = 0, ap = 0, atp = 0;
      for (let j = 0; j < m; j++) { const a = A[i * m + j]; az += a * y[o + j]; ap += a * y[o + m + 2 + j]; atp += A[j * m + i] * y[o + m + 2 + j]; }
      const p = y[o + m + 2 + i];
      dy[i] = -s * az - p; pAp += p * ap; dy[m + 2 + i] = s * atp;
    }
    dy[m] = s; dy[m + 1] = -pAp;
  };
  const step = (y, o, h) => {
    deriv(y, o, k1);
    for (let i = 0; i < S; i++) tmp[i] = y[o + i] + 0.5 * h * k1[i];
    deriv(tmp, 0, k2);
    for (let i = 0; i < S; i++) tmp[i] = y[o + i] + 0.5 * h * k2[i];
    deriv(tmp, 0, k3);
    for (let i = 0; i < S; i++) tmp[i] = y[o + i] + h * k3[i];
    deriv(tmp, 0, k4);
    for (let i = 0; i < S; i++) y[o + i] += (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
  };
  const start = (y, o, X, d) => { for (let i = 0; i < m; i++) { y[o + i] = X[i]; y[o + m + 2 + i] = d[i]; } y[o + m] = 0; y[o + m + 1] = d[m]; };

  /** n − 1 unit vectors at right angles to d and to each other. / d에 수직인 단위 벡터 n − 1개 */
  const frame = (d, E) => {
    let skip = 0;
    for (let a = 1; a < n; a++) if (Math.abs(d[a]) > Math.abs(d[skip])) skip = a;
    let r = 0;
    for (let a = 0; a < n; a++) {
      if (a === skip) continue;
      const e = E[r];
      for (let b = 0; b < n; b++) e[b] = b === a ? 1 : 0;
      for (let pass = 0; pass < 2; pass++) {
        let dot = 0; for (let b = 0; b < n; b++) dot += e[b] * d[b];
        for (let b = 0; b < n; b++) e[b] -= dot * d[b];
        for (let q = 0; q < r; q++) { let dq = 0; for (let b = 0; b < n; b++) dq += e[b] * E[q][b]; for (let b = 0; b < n; b++) e[b] -= dq * E[q][b]; }
      }
      let len = 0; for (let b = 0; b < n; b++) len += e[b] * e[b];
      len = Math.sqrt(len);
      for (let b = 0; b < n; b++) e[b] /= len;
      r++;
    }
  };

  const Y = new Float64Array(n * S), M = new Float64Array(n * n), W = new Float64Array(n * n), v = new Float64Array(n);
  /** Columns of M: the neighbours' offsets per unit turn, in the frame at the end, then the tangent. Returns det M. / M의 열: 이웃의 벌어짐, 그리고 접선 */
  const jacobian = () => {
    const dz0 = [];
    for (let i = 0; i < m; i++) { let az = 0; for (let j = 0; j < m; j++) az += A[i * m + j] * Y[j]; dz0.push(az); }
    for (let r = 1; r < n; r++) {
      const o = r * S, dt = Y[o + m] - Y[m];
      for (let i = 0; i < m; i++) M[i * n + (r - 1)] = -(Y[o + i] - Y[i] + dt * dz0[i]) / EPS;
      M[m * n + (r - 1)] = dt / EPS;
    }
    for (let i = 0; i < m; i++) M[i * n + (n - 1)] = Y[m + 2 + i];
    M[m * n + (n - 1)] = Y[m + 1];
    W.set(M);
    let det = 1;
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(W[r * n + c]) > Math.abs(W[piv * n + c])) piv = r;
      if (W[piv * n + c] === 0) return 0;
      if (piv !== c) { for (let q = 0; q < n; q++) { const t = W[c * n + q]; W[c * n + q] = W[piv * n + q]; W[piv * n + q] = t; } det = -det; }
      det *= W[c * n + c];
      for (let r = c + 1; r < n; r++) { const f = W[r * n + c] / W[c * n + c]; for (let q = c; q < n; q++) W[r * n + q] -= f * W[c * n + q]; }
    }
    return det;
  };
  /** Solve M·x = rhs (M as left by jacobian); null when singular. / M·x = rhs */
  const solve = (rhs) => {
    W.set(M);
    const x = Array.from(rhs);
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(W[r * n + c]) > Math.abs(W[piv * n + c])) piv = r;
      if (!(Math.abs(W[piv * n + c]) > 1e-14)) return null;
      if (piv !== c) { for (let q = 0; q < n; q++) { const t = W[c * n + q]; W[c * n + q] = W[piv * n + q]; W[piv * n + q] = t; } const t = x[c]; x[c] = x[piv]; x[piv] = t; }
      for (let r = c + 1; r < n; r++) { const f = W[r * n + c] / W[c * n + c]; for (let q = c; q < n; q++) W[r * n + q] -= f * W[c * n + q]; x[r] -= f * x[c]; }
    }
    for (let c = n - 1; c >= 0; c--) { for (let q = c + 1; q < n; q++) x[c] -= W[c * n + q] * x[q]; x[c] /= W[c * n + c]; }
    return x;
  };

  /** The geodesic from the origin in the direction d, length s, aimed at X, with its neighbours: leaves the end state in Y, M. Returns { J, mu }. */
  const shoot = (X, d, E, s, count) => {
    for (let r = 0; r < n; r++) {
      let len = 0;
      for (let a = 0; a < n; a++) { v[a] = d[a] + (r ? EPS * E[r - 1][a] : 0); len += v[a] * v[a]; }
      len = Math.sqrt(len);
      for (let a = 0; a < n; a++) v[a] /= len;
      start(Y, r * S, X, v);
    }
    const N = Math.max(4, Math.ceil(s / H)), h = s / N;
    let mu = 0, prev = 0, det = 0, sign = 0; // the frame's handedness is arbitrary: J is counted positive at the start / 틀의 방향은 임의이므로 J는 출발 때 양으로
    for (let i = 0; i < N; i++) {
      for (let r = 0; r < n; r++) step(Y, r * S, h);
      if (!count && i < N - 1) continue; // while Newton's method is still looking, only the end is needed / 뉴턴법 도중에는 끝만 필요
      det = jacobian();
      if (det * prev < 0) mu++;
      if (det !== 0) { prev = det; if (!sign) sign = det > 0 ? 1 : -1; }
    }
    return { J: det * (sign || 1), mu };
  };

  const E = Array.from({ length: n - 1 }, () => new Float64Array(n));
  /** The geodesic from the origin that ends on (X, Z), searched from the direction d0 and the length s0 → null or { d, s, J, mu }. */
  const refine = (X, Z, d0, s0, limit) => {
    const d = Array.from(d0), rhs = new Array(n);
    let s = s0, best = Infinity, stale = 0;
    for (let it = 0; it < 24; it++) {
      frame(d, E);
      shoot(X, d, E, s, false);
      let miss = 0;
      for (let i = 0; i < m; i++) { rhs[i] = Y[i]; miss += Y[i] * Y[i]; }
      rhs[m] = Z - Y[m]; miss = Math.sqrt(miss + rhs[m] * rhs[m]);
      if (miss < 1e-9 * (1 + s)) { const r = shoot(X, d, E, s, true); return { d, s, J: r.J, mu: r.mu }; }
      // not getting nearer: this guess leads nowhere / 가까워지지 않으면 그만둠
      if (miss < 0.7 * best) { best = miss; stale = 0; } else if (++stale >= 4) return null;
      const x = solve(rhs);
      if (!x) return null;
      let turn = 0;
      for (let q = 0; q < n - 1; q++) turn += x[q] * x[q];
      const big = Math.max(Math.sqrt(turn) / 0.2, Math.abs(x[n - 1]) / (0.3 * s + 0.2), 1);
      let len = 0;
      for (let a = 0; a < n; a++) { for (let q = 0; q < n - 1; q++) d[a] += (x[q] / big) * E[q][a]; len += d[a] * d[a]; }
      len = Math.sqrt(len);
      for (let a = 0; a < n; a++) d[a] /= len;
      s = Math.max(1e-6, s + x[n - 1] / big);
      if (s > limit) return null;
    }
    return null;
  };

  // the grid of starting directions: the angle from the z axis, then the direction among the other axes. With no
  // shear every axis can be mirrored, so only the directions with the signs of the target are needed.
  // 출발 방향 격자: z축에서 잰 각, 그리고 나머지 축 사이의 방향. 밀림이 없으면 축마다 거울 대칭이라 목표의 부호 쪽만 봄.
  const NB = m === 2 ? 48 : diag ? 32 : 24, NJ = m === 2 ? (diag ? 17 : 64) : diag ? 9 : 10, NK = m === 2 ? 1 : diag ? 9 : 20;
  const wrapJ = m === 2 && !diag, wrapK = m === 3 && !diag;
  const nodes = NB * NJ * NK;
  const g = new Float64Array(KMAX * nodes * m), gs = new Float64Array(KMAX * nodes), ray = new Float64Array(S), prevRay = new Float64Array(S);
  const sg = new Float64Array(m);
  const dirAt = (i, j, k, out) => {
    const b = (Math.PI * (i + 0.5)) / NB, sb = Math.sin(b);
    if (m === 2) {
      const a = diag ? ((Math.PI / 2) * Math.min(NJ - 1, Math.max(0, j))) / (NJ - 1) : (2 * Math.PI * j) / NJ;
      out[0] = sg[0] * sb * Math.cos(a); out[1] = sg[1] * sb * Math.sin(a); out[2] = Math.cos(b);
    } else {
      const th = diag ? ((Math.PI / 2) * Math.min(NJ - 1, Math.max(0, j))) / (NJ - 1) : (Math.PI * (j + 0.5)) / NJ;
      const ph = diag ? ((Math.PI / 2) * Math.min(NK - 1, Math.max(0, k))) / (NK - 1) : (2 * Math.PI * k) / NK;
      out[0] = sg[0] * sb * Math.sin(th) * Math.cos(ph); out[1] = sg[1] * sb * Math.sin(th) * Math.sin(ph); out[2] = sg[2] * sb * Math.cos(th); out[3] = Math.cos(b);
    }
    return out;
  };

  /** All geodesics from the origin to `target` (solver order, units of R) no longer than `reach`; `put(ray)` receives each. / 원점에서 목표까지의 측지선 탐색 */
  const search = (target, reach, put) => {
    const X = new Float64Array(m), Z = target[m];
    for (let i = 0; i < m; i++) { X[i] = diag && Math.abs(target[i]) < 1e-7 ? 1e-7 : target[i]; sg[i] = diag && X[i] < 0 ? -1 : 1; }
    let near = Z * Z;
    for (let i = 0; i < m; i++) near += X[i] * X[i];
    near = Math.sqrt(near);
    if (near < 1e-12) return;
    const d = new Array(n);
    for (let i = 0; i < m; i++) d[i] = X[i] / near;
    d[m] = Z / near;
    // geodesics found so far: a cell whose guess is one of them again is not refined a second time / 이미 찾은 측지선 근처의 칸은 다시 풀지 않음
    const found = [], cosCell = Math.cos((0.75 * Math.PI) / NB);
    const known = (dd, s0) => found.some((r) => { let dot = 0; for (let a = 0; a < n; a++) dot += r.d[a] * dd[a]; return dot > cosCell && Math.abs(r.s - s0) < 0.05 * (1 + s0); });
    const direct = refine(X, Z, d, near, reach);
    if (direct) { found.push(direct); if (put(direct) === false) return; }
    const h = Math.min(HSCAN, reach / 64), N = Math.ceil(reach / h);
    g.fill(NaN);
    for (let i = 0; i < NB; i++) for (let j = 0; j < NJ; j++) for (let k = 0; k < NK; k++) {
      const node = (i * NJ + j) * NK + k;
      dirAt(i, j, k, d);
      start(ray, 0, X, d);
      let kk = 0, first = true;
      for (let q = 0; q < N && kk < KMAX; q++) {
        prevRay.set(ray);
        step(ray, 0, h);
        const a = prevRay[m] - Z, b = ray[m] - Z;
        if ((first && a === 0) || (a > 0) === (b > 0) || a === b) { first = false; continue; }
        first = false;
        const u = a / (a - b); // where between the two steps the height of the source is met / 두 걸음 사이에서 음원의 높이를 지나는 곳
        for (let c = 0; c < m; c++) g[(kk * nodes + node) * m + c] = prevRay[c] + u * (ray[c] - prevRay[c]);
        gs[kk * nodes + node] = (q + u) * h;
        kk++;
      }
    }
    const corners = m === 2 ? 4 : 8, q = new Int32Array(corners);
    for (let kk = 0; kk < KMAX; kk++) for (let i = 0; i < NB - 1; i++) for (let j = 0; j < (wrapJ ? NJ : NJ - 1); j++) for (let k = 0; k < (m === 2 ? 1 : wrapK ? NK : NK - 1); k++) {
      for (let c = 0; c < corners; c++) {
        const ii = i + (c & 1), jj = (j + ((c >> 1) & 1)) % NJ, kc = (k + ((c >> 2) & 1)) % NK;
        q[c] = kk * nodes + (ii * NJ + jj) * NK + kc;
      }
      let ok = true, s0 = 0;
      for (let c = 0; c < corners && ok; c++) { if (Number.isNaN(g[q[c] * m])) ok = false; s0 += gs[q[c]] / corners; }
      for (let x = 0; x < m && ok; x++) {
        let pos = false, neg = false;
        for (let c = 0; c < corners; c++) { if (g[q[c] * m + x] > 0) pos = true; else neg = true; }
        if (!pos || !neg) ok = false;
      }
      if (!ok) continue;
      // Newton from the middle of the cell, else from its best corner / 칸의 가운데에서, 안 되면 가장 가까운 꼭짓점에서 뉴턴법
      dirAt(i + 0.5, j + 0.5, k + (m === 2 ? 0 : 0.5), d);
      if (known(d, s0)) continue;
      let hit = refine(X, Z, d, s0, reach);
      if (!hit) {
        let best = 0, bm = Infinity;
        for (let c = 0; c < corners; c++) { let e = 0; for (let x = 0; x < m; x++) e += g[q[c] * m + x] ** 2; if (e < bm) { bm = e; best = c; } }
        hit = refine(X, Z, dirAt(i + (best & 1), j + ((best >> 1) & 1), k + ((best >> 2) & 1), d), gs[q[best]], reach);
      }
      if (hit) { found.push(hit); if (put(hit) === false) return; }
    }
  };

  /** The point reached from the origin along d after the length s: [x…, z] in solver order (units of R). / 원점에서 d 방향으로 s만큼 간 점 */
  const point = (d, s, out) => {
    const zero = new Float64Array(m);
    start(ray, 0, zero, d);
    const N = Math.max(1, Math.ceil(s / H)), h = s / N;
    for (let i = 0; i < N; i++) step(ray, 0, h);
    // ζ = −e^(−zA)·x / ζ에서 x를 되찾음
    const x = expmv(A, m, ray[m], Array.from(ray.subarray(0, m), (v) => -v));
    for (let i = 0; i < m; i++) out[i] = x[i];
    out[m] = ray[m];
    return out;
  };
  return { search, refine, point };
}

const solverCache = new Map();
function solverFor(prm) {
  const key = `${prm.m}|${Array.from(prm.As).join(',')}`;
  let s = solverCache.get(key);
  if (!s) { if (solverCache.size > 8) solverCache.clear(); s = makeSolver(prm); solverCache.set(key, s); }
  return s;
}

/** p seen from `at` after the motion that brings `at` to the origin: solver order, units of R. / at을 원점으로 옮긴 뒤의 p */
function relative(prm, at, p) {
  const { m, A, R } = prm, a = toSolver(at, m, []), b = toSolver(p, m, []);
  const dx = [];
  for (let i = 0; i < m; i++) dx.push(b[i] - a[i]);
  const r = expmv(A, m, -a[m], dx);
  return [...r.map((v) => v / R), (b[m] - a[m]) / R];
}

/** Where the geodesic from `origin` with direction `dir` (frame at the origin, scene order) is after the length L. / 지수 사상 */
export function solvExp(world, origin, dir, L, out) {
  const prm = solvParams(world), { m, A, R } = prm;
  const d = toSolver(dir, m, []);
  const len = Math.hypot(...d) || 1;
  for (let i = 0; i <= m; i++) d[i] /= len;
  const o = toSolver(origin, m, []);
  let q;
  if (prm.flat) q = d.map((v) => v * L);
  else { q = solverFor(prm).point(d, L / R, new Array(m + 1)); for (let i = 0; i <= m; i++) q[i] *= R; }
  const x = expmv(A, m, o[m], q.slice(0, m));
  out[0] = o[0] + x[0]; out[1] = o[1] + x[1]; out[2] = o[m] + q[m];
  if (m === 3 && out.length > 3) out[3] = o[2] + x[2];
  return out;
}

/** Length of the shortest geodesic (Infinity beyond the search range). / 가장 짧은 측지선의 길이 */
export function solvDistance(world, p, q) {
  const prm = solvParams(world), t = relative(prm, p, q);
  if (Math.hypot(...t) < 1e-12) return 0;
  if (prm.flat) return Math.hypot(...t);
  let best = Infinity;
  solverFor(prm).search(t, REACH, (ray) => { if (ray.s < best) best = ray.s; });
  return best * prm.R;
}

/** All geodesics found from `at` to `p` (scene order): [{ L [m], J [m^(n−1)], mu, d (solver order: x, y[, w], z) }], shortest first. / at에서 p까지 찾은 측지선 */
export function solvGeodesics(world, at, p) {
  const prm = solvParams(world), t = relative(prm, at, p), out = [];
  if (prm.flat) { const L = Math.hypot(...t); return [{ L, J: L ** (prm.n - 1), mu: 0, d: t.map((v) => v / (L || 1)) }]; }
  solverFor(prm).search(t, REACH, (ray) => {
    if (!out.some((r) => Math.abs(r.L - ray.s * prm.R) < 1e-6 * prm.R * (1 + ray.s) && r.d.every((v, i) => Math.abs(v - ray.d[i]) < 1e-4))) out.push({ L: ray.s * prm.R, J: ray.J * prm.R ** (prm.n - 1), mu: ray.mu, d: ray.d.slice() });
  });
  return out.sort((a, b) => a.L - b.L);
}

/** Point listener in a world of the stretch family (same contract as engine/listener.js). / 늘임 가족의 점 청자 */
export function makeSolvProvider(scene, basis, { maxDist = Infinity } = {}) {
  const { world, listener } = scene;
  const prm = solvParams(world), { m, n, R } = prm;
  const c = basis.c, K = basis.K, lp = listener.position;
  const half = (n - 1) / 2;
  const put3 = (P, i, d, scale) => { P.dir[i * 3] = d[0] * scale; P.dir[i * 3 + 1] = d[1] * scale; P.dir[i * 3 + 2] = d[m] * scale; };
  const marker = (i, P, out) => {
    const r = Number.isFinite(P.delay[i]) ? P.delay[i] * c : 0;
    out[0] = lp[0] + P.dir[i * 3] * r; out[1] = lp[1] + P.dir[i * 3 + 1] * r; out[2] = lp[2] + P.dir[i * 3 + 2] * r;
  };
  if (prm.flat) {
    return {
      count: 1, K, notes: [], kind: 'point', images: 1,
      evaluate(src, P) {
        const t = relative(prm, lp, src), L = Math.max(MIN_DISTANCE, Math.hypot(...t));
        P.delay[0] = L / c;
        pathGains(basis, L, 1, P.gain, 0);
        put3(P, 0, t, 1 / Math.max(Math.hypot(...t), 1e-12));
        return P;
      },
      marker,
    };
  }
  const solver = solverFor(prm);
  const reach = Math.min(REACH, (Number.isFinite(maxDist) ? maxDist : 100) / R);
  const notes = [];
  if (Number.isFinite(maxDist) && maxDist / R > REACH) notes.push({ key: 'note.solvReach', value: +(REACH * R).toFixed(1) });
  const slot = new Array(SLOTS).fill(null);
  const same = (p, q) => { let dot = 0; for (let a = 0; a < n; a++) dot += p.d[a] * q.d[a]; return dot > 1 - 1e-9 && Math.abs(p.s - q.s) < 1e-6 * (1 + q.s); };
  const put = (ray) => {
    if (!(Math.abs(ray.J) > 0) || slot.some((r) => r && same(r, ray))) return true;
    const i = slot.indexOf(null);
    if (i < 0) return false;
    slot[i] = ray;
    return true;
  };
  // a fresh search is costly: less often where the grid is large / 새 탐색은 비싸므로 격자가 큰 경우에는 드물게
  const every = m === 2 ? 8 : prm.diag ? 16 : 64;
  let calls = 0;
  return {
    count: SLOTS, K, notes, kind: 'point', images: SLOTS,
    evaluate(src, P) {
      const target = relative(prm, lp, src), X = target.slice(0, m), Z = target[m];
      // each path is first followed from where it was, and keeps its slot; a fresh search now and then finds new ones
      // 경로마다 지난번 자리에서부터 따라가고, 가끔 새로 탐색해 새 경로를 찾음
      const old = slot.slice();
      slot.fill(null);
      let kept = 0;
      for (let i = 0; i < SLOTS; i++) {
        if (!old[i]) continue;
        const ray = solver.refine(X, Z, old[i].d, old[i].s, reach);
        if (ray && Math.abs(ray.J) > 0 && !slot.some((r) => r && same(r, ray))) { slot[i] = ray; kept++; }
      }
      if (kept === 0 || calls % every === 0) solver.search(target, reach, put);
      calls++;
      for (let i = 0; i < SLOTS; i++) {
        const ray = slot[i];
        if (!ray) { P.delay[i] = Infinity; for (let k = 0; k < K; k++) P.gain[i * K + k] = 0; P.dir[i * 3] = 0; P.dir[i * 3 + 1] = 1; P.dir[i * 3 + 2] = 0; continue; }
        const L = Math.max(MIN_DISTANCE, ray.s * R);
        P.delay[i] = L / c;
        // 1/√|J| with J in metres^(n−1), written as a factor on the flat loss L^(−(n−1)/2) / 평탄 감쇠에 곱하는 인수로
        const f = Math.pow(L, half) / Math.max(Math.pow(R, half) * Math.sqrt(Math.abs(ray.J)), Math.pow(MIN_DISTANCE, half));
        pathGains(basis, L, f, P.gain, i * K);
        turnPath(basis, P.gain, i * K, ray.mu);
        put3(P, i, ray.d, 1);
      }
      return P;
    },
    marker,
  };
}
