/**
 * Microphony — engine/geometry.js
 * Curved model geometries for the path engine. A geometry answers one question: which geodesics join the source to
 * the listener, and for each — its length (→ delay), the spreading of the bundle of geodesics around it
 * (→ amplitude, replaces 1/r), the sign picked up at focal points, and the direction it arrives from in the
 * listener's own frame.
 * 휜 기하. 기하는 음원과 청자를 잇는 측지선들을 답함: 길이(지연), 다발의 퍼짐(진폭), 초점에서 얻는 부호, 청자 틀에서의 도착 방향.
 *
 * Coordinates / 좌표: a scene position (x, y, z) in metres is the point reached by walking the distance |x| from the
 * origin in the direction x/|x| (geodesic normal coordinates). The axes at any other point are the origin's axes
 * carried there along that geodesic (parallel transport), so "yaw 0 = facing +y" keeps its meaning everywhere.
 * Points live in R⁴: S³ = { X·X = 1 }, H³ = { −X·X = 1, X₄ > 0 } with the Lorentz product (signature + + + −).
 *
 *   S³ (radius R)  wave equation  u_tt = c²(Δu − u/R²)   (the conformally coupled one: pulses stay sharp)
 *                  u = f(t − d/c) / (R·sin(d/R)). All geodesics from a point meet again at the antipode (distance πR)
 *                  and at the point itself (2πR). Two families of paths, for k = 0, 1, 2, …:
 *                      length d + 2πRk          from the source's side,   sign +
 *                      length 2πR − d + 2πRk    from the opposite side,   sign −
 *                  The sign is the 180° phase of a point focus in three dimensions: one focus passed → −, two → +.
 *                  Derivation: φ = sin(χ)·u obeys the 1-D wave equation on 0 ≤ χ ≤ π with φ = 0 at both ends.
 *   H³ (radius R)  wave equation  u_tt = c²(Δu + u/R²)   (shifted the same way; without the shift low frequencies
 *                  below c/(2πR) would not travel — that belongs to the dispersion stage)
 *                  u = f(t − d/c) / (R·sinh(d/R)). One geodesic, no focus.
 *   S²×R, H²×R     (x, y) on a sphere or hyperbolic plane of radius R, z flat. A geodesic is a geodesic of the surface
 *                  (length ℓ) climbing at a constant slope (height h): L = √(ℓ² + h²). The bundle around it spreads
 *                  like flat space in the vertical plane (∝ L) and like the surface sideways (∝ R·sin(ℓ/R)·L/ℓ), so
 *                      amplitude = (1/L)·√( ℓ / (R·sin(ℓ/R)) )        (sinh for H²)
 *                  S²×R: the surface geodesics are ℓ = Rθ + 2πRk and 2πR − Rθ + 2πRk; every time ℓ passes a
 *                  multiple of πR the bundle closes to a vertical line (above/below the source or its antipode) and
 *                  the pulse is multiplied by −i (basis kernel 1, engine/basis.js); two passages = sign flip.
 *                  This is the leading term of geometric acoustics, not an exact solution: checked against the mode
 *                  sum Σ (2l+1)/(4πR²)·P_l(cos θ)·i·e^{i·k_l·|h|}/(2·k_l·c²), k_l² = ω²/c² − (l+½)²/R², of
 *                  u_tt = c²(Δu − u/(4R²)): within 0.6 % from 200 Hz to 3 kHz away from the focal lines. Within 1 m
 *                  of a focal line the two arrivals around it are replaced by the uniform form of engine/focus.js
 *                  (finite there, growing with frequency as the true level does): on the line within 2–3 % at
 *                  100 Hz and 0.3 % from 1 kHz (R 2–3 m), where geometric acoustics alone was off by 70–200 %.
 *                  H²×R: one geodesic, no focus; u_tt = c²(Δu + u/(4R²)). Same approximation; checked against the
 *                  exact resolvent (Legendre Q on H², integrated along z): within 0.25 % from 200 Hz up, the error
 *                  falling as 1/f (3 % at 50 Hz for R = 2 m).
 *   Nil, SL₂R~     see engine/nil.js, engine/sl2.js.
 *   fibered        the (κ, τ) plane that holds S²×R, H²×R, Nil, SL₂R~, flat space and the squashed spheres: engine/fibered.js.
 * All tend to free Euclidean space as R → ∞. Curved geometries are three-dimensional (dimension n is not applied);
 * with world.geometry.flatAxes = 1 a flat axis w is laid on top of any of them (engine/lift.js): four dimensions.
 * expMap works in the three curved coordinates; distance takes w into account.
 *   surfaces       surface × surface, four-dimensional: engine/surfaces.js.
 *   solvable       the stretch family ds² = dz² + |e^(−zA)·dx|² (H³, Sol, H²×R, Nil in other coordinates; H⁴, Sol⁴, Nil⁴): engine/solv.js.
 */

