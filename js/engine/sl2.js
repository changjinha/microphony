/**
 * Microphony — engine/sl2.js
 * SL₂R~ geometry (the universal cover of the unit tangent bundle of the hyperbolic plane): geodesics → paths.
 * SL₂R~ 기하 (쌍곡면의 단위 접다발의 보편 덮개): 측지선 → 경로.
 *
 * Model / 모형: (x, y) on a hyperbolic plane of radius R (λ = 1/R), z along the fibre, twisted like Nil with
 * τ = 1/(2R). In polar coordinates (r, φ) of the plane about the origin:
 *     ds² = dr² + S(r)²·dφ² + (dz − 2τ·A(r)·dφ)²,     S = sinh(λr)/λ,   A = (cosh(λr) − 1)/λ²  (area of the disc / 2π)
 * Going round a loop in the plane shifts z by 2τ × the enclosed area. λ → 0 with τ fixed is Nil; τ → 0 is H²×R.
 * The axes at a point are the plane's axes there (carried from the origin along the radius, as in H²×R), lifted
 * horizontally, and ∂z.
 *
 * Geodesics from the origin, direction (a·cos α, a·sin α, w): the fibre component w is conserved and the shadow in
 * the plane is a curve of constant curvature k = 2τw/a run at speed a (arc length s = aL):
 *     k > λ  a circle (the shadow closes up, as in Nil),   k = λ  a horocycle,   k < λ  a hypercycle (it escapes)
 * With ν² = k² − λ² and Sin(x) = sin(νx)/ν (sinh for ν² < 0):
 *     chord      sinh(λρ/2) = λ·|Sin(s/2)|
 *     tangent–chord angle δ:  tan δ = k·Sin(s/2)/Cos(s/2)          → the point lies in the direction α + δ
 *     height     z = wL + 2τ·(area between arc and chord) = wL + (2τ/λ²)·(k·s − 2δ)      (Gauss–Bonnet)
 * For a target (ρ, z > 0) the chord equation fixes ν from u = νs/2, so again ONE equation G(u) = z is left:
 *     hypercycles for u ∈ (−λρ/2, 0)  (u = −|ν|s/2; u = −λρ/2 is the straight level path), circles for u > 0.
 * One root below π — the direct path — and none or two in each interval (mπ, (m+1)π), found numerically.
 *
 * Amplitude 1/√|J|, J = S(ρ)·∂(ρ, z)/∂(L, β)/sin β (w = cos β); path i has passed i focal lines (factor (−i)^i), as
 * in Nil. Geometric acoustics, leading term; no exact solution to compare with. The self-checks integrate the
 * geodesic equation from the metric and compare end points and spreading, and compare with Nil at small λ.
 * 기하 음향의 첫 항이며 비교할 정확한 해가 없음. 자기 점검은 계량에서 직접 적분한 측지선과 끝점·퍼짐을 대조.
 */

import { MIN_DISTANCE, pathGains } from './basis.js';

const wrapPi = (x) => x - 2 * Math.PI * Math.round(x / (2 * Math.PI));

/** Forward map: geodesic of length L, polar angle β → signed chord ρ̃ and height z. / 길이 L, 극각 β → 부호 있는 현 길이와 높이 */
function forward(lam, tau, L, beta, out) {
  const w = Math.cos(beta), a = Math.sin(beta);
  const k = (2 * tau * w) / a, s = a * L, nu2 = k * k - lam * lam;
  let Sin, delta;
  if (nu2 > 1e-18) {
    const nu = Math.sqrt(nu2), u = (nu * s) / 2, su = Math.sin(u), cu = Math.cos(u);
    Sin = su / nu;
    delta = u + wrapPi(Math.atan2((k / nu) * su, cu) - Math.atan2(su, cu));
  } else if (nu2 < -1e-18) {
    const n = Math.sqrt(-nu2), u = (n * s) / 2;
    Sin = Math.sinh(u) / n;
    delta = Math.atan((k / n) * Math.tanh(u));
  } else { Sin = s / 2; delta = Math.atan((k * s) / 2); }
  out[0] = (2 / lam) * Math.asinh(lam * Sin);
  out[1] = w * L + ((2 * tau) / (lam * lam)) * (k * s - 2 * delta);
  out[2] = delta;
}

