/**
 * Microphony — dsp/output.js
 * The output stage's maths: settings, fader taper, Loudness Lock, five-band EQ response. No DOM, no Web Audio.
 * 출력 단계의 계산: 설정, 페이더 테이퍼, 라우드니스 락, 5밴드 EQ 응답. DOM·Web Audio 없음.
 *
 * Copied from Flexatone (v0.171.0, 2026-12-10) and joined into one file; keep in step by hand:
 *   core/state.js  createDefaultOutputConfig / normalizeOutputConfig / createDefaultOutputEq / normalizeOutputEq
 *   core/units.js  createDbTaper, LN_TO_DB, DB_TO_LN
 *   modules/output-stage.js, modules/output-eq.js
 * Flexatone의 위 파일들에서 복사해 한 파일로 합침 (v0.171.0). 손으로 맞춘다.
 *
 *   preview / render buffer → [fader: amp | dB taper A/B | Sone Lock, one-pole τ 5–10 ms]
 *     → EQ (low cut · low shelf · mid peak · high shelf · high cut) → limiter → speakers
 *     ↘ tap → loudness analyzer (dsp/loudness.js) → meter, bands, Loudness Lock
 *
 * The EQ curve follows the Web Audio spec's biquad formulas (RBJ cookbook; cut Q in dB, shelf S = 1), so what is drawn
 * is what BiquadFilterNode does. The limiter (ui/outputbus.js) is a DynamicsCompressorNode plus a hard clamp: the clamp
 * holds the ceiling to within about 0.01 dB (its 2× oversampling filter rings slightly: −0.99 dBFS measured for a −1
 * ceiling), the compressor's shape is the browser's.
 * EQ 곡선은 Web Audio 바이쿼드 공식 그대로라 그린 것 = 들리는 것. 리미터 천장은 약 0.01 dB 이내(2배 오버샘플 필터의
 * 울림), 압축 모양은 브라우저의 것.
 */

export const LN_TO_DB = 20 / Math.LN10;
export const DB_TO_LN = Math.LN10 / 20;
export const OUTPUT_MODES = Object.freeze(['amp', 'db', 'sone']);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ───────────────────────────── settings / 설정

/**
 * mode 'amp': the fader is the linear amplitude (0 … 1). 'db': the fader sets the gain through a dB taper
 * (A 'linear' | B 'daw'). 'sone': Loudness Lock — the gain follows the measured Total Sone toward soneTarget.
 */
export function createDefaultOutputConfig() {
  return {
    mode: 'db',
    faderNorm: 1, // fader position x ∈ [0, 1] (1 = dbMax) / 페이더 위치
    ampLevel: 1, // 'amp' mode: linear output amplitude 0 … 1 / 진폭 모드 출력 진폭
    taper: 'daw', // 'linear' (A) | 'daw' (B)
    dbMin: -60,
    dbMax: 0,
    smoothMs: 8, // one-pole smoothing τ (5–10 ms) / 지퍼 노이즈 방지 평활
    analyzer: true, // loudness analyzer on / 라우드니스 분석기
    fullScaleDbSpl: 90, // calibration: a 0 dBFS sine ↔ this dB SPL / 캘리브레이션
    soneTarget: 8, // Loudness Lock target (sone) / 목표 라우드니스
    lockMaxBoostDb: 12, // Loudness Lock ceiling above 0 dB / 최대 부스트
    limiter: false, // end-of-chain limiter / 끝단 리미터
    limiterCeilDb: -1, // limiter ceiling (dBFS) / 리미터 천장
    eq: createDefaultOutputEq(),
  };
}

/** Low cut · low shelf · mid peak · high shelf · high cut. Cuts are 12 dB/oct Butterworth; gains ±18 dB. */
export function createDefaultOutputEq() {
  return {
    on: false,
    lowCut: { on: false, f: 40 },
    low: { f: 120, g: 0 },
    mid: { f: 1000, g: 0, q: 0.9 },
    high: { f: 8000, g: 0 },
    highCut: { on: false, f: 16000 },
  };
}

const numIn = (v, lo, hi, def) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? clamp(Number(v), lo, hi) : def);
const objOf = (v) => (v && typeof v === 'object' ? v : {});

/** Validate an output EQ config. / 출력 EQ 검증 */
export function normalizeOutputEq(src) {
  const d = createDefaultOutputEq();
  const o = objOf(src);
  const lc = objOf(o.lowCut), lo = objOf(o.low), mi = objOf(o.mid), hi = objOf(o.high), hc = objOf(o.highCut);
  return {
    on: o.on === true,
    lowCut: { on: lc.on === true, f: numIn(lc.f, 20, 1000, d.lowCut.f) },
    low: { f: numIn(lo.f, 20, 2000, d.low.f), g: numIn(lo.g, -18, 18, d.low.g) },
    mid: { f: numIn(mi.f, 40, 16000, d.mid.f), g: numIn(mi.g, -18, 18, d.mid.g), q: numIn(mi.q, 0.3, 8, d.mid.q) },
    high: { f: numIn(hi.f, 500, 20000, d.high.f), g: numIn(hi.g, -18, 18, d.high.g) },
    highCut: { on: hc.on === true, f: numIn(hc.f, 1000, 20000, d.highCut.f) },
  };
}

