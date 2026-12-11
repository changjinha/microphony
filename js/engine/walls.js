/**
 * Microphony — engine/walls.js
 * Walls as a list of flat polygons anywhere in flat space: rooms that are not boxes, and free-standing screens.
 * 평평한 다각형들의 목록으로 주는 벽: 상자가 아닌 방, 따로 서 있는 가림판.
 *
 * Mirror images, with the test the box never needed: is the reflection really there? A path that bounces off the
 * walls f₁, f₂, …, f_k (counted from the listener's end) is the straight line from the source to the listener
 * mirrored in f₁, then f₂, … It exists only if
 *   – that line, folded back, meets each wall inside its polygon, in the right order, and
 *   – no wall stands in the way of any of its legs (the direct sound included).
 * The listener does not move, so its mirror images are found once; each one is a path slot that is switched on and
 * off as the source moves.
 * 청자의 거울상을 한 번 구해 두고, 음원 위치마다 그 반사가 실제로 있는지(다각형 안에서 맞는지, 가리는 벽이 없는지) 검사.
 *
 * Walls have two faces and no thickness. What is left out: sound bending round edges (diffraction). A source that
 * goes behind a screen is cut off at once, where real sound fades and keeps its low notes.
 * 빠진 것: 모서리를 돌아 들어가는 소리(회절). 가림판 뒤로 가면 소리가 단번에 끊김.
 */

import { wallReflection } from '../core/media.js';
import { extraDims } from '../core/scene.js';
import { MIN_DISTANCE, pathGains } from './basis.js';

/** Plane, outline in two coordinates, and reflection factor of each wall. / 벽마다 평면, 2차원 윤곽, 반사 계수 */
export function prepareWalls(shape, medium) {
  const out = [];
  for (const w of shape.walls || []) {
    const pts = w.points;
    if (!pts || pts.length < 3) continue;
    // Newell's normal and the centroid: the plane that fits the corners best / 꼭짓점에 가장 잘 맞는 평면
    const n = [0, 0, 0], c = [0, 0, 0];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1]);
      for (let a = 0; a < 3; a++) c[a] += p[a] / pts.length;
    }
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-12) continue;
    for (let a = 0; a < 3; a++) n[a] /= len;
    const drop = Math.abs(n[0]) > Math.abs(n[1]) ? (Math.abs(n[0]) > Math.abs(n[2]) ? 0 : 2) : Math.abs(n[1]) > Math.abs(n[2]) ? 1 : 2;
    const u = (drop + 1) % 3, v = (drop + 2) % 3;
    const absorption = Number.isFinite(w.absorption) ? w.absorption : shape.wallAbsorption;
    out.push({
      n, d: n[0] * c[0] + n[1] * c[1] + n[2] * c[2], u, v, pts,
      poly: Float64Array.from(pts.flatMap((p) => [p[u], p[v]])),
      // soft: the ideal inverting wall; otherwise × R of the wall's material when it has one (core/media.js) / 재질이 있으면 임피던스 반사 계수를 곱함
      factor: (w.soft ? -1 : (medium && wallReflection(w.material ?? shape.material, medium)) ?? 1) * Math.sqrt(1 - Math.min(1, Math.max(0, absorption))),
    });
  }
  return out;
}

function inside(w, x, y) {
  const p = w.poly;
  let hit = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if ((p[i + 1] > y) !== (p[j + 1] > y) && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) hit = !hit;
  }
  return hit;
}
const side = (w, p) => w.n[0] * p[0] + w.n[1] * p[1] + w.n[2] * p[2] - w.d;
const EDGE = 1e-9;
/** Does any wall other than `skipA`, `skipB` cut the segment a → b? / a → b 사이를 가로막는 벽이 있는가 */
function blocked(walls, a, b, skipA, skipB) {
  const h = [0, 0, 0];
  for (let f = 0; f < walls.length; f++) {
    if (f === skipA || f === skipB) continue;
    const w = walls[f], sa = side(w, a), sb = side(w, b);
    if ((sa > EDGE) === (sb > EDGE) || Math.abs(sa) <= EDGE || Math.abs(sb) <= EDGE) continue;
    const t = sa / (sa - sb);
    for (let x = 0; x < 3; x++) h[x] = a[x] + t * (b[x] - a[x]);
    if (inside(w, h[w.u], h[w.v])) return true;
  }
  return false;
}

