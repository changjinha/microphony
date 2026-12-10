/**
 * Microphony — engine/field.js
 * A medium whose speed of sound changes from place to place: the paths bend, and a ray tracer finds them.
 * 자리마다 음속이 다른 매질: 소리 길이 휘고, 음선 추적기가 그 길을 찾음.
 *
 * c(x) = c₀·f(x). Sound follows the paths of least time (Fermat), the geodesics of the metric ds/c:
 *     dx/ds = t,      dt/ds = −(g − t·(t·g)),  g = ∇f/f        (the ray turns towards slower sound)
 *     dT/ds = 1/(c₀·f)                                          (travel time)
 * Fields: 'gradient' f = 1 + g·x (a steady rise in one direction: rays are arcs of circles), and
 * 'lens' f = 1 + a·exp(−|x − p|²/2w²) (a ball of slower, a < 0, or faster sound).
 *
 * Finding the path to a source is a shooting problem: rays leave the listener in the direction d and are followed
 * for the length s; (d, s) is corrected by Newton's method until the ray ends on the source. Two neighbouring rays
 * are carried along, which gives the correction, and the spreading J = area of the wavefront per solid angle at the
 * listener. Sound pressure for the wave equation ∇²p = p_tt/c²:
 *     p = √(c(source)/c(listener)) / √J              (1/r where the medium is uniform)
 * A ray that has passed a caustic (J changes sign along it) carries the factor −i, as in engine/fibered.js.
 * A slow ball focuses: there can be several paths (up to five are kept). They are looked for by sending rays over
 * a grid of directions round the ball and refining wherever the miss changes sign; a path between grid points
 * that come and go together can be missed.
 *
 * Geometric acoustics: right when the medium changes slowly over a wavelength. Free flat space, point listener.
 */

import { MIN_DISTANCE, pathGains } from './basis.js';

/** f and ∇f of the world's field, or null when the medium is uniform. `eval(p, g)` returns f and writes ∇f into g. */
export function fieldOf(world) {
  const fl = world.medium?.field;
  if (!fl || fl.type === 'none' || (world.geometry?.type || 'euclid') !== 'euclid' || world.shape.type !== 'free') return null;
  if (fl.type === 'gradient') {
    const [gx, gy, gz] = fl.gradient, n = Math.hypot(gx, gy, gz);
    if (n < 1e-9) return null;
    return {
      type: 'gradient', step: Math.min(1, Math.max(0.02, 1 / (40 * n))), centre: null,
      eval(p, g) {
        const f = 1 + gx * p[0] + gy * p[1] + gz * p[2];
        if (f < 0.2) { g[0] = 0; g[1] = 0; g[2] = 0; return 0.2; } // the speed is not allowed to fall below a fifth / 음속 하한
        g[0] = gx; g[1] = gy; g[2] = gz; return f;
      },
    };
  }
  const [px, py, pz] = fl.center, w = Math.max(0.05, fl.width), a = Math.max(-0.8, fl.strength);
  if (Math.abs(a) < 1e-6) return null;
  return {
    type: 'lens', step: Math.min(1, Math.max(0.02, w / 8)), width: w, centre: [px, py, pz],
    eval(p, g) {
      const x = p[0] - px, y = p[1] - py, z = p[2] - pz, e = a * Math.exp(-(x * x + y * y + z * z) / (2 * w * w)), k = -e / (w * w);
      g[0] = k * x; g[1] = k * y; g[2] = k * z; return 1 + e;
    },
  };
}

const EPS = 1e-4;
/**
 * Follows the ray from `o` in the direction d for the length s, with two neighbours turned by EPS towards e1 and e2.
 * out = [x (3), t (3), T, det, μ, xa − x (3), xb − x (3)]: end point, direction there, travel time, the determinant
 * (xa − x, xb − x, t)/EPS² = J, and how many times it changed sign on the way.
 */