import { liftAxes } from '../core/scene.js';
import { MIN_DISTANCE, pathGains, turnPath } from './basis.js';
import { focusPlan, focusSide, focusWeight, pairFocus, subPath } from './focus.js';
import { makeLiftedProvider, unlifted } from './lift.js';
import { makeSurfacesProvider, surfacesParams } from './surfaces.js';
import { makeSolvProvider, solvDistance, solvExp } from './solv.js';
import { makeNilProvider, nilDistance, nilPoint } from './nil.js';
import { fiberedParams, fiberedPoint, fiberedTriangleArea, makeFiberedProvider } from './fibered.js';
import { makeSolProvider, solDistance, solExp } from './sol.js';
import { makeSl2Provider, sl2Geodesics, sl2Point, sl2TriangleArea } from './sl2.js';

export const GEOMETRIES = ['euclid', 'sphere', 'hyperbolic', 's2r', 'h2r', 'nil', 'sl2', 'fibered', 'sol', 'surfaces', 'solvable'];
export const isCurved = (world) => !!world.geometry && world.geometry.type !== 'euclid';
const isProduct = (world) => world.geometry.type === 's2r' || world.geometry.type === 'h2r';

/** Scene position → point in R⁴ and the frame there (rows of F are the x, y, z axes at that point). / 장면 위치 → R⁴의 점과 그 자리의 좌표틀 */
export function embed(p, R, hyperbolic, X = new Float64Array(4), F = null) {
  const rho = Math.hypot(p[0], p[1], p[2]);
  const th = rho / R;
  const ux = rho > 1e-12 ? p[0] / rho : 1, uy = rho > 1e-12 ? p[1] / rho : 0, uz = rho > 1e-12 ? p[2] / rho : 0;
  const s = hyperbolic ? Math.sinh(th) : Math.sin(th);
  const c = hyperbolic ? Math.cosh(th) : Math.cos(th);
  X[0] = s * ux; X[1] = s * uy; X[2] = s * uz; X[3] = c;
  if (F) {
    // E_a = e_a + (u·e_a)·[(c − 1)·u ∓ s·O]: the rotation (S³) or boost (H³) that carries the origin to X / 원점을 X로 옮기는 회전 또는 부스트
    const u = [ux, uy, uz];
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) F[a * 4 + b] = (a === b ? 1 : 0) + u[a] * (c - 1) * u[b];
      F[a * 4 + 3] = hyperbolic ? u[a] * s : -u[a] * s;
    }
  }
  return X;
}

/** Point in R⁴ → scene position (the nearest representative). / R⁴의 점 → 장면 위치 */
export function unembed(X, R, hyperbolic) {
  const s = Math.hypot(X[0], X[1], X[2]);
  const rho = R * (hyperbolic ? Math.asinh(s) : Math.atan2(s, X[3]));
  return s > 1e-12 ? [(X[0] / s) * rho, (X[1] / s) * rho, (X[2] / s) * rho] : [0, 0, 0];
}

/** On the sphere or hyperbolic plane of radius R: from `at`, the distance to a point and its unit direction in the frame at `at`. / 곡면에서의 거리와 방향 */
export function surfaceBase(at, R, hyp) {
  const X = new Float64Array(4), F = new Float64Array(12), Y = new Float64Array(4), q = [0, 0, 0];
  const sg = hyp ? -1 : 1;
  embed([at[0], at[1], 0], R, hyp, X, F);
  return (p, out) => {
    q[0] = p[0]; q[1] = p[1];
    embed(q, R, hyp, Y);
    const dot = X[0] * Y[0] + X[1] * Y[1] + sg * X[3] * Y[3];
    const ch = hyp ? Math.max(1, -dot) : Math.max(-1, Math.min(1, dot));
    const sh = Math.sqrt(Math.max(0, hyp ? ch * ch - 1 : 1 - ch * ch));
    out[0] = R * (hyp ? Math.acosh(ch) : Math.acos(ch)); out[1] = 0; out[2] = 1;
    if (sh > 1e-12) {
      const v0 = (Y[0] - ch * X[0]) / sh, v1 = (Y[1] - ch * X[1]) / sh, v3 = (Y[3] - ch * X[3]) / sh;
      out[1] = F[0] * v0 + F[1] * v1 + sg * F[3] * v3; out[2] = F[4] * v0 + F[5] * v1 + sg * F[7] * v3;
    }
    return out;
  };
}
export const hyperbolicBase = (at, R) => surfaceBase(at, R, true);