/**
 * Where the geodesic from the origin with unit direction d is after length L: out = [radius, angle, height] in the
 * polar coordinates of the plane. / 원점에서 방향 d로 길이 L만큼 간 점 (평면의 극좌표와 높이)
 */
export function sl2Point(lam, tau, L, d, out) {
  const a = Math.hypot(d[0], d[1]), m = d[2] < 0 ? -1 : 1; // downward: the mirror image (φ, z) → (−φ, −z) / 아래 방향은 거울상
  if (a < 1e-9) { out[0] = 0; out[1] = 0; out[2] = m * L; return out; }
  const f = [0, 0, 0];
  forward(lam, tau, L, Math.atan2(a, Math.abs(d[2])), f);
  const ang = Math.atan2(d[1], d[0]) + m * f[2];
  out[0] = Math.abs(f[0]); out[1] = f[0] < 0 ? ang + Math.PI : ang; out[2] = m * f[1];
  return out;
}

export function sl2Spread(lam, tau, L, beta) {
  beta = Math.min(Math.PI - 1e-6, Math.max(1e-6, beta));
  const h = 1e-5 * Math.max(1, L), hb = 1e-6;
  const p = [0, 0, 0], q = [0, 0, 0], c = [0, 0, 0];
  forward(lam, tau, L + h, beta, p); forward(lam, tau, L - h, beta, q);
  const rL = (p[0] - q[0]) / (2 * h), zL = (p[1] - q[1]) / (2 * h);
  forward(lam, tau, L, beta + hb, p); forward(lam, tau, L, beta - hb, q);
  const rB = (p[0] - q[0]) / (2 * hb), zB = (p[1] - q[1]) / (2 * hb);
  forward(lam, tau, L, beta, c);
  return -(Math.sinh(lam * c[0]) / lam / Math.sin(beta)) * (rL * zB - rB * zL);
}

/**
 * All geodesics from the origin to the point at radius rho, angle phi, height qz. Rows of 6 as in engine/nil.js:
 * length, direction (3), J, exists. / 원점에서 (rho, phi, qz)까지의 모든 측지선
 */
export function sl2Geodesics(lam, tau, rho, phi, qz, pairs, out) {
  rho = Math.max(1e-6, rho);
  const mirror = qz < 0; // (φ, z) → (−φ, −z) is an isometry / 등거리 변환
  if (mirror) phi = -phi;
  const z = Math.abs(qz);
  const Sh = Math.sinh((lam * rho) / 2);
  const st = { k: 0, L: 0, w: 0, a: 0, dgeo: 0, z: 0 };
  const at = (p) => {
    let k, s, dcont, dgeo;
    if (p >= 0) {
      const sn = Math.sin(p), cs = Math.cos(p), abs = Math.abs(sn);
      k = lam * Math.sqrt(1 + (abs / Sh) ** 2);
      s = ((2 * Sh) / lam) * (p < 1e-6 ? 1 : p / Math.max(abs, 1e-300));
      const y = (k * Sh) / lam, sg = sn < 0 ? -1 : 1;
      dgeo = Math.atan2(y, sg * cs);
      dcont = p + wrapPi(Math.atan2(y * sg, cs) - Math.atan2(sn, cs));
    } else {
      const u = -p, shu = Math.sinh(u);
      k = lam * Math.sqrt(Math.max(0, 1 - (shu / Sh) ** 2));
      s = ((2 * Sh) / lam) * (u < 1e-6 ? 1 : u / shu);
      dgeo = dcont = Math.atan2((k * Sh) / lam, Math.cosh(u));
    }
    const n = Math.hypot(k, 2 * tau);
    st.k = k; st.w = k / n; st.a = (2 * tau) / n; st.L = s / st.a; st.dgeo = dgeo;
    st.z = st.w * st.L + ((2 * tau) / (lam * lam)) * (k * s - 2 * dcont);
    return st.z - z;
  };
  const bisect = (lo, hi, rising) => { for (let i = 0; i < 70; i++) { const mid = 0.5 * (lo + hi); if ((at(mid) > 0) === rising) hi = mid; else lo = mid; } return 0.5 * (lo + hi); };
  const row = (i, p, exists) => {
    at(p);
    const alpha = phi - st.dgeo, o = i * 6, m = mirror ? -1 : 1;
    out[o] = st.L;
    out[o + 1] = st.a * Math.cos(alpha);
    out[o + 2] = m * st.a * Math.sin(alpha);
    out[o + 3] = m * st.w;
    out[o + 4] = exists ? sl2Spread(lam, tau, st.L, Math.acos(Math.min(1, st.w))) : 0;
    out[o + 5] = exists ? 1 : 0;
  };
  row(0, z <= 0 ? (-lam * rho) / 2 : bisect((-lam * rho) / 2, Math.PI - 1e-9, true), true);
  for (let k = 1; k <= pairs; k++) {
    let lo = k * Math.PI + 1e-9, hi = (k + 1) * Math.PI - 1e-9;
    const end = [lo, hi];
    for (let i = 0; i < 60; i++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (at(m1) < at(m2)) hi = m2; else lo = m1; } // lowest point of G: the pair is born here / G의 최저점
    const fold = 0.5 * (lo + hi);
    if (at(fold) < 0) { row(2 * k - 1, bisect(end[0], fold, false), true); row(2 * k, bisect(fold, end[1], true), true); } else { row(2 * k - 1, fold, false); row(2 * k, fold, false); }
  }
  return out;
}

