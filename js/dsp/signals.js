/**
 * Microphony — dsp/signals.js
 * Built-in test signals (mono Float32Array at the given sample rate).
 * 시험용 내장 신호.
 *
 * 'synth' is an additive synth (one note, ADSR, optional loop). Its parameters are defined and clamped in core/scene.js
 * (normalizeSynthParams). The five-wave harmonic mix is copied from Flexatone, js/modules/timbre-synth.js (harmonicAmp).
 * What it gets right: a band-limited periodic tone (partials up to 63 and below 0.45 × sample rate), a linear ADSR.
 * What it does not: the pitch is fixed (glissandi and curves are Flexatone's), every loop repeat restarts the phase,
 * a loop cut before the end of a note gets a 5 ms fade instead of its release, and attack and release are at least 1 ms
 * so that the note does not click.
 * 'synth' = 가산 합성(한 음, ADSR, 반복). 다섯 파형 배음 혼합은 Flexatone timbre-synth.js에서 복사. 음높이는 고정.
 */

import { SYNTH_DEFAULTS, SYNTH_WAVES, normalizeSynthParams, synthLength } from '../core/scene.js';

export const BUILTIN_TYPES = ['impulse', 'clicks', 'sweep', 'noise', 'tone', 'synth'];

export const BUILTIN_DEFAULTS = {
  impulse: { duration: 0.05 },
  clicks: { duration: 2, interval: 0.25 },
  sweep: { duration: 2, f0: 50, f1: 16000 },
  noise: { duration: 0.25 },
  tone: { duration: 2, frequency: 1000 },
  synth: SYNTH_DEFAULTS,
};

// Small deterministic generator so renders are repeatable. / 렌더가 재현되도록 결정적 난수
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

export function makeBuiltin(type, params = {}, sampleRate = 48000) {
  if (type === 'synth') return makeSynth(params, sampleRate);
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

/**
 * Sine-series amplitude of each analytic wave at harmonic n ≥ 1 (copied from Flexatone, modules/timbre-synth.js).
 *   tri 8/π² · (−1)^((n−1)/2) / n² (odd n) · sqr 4/π · 1/n (odd n) · saw 2/π · 1/n · rich n^−0.75 · (1 + 0.35 sin 1.3n)
 * 파형별 n차 배음 진폭 (Flexatone에서 복사).
 */
export function harmonicAmp(n, w) {
  let amp = 0;
  if (n === 1) amp += w.sine;
  if (n % 2 === 1) {
    const sign = ((n - 1) / 2) % 2 === 0 ? 1 : -1;
    amp += (w.tri * (8 / (Math.PI * Math.PI)) * sign) / (n * n);
    amp += (w.sqr * (4 / Math.PI)) / n;
  }
  amp += (w.saw * (2 / Math.PI)) / n;
  amp += w.rich * Math.pow(n, -0.75) * (1 + 0.35 * Math.sin(n * 1.3));
  return amp;
}

const TABLE = 8192;
/** One cycle, band-limited for this frequency, peak 1. All-zero weights give a sine. / 한 주기 파형표 (최대값 1) */
export function synthCycle(timbre, frequency, sampleRate) {
  const top = Math.max(1, Math.min(63, Math.floor((0.45 * sampleRate) / frequency)));
  const silent = SYNTH_WAVES.every((k) => !(timbre[k] > 0));
  const amps = [];
  for (let n = 1; n <= top; n++) amps.push(silent ? (n === 1 ? 1 : 0) : harmonicAmp(n, timbre));
  const tab = new Float64Array(TABLE + 1);
  let peak = 0;
  for (let i = 0; i < TABLE; i++) {
    let v = 0;
    for (let n = 1; n <= top; n++) if (amps[n - 1]) v += amps[n - 1] * Math.sin((2 * Math.PI * n * i) / TABLE);
    tab[i] = v; peak = Math.max(peak, Math.abs(v));
  }
  if (!(peak > 0)) { for (let i = 0; i < TABLE; i++) tab[i] = Math.sin((2 * Math.PI * i) / TABLE); peak = 1; } // partials cancelled / 배음이 상쇄된 경우
  for (let i = 0; i < TABLE; i++) tab[i] /= peak;
  tab[TABLE] = tab[0];
  return tab;
}

/** ADSR gain at sample i of a note of m samples. / m 표본 음의 i번째 포락선 값 */
export function synthEnvelope(p, sampleRate, m) {
  const floor = Math.min(Math.round(0.001 * sampleRate), m >> 2);
  const A = Math.max(floor, Math.round(p.attack * sampleRate));
  const D = Math.round(p.decay * sampleRate);
  const R = Math.min(m - A, Math.max(floor, Math.round(p.release * sampleRate)));
  const pre = (i) => (i < A ? i / A : i < A + D ? 1 - ((1 - p.sustain) * (i - A)) / D : p.sustain);
  const r0 = m - R;
  const level = pre(r0);
  return (i) => (i < r0 ? pre(i) : R > 0 ? (level * (m - i)) / R : 0);
}

function makeSynth(params, sampleRate) {
  const p = normalizeSynthParams(params);
  const cycle = synthCycle(p.timbre, p.frequency, sampleRate);
  const m = Math.max(1, Math.round(p.note * sampleRate));
  const env = synthEnvelope(p, sampleRate, m);
  const note = new Float32Array(m);
  const step = (p.frequency * TABLE) / sampleRate;
  for (let i = 0; i < m; i++) {
    const ph = (i * step) % TABLE;
    const k = Math.floor(ph);
    const u = ph - k;
    note[i] = 0.5 * env(i) * (cycle[k] + (cycle[k + 1] - cycle[k]) * u);
  }
  if (!p.loop) return note;
  const n = Math.max(1, Math.round(synthLength(p) * sampleRate));
  const x = new Float32Array(n);
  for (let i = 0; i < n; i += m) x.set(n - i >= m ? note : note.subarray(0, n - i), i);
  if (n % m) { const f = Math.min(Math.round(0.005 * sampleRate), n % m); for (let i = 0; i < f; i++) x[n - 1 - i] *= i / f; } // cut mid-note / 음 중간에서 잘림
  return x;
}
