/**
 * Microphony — ui/light.js
 * A probe light sent out from the listener, to get the feel of a space: a laser (one geodesic, straight ahead) and a
 * flash (a shell spreading in all directions). It is a viewing aid only — nothing here reaches the sound.
 * 공간을 파악하기 위한 탐사광: 청자에서 앞으로 쏘는 레이저(측지선 하나)와 사방으로 퍼지는 빛(껍질). 소리 계산과는 무관.
 *
 * The light follows the geodesics of the world: expMap in a curved geometry; in a flat world a straight line that is
 * folded back into the cell — reflected by walls, carried across by wrap and flip boundaries.
 * Brightness halves every `half` metres travelled; the light is dropped after RANGE halvings.
 *
 * Views / 보기 (js/ui/viewport.js, js/ui/inside.js):
 *   - unfolded view: the straight line is not folded back (`unfold`), so it runs on through the copies of the cell;
 *   - more than three axes (flat worlds of dimension 4, 5): the laser stays in x y z, at the listener's w and v (the
 *     listener's facing has no other component). The true flash is an (n − 1)-sphere; what is drawn is its section by
 *     the three shown axes through the listener — the part of the shell whose dropped coordinates equal the listener's;
 *   - listener's view: the light is seen where it comes back into view — every point of it is asked for its paths to
 *     the eye, as the landmarks are. The flash there is a coarser shell, worked out at a few radii (`FLASH_STEPS`) and
 *     shown at the nearest one already reached; the direct image of the shell is the globe around the eye itself.
 * 펼쳐 보기에서는 접지 않음. 4·5차원에서 레이저는 x y z 안, 퍼지는 빛은 보이는 세 축으로 자른 단면. 청자 시점에서는
 * 빛의 각 점이 눈으로 오는 경로마다 보임 (퍼지는 빛은 몇 개의 반지름에서만 미리 구해 가장 가까운 것을 보임).
 */

import { expMap, isCurved } from '../engine/geometry.js';
import { isSheared, makeShape, shapeAxes } from '../engine/world.js';

export const RANGE = 5; // halvings shown: down to 1/32 / 보여 주는 반감 횟수
export const brightness = (s, half) => Math.pow(0.5, s / half);
export const FLASH_STEPS = 40; // radii at which the listener's view works the flash out / 청자 시점에서 퍼지는 빛을 구하는 반지름 수
const dist = (p, q) => { let s = 0; for (let i = 0; i < p.length; i++) { const d = (q[i] || 0) - p[i]; s += d * d; } return Math.sqrt(s); };

/** Fold a point of unfolded flat space back into the cell of the world. / 펼친 평탄 공간의 점을 칸 안으로 접음 */
export function makeFold(world) {
  if (isCurved(world)) return (q) => q;
  const shape = world.shape;
  if (isSheared(shape)) { const sh = makeShape(shape); return (q) => sh.wrap(q); }
  const axes = shapeAxes(shape), L = shape.size;
  if (axes.every((b) => b === 'open')) return (q) => q;
  const wall = axes.map((b) => b === 'hard' || b === 'soft');
  const flipFrom = [0, 1, 2].map((b) => (axes[(b + 2) % 3] === 'flip' ? (b + 2) % 3 : -1));
  return (q) => {
    const idx = [0, 0, 0], out = [q[0], q[1], q[2]];
    for (let b = 0; b < 3; b++) if (axes[b] !== 'open') idx[b] = Math.floor(q[b] / L[b]);
    for (let b = 0; b < 3; b++) {
      if (axes[b] === 'open' && flipFrom[b] < 0) continue;
      const local = q[b] - idx[b] * L[b];
      const mirrored = (wall[b] && (idx[b] & 1) === 1) !== (flipFrom[b] >= 0 && (idx[flipFrom[b]] & 1) === 1);
      out[b] = mirrored ? L[b] - local : local; // the inverse of makeShape().image / makeShape().image의 역
    }
    return out;
  };
}