/** The same for a surface of curvature κ, the plane (κ = 0) included. / 곡률 κ인 곡면 (평면 포함) */
export function surfaceFrom(at, kappa) {
  if (kappa !== 0) return surfaceBase(at, 1 / Math.sqrt(Math.abs(kappa)), kappa < 0);
  const a0 = at[0], a1 = at[1];
  return (p, out) => {
    const dx = p[0] - a0, dy = p[1] - a1, d = Math.hypot(dx, dy);
    out[0] = d; out[1] = d > 1e-12 ? dx / d : 0; out[2] = d > 1e-12 ? dy / d : 1;
    return out;
  };
}
/** On a surface of curvature κ: from `at`, the point `len` away in the unit direction (vx, vy). / 곡률 κ인 곡면에서 한 방향으로 len만큼 간 점 */
const surfaceStep = (at, kappa, vx, vy, len) => (kappa === 0 ? [at[0] + vx * len, at[1] + vy * len] : surfacePoint(at, 1 / Math.sqrt(Math.abs(kappa)), kappa < 0, vx, vy, len));

/** How many sphere factors a world has, whose foci need half-order kernels (engine/basis.js, engine/focus.js). / 구면 인수의 수 */
export function sphereFactors(world) {
  const type = world.geometry?.type;
  if (type === 's2r') return 1;
  if (type === 'fibered') { const prm = fiberedParams(world); return prm.tau === 0 && prm.kind === 's2r' ? 1 : 0; }
  if (type === 'surfaces') return surfacesParams(world).filter((k) => k > 0).length;
  return 0;
}

/** A fibered world with τ = 0 is a product geometry (or flat space, taken as a very large H²×R). / τ = 0인 올 공간은 곱공간 */
function asProduct(world) {
  const prm = fiberedParams(world);
  return { ...world, geometry: { ...world.geometry, type: prm.kind === 's2r' ? 's2r' : 'h2r', radius: prm.kind === 'flat' ? 1e4 : prm.base } };
}

/** On the sphere or hyperbolic plane of radius R: from (x, y), the point `len` away in the unit direction (vx, vy) of the frame there. / 곡면 위에서 한 방향으로 len만큼 간 점 */
function surfacePoint(at, R, hyp, vx, vy, len) {
  const X = new Float64Array(4), F = new Float64Array(12);
  embed([at[0], at[1], 0], R, hyp, X, F);
  const c = hyp ? Math.cosh(len / R) : Math.cos(len / R), s = hyp ? Math.sinh(len / R) : Math.sin(len / R);
  const Y = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) Y[i] = c * X[i] + s * (vx * F[i] + vy * F[4 + i]);
  return unembed(Y, R, hyp);
}

/**
 * The exponential map: the point reached from `origin` after going the length L along the geodesic that starts in
 * the unit direction `dir` (components in the frame at `origin`, the same frame arrival directions are given in).
 * It is the inverse of what the path providers do: provider (listener, source) → (dir, L); expMap(listener, dir, L)
 * → source. Used to draw paths and wavefronts; the self-checks use it to close that loop.
 * 지수 사상: origin에서 방향 dir로 측지선을 따라 길이 L만큼 간 점. 경로 제공자의 역.
 */
