/**
 * Microphony — engine/group.js
 * A shape given as a list of generators: rigid motions of the space that are declared to "change nothing".
 * 생성원 목록으로 주는 모양: "해도 아무것도 달라지지 않는다"고 선언한, 공간의 강체 운동들.
 *
 * The world is the open space (E³, S³ or H³) with every point identified with all its images under the group the
 * generators generate. For the sound that means: a source is heard once for every group element g, from where
 * g·source lies. So the whole job is to list the group elements whose images can be near enough, and to hand each
 * image to the open-space solution. Walls are the special case of a mirror among the generators.
 *
 * A generator is { move: [x, y, z], axis: [x, y, z], turn: degrees, mirror: 'none' | 'x' | 'y' | 'z' } and means, in
 * this order: mirror the coordinate through the origin; turn about the axis through the origin (axis left at zero:
 * about the move direction, a screw); slide along the straight line from the origin in the direction `move`, as far
 * as its length. In S³ and H³ "slide" is the rotation, or boost, that carries the origin along that geodesic.
 * 생성원 = 거울(원점 기준) → 축 둘레 회전 → move 방향 측지선을 따라 그 길이만큼 미끄러짐. 축이 0이면 나사 운동.
 *
 * Elements are 4×4 matrices acting on (x, y, z, 1) in E³ and on the embedding coordinates of engine/geometry.js in
 * S³ (rotations of R⁴) and H³ (Lorentz transformations).
 *
 * Not every list is allowed: the group must be discrete. That cannot be decided in general by a finite search, so
 * the test here is a search: among the elements that stay near the identity, one that moves things by less than
 * 5 % of the smallest generator counts as "not discrete". It can miss a bad list and it refuses very finely wound
 * good ones.
 */

import { distance, embed, unembed } from './geometry.js';
import { allocPaths } from './listener.js';

const I4 = () => Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
function mul(A, B) {
  const C = new Float64Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) C[r * 4 + c] = A[r * 4] * B[c] + A[r * 4 + 1] * B[4 + c] + A[r * 4 + 2] * B[8 + c] + A[r * 4 + 3] * B[12 + c];
  return C;
}
const apply = (M, X, Y) => { for (let r = 0; r < 4; r++) Y[r] = M[r * 4] * X[0] + M[r * 4 + 1] * X[1] + M[r * 4 + 2] * X[2] + M[r * 4 + 3] * X[3]; return Y; };

/** 0: flat, 1: sphere, −1: hyperbolic; null where generator lists are not available. / 생성원 목록을 쓸 수 있는 기하 */
export function groupKind(world) {
  const t = world.geometry?.type || 'euclid';
  return t === 'euclid' ? 0 : t === 'sphere' ? 1 : t === 'hyperbolic' ? -1 : null;
}
export const hasGroup = (world) => world.shape?.type === 'group' && groupKind(world) !== null;

function slide(kind, R, v, sign) {
  const M = I4(), d = Math.hypot(v[0], v[1], v[2]);
  if (d < 1e-12) return M;
  if (kind === 0) { for (let a = 0; a < 3; a++) M[a * 4 + 3] = sign * v[a]; return M; }
  const u = [v[0] / d, v[1] / d, v[2] / d], th = (sign * d) / R;
  const c = kind > 0 ? Math.cos(th) : Math.cosh(th), s = kind > 0 ? Math.sin(th) : Math.sinh(th);
  for (let a = 0; a < 3; a++) {
    for (let b = 0; b < 3; b++) M[a * 4 + b] += (c - 1) * u[a] * u[b];
    M[a * 4 + 3] = s * u[a]; M[12 + a] = kind > 0 ? -s * u[a] : s * u[a];
  }
  M[15] = c;
  return M;
}
function turn(axis, deg) {
  const M = I4(), n = Math.hypot(axis[0], axis[1], axis[2]);
  if (n < 1e-12 || !deg) return M;
  const u = [axis[0] / n, axis[1] / n, axis[2] / n], a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const x = [[0, -u[2], u[1]], [u[2], 0, -u[0]], [-u[1], u[0], 0]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i * 4 + j] = c * (i === j ? 1 : 0) + (1 - c) * u[i] * u[j] + s * x[i][j];
  return M;
}
function mirror(which) {
  const M = I4(), a = ['x', 'y', 'z'].indexOf(which);
  if (a >= 0) M[a * 5] = -1;
  return M;
}
/** The matrix of a generator and of its inverse. / 생성원과 그 역원의 행렬 */
export function generatorMatrices(world, gen) {
  const kind = groupKind(world), R = world.geometry?.radius || 1;
  const axis = Math.hypot(...gen.axis) > 1e-12 ? gen.axis : gen.move;
  return [
    mul(slide(kind, R, gen.move, 1), mul(turn(axis, gen.turn), mirror(gen.mirror))),
    mul(mirror(gen.mirror), mul(turn(axis, -gen.turn), slide(kind, R, gen.move, -1))),
  ];
}

