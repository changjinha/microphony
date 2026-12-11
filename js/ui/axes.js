/**
 * Microphony — ui/axes.js
 * Which three of a world's axes the viewport shows, when the world has more than three (x y z w v).
 * 세계의 축이 셋보다 많을 때(x y z w v) 뷰포트가 보여 줄 세 축.
 *
 * The picture is a shadow: the three shown coordinates are kept as they are and the others are dropped. Lengths along
 * the shown axes are true; a distance that lies partly along a dropped axis looks shorter than it is. Nothing is
 * rotated or put in perspective along the extra axes — only axis-aligned choices (the 90° cases).
 * 그림자 방식: 고른 세 좌표는 그대로, 나머지는 버림. 보이는 축 방향의 길이는 참이고, 버린 축으로 뻗은 거리는 짧아 보임.
 *
 * Pure functions, no DOM. / DOM을 쓰지 않는 순수 함수.
 */

import { curvedDims, extraDims } from '../core/scene.js';

export const AXIS_NAMES = 'xyzwv';

/** Number of position coordinates the world's sound uses: 3, 4 or 5. Bent paths are three-dimensional; a curved geometry is too, plus its flat axis w if it has one; surface × surface has four (engine/basis.js). / 소리가 쓰는 좌표 수 */
export function axisCount(world) {
  const curved = !!world.geometry && world.geometry.type !== 'euclid';
  const bent = !curved && world.shape?.type === 'free' && !!world.medium?.field && world.medium.field.type !== 'none';
  return bent ? 3 : curved ? curvedDims(world) : 3 + extraDims(world.dimension);
}

/** All choices of three axes out of n, each in ascending order: C(n, 3) of them, x y z first. / n개 중 세 축을 고르는 모든 경우 */
export function axisTriples(n) {
  const out = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) out.push([i, j, k]);
  return out;
}

/** The axes of 0 … n−1 that `shown` leaves out. / 보이지 않는 축 */
export const droppedAxes = (shown, n) => { const out = []; for (let i = 0; i < n; i++) if (!shown.includes(i)) out.push(i); return out; };

/** `shown` if it is a valid choice for n axes, else x y z. / 유효하지 않으면 x y z */
export const validAxes = (shown, n) => (Array.isArray(shown) && shown.length === 3 && shown.every((a, i) => Number.isInteger(a) && a >= 0 && a < n && shown.indexOf(a) === i) ? shown : [0, 1, 2]);

/** The point's three shown coordinates; a coordinate the point does not have counts as 0. / 점의 보이는 세 좌표 (없는 좌표는 0) */
export function displayPoint(p, shown, out = [0, 0, 0]) {
  const a = p[shown[0]] || 0, b = p[shown[1]] || 0, c = p[shown[2]] || 0;
  out[0] = a; out[1] = b; out[2] = c;
  return out;
}

/** 'x y w' for [0, 1, 3]. / 축 이름 */
export const axesLabel = (axes) => axes.map((a) => AXIS_NAMES[a]).join(' ');

/**
 * How far `p` is from `ref` along the dropped axes: the part of their separation the picture does not show.
 *   { dist, sign, parts: [{ axis, delta }] }   sign is that of the largest part (0 when they agree)
 * 버린 축 방향으로 p가 ref에서 떨어진 정도: 그림에 나타나지 않는 거리.
 */
export function droppedOffset(p, ref, dropped) {
  let sum = 0, big = 0;
  const parts = [];
  for (const axis of dropped) {
    const delta = (p[axis] || 0) - (ref[axis] || 0);
    if (Math.abs(delta) < 1e-9) continue;
    parts.push({ axis, delta });
    sum += delta * delta;
    if (Math.abs(delta) > Math.abs(big)) big = delta;
  }
  return { dist: Math.sqrt(sum), sign: Math.sign(big), parts };
}

/** A range for the pad that holds 0, ±1 and every value, with a margin. / 0, ±1과 모든 값을 담는 범위 */
export function padRange(values) {
  let lo = -1, hi = 1;
  for (const v of values) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const m = (hi - lo) * 0.15;
  return [lo - m, hi + m];
}