export function expMap(world, origin, dir, L, out = [0, 0, 0]) {
  if (world.geometry?.type === 'solvable') return solvExp(world, origin, dir, L, out);
  if (world.geometry?.type === 'surfaces') {
    // four coordinates in, x y z out (and w when `out` has room); a direction without a w part runs along z on the second surface
    // 좌표 넷을 받아 x y z를 냄 (out에 자리가 있으면 w도). 방향에 w 성분이 없으면 둘째 곡면에서 z 쪽으로 감
    const [k1, k2] = surfacesParams(world);
    const h1 = Math.hypot(dir[0], dir[1]), dw = dir[3] || 0, h2 = Math.hypot(dir[2], dw);
    const p = h1 < 1e-12 ? origin : surfaceStep(origin, k1, dir[0] / h1, dir[1] / h1, L * h1);
    const q = h2 < 1e-12 ? [origin[2], origin[3] || 0] : surfaceStep([origin[2], origin[3] || 0], k2, dir[2] / h2, dw / h2, L * h2);
    out[0] = p[0]; out[1] = p[1]; out[2] = q[0];
    if (out.length > 3) out[3] = q[1];
    return out;
  }
  if (world.geometry?.type === 'sol') return solExp(world.geometry.radius, origin, dir, L, out);
  if (world.geometry?.type === 'fibered') {
    const prm = fiberedParams(world);
    if (prm.tau === 0) return expMap(asProduct(world), origin, dir, L, out);
    const q = fiberedPoint(prm.kappa, prm.tau, L, dir, [0, 0, 0]);
    const p = surfacePoint(origin, prm.base, prm.kappa < 0, Math.cos(q[1]), Math.sin(q[1]), q[0]);
    out[0] = p[0]; out[1] = p[1];
    out[2] = origin[2] + q[2] + 2 * prm.tau * fiberedTriangleArea(prm.kappa, origin, p);
    return out;
  }
  const type = world.geometry?.type || 'euclid';
  const R = world.geometry?.radius;
  if (type === 'sphere' || type === 'hyperbolic') {
    const hyp = type === 'hyperbolic';
    const X = new Float64Array(4), F = new Float64Array(12);
    embed(origin, R, hyp, X, F);
    const c = hyp ? Math.cosh(L / R) : Math.cos(L / R), s = hyp ? Math.sinh(L / R) : Math.sin(L / R);
    const Y = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) Y[i] = c * X[i] + s * (dir[0] * F[i] + dir[1] * F[4 + i] + dir[2] * F[8 + i]);
    const p = unembed(Y, R, hyp);
    out[0] = p[0]; out[1] = p[1]; out[2] = p[2];
  } else if (type === 's2r' || type === 'h2r') {
    const h = Math.hypot(dir[0], dir[1]);
    const p = h < 1e-12 ? origin : surfacePoint(origin, R, type === 'h2r', dir[0] / h, dir[1] / h, L * h);
    out[0] = p[0]; out[1] = p[1]; out[2] = origin[2] + L * dir[2];
  } else if (type === 'nil') nilPoint(1 / (2 * R), origin, dir, L, out);
  else if (type === 'sl2') {
    const lam = 1 / R, tau = 1 / (2 * R);
    const q = sl2Point(lam, tau, L, dir, [0, 0, 0]);
    const p = surfacePoint(origin, R, true, Math.cos(q[1]), Math.sin(q[1]), q[0]);
    out[0] = p[0]; out[1] = p[1];
    out[2] = origin[2] + q[2] + 2 * tau * sl2TriangleArea(lam, origin, p);
  } else { out[0] = origin[0] + L * dir[0]; out[1] = origin[1] + L * dir[1]; out[2] = origin[2] + L * dir[2]; }
  return out;
}

