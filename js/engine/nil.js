/**
 * Microphony — engine/nil.js
 * Nil geometry (the Heisenberg group with a left-invariant metric): geodesics → paths.
 * Nil 기하 (하이젠베르크 군): 측지선 → 경로.
 *
 * Metric, with τ = 1/(2R) and (x, y, z) in metres / 계량:
 *     ds² = dx² + dy² + (dz + τ·(y·dx − x·dy))²
 * R → ∞ is flat space. The space is the same at every point (moving by the group law below is an isometry) and
 * symmetric under rotation about the z axis, but z is special: going round a loop in (x, y) shifts z by 2τ × the
 * enclosed area. The axes at a point are E₁ = ∂x − τy∂z, E₂ = ∂y + τx∂z, E₃ = ∂z (orthonormal everywhere).
 *     group law   p·q = (px + qx, py + qy, pz + qz + τ(px·qy − py·qx))
 *
 * Geodesics from the origin with unit direction (a·cos α, a·sin α, w), a² + w² = 1 / 원점에서 나가는 측지선:
 *     the horizontal velocity turns at the rate Ω = 2τw (a helix; a straight line when w = 0)
 *     x + iy = (a/τw)·sin ψ · e^{i(α + ψ)},     z = wL + (a²/2w)·(L − sin 2ψ / 2τw),     ψ = τwL
 * Joining the origin to a point at cylindrical radius ρ and height z > 0 reduces to ONE equation for ψ:
 *     F(ψ) = ψ + (τρ)²/4 · (2ψ − sin 2ψ)/sin²ψ = τz,     then  w = |sin ψ| / √(sin²ψ + τ²ρ²),  L = ψ/(τw)
 * F rises from 0 to ∞ on (0, π): always exactly one root there — the direct path. On each further interval
 * (kπ, (k+1)π) F comes down from ∞ and goes back up: no root or two, and more intervals have them the higher the
 * target is above the source. So the same sound arrives several times without any wall.
 *
 * Amplitude (geometric acoustics, leading term) = 1/√|J| where J·dΩ is the area that the directions dΩ have spread
 * to at length L (flat space: J = L²). With w = cos β:  J = L·(sin ψ/ψ)·∂(ρ̃, z)/∂(L, β),  ρ̃ = aL·sin ψ/ψ.
 * Each time J changes sign along the path (a focal line) the pulse is multiplied by −i; the roots in increasing ψ
 * have passed 0, 1, 2, … of them (counted numerically along the geodesics; the sign of J alternates accordingly).
 * No exact solution is known to compare with: the self-checks integrate the geodesic equation straight from the
 * metric and compare end points and spreading. Where two paths are born (J = 0) the formula diverges; |J| is floored.
 * 진폭은 기하 음향의 첫 항이며 비교할 정확한 해가 없음. 경로 쌍이 생기는 곳(J = 0)에서는 발산하므로 하한을 둠.
 */

import { MIN_DISTANCE, pathGains } from './basis.js';

const sinc = (x) => (Math.abs(x) < 1e-4 ? 1 - (x * x) / 6 : Math.sin(x) / x);
const vee = (x) => (Math.abs(x) < 1e-3 ? 2 / 3 - (2 * x * x) / 15 : (1 - Math.sin(2 * x) / (2 * x)) / (x * x)); // (1 − sin 2x / 2x)/x²

/** g(ψ) = (2ψ − sin 2ψ)/sin²ψ */
const gOf = (p) => (p < 1e-3 ? (4 * p) / 3 : (2 * p - Math.sin(2 * p)) / Math.sin(p) ** 2);
const dgOf = (p) => 4 - (2 * (2 * p - Math.sin(2 * p)) * Math.cos(p)) / Math.sin(p) ** 3;

function bisect(f, lo, hi, rising) {
  for (let i = 0; i < 60; i++) { const mid = 0.5 * (lo + hi); if ((f(mid) > 0) === rising) hi = mid; else lo = mid; }
  return 0.5 * (lo + hi);
}

/** Spreading J of the geodesic of length L and polar angle β (w = cos β). / 길이 L, 극각 β인 측지선의 퍼짐 */
export function nilSpread(tau, L, beta) {
  const at = (len, b, out) => {
    const w = Math.cos(b), a = Math.sin(b), psi = tau * w * len;
    out[0] = a * len * sinc(psi);
    out[1] = w * len + 0.5 * a * a * tau * len * len * psi * vee(psi);
  };
  const h = 1e-5 * Math.max(1, L), hb = 1e-6;
  const p = [0, 0], q = [0, 0];
  at(L + h, beta, p); at(L - h, beta, q);
  const rL = (p[0] - q[0]) / (2 * h), zL = (p[1] - q[1]) / (2 * h);
  at(L, beta + hb, p); at(L, beta - hb, q);
  const rB = (p[0] - q[0]) / (2 * hb), zB = (p[1] - q[1]) / (2 * hb);
  return L * sinc(tau * Math.cos(beta) * L) * (rL * zB - rB * zL) * -1; // −1: β grows as w falls; J > 0 for the direct path / 직접 경로에서 양수
}

/**
 * All geodesics from the origin to (qx, qy, qz), written into out as rows of 6:
 * length, direction (3, in the frame at the origin), J, exists (1/0). Row 0 is the direct path; rows 2k − 1 and 2k
 * are the pair of interval k. A row that does not exist carries the length at which its pair would be born.
 * 원점에서 (qx, qy, qz)까지의 모든 측지선. 0행은 직접 경로, 2k − 1행과 2k행은 구간 k의 쌍.
 */