/** Point listener among polygon walls. / 다각형 벽 사이의 점 청자 */
export function makeWallsProvider(scene, basis, { maxDist = Infinity, maxPaths = 400000 } = {}) {
  const { world, listener } = scene;
  if (listener.type !== 'point') throw new Error('polygon walls: use the point listener');
  const walls = prepareWalls(world.shape, world.medium);
  const c = basis.c, K = basis.K, nExtra = extraDims(basis.n);
  const lis = listener.position;
  const cap = Math.min(maxPaths, 60000);
  const notes = [];
  // the tree of mirror images of the listener, shortest sequences first / 청자의 거울상들, 짧은 순서열부터
  const face = [-1], parent = [-1], factor = [1], img = [lis[0], lis[1], lis[2]];
  let from = 0, full = false;
  for (let order = 1; order <= world.shape.maxOrder && !full; order++) {
    const to = face.length;
    for (let i = from; i < to && !full; i++) {
      const p = [img[i * 3], img[i * 3 + 1], img[i * 3 + 2]];
      const last = face[i] >= 0 ? walls[face[i]] : null, lastSide = last ? side(last, p) : 0;
      for (let f = 0; f < walls.length; f++) {
        if (f === face[i]) continue;
        const w = walls[f], s = side(w, p);
        if (Math.abs(s) < EDGE || Math.abs(s) > maxDist) continue; // the path is at least as long as the image is far from the wall / 경로는 거울상과 벽 사이 거리보다 짧을 수 없음
        // the sound comes off the last wall on the side away from this image: the next wall must reach into that side
        // 마지막 벽에서 튕긴 소리는 이 거울상의 반대쪽으로 가므로, 다음 벽이 그쪽에 걸쳐 있어야 함
        if (last && !w.pts.some((q) => side(last, q) * lastSide < -EDGE)) continue;
        if (face.length >= cap) { full = true; break; }
        face.push(f); parent.push(i); factor.push(factor[i] * w.factor);
        img.push(p[0] - 2 * s * w.n[0], p[1] - 2 * s * w.n[1], p[2] - 2 * s * w.n[2]);
      }
    }
    from = to;
  }
  if (full) notes.push({ key: 'note.wallsTruncated', value: face.length });
  const count = face.length;
  const q = [0, 0, 0], h = [0, 0, 0], L = [lis[0], lis[1], lis[2]];
  return {
    count, K, notes, kind: 'point', images: count,
    evaluate(src, P) {
      let ext = 0;
      for (let e = 0; e < nExtra; e++) ext += (src[3 + e] - lis[3 + e]) ** 2;
      for (let i = 0; i < count; i++) {
        const ix = img[i * 3], iy = img[i * 3 + 1], iz = img[i * 3 + 2];
        const r = Math.max(MIN_DISTANCE, Math.sqrt((src[0] - ix) ** 2 + (src[1] - iy) ** 2 + (src[2] - iz) ** 2 + ext));
        P.delay[i] = r / c;
        // fold the line back from the source: wall by wall towards the listener / 음원에서부터 벽마다 접어 청자 쪽으로
        q[0] = src[0]; q[1] = src[1]; q[2] = src[2];
        let ok = true, prev = -1;
        for (let n = i; ok && face[n] >= 0; n = parent[n]) {
          const w = walls[face[n]], t0 = [img[n * 3], img[n * 3 + 1], img[n * 3 + 2]];
          const sa = side(w, q), sb = side(w, t0);
          if ((sa > 0) === (sb > 0) || Math.abs(sa) <= EDGE) { ok = false; break; }
          const t = sa / (sa - sb);
          for (let x = 0; x < 3; x++) h[x] = q[x] + t * (t0[x] - q[x]);
          if (!inside(w, h[w.u], h[w.v]) || blocked(walls, q, h, prev, face[n])) { ok = false; break; }
          q[0] = h[0]; q[1] = h[1]; q[2] = h[2]; prev = face[n];
        }
        if (ok && blocked(walls, q, L, prev, -1)) ok = false;
        if (!ok) { for (let k = 0; k < K; k++) P.gain[i * K + k] = 0; P.dir[i * 3] = 0; P.dir[i * 3 + 1] = 1; P.dir[i * 3 + 2] = 0; continue; }
        pathGains(basis, r, factor[i], P.gain, i * K);
        // it arrives from the last point it touched (the source itself for the direct sound) / 마지막으로 닿은 점에서 옴
        const dx = q[0] - L[0], dy = q[1] - L[1], dz = q[2] - L[2], dn = Math.hypot(dx, dy, dz) || 1;
        P.dir[i * 3] = dx / dn; P.dir[i * 3 + 1] = dy / dn; P.dir[i * 3 + 2] = dz / dn;
      }
      return P;
    },
    marker(i, P, out) { const r = P.delay[i] * c; out[0] = lis[0] + P.dir[i * 3] * r; out[1] = lis[1] + P.dir[i * 3 + 1] * r; out[2] = lis[2] + P.dir[i * 3 + 2] * r; },
  };
}

