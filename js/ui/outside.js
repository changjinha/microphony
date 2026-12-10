/**
 * Microphony — ui/outside.js
 * The view from outside: the world set down as a shape in a larger flat space, and looked at from there.
 * The viewport's ordinary picture draws scene coordinates as they are; here every point is first carried to where it
 * sits on that shape, so that what is closed looks closed and what is curved looks curved.
 * 바깥에서 본 모습: 세계를 더 큰 평평한 공간 속의 모양으로 놓고 거기서 바라봄. 닫힌 것은 닫혀 보이고 휜 것은 휘어 보임.
 *
 *   S³     the sphere of radius R in R⁴, seen along one of its four axes (orthographic). The floor z = 0 is then a
 *          true globe of radius R with the origin on top; points off the floor fall inside it. `turn` rotates the
 *          sphere in the plane (z, fourth axis), which brings other slices to the surface. Exact shape, one axis lost.
 *   H³     the Poincaré ball of radius 2R: all of the space inside a ball, angles true, sizes shrinking to the rim.
 *          (H³ has no closed shape in a flat space to look at; the ball is how it is seen whole.)
 *   S²×R   (x, y) on a globe, the height z as the globe's radius R·e^(z/R): nested shells. Angles true.
 *   H²×R   the Poincaré disc of radius 2R times the height: a solid cylinder.
 *   flat, x and y both wrapping    the floor as a doughnut: x round the hole, y round the tube, z the tube's thickness.
 *          Lengths are not true (a flat torus does not fit in three dimensions), the joins are.
 *   others (Nil, SL₂R~, Sol, the (κ, τ) plane, open or walled flat space)    no such shape: null.
 *
 * outsideMap(world, { turn }) → null | { kind, centre, radius, scale, map(p, out), guides }
 *   map      scene position → point of the picture
 *   scale    length in scene coordinates over which the picture bends: lines are cut finer than this
 *   guides   lines that show the shape: { pts, strong, display } — pts in scene coordinates, or already in the
 *            picture's when display is set
 */

import { latticeVectors, worldAxes } from '../engine/world.js';

const TAU = 2 * Math.PI;

function polar(rMax, rings, spokes, strongEvery = 0) {
  const lines = [];
  for (let j = 1; j <= rings; j++) {
    const r = (rMax * j) / rings, pts = [];
    for (let k = 0; k <= 96; k++) pts.push([r * Math.cos((k * TAU) / 96), r * Math.sin((k * TAU) / 96), 0]);
    lines.push({ pts, strong: strongEvery > 0 && j % strongEvery === 0 });
  }
  for (let k = 0; k < spokes; k++) {
    const c = Math.cos((k * TAU) / spokes), s = Math.sin((k * TAU) / spokes), pts = [];
    for (let j = 0; j <= 48; j++) pts.push([(rMax * j * c) / 48, (rMax * j * s) / 48, 0]);
    lines.push({ pts, strong: k % (spokes / 4) === 0 });
  }
  return lines;
}
const circle = (r, i, j, z = 0) => { const pts = []; for (let k = 0; k <= 96; k++) { const p = [0, 0, z]; p[i] = r * Math.cos((k * TAU) / 96); p[j] = r * Math.sin((k * TAU) / 96); pts.push(p); } return { pts, display: true, strong: true }; };