/** Validate an output config (unknown / missing fields → defaults). / 출력 설정 검증 */
export function normalizeOutputConfig(src) {
  const d = createDefaultOutputConfig();
  const o = objOf(src);
  return {
    mode: OUTPUT_MODES.includes(o.mode) ? o.mode : d.mode,
    faderNorm: numIn(o.faderNorm, 0, 1, d.faderNorm),
    ampLevel: numIn(o.ampLevel, 0, 1, d.ampLevel),
    taper: o.taper === 'linear' ? 'linear' : 'daw',
    dbMin: Math.round(numIn(o.dbMin, -120, -12, d.dbMin)),
    dbMax: numIn(o.dbMax, 0, 12, d.dbMax),
    smoothMs: numIn(o.smoothMs, 5, 10, d.smoothMs),
    analyzer: o.analyzer !== false,
    fullScaleDbSpl: numIn(o.fullScaleDbSpl, 60, 130, d.fullScaleDbSpl),
    soneTarget: numIn(o.soneTarget, 0.1, 200, d.soneTarget),
    lockMaxBoostDb: numIn(o.lockMaxBoostDb, 0, 24, d.lockMaxBoostDb),
    limiter: o.limiter === true,
    limiterCeilDb: numIn(o.limiterCeilDb, -12, 0, d.limiterCeilDb),
    eq: normalizeOutputEq(o.eq),
  };
}

// ───────────────────────────── fader taper / 페이더 테이퍼

/**
 * dB taper of a fader: x ∈ [0, 1] ↔ gain. 'linear' (A): dB linear in x, x = 0 → silence.
 * 'daw' (B): linear amplitude below the knee (0 … ε), dB linear above it (continuous at the knee).
 * The meter is always linear in dB over [dbMin, dbMax].
 */
export function createDbTaper({ dbMin = -60, dbMax = 0, mode = 'linear', knee = 0.15 } = {}) {
  const lo = Math.min(Number(dbMin) || -60, (Number(dbMax) || 0) - 1);
  const hi = Number.isFinite(dbMax) ? dbMax : 0;
  const span = hi - lo;
  const daw = mode === 'daw';
  const k = daw ? clamp(Number(knee) || 0.15, 0.01, 0.5) : 0;
  const eps = Math.exp(lo * DB_TO_LN);
  const aKnee = eps; // amplitude at the knee = ε (curve is continuous at x = knee)
  const dbToNorm = (db) => {
    if (!(db > lo)) return daw && Number.isFinite(db) ? clamp((Math.exp(db * DB_TO_LN) / aKnee) * k, 0, k) : 0;
    return clamp(daw ? k + ((db - lo) / span) * (1 - k) : (db - lo) / span, 0, 1);
  };
  const normToDb = (x) => {
    const xc = clamp(Number.isFinite(x) ? x : 0, 0, 1);
    if (daw) {
      if (xc < k) return xc <= 0 ? -Infinity : Math.log(aKnee * (xc / k)) * LN_TO_DB;
      return lo + ((xc - k) / (1 - k)) * span;
    }
    return xc <= 0 ? -Infinity : lo + xc * span;
  };
  const normToAmp = (x) => {
    const xc = clamp(Number.isFinite(x) ? x : 0, 0, 1);
    if (xc <= 0) return 0;
    if (daw && xc < k) return aKnee * (xc / k);
    return Math.exp(normToDb(xc) * DB_TO_LN);
  };
  const ampToNorm = (amp) => {
    const a = Math.abs(Number.isFinite(amp) ? amp : 0);
    if (daw) {
      if (a < aKnee) return clamp((a / aKnee) * k, 0, k);
      return dbToNorm(Math.log(a) * LN_TO_DB);
    }
    if (a < eps) return 0;
    return dbToNorm(Math.log(a) * LN_TO_DB);
  };
  /** Meter position: always linear in dB over [dbMin, dbMax] (A < ε → 0). / 미터 위치 */
  const meterNorm = (amp) => {
    const a = Math.abs(amp);
    if (!(a > eps)) return 0;
    return clamp((Math.log(a) * LN_TO_DB - lo) / span, 0, 1);
  };
  const meterTicks = (step = 15) => {
    const out = [];
    for (let db = hi; db >= lo - 1e-9; db -= step) out.push({ db, x: (db - lo) / span });
    return out.reverse();
  };
  return Object.freeze({ dbMin: lo, dbMax: hi, mode: daw ? 'daw' : 'linear', knee: k, eps, dbToNorm, normToDb, normToAmp, ampToNorm, meterNorm, meterTicks });
}

