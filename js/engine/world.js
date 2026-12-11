/**
 * Microphony — engine/world.js
 * World shapes for the path engine: how a box [0, L]³ is closed. A shape turns one source position into a fixed,
 * indexed set of copies ("images"), one per cell (i, j, k) of the tiling it generates.
 * 경로 엔진용 세계 모양: 상자 [0, L]³를 어떻게 닫는가. 모양은 음원 위치 하나를 칸 (i, j, k)마다 하나씩인 복제 집합으로 바꿈.
 *
 * Every axis has its own boundary / 축마다 경계를 따로 고름:
 *   hard   two reflecting walls. The copy in cell i is mirrored when i is odd; |i| reflections, each × √(1 − α).
 *   soft   two pressure-release walls (like a water surface): the same, and the sign flips at every reflection.
 *   With a wall material (shape.material, core/media.js) a hard wall's factor is R·√(1 − α), R from the impedances —
 *   negative when the wall is lighter than the medium. Soft walls stay the ideal −√(1 − α).
 *   벽 재질이 있으면 단단한 벽의 계수는 R·√(1 − α) (R은 임피던스에서, 벽이 매질보다 가벼우면 음수). 부드러운 벽은 그대로.
 *   wrap   the two faces are glued: copies at i·L, no reflection, no flip.
 *   flip   glued with a mirror: crossing the face mirrors the NEXT axis (x → y, y → z, z → x) about the middle of
 *          the box. One flip axis with the next axis wrapped is the Klein bottle × a line or circle.
 *   open   no boundary: the space goes on for ever along this axis.
 * Named shapes: free = open × 3, room = hard × 3, torus = wrap × 3, custom = shape.axes.
 *
 * The torus need not be a box: its cell is the parallelepiped on three lattice vectors, given by the three edge
 * lengths (shape.size) and the three angles between them (shape.angles = [yz, xz, xy] in degrees, 90 = box) — the
 * six numbers that describe every flat 3-torus. v₁ lies along x, v₂ in the x–y plane. Copies sit at
 * s + i·v₁ + j·v₂ + k·v₃. 토러스의 칸은 세 격자 벡터가 만드는 평행육면체: 변의 길이 셋과 사잇각 셋.
 *
 * Why one formula serves all of them: the copy in cell (i, j, k) sits at  idx·L + (mirrored ? L − s : s)  on each
 * axis, mirrored when (own axis is a wall and its index is odd) XOR (the previous axis is a flip and its index is
 * odd). That set is carried into itself by every generator of the group, so it is the orbit of the source.
 * 곡면 벽이나 그린 모양처럼 복제로 쓸 수 없는 모양은 같은 경로 배열을 내는 광선 추적기가 필요 (나중 단계).
 */

export const BOUNDARIES = ['hard', 'soft', 'wrap', 'flip', 'open'];

export function shapeAxes(shape) {
  if (shape.type === 'room') return ['hard', 'hard', 'hard'];
  if (shape.type === 'torus') return ['wrap', 'wrap', 'wrap'];
  if (shape.type === 'custom') return [0, 1, 2].map((a) => (BOUNDARIES.includes(shape.axes?.[a]) ? shape.axes[a] : 'hard'));
  return ['open', 'open', 'open'];
}

const DEG = Math.PI / 180;
export const isSheared = (shape) => shape.type === 'torus' && Array.isArray(shape.angles) && shape.angles.some((a) => Math.abs(a - 90) > 1e-9);
/** True when three angles (degrees) between the edges can be the angles of a parallelepiped. / 세 사잇각이 평행육면체를 이룰 수 있는가 */
export function anglesValid(angles) {
  const [ca, cb, cg] = angles.map((a) => Math.cos(a * DEG));
  return 1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg > 1e-3;
}
/** The three edge vectors of the cell (rows). A box unless the shape is a sheared torus. / 칸의 세 변 벡터 */
export function latticeVectors(shape) {
  const [a, b, c] = shape.size;
  if (!isSheared(shape)) return [[a, 0, 0], [0, b, 0], [0, 0, c]];
  const [ca, cb, cg] = shape.angles.map((x) => Math.cos(x * DEG));
  const sg = Math.sqrt(1 - cg * cg);
  const y3 = (ca - cb * cg) / sg;
  return [[a, 0, 0], [b * cg, b * sg, 0], [c * cb, c * y3, c * Math.sqrt(Math.max(0, 1 - cb * cb - y3 * y3))]];
}