export function outsideMap(world, { turn = 0 } = {}) {
  const geo = world.geometry || { type: 'euclid' };
  const R = geo.radius;
  if (geo.type === 'sphere') {
    const ca = Math.cos((turn * Math.PI) / 180), sa = Math.sin((turn * Math.PI) / 180);
    return {
      kind: 'sphere', centre: [0, 0, 0], radius: R, scale: R,
      map(p, out) {
        const rho = Math.hypot(p[0], p[1], p[2]), th = rho / R;
        const s = rho > 1e-12 ? (R * Math.sin(th)) / rho : 1;
        out[0] = s * p[0]; out[1] = s * p[1]; out[2] = s * p[2] * sa + R * Math.cos(th) * ca;
        return out;
      },
      guides: polar(Math.PI * R, 6, 12, 3),
    };
  }
  if (geo.type === 'hyperbolic') {
    return {
      kind: 'ball', centre: [0, 0, 0], radius: 2 * R, scale: R,
      map(p, out) {
        const rho = Math.hypot(p[0], p[1], p[2]);
        const s = rho > 1e-12 ? (2 * R * Math.tanh(rho / (2 * R))) / rho : 1;
        out[0] = s * p[0]; out[1] = s * p[1]; out[2] = s * p[2];
        return out;
      },
      guides: [...polar(6 * R, 12, 12, 2), circle(2 * R, 0, 1), circle(2 * R, 0, 2), circle(2 * R, 1, 2)],
    };
  }
  if (geo.type === 's2r') {
    return {
      kind: 'shells', centre: [0, 0, 0], radius: R * 1.6, scale: R,
      map(p, out) {
        const rho = Math.hypot(p[0], p[1]), th = rho / R, r = R * Math.exp(p[2] / R);
        const s = rho > 1e-12 ? (r * Math.sin(th)) / rho : r / R;
        out[0] = s * p[0]; out[1] = s * p[1]; out[2] = r * Math.cos(th);
        return out;
      },
      guides: polar(Math.PI * R, 6, 12, 3),
    };
  }
  if (geo.type === 'h2r') {
    return {
      kind: 'cylinder', centre: [0, 0, 0], radius: 2 * R * 1.2, scale: R,
      map(p, out) {
        const rho = Math.hypot(p[0], p[1]);
        const s = rho > 1e-12 ? (2 * R * Math.tanh(rho / (2 * R))) / rho : 1;
        out[0] = s * p[0]; out[1] = s * p[1]; out[2] = p[2];
        return out;
      },
      guides: [...polar(6 * R, 12, 12, 2), circle(2 * R, 0, 1), circle(2 * R, 0, 1, R), circle(2 * R, 0, 1, -R)],
    };
  }
  if (geo.type !== 'euclid') return null;
  const axes = worldAxes(world);
  if (axes[0] !== 'wrap' || axes[1] !== 'wrap') return null;
  const V = latticeVectors(world.shape);
  const len = (v) => Math.hypot(v[0], v[1], v[2]);
  const tube = len(V[1]) / TAU, major = len(V[0]) / TAU + tube * 1.3;
  const zKind = axes[2];
  const frac = (p) => { const f2 = p[2] / V[2][2], f1 = (p[1] - f2 * V[2][1]) / V[1][1]; return [(p[0] - f1 * V[1][0] - f2 * V[2][0]) / V[0][0], f1, f2]; };
  /** Height as a fraction of the tube's thickness, 0 … 1; it folds the way the z boundary does. / 높이 → 관의 두께 */
  const thick = (f2) => {
    if (zKind === 'open') return 0.5 + 0.5 * Math.tanh(f2);
    if (zKind === 'wrap' || zKind === 'flip') return f2 - Math.floor(f2);
    const m = f2 - 2 * Math.floor(f2 / 2); return m > 1 ? 2 - m : m; // walls mirror / 벽은 되접힘
  };
  const guides = [];
  const line = (at, along, n) => { const pts = []; for (let k = 0; k <= n; k++) { const f = [0, 0, 0]; f[along] = k / n; f[1 - along] = at; pts.push([f[0] * V[0][0] + f[1] * V[1][0], f[1] * V[1][1], 0]); } return pts; };
  for (let k = 0; k < 16; k++) guides.push({ pts: line(k / 16, 1, 48), strong: k % 4 === 0 });
  for (let k = 0; k < 8; k++) guides.push({ pts: line(k / 8, 0, 96), strong: k % 4 === 0 });
  return {
    kind: 'torus', centre: [0, 0, 0], radius: major + tube, scale: Math.min(len(V[0]), len(V[1])) / 3,
    map(p, out) {
      const f = frac(p), th = TAU * f[0], ph = TAU * f[1];
      const r = tube * (0.45 + 0.55 * thick(f[2])), d = major - r * Math.cos(ph); // y = 0 is the inner rim / y = 0이 안쪽 테두리
      out[0] = d * Math.cos(th); out[1] = d * Math.sin(th); out[2] = r * Math.sin(ph);
      return out;
    },
    guides,
  };
}
