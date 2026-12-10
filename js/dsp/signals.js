/**
 * Microphony — dsp/signals.js
 * Built-in test signals (mono Float32Array at the given sample rate).
 * 시험용 내장 신호.
 */

export const BUILTIN_TYPES = ['impulse', 'clicks', 'sweep', 'noise', 'tone'];

export const BUILTIN_DEFAULTS = {
  impulse: { duration: 0.05 },
  clicks: { duration: 2, interval: 0.25 },
  sweep: { duration: 2, f0: 50, f1: 16000 },
  noise: { duration: 0.25 },
  tone: { duration: 2, frequency: 1000 },
};

// Small deterministic generator so renders are repeatable. / 렌더가 재현되도록 결정적 난수
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

export function makeBuiltin(type, params = {}, sampleRate = 48000) {
  const p = { ...BUILTIN_DEFAULTS[type], ...params };
  const n = Math.max(1, Math.round(p.duration * sampleRate));
  const x = new Float32Array(n);
  const fade = Math.min(Math.round(0.005 * sampleRate), n >> 1);
  const edges = () => { for (let i = 0; i < fade; i++) { const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / fade); x[i] *= w; x[n - 1 - i] *= w; } };
  switch (type) {
    case 'impulse':
      x[0] = 1;
      break;
    case 'clicks': {
      const step = Math.max(1, Math.round(p.interval * sampleRate));
      for (let i = 0; i < n; i += step) x[i] = 1;
      break;
    }
    case 'sweep': {
      const k = Math.log(p.f1 / p.f0);
      for (let i = 0; i < n; i++) { const t = i / sampleRate; x[i] = 0.5 * Math.sin((2 * Math.PI * p.f0 * p.duration * (Math.exp((k * t) / p.duration) - 1)) / k); }
      edges();
      break;
    }
    case 'noise': {
      const r = rng(12345);
      for (let i = 0; i < n; i++) x[i] = 0.5 * (2 * r() - 1);
      edges();
      break;
    }
    case 'tone':
      for (let i = 0; i < n; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * p.frequency * i) / sampleRate);
      edges();
      break;
    default:
      throw new Error(`unknown built-in signal: ${type}`);
  }
  return x;
}
