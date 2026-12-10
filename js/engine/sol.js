/**
 * Microphony — engine/sol.js
 * Sol: the eighth geometry. Going up stretches one horizontal direction and squeezes the other.
 * Sol: 여덟째 기하. 위로 갈수록 한 수평 방향은 늘어나고 다른 방향은 줄어듦.
 *
 *     ds² = e^(2z/R)·dx² + e^(−2z/R)·dy² + dz²
 * The planes y = const and x = const are hyperbolic planes of radius R, standing opposite ways up. The space is
 * homogeneous: (x, y, z) → (e^(−c/R)·x + a, e^(c/R)·y + b, z + c) is a rigid motion, which brings the listener to
 * the origin. Directions are read in the frame (e^(−z/R)·∂x, e^(z/R)·∂y, ∂z).
 *
 * Geodesics (lengths in units of R, unit speed, p_x and p_y constant):
 *     x′ = p_x·e^(−2z),   y′ = p_y·e^(2z),   z′ = p_z,   p_z′ = p_x²·e^(−2z) − p_y²·e^(2z)
 * so z swings to and fro in a well while x and y only grow. There is no usable closed form: the geodesics to a
 * source are found by shooting, as in engine/field.js. A geodesic meets the height of the source again and again;
 * for the k-th meeting the miss in (x, y) is a function of the starting direction, sampled on a grid, and wherever
 * both its components change sign a geodesic is refined by Newton's method with two neighbours carried along.
 * The neighbours give the spreading J (wavefront area per solid angle) and the number μ of focal lines passed:
 *     pressure = (−i)^μ / √|J|                       (geometric acoustics, leading term)
 * 닫힌 식이 없어 쏘아 맞추기로 품. 측지선이 음원의 높이를 k번째로 지날 때의 (x, y) 빗나감을 방향 격자에서 보고, 부호가 바뀌는 칸에서 뉴턴법.
 *
 * Limits: paths longer than 14·R are not looked for (their number grows without bound and their level falls
 * exponentially), at most 16 are kept, and a path that falls between grid points can be missed.
 */

import { MIN_DISTANCE, pathGains } from './basis.js';

const H = 1 / 32, EPS = 1e-5, REACH = 14, SLOTS = 16, NB = 48, NA = 17, KMAX = 4;

function frame(d, e1, e2) {
  const u = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const dot = u[0] * d[0] + u[1] * d[1] + u[2] * d[2];
  let n = 0;
  for (let a = 0; a < 3; a++) { e1[a] = u[a] - dot * d[a]; n += e1[a] * e1[a]; }
  n = Math.sqrt(n);
  for (let a = 0; a < 3; a++) e1[a] /= n;
  e2[0] = d[1] * e1[2] - d[2] * e1[1]; e2[1] = d[2] * e1[0] - d[0] * e1[2]; e2[2] = d[0] * e1[1] - d[1] * e1[0];
}

// one RK4 step of (x, y, z, p_z) at offset o, with constant p_x, p_y / RK4 한 걸음
function step(y, o, px, py, h) {
  const x0 = y[o], y0 = y[o + 1], z0 = y[o + 2], w0 = y[o + 3], px2 = px * px, py2 = py * py;
  let e = Math.exp(2 * z0);
  const a1 = px / e, b1 = py * e, c1 = w0, d1 = px2 / e - py2 * e;
  e = Math.exp(2 * (z0 + 0.5 * h * c1));
  const a2 = px / e, b2 = py * e, c2 = w0 + 0.5 * h * d1, d2 = px2 / e - py2 * e;
  e = Math.exp(2 * (z0 + 0.5 * h * c2));
  const a3 = px / e, b3 = py * e, c3 = w0 + 0.5 * h * d2, d3 = px2 / e - py2 * e;
  e = Math.exp(2 * (z0 + h * c3));
  const a4 = px / e, b4 = py * e, c4 = w0 + h * d3, d4 = px2 / e - py2 * e;
  y[o] = x0 + (h / 6) * (a1 + 2 * a2 + 2 * a3 + a4); y[o + 1] = y0 + (h / 6) * (b1 + 2 * b2 + 2 * b3 + b4);
  y[o + 2] = z0 + (h / 6) * (c1 + 2 * c2 + 2 * c3 + c4); y[o + 3] = w0 + (h / 6) * (d1 + 2 * d2 + 2 * d3 + d4);
}

/** Where the geodesic from the origin with unit direction d is after the length s (units of R): out = [x, y, z]. */
export function solPoint(d, s, out) {
  const y = new Float64Array(4), N = Math.max(1, Math.ceil(s / H)), h = s / N;
  y[3] = d[2];
  for (let i = 0; i < N; i++) step(y, 0, d[0], d[1], h);
  out[0] = y[0]; out[1] = y[1]; out[2] = y[2];
  return out;
}

