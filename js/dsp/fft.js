/**
 * Microphony — dsp/fft.js
 * Radix-2 FFT and FFT convolution. Pure (no DOM): runs on the main thread, in a Worker and in the self-checks.
 * 기수 2 FFT와 FFT 합성곱. DOM 없이 어디서나 동작.
 */

const plans = new Map();

function plan(n) {
  let p = plans.get(n);
  if (p) return p;
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  const rev = new Uint32Array(n);
  let bits = 0;
  while ((1 << bits) < n) bits++;
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
  p = { cos, sin, rev };
  plans.set(n, p);
  return p;
}

export const nextPow2 = (n) => { let p = 1; while (p < n) p *= 2; return p; };

/** In-place complex FFT (forward: e^{-iwt}). `inverse` scales by 1/n. / 제자리 복소 FFT */
export function fft(re, im, inverse = false) {
  const n = re.length;
  const { cos, sin, rev } = plan(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  const sgn = inverse ? 1 : -1;
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0, t = 0; k < half; k++, t += step) {
        const wr = cos[t];
        const wi = sgn * sin[t];
        const a = start + k;
        const b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
  if (inverse) { const s = 1 / n; for (let i = 0; i < n; i++) { re[i] *= s; im[i] *= s; } }
}

/** Full convolution of two real arrays (length a + b − 1). / 두 실수열의 전체 합성곱 */
export function convolve(a, b) {
  const outLen = a.length + b.length - 1;
  if (a.length === 0 || b.length === 0) return new Float32Array(0);
  if (Math.min(a.length, b.length) <= 32) {
    const out = new Float64Array(outLen);
    const [s, l] = a.length < b.length ? [a, b] : [b, a];
    for (let i = 0; i < s.length; i++) { const v = s[i]; if (v !== 0) for (let j = 0; j < l.length; j++) out[i + j] += v * l[j]; }
    return Float32Array.from(out);
  }
  const n = nextPow2(outLen);
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(a); br.set(b);
  fft(ar, ai); fft(br, bi);
  for (let i = 0; i < n; i++) { const r = ar[i] * br[i] - ai[i] * bi[i]; ai[i] = ar[i] * bi[i] + ai[i] * br[i]; ar[i] = r; }
  fft(ar, ai, true);
  return Float32Array.from(ar.subarray(0, outLen));
}

/**
 * Convolve one long signal with several kernels at once (overlap-add, shared forward FFT).
 * Returns one Float32Array per kernel, each of length x.length + maxKernelLength − 1.
 * 긴 신호 하나를 여러 커널과 한꺼번에 합성곱 (겹침-더하기, 순방향 FFT 공유).
 */
export function convolveMulti(x, kernels, onProgress) {
  const maxK = kernels.reduce((m, k) => Math.max(m, k.length), 1);
  const outLen = x.length + maxK - 1;
  const outs = kernels.map(() => new Float32Array(outLen));
  if (!x.length) return outs;
  const n = Math.max(nextPow2(2 * maxK), Math.min(nextPow2(x.length + maxK), 65536));
  const hop = n - maxK + 1;
  const spec = kernels.map((k) => {
    if (k.length === 1) return null; // plain gain / 단순 이득
    const r = new Float64Array(n), i = new Float64Array(n);
    r.set(k); fft(r, i);
    return { r, i };
  });
  const xr = new Float64Array(n), xi = new Float64Array(n), yr = new Float64Array(n), yi = new Float64Array(n);
  for (let pos = 0; pos < x.length; pos += hop) {
    const len = Math.min(hop, x.length - pos);
    const anyFft = spec.some(Boolean);
    if (anyFft) {
      xr.fill(0); xi.fill(0);
      for (let i = 0; i < len; i++) xr[i] = x[pos + i];
      fft(xr, xi);
    }
    for (let k = 0; k < kernels.length; k++) {
      const out = outs[k];
      const s = spec[k];
      if (!s) { const g = kernels[k][0]; for (let i = 0; i < len; i++) out[pos + i] += g * x[pos + i]; continue; }
      for (let i = 0; i < n; i++) { yr[i] = xr[i] * s.r[i] - xi[i] * s.i[i]; yi[i] = xr[i] * s.i[i] + xi[i] * s.r[i]; }
      fft(yr, yi, true);
      const m = Math.min(n, outLen - pos);
      for (let i = 0; i < m; i++) out[pos + i] += yr[i];
    }
    if (onProgress) onProgress(Math.min(1, (pos + len) / x.length));
  }
  return outs;
}

/** Magnitude spectrum of a real signal, zero-padded to `n` (power of two). Returns { mag, df }. / 크기 스펙트럼 */
export function magnitudeSpectrum(x, sampleRate, n = nextPow2(x.length)) {
  const re = new Float64Array(n), im = new Float64Array(n);
  re.set(x.length > n ? x.subarray(0, n) : x);
  fft(re, im);
  const mag = new Float64Array(n / 2 + 1);
  for (let i = 0; i <= n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return { mag, df: sampleRate / n };
}