const taperCache = new Map();
/** dB taper of the output fader (cached). / 출력 페이더 테이퍼 */
export function outputTaper(cfg) {
  const c = normalizeOutputConfig(cfg);
  const key = `${c.dbMin}|${c.dbMax}|${c.taper}`;
  let tp = taperCache.get(key);
  if (!tp) {
    tp = createDbTaper({ dbMin: c.dbMin, dbMax: c.dbMax, mode: c.taper });
    if (taperCache.size > 32) taperCache.clear();
    taperCache.set(key, tp);
  }
  return tp;
}

/** Linear gain of the fader position. / 페이더 위치의 선형 게인 */
export const faderAmp = (cfg) => outputTaper(cfg).normToAmp(normalizeOutputConfig(cfg).faderNorm);
/** dB of the fader position (−Infinity at the bottom). / 페이더 위치의 dB */
export const faderDb = (cfg) => outputTaper(cfg).normToDb(normalizeOutputConfig(cfg).faderNorm);
/** Fader position for a typed dB value. / 입력한 dB → 페이더 위치 */
export function faderNormForDb(cfg, db) {
  const tp = outputTaper(cfg);
  if (!Number.isFinite(db)) return 0;
  return tp.dbToNorm(clamp(db, tp.dbMin - 40, tp.dbMax));
}

/** Static output gain: amp → ampLevel · db → taper(faderNorm) · sone → 10^(lockDb/20). / 모드별 출력 게인 */
export function outputAmpFor(cfg, lockDb = 0) {
  const c = normalizeOutputConfig(cfg);
  if (c.mode === 'amp') return c.ampLevel;
  if (c.mode === 'sone') return dbAmp(lockDb);
  return faderAmp(c);
}

export const ampDb = (a) => (a > 0 ? Math.log(a) * LN_TO_DB : -Infinity);
export const dbAmp = (db) => (Number.isFinite(db) ? Math.exp(db * DB_TO_LN) : 0);
/** "−12.3" / "−∞" (with a true minus sign). */
export function formatDb(db, digits = 1) {
  if (!Number.isFinite(db) || db < -199) return '−∞';
  const r = db.toFixed(digits);
  return (db < 0 ? r.replace('-', '−') : `+${r}`).replace('+0.0', '0.0');
}
/** Sone → phon (Stevens, 1 sone = 40 phon). / sone → phon */
export const soneToPhon = (s) => (s > 0 ? 40 + 10 * Math.log2(s) : -Infinity);

// ───────────────────────────── Loudness Lock / 라우드니스 락

export const LOCK_ALPHA = 0.23; // sone ∝ I^α ⇒ ΔdB = log10(S_t/S_m) / (α/10)
export const LOCK_GATE_SONE = 0.05; // below this the input counts as silence (hold the gain)
export const LOCK_RATE = 0.08; // fraction of the dB error corrected per analyzer frame (~30 fps)

/**
 * One Loudness-Lock step: move the gain (dB) toward the value that would make the measured Total Sone equal the
 * target. Silence holds the gain. Returns the new gain in dB, clamped to [dbMin, lockMaxBoostDb]. / 라우드니스 락 1스텝
 */
export function loudnessLockStep(currentDb, measuredSone, cfg) {
  const c = normalizeOutputConfig(cfg);
  const cur = Number.isFinite(currentDb) ? currentDb : 0;
  if (!(measuredSone > LOCK_GATE_SONE)) return clamp(cur, c.dbMin, c.lockMaxBoostDb);
  const err = Math.log10(c.soneTarget / measuredSone) / (LOCK_ALPHA / 10);
  return clamp(cur + clamp(err, -12, 12) * LOCK_RATE, c.dbMin, c.lockMaxBoostDb);
}

// ───────────────────────────── EQ / 이퀄라이저

/** Butterworth Q for the cut filters, in dB as Web Audio wants it (20·log10(1/√2)). / 버터워스 Q (dB) */
export const EQ_CUT_Q_DB = -3.0103;
export const EQ_BAND_KEYS = Object.freeze(['lowCut', 'low', 'mid', 'high', 'highCut']);