/** Geodesic distance between two scene positions. / 두 장면 위치 사이의 측지 거리 */
export function distance(world, p, q) {
  if (world.geometry?.type === 'solvable') return solvDistance(world, p, q);
  if (world.geometry?.type === 'surfaces') {
    const [k1, k2] = surfacesParams(world), o = [0, 0, 0];
    const d1 = surfaceFrom(p, k1)(q, o)[0];
    return Math.hypot(d1, surfaceFrom([p[2], p[3] || 0], k2)([q[2], q[3] || 0], o)[0]);
  }
  if (liftAxes(world)) return Math.hypot(distance(unlifted(world), p, q), (p[3] || 0) - (q[3] || 0));
  if (!isCurved(world)) return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  if (world.geometry.type === 'fibered' && fiberedParams(world).tau === 0) return distance(asProduct(world), p, q);
  if (world.geometry.type === 'sol') return solDistance(world.geometry.radius, p, q);
  if (world.geometry.type === 'nil') return nilDistance(world.geometry.radius, p, q);
  if (world.geometry.type === 'sl2') {
    const R = world.geometry.radius, b = hyperbolicBase(p, R)(q, [0, 0, 0]);
    return sl2Geodesics(1 / R, 1 / (2 * R), b[0], Math.atan2(b[2], b[1]), q[2] - p[2] - sl2TriangleArea(1 / R, p, q) / R, 0, new Float64Array(6))[0];
  }
  if (isProduct(world)) { const flat = { ...world, geometry: { ...world.geometry, type: world.geometry.type === 'h2r' ? 'hyperbolic' : 'sphere' } }; return Math.hypot(distance(flat, [p[0], p[1], 0], [q[0], q[1], 0]), p[2] - q[2]); }
  const hyp = world.geometry.type === 'hyperbolic';
  const R = world.geometry.radius;
  const X = embed(p, R, hyp), Y = embed(q, R, hyp);
  const dot = X[0] * Y[0] + X[1] * Y[1] + X[2] * Y[2] + (hyp ? -1 : 1) * X[3] * Y[3];
  return R * (hyp ? Math.acosh(Math.max(1, -dot)) : Math.acos(Math.max(-1, Math.min(1, dot))));
}

/**
 * Path provider for a point listener in open curved space (same contract as engine/listener.js).
 * 열린 휜 공간의 점 청자용 경로 제공자.
 */
export function makeCurvedProvider(scene, basis, { maxDist = Infinity, maxPaths = 400000 } = {}) {
  const { world, listener } = scene;
  if (listener.type !== 'point') throw new Error('curved geometries have no walls: use the point listener');
  if (world.geometry.type === 'solvable') return makeSolvProvider(scene, basis, { maxDist });
  if (world.geometry.type === 'surfaces') return makeSurfacesProvider(scene, basis, surfaceFrom, { maxDist, maxPaths });
  if (liftAxes(world)) return makeLiftedProvider(scene, basis, (flatless, bare) => makeCurvedProvider(flatless, bare, { maxDist, maxPaths }));
  if (world.geometry.type === 'fibered') {
    const prm = fiberedParams(world);
    if (prm.tau === 0) return makeProductProvider({ ...scene, world: asProduct(world) }, basis, { maxDist, maxPaths });
    return makeFiberedProvider(scene, basis, surfaceBase(listener.position, prm.base, prm.kappa < 0), { maxDist, maxPaths });
  }
  if (world.geometry.type === 'sol') return makeSolProvider(scene, basis, { maxDist });
  if (world.geometry.type === 'nil') return makeNilProvider(scene, basis, { maxDist, maxPaths });
  if (world.geometry.type === 'sl2') return makeSl2Provider(scene, basis, hyperbolicBase(listener.position, world.geometry.radius), { maxDist, maxPaths });
  if (isProduct(world)) return makeProductProvider(scene, basis, { maxDist, maxPaths });
  const hyp = world.geometry.type === 'hyperbolic';
  const R = world.geometry.radius;
  const c = basis.c, K = basis.K;
  const sgn = hyp ? -1 : 1;
  const X = new Float64Array(4), F = new Float64Array(12), Y = new Float64Array(4);
  embed(listener.position, R, hyp, X, F);
  const turn = 2 * Math.PI * R;
  // S³: the sound keeps coming round; as many laps as fit in the longest path / S³: 가장 긴 경로에 들어가는 만큼의 바퀴
  const laps = hyp ? 1 : Math.max(1, Math.min(Math.floor(maxPaths / 2), Number.isFinite(maxDist) ? Math.ceil(maxDist / turn) + 1 : 8));
  const count = hyp ? 1 : 2 * laps;
  const notes = [];
  const minS = MIN_DISTANCE;
  return {
    count, K, notes, kind: 'point', images: count,
    evaluate(src, P) {
      embed(src, R, hyp, Y);
      const dot = X[0] * Y[0] + X[1] * Y[1] + X[2] * Y[2] + sgn * X[3] * Y[3];
      const ch = hyp ? Math.max(1, -dot) : Math.max(-1, Math.min(1, dot)); // cosh(d/R) or cos(d/R)
      const th = hyp ? Math.acosh(ch) : Math.acos(ch);
      const sh = hyp ? Math.sqrt(Math.max(0, ch * ch - 1)) : Math.sqrt(Math.max(0, 1 - ch * ch));
      // unit tangent at the listener pointing to the source: (Y − ch·X)/sh, read in the listener's frame / 청자 자리에서 음원을 향하는 단위 접선
      let dx = 0, dy = 1, dz = 0;
      if (sh > 1e-9) {
        const v0 = (Y[0] - ch * X[0]) / sh, v1 = (Y[1] - ch * X[1]) / sh, v2 = (Y[2] - ch * X[2]) / sh, v3 = (Y[3] - ch * X[3]) / sh;
        dx = F[0] * v0 + F[1] * v1 + F[2] * v2 + sgn * F[3] * v3;
        dy = F[4] * v0 + F[5] * v1 + F[6] * v2 + sgn * F[7] * v3;
        dz = F[8] * v0 + F[9] * v1 + F[10] * v2 + sgn * F[11] * v3;
      }
      const d = R * th;
      const spread = Math.max(minS, R * sh); // R·sin(d/R) or R·sinh(d/R): what replaces r in 1/r / 1/r의 r을 대신하는 것
      if (hyp) {
        const len = Math.max(MIN_DISTANCE, d);
        P.delay[0] = len / c;
        pathGains(basis, len, len / spread, P.gain, 0);
        P.dir[0] = dx; P.dir[1] = dy; P.dir[2] = dz;
        return P;
      }
      for (let k = 0; k < laps; k++) {
        const near = Math.max(MIN_DISTANCE, d + k * turn), far = Math.max(MIN_DISTANCE, turn - d + k * turn);
        let i = 2 * k;
        P.delay[i] = near / c;
        pathGains(basis, near, near / spread, P.gain, i * K);
        P.dir[i * 3] = dx; P.dir[i * 3 + 1] = dy; P.dir[i * 3 + 2] = dz;
        i++;
        P.delay[i] = far / c;
        pathGains(basis, far, -far / spread, P.gain, i * K);
        P.dir[i * 3] = -dx; P.dir[i * 3 + 1] = -dy; P.dir[i * 3 + 2] = -dz;
      }
      return P;
    },
    /** Where the path seems to come from: straight along its arrival direction, as far as it travelled. / 도착 방향으로 곧게, 지나온 길이만큼 */
    marker(i, P, out) {
      const r = P.delay[i] * c, p = listener.position;
      out[0] = p[0] + P.dir[i * 3] * r; out[1] = p[1] + P.dir[i * 3 + 1] * r; out[2] = p[2] + P.dir[i * 3 + 2] * r;
    },
  };
}