const wall = (...points) => ({ points });
/** Walls of a room with the floor plan `plan` (corners [x, y] in order) and the height h, floor and ceiling included. / 평면도를 높이 h로 세운 방 */
export function extrude(plan, h, { floor = true, ceiling = true } = {}) {
  const out = plan.map((p, i) => { const q = plan[(i + 1) % plan.length]; return wall([p[0], p[1], 0], [q[0], q[1], 0], [q[0], q[1], h], [p[0], p[1], h]); });
  if (floor) out.push(wall(...plan.map((p) => [p[0], p[1], 0])));
  if (ceiling) out.push(wall(...plan.map((p) => [p[0], p[1], h])));
  return out;
}
/** Ready-made wall lists sized by shape.size = [a, b, c]. / 사전 설정 */
export function wallPresets(shape) {
  const [a, b, c] = shape.size, r = (v) => +v.toFixed(6);
  const ring = (n) => Array.from({ length: n }, (_, i) => [r(a / 2 + (a / 2) * Math.cos((2 * Math.PI * i) / n)), r(b / 2 + (b / 2) * Math.sin((2 * Math.PI * i) / n))]);
  return {
    box: extrude([[0, 0], [a, 0], [a, b], [0, b]], c),
    lRoom: extrude([[0, 0], [a, 0], [a, r(b / 2)], [r(a / 2), r(b / 2)], [r(a / 2), b], [0, b]], c),
    triangle: extrude([[0, 0], [a, 0], [0, b]], c),
    hexagon: extrude(ring(6), c),
    screen: [...extrude([[0, 0], [a, 0], [a, b], [0, b]], c), wall([r(a / 2), r(b * 0.25), 0], [r(a / 2), r(b * 0.75), 0], [r(a / 2), r(b * 0.75), r(c * 0.8)], [r(a / 2), r(b * 0.25), r(c * 0.8)])],
    panel: [wall([0, r(-b / 2), 0], [0, r(b / 2), 0], [0, r(b / 2), c], [0, r(-b / 2), c])],
    // a pool: concrete sides and floor, and the top is the surface — air above (in water it inverts; in air it is no wall at all) / 수영장: 윗면은 수면
    pool: extrude([[0, 0], [a, 0], [a, b], [0, b]], c).map((w, i) => ({ ...w, material: i === 5 ? 'air' : 'concrete' })),
    corner: [wall([0, 0, 0], [a, 0, 0], [a, 0, c], [0, 0, c]), wall([0, 0, 0], [0, b, 0], [0, b, c], [0, 0, c]), wall([0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0])],
  };
}
