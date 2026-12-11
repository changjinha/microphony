/**
 * Microphony — engine/listener.js
 * Listeners for the path engine. world × listener → a path provider:
 *     provider.evaluate(sourcePosition, P) fills, for a FIXED number of paths in a FIXED order,
 *         P.delay[i]        seconds
 *         P.gain[i·K + k]   gain on basis kernel k (engine/basis.js)
 *         P.dir[i·3 …]      arrival direction handed to the translation (world axes; its length may be below 1
 *                           when part of the direction lies along the extra dimensions)
 * The fixed order is what lets a moving source interpolate each path between trajectory samples.
 * 경로 엔진용 청자. 세계 × 청자 → 경로 제공자. 경로의 수와 순서가 고정되어 있어 움직이는 음원에서 경로별 보간이 가능.
 *
 *   point  one path per image source; direction = from the listener towards the image.
 *   wall   the walls of the box are the eardrum: output = area-weighted mean pressure over the wall patches.
 *          One path per (patch, image); direction = from the centre of the box towards the patch ("where on the body").
 *          Absorbing wall (default): only the direct image. Reflective wall: every image (pressure doubling at the
 *          wall comes out by itself: the image across a wall is as far from it as the source).
 */

import { wallReflection } from '../core/media.js';
import { extraDims } from '../core/scene.js';
import { MIN_DISTANCE, pathGains } from './basis.js';
import { isCurved, makeCurvedProvider } from './geometry.js';
import { hasGroup, makeGroupProvider } from './group.js';
import { fieldOf, makeFieldProvider } from './field.js';
import { makeWallsProvider } from './walls.js';
import { makeShape } from './world.js';

export function allocPaths(count, K) {
  return { count, delay: new Float64Array(count), gain: new Float32Array(count * K), dir: new Float32Array(count * 3) };
}

function wallPatches(V, patchSize) {
  // the six faces of the cell on the edge vectors V (a box, or the parallelepiped of a sheared torus) / 칸의 여섯 면
  const list = [];
  const len = V.map((v) => Math.hypot(...v));
  const cross = (p, q) => Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]);
  let total = 0;
  for (let d = 0; d < 3; d++) {
    const e = d === 0 ? 1 : 0, f = d === 2 ? 1 : 2;
    const na = Math.max(1, Math.ceil(len[e] / patchSize)), nb = Math.max(1, Math.ceil(len[f] / patchSize));
    const area = cross(V[e], V[f]) / (na * nb);
    total += 2 * cross(V[e], V[f]);
    for (const at of [0, 1]) for (let ia = 0; ia < na; ia++) for (let ib = 0; ib < nb; ib++) {
      const ua = (ia + 0.5) / na, ub = (ib + 0.5) / nb;
      list.push(at * V[d][0] + ua * V[e][0] + ub * V[f][0], at * V[d][1] + ua * V[e][1] + ub * V[f][1], at * V[d][2] + ua * V[e][2] + ub * V[f][2], area);
    }
  }
  const mid = [0, 1, 2].map((x) => (V[0][x] + V[1][x] + V[2][x]) / 2);
  const n = list.length / 4;
  const pos = new Float32Array(n * 3);
  const weight = new Float32Array(n);
  const dir = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = list[i * 4], y = list[i * 4 + 1], z = list[i * 4 + 2];
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    weight[i] = list[i * 4 + 3] / total;
    const dx = x - mid[0], dy = y - mid[1], dz = z - mid[2];
    const d = Math.hypot(dx, dy, dz) || 1;
    dir[i * 3] = dx / d; dir[i * 3 + 1] = dy / d; dir[i * 3 + 2] = dz / d;
  }
  return { n, pos, weight, dir };
}

/**
 * @param scene      normalised scene
 * @param basis      from buildBasis
 * @param opts.maxDist   metres; images that cannot be closer than this are left out
 * @param opts.maxPaths  upper bound on the number of paths (wall listener coarsens itself to fit)
 */