export function nilGeodesics(tau, qx, qy, qz, pairs, out) {
  const rho = Math.max(1e-6, Math.hypot(qx, qy));
  const phi = Math.atan2(qy, qx) * (qz < 0 ? -1 : 1); // z < 0: solve the mirror image (x, −y, −z), an isometry / 거울상으로 풀기
  const z = Math.abs(qz);
  const A = (tau * rho) ** 2 / 4;
  const target = tau * z;
  const F = (p) => p + A * gOf(p) - target;
  const row = (i, psi, exists) => {
    const s = Math.sin(psi);
    const hyp = Math.hypot(s, tau * rho);
    const w = Math.abs(s) / hyp, a = (tau * rho) / hyp;
    const L = w > 0.1 ? psi / (tau * w) : (rho * (psi < 1e-9 ? 1 : psi / Math.abs(s))) / a;
    const alpha = phi - psi - (s < 0 ? Math.PI : 0);
    const o = i * 6;
    out[o] = L;
    out[o + 1] = a * Math.cos(alpha);
    out[o + 2] = (qz < 0 ? -1 : 1) * a * Math.sin(alpha);
    out[o + 3] = (qz < 0 ? -1 : 1) * w;
    out[o + 4] = exists ? nilSpread(tau, L, Math.acos(w)) : 0;
    out[o + 5] = exists ? 1 : 0;
  };
  row(0, target <= 0 ? 0 : bisect(F, 0, Math.PI - 1e-9, true), true);
  for (let k = 1; k <= pairs; k++) {
    const lo = k * Math.PI + 1e-9, hi = (k + 1) * Math.PI - 1e-9;
    const fold = bisect((p) => 1 + A * dgOf(p), lo, hi, true); // where F is lowest: the pair is born here / F의 최저점: 쌍이 생기는 곳
    if (F(fold) < 0) { row(2 * k - 1, bisect(F, lo, fold, false), true); row(2 * k, bisect(F, fold, hi, true), true); } else { row(2 * k - 1, fold, false); row(2 * k, fold, false); }
  }
  return out;
}

/** Where the geodesic from `origin` with unit direction d (in the frame there) is after length L. / origin에서 방향 d로 길이 L만큼 간 점 */
export function nilPoint(tau, origin, d, L, out) {
  const a = Math.hypot(d[0], d[1]), w = d[2], psi = tau * w * L;
  const ang = Math.atan2(d[1], d[0]) + psi, r = a * L * sinc(psi);
  const qx = r * Math.cos(ang), qy = r * Math.sin(ang), qz = w * L + 0.5 * a * a * tau * L * L * psi * vee(psi);
  out[0] = origin[0] + qx; out[1] = origin[1] + qy; out[2] = origin[2] + qz + tau * (origin[0] * qy - origin[1] * qx); // origin·q
  return out;
}

/** Position of `p` as seen from `origin`: origin⁻¹·p. / origin에서 본 p의 위치 */
export function nilRelative(tau, origin, p, out) {
  out[0] = p[0] - origin[0]; out[1] = p[1] - origin[1];
  out[2] = p[2] - origin[2] + tau * (-origin[0] * p[1] + origin[1] * p[0]);
  return out;
}

export function nilDistance(R, p, q) {
  const rel = nilRelative(1 / (2 * R), p, q, [0, 0, 0]);
  return nilGeodesics(1 / (2 * R), rel[0], rel[1], rel[2], 0, new Float64Array(6))[0];
}

/** Point listener in Nil (same contract as engine/listener.js). / Nil의 점 청자 */
export function makeNilProvider(scene, basis, { maxDist = Infinity, maxPaths = 400000 } = {}) {
  const { world, listener } = scene;
  const tau = 1 / (2 * world.geometry.radius);
  const c = basis.c, K = basis.K, bands = basis.bands;
  // an extra path has ψ > kπ and ψ ≤ τz ≤ τ·(its length) / 추가 경로의 조건
  const pairs = Math.max(0, Math.min(Math.floor((maxPaths - 1) / 2), 200, Number.isFinite(maxDist) ? Math.floor((tau * maxDist) / Math.PI) : 4));
  const count = 1 + 2 * pairs;
  const rows = new Float64Array(count * 6);
  const rel = [0, 0, 0];
  const lp = listener.position;
  return {
    count, K, notes: [], kind: 'point', images: count,
    evaluate(src, P) {
      // geodesics are shot from the listener: their initial direction is where the sound arrives from / 청자에서 쏜 측지선의 처음 방향 = 도착 방향
      nilRelative(tau, lp, src, rel);
      nilGeodesics(tau, rel[0], rel[1], rel[2], pairs, rows);
      for (let i = 0; i < count; i++) {
        const o = i * 6;
        const L = Math.max(MIN_DISTANCE, rows[o]);
        P.delay[i] = L / c;
        const f = rows[o + 5] ? L / Math.sqrt(Math.max(Math.abs(rows[o + 4]), MIN_DISTANCE * L)) : 0;
        // path i has passed i focal lines: factor (−i)^i / i번 경로는 초점선을 i번 지남
        pathGains(basis, L, i & 2 ? -f : f, P.gain, i * K);
        if (i & 1) for (let b = 0; b < bands; b++) { P.gain[i * K + b * 2 + 1] = P.gain[i * K + b * 2]; P.gain[i * K + b * 2] = 0; }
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