/** Biquad settings of the five bands (band off → exact pass-through values). / 다섯 밴드의 바이쿼드 설정 */
export function eqBiquads(eq, sampleRate = 48000) {
  const e = normalizeOutputEq(eq);
  const ny = sampleRate / 2;
  return [
    { key: 'lowCut', type: 'highpass', frequency: e.lowCut.on ? Math.min(e.lowCut.f, ny) : 0, Q: EQ_CUT_Q_DB, gain: 0 },
    { key: 'low', type: 'lowshelf', frequency: Math.min(e.low.f, ny), Q: 1, gain: e.low.g },
    { key: 'mid', type: 'peaking', frequency: Math.min(e.mid.f, ny), Q: e.mid.q, gain: e.mid.g },
    { key: 'high', type: 'highshelf', frequency: Math.min(e.high.f, ny), Q: 1, gain: e.high.g },
    { key: 'highCut', type: 'lowpass', frequency: e.highCut.on ? Math.min(e.highCut.f, ny) : ny, Q: EQ_CUT_Q_DB, gain: 0 },
  ];
}

/** Normalised biquad coefficients [b0, b1, b2, a1, a2] (a0 = 1) per the Web Audio spec. / 계수 */
export function biquadCoefs(b, sampleRate) {
  const ny = sampleRate / 2;
  const f = clamp(b.frequency, 0, ny) / ny; // 0 … 1
  const A = Math.pow(10, b.gain / 40);
  const w0 = Math.PI * f;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  let b0, b1, b2, a0, a1, a2;
  if (b.type === 'lowpass' || b.type === 'highpass') {
    const lp = b.type === 'lowpass';
    if (f >= 1) return lp ? [1, 0, 0, 0, 0] : [0, 0, 0, 0, 0];
    if (f <= 0) return lp ? [0, 0, 0, 0, 0] : [1, 0, 0, 0, 0];
    const alpha = sw / (2 * Math.pow(10, b.Q / 20));
    if (lp) { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; } else { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; }
    a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  } else if (b.type === 'peaking') {
    if (f <= 0 || f >= 1) return [1, 0, 0, 0, 0];
    if (b.Q <= 0) return [A * A, 0, 0, 0, 0];
    const alpha = sw / (2 * b.Q);
    b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
  } else {
    // shelves, S = 1 / 셸빙 (S = 1)
    const low = b.type === 'lowshelf';
    if (f >= 1) return low ? [A * A, 0, 0, 0, 0] : [1, 0, 0, 0, 0];
    if (f <= 0) return low ? [1, 0, 0, 0, 0] : [A * A, 0, 0, 0, 0];
    const alpha = (sw / 2) * Math.SQRT2;
    const k = 2 * Math.sqrt(A) * alpha;
    if (low) {
      b0 = A * ((A + 1) - (A - 1) * cw + k); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - k);
      a0 = (A + 1) + (A - 1) * cw + k; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - k;
    } else {
      b0 = A * ((A + 1) + (A - 1) * cw + k); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - k);
      a0 = (A + 1) - (A - 1) * cw + k; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - k;
    }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

/** |H(f)| of one biquad in dB. / 한 바이쿼드의 크기 응답 (dB) */
export function biquadMagDb(c, freq, sampleRate) {
  const w = (2 * Math.PI * freq) / sampleRate;
  const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = c[0] + c[1] * c1 + c[2] * c2, ni = -(c[1] * s1 + c[2] * s2);
  const dr = 1 + c[3] * c1 + c[4] * c2, di = -(c[3] * s1 + c[4] * s2);
  const m2 = (nr * nr + ni * ni) / Math.max(1e-300, dr * dr + di * di);
  return 10 * Math.log10(Math.max(1e-30, m2));
}

/** Total EQ response in dB at each frequency (EQ off → 0 dB everywhere). / 전체 EQ 응답 (dB) */
export function eqResponseDb(eq, freqs, sampleRate = 48000, out = new Float32Array(freqs.length)) {
  const e = normalizeOutputEq(eq);
  out.fill(0);
  if (!e.on) return out;
  for (const b of eqBiquads(e, sampleRate)) {
    const c = biquadCoefs(b, sampleRate);
    if (c[0] === 1 && c[1] === 0 && c[2] === 0 && c[3] === 0 && c[4] === 0) continue;
    for (let i = 0; i < freqs.length; i++) out[i] += biquadMagDb(c, freqs[i], sampleRate);
  }
  return out;
}

/** True when the EQ is on and some band changes the sound. / EQ가 소리를 바꾸는지 */
export function eqIsActive(eq) {
  const e = normalizeOutputEq(eq);
  return e.on && (e.lowCut.on || e.highCut.on || e.low.g !== 0 || e.mid.g !== 0 || e.high.g !== 0);
}

/** True when the output stage leaves the sound as it is (unity gain, EQ and limiter off). / 출력 단계가 소리를 바꾸지 않는지 */
export function outputIsNeutral(cfg, lockDb = 0) {
  const c = normalizeOutputConfig(cfg);
  return Math.abs(outputAmpFor(c, lockDb) - 1) < 1e-9 && !eqIsActive(c.eq) && !c.limiter;
}