const toX = (kind, R, p, X) => { if (kind === 0) { X[0] = p[0]; X[1] = p[1]; X[2] = p[2]; X[3] = 1; return X; } return embed(p, R, kind < 0, X); };
function gap(kind, R, X, Y) {
  if (kind === 0) return Math.hypot(X[0] - Y[0], X[1] - Y[1], X[2] - Y[2]);
  const dot = X[0] * Y[0] + X[1] * Y[1] + X[2] * Y[2] + kind * X[3] * Y[3];
  return R * (kind > 0 ? Math.acos(Math.max(-1, Math.min(1, dot))) : Math.acosh(Math.max(1, -dot)));
}
const keys = (M) => { let a = '', b = ''; for (let i = 0; i < 16; i++) { a += Math.round(M[i] * 1e5) + ','; b += Math.round(M[i] * 1e5 + 0.5) + ','; } return [a, b]; };

/**
 * The elements of the group, shortest words first, that move `centre` by at most `reach`, in words of at most
 * `depth` generators, at most `cap` of them.
 * → { elements, closed (the whole group was listed: it is finite), truncated (the cap cut the list short),
 *     (a list that merely stops at `depth` is neither closed nor truncated)
 *     discrete, finest (smallest movement found among elements near the identity, as a fraction of the smallest generator) }
 */
export function enumerateGroup(world, { centre = [0, 0, 0], reach = Infinity, depth = 8, cap = 4000 } = {}) {
  const kind = groupKind(world), R = world.geometry?.radius || 1;
  const gens = [];
  const probes = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]].map((p) => toX(kind, R, p, new Float64Array(4)));
  const Y = new Float64Array(4);
  const size = (M) => { let m = 0; for (const X of probes) m = Math.max(m, gap(kind, R, X, apply(M, X, Y))); return m; };
  let small = Infinity, big = 0;
  for (const g of world.shape.generators || []) {
    const [M, Mi] = generatorMatrices(world, g), s = size(M);
    if (s < 1e-9) continue; // the identity generates nothing / 항등원은 버림
    gens.push(M, Mi); small = Math.min(small, s); big = Math.max(big, s);
  }
  const search = (keep, maxDepth, maxCount, each) => {
    const seen = new Set(keys(I4())), list = [I4()];
    let frontier = [list[0]], cut = false;
    for (let d = 0; d < maxDepth && frontier.length; d++) {
      const next = [];
      for (const A of frontier) for (const G of gens) {
        const B = mul(G, A), [k1, k2] = keys(B);
        if (seen.has(k1) || seen.has(k2)) continue;
        seen.add(k1); seen.add(k2);
        if (!keep(B)) { cut = true; continue; }
        if (list.length >= maxCount) return { list, cut: true, open: true, full: true };
        list.push(B); next.push(B);
        if (each) each(B);
      }
      frontier = next;
    }
    return { list, cut, open: frontier.length > 0 };
  };
  // discreteness: look at everything that stays near the identity / 이산성: 항등원 가까이에 머무는 원소들을 살핌
  let finest = Infinity;
  if (gens.length) search((B) => size(B) <= 2 * big + 2, 64, 3000, (B) => { finest = Math.min(finest, size(B) / small); });
  const discrete = !(finest < 0.05);
  const C = toX(kind, R, centre, new Float64Array(4));
  const far = (B) => gap(kind, R, C, apply(B, C, Y)) <= reach;
  const res = gens.length ? search(far, kind > 0 ? 64 : depth, cap) : { list: [I4()], cut: false, open: false };
  return { elements: res.list, closed: !res.cut && !res.open, truncated: !!res.full, discrete, finest };
}

