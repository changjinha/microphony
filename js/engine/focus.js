/**
 * Microphony — engine/focus.js
 * Near a focus of a sphere factor: the uniform form in place of the two geometric arrivals that pass on either side.
 * 구면 인수의 초점 근처: 양쪽으로 지나는 두 기하 음향 도착 대신 균일 근사.
 *
 * On a sphere of radius R every geodesic from a point meets again at its antipode and back at the point (foci at
 * ℓ = mπR, m = 1, 2, …). A listener at angle ψ from focus m hears two geometric arrivals, ℓ∓ = mπR ∓ Rψ, the later
 * one turned by −i once more; their level √(ℓ/(R·sin ψ)) diverges at the focus, where the true level grows with
 * frequency instead. Hilb's formula P_l(cos ψ) ≈ √(ψ/sin ψ)·J₀((l+½)ψ), uniform in ψ, gives the pair as
 *     (−i)^{m−1} · √(ψ/sin ψ) · ⟨ e^{−iπ/4}·√(2πk·s²/L) · G_n(L) ⟩_φ ,   s = R(mπ + ψ·cos φ),  φ ∈ [0, π]
 * with L the length of the whole path (the sphere part s together with the other factors) and G_n the flat
 * n-dimensional response the path engine already uses. ⟨…⟩_φ is the mean over φ: taken with M Gauss–Chebyshev
 * nodes, each one a sub-path of length L(s_j) on the half-order kernels of engine/basis.js. Far from the focus the
 * mean's two end points are the two geometric arrivals again (stationary phase), so the form joins them smoothly;
 * at the focus it is finite and grows as √k. Two sphere factors near their foci at once: one mean per factor,
 * e^{−iπ/2}·k·2π·s₁s₂/L (half-order level 2).
 * 구면의 모든 측지선은 대척점(mπR)에서 다시 모이고, 기하 음향의 두 도착은 거기서 발산함. 힐브의 균일 근사로 두 도착을
 * φ에 대한 평균(부분 경로 M개, 반차수 커널)으로 바꿈: 초점에서 유한하고 √k로 커짐, 멀어지면 두 도착과 같아짐.
 *
 * Where it is used: within W of a focus (distance Rψ on the sphere), blended into the two geometric arrivals over
 * [W/2, W] with a raised cosine. The nodes resolve the mean up to the top frequency when 2M > k·W; above it the
 * sub-paths would comb. W = 1 m for one sphere factor; 0.3 m when there are two (S²×S²), so that the product of the
 * two lists stays a few thousand paths.
 * 초점에서 W 안에서 쓰고, W/2…W에서 두 기하 음향 도착과 섞음. W는 구면 인수 하나면 1 m, 둘(S²×S²)이면 0.3 m.
 *
 * What it gets right and what not / 맞는 것과 아닌 것
 *   Checked against the mode sums of S²×R and S²×S² on and near the focal lines and surfaces (selfcheck/checks.js).
 *   The error left is that of the leading term, falling as 1/f (S²×R, R = 3 m, on the focal line: about 2 % at
 *   100 Hz, 0.2 % at 1 kHz). Just outside W geometric acoustics is back, with its own error (≈ 1/(8kRψ)), large at
 *   low frequencies. The arrival direction of each sub-path is spread around the focus (the converging rays come
 *   from every side), alternately to either side.
 *   S²×R와 S²×S²의 모드 합과 초점선·초점면 위와 근처에서 대조. 남는 오차는 첫 항의 1/f 오차.
 *   W 바깥은 다시 기하 음향이며 그 오차(≈ 1/(8kRψ))는 저주파에서 큼.
 */

import { FOCUS_ZONE, MIN_DISTANCE, focusNodeCount } from './basis.js';

/**
 * How a provider on a sphere of radius R handles foci with this basis, or null (no half-order kernels: the
 * geometric arrivals alone, as in the inside view). / 이 기저로 반지름 R인 구면의 초점을 다루는 방법
 */
export function focusPlan(basis, R) {
  if (!(basis.halves >= 1)) return null;
  const W = Math.min(FOCUS_ZONE[basis.halves], 0.45 * Math.PI * R);
  const M = focusNodeCount(W, basis.c, basis.sampleRate);
  const cos = new Float64Array(M), sin = new Float64Array(M);
  for (let j = 0; j < M; j++) { const phi = ((j + 0.5) * Math.PI) / M; cos[j] = Math.cos(phi); sin[j] = (j & 1 ? -1 : 1) * Math.sin(phi); }
  return { W, M, cos, sin, R };
}

/** Weight of the uniform form at distance d = Rψ from the focus: 1 inside W/2, 0 beyond W. / 균일 근사의 무게 */
export function focusWeight(plan, d) {
  if (!plan || !(d < plan.W)) return 0;
  if (d <= plan.W / 2) return 1;
  const x = Math.cos((Math.PI / 2) * ((d - plan.W / 2) / (plan.W / 2)));
  return x * x;
}

/**
 * The nearest focus pair of a listener at angle θ (0 … π) from the source: focus index m, ψ, and which family's
 * path is the earlier one. Families: A_k = Rθ + 2πRk (towards the source), B_k = 2πR − Rθ + 2πRk (away from it).
 * Pair p (p = 0, 1, …): θ ≥ π/2 → focus m = 2p+1, earlier A_p, later B_p; θ < π/2 → m = 2p+2, earlier B_p, later A_{p+1}.
 * 가장 가까운 초점 쌍: 초점 번호 m, ψ, 어느 쪽 경로가 먼저인지.
 */
export function focusSide(theta) {
  const odd = theta >= Math.PI / 2;
  return { odd, psi: odd ? Math.PI - theta : theta };
}
export const pairFocus = (side, p) => (side.odd ? 2 * p + 1 : 2 * p + 2);

/**
 * The sphere factor's part of sub-path j of a pair: its length s and its weight (without 1/√L, which pathGains adds).
 * 부분 경로 j의 구면 몫: 길이 s와 무게 (1/√L은 pathGains가 더함).
 */
export function subPath(plan, m, psi, beta, j, out) {
  const R = plan.R, s = R * (m * Math.PI + psi * plan.cos[j]);
  const pre = psi < 1e-6 ? 1 : Math.sqrt(psi / Math.sin(psi));
  out[0] = Math.max(MIN_DISTANCE, s);
  out[1] = (beta * pre * Math.sqrt(2 * Math.PI) * s) / plan.M;
  return out;
}