/**
 * point(dir, s): where light sent from `origin` in the unit direction `dir` is after s metres. In a flat world origin
 * and dir may have more than three coordinates (x y z w v); only x y z are folded. `unfold`: not folded at all.
 * 방향 dir로 s미터 간 빛의 위치. 평평한 세계에서는 좌표가 셋보다 많을 수 있고 x y z만 접음. unfold면 접지 않음.
 */
export function makeTracer(world, origin, { unfold = false } = {}) {
  const curved = isCurved(world), fold = unfold ? (q) => q : makeFold(world), n = curved ? 3 : origin.length;
  return {
    curved, folds: !curved && !unfold,
    point(dir, s) {
      if (curved) return expMap(world, origin, dir, s);
      const q = fold([origin[0] + s * dir[0], origin[1] + s * dir[1], origin[2] + s * dir[2]]);
      for (let i = 3; i < n; i++) q.push(origin[i] + s * (dir[i] || 0));
      return q;
    },
  };
}

/**
 * Points along a curve of the light, with the places where the drawing must lift the pen: in a flat world where the
 * fold carried the point across the cell (two neighbours end up farther apart than they were before folding).
 * `straight(k)` gives the unfolded distance between samples k − 1 and k.
 */
function withCuts(pts, flat, straight) {
  const cut = new Uint8Array(pts.length);
  if (flat) for (let k = 1; k < pts.length; k++) if (dist(pts[k - 1], pts[k]) > 1.5 * straight(k) + 1e-9) cut[k] = 1;
  return { pts, cut };
}

/** The laser as far as it is shown: samples every `step` metres. / 레이저: step 미터마다의 표본 */
export function laserPath(world, origin, dir, half, opts = {}) {
  const tr = makeTracer(world, origin, opts);
  const range = RANGE * half, N = Math.min(2400, Math.max(60, Math.ceil(range / 0.1))), step = range / N;
  const pts = [];
  for (let k = 0; k <= N; k++) pts.push(tr.point(dir, k * step));
  return { ...withCuts(pts, tr.folds, () => step), step, range };
}

/**
 * The flash at radius r: the rings of a globe around the listener, in the three axes `axes` (x y z unless told).
 * `coarse`: fewer rings and samples (the listener's view asks every point for its paths).
 * 반지름 r의 퍼지는 빛: 지구본의 위선과 경선. axes = 지구본을 놓을 세 축. coarse = 성기게.
 */
export function flashShell(world, origin, r, { axes = [0, 1, 2], unfold = false, coarse = false } = {}) {
  const tr = makeTracer(world, origin, { unfold }), lines = [];
  const nLat = coarse ? 8 : 12, nLon = coarse ? 8 : 12, nRing = coarse ? 48 : 96, nMer = coarse ? 24 : 64;
  const n = tr.curved ? 3 : Math.max(3, origin.length);
  const at = (th, ph) => {
    const d = new Array(n).fill(0);
    d[axes[0]] = Math.sin(th) * Math.cos(ph); d[axes[1]] = Math.sin(th) * Math.sin(ph); d[axes[2]] = Math.cos(th);
    return tr.point(d, r);
  };
  for (let j = 1; j < nLat; j++) {
    const th = (j * Math.PI) / nLat, pts = [];
    for (let k = 0; k <= nRing; k++) pts.push(at(th, (2 * k * Math.PI) / nRing));
    lines.push(withCuts(pts, tr.folds, () => 2 * r * Math.sin(th) * Math.sin(Math.PI / nRing)));
  }
  for (let k = 0; k < nLon; k++) {
    const ph = (2 * k * Math.PI) / nLon, pts = [];
    for (let j = 0; j <= nMer; j++) pts.push(at((j * Math.PI) / nMer, ph));
    lines.push(withCuts(pts, tr.folds, () => 2 * r * Math.sin(Math.PI / (2 * nMer))));
  }
  return lines;
}