/**
 * The geodesic from the origin in the direction d, length s, with neighbours turned by EPS towards e1 and e2.
 * out = [x, y, z, tangent (3, in the frame at the end), det = J, μ, A (3), B (3)] — A, B: the neighbours' offsets / EPS in that frame.
 */
function shoot(d, e1, e2, s, out) {
  const y = new Float64Array(12), p = new Float64Array(6);
  for (let r = 0; r < 3; r++) {
    let n = 0;
    const v = [0, 1, 2].map((a) => d[a] + (r === 1 ? EPS * e1[a] : r === 2 ? EPS * e2[a] : 0));
    n = Math.hypot(v[0], v[1], v[2]);
    p[r * 2] = v[0] / n; p[r * 2 + 1] = v[1] / n; y[r * 4 + 3] = v[2] / n;
  }
  const N = Math.max(4, Math.ceil(s / H)), h = s / N;
  const A = [0, 0, 0], B = [0, 0, 0], t = [0, 0, 0];
  const det = () => {
    const e = Math.exp(y[2]);
    A[0] = (e * (y[4] - y[0])) / EPS; A[1] = (y[5] - y[1]) / e / EPS; A[2] = (y[6] - y[2]) / EPS;
    B[0] = (e * (y[8] - y[0])) / EPS; B[1] = (y[9] - y[1]) / e / EPS; B[2] = (y[10] - y[2]) / EPS;
    t[0] = p[0] / e; t[1] = p[1] * e; t[2] = y[3];
    return (A[1] * B[2] - A[2] * B[1]) * t[0] + (A[2] * B[0] - A[0] * B[2]) * t[1] + (A[0] * B[1] - A[1] * B[0]) * t[2];
  };
  let mu = 0, prev = 1;
  for (let i = 0; i < N; i++) {
    for (let r = 0; r < 3; r++) step(y, r * 4, p[r * 2], p[r * 2 + 1], h);
    const dd = det();
    if (dd * prev < 0) mu++;
    if (dd !== 0) prev = dd;
  }
  out[0] = y[0]; out[1] = y[1]; out[2] = y[2];
  out[6] = det(); out[7] = mu;
  for (let a = 0; a < 3; a++) { out[3 + a] = t[a]; out[8 + a] = A[a]; out[11 + a] = B[a]; }
  return out;
}

/** The geodesic from the origin that ends on `target`, searched from the direction d0 and the length s0 → null or { d, s, J, mu }. */
function refine(target, d0, s0, limit) {
  const d = [d0[0], d0[1], d0[2]], e1 = [0, 0, 0], e2 = [0, 0, 0], out = new Float64Array(14);
  let s = s0;
  for (let it = 0; it < 40; it++) {
    frame(d, e1, e2);
    shoot(d, e1, e2, s, out);
    const e = Math.exp(out[2]);
    const rx = e * (target[0] - out[0]), ry = (target[1] - out[1]) / e, rz = target[2] - out[2], miss = Math.hypot(rx, ry, rz);
    if (miss < 1e-9 * (1 + s)) return { d, s, J: out[6], mu: out[7] };
    const A = [out[8], out[9], out[10]], B = [out[11], out[12], out[13]], T = [out[3], out[4], out[5]];
    const cr = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const bc = cr(B, T), ca = cr(T, A), ab = cr(A, B), D = A[0] * bc[0] + A[1] * bc[1] + A[2] * bc[2];
    if (!(Math.abs(D) > 1e-14)) return null;
    let da = (rx * bc[0] + ry * bc[1] + rz * bc[2]) / D, db = (rx * ca[0] + ry * ca[1] + rz * ca[2]) / D, ds = (rx * ab[0] + ry * ab[1] + rz * ab[2]) / D;
    const big = Math.max(Math.hypot(da, db) / 0.2, Math.abs(ds) / (0.3 * s + 0.2), 1);
    da /= big; db /= big; ds /= big;
    let n = 0;
    for (let a = 0; a < 3; a++) { d[a] += da * e1[a] + db * e2[a]; n += d[a] * d[a]; }
    n = Math.sqrt(n);
    for (let a = 0; a < 3; a++) d[a] /= n;
    s = Math.max(1e-6, s + ds);
    if (s > limit) return null;
  }
  return null;
}