/** Point listener in the space folded up by the generators. `inner(scene)` builds the open-space provider. / 생성원으로 접은 공간의 점 청자 */
export function makeGroupProvider(scene, basis, { maxDist = Infinity, maxPaths = 400000 } = {}, inner) {
  const { world, listener } = scene;
  if (listener.type !== 'point') throw new Error('a generator list has no flat walls to listen with: use the point listener');
  const kind = groupKind(world), R = world.geometry?.radius || 1;
  const open = inner({ ...scene, world: { ...world, shape: { ...world.shape, type: 'free' } } });
  // images are listed by how far they move the listener; a source can be this much nearer / 음원이 청자에서 떨어진 만큼 여유를 둠
  let slack = 10; // at least 10 m, for sources that are not in the scene's list (previews, checks) / 장면 목록에 없는 음원을 위해 최소 10 m
  for (const s of scene.sources || []) for (const p of [s.position, s.motion?.to]) if (p) slack = Math.max(slack, distance(world, listener.position, p) + 1);
  const cap = Math.max(1, Math.min(20000, Math.floor(maxPaths / open.count)));
  const grp = enumerateGroup(world, { centre: listener.position, reach: kind > 0 ? Infinity : (Number.isFinite(maxDist) ? maxDist : 100) + slack, depth: world.shape.maxOrder, cap });
  if (!grp.discrete) throw new Error(`the generators do not give a discrete group: some combination moves things by only ${(grp.finest * 100).toFixed(1)} % of the smallest generator`);
  const els = grp.elements, n = els.length, m = open.count, K = basis.K;
  const notes = [...(open.notes || [])];
  if (grp.truncated) notes.push({ key: 'note.groupTruncated', value: n });
  const Q = allocPaths(m, K);
  const X = new Float64Array(4), Y = new Float64Array(4);
  let img = null;
  const c = basis.c, lp = listener.position;
  return {
    count: n * m, K, notes, kind: 'point', images: n * m, group: grp,
    evaluate(src, P) {
      if (!img || img.length !== src.length) img = new Float64Array(src.length);
      img.set(src);
      toX(kind, R, src, X);
      for (let e = 0; e < n; e++) {
        apply(els[e], X, Y);
        if (kind === 0) { img[0] = Y[0]; img[1] = Y[1]; img[2] = Y[2]; } else { const q = unembed(Y, R, kind < 0); img[0] = q[0]; img[1] = q[1]; img[2] = q[2]; }
        open.evaluate(img, Q);
        const o = e * m;
        P.delay.set(Q.delay, o); P.gain.set(Q.gain, o * K); P.dir.set(Q.dir, o * 3);
      }
      return P;
    },
    marker(i, P, out) {
      const r = P.delay[i] * c;
      out[0] = lp[0] + P.dir[i * 3] * r; out[1] = lp[1] + P.dir[i * 3 + 1] * r; out[2] = lp[2] + P.dir[i * 3 + 2] * r;
    },
  };
}

const gen = (move, turnDeg = 0, mir = 'none', axis = [0, 0, 0]) => ({ move, axis, turn: turnDeg, mirror: mir });
/** Ready-made lists for the world's geometry, sized by its radius or by shape.size. / 기하별 사전 설정 */
export function groupPresets(world) {
  const kind = groupKind(world), R = world.geometry?.radius || 1, [a, b, c] = world.shape.size;
  if (kind === 0) return {
    torus: [gen([a, 0, 0]), gen([0, b, 0]), gen([0, 0, c])],
    halfTurn: [gen([a, 0, 0]), gen([0, b, 0]), gen([0, 0, c], 180)],
    quarterTurn: [gen([a, 0, 0]), gen([0, a, 0]), gen([0, 0, c], 90)],
    klein: [gen([a, 0, 0]), gen([0, b, 0], 0, 'x'), gen([0, 0, c])],
    room: [gen([0, 0, 0], 0, 'x'), gen([2 * a, 0, 0], 0, 'x'), gen([0, 0, 0], 0, 'y'), gen([0, 2 * b, 0], 0, 'y'), gen([0, 0, 0], 0, 'z'), gen([0, 0, 2 * c], 0, 'z')],
  };
  const r3 = (v) => +v.toFixed(9);
  if (kind > 0) {
    const phi = (1 + Math.sqrt(5)) / 2, n = Math.hypot(1, phi), d = (Math.PI * R) / 5;
    return {
      projective: [gen([0, 0, r3(Math.PI * R)], 180)],
      lens52: [gen([0, 0, r3((2 * Math.PI * R) / 5)], 144)],
      quaternion: [gen([r3((Math.PI * R) / 2), 0, 0], 90), gen([0, r3((Math.PI * R) / 2), 0], 90)],
      poincare: [gen([0, r3(d / n), r3((d * phi) / n)], 36), gen([0, r3(-d / n), r3((d * phi) / n)], 36)],
    };
  }
  return { screw: [gen([0, 0, r3(R)], 0)], screwTurn: [gen([0, 0, r3(R)], 90)] };
}