export function shoot(field, c0, o, d, e1, e2, s, out) {
  const N = Math.min(6000, Math.max(8, Math.ceil(s / field.step))), h = s / N;
  const y = new Float64Array(21), k = new Float64Array(21 * 4), tmp = new Float64Array(21), g = [0, 0, 0], p = [0, 0, 0];
  for (let r = 0; r < 3; r++) {
    const b = r * 7;
    let n = 0;
    for (let a = 0; a < 3; a++) { y[b + a] = o[a]; const v = d[a] + (r === 1 ? EPS * e1[a] : r === 2 ? EPS * e2[a] : 0); y[b + 3 + a] = v; n += v * v; }
    n = Math.sqrt(n);
    for (let a = 0; a < 3; a++) y[b + 3 + a] /= n;
  }
  const deriv = (st, off) => {
    for (let r = 0; r < 3; r++) {
      const b = r * 7;
      p[0] = st[b]; p[1] = st[b + 1]; p[2] = st[b + 2];
      const f = field.eval(p, g), tg = (st[b + 3] * g[0] + st[b + 4] * g[1] + st[b + 5] * g[2]);
      for (let a = 0; a < 3; a++) { k[off + b + a] = st[b + 3 + a]; k[off + b + 3 + a] = -(g[a] - st[b + 3 + a] * tg) / f; }
      k[off + b + 6] = 1 / (c0 * f);
    }
  };
  const det = () => {
    const ax = y[7] - y[0], ay = y[8] - y[1], az = y[9] - y[2], bx = y[14] - y[0], by = y[15] - y[1], bz = y[16] - y[2];
    return ((ay * bz - az * by) * y[3] + (az * bx - ax * bz) * y[4] + (ax * by - ay * bx) * y[5]) / (EPS * EPS);
  };
  let mu = 0, prev = 1;
  for (let i = 0; i < N; i++) {
    deriv(y, 0);
    for (let j = 0; j < 21; j++) tmp[j] = y[j] + 0.5 * h * k[j];
    deriv(tmp, 21);
    for (let j = 0; j < 21; j++) tmp[j] = y[j] + 0.5 * h * k[21 + j];
    deriv(tmp, 42);
    for (let j = 0; j < 21; j++) tmp[j] = y[j] + h * k[42 + j];
    deriv(tmp, 63);
    for (let j = 0; j < 21; j++) y[j] += (h / 6) * (k[j] + 2 * k[21 + j] + 2 * k[42 + j] + k[63 + j]);
    const dd = det();
    if (dd * prev < 0) mu++;
    if (dd !== 0) prev = dd;
  }
  for (let a = 0; a < 7; a++) out[a] = y[a];
  out[7] = det(); out[8] = mu;
  for (let a = 0; a < 3; a++) { out[9 + a] = (y[7 + a] - y[a]) / EPS; out[12 + a] = (y[14 + a] - y[a]) / EPS; }
  return out;
}

function frame(d, e1, e2) {
  const u = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const dot = u[0] * d[0] + u[1] * d[1] + u[2] * d[2];
  let n = 0;
  for (let a = 0; a < 3; a++) { e1[a] = u[a] - dot * d[a]; n += e1[a] * e1[a]; }
  n = Math.sqrt(n);
  for (let a = 0; a < 3; a++) e1[a] /= n;
  e2[0] = d[1] * e1[2] - d[2] * e1[1]; e2[1] = d[2] * e1[0] - d[0] * e1[2]; e2[2] = d[0] * e1[1] - d[1] * e1[0];
}

/**
 * The ray from `o` that ends on `target`, starting the search from the direction d0 and the length s0.
 * → null, or { d, s, T, J, mu }.
 */