/** Signed area of the hyperbolic triangle (origin, p, q), counter-clockwise positive. / 쌍곡 삼각형 (원점, p, q)의 부호 있는 넓이 */
export function sl2TriangleArea(lam, p, q) {
  const r1 = Math.hypot(p[0], p[1]), r2 = Math.hypot(q[0], q[1]);
  const t = Math.tanh((lam * r1) / 2) * Math.tanh((lam * r2) / 2);
  const d = Math.atan2(q[1], q[0]) - Math.atan2(p[1], p[0]);
  return (2 / (lam * lam)) * Math.atan2(t * Math.sin(d), 1 - t * Math.cos(d)); // tan(λ²·area/2) = t·sin d/(1 − t·cos d)
}

/**
 * Point listener in SL₂R~. `base(src, out)` gives the hyperbolic-plane part: out = [distance, vx, vy] with (vx, vy)
 * the unit direction to the source in the listener's frame (engine/geometry.js supplies it).
 */
export function makeSl2Provider(scene, basis, base, { maxDist = Infinity, maxPaths = 400000 } = {}) {
  const { world, listener } = scene;
  const lam = 1 / world.geometry.radius, tau = 1 / (2 * world.geometry.radius);
  const c = basis.c, K = basis.K, bands = basis.bands;
  const pairs = Math.max(0, Math.min(Math.floor((maxPaths - 1) / 2), 200, Number.isFinite(maxDist) ? Math.floor((tau * maxDist) / Math.PI) : 4));
  const count = 1 + 2 * pairs;
  const rows = new Float64Array(count * 6);
  const b = [0, 0, 0];
  const lp = listener.position;
  return {
    count, K, notes: [], kind: 'point', images: count,
    evaluate(src, P) {
      base(src, b);
      // moving the listener to the origin shifts the fibre by −2τ × area(origin, listener, source) / 청자를 원점으로 옮길 때 올 방향의 밀림
      const zRel = src[2] - lp[2] - 2 * tau * sl2TriangleArea(lam, lp, src);
      sl2Geodesics(lam, tau, b[0], Math.atan2(b[2], b[1]), zRel, pairs, rows);
      for (let i = 0; i < count; i++) {
        const o = i * 6;
        const L = Math.max(MIN_DISTANCE, rows[o]);
        P.delay[i] = L / c;
        const f = rows[o + 5] ? L / Math.sqrt(Math.max(Math.abs(rows[o + 4]), MIN_DISTANCE * L)) : 0;
        pathGains(basis, L, i & 2 ? -f : f, P.gain, i * K);
        if (i & 1) for (let n = 0; n < bands; n++) { P.gain[i * K + n * 2 + 1] = P.gain[i * K + n * 2]; P.gain[i * K + n * 2] = 0; }
        P.dir[i * 3] = rows[o + 1]; P.dir[i * 3 + 1] = rows[o + 2]; P.dir[i * 3 + 2] = rows[o + 3];
      }
      return P;
    },
    marker(i, P, out) {
      const r = P.delay[i] * c;
      out[0] = lp[0] + P.dir[i * 3] * r; out[1] = lp[1] + P.dir[i * 3 + 1] * r; out[2] = lp[2] + P.dir[i * 3 + 2] * r;
    },
  };
}
