/**
 * Microphony — dsp/kernels.js
 * Filter kernels the path engine is built from:
 *   - fractional-delay sinc table (16 taps × 512 phases),
 *   - the dimension kernel, a leaky fractional differentiator (1 − p z⁻¹)^α,
 *   - complementary linear-phase band-split kernels (they sum to a pure delay).
 * 경로 엔진이 쓰는 필터 커널: 분수 지연 sinc 표, 차원 커널(새는 분수 미분기), 합이 순수 지연이 되는 대역 분할 커널.
 */

export const SINC_TAPS = 16;
export const SINC_HALF = SINC_TAPS / 2 - 1; // tap m sits at integer offset m − SINC_HALF / 탭 m의 정수 위치
export const SINC_PHASES = 512;

function bessI0(x) {
  let sum = 1, term = 1;
  for (let k = 1; k < 40; k++) { term *= (x / (2 * k)) * (x / (2 * k)); sum += term; if (term < 1e-12 * sum) break; }
  return sum;
}

const sincTables = new Map();
/**
 * table[phase * taps + m] = windowed sinc(m − (taps/2 − 1) − phase/SINC_PHASES), each phase normalised to unit DC gain.
 * The same row serves "write a tap delayed by a fraction" and "read a signal at a fractional index".
 * 16 taps: flat to about 0.8 of Nyquist (default). 8 taps: half the work, flat to about 0.6 (previews of moving sources).
 * 같은 행을 "분수 지연 탭 쓰기"와 "분수 위치 읽기"에 함께 씀.
 */
export function getSincTable(taps = SINC_TAPS) {
  let t = sincTables.get(taps);
  if (t) return t;
  t = new Float32Array((SINC_PHASES + 1) * taps);
  const beta = taps >= 16 ? 8.6 : 5.0;
  const i0b = bessI0(beta);
  const halfW = taps / 2;
  const half = taps / 2 - 1;
  for (let p = 0; p <= SINC_PHASES; p++) {
    const f = p / SINC_PHASES;
    let sum = 0;
    for (let m = 0; m < taps; m++) {
      const x = m - half - f;
      const u = x / halfW;
      const w = Math.abs(u) >= 1 ? 0 : bessI0(beta * Math.sqrt(1 - u * u)) / i0b;
      const s = Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      t[p * taps + m] = s * w;
      sum += s * w;
    }
    for (let m = 0; m < taps; m++) t[p * taps + m] /= sum;
  }
  sincTables.set(taps, t);
  return t;
}

/**
 * Coefficients of ((1 − p z⁻¹) / scale)^alpha, a causal minimum-phase discrete version of (s + w_lo)^alpha.
 * p = exp(−w_lo·T) is the leak that keeps integrators (alpha < 0) finite at DC.
 * Near w·T ≪ 1 the response is (i·w·T/scale)^alpha delayed by alpha/2 samples.
 * ((1 − p z⁻¹)/scale)^alpha 의 계수. p는 적분기를 직류에서 유한하게 하는 누설.
 */
export function fractionalKernel(alpha, p, scale, maxLen = 131072) {
  const g = Math.pow(scale, -alpha);
  if (Math.abs(alpha) < 1e-12) return Float32Array.of(1);
  const out = [1];
  let c = 1;
  let peak = 1;
  for (let k = 1; k < maxLen; k++) {
    c *= (p * (k - 1 - alpha)) / k;
    if (c === 0) break; // integer alpha ≥ 0: finite / 정수 차수는 유한 길이
    out.push(c);
    const a = Math.abs(c);
    if (a > peak) peak = a;
    if (a < 1e-7 * peak && k > 8) break;
  }
  const arr = new Float32Array(out.length);
  for (let i = 0; i < out.length; i++) arr[i] = out[i] * g;
  return arr;
}

/**
 * 90° phase shifter (Hilbert transformer), 2·delay + 1 taps, Hamming window: response −i·sgn(ω) behind a delay of
 * `delay` samples. Accurate from roughly 1.7·sampleRate/taps upwards; below that it fades out.
 * 위상 90° 이동기 (힐베르트 변환기). 대략 1.7·표본율/탭 수 아래에서는 약해짐.
 */
export function hilbertKernel(delay) {
  const h = new Float32Array(2 * delay + 1);
  for (let n = -delay; n <= delay; n++) if (n & 1) h[n + delay] = (2 / (Math.PI * n)) * (0.54 + 0.46 * Math.cos((Math.PI * n) / delay));
  return h;
}

/** Linear-phase low-pass, `taps` odd, cutoff in Hz (Blackman–Harris window, unit DC gain). / 선형 위상 저역 통과 */
export function lowpassKernel(cutoff, sampleRate, taps) {
  const h = new Float64Array(taps);
  const mid = (taps - 1) / 2;
  const fc = cutoff / sampleRate;
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const x = i - mid;
    const s = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    const a = (2 * Math.PI * i) / (taps - 1);
    const w = 0.35875 - 0.48829 * Math.cos(a) + 0.14128 * Math.cos(2 * a) - 0.01168 * Math.cos(3 * a);
    h[i] = s * w; sum += h[i];
  }
  for (let i = 0; i < taps; i++) h[i] /= sum;
  return h;
}

/**
 * Split into bands at the given crossover frequencies. The kernels sum to a unit impulse delayed by `delay` samples.
 * No crossovers → one identity band with no delay.
 * 교차 주파수로 대역 분할. 커널의 합은 `delay`만큼 지연된 단위 임펄스.
 */
export function bandKernels(crossovers, sampleRate, taps = 511) {
  if (!crossovers.length) return { kernels: [Float32Array.of(1)], delay: 0 };
  const mid = (taps - 1) / 2;
  const lps = crossovers.map((f) => lowpassKernel(f, sampleRate, taps));
  const kernels = [];
  for (let b = 0; b <= crossovers.length; b++) {
    const k = new Float32Array(taps);
    for (let i = 0; i < taps; i++) {
      const hi = b < crossovers.length ? lps[b][i] : (i === mid ? 1 : 0);
      const lo = b > 0 ? lps[b - 1][i] : 0;
      k[i] = hi - lo;
    }
    kernels.push(k);
  }
  return { kernels, delay: mid };
}