export function eigenray(field, c0, o, target, d0, s0, limit = Infinity) {
  const d = [d0[0], d0[1], d0[2]], e1 = [0, 0, 0], e2 = [0, 0, 0], out = new Float64Array(15);
  let s = s0;
  for (let it = 0; it < 30; it++) {
    frame(d, e1, e2);
    shoot(field, c0, o, d, e1, e2, s, out);
    const rx = target[0] - out[0], ry = target[1] - out[1], rz = target[2] - out[2], miss = Math.hypot(rx, ry, rz);
    if (miss < 1e-7 * (1 + s)) return { d, s, T: out[6], J: out[7], mu: out[8] };
    // columns: ∂x/∂a, ∂x/∂b, ∂x/∂s / 열: 방향 두 성분과 길이에 대한 끝점의 변화
    const A = [out[9], out[10], out[11]], B = [out[12], out[13], out[14]], Cc = [out[3], out[4], out[5]];
    const cr = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const bc = cr(B, Cc), ca = cr(Cc, A), ab = cr(A, B), D = A[0] * bc[0] + A[1] * bc[1] + A[2] * bc[2];
    if (Math.abs(D) < 1e-12) return null;
    let da = (rx * bc[0] + ry * bc[1] + rz * bc[2]) / D, db = (rx * ca[0] + ry * ca[1] + rz * ca[2]) / D, ds = (rx * ab[0] + ry * ab[1] + rz * ab[2]) / D;
    const big = Math.max(Math.hypot(da, db) / 0.25, Math.abs(ds) / (0.5 * s + 1), 1);
    da /= big; db /= big; ds /= big;
    let n = 0;
    for (let a = 0; a < 3; a++) { d[a] += da * e1[a] + db * e2[a]; n += d[a] * d[a]; }
    n = Math.sqrt(n);
    for (let a = 0; a < 3; a++) d[a] /= n;
    s = Math.max(1e-3, s + ds);
    if (s > limit) return null;
  }
  return null;
}