const nodes = NB * NA;
const gx = new Float64Array(KMAX * nodes), gy = new Float64Array(KMAX * nodes), gs = new Float64Array(KMAX * nodes);
/** All geodesics from the origin to `target` (units of R) no longer than `reach`; `put(ray)` receives each. / 원점에서 목표까지의 측지선 탐색 */
function search(target, reach, put) {
  // a source exactly above an axis: nudged off it, so that the root does not sit on the edge of the grid / 축 위의 음원은 살짝 비켜 놓음
  const X = Math.abs(target[0]) < 1e-7 ? 1e-7 : target[0], Y = Math.abs(target[1]) < 1e-7 ? 1e-7 : target[1], Z = target[2];
  const sx = X < 0 ? -1 : 1, sy = Y < 0 ? -1 : 1;
  // the straight guess first: it is the answer when the source is near / 가까운 음원은 곧은 방향에서 바로 찾음
  const near = Math.hypot(X, Y, Z);
  if (near < 1e-12) return;
  const direct = refine([X, Y, Z], [X / near, Y / near, Z / near], near, reach);
  if (direct && put(direct) === false) return;
  const y = new Float64Array(4), h = Math.min(H, reach / 64), N = Math.ceil(reach / h);
  const dirAt = (i, j) => { const b = (Math.PI * (i + 0.5)) / NB, a = ((Math.PI / 2) * Math.min(NA - 1, Math.max(0, j))) / (NA - 1); return [sx * Math.sin(b) * Math.cos(a), sy * Math.sin(b) * Math.sin(a), Math.cos(b)]; };
  gx.fill(NaN);
  for (let i = 0; i < NB; i++) for (let j = 0; j < NA; j++) {
    const d = dirAt(i, j), n = i * NA + j;
    y[0] = 0; y[1] = 0; y[2] = 0; y[3] = d[2];
    let kk = 0, px = 0, py = 0, pz = 0, first = true;
    for (let m = 0; m < N && kk < KMAX; m++) {
      px = y[0]; py = y[1]; pz = y[2];
      step(y, 0, d[0], d[1], h);
      const a = pz - Z, b = y[2] - Z;
      if ((first && a === 0) || (a > 0) === (b > 0) || a === b) { first = false; continue; }
      first = false;
      const u = a / (a - b); // where between the two steps the height of the source is met / 두 걸음 사이에서 음원의 높이를 지나는 곳
      gx[kk * nodes + n] = px + u * (y[0] - px) - X; gy[kk * nodes + n] = py + u * (y[1] - py) - Y; gs[kk * nodes + n] = (m + u) * h;
      kk++;
    }
  }
  for (let kk = 0; kk < KMAX; kk++) for (let i = 0; i < NB - 1; i++) for (let j = 0; j < NA - 1; j++) {
    const q = [kk * nodes + i * NA + j, kk * nodes + i * NA + j + 1, kk * nodes + (i + 1) * NA + j, kk * nodes + (i + 1) * NA + j + 1];
    if (q.some((n) => Number.isNaN(gx[n]))) continue;
    const mixed = (g) => q.some((n) => g[n] > 0) && q.some((n) => g[n] <= 0);
    if (!mixed(gx) || !mixed(gy)) continue;
    // where the miss, taken as linear across the cell, vanishes: the starting point for Newton's method / 칸 안에서 빗나감을 일차식으로 보고 0이 되는 곳에서 시작
    const ax = (gx[q[2]] + gx[q[3]] - gx[q[0]] - gx[q[1]]) / 2, bx = (gx[q[1]] + gx[q[3]] - gx[q[0]] - gx[q[2]]) / 2, cx = (gx[q[0]] + gx[q[1]] + gx[q[2]] + gx[q[3]]) / 4;
    const ay = (gy[q[2]] + gy[q[3]] - gy[q[0]] - gy[q[1]]) / 2, by = (gy[q[1]] + gy[q[3]] - gy[q[0]] - gy[q[2]]) / 2, cy = (gy[q[0]] + gy[q[1]] + gy[q[2]] + gy[q[3]]) / 4;
    const D = ax * by - ay * bx;
    let u = 0.5, v = 0.5;
    if (Math.abs(D) > 1e-300) { u = Math.min(1, Math.max(0, 0.5 + (-cx * by + cy * bx) / D)); v = Math.min(1, Math.max(0, 0.5 + (-ax * cy + ay * cx) / D)); }
    const s0 = (1 - u) * ((1 - v) * gs[q[0]] + v * gs[q[1]]) + u * ((1 - v) * gs[q[2]] + v * gs[q[3]]);
    const ray = refine([X, Y, Z], dirAt(i + u, j + v), s0, reach) || refine([X, Y, Z], dirAt(i + 0.5, j + 0.5), (gs[q[0]] + gs[q[1]] + gs[q[2]] + gs[q[3]]) / 4, reach);
    if (ray && put(ray) === false) return;
  }
}