function makeLattice(shape) {
  const V = latticeVectors(shape);
  const det = V[0][0] * V[1][1] * V[2][2]; // lower-triangular / 아래 삼각 행렬
  let diag = 0; // longest diagonal of the cell: two points of it are never farther apart / 칸의 가장 긴 대각선
  for (const e of [[1, 1, 1], [1, 1, -1], [1, -1, 1], [-1, 1, 1]]) diag = Math.max(diag, Math.hypot(...[0, 1, 2].map((x) => e[0] * V[0][x] + e[1] * V[1][x] + e[2] * V[2][x])));
  return {
    axes: ['wrap', 'wrap', 'wrap'], bounded: true, walls: false, vectors: V, volume: det,
    cells(maxDist) {
      const N = shape.maxOrder, out = [];
      for (let i = -N; i <= N; i++) for (let j = -N; j <= N; j++) for (let k = -N; k <= N; k++) {
        if (i * i + j * j + k * k > N * N) continue;
        const d = Math.hypot(i * V[0][0] + j * V[1][0] + k * V[2][0], j * V[1][1] + k * V[2][1], k * V[2][2]);
        if (d - diag > maxDist) continue;
        out.push(i, j, k);
      }
      return Int32Array.from(out);
    },
    image(s, i, j, k, out) { for (let x = 0; x < 3; x++) out[x] = s[x] + i * V[0][x] + j * V[1][x] + k * V[2][x]; },
    factor: () => 1,
    /** Into the cell: fractional coordinates taken modulo 1. / 분수 좌표를 1로 나눈 나머지 */
    wrap(p) {
      const q = Array.from(p);
      const f2 = q[2] / V[2][2], f1 = (q[1] - f2 * V[2][1]) / V[1][1], f0 = (q[0] - f1 * V[1][0] - f2 * V[2][0]) / V[0][0];
      const n = [Math.floor(f0), Math.floor(f1), Math.floor(f2)];
      for (let x = 0; x < 3; x++) q[x] -= n[0] * V[0][x] + n[1] * V[1][x] + n[2] * V[2][x];
      return q;
    },
  };
}

/** Boundaries of the three axes as the path engine sees them; a curved geometry is open space. / 경로 엔진이 보는 세 축의 경계 */
export function worldAxes(world) {
  return world.geometry && world.geometry.type !== 'euclid' ? ['open', 'open', 'open'] : shapeAxes(world.shape);
}

const gap = (i, L) => Math.max(0, Math.abs(i) - 1) * L; // lower bound on the distance to cell i from inside cell 0 / 0번 칸 안에서 i번 칸까지의 최소 거리
const isWall = (b) => b === 'hard' || b === 'soft';

export function makeShape(shape) {
  if (isSheared(shape)) return makeLattice(shape);
  const axes = shapeAxes(shape);
  const L = shape.size;
  const walls = axes.some(isWall);
  const bounded = axes.some((b) => b !== 'open');
  const flipFrom = [0, 1, 2].map((b) => (axes[(b + 2) % 3] === 'flip' ? (b + 2) % 3 : -1)); // the axis whose flip mirrors axis b / 축 b를 뒤집는 축
  return {
    axes, bounded, walls, vectors: latticeVectors(shape),
    /** Cells whose copy can be within maxDist of a point of the box: Int32Array of (i, j, k). / 복제가 maxDist 안에 들 수 있는 칸 */
    cells(maxDist) {
      const N = shape.maxOrder;
      const n = axes.map((b) => (b === 'open' ? 0 : N));
      const m2 = maxDist * maxDist;
      const out = [];
      for (let i = -n[0]; i <= n[0]; i++) {
        const gx = gap(i, L[0]) ** 2;
        if (gx > m2) continue;
        for (let j = -n[1]; j <= n[1]; j++) {
          const gy = gx + gap(j, L[1]) ** 2;
          if (gy > m2) continue;
          for (let k = -n[2]; k <= n[2]; k++) {
            // with walls: at most N reflections and crossings in all; without: a ball of N cells / 벽이 있으면 합이 N 이하, 없으면 반지름 N의 공
            if (walls ? Math.abs(i) + Math.abs(j) + Math.abs(k) > N : i * i + j * j + k * k > N * N) continue;
            if (gy + gap(k, L[2]) ** 2 > m2) continue;
            out.push(i, j, k);
          }
        }
      }
      return Int32Array.from(out);
    },
    /** Position of the copy of s in cell (i, j, k). s must lie in the box along wrap and flip axes (see `wrap`). / 칸 (i, j, k)의 복제 위치 */
    image(s, i, j, k, out) {
      const idx = [i, j, k];
      for (let b = 0; b < 3; b++) {
        const mirrored = (isWall(axes[b]) && (idx[b] & 1) === 1) !== (flipFrom[b] >= 0 && (idx[flipFrom[b]] & 1) === 1);
        out[b] = idx[b] * L[b] + (mirrored ? L[b] - s[b] : s[b]);
      }
    },
    /** Amplitude factor of that copy: wall losses and signs. beta = factor of one hard wall (may be negative), betaSoft = √(1 − α). / 벽 손실과 부호 */
    factor(i, j, k, beta, betaSoft = Math.abs(beta)) {
      const idx = [i, j, k];
      let f = 1;
      for (let b = 0; b < 3; b++) {
        if (!isWall(axes[b])) continue;
        const n = Math.abs(idx[b]);
        if (axes[b] === 'soft') { f *= Math.pow(betaSoft, n); if (n & 1) f = -f; } else f *= Math.pow(beta, n);
      }
      return f;
    },
    /**
     * Bring a position into the box along the glued axes. A source that leaves through a flip face comes back
     * mirrored, as it must. For the listener only plain wraps are applied (a mirrored listener would swap its ears);
     * keep the listener inside the box along flip axes.
     * 붙은 축을 따라 위치를 상자 안으로 가져옴. 뒤집히는 면으로 나간 음원은 뒤집혀 돌아옴. 청자에는 단순 감김만 적용.
     */
    wrap(p, listener = false) {
      const q = Array.from(p);
      for (let a = 0; a < 3; a++) {
        if (axes[a] !== 'wrap' && !(axes[a] === 'flip' && !listener)) continue;
        const n = Math.floor(q[a] / L[a]);
        q[a] -= n * L[a];
        if (axes[a] === 'flip' && (n & 1)) { const b = (a + 1) % 3; q[b] = L[b] - q[b]; }
      }
      return q;
    },
  };
}