const GRID = 11, SLOTS = 5;
/** Point listener in free space with a sound-speed field. / 음속장이 있는 자유 공간의 점 청자 */
export function makeFieldProvider(scene, basis, field, { maxDist = Infinity } = {}) {
  const { listener } = scene;
  if (listener.type !== 'point') throw new Error('a sound-speed field needs the point listener');
  const c0 = basis.c, K = basis.K, bands = basis.bands;
  const lis = [listener.position[0], listener.position[1], listener.position[2]];
  const count = field.centre ? SLOTS : 1;
  const g = [0, 0, 0];
  const fl = field.eval(lis, g);
  const slot = new Array(count).fill(null);
  const limit = Number.isFinite(maxDist) ? 3 * maxDist + 50 : 1e5;
  const e1 = [0, 0, 0], e2 = [0, 0, 0], f1 = [0, 0, 0], f2 = [0, 0, 0], out = new Float64Array(15);
  const mx = new Float64Array(GRID * GRID), my = new Float64Array(GRID * GRID);
  const same = (p, q) => p.d[0] * q.d[0] + p.d[1] * q.d[1] + p.d[2] * q.d[2] > 1 - 1e-9 && Math.abs(p.s - q.s) < 1e-5 * (1 + q.s);
  const known = (ray) => slot.some((r) => r && same(r, ray));
  const put = (ray) => { if (!ray || !(Math.abs(ray.J) > 0) || known(ray)) return; const i = slot.indexOf(null); if (i >= 0) slot[i] = ray; };
  /** Rays over a grid of directions round the ball; where the miss changes sign in both components, a path is near. / 덩어리 둘레의 방향 격자에서 빗나감의 부호가 바뀌는 칸을 찾음 */
  function scan(src) {
    const cx = field.centre[0] - lis[0], cy = field.centre[1] - lis[1], cz = field.centre[2] - lis[2], dc = Math.max(1e-6, Math.hypot(cx, cy, cz));
    const axis = [cx / dc, cy / dc, cz / dc], R = Math.tan(Math.min(1.2, Math.atan2(2.5 * field.width, Math.max(dc, 1e-6))));
    frame(axis, f1, f2);
    const dirAt = (u, v) => { const d = [0, 1, 2].map((x) => axis[x] + u * f1[x] + v * f2[x]), n = Math.hypot(...d); return d.map((x) => x / n); };
    for (let i = 0; i < GRID; i++) for (let j = 0; j < GRID; j++) {
      const d = dirAt(R * ((2 * i) / (GRID - 1) - 1), R * ((2 * j) / (GRID - 1) - 1));
      const along = (src[0] - lis[0]) * d[0] + (src[1] - lis[1]) * d[1] + (src[2] - lis[2]) * d[2];
      if (along <= 0) { mx[i * GRID + j] = NaN; continue; }
      frame(d, e1, e2);
      shoot(field, c0, lis, d, e1, e2, along, out);
      // what is left of the miss after taking away the part along the ray / 음선 방향 성분을 뺀 빗나감
      const r = [src[0] - out[0], src[1] - out[1], src[2] - out[2]], rt = r[0] * out[3] + r[1] * out[4] + r[2] * out[5];
      for (let x = 0; x < 3; x++) r[x] -= rt * out[3 + x];
      mx[i * GRID + j] = r[0] * f1[0] + r[1] * f1[1] + r[2] * f1[2]; my[i * GRID + j] = r[0] * f2[0] + r[1] * f2[1] + r[2] * f2[2];
    }
    for (let i = 0; i < GRID - 1; i++) for (let j = 0; j < GRID - 1; j++) {
      const q = [i * GRID + j, i * GRID + j + 1, (i + 1) * GRID + j, (i + 1) * GRID + j + 1];
      if (q.some((n) => Number.isNaN(mx[n]))) continue;
      const mixed = (m) => q.some((n) => m[n] > 0) && q.some((n) => m[n] <= 0);
      if (!mixed(mx) || !mixed(my)) continue;
      const d = dirAt(R * ((2 * i + 1) / (GRID - 1) - 1), R * ((2 * j + 1) / (GRID - 1) - 1));
      put(eigenray(field, c0, lis, src, d, Math.hypot(src[0] - lis[0], src[1] - lis[1], src[2] - lis[2]) * 1.02, limit));
      if (!slot.includes(null)) return;
    }
  }
  return {
    count, K, notes: [], kind: 'point', images: count,
    evaluate(src, P) {
      const dx = src[0] - lis[0], dy = src[1] - lis[1], dz = src[2] - lis[2], dist = Math.max(MIN_DISTANCE, Math.hypot(dx, dy, dz));
      const straight = [dx / dist, dy / dist, dz / dist];
      const fs = field.eval(src, g);
      // each path is first followed from where it was last time, so that it keeps its slot while the source moves
      // 경로마다 지난번 자리에서부터 따라가서, 음원이 움직여도 자리를 지키게 함
      const old = slot.slice();
      slot.fill(null);
      for (let i = 0; i < count; i++) {
        if (!old[i]) continue;
        const ray = eigenray(field, c0, lis, src, old[i].d, old[i].s, limit);
        if (ray && Math.abs(ray.J) > 0 && !known(ray)) slot[i] = ray;
      }
      put(eigenray(field, c0, lis, src, straight, dist, limit));
      if (field.centre && slot.includes(null)) scan(src);
      for (let i = 0; i < count; i++) {
        const ray = slot[i];
        if (!ray) { P.delay[i] = dist / c0; for (let k = 0; k < K; k++) P.gain[i * K + k] = 0; P.dir[i * 3] = straight[0]; P.dir[i * 3 + 1] = straight[1]; P.dir[i * 3 + 2] = straight[2]; continue; }
        P.delay[i] = ray.T;
        const L = Math.max(MIN_DISTANCE, ray.s);
        const amp = Math.sqrt(fs / fl) / Math.sqrt(Math.max(Math.abs(ray.J), MIN_DISTANCE * MIN_DISTANCE));
        pathGains(basis, L, (ray.mu & 2 ? -1 : 1) * L * amp, P.gain, i * K);
        if (ray.mu & 1) for (let n = 0; n < bands; n++) { P.gain[i * K + n * 2 + 1] = P.gain[i * K + n * 2]; P.gain[i * K + n * 2] = 0; }
        P.dir[i * 3] = ray.d[0]; P.dir[i * 3 + 1] = ray.d[1]; P.dir[i * 3 + 2] = ray.d[2];
      }
      return P;
    },
    marker(i, P, out3) { const r = P.delay[i] * c0; out3[0] = lis[0] + P.dir[i * 3] * r; out3[1] = lis[1] + P.dir[i * 3 + 1] * r; out3[2] = lis[2] + P.dir[i * 3 + 2] * r; },
  };
}