/** p seen from `at`, after the rigid motion that brings `at` to the origin; units of R. / at을 원점으로 옮긴 뒤의 p */
const relative = (R, at, p) => { const e = Math.exp(at[2] / R); return [(e * (p[0] - at[0])) / R, (p[1] - at[1]) / e / R, (p[2] - at[2]) / R]; };

/** Where the geodesic from `origin` with direction `dir` (in the frame at the origin) is after the length L. */
export function solExp(R, origin, dir, L, out) {
  const n = Math.hypot(dir[0], dir[1], dir[2]) || 1, q = solPoint([dir[0] / n, dir[1] / n, dir[2] / n], L / R, [0, 0, 0]), e = Math.exp(origin[2] / R);
  out[0] = origin[0] + (R * q[0]) / e; out[1] = origin[1] + R * q[1] * e; out[2] = origin[2] + R * q[2];
  return out;
}
/** Length of the shortest geodesic (Infinity beyond the search range of 14·R). / 가장 짧은 측지선의 길이 */
export function solDistance(R, p, q) {
  let best = Infinity;
  const t = relative(R, p, q);
  if (Math.hypot(t[0], t[1], t[2]) < 1e-12) return 0;
  search(t, REACH, (ray) => { if (ray.s < best) best = ray.s; });
  return best * R;
}

/** Point listener in Sol. / Sol의 점 청자 */
export function makeSolProvider(scene, basis, { maxDist = Infinity } = {}) {
  const { world, listener } = scene;
  const R = world.geometry.radius, c = basis.c, K = basis.K, bands = basis.bands;
  const lp = listener.position;
  const reach = Math.min(REACH, (Number.isFinite(maxDist) ? maxDist : 100) / R);
  const notes = [];
  if (Number.isFinite(maxDist) && maxDist / R > REACH) notes.push({ key: 'note.solReach', value: +(REACH * R).toFixed(1) });
  const slot = new Array(SLOTS).fill(null);
  const same = (p, q) => p.d[0] * q.d[0] + p.d[1] * q.d[1] + p.d[2] * q.d[2] > 1 - 1e-9 && Math.abs(p.s - q.s) < 1e-6 * (1 + q.s);
  const put = (ray) => {
    if (!(Math.abs(ray.J) > 0) || slot.some((r) => r && same(r, ray))) return true;
    const i = slot.indexOf(null);
    if (i < 0) return false;
    slot[i] = ray;
    return true;
  };
  let calls = 0;
  return {
    count: SLOTS, K, notes, kind: 'point', images: SLOTS,
    evaluate(src, P) {
      const target = relative(R, lp, src);
      // each path is first followed from where it was, and keeps its slot; a fresh search every few calls finds new ones
      // 경로마다 지난번 자리에서부터 따라가고, 몇 번에 한 번 새로 탐색해 새 경로를 찾음
      const old = slot.slice();
      slot.fill(null);
      let kept = 0;
      for (let i = 0; i < SLOTS; i++) {
        if (!old[i]) continue;
        const ray = refine(target, old[i].d, old[i].s, reach);
        if (ray && Math.abs(ray.J) > 0 && !slot.some((r) => r && same(r, ray))) { slot[i] = ray; kept++; }
      }
      if (kept === 0 || calls % 8 === 0) search(target, reach, put);
      calls++;
      for (let i = 0; i < SLOTS; i++) {
        const ray = slot[i];
        if (!ray) { P.delay[i] = Infinity; for (let n = 0; n < K; n++) P.gain[i * K + n] = 0; P.dir[i * 3] = 0; P.dir[i * 3 + 1] = 1; P.dir[i * 3 + 2] = 0; continue; }
        const L = Math.max(MIN_DISTANCE, ray.s * R);
        P.delay[i] = L / c;
        const f = L / Math.max(R * Math.sqrt(Math.abs(ray.J)), MIN_DISTANCE);
        pathGains(basis, L, ray.mu & 2 ? -f : f, P.gain, i * K);
        if (ray.mu & 1) for (let n = 0; n < bands; n++) { P.gain[i * K + n * 2 + 1] = P.gain[i * K + n * 2]; P.gain[i * K + n * 2] = 0; }
        P.dir[i * 3] = ray.d[0]; P.dir[i * 3 + 1] = ray.d[1]; P.dir[i * 3 + 2] = ray.d[2];
      }
      return P;
    },
    marker(i, P, out) {
      const r = Number.isFinite(P.delay[i]) ? P.delay[i] * c : 0;
      out[0] = lp[0] + P.dir[i * 3] * r; out[1] = lp[1] + P.dir[i * 3 + 1] * r; out[2] = lp[2] + P.dir[i * 3 + 2] * r;
    },
  };
}
