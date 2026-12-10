/**
 * Microphony — ui/light.js
 * A probe light sent out from the listener, to get the feel of a space: a laser (one geodesic, straight ahead) and a
 * flash (a shell spreading in all directions). It is a viewing aid only — nothing here reaches the sound.
 * 공간을 파악하기 위한 탐사광: 청자에서 앞으로 쏘는 레이저(측지선 하나)와 사방으로 퍼지는 빛(껍질). 소리 계산과는 무관.
 *
 * The light follows the geodesics of the world: expMap in a curved geometry; in a flat world a straight line that is
 * folded back into the cell — reflected by walls, carried across by wrap and flip boundaries.
 * Brightness halves every `half` metres travelled; the light is dropped after RANGE halvings.
 */

import { expMap, isCurved } from '../engine/geometry.js';
import { isSheared, makeShape, shapeAxes } from '../engine/world.js';

export const RANGE = 5; // halvings shown: down to 1/32 / 보여 주는 반감 횟수
export const brightness = (s, half) => Math.pow(0.5, s / half);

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

/** point(dir, s): where light sent from `origin` in the unit direction `dir` is after s metres. / 방향 dir로 s미터 간 빛의 위치 */
export function makeTracer(world, origin) {
  const curved = isCurved(world), fold = makeFold(world);
  return {
    curved,
    point(dir, s) {
      if (curved) return expMap(world, origin, dir, s);
      return fold([origin[0] + s * dir[0], origin[1] + s * dir[1], origin[2] + s * dir[2]]);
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
  if (flat) for (let k = 1; k < pts.length; k++) { const p = pts[k - 1], q = pts[k]; if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) > 1.5 * straight(k) + 1e-9) cut[k] = 1; }
  return { pts, cut };
}

/** The laser as far as it is shown: samples every `step` metres. / 레이저: step 미터마다의 표본 */
export function laserPath(world, origin, dir, half) {
  const tr = makeTracer(world, origin);
  const range = RANGE * half, N = Math.min(2400, Math.max(60, Math.ceil(range / 0.1))), step = range / N;
  const pts = [];
  for (let k = 0; k <= N; k++) pts.push(tr.point(dir, k * step));
  return { ...withCuts(pts, !tr.curved, () => step), step, range };
}

/** The flash at radius r: the rings of a globe around the listener. / 반지름 r의 퍼지는 빛: 지구본의 위선과 경선 */
export function flashShell(world, origin, r) {
  const tr = makeTracer(world, origin), lines = [];
  const at = (th, ph) => tr.point([Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)], r);
  for (let j = 1; j < 12; j++) {
    const th = (j * Math.PI) / 12, pts = [];
    for (let k = 0; k <= 96; k++) pts.push(at(th, (k * Math.PI) / 48));
    lines.push(withCuts(pts, !tr.curved, () => 2 * r * Math.sin(th) * Math.sin(Math.PI / 96)));
  }
  for (let k = 0; k < 12; k++) {
    const ph = (k * Math.PI) / 6, pts = [];
    for (let j = 0; j <= 64; j++) pts.push(at((j * Math.PI) / 64, ph));
    lines.push(withCuts(pts, !tr.curved, () => 2 * r * Math.sin(Math.PI / 128)));
  }
  return lines;
}