/** Point listener in S²×R or H²×R. / S²×R, H²×R의 점 청자 */
function makeProductProvider(scene, basis, { maxDist, maxPaths }) {
  const { world, listener } = scene;
  const hyp = world.geometry.type === 'h2r';
  const R = world.geometry.radius;
  const c = basis.c, K = basis.K;
  const sgn = hyp ? -1 : 1;
  const X = new Float64Array(4), F = new Float64Array(12), Y = new Float64Array(4);
  const lp = listener.position;
  embed([lp[0], lp[1], 0], R, hyp, X, F);
  const turn = 2 * Math.PI * R;
  const plan = hyp ? null : focusPlan(basis, R); // foci: the uniform form near them (engine/focus.js) / 초점 근처의 균일 근사
  const M = plan ? plan.M : 0;
  const laps = hyp ? 1 : Math.max(1, Math.min(Math.floor(maxPaths / (2 + M)), Number.isFinite(maxDist) ? Math.ceil(maxDist / turn) + 1 : 8));
  const count = hyp ? 1 : (2 + M) * laps; // two arrivals per lap, then M sub-paths per focus pair / 바퀴마다 두 도착, 초점 쌍마다 부분 경로 M개
  const q = [0, 0, 0], sub = [0, 0];
  const put = (P, i, ell, h, vx, vy) => {
    const L = Math.max(MIN_DISTANCE, Math.hypot(ell, h));
    const side = R * Math.abs(hyp ? Math.sinh(ell / R) : Math.sin(ell / R)); // sideways spreading of the surface / 곡면 위에서 옆으로 퍼지는 정도
    const f = ell < 1e-9 ? 1 : Math.sqrt(ell / Math.max(side, Math.min(MIN_DISTANCE, ell)));
    P.delay[i] = L / c;
    if (hyp) pathGains(basis, L, f, P.gain, i * K);
    else {
      const mu = Math.floor(ell / (Math.PI * R)); // focal lines passed: factor (−i)^μ / 지난 초점선의 수
      pathGains(basis, L, f, P.gain, i * K);
      turnPath(basis, P.gain, i * K, mu);
    }
    P.dir[i * 3] = (vx * ell) / L; P.dir[i * 3 + 1] = (vy * ell) / L; P.dir[i * 3 + 2] = h / L;
  };
  return {
    count, K, notes: [], kind: 'point', images: count,
    evaluate(src, P) {
      q[0] = src[0]; q[1] = src[1];
      embed(q, R, hyp, Y);
      const dot = X[0] * Y[0] + X[1] * Y[1] + sgn * X[3] * Y[3];
      const ch = hyp ? Math.max(1, -dot) : Math.max(-1, Math.min(1, dot));
      const th = hyp ? Math.acosh(ch) : Math.acos(ch);
      const sh = hyp ? Math.sqrt(Math.max(0, ch * ch - 1)) : Math.sqrt(Math.max(0, 1 - ch * ch));
      let vx = 0, vy = 1; // horizontal unit tangent at the listener towards the source / 청자 자리에서 음원을 향하는 수평 단위 접선
      if (sh > 1e-9) {
        const v0 = (Y[0] - ch * X[0]) / sh, v1 = (Y[1] - ch * X[1]) / sh, v3 = (Y[3] - ch * X[3]) / sh;
        vx = F[0] * v0 + F[1] * v1 + sgn * F[3] * v3;
        vy = F[4] * v0 + F[5] * v1 + sgn * F[7] * v3;
      }
      const h = src[2] - lp[2];
      if (hyp) { put(P, 0, R * th, h, vx, vy); return P; }
      for (let k = 0; k < laps; k++) {
        put(P, 2 * k, R * th + k * turn, h, vx, vy);
        put(P, 2 * k + 1, turn - R * th + k * turn, h, -vx, -vy);
      }
      if (!plan) return P;
      // the focus pairs: the uniform form within W of the focus, blended into the two arrivals / 초점 쌍: W 안에서 균일 근사
      const side = focusSide(th), beta = focusWeight(plan, R * side.psi);
      for (let p = 0; p < laps; p++) {
        const off = 2 * laps + p * M;
        const lo = side.odd ? 2 * p : 2 * p + 1, hi = side.odd ? 2 * p + 1 : 2 * p + 2; // earlier and later arrival / 먼저와 나중 도착
        const m = pairFocus(side, p), live = beta > 0 && hi < 2 * laps;
        if (live && beta < 1) for (const i of [lo, hi]) for (let k = 0; k < K; k++) P.gain[i * K + k] *= 1 - beta;
        else if (live) for (const i of [lo, hi]) for (let k = 0; k < K; k++) P.gain[i * K + k] = 0;
        // the earlier arrival comes from (ux, uy); a sub-path at φ from −cos φ·u ± sin φ·u⊥ / 부분 경로의 도착 방향은 초점 둘레로 퍼짐
        const ux = side.odd ? vx : -vx, uy = side.odd ? vy : -vy;
        for (let j = 0; j < M; j++) {
          const i = off + j;
          subPath(plan, m, side.psi, live ? beta : 0, j, sub);
          const s = sub[0], L = Math.max(MIN_DISTANCE, Math.hypot(s, h));
          P.delay[i] = L / c;
          pathGains(basis, L, sub[1], P.gain, i * K, 1);
          turnPath(basis, P.gain, i * K, m - 1, 1);
          const cs = plan.cos[j], sn = plan.sin[j], dx = -cs * ux - sn * uy, dy = -cs * uy + sn * ux;
          P.dir[i * 3] = (dx * s) / L; P.dir[i * 3 + 1] = (dy * s) / L; P.dir[i * 3 + 2] = h / L;
        }
      }
      return P;
    },
    marker(i, P, out) {
      const r = P.delay[i] * c;
      out[0] = lp[0] + P.dir[i * 3] * r; out[1] = lp[1] + P.dir[i * 3 + 1] * r; out[2] = lp[2] + P.dir[i * 3 + 2] * r;
    },
  };
}
