/**
 * Microphony — ui/lattice.js
 * The space lattice: a picture of the world itself, apart from any sound path. From a centre point, the points
 * centre + step·(i, j, k) of flat space are carried into the world along geodesics — the point for (i, j, k) is where a
 * geodesic leaving the centre in the direction (i, j, k) arrives after the length step·|(i, j, k)| (the exponential
 * map, "normal coordinates"). The lattice lines are the straight lines of that flat lattice carried the same way.
 * 공간 격자: 소리 경로와 무관한 세계 자체의 그림. 중심에서 평탄 격자점 step·(i, j, k)의 방향으로 그 길이만큼 측지선을 따라
 * 간 자리에 점을 놓는다 (지수 사상, 정규 좌표). 격자선도 같은 방식으로 옮긴 평탄 격자의 직선.
 *
 * What it gets right / 맞는 것: in flat space it is exactly the coordinate lattice; the spokes through the centre are
 * true geodesics; S³ draws the lattice together towards the opposite point, H³ spreads it, Nil and SL₂R~ twist it.
 * What it does not / 아닌 것: the lines that miss the centre are images of straight lines, not geodesics of the world,
 * and the spacing of neighbouring points is not their distance in the world. On S³ and S²×R the lattice stops at πR
 * from the centre (beyond it the map folds back over itself).
 * 중심을 지나지 않는 선은 측지선이 아니고, 이웃 점 간격은 실제 거리와 다르다. S³, S²×R에서는 πR에서 멈춤 (넘으면 겹침).
 */

import { expMap } from '../engine/geometry.js';

const SUB = 4; // pieces per lattice edge / 격자 한 변을 나누는 조각 수

/**
 * @param {object} world  scene.world
 * @param {number[]} centre  x y z of the centre / 중심
 * @param {number} step  lattice spacing in metres / 격자 간격
 * @param {number} half  points from the centre along each axis / 각 축 방향 점 개수
 * @returns {{ pts: {p: number[], r: number}[], lines: number[][][] }} points (with their distance from the centre in
 *   steps) and lines (each a polyline in chart coordinates) / 점(중심에서의 거리)과 선
 */
export function spaceLattice(world, centre, step, half) {
  const geo = world.geometry || { type: 'euclid' };
  const fold = geo.type === 'sphere' ? Math.PI * geo.radius : Infinity;
  const foldH = geo.type === 's2r' ? Math.PI * geo.radius : Infinity; // S²×R folds only across the sphere / 구 방향만 겹침
  const origin = [centre[0], centre[1], centre[2], 0, 0];
  const inside = (u) => Math.hypot(u[0], u[1], u[2]) * step <= fold * 0.999 && Math.hypot(u[0], u[1]) * step <= foldH * 0.999;
  const at = (u) => {
    const L = Math.hypot(u[0], u[1], u[2]) * step;
    if (!(L > 1e-12)) return [centre[0], centre[1], centre[2]];
    const s = step / L;
    return expMap(world, origin, [u[0] * s, u[1] * s, u[2] * s], L, [0, 0, 0]);
  };
  const pts = [], lines = [];
  for (let i = -half; i <= half; i++) for (let j = -half; j <= half; j++) for (let k = -half; k <= half; k++) {
    const u = [i, j, k];
    if (!inside(u)) continue;
    pts.push({ p: at(u), r: Math.hypot(i, j, k) });
    for (let ax = 0; ax < 3; ax++) { // the edge to the next point along each axis / 각 축의 다음 점까지의 변
      if (u[ax] === half) continue;
      const v = u.slice(); v[ax] += 1;
      if (!inside(v)) continue;
      const line = [];
      for (let s = 0; s <= SUB; s++) { const w = u.slice(); w[ax] += s / SUB; line.push(at(w)); }
      line.r = Math.hypot(u[0] + (ax === 0 ? 0.5 : 0), u[1] + (ax === 1 ? 0.5 : 0), u[2] + (ax === 2 ? 0.5 : 0));
      lines.push(line);
    }
  }
  return { pts, lines };
}