export function makeProvider(scene, basis, { maxDist = Infinity, maxPaths = 400000 } = {}) {
  const { world, listener } = scene;
  if (hasGroup(world)) return makeGroupProvider(scene, basis, { maxDist, maxPaths }, (open) => makeProvider(open, basis, { maxDist, maxPaths }));
  const field = fieldOf(world);
  if (field) return makeFieldProvider(scene, basis, field, { maxDist });
  if (world.shape.type === 'walls' && !isCurved(world)) return makeWallsProvider(scene, basis, { maxDist, maxPaths });
  if (isCurved(world)) return makeCurvedProvider(scene, basis, { maxDist, maxPaths });
  let shape = world.shape;
  let shapeDef = makeShape(shape);
  const c = basis.c;
  const K = basis.K;
  const betaSoft = shapeDef.walls ? Math.sqrt(1 - world.shape.wallAbsorption) : 1;
  const beta = betaSoft * (wallReflection(world.shape.material, world.medium) ?? 1); // hard walls of a material: × R (core/media.js) / 재질이 있는 단단한 벽
  const nExtra = extraDims(basis.n);
  const lis = shapeDef.wrap(listener.position, true);
  const notes = [];
  const img = new Float64Array(3);
  let cells = shapeDef.cells(maxDist);

  if (listener.type === 'wall') {
    if (shapeDef.axes.includes('open')) throw new Error('wall listener needs a world that is closed on every axis');
    let patchSize = listener.wall.patchSize;
    let patches = wallPatches(shapeDef.vectors, patchSize);
    if (!listener.wall.reflective) cells = Int32Array.of(0, 0, 0);
    while (patches.n * (cells.length / 3) > maxPaths) {
      if (cells.length > 3 && shape.maxOrder > 0) { shape = { ...shape, maxOrder: shape.maxOrder - 1 }; shapeDef = makeShape(shape); cells = shape.maxOrder ? shapeDef.cells(maxDist) : Int32Array.of(0, 0, 0); } else { patchSize *= 1.25; patches = wallPatches(shapeDef.vectors, patchSize); }
    }
    if (shape.maxOrder !== world.shape.maxOrder && listener.wall.reflective) notes.push({ key: 'note.orderReduced', value: shape.maxOrder });
    if (patchSize !== listener.wall.patchSize) notes.push({ key: 'note.patchCoarsened', value: +patchSize.toFixed(3) });
    const nImg = cells.length / 3;
    const count = patches.n * nImg;
    const refl = new Float64Array(nImg);
    for (let m = 0; m < nImg; m++) refl[m] = shapeDef.factor(cells[m * 3], cells[m * 3 + 1], cells[m * 3 + 2], beta, betaSoft);
    return {
      count, K, notes, kind: 'wall', patches: patches.n, images: nImg,
      evaluate(srcIn, P) {
        const src = shapeDef.wrap(srcIn);
        let ext = 0;
        for (let e = 0; e < nExtra; e++) ext += (src[3 + e] - lis[3 + e]) ** 2;
        for (let m = 0; m < nImg; m++) {
          shapeDef.image(src, cells[m * 3], cells[m * 3 + 1], cells[m * 3 + 2], img);
          for (let q = 0; q < patches.n; q++) {
            const i = q * nImg + m;
            const dx = img[0] - patches.pos[q * 3], dy = img[1] - patches.pos[q * 3 + 1], dz = img[2] - patches.pos[q * 3 + 2];
            const r = Math.max(MIN_DISTANCE, Math.sqrt(dx * dx + dy * dy + dz * dz + ext));
            P.delay[i] = r / c;
            pathGains(basis, r, refl[m] * patches.weight[q], P.gain, i * K);
            if (m === 0) { P.dir[i * 3] = patches.dir[q * 3]; P.dir[i * 3 + 1] = patches.dir[q * 3 + 1]; P.dir[i * 3 + 2] = patches.dir[q * 3 + 2]; } else { const o = (q * nImg) * 3; P.dir[i * 3] = P.dir[o]; P.dir[i * 3 + 1] = P.dir[o + 1]; P.dir[i * 3 + 2] = P.dir[o + 2]; }
          }
        }
        return P;
      },
      /** Where path i is drawn on the monitor. / 모니터에 경로 i를 그릴 위치 */
      marker(i, P, out) { const q = Math.floor(i / nImg); out[0] = patches.pos[q * 3]; out[1] = patches.pos[q * 3 + 1]; out[2] = patches.pos[q * 3 + 2]; },
    };
  }

  const count = cells.length / 3;
  const refl = new Float64Array(count);
  for (let m = 0; m < count; m++) refl[m] = shapeDef.factor(cells[m * 3], cells[m * 3 + 1], cells[m * 3 + 2], beta, betaSoft);
  return {
    count, K, notes, kind: 'point', images: count,
    evaluate(srcIn, P) {
      const src = shapeDef.wrap(srcIn);
      let ext = 0;
      for (let e = 0; e < nExtra; e++) ext += (src[3 + e] - lis[3 + e]) ** 2;
      for (let i = 0; i < count; i++) {
        shapeDef.image(src, cells[i * 3], cells[i * 3 + 1], cells[i * 3 + 2], img);
        const dx = img[0] - lis[0], dy = img[1] - lis[1], dz = img[2] - lis[2];
        const r = Math.max(MIN_DISTANCE, Math.sqrt(dx * dx + dy * dy + dz * dz + ext));
        P.delay[i] = r / c;
        pathGains(basis, r, refl[i], P.gain, i * K);
        P.dir[i * 3] = dx / r; P.dir[i * 3 + 1] = dy / r; P.dir[i * 3 + 2] = dz / r;
      }
      return P;
    },
    marker(i, P, out) { const r = P.delay[i] * c; out[0] = lis[0] + P.dir[i * 3] * r; out[1] = lis[1] + P.dir[i * 3 + 1] * r; out[2] = lis[2] + P.dir[i * 3 + 2] * r; },
  };
}
