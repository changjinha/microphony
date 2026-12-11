/**
 * Microphony — selfcheck/checks.js
 * Self-checks: cases with a known answer, run inside the page (index.html?selfcheck) and headless by tools/selfcheck.py.
 * Without them an unfamiliar world's sound cannot be told apart from a bug.
 * 자기 점검: 답이 알려진 경우들. 페이지 안(index.html?selfcheck)과 tools/selfcheck.py(헤드리스)에서 실행.
 *
 * A check returns a string (what was measured) and throws when it fails.
 */

import { buildHrirModel, parseHrirName } from '../audio/hrir.js';
import { decodeWav, encodeWavFloat, resample } from '../audio/wav.js';
import { createHistory } from '../core/history.js';
import { MEDIA, applyMediumPreset, wallReflection } from '../core/media.js';
import { BLEND_GEOMETRIES, SURFACE_BLEND, blendPlane, blendPoint, surfaceBlendPoint, defaultScene, makeSignal, makeSource, normalizeScene, normalizeSynthParams, serializeScene, sourcePositionAt } from '../core/scene.js';
import { ENVELOPE_HOP, detectPath, envelopeValue, makeSourcePositionAt, runWeight, sceneAt, sourceMoves, sourcePassthrough, stepValue, worldEnvelopes, worldKey } from '../core/envelope.js';
import { convolve, convolveMulti, magnitudeSpectrum } from '../dsp/fft.js';
import { bandKernels } from '../dsp/kernels.js';
import { makeBuiltin, synthEnvelope } from '../dsp/signals.js';
import { distance } from '../engine/geometry.js';
import { solvExp, solvGeodesics } from '../engine/solv.js';
import { prepare, previewScene, renderScene, sourceIR } from '../engine/render.js';
import { staticIR } from '../engine/pathengine.js';
import { expMap, hyperbolicBase } from '../engine/geometry.js';
import { nilGeodesics, nilRelative } from '../engine/nil.js';
import { sl2Geodesics, sl2TriangleArea } from '../engine/sl2.js';
import { bergerGeodesics, bergerSlots, fiberedTriangleArea } from '../engine/fibered.js';
import { surfaceBase } from '../engine/geometry.js';
import { eigenray, fieldOf } from '../engine/field.js';
import { enumerateGroup, groupPresets } from '../engine/group.js';
import { allocPaths } from '../engine/listener.js';
import { wallPresets } from '../engine/walls.js';
import { latticeVectors, makeShape } from '../engine/world.js';
import { createInsideView, shortestSight, sightProvider } from '../ui/inside.js';
import { outsideMap } from '../ui/outside.js';
import { spaceLattice } from '../ui/lattice.js';
import { timelineModel } from '../ui/timeline.js';
import { brightness, flashShell, laserPath, makeTracer } from '../ui/light.js';
import { axisCount, axisTriples, displayPoint, droppedAxes, droppedOffset, validAxes } from '../ui/axes.js';
import { VIEWS, cameraFrame, floorAxes, frameSphere, makeCamera, makeProjector, rayAxis, rayPlane } from '../ui/camera.js';
import { RATE_MAX, RATE_MIN, autoRate, keyDirection, makeStepper } from '../ui/keymove.js';
import { LoudnessAnalyzer } from '../dsp/loudness.js';
import { LOCK_ALPHA, biquadCoefs, biquadMagDb, createDbTaper, createDefaultOutputConfig, eqBiquads, eqIsActive, eqResponseDb, faderAmp, faderDb, faderNormForDb, loudnessLockStep, normalizeOutputConfig, normalizeOutputEq, outputAmpFor, outputIsNeutral } from '../dsp/output.js';
import { buildLoudnessWorkletSource, renderThroughOutput } from '../ui/outputbus.js';

const SR = 48000;
const C = 343;

function fail(msg) { throw new Error(msg); }
function near(value, expected, tol, label) {
  if (!(Math.abs(value - expected) <= tol)) fail(`${label}: got ${fmt(value)}, expected ${fmt(expected)} ± ${fmt(tol)}`);
  return `${label} ${fmt(value)} (expected ${fmt(expected)})`;
}
const fmt = (v) => (Math.abs(v) >= 1000 || Number.isInteger(v) ? String(Math.round(v * 1000) / 1000) : v.toPrecision(5));
const dB = (v) => 20 * Math.log10(v);

/** A bare scene: free space, no absorption, listener at the origin facing +y. / 빈 장면 */
function makeScene(mod) {
  const s = defaultScene();
  s.world.shape.type = 'free';
  s.world.medium.absorption = { freqs: [1000], dBPerMeter: [0] };
  s.listener.position = [0, 0, 0, 0, 0];
  if (mod) mod(s);
  return normalizeScene(s);
}
const sum2 = (ch) => { const o = new Float32Array(Math.max(ch[0].length, ch[1].length)); for (let i = 0; i < o.length; i++) o[i] = (ch[0][i] || 0) + (ch[1][i] || 0); return o; };
const irOf = (scene, pos) => sourceIR(prepare(scene), Float64Array.from([...pos, 0, 0].slice(0, 5))).channels;
/**
 * The pressure at the listener, whatever direction each path comes from: one bus, no ears, put out as [p/√2, p/√2]
 * so that (L + R)/√2 = p. For paths that do not all arrive in the median plane (foci). / 방향과 무관한 청자 자리의 압력
 */
const OMNI = { groups: 1, per: 1, buses: 1, latency: 0, project(dx, dy, dz, W, D) { W[0] = 1; D[0] = 0; }, finalize: (b) => [b[0].map((v) => v * Math.SQRT1_2), b[0].map((v) => v * Math.SQRT1_2)] };
const pressureOf = (scene, pos) => { const ctx = prepare(scene); return staticIR(ctx.provider, ctx.basis, OMNI, Float64Array.from([...pos, 0, 0].slice(0, 5)), ctx.maxDelay).channels; };

/** |DFT| of h at frequency f. / 주파수 f에서의 응답 크기 */
function respAt(h, f) {
  let re = 0, im = 0;
  const w = (2 * Math.PI * f) / SR;
  for (let i = 0; i < h.length; i++) { const v = h[i]; if (v !== 0) { re += v * Math.cos(w * i); im -= v * Math.sin(w * i); } }
  return Math.hypot(re, im);
}
/** Delay of a response as its first moment Σn·h/Σh (the group delay at DC; exact for a fractional-delay tap). / 1차 모멘트로 잰 지연 */
function centroid(h) { let a = 0, b = 0; for (let i = 0; i < h.length; i++) { a += i * h[i]; b += h[i]; } return a / b; }
function peakOf(h, from = 0, to = h.length) { let p = 0, at = from; for (let i = Math.max(0, from); i < Math.min(h.length, to); i++) if (Math.abs(h[i]) > p) { p = Math.abs(h[i]); at = i; } return { value: p, index: at }; }
function withSource(scene, pos, builtin, extra = {}) {
  const sig = makeSignal({ id: 's1', kind: 'builtin', builtin: { type: builtin.type, params: builtin.params || {} } });
  sig.duration = makeBuiltin(builtin.type, builtin.params, SR).length / SR;
  scene.signals = [sig];
  scene.sources = [makeSource({ id: 'a', signal: 's1', position: [...pos, 0, 0].slice(0, 5), ...extra })];
  return normalizeScene(scene);
}
/** Frequency of a sine from its rising zero crossings inside [t0, t1] seconds. / 상승 영점 교차로 잰 주파수 */
function zeroCrossFreq(x, t0, t1) {
  let first = -1, last = -1, count = 0;
  for (let i = Math.max(1, Math.round(t0 * SR)); i < Math.min(x.length, Math.round(t1 * SR)); i++) {
    if (x[i - 1] < 0 && x[i] >= 0) { const t = i - 1 + x[i - 1] / (x[i - 1] - x[i]); if (first < 0) first = t; last = t; count++; }
  }
  return ((count - 1) * SR) / (last - first);
}

/*
 * Exact references on the hyperbolic plane H² of radius R, for the operator A = −Δ − 1/(4R²) that H²×R and the
 * (κ₁, κ₂) plane use (spectrum [0, ∞), spectral parameter ρ/R). Complex numbers are [re, im]; z = k² with Im z > 0.
 *   resolvent   (A − z)⁻¹ at distance d = Q_{μ−½}(cosh(d/R))/(2π),  μ = −i·R·√z  (Re μ > 0)
 *               Q_ν(cosh η) = √π·Γ(ν+1)/Γ(ν+3/2)·e^{−(ν+1)η}·₂F₁(½, ν+1; ν+3/2; e^{−2η})
 *   spectrum    δ = ∫₀^∞ ρ·tanh(πρ)/(2πR²)·P_{−½+iρ}(cosh(d/R)) dρ, P by the Mehler integral
 * A product space's resolvent is the other factor's spectral sum (or integral) of the H² resolvent at z − λ.
 * 반지름 R인 쌍곡면 H²의 정확한 기준: 레졸벤트(르장드르 Q)와 스펙트럼 분해(원뿔 함수). 곱공간은 다른 인수의 스펙트럼으로 합함.
 */
const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
/** ln Γ(z) for Re z ≥ ½ (Lanczos, g = 7); the imaginary part is taken modulo 2π. / 복소 로그 감마 */
function lnGamma(re, im) {
  const zr = re - 1;
  let xr = LANCZOS[0], xi = 0;
  for (let i = 1; i < 9; i++) { const a = zr + i, d = a * a + im * im; xr += (LANCZOS[i] * a) / d; xi -= (LANCZOS[i] * im) / d; }
  const tr = zr + 7.5, lr = Math.log(Math.hypot(tr, im)), li = Math.atan2(im, tr), ar = zr + 0.5;
  return [0.5 * Math.log(2 * Math.PI) + ar * lr - im * li - tr + Math.log(Math.hypot(xr, xi)), ar * li + im * lr - im + Math.atan2(xi, xr)];
}
/** √z with a non-negative imaginary part. / 허수부가 음이 아닌 제곱근 */
function sqrtUp(zr, zi) { const m = Math.hypot(zr, zi); const r = Math.sqrt(Math.max(0, (m + zr) / 2)), i = Math.sqrt(Math.max(0, (m - zr) / 2)); return [zi < 0 ? -r : r, i]; }
/** Q_{μ−½}(cosh η) for Re μ > 0, by the series in e^{−2η}. / e^{−2η} 급수로 구한 Q */
function legendreQ(mr, mi, eta) {
  const x = Math.exp(-2 * eta);
  let sr = 0, si = 0, tr = 1, ti = 0;
  for (let n = 0; n < 20000; n++) {
    sr += tr; si += ti;
    // term ×= (½ + n)(μ + ½ + n)/((μ + 1 + n)(n + 1))·x / 항의 비
    const br = mr + 0.5 + n, cr = mr + 1 + n, d = cr * cr + mi * mi;
    const qr = (br * cr + mi * mi) / d, qi = (mi * cr - br * mi) / d, f = ((0.5 + n) * x) / (n + 1);
    const nr = (tr * qr - ti * qi) * f; ti = (tr * qi + ti * qr) * f; tr = nr;
    if (Math.hypot(tr, ti) < 1e-16 * Math.hypot(sr, si)) break;
  }
  const g1 = lnGamma(mr + 0.5, mi), g2 = lnGamma(mr + 1, mi);
  const er = 0.5 * Math.log(Math.PI) + g1[0] - g2[0] - (mr + 0.5) * eta, ei = g1[1] - g2[1] - mi * eta, e = Math.exp(er);
  const pr = e * Math.cos(ei), pi = e * Math.sin(ei);
  return [pr * sr - pi * si, pr * si + pi * sr];
}
/** (A − z)⁻¹ on H² of radius R at distance d > 0. / 쌍곡면의 레졸벤트 핵 */
function h2Resolvent(d, zr, zi, R) {
  const s = sqrtUp(zr, zi), q = legendreQ(R * s[1], -R * s[0], d / R);
  return [q[0] / (2 * Math.PI), q[1] / (2 * Math.PI)];
}
/** Q_{μ−½}(cosh η) = ∫_η^∞ e^{−μt}/√(2cosh t − 2cosh η) dt, t = η + u² (Simpson); the check on the series. / 적분형 Q */
function legendreQIntegral(mr, mi, eta, N = 40000, T = 60) {
  const U = Math.sqrt(T / Math.max(mr, 0.05)), h = U / N;
  let sr = 0, si = 0;
  for (let i = 0; i <= N; i++) {
    const u = i * h, t = eta + u * u;
    const f = i === 0 ? 2 / Math.sqrt(2 * Math.sinh(eta)) : (2 * u) / Math.sqrt(4 * Math.sinh(eta + (u * u) / 2) * Math.sinh((u * u) / 2));
    const w = (i === 0 || i === N ? 1 : i % 2 ? 4 : 2) * f * Math.exp(-mr * t);
    sr += w * Math.cos(mi * t); si -= w * Math.sin(mi * t);
  }
  return [(sr * h) / 3, (si * h) / 3];
}
/** Conical function P_{−½+iρ}(cosh η) = (√2/π)∫₀^η cos(ρt)/√(cosh η − cosh t) dt, t = η − w² (Simpson). / 원뿔 함수 */
function conicalP(rho, eta, N = 600) {
  const h = Math.sqrt(eta) / N;
  let s = 0;
  for (let i = 0; i <= N; i++) {
    const w = i * h;
    const f = i === 0 ? 2 / Math.sqrt(Math.sinh(eta)) : (2 * w) / Math.sqrt(2 * Math.sinh(eta - (w * w) / 2) * Math.sinh((w * w) / 2));
    s += (i === 0 || i === N ? 1 : i % 2 ? 4 : 2) * f * Math.cos(rho * (eta - w * w));
  }
  return ((Math.SQRT2 / Math.PI) * s * h) / 3;
}
/** J₀(x) as the mean of cos(x·sin θ) over a period (trapezoid, exact to rounding for N > x + 40). / 베셀 J₀ */
function besselJ0(x) { const N = Math.ceil(Math.abs(x)) + 48; let s = 0; for (let j = 0; j < N; j++) s += Math.cos(x * Math.sin((2 * Math.PI * j) / N)); return s / N; }
/** Simpson's rule for a complex integrand f(x) → [re, im] on [0, b], step about h. / 심프슨 적분 */
function simpsonC(f, b, h) {
  let N = Math.ceil(b / h); N += N % 2;
  const dx = b / N;
  let sr = 0, si = 0;
  for (let i = 0; i <= N; i++) { const v = f(i * dx, i), w = i === 0 || i === N ? 1 : i % 2 ? 4 : 2; sr += w * v[0]; si += w * v[1]; }
  return [(sr * dx) / 3, (si * dx) / 3];
}
/** The engine's response at frequency f under the damping e^{−γt}: Σ h·e^{−γt}·e^{iωt}, pressure (L + R)/√2. / 감쇠를 건 엔진 응답 */
function dampedResponse(ch, f, gam) {
  const w = 2 * Math.PI * f;
  let re = 0, im = 0;
  for (let i = 0; i < ch[0].length; i++) { const v = (ch[0][i] + ch[1][i]) * Math.SQRT1_2 * Math.exp((-gam * i) / SR); re += v * Math.cos((w * i) / SR); im += v * Math.sin((w * i) / SR); }
  return [re, im];
}
/** k² at ω + iγ. / 복소 주파수의 k² */
const dampedK2 = (f, gam) => { const w = 2 * Math.PI * f; return [(w * w - gam * gam) / (C * C), (2 * w * gam) / (C * C)]; };
/** Resolvent kernels of the product spaces with H² (the second factor, radius R2, distance d2 > 0). / H²를 낀 곱공간의 레졸벤트 */
const H2REF = {
  cut: 40, // stop where e^{−√λ·d2} < e^{−40} / 꼬리를 자르는 곳
  /** H²×R: (1/π)∫₀^∞ cos(qh)·G_H²(d; z − q²) dq */
  h2r(R, d, h, z) { const top = Math.hypot(...sqrtUp(...z)) + this.cut / d; return simpsonC((q) => { const g = h2Resolvent(d, z[0] - q * q, z[1], R), c = Math.cos(q * h) / Math.PI; return [c * g[0], c * g[1]]; }, top, 0.01); },
  /** H²×R the other way: ∫ ρ·tanh(πρ)/(2πR²)·P(ρ)·i·e^{ik_ρ|h|}/(2k_ρ) dρ, k_ρ² = z − ρ²/R² (h > 0) */
  h2rSpectral(R, d, h, z) {
    const top = R * (Math.hypot(...sqrtUp(...z)) + this.cut / h);
    return simpsonC((r) => {
      const k = sqrtUp(z[0] - (r / R) ** 2, z[1]), e = Math.exp(-k[1] * h), er = e * Math.cos(k[0] * h), ei = e * Math.sin(k[0] * h);
      const den = 2 * (k[0] * k[0] + k[1] * k[1]), tr = -(ei * k[0] - er * k[1]) / den, ti = (er * k[0] + ei * k[1]) / den; // i·e^{ikh}/(2k)
      const m = (r * Math.tanh(Math.PI * r) * conicalP(r, d / R)) / (2 * Math.PI * R * R);
      return [m * tr, m * ti];
    }, top, 0.01);
  },
  /** S²×H²: Σ (2l+1)·P_l(cos θ)/(4πR1²)·G_H²(d2; z − ((l+½)/R1)²) */
  s2h2(R1, t1, R2, d2, z) {
    const top = Math.hypot(...sqrtUp(...z)) + this.cut / d2, x = Math.cos(t1);
    let p0 = 1, p1 = x, sr = 0, si = 0;
    for (let l = 0; (l + 0.5) / R1 < top; l++) {
      const P = l === 0 ? 1 : p1;
      if (l >= 1) { const nx = ((2 * l + 1) * x * p1 - l * p0) / (l + 1); p0 = p1; p1 = nx; }
      const g = h2Resolvent(d2, z[0] - ((l + 0.5) / R1) ** 2, z[1], R2), a = ((2 * l + 1) * P) / (4 * Math.PI * R1 * R1);
      sr += a * g[0]; si += a * g[1];
    }
    return [sr, si];
  },
  /** E²×H²: ∫ q·J₀(qr)/(2π)·G_H²(d2; z − q²) dq */
  e2h2(r, R2, d2, z) {
    const top = Math.hypot(...sqrtUp(...z)) + this.cut / d2;
    return simpsonC((q) => { const g = h2Resolvent(d2, z[0] - q * q, z[1], R2), m = (q * besselJ0(q * r)) / (2 * Math.PI); return [m * g[0], m * g[1]]; }, top, 0.01);
  },
  /** H²×H²: ∫ ρ·tanh(πρ)/(2πR1²)·P(ρ; d1)·G_H²(d2; z − ρ²/R1²) dρ */
  h2h2(R1, d1, R2, d2, z) {
    const top = R1 * (Math.hypot(...sqrtUp(...z)) + this.cut / d2);
    return simpsonC((r) => { const g = h2Resolvent(d2, z[0] - (r / R1) ** 2, z[1], R2), m = (r * Math.tanh(Math.PI * r) * conicalP(r, d1 / R1)) / (2 * Math.PI * R1 * R1); return [m * g[0], m * g[1]]; }, top, 0.01);
  },
};

/** Geodesics straight from a metric: Christoffel symbols by finite differences, RK4. Returns the end point. / 계량에서 직접 적분한 측지선 */
function geodesicFlow(metric) {
  const inv3 = (m) => { const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2]; const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g); return [[(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det], [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det], [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det]]; };
  const accel = (p, v) => {
    const e = 1e-5, dg = [];
    for (let k = 0; k < 3; k++) { const a = p.slice(), b = p.slice(); a[k] += e; b[k] -= e; const ga = metric(a), gb = metric(b); dg.push(ga.map((r, i) => r.map((x, j) => (x - gb[i][j]) / (2 * e)))); }
    const gi = inv3(metric(p)), out = [0, 0, 0];
    for (let l = 0; l < 3; l++) { let s = 0; for (let m = 0; m < 3; m++) { let low = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) low += 0.5 * (dg[i][m][j] + dg[j][m][i] - dg[m][i][j]) * v[i] * v[j]; s += gi[l][m] * low; } out[l] = -s; }
    return out;
  };
  const add = (a, b, s) => a.map((x, i) => x + s * b[i]);
  return (from, vel, L) => {
    let p = from.slice(), v = vel.slice();
    const N = Math.max(200, Math.ceil(L * 40)), h = L / N;
    for (let n = 0; n < N; n++) {
      const k1v = accel(p, v), k2v = accel(add(p, v, h / 2), add(v, k1v, h / 2)), k3v = accel(add(p, add(v, k1v, h / 2), h / 2), add(v, k2v, h / 2)), k4v = accel(add(p, add(v, k2v, h / 2), h), add(v, k3v, h));
      const k1 = v, k2 = add(v, k1v, h / 2), k3 = add(v, k2v, h / 2), k4 = add(v, k3v, h);
      p = p.map((x, i) => x + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
      v = v.map((x, i) => x + (h / 6) * (k1v[i] + 2 * k2v[i] + 2 * k3v[i] + k4v[i]));
    }
    return p;
  };
}

const wrapAngle = (x) => x - 2 * Math.PI * Math.round(x / (2 * Math.PI));
function peakCount(h, thr) { let n = 0; for (let i = 1; i < h.length - 1; i++) if (Math.abs(h[i]) > thr && Math.abs(h[i]) >= Math.abs(h[i - 1]) && Math.abs(h[i]) > Math.abs(h[i + 1])) n++; return n; }

/** The sphere head model, sampled every 15° as if it had been measured (stereo responses of 256 samples). / 구형 머리 모델을 측정한 것처럼 표본화 */
let sphereSetCache = null;
function sphereAsMeasured() {
  if (sphereSetCache) return structuredClone(sphereSetCache);
  const ctx = prepare(makeScene((sc) => { sc.translation.type = 'binaural'; }));
  const items = [];
  const r = 1.5;
  const first = Math.round((r / C) * SR) - 40;
  for (let el = -75; el <= 90; el += 15) {
    for (let az = -180; az < 180; az += el === 90 ? 360 : 15) {
      const a = az * Math.PI / 180, e = el * Math.PI / 180;
      const h = sourceIR(ctx, Float64Array.of(r * Math.cos(e) * Math.sin(a), r * Math.cos(e) * Math.cos(a), r * Math.sin(e), 0, 0)).channels;
      items.push({ az, el, L: h[0].slice(first, first + 256).map((v) => v * r), R: h[1].slice(first, first + 256).map((v) => v * r) });
    }
  }
  sphereSetCache = { name: 'sphere model as a set', sampleRate: SR, items };
  return structuredClone(sphereSetCache);
}

export const CHECKS = [
  // ───────────────────────────── dsp
  { group: 'ui', name: 'space lattice: the coordinate lattice in flat space, true distances along the spokes', run() {
    // flat: every point is centre + step·(i, j, k), 11³ points and 3·10·11² edges / 평탄: 좌표 격자 그대로
    const flat = defaultScene().world;
    const c = [1, -2, 0.5], step = 2, half = 5;
    const F = spaceLattice({ ...flat, geometry: { type: 'euclid' } }, c, step, half);
    if (F.pts.length !== 11 ** 3 || F.lines.length !== 3 * 10 * 11 ** 2) fail(`${F.pts.length} points, ${F.lines.length} lines`);
    let worst = 0;
    for (const q of F.pts) { const u = q.p.map((v, k) => (v - c[k]) / step); worst = Math.max(worst, ...u.map((v) => Math.abs(v - Math.round(v)))); }
    if (worst > 1e-9) fail(`flat lattice off the coordinates by ${worst} steps`);
    // curved: a point's distance from the centre is its length in the flat lattice (the exponential map) / 곡면: 중심까지 거리 = 평탄 격자에서의 길이
    const out = [];
    for (const type of ['sphere', 'hyperbolic', 'nil', 'sl2', 's2r']) {
      const world = { ...flat, geometry: { ...flat.geometry, type, radius: 10 } };
      const L = spaceLattice(world, [0, 0, 0], 1.5, 3);
      let err = 0, used = 0;
      for (const q of L.pts) if (q.r > 0 && q.r * 1.5 < 6) { err = Math.max(err, Math.abs(distance(world, [0, 0, 0], q.p) - q.r * 1.5)); used++; }
      if (!(err < 1e-4)) fail(`${type}: distance off by ${err} m`);
      out.push(`${type} ${used}`);
    }
    const S = spaceLattice({ ...flat, geometry: { ...flat.geometry, type: 'sphere', radius: 2 } }, [0, 0, 0], 1, 5);
    if (S.pts.some((q) => q.r >= Math.PI * 2)) fail('S³ lattice runs past πR');
    return `flat: ${F.pts.length} points on the coordinates; spokes checked (${out.join(', ')} points)`;
  } },
  { group: 'dsp', name: 'FFT convolution equals direct convolution', run() {
    const a = makeBuiltin('noise', { duration: 0.01 }, SR), b = makeBuiltin('noise', { duration: 0.004 }, SR).map((v, i) => v * Math.cos(i));
    const y = convolve(a, b);
    let err = 0;
    for (let n = 0; n < y.length; n += 7) { let s = 0; for (let j = Math.max(0, n - a.length + 1); j <= Math.min(n, b.length - 1); j++) s += b[j] * a[n - j]; err = Math.max(err, Math.abs(s - y[n])); }
    const m = convolveMulti(a, [b, Float32Array.of(0.5)]);
    let err2 = 0;
    for (let n = 0; n < y.length; n++) err2 = Math.max(err2, Math.abs(m[0][n] - y[n]));
    for (let n = 0; n < a.length; n++) err2 = Math.max(err2, Math.abs(m[1][n] - 0.5 * a[n]));
    if (err > 1e-5 || err2 > 1e-5) fail(`max error ${err}, overlap-add ${err2}`);
    return `max error ${err.toExponential(1)}, overlap-add ${err2.toExponential(1)}`;
  } },
  { group: 'dsp', name: 'band kernels sum to a pure delay', run() {
    const { kernels, delay } = bandKernels([500, 2000, 8000], SR);
    let err = 0;
    for (let i = 0; i < kernels[0].length; i++) { let s = 0; for (const k of kernels) s += k[i]; err = Math.max(err, Math.abs(s - (i === delay ? 1 : 0))); }
    if (err > 1e-6) fail(`sum differs from an impulse by ${err}`);
    return `${kernels.length} bands, delay ${delay} samples, error ${err.toExponential(1)}`;
  } },
  { group: 'io', name: 'WAV 32-bit float round trip, 16/24-bit decode, resampling', run() {
    const L = makeBuiltin('noise', { duration: 0.05 }, SR), R = makeBuiltin('sweep', { duration: 0.05 }, SR);
    const back = decodeWav(encodeWavFloat({ channels: [L, R], sampleRate: SR }));
    if (back.sampleRate !== SR || back.channels.length !== 2 || back.channels[0].length !== L.length) fail('header mismatch');
    for (let i = 0; i < L.length; i++) if (back.channels[0][i] !== L[i] || back.channels[1][i] !== R[i]) fail(`sample ${i} differs`);
    // hand-made 16-bit and 24-bit PCM files / 손으로 만든 16·24비트 PCM
    for (const bits of [16, 24]) {
      const n = 100, bytes = bits / 8;
      const ab = new ArrayBuffer(44 + n * bytes); const dv = new DataView(ab);
      'RIFF'.split('').forEach((ch, i) => dv.setUint8(i, ch.charCodeAt(0))); dv.setUint32(4, 36 + n * bytes, true);
      'WAVEfmt '.split('').forEach((ch, i) => dv.setUint8(8 + i, ch.charCodeAt(0)));
      dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 44100, true); dv.setUint32(28, 44100 * bytes, true); dv.setUint16(32, bytes, true); dv.setUint16(34, bits, true);
      'data'.split('').forEach((ch, i) => dv.setUint8(36 + i, ch.charCodeAt(0))); dv.setUint32(40, n * bytes, true);
      const full = 2 ** (bits - 1);
      for (let i = 0; i < n; i++) { const v = Math.round(Math.sin(i / 5) * (full - 1)); if (bits === 16) dv.setInt16(44 + i * 2, v, true); else { dv.setUint8(44 + i * 3, v & 255); dv.setUint8(45 + i * 3, (v >> 8) & 255); dv.setInt8(46 + i * 3, v >> 16); } }
      const d = decodeWav(ab);
      for (let i = 0; i < n; i++) if (Math.abs(d.channels[0][i] - Math.sin(i / 5)) > 2 / full + 1e-4) fail(`${bits}-bit sample ${i}: ${d.channels[0][i]}`);
      if (d.sampleRate !== 44100) fail('sample rate');
    }
    const tone = new Float32Array(4410); for (let i = 0; i < tone.length; i++) tone[i] = Math.sin((2 * Math.PI * 1000 * i) / 44100);
    const rs = resample(tone, 44100, SR);
    let e = 0; for (let i = 400; i < rs.length - 400; i++) e = Math.max(e, Math.abs(rs[i] - Math.sin((2 * Math.PI * 1000 * i) / SR)));
    if (e > 2e-3) fail(`resampled 1 kHz tone error ${e}`);
    return `float round trip exact; 44.1 → 48 kHz tone error ${e.toExponential(1)}`;
  } },
  { group: 'io', name: 'scene document survives save and load', run() {
    const s = withSource(defaultScene(), [1, 2, 1.5], { type: 'clicks' }, { motion: { type: 'line', to: [5, 2, 1.5], duration: 3, start: 0 } });
    s.world.dimension = 4.25; s.listener.type = 'wall'; s.translation.type = 'binaural';
    const text = serializeScene(s);
    const again = normalizeScene(JSON.parse(text));
    if (serializeScene(again) !== text) fail('second serialisation differs from the first');
    let threw = false; try { normalizeScene({ format: 'other' }); } catch { threw = true; }
    if (!threw) fail('a foreign file was accepted');
    return `${text.length} characters, version ${again.version}`;
  } },

  // ───────────────────────────── free space, n = 3
  { group: 'free space', name: 'n = 3: delay r/c, gain 1/r, filter is the identity', run() {
    const out = [];
    for (const r of [1, 10, 37.3]) {
      const h = irOf(makeScene(), [0, r, 0]);
      const m = sum2(h).map((v) => v / Math.SQRT2); // source straight ahead: L = R = cos 45° / 정면: 좌우 같음
      out.push(near(centroid(m), (r / C) * SR, 0.02, `r=${r} m delay [samples]`));
      let dc = 0; for (const v of m) dc += v;
      near(dc * r, 1, 1e-3, `r=${r} gain×r`);
      for (const f of [100, 1000, 5000, 12000]) near(dB(respAt(m, f) * r), 0, 0.05, `r=${r} |H(${f} Hz)|·r [dB]`);
    }
    return out.join('; ');
  } },

  // ───────────────────────────── dimension
  { group: 'dimension', name: 'spectral slope is 3·(n − 3) dB per octave (n = 1, 2, 2.5, 4, 5)', run() {
    const out = [];
    for (const n of [1, 2, 2.5, 4, 5]) {
      const h = sum2(irOf(makeScene((s) => { s.world.dimension = n; s.world.nearField = false; }), [0, 10, 0]));
      const slope = (dB(respAt(h, 4000)) - dB(respAt(h, 250))) / 4;
      out.push(near(slope, 3.0103 * (n - 3), 0.08, `n=${n} slope [dB/oct]`));
    }
    return out.join('; ');
  } },
  { group: 'dimension', name: 'distance loss is r^(−(n−1)/2); unit gain at the reference point for every n', run() {
    const out = [];
    for (const n of [1, 2, 3, 4, 5]) {
      const mk = (r) => sum2(irOf(makeScene((s) => { s.world.dimension = n; s.world.nearField = false; }), [0, r, 0]));
      const ratio = dB(respAt(mk(20), 1000) / respAt(mk(5), 1000));
      out.push(near(ratio, -6.0206 * (n - 1), 0.03, `n=${n} 5→20 m [dB]`));
      near(dB(respAt(mk(1), 1000) / Math.SQRT2), 0, 0.03, `n=${n} gain at 1 m, 1 kHz [dB]`);
    }
    return out.join('; ');
  } },
  { group: 'dimension', name: 'n = 5 with the near term matches the exact Green\'s function (1 − ikr)·e^{ikr}/r³', run() {
    const out = [];
    for (const r of [0.3, 1, 4]) {
      const h = sum2(irOf(makeScene((s) => { s.world.dimension = 5; s.world.medium.lowCut = 1; }), [0, r, 0]));
      for (const f of [60, 250, 1000, 4000]) {
        const w = 2 * Math.PI * f, wRef = 2 * Math.PI * 1000;
        const exact = Math.pow(r, -2) * Math.hypot(w / wRef, C / (wRef * r)) * Math.SQRT2;
        const d = dB(respAt(h, f) / exact);
        if (Math.abs(d) > 0.15) fail(`r=${r} m, ${f} Hz: ${d.toFixed(3)} dB from exact`);
        if (f === 60) out.push(`r=${r} m, 60 Hz (kr=${((w * r) / C).toFixed(2)}): ${d.toFixed(3)} dB`);
      }
    }
    return out.join('; ');
  } },
  { group: 'dimension', name: 'n = 2 leaves a tail after the sound has ended, n = 3 does not', run() {
    const tail = (n) => { const h = sum2(irOf(makeScene((s) => { s.world.dimension = n; s.world.medium.lowCut = 2; }), [0, 3, 0])); const p = peakOf(h); let e = 0; for (let i = p.index + 48; i < p.index + 960; i++) e += (h[i] || 0) ** 2; return Math.sqrt(e) / p.value; };
    const t2 = tail(2), t3 = tail(3), t4 = tail(4);
    // half-integral kernel: h[k]/h[0] = Γ(k + ½)/(Γ(½)·k!) ≈ 1/√(πk) / 반적분 커널의 꼬리
    const h2 = sum2(irOf(makeScene((s) => { s.world.dimension = 2; s.world.nearField = false; s.world.medium.lowCut = 0.5; }), [0, ((420 - 0.25) / SR) * C, 0])); // the kernel itself delays by α/2 = −¼ sample: lands on sample 420 / 커널 자체 지연 α/2 포함해 420번 표본
    const p = peakOf(h2);
    const ratio = h2[p.index + 100] / h2[p.index];
    near(ratio, 1 / Math.sqrt(Math.PI * 100), 0.004, 'n=2 tail at 100 samples / peak');
    if (!(t2 > 0.3 && t3 < 1e-3 && t4 > 1e-3)) fail(`tail energy n=2 ${t2}, n=3 ${t3}, n=4 ${t4}`);
    return `tail/peak: n=2 ${t2.toFixed(3)}, n=3 ${t3.toExponential(1)}, n=4 ${t4.toFixed(4)}; n=2 kernel follows 1/√(πk): ${ratio.toFixed(4)}`;
  } },
  { group: 'dimension', name: 'extra coordinate (w) lengthens the path in n = 4', run() {
    const s = makeScene((sc) => { sc.world.dimension = 4; sc.listener.position = [0, 0, 0, 3, 0]; });
    const h = sum2(sourceIR(prepare(s), Float64Array.of(0, 4, 0, 0, 0)).channels);
    const s3 = makeScene((sc) => { sc.listener.position = [0, 0, 0, 3, 0]; });
    const h3 = sum2(sourceIR(prepare(s3), Float64Array.of(0, 4, 0, 0, 0)).channels);
    return `${near(centroid(h3), (4 / C) * SR, 0.02, 'n=3 ignores w: delay')}; ${near(peakOf(h).index, (5 / C) * SR, 1.5, 'n=4 delay for r=5 [samples]')}`;
  } },

  // ───────────────────────────── medium
  { group: 'medium', name: 'absorption curve: loss per metre at the band centres', run() {
    const s = makeScene((sc) => { sc.world.medium.absorption = { freqs: [250, 1000, 4000, 16000], dBPerMeter: [0.001, 0.005, 0.03, 0.2] }; });
    const r = 100;
    const h = sum2(irOf(s, [0, r, 0])).map((v) => v / Math.SQRT2);
    const out = [];
    [[125, 0.001], [1000, 0.005], [4000, 0.03], [14000, 0.2]].forEach(([f, a]) => out.push(near(dB(respAt(h, f) * r), -a * r, 0.25, `${f} Hz over ${r} m [dB]`)));
    const c2 = makeScene((sc) => { sc.world.medium.soundSpeed = 1500; });
    out.push(near(centroid(sum2(irOf(c2, [0, 30, 0]))), (30 / 1500) * SR, 0.02, 'c=1500 m/s delay'));
    return out.join('; ');
  } },

  { group: 'medium', name: 'medium presets: speeds and loss tables against hand-worked numbers; a file from before has air', run() {
    const out = [];
    const rel = (got, want, tol, label) => { if (!(Math.abs(got / want - 1) <= tol)) fail(`${label}: got ${got}, expected ${want} within ${tol * 100} %`); };
    // worked by hand from the formulas in core/media.js (dB/m at 250, 1 k, 4 k, 16 k Hz) / 식에서 손으로 계산한 값
    const want = { water: [1.357e-8, 2.171e-7, 3.474e-6, 5.559e-5], sea: [1.016e-5, 6.90e-5, 2.820e-4, 2.769e-3], helium: [2.87e-6, 4.59e-5, 7.35e-4, 1.18e-2] };
    for (const k of Object.keys(want)) want[k].forEach((v, i) => rel(MEDIA[k].absorption.dBPerMeter[i], v, 0.01, `${k} loss at ${MEDIA[k].absorption.freqs[i]} Hz`));
    out.push('water, sea, helium loss tables within 1 %');
    // ideal gas: c = √(γRT/M) at 20 °C / 이상 기체의 음속
    const gas = (gamma, M) => Math.sqrt((gamma * 8.314462 * 293.15) / M);
    out.push(near(MEDIA.helium.soundSpeed, gas(5 / 3, 0.004003), 1, 'helium c [m/s]'), near(MEDIA.sf6.soundSpeed, gas(1.094, 0.14606), 1, 'SF6 c [m/s]'), near(MEDIA.air.soundSpeed, gas(1.4, 0.028965), 1, 'air c [m/s]'));
    const w = makeScene((sc) => { applyMediumPreset(sc.world.medium, 'water'); });
    if (w.world.medium.preset !== 'water') fail(`preset after normalizing: ${w.world.medium.preset}`);
    out.push(near(centroid(sum2(irOf(w, [0, 30, 0]))), (30 / 1481) * SR, 0.02, 'water: delay over 30 m [samples]'));
    const again = normalizeScene(JSON.parse(serializeScene(w)));
    if (again.world.medium.preset !== 'water' || again.world.medium.density !== 998) fail('water does not survive the scene file');
    again.world.medium.soundSpeed = 1400;
    if (normalizeScene(again).world.medium.preset !== 'custom') fail('a changed speed must read as custom');
    // a file written before density, material and head existed / 밀도·재질·머리가 생기기 전의 파일
    const old = JSON.parse(serializeScene(defaultScene()));
    delete old.world.medium.density; delete old.world.medium.preset; delete old.world.shape.material; delete old.translation.head;
    old.world.shape.walls = [{ points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]] }];
    const o = normalizeScene(old);
    if (o.world.medium.preset !== 'air' || o.world.medium.density !== 1.204 || o.world.shape.material !== 'none' || o.world.shape.walls[0].material !== null || o.translation.head !== 'air') fail('an older file does not load as air / no material / head in air');
    const lie = JSON.parse(serializeScene(defaultScene())); lie.world.medium.preset = 'water';
    if (normalizeScene(lie).world.medium.preset !== 'air') fail('the preset name must follow the numbers');
    out.push('older file → air, no material, head in air; preset name follows the numbers');
    return out.join('; ');
  } },
  { group: 'medium', name: 'wall materials: R from the impedances; a wall of the medium itself vanishes; pool surface inverts, floor loses', run() {
    const water = { soundSpeed: 1481, density: 998 }, air = { soundSpeed: 343, density: 1.204 };
    const out = [
      near(wallReflection('air', water), -0.999441, 2e-6, 'air seen from water'),
      near(wallReflection('concrete', water), 0.69329, 1e-4, 'concrete seen from water'),
      near(wallReflection('concrete', air), 1 - (2 * 343 * 1.204) / (2400 * 3400), 1e-7, 'concrete seen from air'),
      near(wallReflection('water', water), 0, 1e-12, 'water seen from water'),
    ];
    if (wallReflection('none', water) !== null) fail('no material must give no factor');
    const inWater = (mod) => makeScene((s) => { s.world.medium.soundSpeed = 1481; s.world.medium.density = 998; s.world.shape = { ...s.world.shape, size: [4, 3, 2.5], wallAbsorption: 0, maxOrder: 6 }; s.listener.position = [2, 1.5, 0.8, 0, 0]; s.render.irLength = 0.05; mod(s); });
    const paths = (sc, from = [2, 1.5, 1.5], reach = 1e9) => { const ctx = prepare(sc), P = allocPaths(ctx.provider.count, ctx.basis.K); ctx.provider.evaluate(Float64Array.of(...from, 0, 0), P); const o = []; for (let i = 0; i < P.count; i++) if (P.gain[i * ctx.basis.K] !== 0 && P.delay[i] * sc.world.medium.soundSpeed < reach) o.push([P.delay[i] * sc.world.medium.soundSpeed, P.gain[i * ctx.basis.K]]); return o.sort((x, y) => x[0] - y[0] || x[1] - y[1]); };
    // a room whose walls are the medium: nothing comes back / 벽이 매질과 같으면 돌아오는 것이 없음
    const none = paths(inWater((s) => { s.world.shape.type = 'room'; s.world.shape.material = 'water'; }));
    if (none.length !== 1) fail(`water walls in water: ${none.length} paths, expected the direct one only`);
    out.push(near(none[0][1], 1 / 0.7, 1e-6, 'water walls in water: only the direct sound, gain'));
    // the box room and six polygons agree, wall absorption on top / 상자 방과 다각형 여섯 장이 일치
    const a = paths(inWater((s) => { s.world.shape.type = 'room'; s.world.shape.material = 'concrete'; s.world.shape.wallAbsorption = 0.1; s.world.shape.maxOrder = 40; }), [3.1, 2.2, 1.7], 6.5);
    const b = paths(inWater((s) => { s.world.shape.type = 'walls'; s.world.shape.material = 'concrete'; s.world.shape.wallAbsorption = 0.1; s.world.shape.walls = wallPresets(s.world.shape).box; }), [3.1, 2.2, 1.7], 6.5);
    if (a.length !== b.length || a.length < 20) fail(`concrete under water: ${a.length} paths in the room, ${b.length} from the polygons`);
    let worst = 0; a.forEach((x, i) => { worst = Math.max(worst, Math.abs(x[0] - b[i][0]), Math.abs(x[1] - b[i][1])); });
    if (!(worst < 1e-5)) fail(`concrete under water: room and polygons differ by ${worst.toExponential(2)}`);
    const first = a.find((x) => x[0] > 2.6); // nearest wall reflection has one bounce / 가장 가까운 반사는 한 번 튕김
    out.push(`room = polygons over ${a.length} paths (${worst.toExponential(1)})`, near(a[1][1] * a[1][0], 0.69329 * Math.sqrt(0.9), 1e-4, 'first reflection, gain × length'));
    if (!first) fail('no later path');
    // pool: source above the listener; floor image 2.3 m, surface image 2.7 m / 수영장: 바닥 상 2.3 m, 수면 상 2.7 m
    const pool = paths(inWater((s) => { s.world.shape.type = 'walls'; s.world.shape.walls = wallPresets(s.world.shape).pool; }));
    out.push(near(pool[0][0], 0.7, 1e-9, 'pool direct [m]'), near(pool[1][0], 2.3, 1e-9, 'floor path [m]'), near(pool[1][1] * 2.3, 0.69329, 1e-4, 'floor: gain × length'), near(pool[2][0], 2.7, 1e-9, 'surface path [m]'), near(pool[2][1] * 2.7, -0.999441, 1e-5, 'surface: gain × length'));
    // the same pool filled with air: the top is no wall at all / 공기로 채우면 윗면은 벽이 아님
    const dry = paths(makeScene((s) => { s.world.shape = { ...s.world.shape, type: 'walls', size: [4, 3, 2.5], wallAbsorption: 0, maxOrder: 1 }; s.world.shape.walls = wallPresets(s.world.shape).pool; s.listener.position = [2, 1.5, 0.8, 0, 0]; }));
    if (dry.some((x) => Math.abs(x[0] - 2.7) < 1e-6)) fail('pool in air: the open top reflects');
    out.push(near(dry[1][1] * 2.3, 1 - (2 * 343 * 1.204) / (2400 * 3400), 1e-6, 'pool in air, floor: gain × length'));
    return out.join('; ');
  } },
  { group: 'translation', name: 'binaural head in the medium: the time difference scales with 1/c; the default head stays in air', run() {
    const itd = (mod, x = 3) => { const h = irOf(makeScene((sc) => { sc.translation.type = 'binaural'; mod(sc); }), [x, 0, 0]); return (centroid(h[0].subarray(0, 600)) - centroid(h[1].subarray(0, 600))) / SR * 1e6; };
    const air = itd(() => {});
    const adapted = itd((sc) => { applyMediumPreset(sc.world.medium, 'water'); sc.world.medium.absorption = { freqs: [1000], dBPerMeter: [0] }; });
    const wet = itd((sc) => { applyMediumPreset(sc.world.medium, 'water'); sc.world.medium.absorption = { freqs: [1000], dBPerMeter: [0] }; sc.translation.head = 'medium'; });
    const slow = itd((sc) => { sc.world.medium.soundSpeed = 171.5; sc.translation.head = 'medium'; }, 1.5); // 1.5 m: the same arrival sample as 3 m in air / 공기 3 m와 같은 도착 표본
    return `${near(adapted, air, 1, 'head at home in water: time difference [µs]')}; ${near(wet / air, 343 / 1481, 0.006, 'human head in water: ratio to air')}; ${near(slow / air, 2, 0.04, 'at half the speed of sound: ratio')}`;
  } },

  // ───────────────────────────── room
  { group: 'room', name: 'first reflections arrive from the mirror images with gain √(1−α)/r', run() {
    const s = makeScene((sc) => { sc.world.shape = { type: 'room', size: [6, 8, 3], maxOrder: 1, wallAbsorption: 0.36 }; sc.listener.position = [3, 2, 1.5, 0, 0]; });
    const src = [3, 5, 1.5];
    const h = sum2(irOf(s, src));
    const out = [];
    // direct 3 m; back wall y=8: image y=11 → 9 m; front wall y=0: image y=−5 → 7 m; floor/ceiling: √(9+9)=4.243 m; side walls: √(9+36)=6.708 m
    const expect = [[3, 1, Math.SQRT2], [9, 0.8, Math.SQRT2], [7, 0.8, Math.SQRT2], [Math.sqrt(18), 0.8, 2 * Math.SQRT2], [Math.sqrt(45), 0.8, 2 * (Math.cos(((1 + 6 / Math.sqrt(45)) * Math.PI) / 4) + Math.sin(((1 + 6 / Math.sqrt(45)) * Math.PI) / 4))]];
    for (const [r, beta, pan] of expect) {
      const at = Math.round((r / C) * SR);
      let dc = 0; for (let i = at - 10; i <= at + 10; i++) dc += h[i];
      out.push(near(dc, (beta * pan) / r, 2e-3, `r=${r.toFixed(2)} m`));
    }
    return out.join('; ');
  } },
  { group: 'room', name: 'spectral peaks sit at (c/2)·√((nx/Lx)²+(ny/Ly)²+(nz/Lz)²)', run() {
    const size = [5, 3.2, 2.2];
    const T = 0.6;
    const s = makeScene((sc) => { sc.world.shape = { type: 'room', size, maxOrder: 200, wallAbsorption: 0.02 }; sc.listener.position = [4.3, 2.6, 1.9, 0, 0]; sc.render.irLength = T; });
    const ctx = prepare(s);
    const h = sum2(sourceIR(ctx, Float64Array.of(0.6, 0.5, 0.4, 0, 0)).channels).slice(0, Math.round(T * SR));
    for (let i = 0; i < h.length; i++) h[i] *= 0.5 + 0.5 * Math.cos((Math.PI * i) / h.length);
    const { mag, df } = magnitudeSpectrum(h, SR, 1 << 19);
    const modes = [[1, 0, 0], [0, 1, 0], [1, 1, 0], [2, 0, 0], [0, 0, 1], [0, 1, 1]]; // modes with no neighbour within 4 Hz / 4 Hz 안에 이웃이 없는 모드
    const sorted = Array.from(mag.subarray(Math.round(25 / df), Math.round(95 / df))).sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    const out = [`${ctx.provider.count} images`];
    for (const [a, b, c] of modes) {
      const f = (C / 2) * Math.hypot(a / size[0], b / size[1], c / size[2]);
      let best = 0, at = 0;
      for (let i = Math.round((f - 2.4) / df); i <= Math.round((f + 2.4) / df); i++) if (mag[i] > best) { best = mag[i]; at = i; }
      out.push(`${near(at * df, f, 0.8, `mode ${a}${b}${c} [Hz]`)}, ${(best / median).toFixed(1)}× median`);
      if (!(mag[at] > mag[at - 1] && mag[at] > mag[at + 1])) fail(`mode ${a}${b}${c}: no local maximum within ±2.4 Hz of ${f.toFixed(2)} Hz`);
      if (!(best > 1.4 * median)) fail(`mode ${a}${b}${c}: peak only ${(best / median).toFixed(2)}× the median level`);
    }
    return out.join('; ');
  } },

  // ───────────────────────────── torus
  { group: 'torus', name: 'echoes return at lattice distances / c (multiples of L/c on the axes), upright and unflipped', run() {
    const size = [6, 9.5, 14];
    const s = makeScene((sc) => { sc.world.shape = { type: 'torus', size, maxOrder: 3, wallAbsorption: 0 }; sc.listener.position = [3, 4, 5, 0, 0]; sc.render.irLength = 0.08; });
    const h = sum2(irOf(s, [3, 4, 5.05]));
    const out = [];
    const pan = (sx) => { const a = ((sx + 1) * Math.PI) / 4; return Math.cos(a) + Math.sin(a); };
    const cases = [['Lx', 6, 2 * pan(1) / 6], ['Ly', 9.5, 2 * pan(0) / 9.5], ['2·Lx', 12, 2 * pan(1) / 12], ['√(Lx²+Ly²)', Math.hypot(6, 9.5), 4 * pan(6 / Math.hypot(6, 9.5)) / Math.hypot(6, 9.5)]];
    for (const [label, d, amp] of cases) {
      const at = (d / C) * SR;
      const p = peakOf(h, Math.round(at) - 6, Math.round(at) + 7);
      if (Math.abs(p.index - at) > 1.2 || h[p.index] <= 0) fail(`${label}: peak at sample ${p.index}, expected ${at.toFixed(1)}, value ${h[p.index]}`);
      let dc = 0; for (let i = Math.round(at) - 10; i <= Math.round(at) + 10; i++) dc += h[i];
      out.push(near(dc, amp, 3e-3, `${label} = ${d.toFixed(2)} m at ${((d / C) * 1000).toFixed(2)} ms, summed amplitude`));
    }
    // nothing arrives where a mirror room would echo (first wall bounce along x: 2·3 = 6 m is taken; along y: 2·4 = 8 m) / 거울 방이라면 메아리가 있을 자리는 비어 있음
    const quiet = peakOf(h, Math.round((8 / C) * SR) - 20, Math.round((8 / C) * SR) + 20).value;
    if (quiet > 1e-4) fail(`unexpected arrival at 8 m: ${quiet}`);
    return out.join('; ');
  } },
  { group: 'torus', name: 'leaving through one face is the same as entering through the opposite one', run() {
    const mk = (x) => { const s = makeScene((sc) => { sc.world.shape = { type: 'torus', size: [5, 5, 5], maxOrder: 2, wallAbsorption: 0 }; sc.listener.position = [1, 2, 2, 0, 0]; sc.render.irLength = 0.05; }); return sum2(irOf(s, [x, 2.5, 2])); };
    const a = mk(4.5), b = mk(-0.5), c = mk(9.5);
    let e = 0; for (let i = 0; i < a.length; i++) e = Math.max(e, Math.abs(a[i] - b[i]), Math.abs(a[i] - c[i]));
    if (e > 1e-6) fail(`responses differ by ${e}`);
    return `x = 4.5, −0.5 and 9.5 give the same response (difference ${e.toExponential(1)})`;
  } },

  // ───────────────────────────── wall listener
  { group: 'wall listener', name: 'an impulse smears from the nearest to the farthest wall distance', run() {
    const L = 4;
    const out = [];
    for (const src of [[2, 2, 2], [1, 1.5, 2.5]]) {
      const s = makeScene((sc) => { sc.world.shape = { type: 'room', size: [L, L, L], maxOrder: 6, wallAbsorption: 0.2 }; sc.listener = { type: 'wall', position: [2, 2, 2, 0, 0], yaw: 0, wall: { patchSize: 0.04, reflective: false } }; });
      const h = sum2(irOf(s, src));
      const p = peakOf(h).value;
      let first = 0, last = h.length - 1;
      while (Math.abs(h[first]) < 1e-3 * p) first++;
      while (Math.abs(h[last]) < 1e-4 * p) last--;
      const dMin = Math.min(...src.map((v) => Math.min(v, L - v)));
      const dMax = Math.hypot(...src.map((v) => Math.max(v, L - v)));
      out.push(near((first / SR) * C, dMin, 0.08, `source ${src.join(',')}: smear starts [m]`), near((last / SR) * C, dMax, 0.12, 'ends [m]'));
    }
    return out.join('; ');
  } },
  { group: 'wall listener', name: 'sharpest at the centre of a cube; position is heard as timbre', run() {
    const L = 4;
    const width = (src) => {
      const s = makeScene((sc) => { sc.world.shape = { type: 'room', size: [L, L, L], maxOrder: 6, wallAbsorption: 0.2 }; sc.listener = { type: 'wall', position: [2, 2, 2, 0, 0], yaw: 0, wall: { patchSize: 0.05, reflective: false } }; });
      const h = sum2(irOf(s, src));
      let e = 0, m1 = 0, m2 = 0;
      for (let i = 0; i < h.length; i++) { const w = h[i] * h[i]; e += w; m1 += w * i; }
      m1 /= e;
      for (let i = 0; i < h.length; i++) m2 += h[i] * h[i] * (i - m1) * (i - m1);
      return (Math.sqrt(m2 / e) / SR) * 1000;
    };
    const centre = width([2, 2, 2]);
    const others = [[2.6, 2, 2], [1, 1.5, 2.5], [0.5, 0.5, 0.5], [3.5, 2, 2]].map(width);
    if (!others.every((w) => w > centre * 1.05)) fail(`rms width at the centre ${centre.toFixed(3)} ms is not the smallest: ${others.map((w) => w.toFixed(3)).join(', ')}`);
    return `rms width of the response: centre ${centre.toFixed(3)} ms; off-centre ${others.map((w) => w.toFixed(3)).join(', ')} ms`;
  } },
  { group: 'wall listener', name: 'reflective wall: pressure doubles at the wall; stereo follows the side that was hit', run() {
    const mk = (reflective, src) => irOf(makeScene((sc) => { sc.world.shape = { type: 'room', size: [4, 4, 4], maxOrder: 1, wallAbsorption: 0 }; sc.listener = { type: 'wall', position: [2, 2, 2, 0, 0], yaw: 0, wall: { patchSize: 0.1, reflective } }; sc.render.irLength = 0.05; }), src);
    // the first arrival (nearest wall, 0.5 m) carries twice the pressure when the wall reflects / 가장 가까운 벽의 첫 도착은 반사 벽에서 두 배
    const win = (h) => { let s = 0; for (let i = 0; i < Math.round((0.9 / C) * SR); i++) s += h[i]; return s; };
    const a = sum2(mk(false, [3.5, 2, 2])), r = sum2(mk(true, [3.5, 2, 2]));
    const ratio = win(r) / win(a);
    const hr = mk(false, [3.5, 2, 2]);
    const e = (c) => { let s = 0; for (const v of c) s += v * v; return s; };
    const lr = dB(Math.sqrt(e(hr[1]) / e(hr[0])));
    if (!(lr > 3)) fail(`source near the right wall: right/left only ${lr.toFixed(2)} dB`);
    return `${near(ratio, 2, 0.02, 'reflective / absorbing first arrival')}; source near the right wall: right is ${lr.toFixed(1)} dB above left`;
  } },

  // ───────────────────────────── moving sources
  { group: 'doppler', name: 'approaching source is heard at f·c/(c−v), receding at f·c/(c+v)', run() {
    const out = [];
    for (const [from, to, sign] of [[-40, 20, -1], [60, 120, 1]]) {
      const s = withSource(makeScene((sc) => { sc.listener.position = [0, 50, 0, 0, 0]; }), [0, from, 0], { type: 'tone', params: { duration: 2, frequency: 1000 } }, { motion: { type: 'line', to: [0, to, 0], duration: 2, start: 0 } });
      const r = renderScene(s, new Map());
      const delay = Math.abs(50 - from) / C;
      const f = zeroCrossFreq(r.channels[0], delay + 0.3, delay + 1.3);
      out.push(near(f, (1000 * C) / (C + sign * 30), 0.02, sign < 0 ? 'approaching at 30 m/s [Hz]' : 'receding at 30 m/s [Hz]'));
    }
    out.push(`(reception-time delay would give ${(1000 * (1 + 30 / C)).toFixed(2)} Hz)`);
    return out.join('; ');
  } },
  { group: 'doppler', name: 'a "moving" source that stays put matches the fixed-source render within 1 % (room, n = 4, air, both translations)', run() {
    const out = [];
    for (const type of ['stereo', 'binaural']) {
      const base = (motion) => { const sc = defaultScene(); sc.world.dimension = 4; sc.world.shape.maxOrder = 3; sc.translation.type = type; sc.listener.yaw = 30; return withSource(sc, [2, 3.5, 1.2], { type: 'noise', params: { duration: 0.1 } }, { motion }); };
      const a = renderScene(base({ type: 'fixed' }), new Map()).channels;
      const b = renderScene(base({ type: 'line', to: [2, 3.5, 1.2], duration: 1, start: 0 }), new Map()).channels;
      let err = 0, peak = 0;
      for (let ch = 0; ch < 2; ch++) for (let i = 0; i < Math.min(a[ch].length, b[ch].length); i++) { err = Math.max(err, Math.abs(a[ch][i] - b[ch][i])); peak = Math.max(peak, Math.abs(a[ch][i])); }
      // the two renderers use different interpolators; with white noise tilted +3 dB/oct they differ in the top octave / 두 렌더러의 보간기가 달라 최상위 옥타브에서 차이가 남
      if (!(err / peak < 1e-2)) fail(`${type}: difference ${(err / peak).toExponential(2)} of the peak`);
      out.push(`${type}: difference ${(err / peak).toExponential(1)} of the peak`);
    }
    return out.join('; ');
  } },

  // ───────────────────────────── translation
  { group: 'translation', name: 'stereo: equal-power pan by the lateral component, follows the listener\'s yaw', run() {
    const e = (h) => { let s = 0; for (const v of h) s += v; return s; };
    const at = (pos, yaw) => { const h = irOf(makeScene((sc) => { sc.listener.yaw = yaw; }), pos); return [e(h[0]) * Math.hypot(...pos), e(h[1]) * Math.hypot(...pos)]; };
    const front = at([0, 2, 0], 0), right = at([2, 0, 0], 0), turned = at([0, 2, 0], 90), up = at([0, 0, 2], 0), diag = at([1, 1, 0], 0);
    near(front[0], Math.SQRT1_2, 1e-3, 'front L'); near(front[1], Math.SQRT1_2, 1e-3, 'front R');
    near(right[0], 0, 1e-3, 'right L'); near(right[1], 1, 1e-3, 'right R');
    near(turned[0], 1, 1e-3, 'facing +x, source at +y: L'); near(up[0], Math.SQRT1_2, 1e-3, 'above L');
    near(diag[0] ** 2 + diag[1] ** 2, 1, 1e-3, 'power at 45°');
    return 'front 0.707/0.707, right 0/1, yaw 90° puts +y on the left, above is centred, power constant';
  } },
  { group: 'translation', name: 'binaural (sphere model): arrival-time and level difference for a source on the right', run() {
    const s = makeScene((sc) => { sc.translation.type = 'binaural'; });
    const h = irOf(s, [3, 0, 0]);
    const itd = (centroid(h[0].subarray(0, 600)) - centroid(h[1].subarray(0, 600))) / SR * 1e6;
    const ild = dB(respAt(h[1], 6000) / respAt(h[0], 6000));
    const f = irOf(s, [0, 3, 0]);
    let d = 0; for (let i = 0; i < 600; i++) d = Math.max(d, Math.abs(f[0][i] - f[1][i]));
    if (d > 1e-6) fail(`front source: ears differ by ${d}`);
    near(dB(respAt(f[0], 100) * 3), 0, 0.3, 'front, 100 Hz gain [dB]');
    if (!(itd > 600 && itd < 950)) fail(`interaural time difference ${itd.toFixed(0)} µs`);
    if (!(ild > 8)) fail(`level difference at 6 kHz ${ild.toFixed(1)} dB`);
    return `low-frequency time difference ${itd.toFixed(0)} µs (rigid sphere: 3a/c = ${((3 * 0.0875 / 343) * 1e6).toFixed(0)} µs; Woodworth high-frequency value ${((0.0875 / 343) * (1 + Math.PI / 2) * 1e6).toFixed(0)} µs), level difference at 6 kHz ${ild.toFixed(1)} dB, front source identical in both ears`;
  } },

  // ───────────────────────────── boundaries chosen per axis
  { group: 'boundaries', name: 'custom axes reproduce the named shapes (hard³ = room, wrap³ = torus, open³ = free)', run() {
    const out = [];
    for (const [type, axes] of [['room', ['hard', 'hard', 'hard']], ['torus', ['wrap', 'wrap', 'wrap']], ['free', ['open', 'open', 'open']]]) {
      const mk = (custom) => { const sc = defaultScene(); sc.world.shape.type = custom ? 'custom' : type; sc.world.shape.axes = axes; sc.world.shape.maxOrder = 4; return normalizeScene(sc); };
      const a = irOf(mk(false), [2, 3.5, 1.2]), b = irOf(mk(true), [2, 3.5, 1.2]);
      let err = 0, peak = 0;
      for (let ch = 0; ch < 2; ch++) for (let i = 0; i < a[ch].length; i++) { err = Math.max(err, Math.abs(a[ch][i] - (b[ch][i] || 0))); peak = Math.max(peak, Math.abs(a[ch][i])); }
      if (a[0].length !== b[0].length || err > 1e-9 * peak) fail(`${type}: differs by ${err}`);
      out.push(`${type} identical`);
    }
    return out.join('; ');
  } },
  { group: 'boundaries', name: 'soft wall: the reflection is inverted, and the sound vanishes at the wall', run() {
    const mk = (kind, lis, yaw = 0) => makeScene((sc) => { sc.world.shape = { type: 'custom', size: [6, 5, 4], maxOrder: 1, wallAbsorption: 0, axes: [kind, 'open', 'open'] }; sc.listener.position = [lis, 2, 2, 0, 0]; sc.listener.yaw = yaw; });
    const out = [];
    // source at x = 2, listener at x = 4: the image across x = 0 is 6 m away, the one across x = 6 also 6 m / 두 거울상 모두 6 m
    for (const kind of ['hard', 'soft']) {
      const h = sum2(irOf(mk(kind, 4), [2, 2, 2]));
      const n = Math.round((6 / C) * SR);
      let v = 0; for (let i = n - 8; i <= n + 8; i++) v += h[i];
      out.push(near(v, (kind === 'soft' ? -2 : 2) / 6, 2e-3, `${kind} wall, both first reflections together`));
    }
    // 2 mm from the wall, facing along it so that both arrivals land in the middle: direct sound and reflection cancel / 벽에서 2 mm: 직접음과 반사음이 상쇄
    const first = (kind) => { const h = sum2(irOf(mk(kind, 0.002, 90), [2, 2, 2])); const n = Math.round((2 / C) * SR); let v = 0; for (let i = n - 8; i <= n + 8; i++) v += h[i]; return v; };
    const ratio = dB(Math.abs(first('soft')) / Math.abs(first('hard')));
    if (!(ratio < -40)) fail(`2 mm from the wall the soft wall is only ${ratio.toFixed(1)} dB below the hard one`);
    out.push(`2 mm from the wall: soft is ${ratio.toFixed(0)} dB below hard`);
    return out.join('; ');
  } },
  { group: 'boundaries', name: 'flip axis (Klein bottle × line): the copy one cell over is mirrored; source and listener can be exchanged', run() {
    const shape = { type: 'custom', size: [4, 3, 5], maxOrder: 3, wallAbsorption: 0, axes: ['flip', 'wrap', 'open'] };
    const S = makeShape(shape);
    const img = new Float64Array(3);
    const out = [];
    S.image([1, 0.5, 2], 1, 0, 0, img);
    if (Math.abs(img[0] - 5) > 1e-12 || Math.abs(img[1] - 2.5) > 1e-12 || img[2] !== 2) fail(`copy in cell (1,0,0) at ${[...img]}`);
    S.image([1, 0.5, 2], 2, -1, 0, img);
    if (Math.abs(img[0] - 9) > 1e-12 || Math.abs(img[1] + 2.5) > 1e-12) fail(`copy in cell (2,−1,0) at ${[...img]}`);
    out.push('cell (1,0,0): x + L, y mirrored; cell (2,−1,0): unmirrored');
    const w = S.wrap([5, 0.5, 2]);
    if (Math.abs(w[0] - 1) > 1e-12 || Math.abs(w[1] - 2.5) > 1e-12) fail(`leaving through the flip face gave ${w}`);
    // the set of copies is carried into itself by the glide g: (x, y) → (x + Lx, Ly − y): the copies of g(s) are the copies of s / 복제 집합이 군 작용에 닫혀 있음
    const key = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
    const setOf = (s) => { const set = new Set(); for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) { S.image(s, i, j, 0, img); set.add(key(img)); } return set; };
    const A = setOf([1, 0.5, 2]);
    let inside = 0, total = 0;
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) { S.image([1, 0.5, 2], i, j, 0, img); total++; if (A.has(key([img[0] + 4, 3 - img[1]]))) inside++; }
    if (inside !== total) fail(`only ${inside} of ${total} copies map onto copies under the glide`);
    out.push(`${total} copies map onto copies under the glide`);
    const mk = (lis) => makeScene((sc) => { sc.world.shape = shape; sc.listener.position = [...lis, 0, 0]; });
    const a = sum2(irOf(mk([3.1, 2.2, 2]), [1, 0.5, 2.4])), b = sum2(irOf(mk([1, 0.5, 2.4]), [3.1, 2.2, 2]));
    // the mono sum still carries the pan law, so compare the arrival times and strengths of the echoes / 메아리의 도착 시각과 세기 비교
    const peaks = (h) => { const list = []; for (let i = 1; i < h.length - 1; i++) if (Math.abs(h[i]) > 0.01 && Math.abs(h[i]) >= Math.abs(h[i - 1]) && Math.abs(h[i]) > Math.abs(h[i + 1])) list.push(i); return list; };
    const pa = peaks(a), pb = peaks(b);
    if (pa.length < 8 || pa.length !== pb.length || pa.some((v, i) => Math.abs(v - pb[i]) > 1)) fail(`echo times differ: ${pa.slice(0, 8)} vs ${pb.slice(0, 8)}`);
    out.push(`${pa.length} echoes arrive at the same times either way`);
    return out.join('; ');
  } },

  // ───────────────────────────── the six numbers of a flat 3-torus
  { group: 'lattice', name: 'sheared torus: echoes return at the lengths of the lattice vectors; 60° between equal edges makes v₁ − v₂ as short as v₁', run() {
    const sc = makeScene((s) => { s.world.shape = { type: 'torus', size: [4, 4, 5], angles: [90, 90, 60], maxOrder: 3, wallAbsorption: 0 }; s.listener.position = [1, 1, 1, 0, 0]; s.render.irLength = 0.03; });
    const V = latticeVectors(sc.world.shape);
    const h = sum2(irOf(sc, [1, 1, 1]));
    const out = [near(Math.hypot(...V[1]), 4, 1e-12, '|v₂| [m]'), near(Math.hypot(V[0][0] - V[1][0], V[0][1] - V[1][1]), 4, 1e-9, '|v₁ − v₂| [m]')];
    // within 0.03 s (10.3 m): ±v₁, ±v₂, ±(v₁ − v₂) at 4 m — six echoes together; ±v₃ at 5 m; the next ring of the triangular lattice, six more, at 4√3 m / 격자 벡터 길이마다 메아리
    const lump = (len) => { const n = Math.round((len / C) * SR); let v = 0; for (let i = n - 8; i <= n + 8; i++) v += h[i]; return v / Math.SQRT2; };
    const pan = (vecs) => vecs.reduce((acc, v) => { const s = v[0] / Math.hypot(...v), a = ((s + 1) * Math.PI) / 4; return acc + (Math.cos(a) + Math.sin(a)) / Math.SQRT2; }, 0);
    const six = [V[0], V[0].map((x) => -x), V[1], V[1].map((x) => -x), V[0].map((x, i) => x - V[1][i]), V[0].map((x, i) => V[1][i] - x)];
    out.push(near(lump(4), pan(six) / 4, 2e-3, 'six echoes at 4 m'));
    const comb = (i, j) => V[0].map((x, n) => i * x + j * V[1][n]);
    const ring = [comb(1, 1), comb(-1, -1), comb(2, -1), comb(-2, 1), comb(1, -2), comb(-1, 2)];
    out.push(near(lump(4 * Math.sqrt(3)), pan(ring) / (4 * Math.sqrt(3)), 2e-3, 'six echoes at 4√3 m'));
    return out.join('; ');
  } },
  { group: 'lattice', name: 'the same lattice described by other edges (v₂ → v₁ + v₂) sounds the same; moving the source by a lattice vector changes nothing', run() {
    const size = [4, 3.2, 5], angles = [80, 70, 65];
    const A = { type: 'torus', size, angles, maxOrder: 12, wallAbsorption: 0 };
    const V = latticeVectors(A);
    const w = V[0].map((x, i) => x + V[1][i]);
    const ang = (p, q) => (Math.acos((p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) / (Math.hypot(...p) * Math.hypot(...q))) * 180) / Math.PI;
    const B = { type: 'torus', size: [4, Math.hypot(...w), 5], angles: [ang(w, V[2]), 70, ang(V[0], w)], maxOrder: 12, wallAbsorption: 0 };
    const mk = (shape) => makeScene((s) => { s.world.shape = shape; s.listener.position = [1.1, 0.9, 1.3, 0, 0]; s.listener.yaw = 25; s.render.irLength = 0.05; });
    const src = [2.6, 1.4, 2.2];
    const a = irOf(mk(A), src), b = irOf(mk(B), src), c = irOf(mk(A), src.map((x, i) => x + 2 * V[0][i] - V[1][i] + V[2][i]));
    const diff = (p, q) => { let e = 0, m = 0; for (let ch = 0; ch < 2; ch++) for (let i = 0; i < Math.round(0.05 * SR); i++) { e = Math.max(e, Math.abs(p[ch][i] - q[ch][i])); m = Math.max(m, Math.abs(p[ch][i])); } return e / m; };
    const d1 = diff(a, b), d2 = diff(a, c);
    if (!(d1 < 1e-5)) fail(`other edges: differs by ${d1.toExponential(2)} of the peak`);
    if (!(d2 < 1e-5)) fail(`source moved by 2v₁ − v₂ + v₃: differs by ${d2.toExponential(2)} of the peak`);
    let echoes = 0; const m = sum2(a); for (let i = 1; i < m.length - 1; i++) if (Math.abs(m[i]) > 0.02 && Math.abs(m[i]) >= Math.abs(m[i - 1]) && Math.abs(m[i]) > Math.abs(m[i + 1])) echoes++;
    if (echoes < 30) fail(`only ${echoes} echoes compared`);
    return `edges 4 / 3.2 / 5 m at 80° / 70° / 65°: ${echoes} echoes in 50 ms identical with edges 4 / ${B.size[1].toFixed(2)} / 5 m (${d1.toExponential(1)}) and with the source moved by a lattice vector (${d2.toExponential(1)})`;
  } },
  { group: 'lattice', name: 'sheared torus: wall listener and scene file round trip; an impossible set of angles becomes a box', run() {
    const sc = defaultScene(); sc.world.shape = { type: 'torus', size: [4, 3, 3], angles: [75, 90, 60], maxOrder: 1, wallAbsorption: 0 }; sc.listener.type = 'wall'; sc.listener.wall.patchSize = 0.4;
    const n = normalizeScene(JSON.parse(serializeScene(normalizeScene(sc))));
    if (n.world.shape.angles.join() !== '75,90,60') fail(`angles came back as ${n.world.shape.angles}`);
    const h = sum2(irOf(n, [1.5, 1, 1]));
    let e = 0; for (const v of h) e += v * v;
    if (!(e > 0 && Number.isFinite(e))) fail(`wall listener energy ${e}`);
    const bad = normalizeScene({ ...sc, world: { ...sc.world, shape: { ...sc.world.shape, angles: [40, 40, 150] } } });
    if (bad.world.shape.angles.join() !== '90,90,90') fail(`angles 40°, 40°, 150° were kept: ${bad.world.shape.angles}`);
    return `angles kept through the file; wall listener responds (energy ${e.toExponential(2)}); 40° / 40° / 150° → box`;
  } },

  // ───────────────────────────── curved geometries
  { group: 'curved', name: 'S³, H³, S²×R, H²×R, Nil and SL₂R~ become free Euclidean space as the radius grows', run() {
    const flat = sum2(irOf(makeScene(), [1.2, 3, 0.7]));
    const out = [];
    for (const type of ['sphere', 'hyperbolic', 's2r', 'h2r', 'nil', 'sl2', 'sol']) {
      const h = sum2(irOf(makeScene((sc) => { sc.world.geometry = { type, radius: 1e5 }; sc.render.irLength = 0.1; sc.listener.position = [0.4, -0.3, 0.2, 0, 0]; }), [1.6, 2.7, 0.9]));
      const pf = peakOf(flat), ph = peakOf(h);
      if (pf.index !== ph.index || Math.abs(pf.value - ph.value) > 1e-4 * pf.value) fail(`${type}: peak ${ph.value} at ${ph.index}, flat ${pf.value} at ${pf.index}`);
      out.push(`${type}, R = 100 km: same arrival and level as flat space`);
    }
    return out.join('; ');
  } },
  { group: 'curved', name: 'H³: one arrival at d/c with gain 1/(R·sinh(d/R)); distance from cosh d = cosh a·cosh b − sinh a·sinh b·cos γ', run() {
    const R = 2;
    const sc = makeScene((s) => { s.world.geometry = { type: 'hyperbolic', radius: R }; s.listener.position = [1.5, 0, 0, 0, 0]; s.render.irLength = 0.2; });
    const src = [0, 2.5, 0];
    const d = R * Math.acosh(Math.cosh(1.5 / R) * Math.cosh(2.5 / R)); // right angle at the origin / 원점에서 직각
    const out = [near(distance(sc.world, sc.listener.position, src), d, 1e-9, 'distance [m]')];
    const ch = irOf(sc, src);
    const h = sum2(ch);
    out.push(near(centroid(h), (d / C) * SR, 0.02, 'arrival [samples]'));
    let e = 0; for (const c of ch) { let v = 0; for (const x of c) v += x; e += v * v; }
    out.push(near(Math.sqrt(e), 1 / (R * Math.sinh(d / R)), 1e-4, 'gain'));
    // direction: in a right triangle tan(angle at listener) = tanh(b/R)/sinh(a/R); the source lies to the listener's front-left / 직각삼각형의 각
    const ang = Math.atan(Math.tanh(2.5 / R) / Math.sinh(1.5 / R));
    const pan = Math.atan2(Math.abs(ch[1].reduce((a, b) => a + b, 0)), Math.abs(ch[0].reduce((a, b) => a + b, 0))); // = (s + 1)·π/4
    const s = (pan * 4) / Math.PI - 1;
    out.push(near(s, -Math.cos(ang), 2e-3, 'lateral component of the arrival direction'));
    return out.join('; ');
  } },
  { group: 'curved', name: 'S³: arrivals at d and 2πR − d (inverted, from behind), then every 2πR; gain 1/(R·sin(d/R)); focus at the antipode', run() {
    const R = 3, turn = 2 * Math.PI * R;
    const sc = makeScene((s) => { s.world.geometry = { type: 'sphere', radius: R }; s.render.irLength = 0.2; });
    const d = 2;
    const ch = irOf(sc, [d, 0, 0]); // to the listener's right / 청자의 오른쪽
    const h = sum2(ch);
    const g = 1 / (R * Math.sin(d / R));
    const out = [];
    const at = (len) => { const n = Math.round((len / C) * SR); let l = 0, r = 0; for (let i = n - 8; i <= n + 8; i++) { l += ch[0][i]; r += ch[1][i]; } return [l, r]; };
    const cases = [[d, 1, 1], [turn - d, -1, 0], [turn + d, 1, 1], [2 * turn - d, -1, 0]];
    for (const [len, sign, right] of cases) {
      const [l, r] = at(len);
      near(right ? r : l, sign * g, 2e-4, `path of ${len.toFixed(2)} m, ${right ? 'right' : 'left'} channel`);
      if (Math.abs(right ? l : r) > 1e-4) fail(`path of ${len.toFixed(2)} m leaks into the other side`);
    }
    out.push(`paths ${cases.map((c) => c[0].toFixed(2)).join(', ')} m: gain ±${g.toFixed(4)}, alternating sides and signs`);
    const count = peakCount(h, 0.5 * g);
    if (count !== Math.floor((0.2 * C - d) / turn) + 1 + Math.floor((0.2 * C + d) / turn)) fail(`${count} arrivals within 0.2 s`);
    out.push(`${count} arrivals in 0.2 s`);
    // 0.2 m short of the antipode (9.2 m away) the sound is as loud as a source 0.2 m away / 대척점 0.2 m 앞에서는 0.2 m 거리의 음원만큼 큼
    const focus = irOf(makeScene((s) => { s.world.geometry = { type: 'sphere', radius: R }; s.render.irLength = 0.05; }), [0, Math.PI * R - 0.2, 0]);
    const n0 = Math.round(((Math.PI * R - 0.2) / C) * SR);
    let v = 0; for (let i = n0 - 8; i <= n0 + 8; i++) v += focus[0][i] + focus[1][i];
    out.push(near(v / Math.SQRT2, 1 / (R * Math.sin(0.2 / R)), 1e-3, '0.2 m short of the antipode: gain'));
    return out.join('; ');
  } },
  { group: 'curved', name: 'curved space: source and listener can be exchanged; a moving source gives the same result as a fixed one', run() {
    const out = [];
    for (const type of ['sphere', 'hyperbolic', 's2r', 'h2r', 'nil', 'sl2', 'sol']) {
      const mk = (lis) => makeScene((s) => { s.world.geometry = { type, radius: 4 }; s.listener.position = [...lis, 0, 0]; s.render.irLength = 0.15; });
      const p = [1.2, -2, 0.6], q = [-3, 1.5, 2.2];
      const mono = (ch) => Math.hypot(...ch.map((c) => { let v = 0; for (let i = 0; i < 1500; i++) v += c[i]; return v; })); // first arrival only / 첫 도착만
      const a = irOf(mk(p), q), b = irOf(mk(q), p);
      if (Math.abs(mono(a) - mono(b)) > 1e-4 * mono(a) || Math.abs(peakOf(sum2(a)).index - peakOf(sum2(b)).index) > 1) fail(`${type}: ${mono(a)} at ${peakOf(sum2(a)).index} one way, ${mono(b)} at ${peakOf(sum2(b)).index} the other`);
      const base = (motion) => { const sc = defaultScene(); sc.world.geometry = { type, radius: 4 }; sc.world.shape.type = 'free'; sc.render.irLength = 0.15; return withSource(sc, q, { type: 'sweep', params: { duration: 0.1, f0: 100, f1: 6000 } }, { motion }); };
      const x = renderScene(base({ type: 'fixed' }), new Map()).channels, y = renderScene(base({ type: 'line', to: q, duration: 1, start: 0 }), new Map()).channels;
      let err = 0, peak = 0;
      for (let c = 0; c < 2; c++) for (let i = 0; i < Math.min(x[c].length, y[c].length); i++) { err = Math.max(err, Math.abs(x[c][i] - y[c][i])); peak = Math.max(peak, Math.abs(x[c][i])); }
      if (!(peak > 1e-3 && err < 1e-2 * peak)) fail(`${type}: moving and fixed differ by ${(err / peak).toExponential(2)}`);
      out.push(`${type}: exchange keeps level and arrival; moving vs fixed ${(err / peak).toExponential(1)}`);
    }
    return out.join('; ');
  } },

  { group: 'curved', name: 'H²×R: one arrival at √(ℓ² + h²)/c, gain (1/L)·√(ℓ/(R·sinh(ℓ/R))), direction tilted by the height', run() {
    const R = 2, ell = 3, h = 1.5, L = Math.hypot(ell, h);
    const sc = makeScene((s) => { s.world.geometry = { type: 'h2r', radius: R }; s.render.irLength = 0.2; });
    const ch = irOf(sc, [ell, 0, h]);
    const sums = ch.map((c) => c.reduce((a, b) => a + b, 0));
    const out = [near(distance(sc.world, [0, 0, 0], [ell, 0, h]), L, 1e-9, 'length [m]')];
    out.push(near(centroid(sum2(ch)), (L / C) * SR, 0.02, 'arrival [samples]'));
    out.push(near(Math.hypot(...sums), Math.sqrt(ell / (R * Math.sinh(ell / R))) / L, 1e-4, 'gain'));
    out.push(near((Math.atan2(sums[1], sums[0]) * 4) / Math.PI - 1, ell / L, 2e-3, 'lateral component of the arrival direction'));
    return out.join('; ');
  } },
  { group: 'curved', name: 'S²×R: the path sum agrees with the mode sum Σ (2l+1)·P_l(cos θ)·i·e^{ik|h|}/(2k·R²) (exact reference)', run() {
    // Source straight ahead, so every path arrives from the front or the back and lands equally in both channels:
    // pressure = (L + R)/√2. Both sides are damped by e^{−γt} so that the sums converge. / 정면의 음원: 압력 = (L + R)/√2
    const gam = 40;
    const out = [];
    let worst = 0;
    for (const [R, th, h, freqs] of [[3, 1.0, 2, [300, 1000, 2500]], [3, 2.4, 0.5, [500, 1500]], [5, 0.3, 4, [200, 800]]]) {
      const sc = makeScene((s) => { s.world.geometry = { type: 's2r', radius: R }; s.render.irLength = 0.4; });
      const ch = irOf(sc, [0, R * th, h]);
      for (const f of freqs) {
        const w = 2 * Math.PI * f;
        let re = 0, im = 0;
        for (let i = 0; i < ch[0].length; i++) { const v = (ch[0][i] + ch[1][i]) * Math.SQRT1_2 * Math.exp((-gam * i) / SR); re += v * Math.cos((w * i) / SR); im += v * Math.sin((w * i) / SR); }
        // mode sum at the complex frequency ω + iγ / 복소 주파수 ω + iγ에서의 모드 합
        let mr = 0, mi = 0, p0 = 1, p1 = Math.cos(th);
        const k2r = (w * w - gam * gam) / (C * C), k2i = (2 * w * gam) / (C * C);
        for (let l = 0; l < 1500; l++) {
          const P = l === 0 ? p0 : p1;
          if (l >= 1) { const next = ((2 * l + 1) * Math.cos(th) * p1 - l * p0) / (l + 1); p0 = p1; p1 = next; }
          const ar = k2r - ((l + 0.5) / R) ** 2, mod = Math.hypot(ar, k2i);
          let kr = Math.sqrt((mod + ar) / 2), ki = Math.sqrt((mod - ar) / 2); // √ with positive imaginary part (k2i > 0) / 허수부가 양인 제곱근
          const e = Math.exp(-ki * h), er = e * Math.cos(kr * h), ei = e * Math.sin(kr * h); // e^{ikh}
          const den = 2 * (kr * kr + ki * ki); // i·e^{ikh}/(2k) = i·e·conj(k)/(2|k|²)
          const tr = (-(ei * kr - er * ki)) / den, ti = (er * kr + ei * ki) / den;
          mr += ((2 * l + 1) / (R * R)) * P * tr; mi += ((2 * l + 1) / (R * R)) * P * ti;
          if (ki * h > 40) break;
        }
        const err = Math.hypot(re - mr, im - mi) / Math.hypot(mr, mi);
        worst = Math.max(worst, err);
        if (!(err < 0.02)) fail(`R ${R} m, θ ${th} rad, h ${h} m, ${f} Hz: path sum ${re.toExponential(3)} ${im.toExponential(3)}i, mode sum ${mr.toExponential(3)} ${mi.toExponential(3)}i (${(err * 100).toFixed(1)} % apart)`);
      }
      out.push(`R ${R} m, θ ${th} rad, h ${h} m at ${freqs.join(', ')} Hz`);
    }
    return `${out.join('; ')}: within ${(worst * 100).toFixed(2)} %`;
  } },
  { group: 'curved', name: 'H²×R: the path sum agrees with the exact resolvent (1/π)∫ cos(qh)·Q_{μ−½}(cosh(d/R))/(2π) dq, μ = −iR√(k² − q²)', run() {
    // As for S²×R: source straight ahead, both sides damped by e^{−γt}; the n = 3 unit is 4π × the resolvent. / n = 3 단위는 레졸벤트의 4π배
    const gam = 40;
    const out = [];
    let worst = 0;
    for (const [R, d, h, freqs] of [[3, 2, 1.5, [300, 1000, 2500]], [3, 5, 0.5, [500, 1500]], [5, 1, 4, [200, 800]], [2, 3, 0, [600]]]) {
      const sc = makeScene((s) => { s.world.geometry = { type: 'h2r', radius: R }; s.render.irLength = 0.4; });
      const ch = irOf(sc, [0, d, h]);
      const errs = [];
      for (const f of freqs) {
        const [re, im] = dampedResponse(ch, f, gam), g = H2REF.h2r(R, d, h, dampedK2(f, gam)), mr = 4 * Math.PI * g[0], mi = 4 * Math.PI * g[1];
        const err = Math.hypot(re - mr, im - mi) / Math.hypot(mr, mi);
        worst = Math.max(worst, err);
        errs.push(`${f} Hz ${(err * 100).toFixed(2)} %`);
        if (!(err < 0.02)) fail(`R ${R} m, d ${d} m, h ${h} m, ${f} Hz: path sum ${re.toExponential(3)} ${im.toExponential(3)}i, exact ${mr.toExponential(3)} ${mi.toExponential(3)}i (${(err * 100).toFixed(1)} % apart)`);
      }
      out.push(`R ${R} m, d ${d} m, h ${h} m: ${errs.join(', ')}`);
    }
    return `${out.join('; ')}: within ${(worst * 100).toFixed(2)} %`;
  } },
  { group: 'curved', name: 'S²×R on and near the focal lines: the path sum (uniform form, engine/focus.js) agrees with the mode sum', run() {
    // Same reference as above. ψ = angle from the focus: on the line (0), inside W/2, in the blend, and the even focus. / ψ = 초점에서의 각
    const gam = 40, out = [], worst = {};
    const modeSum = (R, th, h, w) => {
      let mr = 0, mi = 0, p0 = 1, p1 = Math.cos(th);
      const k2r = (w * w - gam * gam) / (C * C), k2i = (2 * w * gam) / (C * C);
      for (let l = 0; l < 20000; l++) {
        const P = l === 0 ? p0 : p1;
        if (l >= 1) { const next = ((2 * l + 1) * Math.cos(th) * p1 - l * p0) / (l + 1); p0 = p1; p1 = next; }
        const ar = k2r - ((l + 0.5) / R) ** 2, mod = Math.hypot(ar, k2i);
        const kr = Math.sqrt((mod + ar) / 2), ki = Math.sqrt((mod - ar) / 2);
        const e = Math.exp(-ki * h), er = e * Math.cos(kr * h), ei = e * Math.sin(kr * h), den = 2 * (kr * kr + ki * ki);
        mr += ((2 * l + 1) / (R * R)) * P * (-(ei * kr - er * ki) / den); mi += ((2 * l + 1) / (R * R)) * P * ((er * kr + ei * ki) / den);
        if (ki * h > 40) break;
      }
      return [mr, mi];
    };
    for (const [R, th, h, tol] of [[3, Math.PI, 1, 0.03], [3, Math.PI - 0.01, 1, 0.03], [3, Math.PI - 0.08, 0.6, 0.03], [3, Math.PI - 0.2, 1, 0.05], [2, Math.PI - 0.02, 0.3, 0.04], [3, 0.05, 1.5, 0.03]]) {
      const sc = makeScene((s) => { s.world.geometry = { type: 's2r', radius: R }; s.render.irLength = 0.4; });
      const ch = pressureOf(sc, [0, R * th, h]); // the sub-paths arrive from every side of the focus / 부분 경로는 초점 둘레 모든 쪽에서 옴
      const errs = [];
      for (const f of [100, 300, 1000, 3000]) {
        const [re, im] = dampedResponse(ch, f, gam), [mr, mi] = modeSum(R, th, h, 2 * Math.PI * f);
        const err = Math.hypot(re - mr, im - mi) / Math.hypot(mr, mi), key = `${f} Hz`;
        worst[key] = Math.max(worst[key] || 0, err);
        errs.push(`${f} Hz ${(err * 100).toFixed(2)} %`);
        if (!(err < tol * Math.max(1, Math.sqrt(300 / f)))) fail(`R ${R} m, θ ${th.toFixed(3)}, h ${h} m, ${f} Hz: path sum ${re.toExponential(3)} ${im.toExponential(3)}i, mode sum ${mr.toExponential(3)} ${mi.toExponential(3)}i (${(err * 100).toFixed(1)} % apart)`);
      }
      out.push(`R ${R} m, Rψ ${(R * Math.min(th, Math.PI - th)).toFixed(2)} m, h ${h} m: ${errs.join(', ')}`);
    }
    return `${out.join('; ')}; worst ${Object.entries(worst).map(([k, v]) => `${k} ${(v * 100).toFixed(2)} %`).join(', ')}`;
  } },
  { group: 'curved', name: 'S²×R: after one focal line the pulse is −1/(π(t − τ)) (rises before the arrival, negative after); after two it is inverted', run() {
    const R = 3, th = 1, h = 2, turn = 2 * Math.PI * R;
    const sc = makeScene((s) => { s.world.geometry = { type: 's2r', radius: R }; s.render.irLength = 0.2; });
    const p = sum2(irOf(sc, [0, R * th, h])).map((v) => v * Math.SQRT1_2);
    const amp = (ell) => Math.sqrt(ell / (R * Math.abs(Math.sin(ell / R)))) / Math.hypot(ell, h);
    const at = (ell) => (Math.hypot(ell, h) / C) * SR;
    const out = [];
    const win = (ell) => { const n = Math.round(at(ell)); let v = 0; for (let i = n - 8; i <= n + 8; i++) v += p[i]; return v; };
    out.push(near(win(R * th), amp(R * th), 2e-3, 'direct'));
    const e1 = turn - R * th, n1 = at(e1);
    // sample the kernel 20.5 and 60.5 samples either side of the arrival / 도착 앞뒤 20.5, 60.5 표본
    for (const d of [20, 60]) {
      const before = p[Math.floor(n1) - d], after = p[Math.floor(n1) + 1 + d];
      const want = amp(e1) / (Math.PI * (d + (n1 - Math.floor(n1))));
      if (!(before > 0 && after < 0)) fail(`${d} samples before ${before}, after ${after}`);
      near(before, want, 0.25 * want, `${d} samples before the arrival`);
    }
    out.push(`one focal line: +${(amp(e1) / (Math.PI * 20)).toExponential(2)} at 20 samples before, negative after`);
    out.push(near(win(turn + R * th) / amp(turn + R * th), -1, 0.08, 'two focal lines: sign'));
    return out.join('; ');
  } },

  { group: 'curved', name: 'Nil: every path found is a geodesic of the metric (integrated from the metric alone) with the stated spreading', run() {
    const R = 5, tau = 1 / (2 * R);
    // metric g = dx² + dy² + θ², θ = dz + τ(y dx − x dy); Christoffel symbols by finite differences / 계량에서 직접 구한 측지선 방정식
    const metric = (p) => { const t = [tau * p[1], -tau * p[0], 1]; const g = [[1, 0, 0], [0, 1, 0], [0, 0, 0]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) g[i][j] += t[i] * t[j]; return g; };
    const inv3 = (m) => { const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2]; const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g); return [[(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det], [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det], [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det]]; };
    const accel = (p, v) => {
      const e = 1e-5, dg = [];
      for (let k = 0; k < 3; k++) { const a = p.slice(), b = p.slice(); a[k] += e; b[k] -= e; const ga = metric(a), gb = metric(b); dg.push(ga.map((r, i) => r.map((x, j) => (x - gb[i][j]) / (2 * e)))); }
      const gi = inv3(metric(p)), out = [0, 0, 0];
      for (let l = 0; l < 3; l++) { let s = 0; for (let m = 0; m < 3; m++) { let low = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) low += 0.5 * (dg[i][m][j] + dg[j][m][i] - dg[m][i][j]) * v[i] * v[j]; s += gi[l][m] * low; } out[l] = -s; }
      return out;
    };
    const shoot = (from, dir, L) => {
      // direction in the frame E₁, E₂, E₃ at `from` → coordinate velocity / 좌표틀 성분 → 좌표 속도
      let p = from.slice(), v = [dir[0], dir[1], dir[2] - tau * from[1] * dir[0] + tau * from[0] * dir[1]];
      const N = Math.max(200, Math.ceil(L * 40)), h = L / N;
      const add = (a, b, s) => a.map((x, i) => x + s * b[i]);
      for (let n = 0; n < N; n++) {
        const k1v = accel(p, v), k2v = accel(add(p, v, h / 2), add(v, k1v, h / 2)), k3v = accel(add(p, add(v, k1v, h / 2), h / 2), add(v, k2v, h / 2)), k4v = accel(add(p, add(v, k2v, h / 2), h), add(v, k3v, h));
        const k1 = v, k2 = add(v, k1v, h / 2), k3 = add(v, k2v, h / 2), k4 = add(v, k3v, h);
        p = p.map((x, i) => x + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
        v = v.map((x, i) => x + (h / 6) * (k1v[i] + 2 * k2v[i] + 2 * k3v[i] + k4v[i]));
      }
      return p;
    };
    const lis = [1.2, -0.7, 0.4], src = [-1.5, 2.1, 46];
    const rel = nilRelative(tau, lis, src, [0, 0, 0]);
    const pairs = 2, rows = nilGeodesics(tau, rel[0], rel[1], rel[2], pairs, new Float64Array((1 + 2 * pairs) * 6));
    const out = [];
    let found = 0, worstEnd = 0, worstJ = 0;
    for (let i = 0; i < 1 + 2 * pairs; i++) {
      if (!rows[i * 6 + 5]) continue;
      found++;
      const L = rows[i * 6], d = [rows[i * 6 + 1], rows[i * 6 + 2], rows[i * 6 + 3]], J = rows[i * 6 + 4];
      const end = shoot(lis, d, L);
      const miss = Math.hypot(end[0] - src[0], end[1] - src[1], end[2] - src[2]);
      worstEnd = Math.max(worstEnd, miss);
      if (!(miss < 2e-4 * L)) fail(`path ${i} (${L.toFixed(2)} m) ends ${miss.toExponential(2)} m from the source`);
      if (Math.abs(Math.hypot(...d) - 1) > 1e-9) fail(`path ${i}: direction is not a unit vector`);
      // spreading: two neighbours ε apart in direction end ε²·|J| apart in area / 방향이 ε만큼 다른 두 이웃의 끝점이 이루는 넓이
      const eps = 1e-4;
      const u1 = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      let e1 = u1.map((x, k) => x - d[k] * (u1[0] * d[0] + u1[1] * d[1] + u1[2] * d[2])); const n1 = Math.hypot(...e1); e1 = e1.map((x) => x / n1);
      const e2 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
      const toFrame = (q, at) => [q[0], q[1], q[2] + tau * (at[1] * q[0] - at[0] * q[1])]; // coordinate displacement → frame components at `at`
      const disp = (e) => { const dd = d.map((x, k) => x + eps * e[k]); const n = Math.hypot(...dd); const q = shoot(lis, dd.map((x) => x / n), L); return toFrame(q.map((x, k) => (x - end[k]) / eps), end); };
      const a = disp(e1), b = disp(e2);
      const area = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
      const errJ = Math.abs(area - Math.abs(J)) / Math.abs(J);
      worstJ = Math.max(worstJ, errJ);
      if (!(errJ < 0.02)) fail(`path ${i}: spreading ${area.toFixed(3)} from neighbouring geodesics, formula ${Math.abs(J).toFixed(3)}`);
      if (i > 0 && Math.sign(J) !== (i & 1 ? -1 : 1) * Math.sign(rows[4])) fail(`path ${i}: the sign of J does not alternate`);
      out.push(`${L.toFixed(2)} m`);
    }
    if (found < 3) fail(`only ${found} paths for a source 46 m up`);
    return `${found} paths (${out.join(', ')}): end within ${worstEnd.toExponential(1)} m of the source, spreading within ${(worstJ * 100).toFixed(2)} %`;
  } },
  { group: 'curved', name: 'Nil: level with the source there is one straight path; high above it the sound arrives several times, each at its own L/c and 1/√|J|', run() {
    const R = 5, tau = 1 / (2 * R);
    const sc = makeScene((s) => { s.world.geometry = { type: 'nil', radius: R }; s.render.irLength = 0.3; });
    const out = [];
    const flat = irOf(sc, [3, 0, 0]);
    out.push(near(centroid(sum2(flat)), (3 / C) * SR, 0.02, 'level, 3 m to the right: arrival [samples]'));
    out.push(near(Math.hypot(...flat.map((c) => c.reduce((a, b) => a + b, 0))), 1 / Math.sqrt(nilGeodesics(tau, 3, 0, 0, 0, new Float64Array(6))[4]), 1e-4, 'gain (flat space: 0.3333)'));
    const src = [2, 0, 60];
    const rows = nilGeodesics(tau, src[0], src[1], src[2], 2, new Float64Array(30));
    const ch = irOf(sc, src);
    const p = ch[0].map((v, i) => Math.hypot(v, ch[1][i]));
    let n = 0;
    for (let i = 0; i < 5; i++) {
      if (!rows[i * 6 + 5]) continue;
      n++;
      const at = Math.round((rows[i * 6] / C) * SR);
      // energy near the arrival against the expected gain (odd paths are spread by the 90° kernel) / 도착 근처의 에너지
      let e = 0; for (let k = at - 300; k <= at + 300; k++) e += p[k] * p[k];
      const want = 1 / Math.sqrt(Math.abs(rows[i * 6 + 4]));
      near(Math.sqrt(e), want, 0.2 * want, `path ${i}: level`);
    }
    if (n < 3) fail(`${n} arrivals`);
    out.push(`60 m up, 2 m aside: ${n} arrivals at ${[...Array(5).keys()].filter((i) => rows[i * 6 + 5]).map((i) => rows[i * 6].toFixed(1)).join(', ')} m`);
    return out.join('; ');
  } },

  { group: 'curved', name: 'SL₂R~: every path found is a geodesic of the metric (integrated from the metric alone) with the stated spreading; agrees with Nil as the plane flattens', run() {
    const R = 2, lam = 1 / R, tau = 1 / (2 * R);
    const S = (r) => Math.sinh(lam * r) / lam, A = (r) => (Math.cosh(lam * r) - 1) / (lam * lam);
    // polar coordinates (r, φ, z): g = dr² + S²dφ² + (dz − 2τA dφ)² / 극좌표에서의 계량
    const flow = geodesicFlow((p) => { const t = [0, -2 * tau * A(p[0]), 1]; const g = [[1, 0, 0], [0, S(p[0]) ** 2, 0], [0, 0, 0]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) g[i][j] += t[i] * t[j]; return g; });
    const polar = (p) => [Math.hypot(p[0], p[1]), Math.atan2(p[1], p[0]), p[2]];
    const lis = [1.2, -0.7, 0.4], src = [-1.5, 2.1, 46];
    const pl = polar(lis), ps = polar(src);
    const b = hyperbolicBase(lis, R)(src, [0, 0, 0]);
    const pairs = 2, rows = sl2Geodesics(lam, tau, b[0], Math.atan2(b[2], b[1]), src[2] - lis[2] - 2 * tau * sl2TriangleArea(lam, lis, src), pairs, new Float64Array((1 + 2 * pairs) * 6));
    const vel = (d) => { const vp = (-d[0] * Math.sin(pl[1]) + d[1] * Math.cos(pl[1])) / S(pl[0]); return [d[0] * Math.cos(pl[1]) + d[1] * Math.sin(pl[1]), vp, d[2] + 2 * tau * A(pl[0]) * vp]; };
    const out = [];
    let found = 0, worstEnd = 0, worstJ = 0;
    for (let i = 0; i < 1 + 2 * pairs; i++) {
      if (!rows[i * 6 + 5]) continue;
      found++;
      const L = rows[i * 6], d = [rows[i * 6 + 1], rows[i * 6 + 2], rows[i * 6 + 3]], J = rows[i * 6 + 4];
      const end = flow(pl, vel(d), L);
      const miss = Math.hypot(end[0] - ps[0], S(ps[0]) * wrapAngle(end[1] - ps[1]), end[2] - ps[2]);
      worstEnd = Math.max(worstEnd, miss);
      if (!(miss < 2e-4 * L)) fail(`path ${i} (${L.toFixed(2)} m) ends ${miss.toExponential(2)} m from the source`);
      const eps = 1e-4;
      const u1 = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      let e1 = u1.map((x, k) => x - d[k] * (u1[0] * d[0] + u1[1] * d[1] + u1[2] * d[2])); const n1 = Math.hypot(...e1); e1 = e1.map((x) => x / n1);
      const e2 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
      const disp = (e) => { const dd = d.map((x, k) => x + eps * e[k]); const n = Math.hypot(...dd); const q = flow(pl, vel(dd.map((x) => x / n)), L); const dq = q.map((x, k) => (x - end[k]) / eps); return [dq[0], S(end[0]) * dq[1], dq[2] - 2 * tau * A(end[0]) * dq[1]]; };
      const a = disp(e1), c = disp(e2);
      const area = Math.hypot(a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]);
      const errJ = Math.abs(area - Math.abs(J)) / Math.abs(J);
      worstJ = Math.max(worstJ, errJ);
      if (!(errJ < 0.02)) fail(`path ${i}: spreading ${area.toFixed(3)} from neighbouring geodesics, formula ${Math.abs(J).toFixed(3)}`);
      if (i > 0 && Math.sign(J) !== (i & 1 ? -1 : 1) * Math.sign(rows[4])) fail(`path ${i}: the sign of J does not alternate`);
      out.push(`${L.toFixed(2)} m`);
    }
    if (found < 3) fail(`only ${found} paths for a source 46 m up`);
    // λ → 0 with τ fixed is Nil / λ → 0이면 Nil
    const n = nilGeodesics(0.1, 2, 1, 50, 2, new Float64Array(30)), s2 = sl2Geodesics(1e-4, 0.1, Math.hypot(2, 1), Math.atan2(1, 2), 50, 2, new Float64Array(30));
    let worst = 0;
    for (let i = 0; i < 30; i++) worst = Math.max(worst, Math.abs(n[i] - s2[i]) / Math.max(1, Math.abs(n[i])));
    if (!(worst < 1e-4)) fail(`differs from Nil by ${worst.toExponential(2)}`);
    return `${found} paths (${out.join(', ')}): end within ${worstEnd.toExponential(1)} m of the source, spreading within ${(worstJ * 100).toFixed(2)} %; flat plane: Nil within ${worst.toExponential(1)}`;
  } },

  { group: 'curved', name: 'following each path back from the listener (exponential map) ends at the source, in every geometry', run() {
    const out = [];
    for (const type of ['sphere', 'hyperbolic', 's2r', 'h2r', 'nil', 'sl2', 'sol']) {
      let worst = 0, n = 0;
      for (const [lis, src] of [[[1.2, -0.7, 0.4], [-1.5, 2.1, 3]], [[0, 0, 0], [2, 1, -1.5]], [[-0.8, 1.1, 2], [1.4, 0.3, 40]], [[2, 2, -1], [0.5, -1.5, -38]]]) {
        const sc = makeScene((s) => { s.world.geometry = { type, radius: 3 }; s.listener.position = [...lis, 0, 0]; s.render.irLength = 0.5; });
        const ctx = prepare(sc);
        const r = sourceIR(ctx, Float64Array.of(...src, 0, 0));
        const P = r.paths;
        for (let i = 0; i < P.count; i++) {
          let live = false; for (let k = 0; k < ctx.basis.K; k++) if (P.gain[i * ctx.basis.K + k] !== 0) live = true;
          if (!live) continue;
          const L = P.delay[i] * C;
          const end = expMap(sc.world, lis, [P.dir[i * 3], P.dir[i * 3 + 1], P.dir[i * 3 + 2]], L);
          const miss = distance(sc.world, end, src);
          n++;
          // directions are stored in single precision (6e-8); hyperbolic geometries magnify that by R·sinh(L/R) / 방향은 단정밀도로 저장되고 쌍곡 계열은 그 오차를 키움
          const slack = ['hyperbolic', 'h2r', 'sl2'].includes(type) ? 3e-7 * 3 * Math.sinh(L / 3) : 0;
          worst = Math.max(worst, (miss - slack) / L);
          if (!(miss < 1e-5 * Math.max(1, L) + slack)) fail(`${type}: path ${i} of length ${L.toFixed(2)} m from [${lis}] ends ${miss.toExponential(2)} m from the source [${src}]`);
        }
      }
      out.push(`${type}: ${n} paths, within ${Math.max(0, worst).toExponential(1)} of their length`);
    }
    return out.join('; ');
  } },

  { group: 'viewport', name: 'listener\'s view: an image sits where its path arrives from, its size is 1/distance in flat space, and following it back ends at the point', run() {
    const eye = [1, 2, 1.5], p = [4, 6, 1.5];
    // flat open space: one image, straight at the point, size 1/5 / 평탄한 열린 공간: 상 하나
    let sc = makeScene((s) => { s.world.shape.type = 'free'; });
    let sight = sightProvider(sc, eye);
    let im = sight.images(p, new Float32Array(sight.count * 5));
    if (sight.count !== 1) fail(`open space shows ${sight.count} images of a point`);
    near(im[0], 0.6, 1e-6, 'direction x'); near(im[1], 0.8, 1e-6, 'direction y'); near(im[3], 5, 1e-6, 'length'); near(im[4], 0.2, 1e-6, 'size');
    // a room with mirrors for walls: the point and its reflections, none dimmed by the walls / 거울 방: 반사상들
    sc = makeScene((s) => { s.world.shape.type = 'room'; s.world.shape.size = [7, 8, 3]; s.world.shape.wallAbsorption = 0.6; });
    sight = sightProvider(sc, eye);
    im = sight.images(p, new Float32Array(sight.count * 5));
    let seen = 0;
    for (let i = 0; i < sight.count; i++) if (im[i * 5 + 4] > 0) { seen++; near(im[i * 5 + 4] * im[i * 5 + 3], 1, 1e-4, `mirror image ${i}: size × length`); }
    if (seen < 20) fail(`the mirror room shows only ${seen} images`);
    // curved geometries: every image, followed back along its geodesic, is the point / 휜 기하: 모든 상을 되짚으면 그 점
    const out = [`room: ${seen} images`];
    for (const type of ['sphere', 's2r', 'nil', 'sl2']) {
      sc = makeScene((s) => { s.world.shape.type = 'free'; s.world.geometry = { type, radius: 3 }; });
      const far = type === 'nil' || type === 'sl2' ? [2, 1, 40] : [4, 6, 1.5];
      sight = sightProvider(sc, eye);
      im = sight.images(far, new Float32Array(sight.count * 5));
      let n = 0;
      for (let i = 0; i < sight.count; i++) {
        if (!(im[i * 5 + 4] > 0)) continue;
        const end = expMap(sc.world, eye, [im[i * 5], im[i * 5 + 1], im[i * 5 + 2]], im[i * 5 + 3]);
        const miss = distance(sc.world, end, far);
        if (!(miss < 1e-4 * im[i * 5 + 3])) fail(`${type}: image ${i} at ${im[i * 5 + 3].toFixed(2)} m leads ${miss.toExponential(2)} m away from the point`);
        n++;
      }
      if (n < 2) fail(`${type}: only ${n} image(s) of the point`);
      out.push(`${type}: ${n} images`);
    }
    return out.join('; ');
  } },

  { group: 'viewport', name: 'listener\'s view shows every source: its nearest image is named, a far one keeps a visible size, one out of sight gets an edge arrow', run() {
    const colours = { bg: '#000', wall: '#888', listener: '#f80', text: '#fff' };
    const look = (pos, type = 'euclid') => {
      const sc = makeScene((s) => { s.world.geometry = { type, radius: 3 }; s.sources = [makeSource({ id: 'a', name: 'SRC', position: [...pos, 0, 0] })]; });
      const c = document.createElement('canvas'); c.width = 800; c.height = 500;
      const g = c.getContext('2d'), texts = [], fill = g.fillText.bind(g);
      g.fillText = (t, x, y) => { texts.push(String(t)); fill(t, x, y); };
      const info = createInsideView().draw(g, 800, 500, sc, null, { yaw: 0, pitch: 0, fov: 80 }, colours);
      return { ...info, named: texts.filter((t) => t.startsWith('SRC ·')).length };
    };
    const ahead = look([0, 5, 0]), behind = look([0, -5, 0]), far = look([0, 50, 0]), curved = look([1, 2, 0.5], 'nil');
    if (!(ahead.drawn === 1 && ahead.away === 0 && ahead.named === 1)) fail(`ahead: drawn ${ahead.drawn}, arrows ${ahead.away}, names ${ahead.named}`);
    if (!(behind.drawn === 0 && behind.away === 1 && behind.named === 1)) fail(`behind: drawn ${behind.drawn}, arrows ${behind.away}, names ${behind.named}`);
    if (!(far.drawn === 1 && far.named === 1)) fail(`50 m ahead: drawn ${far.drawn}, names ${far.named}`);
    if (!(curved.drawn + curved.away >= 1 && curved.named === 1)) fail(`Nil: drawn ${curved.drawn}, arrows ${curved.away}, names ${curved.named} (the nearest image must be named even when it is not path 0)`);
    return `ahead ${ahead.drawn}, behind → arrow ${behind.away}, Nil drawn ${curved.drawn}`;
  } },
  { group: 'viewport', name: 'probe light: bounces between walls, crosses wrap and flip boundaries, returns round the 3-sphere, and halves over the set distance', run() {
    const out = [];
    // room: along x from x = 1 in a 7 m room the light is back after 14 m, and at 8 m it has bounced to x = 5 / 방: 14 m 뒤 제자리
    let sc = makeScene((s) => { s.world.shape.type = 'room'; s.world.shape.size = [7, 5, 3]; });
    let tr = makeTracer(sc.world, [1, 2, 1.5]);
    let p = tr.point([1, 0, 0], 8); near(p[0], 5, 1e-9, 'room x after 8 m');
    p = tr.point([1, 0, 0], 14); near(p[0], 1, 1e-9, 'room x after 14 m');
    const dir = [0.6, 0.64, 0.48];
    for (let k = 0; k < 400; k++) { p = tr.point(dir, k * 0.37); if (p[0] < -1e-9 || p[0] > 7 + 1e-9 || p[1] < -1e-9 || p[1] > 5 + 1e-9 || p[2] < -1e-9 || p[2] > 3 + 1e-9) fail(`the light left the room at ${k * 0.37} m: [${p}]`); }
    // every folded point is the unfolded one's partner: the shape's own image of it lands back on the straight line / 접은 점의 복제가 직선 위에 있음
    for (const axes of [['wrap', 'wrap', 'wrap'], ['flip', 'wrap', 'hard'], ['hard', 'flip', 'wrap'], ['wrap', 'flip', 'open']]) {
      sc = makeScene((s) => { s.world.shape.type = 'custom'; s.world.shape.axes = axes; s.world.shape.size = [4, 3, 2.5]; });
      const shape = makeShape(sc.world.shape);
      tr = makeTracer(sc.world, [1, 2, 1]);
      const img = [0, 0, 0];
      for (let k = 1; k < 60; k++) {
        const s = k * 0.83, q = [1 + s * dir[0], 2 + s * dir[1], 1 + s * dir[2]];
        p = tr.point(dir, s);
        const idx = axes.map((b, x) => (b === 'open' ? 0 : Math.floor(q[x] / sc.world.shape.size[x])));
        shape.image(p, idx[0], idx[1], idx[2], img);
        const miss = Math.hypot(img[0] - q[0], img[1] - q[1], img[2] - q[2]);
        if (!(miss < 1e-9)) fail(`${axes}: at ${s.toFixed(2)} m the folded point [${p.map((v) => v.toFixed(3))}] is not the copy of the straight one (off by ${miss.toExponential(2)})`);
      }
    }
    out.push('room and four boundary mixes fold correctly');
    // sheared torus: stays in the cell / 기울어진 토러스: 칸 안에 머묾
    sc = makeScene((s) => { s.world.shape.type = 'torus'; s.world.shape.size = [4, 3, 2.5]; s.world.shape.angles = [80, 70, 60]; });
    const V = latticeVectors(sc.world.shape);
    tr = makeTracer(sc.world, [1, 1, 1]);
    for (let k = 0; k < 200; k++) {
      p = tr.point(dir, k * 0.41);
      const f2 = p[2] / V[2][2], f1 = (p[1] - f2 * V[2][1]) / V[1][1], f0 = (p[0] - f1 * V[1][0] - f2 * V[2][0]) / V[0][0];
      if ([f0, f1, f2].some((f) => f < -1e-9 || f > 1 + 1e-9)) fail(`sheared torus: the light left the cell at ${k * 0.41} m`);
    }
    // 3-sphere of radius 2: back at the start after 2πR, whatever the direction / S³: 2πR 뒤 제자리
    sc = makeScene((s) => { s.world.geometry = { type: 'sphere', radius: 2 }; });
    tr = makeTracer(sc.world, [0.5, -0.3, 0.8]);
    p = tr.point(dir, 4 * Math.PI);
    out.push(near(distance(sc.world, p, [0.5, -0.3, 0.8]), 0, 1e-6, 'S³ after 2πR, distance from the start'));
    // laser samples are `step` apart along the geodesic; the flash shell is at its radius / 레이저 표본 간격, 퍼지는 빛의 반지름
    const path = laserPath(sc.world, [0.5, -0.3, 0.8], dir, 2);
    near(path.range, 10, 1e-12, 'laser range');
    for (const k of [1, 7, 23]) near(distance(sc.world, path.pts[k], [0.5, -0.3, 0.8]), k * path.step, 1e-6, `laser sample ${k}`);
    for (const line of flashShell(sc.world, [0.5, -0.3, 0.8], 1.7)) near(distance(sc.world, line.pts[5], [0.5, -0.3, 0.8]), 1.7, 1e-6, 'flash radius');
    out.push(near(brightness(30, 10), 0.125, 1e-12, 'brightness after three half-distances'));
    return out.join('; ');
  } },

  { group: 'viewport', name: 'probe light in other views: aimed laser reaches the source, unfolded laser is straight, flash section in other axes', run() {
    const out = [];
    // aim: the laser sent along the shortest sight path reaches the source after that length / 조준: 레이저가 음원에 닿음
    const eye = [1.2, 0.9, 1.1], src = [3.1, 2.6, 0.7];
    for (const [name, edit] of [['room', (s) => { s.world.shape.type = 'room'; s.world.shape.size = [5, 4, 3]; }], ['S³', (s) => { s.world.geometry = { type: 'sphere', radius: 3 }; }], ['H³', (s) => { s.world.geometry = { type: 'hyperbolic', radius: 3 }; }], ['Nil', (s) => { s.world.geometry = { type: 'nil', radius: 3 }; }]]) {
      const sc = makeScene(edit), hit = shortestSight(sc, eye, src);
      if (!hit) { fail(`${name}: no sight path to the source`); continue; }
      const end = makeTracer(sc.world, eye).point(hit.dir, hit.length), miss = distance(sc.world, end, src);
      if (!(miss < 1e-3 * hit.length)) fail(`${name}: the aimed laser misses the source by ${miss.toExponential(2)} m`);
      if (!(hit.length <= distance(sc.world, eye, src) * (1 + 1e-6) + 1e-9)) fail(`${name}: the aimed path ${hit.length} m is longer than the distance`);
      out.push(`${name} ${hit.length.toFixed(3)} m`);
    }
    // room: the shortest path is the straight one / 방: 가장 짧은 경로는 직선
    const room = makeScene((s) => { s.world.shape.type = 'room'; s.world.shape.size = [5, 4, 3]; });
    near(shortestSight(room, eye, src).length, Math.hypot(1.9, 1.7, -0.4), 1e-9, 'room aim length');
    // unfolded: no folding, a straight line out of the cell / 펼쳐 보기: 접지 않은 직선
    const dir = [0.6, 0.64, 0.48], path = laserPath(room.world, eye, dir, 4, { unfold: true });
    for (const k of [10, 150, 199]) { const p = path.pts[k], s = k * path.step; near(Math.hypot(p[0] - eye[0] - s * dir[0], p[1] - eye[1] - s * dir[1], p[2] - eye[2] - s * dir[2]), 0, 1e-9, `unfolded laser sample ${k}`); }
    if (path.cut.some((c) => c)) fail('the unfolded laser has cuts');
    // 4 axes, x y w shown: the section is at radius r, keeps z, and the laser keeps w / 4축: 단면의 반지름, z 유지, 레이저의 w 유지
    const w4 = makeScene((s) => { s.world.dimension = 4; s.world.shape.type = 'free'; });
    const o4 = [0.5, -1, 0.7, 2.2];
    for (const line of flashShell(w4.world, o4, 1.3, { axes: [0, 1, 3] })) for (const p of [line.pts[3], line.pts[17]]) {
      near(Math.hypot(p[0] - o4[0], p[1] - o4[1], p[2] - o4[2], p[3] - o4[3]), 1.3, 1e-9, '4-D flash radius');
      near(p[2], o4[2], 1e-12, '4-D flash: dropped z kept');
    }
    const l4 = laserPath(w4.world, o4, dir, 2);
    near(l4.pts[40][3], 2.2, 1e-12, '4-D laser keeps w');
    out.push('unfolded laser straight; 4-D flash section and laser right');
    return out.join('; ');
  } },

  { group: 'viewport', name: 'timeline: rows hold each source\'s signal and motion stretches, the span covers them, the window is the preview\'s', run() {
    const sc = makeScene((s) => {
      s.signals = [makeSignal({ id: 'a', kind: 'builtin', builtin: { type: 'noise', params: {} }, start: 1, duration: 2 }), makeSignal({ id: 'b', kind: 'builtin', builtin: { type: 'noise', params: {} }, start: 0.5, duration: 1 })];
      s.sources = [makeSource({ id: 's1', signal: 'a', position: [1, 2, 0, 0, 0], motion: { type: 'line', to: [4, 2, 0], start: 2, duration: 6 } }), makeSource({ id: 's2', signal: 'b', position: [0, 3, 0, 0, 0] }),
        makeSource({ id: 's3', signal: 'b', position: [1, 1, 0, 0, 0], motion: { type: 'orbit', center: [0, 0, 0], period: 4, start: 0 } })];
    });
    let m = timelineModel(sc, { mode: 'test', t0: 0, length: 3 });
    near(m.span, 8, 1e-12, 'span (the line motion ends last)');
    near(m.rows[0].clip[0], 1, 1e-12, 'first clip from'); near(m.rows[0].clip[1], 3, 1e-12, 'first clip to');
    near(m.rows[0].motion[1], 8, 1e-12, 'line motion ends');
    if (m.rows[1].motion !== null) fail('a fixed source has a motion stretch');
    if (m.rows[2].motion[1] !== Infinity) fail('an orbit should have no end');
    if (m.window !== null) fail('test mode shows a preview window');
    m = timelineModel(sc, { mode: 'scene', t0: 2.5, length: 40 });
    near(m.window[0], 2.5, 1e-12, 'window from'); near(m.window[1], 22.5, 1e-12, 'window to (20 s at most)');
    return `span ${m.span} s, ${m.rows.length} rows`;
  } },

  { group: 'viewport', name: 'outside view: the floor of S³ is a globe on which straight-line distance is the chord of the true distance; the ball keeps H³ inside; the doughnut closes', run() {
    const R = 3, a = [0, 0, 0], b = [0, 0, 0];
    const sph = defaultScene().world; sph.geometry = { ...sph.geometry, type: 'sphere', radius: R };
    const M = outsideMap(sph);
    let worst = 0, off = 0;
    for (const [p, q] of [[[1, 2, 0], [-4, 0.5, 0]], [[0, 0, 0], [0, 7, 0]], [[5, -3, 0], [2, 8, 0]]]) {
      M.map(p, a); M.map(q, b);
      off = Math.max(off, Math.abs(Math.hypot(...a) - R), Math.abs(Math.hypot(...b) - R));
      worst = Math.max(worst, Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) - 2 * R * Math.sin(distance(sph, p, q) / (2 * R))));
    }
    if (off > 1e-9 || worst > 1e-9) fail(`globe: off the sphere by ${off}, chord wrong by ${worst}`);
    M.map([1, 2, 2.5], a);
    if (!(Math.hypot(...a) < R)) fail('a point off the floor is not inside the globe');
    // turned a quarter in the fourth direction, the picture is the slice through the origin: height is R·sin(z/R) / 넷째 방향으로 90° 돌리면 원점을 지나는 단면이 보임
    const T = outsideMap(sph, { turn: 90 });
    T.map([0, 0, 2], a);
    if (Math.abs(a[2] - R * Math.sin(2 / R)) > 1e-9) fail(`turned 90°: height ${a[2]}`);
    const hyp = defaultScene().world; hyp.geometry = { ...hyp.geometry, type: 'hyperbolic', radius: R };
    const H = outsideMap(hyp);
    H.map([400, -300, 200], a);
    if (!(Math.hypot(...a) <= 2 * R)) fail('H³: a far point left the ball');
    H.map([0.001, 0, 0], a);
    if (Math.abs(a[0] - 0.001) > 1e-9) fail('H³: the ball is not true to scale at the origin');
    const tor = defaultScene().world; tor.shape = { ...tor.shape, type: 'torus', size: [6, 4, 3] };
    const D = outsideMap(tor);
    if (!D) return `globe chord exact to ${worst.toExponential(1)}; torus shape not available in this scene format`;
    D.map([1, 1.5, 1], a); D.map([1 + 6 * 2, 1.5 - 4, 1], b);
    const gap = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    if (gap > 1e-9) fail(`doughnut: a point and its copy are ${gap} apart`);
    if (outsideMap(defaultScene().world) && defaultScene().world.shape.type === 'free') fail('free flat space was given a shape');
    return `globe chord exact to ${worst.toExponential(1)}, doughnut closes to ${gap.toExponential(1)}`;
  } },

  // ───────────────────────────── viewport camera
  { group: 'viewport', name: 'axes: C(n, 3) choices of three; what the picture shows and what the ring tells add up to the true distance', run() {
    for (const [n, count] of [[3, 1], [4, 4], [5, 10]]) if (axisTriples(n).length !== count) fail(`${n} axes: ${axisTriples(n).length} choices, expected ${count}`);
    const a = [0.4, -1.2, 2.5, 0.7, -3.1], b = [2.0, 0.3, -0.5, -1.4, 0.9];
    const full = Math.hypot(...a.map((v, i) => v - b[i]));
    let worst = 0;
    for (const S of axisTriples(5)) {
      const dropped = droppedAxes(S, 5);
      if ([...S, ...dropped].sort().join() !== '0,1,2,3,4') fail(`shown ${S} and dropped ${dropped} are not all five axes`);
      const p = displayPoint(a, S), q = displayPoint(b, S), off = droppedOffset(a, b, dropped);
      worst = Math.max(worst, Math.abs(Math.hypot(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), off.dist) - full));
    }
    if (worst > 1e-12) fail(`shown and dropped parts miss the true distance by ${worst}`);
    const xyz = displayPoint(a, [0, 1, 2]);
    if (xyz[0] !== a[0] || xyz[1] !== a[1] || xyz[2] !== a[2]) fail('x y z is not the picture as it was');
    if (displayPoint([1, 2, 3], [0, 1, 3])[2] !== 0) fail('a point without w is not drawn at w = 0');
    if (validAxes([0, 1, 4], 4).join() !== '0,1,2' || validAxes([0, 1, 3], 4).join() !== '0,1,3') fail('a choice outside the world\'s axes is not refused');
    const curved = defaultScene().world; curved.dimension = 5; curved.geometry.type = 'sphere';
    const flat = defaultScene().world; flat.dimension = 4.2;
    if (axisCount(curved) !== 3 || axisCount(flat) !== 5) fail(`axis count: curved ${axisCount(curved)}, dimension 4.2 ${axisCount(flat)}`);
    const off = droppedOffset([0, 0, 0, -2, 0.5], [0, 0, 0, 0, 0], [3, 4]);
    if (off.sign !== -1) fail('the sign is not that of the larger part');
    return `1, 4, 10 choices for 3, 4, 5 axes; ten views of two points in five axes: worst error ${worst.toExponential(1)}`;
  } },
  { group: 'viewport', name: 'camera: top view is the old map (x right, y up); a pixel\'s line of sight passes through the point drawn there', run() {
    const cam = makeCamera();
    Object.assign(cam, VIEWS.top, { ortho: true, target: [3, 2, 0], distance: 10 });
    let P = makeProjector(cam, 800, 600);
    const s = [0, 0, 0], t = [0, 0, 0];
    P.project([3, 2, 1.5], s);
    if (Math.abs(s[0] - 400) > 1e-9 || Math.abs(s[1] - 300) > 1e-9) fail(`target drawn at ${s}`);
    P.project([4, 2, 0], s); P.project([3, 3, 7], t);
    if (!(s[0] > 400 && Math.abs(s[1] - 300) < 1e-9 && t[1] < 300 && Math.abs(t[0] - 400) < 1e-9)) fail('top view: x is not to the right or y is not up');
    const out = ['top view: x right, y up, height ignored'];
    Object.assign(cam, VIEWS.front);
    P = makeProjector(cam, 800, 600);
    P.project([4, 2, 0], s); P.project([3, 2, 1], t);
    if (!(s[0] > 400 && t[1] < 300)) fail('front view: x is not to the right or z is not up');
    let worst = 0;
    for (const ortho of [false, true]) {
      Object.assign(cam, { azimuth: -37, elevation: 24, ortho, target: [1, -2, 0.5], distance: 9 });
      P = makeProjector(cam, 800, 600);
      for (const p of [[2, 1, 0.3], [-3, 0.5, 2], [1, -2, 0.5], [0, 4, -1]]) {
        P.project(p, s);
        const ray = P.ray(s[0], s[1]);
        const v = p.map((x, i) => x - ray.origin[i]), along = v[0] * ray.dir[0] + v[1] * ray.dir[1] + v[2] * ray.dir[2];
        worst = Math.max(worst, Math.hypot(...v.map((x, i) => x - along * ray.dir[i])));
        // dragging level with the floor: the pixel under the point gives the point back / 수평 끌기
        const q = rayPlane(ray, p, [0, 0, 1]);
        worst = Math.max(worst, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
        // dragging along z: a pixel above moves the point along the axis only / 축 끌기
        P.project([p[0], p[1], p[2] + 0.7], t);
        worst = Math.max(worst, Math.abs(rayAxis(P.ray(t[0], t[1]), p, [0, 0, 1]) - 0.7));
      }
    }
    if (!(worst < 1e-9)) fail(`line of sight misses by ${worst}`);
    out.push(`lines of sight, level drag and axis drag exact to ${worst.toExponential(1)} m`);
    cam.ortho = false;
    frameSphere(cam, [1, 1, 1], 3, 800 / 600);
    P = makeProjector(cam, 800, 600);
    let inside = true;
    for (const d of [P.r, P.u, P.r.map((v) => -v), P.u.map((v) => -v)]) { P.project([1 + 3 * d[0], 1 + 3 * d[1], 1 + 3 * d[2]], s); if (s[0] < 0 || s[0] > 800 || s[1] < 0 || s[1] > 600) inside = false; }
    if (!inside) fail('a framed sphere sticks out of the view');
    out.push('a framed sphere fits the view');
    return out.join('; ');
  } },

  // ───────────────────────────── Sol
  { group: 'sol', name: 'Sol: in a vertical plane the shortest path is that of the hyperbolic plane; paths are geodesics of the metric with the stated spreading', run() {
    const R = 3;
    const sc = (lis) => makeScene((s) => { s.world.geometry = { type: 'sol', radius: R }; s.listener.position = [...lis, 0, 0]; s.render.irLength = 0.12; });
    const paths = (lis, src) => { const ctx = prepare(sc(lis)), P = allocPaths(ctx.provider.count, ctx.basis.K); ctx.provider.evaluate(Float64Array.of(...src, 0, 0), P); const o = []; for (let i = 0; i < P.count; i++) if (P.gain[i * ctx.basis.K] !== 0 || P.gain[i * ctx.basis.K + 1] !== 0) o.push({ L: P.delay[i] * C, g: Math.abs(P.gain[i * ctx.basis.K]) + Math.abs(P.gain[i * ctx.basis.K + 1]), d: [P.dir[i * 3], P.dir[i * 3 + 1], P.dir[i * 3 + 2]] }); return o.sort((x, y) => x.L - y.L); };
    // the plane y = const is the upper half-plane with w = R·e^(−z/R): cosh(d/R) = 1 + (Δx² + Δw²)/(2·w₁·w₂)
    const l0 = [0.5, 1, 0.4], s0 = [4.5, 1, -1.3], w1 = R * Math.exp(-l0[2] / R), w2 = R * Math.exp(-s0[2] / R);
    const exact = R * Math.acosh(1 + (16 + (w1 - w2) ** 2) / (2 * w1 * w2));
    const plane = paths(l0, s0);
    if (!plane.length || Math.abs(plane[0].L - exact) > 1e-6) fail(`shortest path in the plane y = const: ${plane[0]?.L} m, hyperbolic plane ${exact} m`);
    // a generic pair, far enough for several paths / 여러 경로가 생길 만큼 먼 일반적인 쌍
    const lis = [0.4, -0.3, 0.2], src = [13, 12, 0.5];
    const found = paths(lis, src);
    if (found.length < 2) fail(`only ${found.length} path`);
    const metric = (p) => [[Math.exp((2 * p[2]) / R), 0, 0], [0, Math.exp((-2 * p[2]) / R), 0], [0, 0, 1]];
    const flow = geodesicFlow(metric);
    const el = Math.exp(lis[2] / R), vel = (d) => [d[0] / el, d[1] * el, d[2]];
    let worstEnd = 0, worstJ = 0;
    for (const p of found.slice(0, 4)) {
      const end = flow(lis, vel(p.d), p.L), ee = Math.exp(end[2] / R);
      const miss = Math.hypot(ee * (end[0] - src[0]), (end[1] - src[1]) / ee, end[2] - src[2]);
      worstEnd = Math.max(worstEnd, miss / p.L);
      if (!(miss < 2e-3 * p.L)) fail(`path of ${p.L.toFixed(2)} m ends ${miss.toExponential(2)} m from the source`);
      const eps = 2e-4, d = p.d;
      const u1 = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      let e1 = u1.map((x, k) => x - d[k] * (u1[0] * d[0] + u1[1] * d[1] + u1[2] * d[2])); const n1 = Math.hypot(...e1); e1 = e1.map((x) => x / n1);
      const e2 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
      const disp = (e) => { const dd = d.map((x, k) => x + eps * e[k]); const n = Math.hypot(...dd); const q = flow(lis, vel(dd.map((x) => x / n)), p.L); return [(ee * (q[0] - end[0])) / eps, (q[1] - end[1]) / ee / eps, (q[2] - end[2]) / eps]; };
      const a = disp(e1), c = disp(e2);
      const area = Math.hypot(a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]);
      const errJ = Math.abs(1 / Math.sqrt(area) - p.g) / p.g;
      worstJ = Math.max(worstJ, errJ);
      if (!(errJ < 0.03)) fail(`path of ${p.L.toFixed(2)} m: level ${p.g.toExponential(3)}, neighbouring geodesics give ${(1 / Math.sqrt(area)).toExponential(3)}`);
    }
    const back = paths(src, lis);
    if (back.length !== found.length) fail(`${found.length} paths one way, ${back.length} the other`);
    let ex = 0; found.forEach((p, i) => { ex = Math.max(ex, Math.abs(p.L - back[i].L) / p.L, Math.abs(p.g - back[i].g) / p.g); });
    if (!(ex < 1e-4)) fail(`exchange changes lengths or levels by ${ex.toExponential(2)}`);
    return `plane y = const: ${plane[0].L.toFixed(4)} m (hyperbolic plane, within ${Math.abs(plane[0].L - exact).toExponential(1)} m); ${found.length} paths to a source ${Math.hypot(12.6, 12.3).toFixed(1)} m away in coordinates (${found.map((p) => p.L.toFixed(2)).join(', ')} m): ends within ${worstEnd.toExponential(1)} of the length, level within ${(worstJ * 100).toFixed(2)} %, exchange ${ex.toExponential(1)}`;
  } },

  // ───────────────────────────── the (κ, τ) plane
  { group: 'fibered', name: '(κ, τ) plane: the named geometries sit where they should (SL₂R~, Nil, S²×R, H²×R, flat space)', run() {
    const R = 4, src = [1.4, 2.2, 7], lis = [0.6, -0.8, 0.5];
    const mk = (geometry) => makeScene((s) => { s.world.geometry = geometry; s.listener.position = [...lis, 0, 0]; s.listener.yaw = 20; s.render.irLength = 0.25; });
    const diff = (a, b) => { let e = 0, m = 0; for (let ch = 0; ch < 2; ch++) for (let i = 0; i < Math.min(a[ch].length, b[ch].length); i++) { e = Math.max(e, Math.abs(a[ch][i] - b[ch][i])); m = Math.max(m, Math.abs(a[ch][i])); } return e / m; };
    const out = [];
    for (const [name, type, kappa, tau, tol] of [['SL₂R~', 'sl2', -1 / (R * R), 1 / (2 * R), 1e-6], ['Nil', 'nil', 0, 1 / (2 * R), 2e-3], ['S²×R', 's2r', 1 / (R * R), 0, 1e-9], ['H²×R', 'h2r', -1 / (R * R), 0, 1e-9]]) {
      const d = diff(irOf(mk({ type, radius: R }), src), irOf(mk({ type: 'fibered', kappa, tau }), src));
      if (!(d < tol)) fail(`${name}: differs by ${d.toExponential(2)} of the peak`);
      out.push(`${name} ${d.toExponential(1)}`);
    }
    const flat = diff(irOf(makeScene((s) => { s.listener.position = [...lis, 0, 0]; s.listener.yaw = 20; s.render.irLength = 0.25; }), src), irOf(mk({ type: 'fibered', kappa: 0, tau: 0 }), src));
    if (!(flat < 1e-6)) fail(`flat space: differs by ${flat.toExponential(2)}`);
    out.push(`flat ${flat.toExponential(1)}`);
    // H²×R is also the limit τ → 0 of SL₂R~ / H²×R은 SL₂R~의 τ → 0 극한이기도 함
    const lim = diff(irOf(mk({ type: 'h2r', radius: R }), src), irOf(mk({ type: 'fibered', kappa: -1 / (R * R), tau: 1e-5 }), src));
    if (!(lim < 1e-2)) fail(`τ = 10⁻⁵ against H²×R: differs by ${lim.toExponential(2)}`);
    out.push(`τ → 0 over a hyperbolic plane ${lim.toExponential(1)}`);
    return `difference from the named geometry, as a fraction of the peak: ${out.join(', ')}`;
  } },
  { group: 'fibered', name: 'blend between geometries: both ends are the named geometries, the middle is the midpoint of (κ, τ), H³ and Sol cannot be blended', run() {
    const R = 4, src = [1.4, 2.2, 7], lis = [0.6, -0.8, 0.5];
    const mk = (geometry) => makeScene((s) => { s.world.geometry = { ...s.world.geometry, ...geometry }; s.listener.position = [...lis, 0, 0]; s.listener.yaw = 20; s.render.irLength = 0.25; });
    const diff = (a, b) => { let e = 0, m = 0; for (let ch = 0; ch < 2; ch++) for (let i = 0; i < Math.min(a[ch].length, b[ch].length); i++) { e = Math.max(e, Math.abs(a[ch][i] - b[ch][i])); m = Math.max(m, Math.abs(a[ch][i])); } return e / m; };
    const out = [];
    // tolerances as in the check above; Nil's own solver differs from the (κ, τ) one by ~1e-3, S³ by its sampling / 위 점검과 같은 허용치
    // S³ is compared with the round sphere κ = 4τ², τ = 1/R of the plane: its own chart (distance from the origin) puts
    // the same coordinates elsewhere / S³은 평면 위의 둥근 구면과 비교 (원래 S³은 좌표계가 다름)
    for (const [type, other, tol] of [['euclid', 'nil', 1e-6], ['sphere', 's2r', 1e-9], ['s2r', 'h2r', 1e-9], ['h2r', 'sl2', 1e-9], ['nil', 'euclid', 2e-3], ['sl2', 'sphere', 1e-6]]) {
      const native = irOf(mk(type === 'sphere' ? { type: 'fibered', kappa: 4 / (R * R), tau: 1 / R } : { type, radius: R }), src);
      const a = diff(native, irOf(mk({ type: 'fibered', radius: R, blend: { on: true, from: type, to: other, t: 0 } }), src));
      const b = diff(native, irOf(mk({ type: 'fibered', radius: R, blend: { on: true, from: other, to: type, t: 1 } }), src));
      if (!(a < tol && b < tol)) fail(`${type}: start ${a.toExponential(2)}, end ${b.toExponential(2)} of the peak`);
      out.push(`${type} ${Math.max(a, b).toExponential(1)}`);
    }
    const mid = normalizeScene(mk({ type: 'fibered', radius: R, blend: { on: true, from: 'sphere', to: 'sl2', t: 0.5 } })).world.geometry;
    const p = blendPoint('sphere', R), q = blendPoint('sl2', R);
    if (Math.abs(mid.kappa - (p[0] + q[0]) / 2) > 1e-12 || Math.abs(mid.tau - (p[1] + q[1]) / 2) > 1e-12) fail(`midpoint S³–SL₂R~ is (${mid.kappa}, ${mid.tau})`);
    for (const type of ['hyperbolic', 'sol']) if (normalizeScene(mk({ type, blend: { on: true, from: 'euclid', to: 'nil', t: 0.5 } })).world.geometry.blend.on) fail(`${type} kept a blend`);
    const bad = normalizeScene(mk({ type: 'fibered', blend: { on: true, from: 'sol', to: 'hyperbolic', t: 3 } })).world.geometry.blend;
    if (bad.from !== 'euclid' || bad.to !== 'nil' || bad.t !== 1) fail(`H³ / Sol as ends were not refused: ${JSON.stringify(bad)}`);
    return `difference of the ends from the named geometry, as a fraction of the peak: ${out.join(', ')}; midpoint exact; H³, Sol refused`;
  } },
  { group: 'fibered', name: 'κ = 4τ² is the round 3-sphere of radius 1/τ: arrivals at d and 2πR − d + laps, gain ±1/(R·sin(d/R)), nothing else', run() {
    const tau = 0.1, R = 1 / tau;
    const sc = makeScene((s) => { s.world.geometry = { type: 'fibered', kappa: 4 * tau * tau, tau }; s.listener.position = [0.6, -0.8, 0.5, 0, 0]; s.render.irLength = 0.75; });
    const ctx = prepare(sc), P = allocPaths(ctx.provider.count, ctx.basis.K);
    ctx.provider.evaluate(Float64Array.of(2.4, 3.1, 4.2, 0, 0), P);
    const K = ctx.basis.K, turn = 2 * Math.PI * R, far = 0.75 * C;
    const list = [];
    for (let i = 0; i < P.count; i++) { let any = false; for (let k = 0; k < K; k++) if (P.gain[i * K + k] !== 0) any = true; if (any && P.delay[i] * C <= far) list.push(i); }
    list.sort((a, b) => P.delay[a] - P.delay[b]);
    const d = P.delay[list[0]] * C;
    const want = [];
    for (let j = 0; d + j * turn <= far; j++) want.push([d + j * turn, 1]);
    for (let j = 0; turn - d + j * turn <= far; j++) want.push([turn - d + j * turn, -1]);
    want.sort((a, b) => a[0] - b[0]);
    if (list.length !== want.length) fail(`${list.length} paths within ${far.toFixed(0)} m, the round sphere has ${want.length} (lengths ${list.map((i) => (P.delay[i] * C).toFixed(2)).join(', ')})`);
    const g = 1 / (R * Math.sin(d / R));
    let worstL = 0, worstG = 0;
    list.forEach((i, n) => {
      const L = P.delay[i] * C;
      worstL = Math.max(worstL, Math.abs(L - want[n][0]));
      // band 0, kernel 0 is the plain one, kernel 1 the 90° one / 0번 커널은 그대로, 1번은 위상 90°
      const plain = P.gain[i * K], quad = P.gain[i * K + 1];
      worstG = Math.max(worstG, Math.abs(plain - want[n][1] * g) / g, Math.abs(quad) / g);
      const dot = P.dir[i * 3] * P.dir[list[0] * 3] + P.dir[i * 3 + 1] * P.dir[list[0] * 3 + 1] + P.dir[i * 3 + 2] * P.dir[list[0] * 3 + 2];
      if (Math.abs(dot - want[n][1]) > 1e-4) fail(`path of ${L.toFixed(2)} m arrives from the wrong side (cos ${dot.toFixed(4)})`);
    });
    if (!(worstL < 1e-6 && worstG < 1e-4)) fail(`lengths off by ${worstL.toExponential(2)} m, gains by ${worstG.toExponential(2)}`);
    return `d = ${d.toFixed(3)} m, R = ${R} m: ${list.length} paths, lengths within ${worstL.toExponential(1)} m, gains ±${g.toFixed(4)} within ${worstG.toExponential(1)}, sides alternate`;
  } },
  { group: 'fibered', name: 'squashed sphere (κ ≠ 4τ²): paths are geodesics of the metric with the stated spreading; exchange and mirror symmetry hold', run() {
    const kappa = 0.04, tau = 0.07, q = Math.sqrt(kappa), P = (8 * Math.PI * tau) / kappa;
    const S = (r) => Math.sin(q * r) / q, A = (r) => (1 - Math.cos(q * r)) / kappa;
    const flow = geodesicFlow((p) => { const t = [0, -2 * tau * A(p[0]), 1]; const g = [[1, 0, 0], [0, S(p[0]) ** 2, 0], [0, 0, 0]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) g[i][j] += t[i] * t[j]; return g; });
    const polar = (p) => [Math.hypot(p[0], p[1]), Math.atan2(p[1], p[0]), p[2]];
    const lis = [1.2, -0.7, 0.4], src = [-1.5, 2.1, 3];
    const pl = polar(lis), ps = polar(src);
    const b = surfaceBase(lis, 1 / q, false)(src, [0, 0, 0]);
    const slots = bergerSlots(kappa, tau, 8), rows = bergerGeodesics(kappa, tau, b[0], Math.atan2(b[2], b[1]), src[2] - lis[2] - 2 * tau * fiberedTriangleArea(kappa, lis, src), slots, new Float64Array(slots.count * 7));
    const vel = (d) => { const vp = (-d[0] * Math.sin(pl[1]) + d[1] * Math.cos(pl[1])) / S(pl[0]); return [d[0] * Math.cos(pl[1]) + d[1] * Math.sin(pl[1]), vp, d[2] + 2 * tau * A(pl[0]) * vp]; };
    const found = [];
    for (let i = 0; i < slots.count; i++) if (rows[i * 7 + 5] && rows[i * 7] < 70) found.push(i);
    found.sort((x, y) => rows[x * 7] - rows[y * 7]);
    if (found.length < 4) fail(`only ${found.length} paths shorter than 70 m (${found.map((i) => rows[i * 7].toFixed(1)).join(', ')})`);
    let worstEnd = 0, worstJ = 0;
    for (const i of found.slice(0, 6)) {
      const L = rows[i * 7], d = [rows[i * 7 + 1], rows[i * 7 + 2], rows[i * 7 + 3]], J = rows[i * 7 + 4];
      const end = flow(pl, vel(d), L);
      const dz = end[2] - ps[2], miss = Math.hypot(end[0] - ps[0], S(ps[0]) * wrapAngle(end[1] - ps[1]), dz - P * Math.round(dz / P));
      worstEnd = Math.max(worstEnd, miss / L);
      if (!(miss < 1e-3 * L)) fail(`path of ${L.toFixed(2)} m ends ${miss.toExponential(2)} m from the source`);
      const eps = 1e-4;
      const u1 = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      let e1 = u1.map((x, k) => x - d[k] * (u1[0] * d[0] + u1[1] * d[1] + u1[2] * d[2])); const n1 = Math.hypot(...e1); e1 = e1.map((x) => x / n1);
      const e2 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
      const disp = (e) => { const dd = d.map((x, k) => x + eps * e[k]); const n = Math.hypot(...dd); const p = flow(pl, vel(dd.map((x) => x / n)), L); const dq = p.map((x, k) => (x - end[k]) / eps); return [dq[0], S(end[0]) * dq[1], dq[2] - 2 * tau * A(end[0]) * dq[1]]; };
      const a = disp(e1), c = disp(e2);
      const area = Math.hypot(a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]);
      const errJ = Math.abs(area - Math.abs(J)) / Math.abs(J);
      worstJ = Math.max(worstJ, errJ);
      if (!(errJ < 0.03)) fail(`path of ${L.toFixed(2)} m: spreading ${area.toFixed(3)} from neighbouring geodesics, formula ${Math.abs(J).toFixed(3)}`);
    }
    // exchange of source and listener, and the mirror image τ → −τ, y → −y (left and right ears swap) / 음원·청자 교환, 거울상
    const mk = (t, l, yaw) => makeScene((s) => { s.world.geometry = { type: 'fibered', kappa, tau: t }; s.listener.position = [...l, 0, 0]; s.listener.yaw = yaw; s.render.irLength = 0.3; });
    const flipY = (p) => [p[0], -p[1], p[2]];
    const x = irOf(mk(tau, lis, 20), src), y = irOf(mk(-tau, flipY(lis), 160), flipY(src)); // front and back swap under y → −y: yaw 20° → 160°
    let e = 0, m = 0;
    for (let i = 0; i < x[0].length; i++) { e = Math.max(e, Math.abs(x[0][i] - y[1][i]), Math.abs(x[1][i] - y[0][i])); m = Math.max(m, Math.abs(x[0][i])); }
    if (!(e < 1e-6 * m)) fail(`mirror image differs by ${(e / m).toExponential(2)}`);
    const count = (scene, from) => { const ctx = prepare(scene), Q = allocPaths(ctx.provider.count, ctx.basis.K); ctx.provider.evaluate(Float64Array.of(...from, 0, 0), Q); const l = []; for (let i = 0; i < Q.count; i++) if (Q.gain[i * ctx.basis.K] !== 0 || Q.gain[i * ctx.basis.K + 1] !== 0) { if (Q.delay[i] < 0.3) l.push([Q.delay[i] * C, Math.abs(Q.gain[i * ctx.basis.K]) + Math.abs(Q.gain[i * ctx.basis.K + 1])]); } return l.sort((p, r) => p[0] - r[0]); };
    const ab = count(mk(tau, lis, 0), src), ba = count(mk(tau, src, 0), lis);
    if (ab.length !== ba.length) fail(`${ab.length} paths one way, ${ba.length} the other`);
    let worstX = 0; ab.forEach((p, i) => { worstX = Math.max(worstX, Math.abs(p[0] - ba[i][0]), Math.abs(p[1] - ba[i][1]) / p[1]); });
    if (!(worstX < 1e-3)) fail(`exchange changes lengths or gains by ${worstX.toExponential(2)}`);
    return `${found.length} paths under 70 m; six shortest end within ${(worstEnd).toExponential(1)} of their length from the source, spreading within ${(worstJ * 100).toFixed(2)} %; mirror ${(e / m).toExponential(1)}; ${ab.length} paths the same either way (${worstX.toExponential(1)})`;
  } },
  { group: 'fibered', name: 'squashed sphere: a moving source gives the same result as a fixed one', run() {
    const base = (motion) => { const sc = defaultScene(); sc.world.geometry = { type: 'fibered', kappa: 0.04, tau: 0.07 }; sc.world.shape.type = 'free'; sc.render.irLength = 0.15; return withSource(sc, [-3, 1.5, 2.2], { type: 'sweep', params: { duration: 0.1, f0: 100, f1: 6000 } }, { motion }); };
    const x = renderScene(base({ type: 'fixed' }), new Map()).channels, y = renderScene(base({ type: 'line', to: [-3, 1.5, 2.2], duration: 1, start: 0 }), new Map()).channels;
    let err = 0, peak = 0;
    for (let c = 0; c < 2; c++) for (let i = 0; i < Math.min(x[c].length, y[c].length); i++) { err = Math.max(err, Math.abs(x[c][i] - y[c][i])); peak = Math.max(peak, Math.abs(x[c][i])); }
    if (!(peak > 1e-3 && err < 1e-2 * peak)) fail(`moving and fixed differ by ${(err / peak).toExponential(2)}`);
    return `moving vs fixed ${(err / peak).toExponential(1)} of the peak`;
  } },

  // ───────────────────────────── curved geometry × flat axis (four dimensions)
  { group: 'lift', name: 'basis: with focal lines and n = 4 every dimension term has a copy turned by 90°, and S²×R a half-order level for its foci; a scene from before has no flat axis', run() {
    const mk = (flatAxes) => prepare(makeScene((s) => { s.world.geometry = { type: 's2r', radius: 3, flatAxes }; })).basis;
    const b3 = mk(0), b4 = mk(1);
    // modes = 2·terms·(1 + halves): as it is and turned, plain and half-order (engine/focus.js) / 그대로·돌림 × 보통·반차수
    if (b3.n !== 3 || b3.terms !== 1 || b3.halves !== 1 || b3.modes !== 4 || b4.n !== 4 || b4.terms !== 2 || b4.modes !== 8) fail(`n ${b3.n} terms ${b3.terms} modes ${b3.modes}; lifted n ${b4.n} terms ${b4.terms} modes ${b4.modes}`);
    const resp = (h, f) => { let re = 0, im = 0; const w = (2 * Math.PI * f) / SR; for (let i = 0; i < h.length; i++) { re += h[i] * Math.cos(w * i); im += h[i] * Math.sin(w * i); } return [re, im]; }; // a delay is e^{+iωτ}, as in engine/basis.js / 지연을 e^{+iωτ}로 쓰는 규약
    const out = [];
    for (const f of [300, 1000, 4000]) for (const d of [0, 1]) {
      const [ar, ai] = resp(b4.kernels[d], f), [br, bi] = resp(b4.kernels[d + 2], f);
      // turned = −i × plain / 돌린 것 = −i × 그대로인 것
      const qr = (br * ar + bi * ai) / (ar * ar + ai * ai), qi = (bi * ar - br * ai) / (ar * ar + ai * ai);
      if (!(Math.abs(qr) < 5e-3 && Math.abs(qi + 1) < 5e-3)) fail(`term ${d} at ${f} Hz: turned / plain = ${qr.toFixed(4)} ${qi.toFixed(4)}i, expected −i`);
      if (d === 0 && f === 1000) out.push(`turned / plain at 1 kHz = ${qr.toFixed(4)} ${qi.toFixed(4)}i`);
    }
    const old = defaultScene(); old.world.geometry = { type: 'nil', radius: 5 };
    const n = normalizeScene(JSON.parse(JSON.stringify(old)));
    if (n.world.geometry.flatAxes !== 0 || axisCount(n.world) !== 3) fail('a file without flatAxes must stay three-dimensional');
    const lifted = normalizeScene(JSON.parse(serializeScene(makeScene((s) => { s.world.geometry = { type: 'nil', radius: 5, flatAxes: 1 }; }))));
    const flat = makeScene((s) => { s.world.geometry = { type: 'euclid', flatAxes: 1 }; });
    if (lifted.world.geometry.flatAxes !== 1 || axisCount(lifted.world) !== 4 || axisCount(flat.world) !== 3 || prepare(flat).basis.n !== 3) fail('flatAxes: kept through a save for a curved world, ignored for a flat one');
    return `${out.join('; ')}; old file → 3 coordinates, saved lifted world → 4, flat world ignores the field`;
  } },
  { group: 'lift', name: 'geometry × line becomes flat four-dimensional space as the radius grows (all eight geometries, source off along w)', run() {
    const lis = [0.4, -0.3, 0.2, 0.5, 0], src = [1.6, 2.7, 0.9, -1.2];
    const flat = sum2(irOf(makeScene((sc) => { sc.world.dimension = 4; sc.render.irLength = 0.1; sc.listener.position = lis; }), src));
    const pf = peakOf(flat);
    near(pf.index, (Math.hypot(1.2, 3, 0.7, 1.7) / C) * SR, 1.5, 'flat n = 4 arrival [samples]');
    const out = [];
    for (const geometry of [{ type: 'sphere', radius: 1e5 }, { type: 'hyperbolic', radius: 1e5 }, { type: 's2r', radius: 1e5 }, { type: 'h2r', radius: 1e5 }, { type: 'nil', radius: 1e5 }, { type: 'sl2', radius: 1e5 }, { type: 'sol', radius: 1e5 }, { type: 'fibered', kappa: 0, tau: 0 }]) {
      const h = sum2(irOf(makeScene((sc) => { sc.world.geometry = { ...geometry, flatAxes: 1 }; sc.render.irLength = 0.1; sc.listener.position = lis; }), src));
      let err = 0;
      for (let i = 0; i < Math.min(h.length, flat.length, pf.index + 2000); i++) err = Math.max(err, Math.abs(h[i] - flat[i]));
      if (!(err < 3e-4 * pf.value)) fail(`${geometry.type} × line: differs from flat n = 4 by ${(err / pf.value).toExponential(2)} of the peak`);
      out.push(`${geometry.type} ${(err / pf.value).toExponential(1)}`);
    }
    return `difference from flat n = 4, as a part of the peak: ${out.join(', ')}`;
  } },
  { group: 'lift', name: 'S³×E: the path sum agrees with the mode sum Σ m·sin(mχ)/(2π²R³·sin χ)·i·e^{ik|h|}/(2k), k² = ω²/c² − m²/R² (exact reference)', run() {
    // Source straight ahead: pressure = (L + R)/√2. Both sides damped by e^{−γt}. The engine's unit is the flat
    // four-dimensional far field at (1 m, 1 kHz): response = G₄ · 2·(2π)^{3/2}/√k_ref. / 엔진의 단위: (1 m, 1 kHz)의 평탄 4차원 원거리장
    const gam = 40, norm = (2 * Math.pow(2 * Math.PI, 1.5)) / Math.sqrt((2 * Math.PI * 1000) / C);
    const out = [];
    let worst = 0;
    for (const [R, chi, h, freqs] of [[3, 1.0, 2, [400, 1000, 1600]], [3, 2.4, 0.7, [500, 1500]], [5, 0.3, 4, [300, 800]], [2, 1.7, 0, [600]]]) {
      const sc = makeScene((s) => { s.world.geometry = { type: 'sphere', radius: R, flatAxes: 1 }; s.world.medium.lowCut = 0.5; s.render.irLength = 0.4; });
      const ch = irOf(sc, [0, R * chi, 0, h]);
      for (const f of freqs) {
        const w = 2 * Math.PI * f;
        let re = 0, im = 0;
        for (let i = 0; i < ch[0].length; i++) { const v = (ch[0][i] + ch[1][i]) * Math.SQRT1_2 * Math.exp((-gam * i) / SR); re += v * Math.cos((w * i) / SR); im += v * Math.sin((w * i) / SR); }
        let mr = 0, mi = 0;
        const k2r = (w * w - gam * gam) / (C * C), k2i = (2 * w * gam) / (C * C);
        for (let m = 1; m < 200000; m++) {
          const ar = k2r - (m / R) ** 2, mod = Math.hypot(ar, k2i);
          const kr = Math.sqrt((mod + ar) / 2), ki = Math.sqrt((mod - ar) / 2); // √ with positive imaginary part / 허수부가 양인 제곱근
          const e = Math.exp(-ki * h), er = e * Math.cos(kr * h), ei = e * Math.sin(kr * h);
          const den = 2 * (kr * kr + ki * ki); // i·e^{ikh}/(2k)
          const tr = (-(ei * kr - er * ki)) / den, ti = (er * kr + ei * ki) / den;
          const cm = (m * Math.sin(m * chi)) / (2 * Math.PI * Math.PI * R * R * R * Math.sin(chi));
          // h = 0: the terms fall off as 1/m only; the sum is taken as its Abel limit (weights e^{−εm}) / h = 0이면 아벨 합
          const wt = h > 0 ? 1 : Math.exp(-m * 2e-4);
          mr += cm * tr * wt; mi += cm * ti * wt;
          if (h > 0 ? ki * h > 40 : m * 2e-4 > 30) break;
        }
        mr *= norm; mi *= norm;
        const err = Math.hypot(re - mr, im - mi) / Math.hypot(mr, mi);
        worst = Math.max(worst, err);
        if (!(err < 0.02)) fail(`R ${R} m, χ ${chi} rad, h ${h} m, ${f} Hz: path sum ${re.toExponential(3)} ${im.toExponential(3)}i, mode sum ${mr.toExponential(3)} ${mi.toExponential(3)}i (${(err * 100).toFixed(1)} % apart)`);
      }
      out.push(`R ${R} m, χ ${chi} rad, h ${h} m at ${freqs.join(', ')} Hz`);
    }
    return `${out.join('; ')}: within ${(worst * 100).toFixed(2)} %`;
  } },
  { group: 'lift', name: 'S²×E² and H²×E²: z and w together are a flat plane, so only √(Δz² + Δw²) matters — focal lines included', run() {
    const out = [];
    for (const [geometry, ell] of [[{ type: 's2r', radius: 3 }, 2.2], [{ type: 'h2r', radius: 3 }, 2.2], [{ type: 'fibered', kappa: 0.2, tau: 0 }, 1.9]]) {
      const sc = makeScene((s) => { s.world.geometry = { ...geometry, flatAxes: 1 }; s.render.irLength = 0.25; });
      const a = sum2(irOf(sc, [0, ell, 1.2, 1.6])), b = sum2(irOf(sc, [0, ell, 2, 0])), c = sum2(irOf(sc, [0, ell, 0, -2]));
      const p = peakOf(a);
      let err = 0;
      for (let i = 0; i < Math.min(a.length, b.length, c.length); i++) err = Math.max(err, Math.abs(a[i] - b[i]), Math.abs(a[i] - c[i]));
      if (!(p.value > 1e-3 && err < 1e-4 * p.value)) fail(`${geometry.type}: (Δz, Δw) = (1.2, 1.6), (2, 0) and (0, −2) differ by ${(err / p.value).toExponential(2)} of the peak`);
      const paths = sourceIR(prepare(sc), Float64Array.of(0, ell, 1.2, 1.6, 0)).used;
      out.push(`${geometry.type}: ${paths} paths, the three agree within ${(err / p.value).toExponential(1)}`);
    }
    return out.join('; ');
  } },
  { group: 'lift', name: 'geometry × line: each path is its 3-D shadow tilted along w (L² = ℓ² + h², shadow ends above the source); exchange, moving source, quotient spaces', run() {
    const out = [];
    const types = ['sphere', 'hyperbolic', 's2r', 'h2r', 'nil', 'sl2', 'sol'];
    for (const type of types) {
      let worst = 0, n = 0;
      for (const [lis, src] of [[[1.2, -0.7, 0.4, 0.3], [-1.5, 2.1, 3, -1.4]], [[0, 0, 0, 0], [2, 1, -1.5, 2.5]], [[-0.8, 1.1, 2, -2], [1.4, 0.3, 40, 6]]]) {
        const sc = makeScene((s) => { s.world.geometry = { type, radius: 3, flatAxes: 1 }; s.listener.position = [...lis, 0]; s.render.irLength = 0.5; });
        const w3 = { ...sc.world, geometry: { ...sc.world.geometry, flatAxes: 0 } };
        const ctx = prepare(sc), P = sourceIR(ctx, Float64Array.of(...src, 0)).paths, h = src[3] - lis[3];
        for (let i = 0; i < P.count; i++) {
          let live = false; for (let k = 0; k < ctx.basis.K; k++) if (P.gain[i * ctx.basis.K + k] !== 0) live = true;
          if (!live) continue;
          const L = P.delay[i] * C, d = [P.dir[i * 3], P.dir[i * 3 + 1], P.dir[i * 3 + 2]], q = Math.hypot(...d), ell = L * q;
          if (Math.abs(L * L - ell * ell - h * h) > 1e-5 * L * L) fail(`${type}: path ${i}: L ${L}, shadow ${ell}, h ${h}`);
          const end = expMap(w3, lis, d.map((v) => v / q), ell);
          const miss = distance(w3, end, src);
          const slack = ['hyperbolic', 'h2r', 'sl2'].includes(type) ? 3e-7 * 3 * Math.sinh(ell / 3) : 0;
          n++; worst = Math.max(worst, (miss - slack) / L);
          if (!(miss < 2e-5 * Math.max(1, L) + slack)) fail(`${type}: shadow of path ${i} (length ${ell.toFixed(2)} m) ends ${miss.toExponential(2)} m from the source`);
        }
      }
      // exchange: one arrival inside the window, compared by its energy (the pan differs, the energy does not) / 교환: 창 안의 한 도착을 에너지로 비교
      const mk = (lis) => makeScene((s) => { s.world.geometry = { type, radius: 4, flatAxes: 1 }; s.listener.position = [...lis, 0]; s.render.irLength = 0.03; });
      const p = [1.2, -2, 0.6, 0.8], q = [-3, 1.5, 2.2, -1.1];
      const energy = (ch) => { let e = 0; for (const c of ch) for (let i = 0; i < 3000; i++) e += (c[i] || 0) ** 2; return Math.sqrt(e); };
      const a = irOf(mk(p), q), b = irOf(mk(q), p);
      if (!(energy(a) > 1e-3 && Math.abs(energy(a) - energy(b)) < 1e-3 * energy(a)) || Math.abs(peakOf(sum2(a)).index - peakOf(sum2(b)).index) > 1) fail(`${type}: energy ${energy(a)} one way, ${energy(b)} the other`);
      out.push(`${type}: ${n} paths, shadows within ${Math.max(0, worst).toExponential(1)} of the length, exchange ${(Math.abs(energy(a) - energy(b)) / energy(a)).toExponential(1)}`);
    }
    for (const geometry of [{ type: 'nil', radius: 4 }, { type: 'sphere', radius: 4 }, { type: 'fibered', kappa: 0.04, tau: 0.07 }]) {
      const q = [-3, 1.5, 2.2, -1.1];
      const base = (motion) => { const sc = defaultScene(); sc.world.geometry = { ...geometry, flatAxes: 1 }; sc.world.shape.type = 'free'; sc.render.irLength = 0.15; return withSource(sc, q, { type: 'sweep', params: { duration: 0.1, f0: 100, f1: 6000 } }, { motion }); };
      const x = renderScene(base({ type: 'fixed' }), new Map()).channels, y = renderScene(base({ type: 'line', to: [...q, 0], duration: 1, start: 0 }), new Map()).channels;
      let err = 0, peak = 0;
      for (let c = 0; c < 2; c++) for (let i = 0; i < Math.min(x[c].length, y[c].length); i++) { err = Math.max(err, Math.abs(x[c][i] - y[c][i])); peak = Math.max(peak, Math.abs(x[c][i])); }
      if (!(peak > 1e-3 && err < 1e-2 * peak)) fail(`${geometry.type}: moving and fixed differ by ${(err / peak).toExponential(2)}`);
      out.push(`${geometry.type} moving vs fixed ${(err / peak).toExponential(1)}`);
    }
    // projective space × line: every path of the quotient, tilted / 사영 공간 × 직선
    const proj = (flatAxes) => { const s = makeScene((x) => { x.world.geometry = { type: 'sphere', radius: 6, flatAxes }; x.world.shape.type = 'group'; x.listener.position = [0.5, -0.3, 0.2, 1, 0]; x.render.irLength = 0.2; }); s.world.shape.generators = groupPresets(s.world).projective; return prepare(s); };
    const c3 = proj(0), c4 = proj(1), src = Float64Array.of(1, 2, -0.5, -2, 0);
    const P3 = c3.provider.evaluate(src, allocPaths(c3.provider.count, c3.basis.K)), P4 = c4.provider.evaluate(src, allocPaths(c4.provider.count, c4.basis.K));
    if (P3.count !== P4.count || P3.count < 4) fail(`projective space: ${P3.count} paths, lifted ${P4.count}`);
    for (let i = 0; i < P3.count; i++) if (Math.abs(P4.delay[i] * C - Math.hypot(P3.delay[i] * C, 3)) > 1e-9 * P3.delay[i] * C + 1e-9) fail(`projective space × line: path ${i} is ${P4.delay[i] * C} m, shadow ${P3.delay[i] * C} m`);
    out.push(`projective space × line: ${P4.count} paths, each √(ℓ² + 3²)`);
    return out.join('; ');
  } },

  { group: 'lift', name: 'listener\'s view keeps the focal-line count of each image (S²×R: 0 for the near side, 1 from the far side, 2 after a lap)', run() {
    const sc = makeScene((s) => { s.world.geometry = { type: 's2r', radius: 3 }; });
    const sight = sightProvider(sc, [0, 0, 0]), im = sight.images([0, 2, 0.5], new Float64Array(sight.count * 5));
    const seen = [];
    for (let i = 0; i < sight.count; i++) if (im[i * 5 + 4] !== 0) seen.push([im[i * 5 + 3], sight.phase(i)]);
    seen.sort((a, b) => a[0] - b[0]);
    const want = [[2, 0], [6 * Math.PI - 2, 1], [6 * Math.PI + 2, 2], [12 * Math.PI - 2, 3]];
    for (let i = 0; i < want.length; i++) {
      near(seen[i][0], Math.hypot(want[i][0], 0.5), 1e-6, `image ${i} path length [m]`);
      if (seen[i][1] !== want[i][1]) fail(`image ${i}: ${seen[i][1]} focal lines (mod 4), expected ${want[i][1]}`);
    }
    return `first four images at ${seen.slice(0, 4).map((r) => `${r[0].toFixed(2)} m: ${r[1]}`).join(', ')}`;
  } },

  // ───────────────────────────── surface × surface (four dimensions)
  { group: 'surfaces', name: 'surface × surface: flat when both curvatures vanish; κ₂ = 0 is the (κ, τ = 0) plane × a flat axis; swapping the two surfaces changes nothing', run() {
    const lis = [0.4, -0.3, 0.2, 0.5, 0], src = [1.6, 2.7, 0.9, -1.2];
    const ir = (geometry, dimension = 3) => sum2(irOf(makeScene((sc) => { sc.world.geometry = geometry; sc.world.dimension = dimension; sc.render.irLength = 0.2; sc.listener.position = lis; }), src));
    const diff = (a, b) => { const p = peakOf(a); let e = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) e = Math.max(e, Math.abs(a[i] - b[i])); if (Math.abs(a.length - b.length) > 4096) e = Infinity; return e / p.value; };
    const out = [];
    const e0 = diff(ir({ type: 'euclid' }, 4), ir({ type: 'surfaces', kappa: 0, kappa2: 0 }));
    if (!(e0 < 1e-6)) fail(`κ₁ = κ₂ = 0 differs from flat n = 4 by ${e0.toExponential(2)} of the peak`);
    out.push(`flat: ${e0.toExponential(1)}`);
    for (const kappa of [0.2, -0.15]) {
      const e = diff(ir({ type: 'fibered', kappa, tau: 0, flatAxes: 1 }), ir({ type: 'surfaces', kappa, kappa2: 0 }));
      if (!(e < 1e-4)) fail(`κ₁ = ${kappa}, κ₂ = 0 differs from the (κ, 0) plane × line by ${e.toExponential(2)} of the peak`);
      out.push(`κ₁ = ${kappa}, κ₂ = 0 vs ${kappa > 0 ? 'S²×E²' : 'H²×E²'} of the lift: ${e.toExponential(1)}`);
    }
    // (x, y) ↔ (z, w) with κ₁ ↔ κ₂: the same paths in another order / 두 곡면을 맞바꾸면 같은 경로
    const paths = (kappa, kappa2, l, s) => {
      const ctx = prepare(makeScene((sc) => { sc.world.geometry = { type: 'surfaces', kappa, kappa2 }; sc.render.irLength = 0.3; sc.listener.position = l; }));
      const P = ctx.provider.evaluate(Float64Array.from(s), allocPaths(ctx.provider.count, ctx.basis.K)), rows = [];
      for (let i = 0; i < P.count; i++) { let g = 0; for (let k = 0; k < ctx.basis.K; k++) g += P.gain[i * ctx.basis.K + k] * (k + 1); rows.push([P.delay[i], g]); }
      return rows.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    };
    const A = paths(0.3, -0.1, [0.4, -0.3, 0.2, 0.5, 0], [1.6, 2.7, 0.9, -1.2, 0]), B = paths(-0.1, 0.3, [0.2, 0.5, 0.4, -0.3, 0], [0.9, -1.2, 1.6, 2.7, 0]);
    if (A.length !== B.length || A.length < 4) fail(`swap: ${A.length} paths one way, ${B.length} the other`);
    for (let i = 0; i < A.length; i++) if (Math.abs(A[i][0] - B[i][0]) > 1e-9 || Math.abs(A[i][1] - B[i][1]) > 1e-5 * Math.abs(A[i][1]) + 1e-12) fail(`swap: path ${i} is ${A[i]} one way, ${B[i]} the other`);
    out.push(`S²×H² = H²×S² with the coordinates swapped: ${A.length} paths`);
    const old = normalizeScene(JSON.parse(JSON.stringify({ ...defaultScene(), world: { ...defaultScene().world, geometry: { type: 'fibered', kappa: 0.1, tau: 0.1 } } })));
    const kept = normalizeScene(JSON.parse(serializeScene(makeScene((s) => { s.world.geometry = { type: 'surfaces', kappa: 0.3, kappa2: -0.2, flatAxes: 1 }; }))));
    if (old.world.geometry.kappa2 !== 0.04 || axisCount(old.world) !== 3 || kept.world.geometry.type !== 'surfaces' || kept.world.geometry.kappa2 !== -0.2 || axisCount(kept.world) !== 4 || prepare(kept).basis.n !== 4) fail('scene: kappa2 default / round trip / four coordinates');
    return `${out.join('; ')}; scene file keeps both curvatures, four coordinates`;
  } },
  { group: 'surfaces', name: 'S²×S²: the path sum agrees with the double mode sum Σ (2l₁+1)(2l₂+1)·P(cos θ₁)·P(cos θ₂)/(16π²R₁²R₂²·(λ − k²)) (exact reference)', run() {
    // Both sides damped by e^{−γt}. The mode sum is smoothed by e^{−ελ} (a source a few cm wide) so that it converges;
    // away from the source that multiplies it by e^{−εk²} exactly, which is taken out again. Unit as for S³×E.
    // 모드 합은 e^{−ελ}로 다듬어 수렴시키고(몇 cm 크기의 음원), 음원 밖에서는 그것이 정확히 e^{−εk²}배이므로 다시 나눔
    const gam = 40, eps = 1e-3, norm = (2 * Math.pow(2 * Math.PI, 1.5)) / Math.sqrt((2 * Math.PI * 1000) / C);
    const out = [];
    let worst = 0;
    for (const [R1, t1, R2, t2, freqs] of [[3, 1.0, 4, 0.8, [400, 1000]], [3, 2.4, 3, 0.5, [500, 1500]], [5, 0.3, 2.5, 2.0, [300, 800]]]) {
      const sc = makeScene((s) => { s.world.geometry = { type: 'surfaces', kappa: 1 / (R1 * R1), kappa2: 1 / (R2 * R2) }; s.world.medium.lowCut = 0.5; s.render.irLength = 0.4; });
      const ch = irOf(sc, [0, R1 * t1, R2 * t2, 0]);
      const legendre = (x, n) => { const p = new Float64Array(n); p[0] = 1; p[1] = x; for (let l = 1; l < n - 1; l++) p[l + 1] = ((2 * l + 1) * x * p[l] - l * p[l - 1]) / (l + 1); return p; };
      const n1 = Math.ceil(R1 * Math.sqrt(32 / eps)), n2 = Math.ceil(R2 * Math.sqrt(32 / eps));
      const a = legendre(Math.cos(t1), n1).map((p, l) => ((2 * l + 1) * p) / (4 * Math.PI * R1 * R1)), b = legendre(Math.cos(t2), n2).map((p, l) => ((2 * l + 1) * p) / (4 * Math.PI * R2 * R2));
      for (const f of freqs) {
        const w = 2 * Math.PI * f;
        let re = 0, im = 0;
        for (let i = 0; i < ch[0].length; i++) { const v = (ch[0][i] + ch[1][i]) * Math.SQRT1_2 * Math.exp((-gam * i) / SR); re += v * Math.cos((w * i) / SR); im += v * Math.sin((w * i) / SR); }
        const k2r = (w * w - gam * gam) / (C * C), k2i = (2 * w * gam) / (C * C);
        let sr = 0, si = 0;
        for (let l1 = 0; l1 < n1; l1++) {
          const u = ((l1 + 0.5) / R1) ** 2;
          for (let l2 = 0; l2 < n2; l2++) {
            const lam = u + ((l2 + 0.5) / R2) ** 2;
            if (eps * lam > 32) break;
            const dr = lam - k2r, den = dr * dr + k2i * k2i, wt = a[l1] * b[l2] * Math.exp(-eps * lam); // 1/(λ − k²) = (dr + i·k2i)/den
            sr += (wt * dr) / den; si += (wt * k2i) / den;
          }
        }
        // × e^{+εk²} × norm
        const g = Math.exp(eps * k2r) * norm, cr = g * Math.cos(eps * k2i), ci = g * Math.sin(eps * k2i);
        const mr = sr * cr - si * ci, mi = sr * ci + si * cr;
        const err = Math.hypot(re - mr, im - mi) / Math.hypot(mr, mi);
        worst = Math.max(worst, err);
        out.push(`R ${R1}, ${R2} m, θ ${t1}, ${t2} rad, ${f} Hz: ${(err * 100).toFixed(2)} %`);
        if (!(err < 0.03)) fail(`R ${R1}, ${R2} m, θ ${t1}, ${t2} rad, ${f} Hz: path sum ${re.toExponential(3)} ${im.toExponential(3)}i, mode sum ${mr.toExponential(3)} ${mi.toExponential(3)}i (${(err * 100).toFixed(1)} % apart)`);
      }
    }
    return `${out.join('; ')}: within ${(worst * 100).toFixed(2)} %`;
  } },
  { group: 'surfaces', name: 'S²×S² on and near the focal surfaces (one sphere or both at once): the path sum (uniform form, engine/focus.js) agrees with the double mode sum', run() {
    // As the S²×S² check above, with the pressure measured without ears (the sub-paths come from every side of the focus).
    const gam = 40, eps = 1e-3, norm = (2 * Math.pow(2 * Math.PI, 1.5)) / Math.sqrt((2 * Math.PI * 1000) / C);
    const out = [];
    let worst = 0;
    // Exactly on a focal surface S²×S² is off by several %: only the first focus pair of each sphere has the uniform
    // form, the later laps keep the geometric arrivals floored at 5 cm (engine/surfaces.js). Rψ = 0.25 m is in the
    // blend (W = 0.3 m with two spheres), where geometric acoustics' own error at 300 Hz shows.
    // 초점면 바로 위: 첫 쌍만 균일 근사이고 뒤 바퀴는 5 cm 바닥의 기하 음향이라 몇 % 어긋남. 0.25 m는 섞는 구간.
    for (const [R1, t1, R2, t2, freqs, tol] of [[3, Math.PI, 4, 0.8, [300, 1000], 0.08], [3, Math.PI - 0.02, 4, 0.8, [300, 1000], 0.02], [3, Math.PI - 0.03, 4, Math.PI - 0.02, [300, 1000], 0.02], [3, 0.8, 2.5, Math.PI - 0.1, [300, 1000], 0.06]]) {
      const sc = makeScene((s) => { s.world.geometry = { type: 'surfaces', kappa: 1 / (R1 * R1), kappa2: 1 / (R2 * R2) }; s.render.irLength = 0.4; });
      const ch = pressureOf(sc, [0, R1 * t1, R2 * t2, 0]);
      const legendre = (x, n) => { const p = new Float64Array(n); p[0] = 1; p[1] = x; for (let l = 1; l < n - 1; l++) p[l + 1] = ((2 * l + 1) * x * p[l] - l * p[l - 1]) / (l + 1); return p; };
      const n1 = Math.ceil(R1 * Math.sqrt(32 / eps)), n2 = Math.ceil(R2 * Math.sqrt(32 / eps));
      const a = legendre(Math.cos(t1), n1).map((p, l) => ((2 * l + 1) * p) / (4 * Math.PI * R1 * R1)), b = legendre(Math.cos(t2), n2).map((p, l) => ((2 * l + 1) * p) / (4 * Math.PI * R2 * R2));
      const errs = [];
      for (const f of freqs) {
        const [re, im] = dampedResponse(ch, f, gam);
        const w = 2 * Math.PI * f, k2r = (w * w - gam * gam) / (C * C), k2i = (2 * w * gam) / (C * C);
        let sr = 0, si = 0;
        for (let l1 = 0; l1 < n1; l1++) {
          const u = ((l1 + 0.5) / R1) ** 2;
          for (let l2 = 0; l2 < n2; l2++) {
            const lam = u + ((l2 + 0.5) / R2) ** 2;
            if (eps * lam > 32) break;
            const dr = lam - k2r, den = dr * dr + k2i * k2i, wt = a[l1] * b[l2] * Math.exp(-eps * lam);
            sr += (wt * dr) / den; si += (wt * k2i) / den;
          }
        }
        const g = Math.exp(eps * k2r) * norm, cr = g * Math.cos(eps * k2i), ci = g * Math.sin(eps * k2i);
        const mr = sr * cr - si * ci, mi = sr * ci + si * cr;
        const err = Math.hypot(re - mr, im - mi) / Math.hypot(mr, mi);
        worst = Math.max(worst, err);
        errs.push(`${f} Hz ${(err * 100).toFixed(2)} %`);
        if (!(err < tol)) fail(`R ${R1}, ${R2} m, θ ${t1.toFixed(3)}, ${t2.toFixed(3)} rad, ${f} Hz: path sum ${re.toExponential(3)} ${im.toExponential(3)}i, mode sum ${mr.toExponential(3)} ${mi.toExponential(3)}i (${(err * 100).toFixed(1)} % apart)`);
      }
      out.push(`R ${R1}, ${R2} m, Rψ ${(R1 * Math.min(t1, Math.PI - t1)).toFixed(2)}, ${(R2 * Math.min(t2, Math.PI - t2)).toFixed(2)} m: ${errs.join(', ')}`);
    }
    return `${out.join('; ')}: within ${(worst * 100).toFixed(2)} %`;
  } },
  { group: 'surfaces', name: 'exact references on H²: the Q series equals its integral; H²×R summed two ways agrees; H²×H² is the same with the two planes exchanged', run() {
    // The references below are only as good as these three: each pair uses different special functions. / 기준 계산 자체의 점검
    const out = [];
    let worst = 0;
    for (const [mr, mi, eta] of [[0.35, -55, 0.4], [3, 20, 1.0], [12, 0, 0.2]]) {
      const a = legendreQ(mr, mi, eta), b = legendreQIntegral(mr, mi, eta), e = Math.hypot(a[0] - b[0], a[1] - b[1]) / Math.hypot(...b);
      worst = Math.max(worst, e);
      if (!(e < 1e-8)) fail(`Q at μ = ${mr} + ${mi}i, η ${eta}: series ${a[0]}, ${a[1]}, integral ${b[0]}, ${b[1]}`);
    }
    out.push(`Q series vs integral ${worst.toExponential(1)}`);
    const z = dampedK2(300, 40);
    const a = H2REF.h2r(3, 2, 1.5, z), b = H2REF.h2rSpectral(3, 2, 1.5, z), e1 = Math.hypot(a[0] - b[0], a[1] - b[1]) / Math.hypot(...a);
    if (!(e1 < 1e-6)) fail(`H²×R: ${a} one way, ${b} the other`);
    const c = H2REF.h2h2(3, 2, 4, 1.5, z), d = H2REF.h2h2(4, 1.5, 3, 2, z), e2 = Math.hypot(c[0] - d[0], c[1] - d[1]) / Math.hypot(...c);
    if (!(e2 < 1e-6)) fail(`H²×H²: ${c} one way, ${d} the other`);
    return `${out}; H²×R two ways ${e1.toExponential(1)}; H²×H² exchanged ${e2.toExponential(1)}`;
  } },
  { group: 'surfaces', name: 'S²×H², E²×H², H²×H²: the path sum against the exact resolvent (H² Legendre Q, summed over the other plane\'s spectrum)', run() {
    // As for S²×S²: both sides damped by e^{−γt}, pressure (L + R)/√2, the engine's n = 4 unit. Source at (0, d₁, d₂, 0).
    // These measure how far the leading term of geometric acoustics is from the true field. / 기하 음향 첫 항과 참값의 거리
    const gam = 40, norm = (2 * Math.pow(2 * Math.PI, 1.5)) / Math.sqrt((2 * Math.PI * 1000) / C);
    const cases = [
      ['S²×H²', 1, -1, 3, 3.0, 4, 1.5, [400, 1000], (z) => H2REF.s2h2(3, 1.0, 4, 1.5, z)],
      ['S²×H²', 1, -1, 3, 3 * 2.4, 3, 3, [500, 1500], (z) => H2REF.s2h2(3, 2.4, 3, 3, z)],
      ['S²×H²', 1, -1, 5, 5 * 0.3, 2.5, 1, [300, 800], (z) => H2REF.s2h2(5, 0.3, 2.5, 1, z)],
      // on the sphere's focal surface and just off it (uniform form on every lap, engine/focus.js) / 구면의 초점면 위와 바로 옆
      ['S²×H² focus', 1, -1, 3, 3 * Math.PI, 4, 1.5, [300, 1000], (z) => H2REF.s2h2(3, Math.PI, 4, 1.5, z)],
      ['S²×H² focus', 1, -1, 3, 3 * (Math.PI - 0.03), 4, 1.5, [300, 1000], (z) => H2REF.s2h2(3, Math.PI - 0.03, 4, 1.5, z)],
      ['E²×H²', 0, -1, 0, 2, 3, 1.5, [400, 1000], (z) => H2REF.e2h2(2, 3, 1.5, z)],
      ['E²×H²', 0, -1, 0, 0.5, 2, 3, [500, 1500], (z) => H2REF.e2h2(0.5, 2, 3, z)],
      ['E²×H²', 0, -1, 0, 4, 5, 1, [300, 800], (z) => H2REF.e2h2(4, 5, 1, z)],
      ['H²×H²', -1, -1, 3, 2, 4, 1.5, [400, 1000], (z) => H2REF.h2h2(3, 2, 4, 1.5, z)],
      ['H²×H²', -1, -1, 2, 3, 3, 3, [500, 1500], (z) => H2REF.h2h2(2, 3, 3, 3, z)],
      ['H²×H²', -1, -1, 5, 1, 2.5, 2, [300, 800], (z) => H2REF.h2h2(5, 1, 2.5, 2, z)],
    ];
    const out = [], worst = {};
    for (const [name, s1, s2, R1, d1, R2, d2, freqs, ref] of cases) {
      const sc = makeScene((s) => { s.world.geometry = { type: 'surfaces', kappa: s1 === 0 ? 0 : s1 / (R1 * R1), kappa2: s2 / (R2 * R2) }; s.world.medium.lowCut = 0.5; s.render.irLength = 0.4; });
      const ch = pressureOf(sc, [0, d1, d2, 0]); // near a focus the sub-paths come from every side / 초점 근처 부분 경로는 모든 쪽에서 옴
      const errs = [];
      for (const f of freqs) {
        const [re, im] = dampedResponse(ch, f, gam), g = ref(dampedK2(f, gam)), mr = g[0] * norm, mi = g[1] * norm;
        const err = Math.hypot(re - mr, im - mi) / Math.hypot(mr, mi);
        worst[name] = Math.max(worst[name] || 0, err);
        errs.push(`${f} Hz ${(err * 100).toFixed(2)} %`);
        if (!(err < 0.03)) fail(`${name}, R ${R1 || '∞'}, ${R2} m, d ${d1}, ${d2} m, ${f} Hz: path sum ${re.toExponential(3)} ${im.toExponential(3)}i, exact ${mr.toExponential(3)} ${mi.toExponential(3)}i (${(err * 100).toFixed(1)} % apart)`);
      }
      out.push(`${name} R ${R1 || '∞'}, ${R2} m, d ${+d1.toFixed(3)}, ${d2} m: ${errs.join(', ')}`);
    }
    return `${out.join('; ')}: within ${Object.entries(worst).map(([k, v]) => `${k} ${(v * 100).toFixed(2)} %`).join(', ')}`;
  } },
  { group: 'surfaces', name: 'surface × surface: H²×H² has one arrival at √(ℓ₁² + ℓ₂²)/c with the stated level; paths followed back end at the source; exchange; moving source', run() {
    const out = [];
    {
      // ℓ from the hyperbolic law of cosines; level L^(−3/2)·√(ℓ₁/(R₁ sinh(ℓ₁/R₁)))·√(ℓ₂/(R₂ sinh(ℓ₂/R₂))) at 1 kHz / 쌍곡 코사인 법칙으로 구한 ℓ
      const R1 = 2, R2 = 3, lis = [1, 0, 0, 2, 0], src = [0, 1.5, 2.5, 0, 0];
      const side = (R, p, q) => R * Math.acosh(Math.cosh(p / R) * Math.cosh(q / R)); // legs at a right angle / 직각을 낀 두 변
      const e1 = side(R1, 1, 1.5), e2 = side(R2, 2, 2.5), L = Math.hypot(e1, e2);
      const sc = makeScene((s) => { s.world.geometry = { type: 'surfaces', kappa: -1 / (R1 * R1), kappa2: -1 / (R2 * R2) }; s.world.nearField = false; s.listener.position = lis; s.render.irLength = 0.1; });
      const ctx = prepare(sc), r = sourceIR(ctx, Float64Array.from(src));
      if (ctx.provider.count !== 1) fail(`H²×H²: ${ctx.provider.count} paths`);
      out.push(near(r.paths.delay[0] * C, L, 1e-9, 'H²×H² path length [m]'));
      const level = Math.pow(L, -1.5) * Math.sqrt(e1 / (R1 * Math.sinh(e1 / R1))) * Math.sqrt(e2 / (R2 * Math.sinh(e2 / R2)));
      out.push(near(r.paths.gain[0], level, 1e-6 * level, 'gain'));
      const h = r.channels, mag = Math.hypot(respAt(h[0], 1000), respAt(h[1], 1000));
      out.push(near(dB(mag / level), 0, 0.03, '|H(1 kHz)| / stated level [dB]'));
    }
    for (const [kappa, kappa2] of [[0.11, 0.07], [0.11, -0.07], [-0.2, -0.05], [0, 0.11]]) {
      const world = { type: 'surfaces', kappa, kappa2 };
      let n = 0, worst = 0;
      for (const [lis, src] of [[[1.2, -0.7, 0.4, 0.3], [-1.5, 2.1, 3, -1.4]], [[0, 0, 0, 0], [2, 1, -1.5, 2.5]], [[-0.8, 1.1, 2, -2], [1.4, 0.3, 1, 3]]]) {
        const sc = makeScene((s) => { s.world.geometry = world; s.listener.position = [...lis, 0]; s.render.irLength = 0.3; });
        const ctx = prepare(sc), P = sourceIR(ctx, Float64Array.of(...src, 0)).paths;
        let shortest = Infinity;
        for (let i = 0; i < P.count; i++) {
          const L = P.delay[i] * C;
          shortest = Math.min(shortest, L);
          if (L > 0.3 * C) continue;
          // sub-paths near a focus (half-order level) come from around it, not along a geodesic / 초점 근처 부분 경로는 측지선이 아님
          let sub = false, heard = false;
          for (let k = 0; k < ctx.basis.K; k++) if (P.gain[i * ctx.basis.K + k] !== 0) { heard = true; if (k % ctx.basis.modes >= 2 * ctx.basis.terms) sub = true; }
          if (sub || !heard) continue;
          // the direction's w part is not stored: it is ±√(1 − x² − y² − z²) / 방향의 w 성분은 저장되지 않으므로 두 부호를 모두 시도
          const d = [P.dir[i * 3], P.dir[i * 3 + 1], P.dir[i * 3 + 2]], dw = Math.sqrt(Math.max(0, 1 - d[0] * d[0] - d[1] * d[1] - d[2] * d[2]));
          const miss = Math.min(...[dw, -dw].map((s) => distance(sc.world, expMap(sc.world, lis, [...d, s], L, [0, 0, 0, 0]), src)));
          n++; worst = Math.max(worst, miss / L);
          // single-precision directions; near dw = 0 the square root loses half the digits / 단정밀도 방향, dw가 0 근처면 자릿수 절반을 잃음
          if (!(miss < 2e-3 * Math.max(1, L))) fail(`κ ${kappa}, ${kappa2}: path ${i} of length ${L.toFixed(2)} m ends ${miss.toExponential(2)} m from the source`);
        }
        near(shortest, distance(sc.world, lis, src), 1e-9, `κ ${kappa}, ${kappa2}: shortest path = distance`);
      }
      const mk = (lis) => makeScene((s) => { s.world.geometry = world; s.listener.position = [...lis, 0]; s.render.irLength = 0.03; });
      const p = [1.2, -2, 0.6, 0.8], q = [-3, 1.5, 2.2, -1.1];
      const energy = (ch) => { let e = 0; for (const c of ch) for (let i = 0; i < 3000; i++) e += (c[i] || 0) ** 2; return Math.sqrt(e); };
      const a = irOf(mk(p), q), b = irOf(mk(q), p);
      if (!(energy(a) > 1e-3 && Math.abs(energy(a) - energy(b)) < 1e-3 * energy(a)) || Math.abs(peakOf(sum2(a)).index - peakOf(sum2(b)).index) > 1) fail(`κ ${kappa}, ${kappa2}: energy ${energy(a)} one way, ${energy(b)} the other`);
      const base = (motion) => { const sc = defaultScene(); sc.world.geometry = world; sc.world.shape.type = 'free'; sc.render.irLength = 0.15; return withSource(sc, q, { type: 'sweep', params: { duration: 0.1, f0: 100, f1: 6000 } }, { motion }); };
      const x = renderScene(base({ type: 'fixed' }), new Map()).channels, y = renderScene(base({ type: 'line', to: [...q, 0], duration: 1, start: 0 }), new Map()).channels;
      let err = 0, peak = 0;
      for (let c = 0; c < 2; c++) for (let i = 0; i < Math.min(x[c].length, y[c].length); i++) { err = Math.max(err, Math.abs(x[c][i] - y[c][i])); peak = Math.max(peak, Math.abs(x[c][i])); }
      if (!(peak > 1e-3 && err < 1e-2 * peak)) fail(`κ ${kappa}, ${kappa2}: moving and fixed differ by ${(err / peak).toExponential(2)}`);
      out.push(`κ ${kappa}, ${kappa2}: ${n} paths end within ${worst.toExponential(1)} of their length, exchange ${(Math.abs(energy(a) - energy(b)) / energy(a)).toExponential(1)}, moving vs fixed ${(err / peak).toExponential(1)}`);
    }
    return out.join('; ');
  } },

  { group: 'surfaces', name: 'blend on the (κ₁, κ₂) plane: ends are the named geometries, the middle is the midpoint; the two planes share E⁴, S²×E², H²×E² and a blend never leaves one plane', run() {
    const R = 4, k = 1 / (R * R), lis = [0.4, -0.3, 0.2, 0.5, 0], src = [1.6, 2.7, 0.9, -1.2];
    const world = (type, blend, extra = {}) => makeScene((sc) => { sc.world.geometry = { type, radius: R, blend: { on: true, ...blend }, ...extra }; sc.render.irLength = 0.12; sc.listener.position = lis; });
    const out = [];
    const want = { euclid: [0, 0], s2r: [k, 0], h2r: [-k, 0], s2s2: [k, k], s2h2: [k, -k], h2h2: [-k, -k] };
    for (const name of SURFACE_BLEND) {
      const p = surfaceBlendPoint(name, R), g = world('surfaces', { from: name, to: name === 's2s2' ? 'h2h2' : 's2s2', t: 0 }).world.geometry;
      if (Math.abs(p[0] - want[name][0]) > 1e-15 || Math.abs(p[1] - want[name][1]) > 1e-15 || g.kappa !== p[0] || g.kappa2 !== p[1]) fail(`${name}: (κ₁, κ₂) = ${p}, world ${g.kappa}, ${g.kappa2}`);
    }
    const mid = world('surfaces', { from: 's2s2', to: 's2h2', t: 0.25 }).world.geometry;
    out.push(near(mid.kappa, k, 1e-15, 'S²×S² → S²×H² at 0.25: κ₁'), near(mid.kappa2, k / 2, 1e-15, 'κ₂'));
    const ir = (sc) => sum2(irOf(sc, src));
    const diff = (a, b) => { const p = peakOf(a); let e = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) e = Math.max(e, Math.abs(a[i] - b[i])); return e / p.value; };
    // S²×S² → H²×H² passes through flat space half way / 중간에서 평탄한 공간을 지남
    const flat = ir(makeScene((sc) => { sc.world.dimension = 4; sc.render.irLength = 0.12; sc.listener.position = lis; }));
    const e0 = diff(flat, ir(world('surfaces', { from: 's2s2', to: 'h2h2', t: 0.5 })));
    if (!(e0 < 1e-6)) fail(`S²×S² → H²×H² at 0.5 differs from flat n = 4 by ${e0.toExponential(2)}`);
    out.push(`S²×S² → H²×H² at 0.5 is flat E⁴ (${e0.toExponential(1)})`);
    // the joint: S³×E → S²×E² ends where S²×E² → S²×S² begins / 이음매: 한 평면의 끝이 다른 평면의 시작
    const e1 = diff(ir(world('fibered', { from: 'sphere', to: 's2r', t: 1 }, { flatAxes: 1 })), ir(world('surfaces', { from: 's2r', to: 's2s2', t: 0 })));
    const e2 = diff(ir(world('fibered', { from: 'nil', to: 'h2r', t: 1 }, { flatAxes: 1 })), ir(world('surfaces', { from: 'h2r', to: 'h2h2', t: 0 })));
    if (!(e1 < 1e-4 && e2 < 1e-4)) fail(`joint: S²×E² differs by ${e1.toExponential(2)}, H²×E² by ${e2.toExponential(2)} between the two planes`);
    out.push(`at the joint both planes give the same sound: S²×E² ${e1.toExponential(1)}, H²×E² ${e2.toExponential(1)}`);
    // nearby points of the plane sound alike / 가까운 점은 비슷하게 들림
    const first = (t) => { const c = prepare(world('surfaces', { from: 's2h2', to: 'h2h2', t })); const P = c.provider.evaluate(Float64Array.of(...src, 0), allocPaths(c.provider.count, c.basis.K)); let d = Infinity; for (let i = 0; i < P.count; i++) d = Math.min(d, P.delay[i]); return d * C; };
    for (const t of [0.2, 0.5, 0.8]) near(first(t + 1e-4), first(t), 1e-4, `shortest path at ${t} and next to it [m]`);
    // which pairs share a plane / 어떤 짝이 한 평면에 있는가
    const all = [...new Set([...BLEND_GEOMETRIES, ...SURFACE_BLEND])];
    let none = 0;
    for (const a of all) for (const b of all) {
      const split = (['sphere', 'nil', 'sl2'].includes(a) && ['s2s2', 's2h2', 'h2h2'].includes(b)) || (['sphere', 'nil', 'sl2'].includes(b) && ['s2s2', 's2h2', 'h2h2'].includes(a));
      const plane = blendPlane(a, b);
      if ((plane === null) !== split) fail(`${a} – ${b}: plane ${plane}`);
      if (plane === 'surfaces' && !(SURFACE_BLEND.includes(a) && SURFACE_BLEND.includes(b))) fail(`${a} – ${b} put on the (κ₁, κ₂) plane`);
      if (!plane) none++;
    }
    out.push(`${all.length} named geometries, ${none / 2} pairs share no plane`);
    // an end that is not on the world's plane falls back; an older blend is untouched / 평면 밖의 끝은 기본값으로
    const bad = world('surfaces', { from: 'nil', to: 'sphere', t: 0.5 }).world.geometry, old = world('fibered', { from: 'sphere', to: 'nil', t: 0.5 }).world.geometry, mixed = world('fibered', { from: 's2s2', to: 'h2h2', t: 0.5 }).world.geometry;
    if (bad.blend.from !== 'euclid' || bad.blend.to !== 's2s2' || old.blend.from !== 'sphere' || old.blend.to !== 'nil' || !old.blend.on || mixed.blend.from !== 'euclid' || mixed.blend.to !== 'nil') fail(`fallback: ${JSON.stringify([bad.blend, old.blend, mixed.blend])}`);
    const [ok, ot] = blendPoint('sphere', R), [nk, nt] = blendPoint('nil', R);
    near(old.kappa, (ok + nk) / 2, 1e-15, 'older (κ, τ) blend: κ'); near(old.tau, (ot + nt) / 2, 1e-15, 'τ');
    return out.join('; ');
  } },

  { group: 'solvable', name: 'stretch family in three dimensions: flat at zero; H³ (a, a), H²×R (a, 0) against their closed forms; Sol (a, −a) against engine/sol.js; shear c against Nil with τ = c/2', run() {
    const out = [];
    const geo = (stretch, shear = [0, 0], flatAxes = 0) => ({ type: 'solvable', stretch, shear, flatAxes });
    const paths = (g, lis, src) => solvGeodesics({ geometry: normalizeScene(makeScene((s) => { s.world.geometry = g; })).world.geometry }, lis, src);
    const list = (sc, src) => { const c = prepare(sc), P = c.provider.evaluate(Float64Array.from([...src, 0, 0].slice(0, 5)), allocPaths(c.provider.count, c.basis.K)), r = []; for (let i = 0; i < c.provider.count; i++) if (Number.isFinite(P.delay[i])) { let g = 0; for (let k = 0; k < c.basis.K; k++) g += Math.abs(P.gain[i * c.basis.K + k]); if (g > 0) r.push([P.delay[i] * C, g]); } return r.sort((a, b) => a[0] - b[0]); };
    const scene = (g, lis) => makeScene((s) => { s.world.geometry = g; s.world.nearField = false; s.listener.position = [...lis, 0, 0].slice(0, 5); s.render.irLength = 0.2; });
    const lis = [0.4, -0.7, 0.3], src = [2.1, 1.4, -0.8];
    // flat / 평탄
    const f0 = list(scene(geo([0, 0, 0]), lis), src), f1 = list(scene({ type: 'euclid' }, lis), src);
    near(f0[0][0], f1[0][0], 1e-9, 'zero rates: length [m]'); near(f0[0][1], f1[0][1], 1e-9 * f1[0][1], 'gain');
    // H³: half-space model with height u = e^(−a·z)/a / 반공간 모형
    for (const a of [0.2, 0.5]) {
      const u1 = Math.exp(-a * lis[2]) / a, u2 = Math.exp(-a * src[2]) / a;
      const d = Math.acosh(1 + ((src[0] - lis[0]) ** 2 + (src[1] - lis[1]) ** 2 + (u1 - u2) ** 2) / (2 * u1 * u2)) / a;
      const p = paths(geo([a, a, 0]), lis, src);
      if (p.length !== 1 || p[0].mu !== 0) fail(`H³ a ${a}: ${p.length} geodesics, μ ${p[0]?.mu}`);
      out.push(near(p[0].L, d, 1e-7, `H³ a ${a}: length [m]`), near(p[0].J, (Math.sinh(a * d) / a) ** 2, 2e-4 * (Math.sinh(a * d) / a) ** 2, 'J'));
      near(distance(scene(geo([a, a, 0]), lis).world, lis, src), d, 1e-7, 'distance()');
    }
    // H²×R: (x, z) hyperbolic, y straight / (x, z)는 쌍곡 평면, y는 곧은 축
    {
      const a = 0.4, u1 = Math.exp(-a * lis[2]) / a, u2 = Math.exp(-a * src[2]) / a;
      const l = Math.acosh(1 + ((src[0] - lis[0]) ** 2 + (u1 - u2) ** 2) / (2 * u1 * u2)) / a, L = Math.hypot(l, src[1] - lis[1]);
      const p = paths(geo([a, 0, 0]), lis, src), J = (L * Math.sinh(a * l) * L) / (a * l);
      if (p.length !== 1) fail(`H²×R: ${p.length} geodesics`);
      out.push(near(p[0].L, L, 1e-7, 'H²×R: length [m]'), near(p[0].J, J, 2e-4 * J, 'J'));
    }
    // Sol: the same coordinates as engine/sol.js / engine/sol.js와 같은 좌표
    for (const s of [[2.1, 1.4, -0.8], [14, -11, 1], [40, 30, 0.3], [60, -70, -1]]) {
      const R = 4, a = list(scene({ type: 'sol', radius: R }, lis), s), b = list(scene(geo([1 / R, -1 / R, 0]), lis), s);
      if (a.length !== b.length) fail(`Sol, source ${s}: ${a.length} paths in engine/sol.js, ${b.length} here`);
      let e = 0;
      for (let i = 0; i < a.length; i++) e = Math.max(e, Math.abs(a[i][0] - b[i][0]) / a[i][0], Math.abs(a[i][1] - b[i][1]) / a[i][1]);
      if (!(e < 1e-3)) fail(`Sol, source ${s}: paths differ by ${e.toExponential(2)}`);
      out.push(`Sol source ${s}: ${a.length} paths agree within ${e.toExponential(1)}`);
    }
    // Nil: ds² = dz² + (dx − c·z·dy)² + dy² is Nil with τ = c/2, base (z, y), fibre x − c·z·y/2
    for (const s of [[2.1, 1.4, -0.8], [12, 0.3, 0.2], [16, -1, 0.5], [20, 0.2, -0.4]]) {
      const R = 2, c = 1 / R, map = (p) => [p[2], p[1], p[0] - (c * p[2] * p[1]) / 2];
      const a = list(scene({ type: 'nil', radius: R }, map(lis)), map(s)), b = list(scene(geo([0, 0, 0], [c, 0]), lis), s);
      const short = a.filter((p) => p[0] < 14 * R * 0.9);
      if (short.length > b.length || !b.length) fail(`Nil, source ${s}: ${short.length} paths in engine/nil.js under ${(12.6 * R).toFixed(0)} m, ${b.length} here`);
      let e = 0;
      for (let i = 0; i < short.length; i++) e = Math.max(e, Math.abs(a[i][0] - b[i][0]) / a[i][0], Math.abs(a[i][1] - b[i][1]) / a[i][1]);
      if (!(e < 1e-3)) fail(`Nil, source ${s}: paths differ by ${e.toExponential(2)}`);
      out.push(`Nil source ${s}: ${short.length} paths agree within ${e.toExponential(1)}`);
    }
    return out.join('; ');
  } },

  { group: 'solvable', name: 'stretch family in four dimensions: H⁴ against (sinh(a·d)/a)³; H³×E, Sol×E, Nil×E against the same spaces built with a flat axis (engine/lift.js)', run() {
    const out = [];
    const geo = (stretch, shear = [0, 0]) => ({ type: 'solvable', stretch, shear, flatAxes: 1 });
    const list = (sc, src) => { const c = prepare(sc), K = c.basis.K, P = c.provider.evaluate(Float64Array.from([...src, 0].slice(0, 5)), allocPaths(c.provider.count, K)), r = []; for (let i = 0; i < c.provider.count; i++) if (Number.isFinite(P.delay[i])) { const g = Array.from(P.gain.subarray(i * K, i * K + K)); if (g.some((v) => v !== 0)) r.push([P.delay[i] * C, ...g]); } return r.sort((a, b) => a[0] - b[0]); };
    const scene = (g, lis) => makeScene((s) => { s.world.geometry = g; s.listener.position = [...lis, 0].slice(0, 5); s.render.irLength = 0.2; });
    const agree = (label, a, b, limit) => {
      const short = a.filter((p) => p[0] < limit);
      if (!short.length || short.length > b.length) fail(`${label}: ${short.length} paths under ${limit} m in the reference, ${b.length} here`);
      let e = 0;
      for (let i = 0; i < short.length; i++) { let g = 0; for (let k = 1; k < a[i].length; k++) g += Math.abs(a[i][k]); e = Math.max(e, Math.abs(a[i][0] - b[i][0]) / a[i][0]); for (let k = 1; k < a[i].length; k++) e = Math.max(e, Math.abs(a[i][k] - b[i][k]) / g); }
      if (!(e < 1e-3)) fail(`${label}: paths differ by ${e.toExponential(2)}`);
      out.push(`${label}: ${short.length} paths (delay, every kernel gain) agree within ${e.toExponential(1)}`);
    };
    if (prepare(scene(geo([0.2, 0.2, 0.2]), [0, 0, 0, 0])).basis.n !== 4 || axisCount(scene(geo([0.2, 0.2, 0.2]), [0, 0, 0, 0]).world) !== 4) fail('four dimensions: basis or axis count is not 4');
    // flat / 평탄
    agree('zero rates against flat n = 4', list(makeScene((s) => { s.world.dimension = 4; s.listener.position = [0.4, -0.7, 0.3, 0.2, 0]; }), [2.1, 1.4, -0.8, 1.1]), list(scene(geo([0, 0, 0]), [0.4, -0.7, 0.3, 0.2]), [2.1, 1.4, -0.8, 1.1]), 100);
    // H⁴: half-space model, height u = e^(−a·z)/a over (x, y, w)
    for (const a of [0.2, 0.5]) {
      const lis = [0.4, -0.7, 0.3, 0.2], src = [2.1, 1.4, -0.8, 1.1], u1 = Math.exp(-a * lis[2]) / a, u2 = Math.exp(-a * src[2]) / a;
      const d = Math.acosh(1 + ((src[0] - lis[0]) ** 2 + (src[1] - lis[1]) ** 2 + (src[3] - lis[3]) ** 2 + (u1 - u2) ** 2) / (2 * u1 * u2)) / a;
      const p = solvGeodesics(scene(geo([a, a, a]), lis).world, lis, src), J = (Math.sinh(a * d) / a) ** 3;
      if (p.length !== 1 || p[0].mu !== 0) fail(`H⁴ a ${a}: ${p.length} geodesics`);
      out.push(near(p[0].L, d, 1e-7, `H⁴ a ${a}: length [m]`), near(p[0].J, J, 3e-4 * J, 'J'));
    }
    // H³×E: the hyperbolic point reached from the origin by the same direction and length / 원점에서 같은 방향·길이로 닿는 점
    {
      const R = 3, dir = [0.48, -0.6, 0.64], L = 4.2, hyp = { geometry: { type: 'hyperbolic', radius: R } }, w = scene(geo([1 / R, 1 / R, 0]), [0, 0, 0, 0.3]).world;
      const ph = expMap(hyp, [0, 0, 0], dir, L, [0, 0, 0]), ps = solvExp(w, [0, 0, 0, 0], [...dir, 0], L, [0, 0, 0, 0]);
      agree('H³×E', list(scene({ type: 'hyperbolic', radius: R, flatAxes: 1 }, [0, 0, 0, 0.3]), [...ph, -1.4]), list(scene(geo([1 / R, 1 / R, 0]), [0, 0, 0, 0.3]), [ps[0], ps[1], ps[2], -1.4]), 100);
    }
    // Sol×E: same coordinates / 같은 좌표
    for (const s of [[2.1, 1.4, -0.8, 1.1], [40, 30, 0.3, -6]]) agree(`Sol×E, source ${s}`, list(scene({ type: 'sol', radius: 4, flatAxes: 1 }, [0.4, -0.7, 0.3, 0.2]), s), list(scene(geo([0.25, -0.25, 0]), [0.4, -0.7, 0.3, 0.2]), s), 50);
    // Nil×E: base (z, y), fibre x − c·z·y/2, τ = c/2
    for (const s of [[2.1, 1.4, -0.8, 1.1], [16, -1, 0.5, 3]]) {
      const R = 2, c = 1 / R, map = (p) => [p[2], p[1], p[0] - (c * p[2] * p[1]) / 2, p[3]];
      agree(`Nil×E, source ${s}`, list(scene({ type: 'nil', radius: R, flatAxes: 1 }, map([0.4, -0.7, 0.3, 0.2])), map(s)), list(scene(geo([0, 0, 0], [c, 0]), [0.4, -0.7, 0.3, 0.2]), s), 25);
    }
    return out.join('; ');
  } },

  { group: 'solvable', name: 'Sol₀⁴, Sol⁴, Nil⁴ and points between: every path followed back ends on the source; the spreading is the same from either end; near sources are flat; moving = fixed; a constant envelope changes nothing', run() {
    const out = [];
    const cases = [
      ['Sol₀⁴', [0.2, 0.2, -0.4], [0, 0], 1], ['Sol⁴', [0.3, 0.1, -0.4], [0, 0], 1], ['Nil⁴', [0, 0, 0], [0.25, 0.25], 1],
      ['between H⁴ and Sol₀⁴', [0.2, 0.2, -0.1], [0, 0], 1], ['stretch and shear', [0.15, -0.05, 0.1], [0.2, -0.1], 1], ['between Sol and Nil (3-D)', [0.15, -0.15, 0], [0.2, 0], 0],
    ];
    for (const [label, stretch, shear, flatAxes] of cases) {
      const world = makeScene((s) => { s.world.geometry = { type: 'solvable', stretch, shear, flatAxes }; }).world, n = 3 + flatAxes;
      const lis = [0.4, -0.7, 0.3, 0.2].slice(0, n), pts = [[0.5, -0.65, 0.33, 0.24], [2.1, 1.4, -0.8, 1.1], [-9, 6, 3, -5]].map((p) => p.slice(0, n));
      let count = 0, worst = 0, recip = 0;
      for (const src of pts) {
        const a = solvGeodesics(world, lis, src), b = solvGeodesics(world, src, lis);
        if (!a.length) fail(`${label}: no geodesic to ${src}`);
        for (const g of a) {
          const dir = n === 4 ? [g.d[0], g.d[1], g.d[3], g.d[2]] : g.d, end = solvExp(world, lis, dir, g.L, new Array(n).fill(0));
          const miss = Math.hypot(...end.map((v, i) => v - src[i]));
          count++; worst = Math.max(worst, miss / g.L);
          if (!(miss < 1e-6 * Math.max(1, g.L))) fail(`${label}: a path of ${g.L.toFixed(2)} m ends ${miss.toExponential(2)} m from the source`);
        }
        near(distance(world, lis, src), a[0].L, 1e-6 * a[0].L, `${label}: distance() = shortest path`);
        // the shortest one both ways (the van Vleck determinant is symmetric) / 가장 짧은 경로를 양쪽에서
        near(b[0].L, a[0].L, 1e-6 * a[0].L, `${label}: length from the other end`);
        recip = Math.max(recip, Math.abs(Math.abs(b[0].J) - Math.abs(a[0].J)) / Math.abs(a[0].J));
        if (!(recip < 2e-3)) fail(`${label}, source ${src}: J ${a[0].J} one way, ${b[0].J} the other`);
      }
      const nearJ = solvGeodesics(world, lis, pts[0])[0];
      near(nearJ.J / nearJ.L ** (n - 1), 1, 2e-3, `${label}: J / L^(n−1) at ${nearJ.L.toFixed(3)} m`);
      out.push(`${label}: ${count} paths end within ${worst.toExponential(1)} of their length, J from either end within ${recip.toExponential(1)}`);
    }
    const base = (extra, env) => { const sc = defaultScene(); sc.world.geometry = { type: 'solvable', stretch: [0.2, 0.2, -0.4], shear: [0, 0], flatAxes: 1 }; sc.world.shape.type = 'free'; sc.render.irLength = 0.15; sc.envelopes = env || []; return withSource(sc, [2.1, 1.4, -0.8, 1.1], { type: 'sweep', params: { duration: 0.1, f0: 100, f1: 6000 } }, extra); };
    const diff = (x, y) => { let err = 0, peak = 0; for (let c = 0; c < 2; c++) for (let i = 0; i < Math.max(x[c].length, y[c].length); i++) { err = Math.max(err, Math.abs((x[c][i] || 0) - (y[c][i] || 0))); peak = Math.max(peak, Math.abs(x[c][i] || 0)); } if (!(peak > 1e-4)) fail(`silent render (peak ${peak})`); return err / peak; };
    const fixed = renderScene(base({ motion: { type: 'fixed' } }), new Map()).channels;
    const moving = diff(fixed, renderScene(base({ motion: { type: 'line', to: [2.1, 1.4, -0.8, 1.1, 0], duration: 1, start: 0 } }), new Map()).channels);
    if (!(moving < 1e-2)) fail(`Sol₀⁴: moving and fixed differ by ${moving.toExponential(2)}`);
    const envs = ['world.geometry.stretch.0', 'world.geometry.stretch.2', 'world.geometry.shear.1'].map((path, i) => ({ path, points: [[0, [0.2, -0.4, 0][i]], [0.3, [0.2, -0.4, 0][i]]] }));
    const still = diff(fixed, renderScene(base({ motion: { type: 'fixed' } }, envs), new Map()).channels);
    if (!(still < 1e-6)) fail(`constant envelopes on stretch and shear change the sound by ${still.toExponential(2)}`);
    out.push(`Sol₀⁴ render: moving vs fixed ${moving.toExponential(1)}, constant envelopes on the rates ${still.toExponential(1)}`);
    // scene file: defaults for older files, clamps, round trip / 장면 파일
    const old = normalizeScene({ format: 'microphony.scene', version: 1, world: { geometry: { type: 'sol', radius: 3 } } }).world.geometry;
    const kept = normalizeScene(JSON.parse(serializeScene(makeScene((s) => { s.world.geometry = { type: 'solvable', stretch: [0.3, 5, -9], shear: [-0.2, 3], flatAxes: 1 }; })))).world.geometry;
    if (old.type !== 'sol' || old.stretch.join() !== '0.1,-0.1,0' || old.shear.join() !== '0,0' || kept.type !== 'solvable' || kept.stretch.join() !== '0.3,1,-1' || kept.shear.join() !== '-0.2,1') fail(`scene file: ${JSON.stringify([old, kept])}`);
    return out.join('; ');
  } },

  // ───────────────────────────── generator lists
  { group: 'group', name: 'generator list: three slides give the 3-torus, six mirrors give the room', run() {
    const mk = (type, preset, abs) => makeScene((s) => { s.world.shape = { ...s.world.shape, type, size: [7, 5, 3], maxOrder: 40, wallAbsorption: abs }; if (preset) s.world.shape.generators = groupPresets(s.world)[preset]; s.listener.position = [3.2, 1.4, 1.1, 0, 0]; s.listener.yaw = 30; s.render.irLength = 0.06; });
    const src = [5.1, 3.3, 2.2];
    const diff = (a, b) => { let e = 0, m = 0; for (let ch = 0; ch < 2; ch++) for (let i = 0; i < Math.min(a[ch].length, b[ch].length); i++) { e = Math.max(e, Math.abs(a[ch][i] - b[ch][i])); m = Math.max(m, Math.abs(a[ch][i])); } return e / m; };
    const torus = diff(irOf(mk('torus'), src), irOf(mk('group', 'torus'), src));
    const room = diff(irOf(mk('room', null, 0), src), irOf(mk('group', 'room', 0), src));
    if (!(torus < 1e-6)) fail(`torus differs by ${torus.toExponential(2)}`);
    if (!(room < 1e-6)) fail(`room differs by ${room.toExponential(2)}`);
    return `difference from the built-in shape: torus ${torus.toExponential(1)}, room ${room.toExponential(1)} of the peak`;
  } },
  { group: 'group', name: 'generator list on S³: projective space 2, lens space L(5,2) 5, quaternion space 8, Poincaré dodecahedral space 120 elements; path lengths in projective space', run() {
    const world = (preset) => { const s = makeScene((x) => { x.world.geometry = { type: 'sphere', radius: 6 }; x.world.shape.type = 'group'; }); s.world.shape.generators = groupPresets(s.world)[preset]; return s; };
    const out = [];
    for (const [preset, order] of [['projective', 2], ['lens52', 5], ['quaternion', 8], ['poincare', 120]]) {
      const g = enumerateGroup(world(preset).world);
      if (g.elements.length !== order || !g.closed || !g.discrete) fail(`${preset}: ${g.elements.length} elements (closed ${g.closed}, discrete ${g.discrete}), expected ${order}`);
      out.push(`${preset} ${g.elements.length}`);
    }
    const sc = world('projective'); sc.listener.position = [0.5, -0.3, 0.2, 0, 0]; sc.render.irLength = 0.2;
    const ctx = prepare(sc), P = allocPaths(ctx.provider.count, ctx.basis.K);
    ctx.provider.evaluate(Float64Array.of(2, 1.5, -1, 0, 0), P);
    const R = 6, d = distance(sc.world, sc.listener.position, [2, 1.5, -1]), far = 0.2 * C;
    const got = []; for (let i = 0; i < P.count; i++) if (P.delay[i] * C <= far) got.push(P.delay[i] * C);
    const want = []; for (let k = 0; k < 6; k++) for (const L of [d + 2 * Math.PI * R * k, 2 * Math.PI * R * (k + 1) - d, Math.PI * R * (2 * k + 1) - d, Math.PI * R * (2 * k + 1) + d]) if (L <= far) want.push(L);
    got.sort((x, y) => x - y); want.sort((x, y) => x - y);
    if (got.length !== want.length) fail(`${got.length} paths, expected ${want.length}`);
    let worst = 0; got.forEach((L, i) => { worst = Math.max(worst, Math.abs(L - want[i])); });
    if (!(worst < 1e-6)) fail(`path lengths off by ${worst.toExponential(2)} m`);
    return `orders: ${out.join(', ')}; projective space: ${got.length} paths at d, πR ± d, 2πR − d, … within ${worst.toExponential(1)} m`;
  } },
  { group: 'group', name: 'generator list on H³: a slide along z repeats the source every step, gain 1/(R·sinh(d/R)); a twisted flat space is the same both ways', run() {
    const R = 4;
    const sc = makeScene((s) => { s.world.geometry = { type: 'hyperbolic', radius: R }; s.world.shape.type = 'group'; s.world.shape.maxOrder = 12; s.world.shape.generators = [{ move: [0, 0, 3], axis: [0, 0, 0], turn: 0, mirror: 'none' }]; s.listener.position = [0, 0, 0, 0, 0]; s.render.irLength = 0.05; });
    const ctx = prepare(sc), P = allocPaths(ctx.provider.count, ctx.basis.K);
    ctx.provider.evaluate(Float64Array.of(0, 0, 0.5, 0, 0), P);
    const got = []; for (let i = 0; i < P.count; i++) if (P.delay[i] * C <= 0.05 * C) got.push([P.delay[i] * C, P.gain[i * ctx.basis.K]]);
    got.sort((x, y) => x[0] - y[0]);
    const want = []; for (let n = -6; n <= 6; n++) { const L = Math.abs(0.5 + 3 * n); if (L <= 0.05 * C) want.push(L); } want.sort((x, y) => x - y);
    if (got.length !== want.length) fail(`${got.length} images, expected ${want.length}`);
    let worst = 0; got.forEach(([L, g], i) => { worst = Math.max(worst, Math.abs(L - want[i]), Math.abs(g * R * Math.sinh(L / R) - 1)); });
    if (!(worst < 1e-6)) fail(`lengths or gains off by ${worst.toExponential(2)}`);
    // quarter-turn space: swap source and listener / 4분의 1 회전 공간에서 음원과 청자를 바꿈
    const flat = (l) => { const s = makeScene((x) => { x.world.shape = { ...x.world.shape, type: 'group', size: [4, 4, 3], maxOrder: 30 }; x.listener.position = [...l, 0, 0]; x.render.irLength = 0.05; }); s.world.shape.generators = groupPresets(s.world).quarterTurn; return s; };
    const lens = (l, s) => { const c2 = prepare(flat(l)), Q = allocPaths(c2.provider.count, c2.basis.K); c2.provider.evaluate(Float64Array.of(...s, 0, 0), Q); const o = []; for (let i = 0; i < Q.count; i++) if (Q.delay[i] < 0.05) o.push(Q.delay[i] * C); return o.sort((x, y) => x - y); };
    const p = [0.7, 1.9, 0.4], q = [2.6, 0.3, 1.7], ab = lens(p, q), ba = lens(q, p);
    if (ab.length !== ba.length || ab.length < 20) fail(`${ab.length} paths one way, ${ba.length} the other`);
    let ex = 0; ab.forEach((L, i) => { ex = Math.max(ex, Math.abs(L - ba[i])); });
    if (!(ex < 1e-6)) fail(`exchange changes path lengths by ${ex.toExponential(2)} m`);
    return `H³: ${got.length} images at |0.5 + 3n| m within ${worst.toExponential(1)}; quarter-turn space: ${ab.length} paths, same lengths both ways (${ex.toExponential(1)} m)`;
  } },
  { group: 'group', name: 'generator list: lists that are not discrete are refused (slides 1 and √2 along one line; a turn of 1 radian)', run() {
    const mk = (gens) => makeScene((s) => { s.world.shape.type = 'group'; s.world.shape.generators = gens; s.render.irLength = 0.05; });
    const g = (move, turn = 0) => ({ move, axis: [0, 0, 1], turn, mirror: 'none' });
    const out = [];
    for (const [name, gens] of [['1 and √2', [g([1, 0, 0]), g([Math.SQRT2, 0, 0])]], ['1 rad', [g([0, 0, 0], 180 / Math.PI)]]]) {
      const e = enumerateGroup(mk(gens).world);
      if (e.discrete) fail(`${name}: accepted as discrete (finest ${e.finest})`);
      let threw = false; try { prepare(mk(gens)); } catch { threw = true; }
      if (!threw) fail(`${name}: the engine did not refuse it`);
      out.push(`${name}: ${(e.finest * 100).toFixed(2)} %`);
    }
    for (const preset of ['torus', 'halfTurn', 'quarterTurn', 'klein', 'room']) { const s = mk([]); s.world.shape.generators = groupPresets(s.world)[preset]; if (!enumerateGroup(s.world).discrete) fail(`${preset} refused`); }
    return `smallest movement found, as a fraction of the smallest generator — ${out.join(', ')}; the flat presets pass`;
  } },

  // ───────────────────────────── polygon walls
  { group: 'walls', name: 'polygon walls: six rectangles give the box room, absorbing and soft walls included', run() {
    const mk = (type, abs, soft) => makeScene((s) => { s.world.shape = { ...s.world.shape, type, size: [4, 3, 2.5], maxOrder: type === 'walls' ? 6 : 40, wallAbsorption: abs }; if (type === 'walls') s.world.shape.walls = wallPresets(s.world.shape).box.map((w) => ({ ...w, soft })); if (type === 'custom') s.world.shape.axes = ['soft', 'soft', 'soft']; s.listener.position = [1.3, 1.1, 0.9, 0, 0]; s.listener.yaw = 30; s.render.irLength = 0.02; });
    // every path that arrives within 20 ms: length, gain, direction / 20 ms 안에 도착하는 모든 경로의 길이, 이득, 방향
    const list = (sc) => { const ctx = prepare(sc), P = allocPaths(ctx.provider.count, ctx.basis.K); ctx.provider.evaluate(Float64Array.of(3.1, 2.2, 1.7, 0, 0), P); const o = []; for (let i = 0; i < P.count; i++) if (P.gain[i * ctx.basis.K] !== 0 && P.delay[i] < 0.02) o.push([P.delay[i] * C, P.gain[i * ctx.basis.K], P.dir[i * 3], P.dir[i * 3 + 1], P.dir[i * 3 + 2]]); const key = (v) => Math.round(v * 1e5); return o.sort((x, y) => key(x[0]) - key(y[0]) || key(x[2]) - key(y[2]) || key(x[3]) - key(y[3]) || key(x[4]) - key(y[4])); };
    const out = [];
    for (const [name, a, b] of [['hard', list(mk('room', 0.3)), list(mk('walls', 0.3, false))], ['soft', list(mk('custom', 0.1)), list(mk('walls', 0.1, true))]]) {
      if (a.length !== b.length || a.length < 30) fail(`${name}: ${a.length} paths in the room, ${b.length} from the polygons`);
      let worst = 0; a.forEach((x, i) => x.forEach((v, k) => { worst = Math.max(worst, Math.abs(v - b[i][k])); }));
      if (!(worst < 1e-5)) fail(`${name}: paths differ by ${worst.toExponential(2)}`);
      out.push(`${name} ${a.length} paths, ${worst.toExponential(1)}`);
    }
    return `against the built-in room, all paths within 20 ms (length, gain, direction): ${out.join('; ')}`;
  } },
  { group: 'walls', name: 'polygon walls: a screen cuts the direct sound and reflects on its near side; an L-shaped room is the same both ways', run() {
    const paths = (sc, from) => { const ctx = prepare(sc), P = allocPaths(ctx.provider.count, ctx.basis.K); ctx.provider.evaluate(Float64Array.of(...from, 0, 0), P); const o = []; for (let i = 0; i < P.count; i++) if (P.gain[i * ctx.basis.K] !== 0) o.push([P.delay[i] * C, P.gain[i * ctx.basis.K]]); return o.sort((x, y) => x[0] - y[0]); };
    const mk = (preset, l, order = 4) => makeScene((s) => { s.world.shape = { ...s.world.shape, type: 'walls', size: [6, 4, 3], maxOrder: order, wallAbsorption: 0 }; s.world.shape.walls = wallPresets(s.world.shape)[preset]; s.listener.position = [...l, 0, 0]; s.render.irLength = 0.2; });
    // panel in the plane x = 0, y from −2 to 2, z from 0 to 3 / x = 0 평면의 판
    const behind = paths(mk('panel', [-2, 0.3, 1]), [2, -0.4, 1.2]);
    if (behind.length !== 0) fail(`source behind the panel: ${behind.length} paths, expected none`);
    const past = paths(mk('panel', [-2, 0.3, 1]), [2, 6, 1.2]);
    if (past.length !== 1 || Math.abs(past[0][0] - Math.hypot(4, 5.7, 0.2)) > 1e-9) fail(`source seen past the edge: ${past.length} paths`);
    const same = paths(mk('panel', [-2, 0.3, 1]), [-1, -0.5, 1.5]);
    const direct = Math.hypot(1, 0.8, 0.5), refl = Math.hypot(3, 0.8, 0.5);
    if (same.length !== 2 || Math.abs(same[0][0] - direct) > 1e-9 || Math.abs(same[1][0] - refl) > 1e-9 || Math.abs(same[1][1] * refl - 1) > 1e-6) fail(`same side: lengths ${same.map((p) => p[0].toFixed(3))}, expected ${direct.toFixed(3)}, ${refl.toFixed(3)}`);
    const miss = paths(mk('panel', [-2, 5, 1]), [-1, 6, 1.5]);
    if (miss.length !== 1) fail(`reflection point beyond the edge of the panel: ${miss.length} paths, expected the direct one only`);
    // L-shaped room: one end cannot see the other / ㄱ자 방: 한쪽 끝에서 다른 쪽 끝이 보이지 않음
    const p = [5, 1, 1.2], q = [1.5, 3.3, 1.7];
    const ab = paths(mk('lRoom', p), q), ba = paths(mk('lRoom', q), p);
    if (ab.length !== ba.length || ab.length < 10) fail(`${ab.length} paths one way, ${ba.length} the other`);
    let ex = 0; ab.forEach((x, i) => { ex = Math.max(ex, Math.abs(x[0] - ba[i][0]), Math.abs(x[1] - ba[i][1]) / Math.abs(x[1])); });
    if (!(ex < 1e-9)) fail(`exchange changes lengths or gains by ${ex.toExponential(2)}`);
    if (Math.abs(ab[0][0] - Math.hypot(3.5, 2.3, 0.5)) < 1e-6) fail('the direct sound goes through the inner corner');
    return `panel: 0 paths behind, 1 past the edge, direct + reflection in front (${refl.toFixed(3)} m, gain 1/r); L-room: no direct sound, ${ab.length} reflected paths up to order 4, same both ways (${ex.toExponential(1)})`;
  } },
  { group: 'walls', name: 'polygon walls: a source moving behind a screen is cut off without a click larger than the sound itself', run() {
    const sc = defaultScene(); sc.world.shape = { ...sc.world.shape, type: 'walls', size: [6, 4, 3], maxOrder: 2, wallAbsorption: 0.2 }; sc.world.shape.walls = wallPresets(sc.world.shape).panel; sc.listener.position = [-2, 0.3, 1, 0, 0]; sc.render.irLength = 0.1;
    const out = renderScene(withSource(sc, [2, 12, 1.2], { type: 'tone', params: { duration: 1, frequency: 440 } }, { motion: { type: 'line', to: [2, -12, 1.2], duration: 1, start: 0 } }), new Map()).channels;
    const sr = 48000, rms = (a, b) => { let e = 0; for (let i = Math.floor(a * sr); i < Math.floor(b * sr); i++) e += out[0][i] ** 2 + out[1][i] ** 2; return Math.sqrt(e / ((b - a) * sr)); };
    const before = rms(0.08, 0.3), mid = rms(0.45, 0.6), after = rms(0.75, 0.95); // the panel hides the source from about 0.37 s to 0.70 s
    let peak = 0; for (let i = 0; i < out[0].length; i++) peak = Math.max(peak, Math.abs(out[0][i]), Math.abs(out[1][i]));
    if (!(before > 1e-3 && after > 1e-3 && mid < 1e-3 * before)) fail(`levels before ${before.toExponential(2)}, behind ${mid.toExponential(2)}, after ${after.toExponential(2)}`);
    if (!(peak < 2.5 * Math.SQRT2 * Math.max(before, after))) fail(`peak ${peak.toFixed(4)} against a sine of amplitude ${(Math.SQRT2 * Math.max(before, after)).toFixed(4)}`);
    return `level before ${before.toFixed(4)}, behind the panel ${mid.toExponential(1)}, after ${after.toFixed(4)}; peak ${peak.toFixed(4)}`;
  } },

  // ───────────────────────────── sound-speed field
  { group: 'field', name: 'sound-speed field: a steady gradient matches the exact solution (travel time, level, direction), and fades into uniform air', run() {
    const g = 0.02, c0 = 343;
    const mk = (grad) => makeScene((s) => { s.world.medium.field = { type: 'gradient', gradient: [0, 0, grad] }; s.listener.position = [1, -2, 3, 0, 0]; s.render.irLength = 0.5; });
    const one = (sc, src) => { const ctx = prepare(sc), P = allocPaths(ctx.provider.count, ctx.basis.K); ctx.provider.evaluate(Float64Array.of(...src, 0, 0), P); return { T: P.delay[0], gain: P.gain[0], dir: [P.dir[0], P.dir[1], P.dir[2]], quad: P.gain[1] }; };
    const src = [31, 22, -9], lis = [1, -2, 3];
    const r = one(mk(g), src);
    // c = c₀·g·z′ with z′ = z + 1/g is the upper half-space model of hyperbolic space: ρ = acosh(1 + |Δ|²/(2·z′₁·z′₂))
    // travel time ρ/(c₀g), pressure g/(√(f₁f₂)·sinh ρ), rays are circles centred on the plane z′ = 0
    const d = Math.hypot(30, 24, 12), f1 = 1 + g * 3, f2 = 1 - g * 9, rho = Math.acosh(1 + (g * g * d * d) / (2 * f1 * f2));
    const T = rho / (c0 * g), amp = g / (Math.sqrt(f1 * f2) * Math.sinh(rho));
    const eT = Math.abs(r.T - T) / T, eA = Math.abs(r.gain - amp) / amp;
    // the circle through both points with its centre at height z′ = 0: its tangent at the listener / 두 점을 지나는 원의 접선
    const h = Math.hypot(30, 24), z1 = f1 / g, z2 = f2 / g, xc = (h * h + z2 * z2 - z1 * z1) / (2 * h), tan = [z1, 0, xc], tn = Math.hypot(z1, xc);
    const want = [(tan[0] / tn) * (30 / h), (tan[0] / tn) * (24 / h), xc / tn];
    const eD = Math.hypot(r.dir[0] - want[0], r.dir[1] - want[1], r.dir[2] - want[2]);
    if (!(eT < 1e-7 && eA < 1e-4 && eD < 1e-5 && r.quad === 0)) fail(`travel time off by ${eT.toExponential(2)}, level by ${eA.toExponential(2)}, direction by ${eD.toExponential(2)}`);
    const weak = one(mk(1e-6), src), flat = one(makeScene((s) => { s.listener.position = [1, -2, 3, 0, 0]; }), src);
    const eF = Math.max(Math.abs(weak.T - flat.T) / flat.T, Math.abs(weak.gain - flat.gain) / flat.gain);
    if (!(eF < 1e-4)) fail(`gradient 10⁻⁶: differs from uniform air by ${eF.toExponential(2)}`);
    return `2 % per metre over ${d.toFixed(1)} m: travel time within ${eT.toExponential(1)}, level ${eA.toExponential(1)}, arrival direction ${eD.toExponential(1)}; gradient → 0 agrees with uniform air to ${eF.toExponential(1)}`;
  } },
  { group: 'field', name: 'sound-speed field: a slow ball focuses — several paths, the same whichever end listens; behind the focus the phase turns', run() {
    const world = makeScene((s) => { s.world.medium.field = { type: 'lens', center: [0, 10, 0], width: 2, strength: -0.3 }; }).world;
    const field = fieldOf(world), c0 = 343, gg = [0, 0, 0];
    const a = [0.3, 0, 0.2], b = [-0.4, 30, 0.5];
    const all = (from, to) => { const sc = makeScene((s) => { s.world.medium.field = world.medium.field; s.listener.position = [...from, 0, 0]; s.render.irLength = 0.5; }); const ctx = prepare(sc), P = allocPaths(ctx.provider.count, ctx.basis.K); ctx.provider.evaluate(Float64Array.of(...to, 0, 0), P); const o = []; for (let i = 0; i < P.count; i++) { const g0 = P.gain[i * ctx.basis.K], g1 = P.gain[i * ctx.basis.K + 1]; if (g0 !== 0 || g1 !== 0) o.push([P.delay[i], g0, g1]); } return o.sort((x, y) => x[0] - y[0]); };
    const ab = all(a, b), ba = all(b, a);
    if (ab.length < 2) fail(`only ${ab.length} path through the ball`);
    if (ab.length !== ba.length) fail(`${ab.length} paths one way, ${ba.length} the other`);
    let ex = 0; ab.forEach((p, i) => { ex = Math.max(ex, Math.abs(p[0] - ba[i][0]) / p[0], Math.abs(p[1] - ba[i][1]) + Math.abs(p[2] - ba[i][2])); });
    const top = Math.max(...ab.map((p) => Math.abs(p[1]) + Math.abs(p[2])));
    if (!(ex < 2e-3 * Math.max(1, top / 1))) fail(`exchange changes times or levels by ${ex.toExponential(2)} (largest level ${top.toFixed(4)})`);
    const turned = ab.filter((p) => p[2] !== 0 || p[1] < 0).length;
    if (turned < 1) fail('no path has passed a caustic');
    // a ray found by the search really ends on the target, and takes less time than the straight line through the slow ball would not: Fermat / 찾은 음선이 실제로 목표에 닿는지
    const ray = eigenray(field, c0, a, b, [0, 1, 0], 30);
    if (!ray) fail('no ray along the axis');
    let straight = 0; for (let i = 0; i < 3000; i++) { const u = (i + 0.5) / 3000; straight += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 3000 / (c0 * field.eval([a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1]), a[2] + u * (b[2] - a[2])], gg)); }
    if (!(ab[0][0] <= straight + 1e-9)) fail(`first arrival ${ab[0][0]} s is later than the straight line ${straight} s`);
    return `${ab.length} paths (${turned} past a caustic), first at ${(ab[0][0] * 1000).toFixed(2)} ms against ${(straight * 1000).toFixed(2)} ms along the straight line; exchange ${ex.toExponential(1)}`;
  } },
  { group: 'field', name: 'sound-speed field: a moving source gives the same result as a fixed one', run() {
    const base = (motion) => { const sc = defaultScene(); sc.world.shape.type = 'free'; sc.world.medium.field = { type: 'gradient', gradient: [0, 0.01, 0.02] }; sc.listener.position = [0, 0, 0, 0, 0]; sc.render.irLength = 0.15; return withSource(sc, [-3, 11, 2.2], { type: 'sweep', params: { duration: 0.1, f0: 100, f1: 6000 } }, { motion }); };
    const x = renderScene(base({ type: 'fixed' }), new Map()).channels, y = renderScene(base({ type: 'line', to: [-3, 11, 2.2], duration: 1, start: 0 }), new Map()).channels;
    let err = 0, peak = 0;
    for (let c = 0; c < 2; c++) for (let i = 0; i < Math.min(x[c].length, y[c].length); i++) { err = Math.max(err, Math.abs(x[c][i] - y[c][i])); peak = Math.max(peak, Math.abs(x[c][i])); }
    if (!(peak > 1e-3 && err < 1e-2 * peak)) fail(`moving and fixed differ by ${(err / peak).toExponential(2)}`);
    return `moving vs fixed ${(err / peak).toExponential(1)} of the peak`;
  } },

  // ───────────────────────────── measured HRIR sets
  { group: 'hrtf', name: 'file names give the direction (SADIE II, MIT KEMAR, generic)', run() {
    const cases = [['azi_45,0_ele_-15,0.wav', -45, -15], ['H-10e045a.wav', 45, -10], ['az30_el10.wav', -30, 10], ['sets/kemar/H0e270a.wav', -90, 0], ['300_20.wav', 60, 20]];
    for (const [name, az, el] of cases) { const d = parseHrirName(name); if (!d || Math.abs(d.az - az) > 1e-9 || Math.abs(d.el - el) > 1e-9) fail(`${name} → ${JSON.stringify(d)}, expected az ${az}, el ${el}`); }
    if (parseHrirName('drums.wav') || parseHrirName('take 3.wav')) fail('an ordinary file name was read as a direction');
    return cases.map(([n, az, el]) => `${n} → ${az}°, ${el}°`).join('; ');
  } },
  { group: 'hrtf', name: 'a set sampled from the sphere model reproduces the sphere model (time and level difference, timing)', run() {
    const model = buildHrirModel(sphereAsMeasured());
    const sphere = makeScene((sc) => { sc.translation.type = 'binaural'; });
    const meas = makeScene((sc) => { sc.translation = { type: 'binaural', hrtf: 'measured' }; });
    const out = [`${model.count} directions → ${model.Q} components keep ${(model.captured * 100).toFixed(2)} % of the energy`];
    if (!(model.captured > 0.995)) fail(`components keep only ${(model.captured * 100).toFixed(2)} % of the energy`);
    const ir = (scene, pos, res) => sourceIR(prepare(scene, { resources: res }), Float64Array.of(...pos, 0, 0)).channels.map((c) => c.subarray(0, 900));
    for (const [az, el] of [[90, 0], [-45, 0], [52, 7], [-110, 35], [0, 0], [20, -40]]) {
      const a = az * Math.PI / 180, e = el * Math.PI / 180;
      const pos = [2 * Math.cos(e) * Math.sin(a), 2 * Math.cos(e) * Math.cos(a), 2 * Math.sin(e)];
      const s = ir(sphere, pos), m = ir(meas, pos, { hrir: model });
      const itd = (h) => ((centroid(h[0]) - centroid(h[1])) / SR) * 1e6;
      const ild = (h, f) => dB(respAt(h[1], f) / respAt(h[0], f));
      const dItd = itd(m) - itd(s), dIld1 = ild(m, 1000) - ild(s, 1000), dIld4 = ild(m, 4000) - ild(s, 4000);
      const dLevel = dB(respAt(m[0], 1000) / respAt(s[0], 1000));
      const dTime = centroid(m[0]) - centroid(s[0]);
      if (Math.abs(dItd) > 45 || Math.abs(dIld1) > 1 || Math.abs(dIld4) > 1.5 || Math.abs(dLevel) > 1 || Math.abs(dTime) > 2) fail(`az ${az}°, el ${el}°: time difference off by ${dItd.toFixed(0)} µs, level difference by ${dIld1.toFixed(2)} dB (1 kHz) / ${dIld4.toFixed(2)} dB (4 kHz), level by ${dLevel.toFixed(2)} dB, arrival by ${dTime.toFixed(2)} samples`);
      out.push(`az ${az}°, el ${el}°: ITD ${itd(m).toFixed(0)} µs (model ${itd(s).toFixed(0)}), ILD 4 kHz ${ild(m, 4000).toFixed(1)} dB (model ${ild(s, 4000).toFixed(1)})`);
    }
    return out.join('; ');
  } },
  { group: 'hrtf', name: 'measured set: moving-source renderer matches the fixed-source one; a scene without the set fails loudly', run() {
    const model = buildHrirModel(sphereAsMeasured());
    const base = (motion) => { const sc = defaultScene(); sc.world.shape.maxOrder = 2; sc.translation = { type: 'binaural', hrtf: 'measured' }; sc.listener.yaw = -40; return withSource(sc, [2, 3.5, 2.2], { type: 'sweep', params: { duration: 0.15, f0: 100, f1: 8000 } }, { motion }); };
    const a = renderScene(base({ type: 'fixed' }), new Map(), { resources: { hrir: model } }).channels;
    const b = renderScene(base({ type: 'line', to: [2, 3.5, 2.2], duration: 1, start: 0 }), new Map(), { resources: { hrir: model } }).channels;
    let err = 0, peak = 0;
    for (let ch = 0; ch < 2; ch++) for (let i = 0; i < Math.min(a[ch].length, b[ch].length); i++) { err = Math.max(err, Math.abs(a[ch][i] - b[ch][i])); peak = Math.max(peak, Math.abs(a[ch][i])); }
    if (!(peak > 0.01 && err / peak < 1e-2)) fail(`difference ${(err / peak).toExponential(2)} of the peak (${peak})`);
    let threw = '';
    try { renderScene(base({ type: 'fixed' }), new Map()); } catch (e) { threw = e.message; }
    if (!threw) fail('rendering without the set did not fail');
    return `difference ${(err / peak).toExponential(1)} of the peak; without the set: "${threw}"`;
  } },

  // ───────────────────────────── pipeline
  { group: 'pipeline', name: 'scene windowing: a segment equals the same part of the full render', run() {
    const sc = defaultScene(); sc.world.shape.maxOrder = 4;
    const s = withSource(sc, [2, 3.5, 1.5], { type: 'clicks', params: { duration: 1.2, interval: 0.25 } });
    const full = renderScene(s, new Map()).channels;
    const seg = renderScene(s, new Map(), { window: [0.45, 0.95] }).channels;
    // the room rings for about 0.1 s (order 4), so the clicks at 0.5 and 0.75 s stand alone / 방의 울림이 0.1초쯤이라 0.5, 0.75초의 클릭은 서로 독립
    let err = 0, peak = 0;
    const off = Math.round(0.45 * SR);
    for (let ch = 0; ch < 2; ch++) for (let i = 0; i < Math.round(0.5 * SR); i++) { err = Math.max(err, Math.abs(seg[ch][i] - full[ch][i + off])); peak = Math.max(peak, Math.abs(seg[ch][i])); }
    if (!(peak > 0.05 && err / peak < 1e-5)) fail(`difference ${err} against a peak of ${peak}`);
    return `segment [0.45, 0.95] s matches the full render (difference ${(err / peak).toExponential(1)} of the peak)`;
  } },
  { group: 'pipeline', name: 'chunks of emission time add up to the full render (what the parallel export relies on)', run() {
    const sc = defaultScene(); sc.world.shape.maxOrder = 2; sc.world.dimension = 2.6;
    const s = withSource(sc, [2, 3.5, 1.5], { type: 'sweep', params: { duration: 0.6 } }, { motion: { type: 'orbit', center: [3.5, 2.5], period: 1.5, start: 0 } });
    s.sources.push(makeSource({ id: 'b', signal: 's1', position: [5, 1, 1, 0, 0] }));
    const scene = normalizeScene(s);
    const full = renderScene(scene, new Map()).channels;
    const cut = 13000 / SR;
    const a = renderScene(scene, new Map(), { window: [0, cut], fade: false }).channels;
    const b = renderScene(scene, new Map(), { window: [cut, 0.6], fade: false }).channels;
    let err = 0, peak = 0;
    for (let ch = 0; ch < 2; ch++) for (let i = 0; i < full[ch].length; i++) { const v = (a[ch][i] || 0) + (i >= 13000 ? b[ch][i - 13000] || 0 : 0); err = Math.max(err, Math.abs(v - full[ch][i])); peak = Math.max(peak, Math.abs(full[ch][i])); }
    if (!(err / peak < 1e-4)) fail(`sum of two chunks differs from the full render by ${(err / peak).toExponential(2)} of the peak`);
    return `two chunks (moving + fixed source, n = 2.6) differ from the full render by ${(err / peak).toExponential(1)} of the peak`;
  } },
  { group: 'pipeline', name: 'preview through the Worker equals the direct call', async run() {
    const s = withSource(defaultScene(), [2, 3.5, 1.5], { type: 'impulse' });
    const direct = previewScene(s, new Map(), { mode: 'test', testType: 'clicks' });
    const worker = new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' });
    try {
      const t0 = performance.now();
      const reply = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no reply from the Worker in 20 s')), 20000);
        worker.onerror = (e) => { clearTimeout(timer); reject(new Error(`Worker failed to start: ${e.message || 'load error'}`)); };
        worker.onmessage = (e) => { if (e.data.type === 'preview' || e.data.type === 'error') { clearTimeout(timer); resolve(e.data); } };
        worker.postMessage({ type: 'preview', job: 1, scene: s, opts: { mode: 'test', testType: 'clicks' } });
      });
      if (reply.type === 'error') fail(reply.message);
      if (reply.audio[0].length !== direct.audio[0].length) fail(`length ${reply.audio[0].length} vs ${direct.audio[0].length}`);
      let e = 0; for (let i = 0; i < direct.audio[0].length; i++) e = Math.max(e, Math.abs(direct.audio[0][i] - reply.audio[0][i]));
      if (e > 1e-7) fail(`audio differs by ${e}`);
      if (!reply.ir || reply.markers.length < 5 * 100) fail('no impulse response or path markers in the reply');
      return `identical audio (${reply.audio[0].length} samples), ${reply.markers.length / 5} path markers, round trip ${(performance.now() - t0).toFixed(0)} ms`;
    } finally { worker.terminate(); }
  } },
  { group: 'pipeline', name: 'full render through the Worker with a file signal, exported as 32-bit float WAV', async run() {
    const s = defaultScene();
    const data = makeBuiltin('noise', { duration: 0.3 }, SR);
    s.signals = [makeSignal({ id: 'f1', kind: 'file', file: { name: 'noise.wav' }, name: 'noise.wav', channels: 2, duration: 0.3, start: 0.1 })];
    s.sources = [makeSource({ id: 'a', signal: 'f1', channel: 0, position: [1, 1, 1, 0, 0] }), makeSource({ id: 'b', signal: 'f1', channel: 1, position: [6, 4, 2, 0, 0], motion: { type: 'orbit', center: [3.5, 2.5], period: 2, start: 0 } })];
    const scene = normalizeScene(s);
    const worker = new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' });
    try {
      let progress = 0;
      const reply = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no reply from the Worker in 60 s')), 60000);
        worker.onerror = (e) => { clearTimeout(timer); reject(new Error(`Worker error: ${e.message}`)); };
        worker.onmessage = (e) => { if (e.data.type === 'progress') progress++; if (e.data.type === 'render' || e.data.type === 'error') { clearTimeout(timer); resolve(e.data); } };
        worker.postMessage({ type: 'signal', id: 'f1', channels: [data, data.map((v) => -v)] });
        worker.postMessage({ type: 'render', job: 2, scene });
      });
      if (reply.type === 'error') fail(reply.message);
      const wav = encodeWavFloat({ channels: reply.channels, sampleRate: reply.sampleRate });
      const back = decodeWav(wav);
      const first = back.channels[0].findIndex((v) => Math.abs(v) > 1e-4) / SR;
      if (!(first > 0.1 && first < 0.12)) fail(`sound starts at ${first} s, expected just after 0.1 s (signal start + shortest delay)`);
      if (!(reply.stats.peak > 0.01) || back.channels.length !== 2) fail(`peak ${reply.stats.peak}`);
      return `${reply.stats.seconds.toFixed(2)} s rendered in ${reply.stats.ms} ms, ${reply.stats.paths} paths, ${progress} progress messages, WAV ${wav.byteLength} bytes, sound starts at ${first.toFixed(4)} s`;
    } finally { worker.terminate(); }
  } },
  { group: 'pipeline', name: 'preview of the default room is fast enough to follow a drag', run() {
    const s = withSource(defaultScene(), [2, 3.5, 1.5], { type: 'impulse' });
    previewScene(s, new Map(), { mode: 'test', testType: 'impulse' });
    const times = [];
    for (const mod of [(x) => x, (x) => { x.world.dimension = 2.3; return x; }, (x) => { x.world.shape.type = 'torus'; return x; }, (x) => { x.listener.type = 'wall'; return x; }, (x) => { x.translation.type = 'binaural'; return x; }]) {
      const sc = mod(structuredClone(s));
      const t0 = performance.now();
      previewScene(normalizeScene(sc), new Map(), { mode: 'test', testType: 'impulse' });
      times.push(performance.now() - t0);
    }
    if (Math.max(...times) > 1500) fail(`slowest preview ${Math.max(...times).toFixed(0)} ms`);
    return `room ${times[0].toFixed(0)} ms, n=2.3 ${times[1].toFixed(0)} ms, torus ${times[2].toFixed(0)} ms, wall listener ${times[3].toFixed(0)} ms, binaural ${times[4].toFixed(0)} ms`;
  } },
  { group: 'keys', name: 'arrow keys: floor directions of a view, distance independent of the step rate, automatic rate', run() {
    // right is level and matches the camera; forward is the level part of the line of sight (the screen's up in the top view)
    let worst = 0;
    for (const [az, el] of [[0, 90], [0, 0], [90, 0], [-30, 30], [140, 65], [200, 10]]) {
      const cam = { ...makeCamera(), azimuth: az, elevation: el }, fr = cameraFrame(cam), ax = floorAxes(cam);
      const lvl = el > 89 ? fr.u : fr.f, n = Math.hypot(lvl[0], lvl[1]);
      worst = Math.max(worst, Math.hypot(ax.right[0] - fr.r[0], ax.right[1] - fr.r[1]), Math.hypot(ax.forward[0] - lvl[0] / n, ax.forward[1] - lvl[1] / n), Math.abs(ax.right[0] * ax.forward[0] + ax.right[1] * ax.forward[1]));
    }
    if (worst > 1e-12) fail(`floor axes off by ${worst}`);
    const top = floorAxes({ ...makeCamera(), ...VIEWS.top });
    near(top.right[0], 1, 1e-12, 'top view: right = +x'); near(top.forward[1], 1, 1e-12, 'top view: forward = +y');
    // held keys → direction
    const d1 = keyDirection([['ArrowRight', false], ['ArrowUp', false]]);
    near(Math.hypot(d1[0], d1[1]), 1, 1e-12, 'diagonal has unit length');
    const d2 = keyDirection([['ArrowUp', true], ['ArrowLeft', false]]);
    if (d2[0] !== -1 || d2[1] !== 0 || d2[2] !== 1) fail(`⌘ + ↑ with ←: ${d2}`);
    if (keyDirection([['PageDown', false]])[2] !== -1 || keyDirection([['ArrowLeft', false], ['ArrowRight', false]])[0] !== 0) fail('Page Down / opposite keys');
    // 2 s at 1.5 m/s in 60 frames a second: 3 m whatever the step rate, and the number of steps follows the rate
    const counts = [];
    for (const rate of [60, 20, 5]) {
      const st = makeStepper();
      let sum = 0, steps = 0;
      for (let i = 0; i < 120; i++) { const d = st.advance(1 / 60, [1, 0, 0], 1.5, 1 / rate); if (d) { sum += d[0]; steps++; } }
      const rest = st.flush(); if (rest) sum += rest[0];
      near(sum, 3, 1e-9, `distance at ${rate} steps/s`);
      if (Math.abs(steps - 2 * rate) > 2) fail(`${steps} steps in 2 s at ${rate}/s`);
      counts.push(steps);
    }
    if (autoRate(0) !== 30 || autoRate(5) !== RATE_MAX || autoRate(40) !== 25 || autoRate(1000) !== RATE_MIN) fail(`autoRate ${[0, 5, 40, 1000].map(autoRate)}`);
    return `floor axes within ${worst.toExponential(1)} for 6 views; 3 m in 2 s at 60 / 20 / 5 steps/s (${counts.join(' / ')} steps); automatic: 5 ms → ${autoRate(5)}, 40 ms → ${autoRate(40)}, 1 s → ${autoRate(1000)} steps/s`;
  } },
  { group: 'history', name: 'undo / redo keep the order of finished changes', run() {
    const h = createHistory({ limit: 3 });
    const e = (k) => ({ key: k, files: [k] });
    h.reset(e('a'));
    if (h.canUndo() || h.undo() !== null) fail('a fresh history has nothing to undo');
    if (h.commit({ key: 'a', selected: 'x' })) fail('an unchanged key made a step');
    if (h.current().selected !== 'x' || h.current().files[0] !== 'a') fail('an unchanged key must update the riders and keep the rest');
    h.commit(e('b')); h.commit(e('c'));
    if (h.undo().key !== 'b' || h.undo().key !== 'a' || h.undo() !== null) fail('undo order');
    if (h.redo().key !== 'b' || !h.canRedo()) fail('redo order');
    h.commit(e('d'));
    if (h.canRedo()) fail('a new change must clear redo');
    const keys = h.entries().map((x) => x.key).join('');
    if (keys !== 'abd') fail(`entries ${keys}`);
    h.commit(e('f')); h.commit(e('g'));
    const kept = h.entries().map((x) => x.key).join('');
    if (kept !== 'dfg' && kept !== 'bdfg') fail(`limit 3: entries ${kept}`);
    h.rebase(e('G'));
    if (h.canRedo() || h.current().key !== 'G' || h.undo().key !== 'f') fail('rebase must replace without a step');
    return `undo / redo order, unchanged key ignored, redo cleared by a new change, limit 3 keeps ${kept}, rebase adds no step`;
  } },
  { group: 'signals', name: 'additive synth: a sine is a sine, square and saw have their 1/n partials, nothing above 0.45 × rate', run() {
    // amplitude of harmonic h of a tone at f over whole periods of the sustained part / 지속 구간의 h차 배음 진폭
    const partial = (x, f, h, from, len) => { let re = 0, im = 0; for (let i = from; i < from + len; i++) { const a = (2 * Math.PI * f * h * i) / SR; re += x[i] * Math.cos(a); im += x[i] * Math.sin(a); } return (2 * Math.hypot(re, im)) / len; };
    const flat = { note: 1, attack: 0, decay: 0, sustain: 1, release: 0 };
    const sine = makeBuiltin('synth', { ...flat, frequency: 1000, timbre: { sine: 1 } }, SR);
    let err = 0;
    for (let i = 4800; i < 43200; i++) err = Math.max(err, Math.abs(sine[i] - 0.5 * Math.sin((2 * Math.PI * 1000 * i) / SR)));
    if (err > 1e-5) fail(`sine differs by ${err}`);
    const ratios = {};
    for (const w of ['sqr', 'saw']) {
      const x = makeBuiltin('synth', { ...flat, frequency: 200, timbre: { sine: 0, [w]: 1 } }, SR);
      const a = [1, 2, 3].map((h) => partial(x, 200, h, 4800, 24000));
      ratios[w] = [a[1] / a[0], a[2] / a[0]];
    }
    if (Math.abs(ratios.sqr[0]) > 1e-4 || Math.abs(ratios.sqr[1] - 1 / 3) > 1e-3) fail(`square partials 2:1 ${ratios.sqr[0]}, 3:1 ${ratios.sqr[1]}`);
    if (Math.abs(ratios.saw[0] - 1 / 2) > 1e-3 || Math.abs(ratios.saw[1] - 1 / 3) > 1e-3) fail(`saw partials 2:1 ${ratios.saw[0]}, 3:1 ${ratios.saw[1]}`);
    const high = makeBuiltin('synth', { ...flat, frequency: 5000, timbre: { sine: 0, saw: 1 } }, SR); // partials 1–4 only / 4차까지만
    const a4 = partial(high, 5000, 4, 4800, 24000), alias = partial(high, 23000, 1, 4800, 24000); // 5th partial would fold to 23 kHz / 5차는 23 kHz로 접힘
    if (!(a4 > 0.05) || alias > 1e-4) fail(`5 kHz saw: 4th ${a4}, at 23 kHz ${alias}`);
    return `sine error ${err.toExponential(1)}; square 3:1 = ${ratios.sqr[1].toFixed(4)}, saw 2:1 = ${ratios.saw[0].toFixed(4)}; 5 kHz saw has nothing at 23 kHz (${alias.toExponential(1)})`;
  } },
  { group: 'signals', name: 'additive synth: ADSR values, a loop repeats the note, lengths in the scene', run() {
    const p = normalizeSynthParams({ note: 1, attack: 0.1, decay: 0.1, sustain: 0.5, release: 0.2 });
    const env = synthEnvelope(p, SR, SR);
    const want = [[0.05, 0.5], [0.15, 0.75], [0.5, 0.5], [0.9, 0.25]];
    for (const [tm, v] of want) if (Math.abs(env(Math.round(tm * SR)) - v) > 1e-3) fail(`envelope at ${tm} s: ${env(Math.round(tm * SR))}, want ${v}`);
    const sq = normalizeSynthParams({ note: 1, attack: 1, decay: 1, release: 1 });
    if (Math.abs(sq.attack + sq.decay + sq.release - 1) > 1e-9) fail('attack + decay + release must be squeezed into the note');
    const x = makeBuiltin('synth', { note: 1, loop: true, total: 2.5, frequency: 220 }, SR);
    if (x.length !== 2.5 * SR) fail(`loop length ${x.length}`);
    for (let i = 0; i < SR; i += 97) if (x[i] !== x[i + SR]) fail(`loop repeat differs at ${i}`);
    if (Math.abs(x[x.length - 1]) > 1e-3) fail('a loop cut mid-note must fade out');
    const sc = defaultScene();
    sc.signals.push(makeSignal({ kind: 'builtin', builtin: { type: 'synth', params: { loop: true, total: 3 } } }));
    sc.signals.push(makeSignal({ kind: 'builtin', builtin: { type: 'synth' } }));
    const n = normalizeScene(sc);
    if (n.signals[0].duration !== 3 || n.signals[1].duration !== 1 || n.signals[1].builtin.params.frequency !== 220) fail('scene lengths / defaults');
    return 'A, D, S, R at 0.05 / 0.15 / 0.5 / 0.9 s = 0.5, 0.75, 0.5, 0.25; loop of 2.5 notes repeats exactly and fades at the cut; scene durations 3 s (loop) and 1 s';
  } },
  { group: 'history', name: 'a normalised scene survives JSON unchanged (undo, autosave and the unsaved mark compare JSON)', run() {
    const s = withSource(defaultScene(), [2, 3.5, 1.5], { type: 'impulse' });
    s.world.shape.type = 'walls'; s.world.shape.walls = [{ points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], absorption: 0.2, soft: true }];
    s.world.shape.generators = [{ move: [0, 0, 3], axis: [0, 0, 1], turn: 90, mirror: 'x' }];
    s.sources[0].motion = { type: 'sampled', rate: 200, start: 0.5, xyz: [0, 1, 2, 3, 4, 5] };
    s.translation = { type: 'binaural', hrtf: 'measured', hrtfSet: 'set' };
    const a = JSON.stringify(normalizeScene(s));
    const b = JSON.stringify(normalizeScene(JSON.parse(a)));
    if (a !== b) { let i = 0; while (a[i] === b[i]) i++; fail(`differs at ${i}: …${a.slice(i - 40, i + 40)}… vs …${b.slice(i - 40, i + 40)}…`); }
    return `${a.length} characters, identical after a second normalisation`;
  } },
  // envelopes (core/envelope.js, engine/render.js)
  { group: 'envelope', name: 'envelope values, scene-file clamps, and finding the scene number a control reads', run() {
    const pts = [[1, 10], [3, 30]];
    const v = [0, 2, 5].map((tt) => envelopeValue(pts, tt));
    if (v[0] !== 10 || v[1] !== 20 || v[2] !== 30) fail(`values ${v}`);
    const s = withSource(defaultScene(), [2, 3, 1.5], { type: 'impulse' });
    s.envelopes = [
      { path: 'world.shape.wallAbsorption', points: [[2, 5], [0, 0.1], ['x', 1]] },
      { path: 'signals.@s1.start', points: [[0, 1]] },
      { path: 'world.nothing', points: [[0, 1]] },
      { path: 'sources.@a.gainDb', on: false, points: [[0, -6]] },
      { path: 'world.shape.wallAbsorption', points: [[0, 0.7]] },
    ];
    const n = normalizeScene(JSON.parse(JSON.stringify(s)));
    if (n.envelopes.length !== 2 || n.envelopes[0].points.length !== 2 || n.envelopes[0].points[0][0] !== 0 || n.envelopes[1].on !== false) fail(`kept ${JSON.stringify(n.envelopes)}`);
    if (JSON.stringify(normalizeScene(JSON.parse(JSON.stringify(n)))) !== JSON.stringify(n)) fail('not stable through JSON');
    if (sceneAt(n, 3, normalizeScene).world.shape.wallAbsorption !== 1) fail('a curve above 1 must be clamped like the field');
    if (normalizeScene(defaultScene()).envelopes.length !== 0) fail('default must have none');
    const st = { scene: n };
    const find = (get) => detectPath(() => st.scene, (x) => { st.scene = x; }, get);
    const got = [
      find(() => st.scene.world.shape.wallAbsorption),
      find(() => st.scene.sources.find((x) => x.id === 'a').position[1]),
      find(() => st.scene.listener.position.slice(3)[0]), // reads w and v, both 0: only w is the answer / w와 v 둘 다 0
      find(() => 20 * Math.log10(st.scene.world.shape.wallAbsorption)),
      find(() => st.scene.signals[0].start),
    ];
    const want = ['world.shape.wallAbsorption', 'sources.@a.position.1', 'listener.position.3', null, null];
    if (JSON.stringify(got) !== JSON.stringify(want)) fail(`found ${JSON.stringify(got)}`);
    if (JSON.stringify(st.scene) !== JSON.stringify(n)) fail('finding a path changed the scene');
    return 'straight lines, ends held; unknown / signal / duplicate paths dropped, points sorted, off kept, clamp applied; paths found for 3 controls, none for a derived value or a signal';
  } },
  { group: 'envelope', name: 'a gain curve is the signal multiplied by it; a curve on x is the same as a line motion', run() {
    const n = SR / 2;
    const x = new Float32Array(n);
    let seed = 1;
    for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; x[i] = seed / 2147483647 - 0.5; }
    const g = (i) => Math.pow(10, (-20 * (i / SR)) / 0.5 / 20);
    const pre = x.map((v, i) => v * g(i));
    const base = (sig, env, motion) => {
      const sc = makeScene();
      sc.signals = [makeSignal({ id: 'f', kind: 'file', file: { name: 'f' }, channels: 1, duration: 0.5 })];
      sc.sources = [makeSource({ id: 'a', signal: 'f', position: [2, 3, 0, 0, 0], ...(motion ? { motion } : {}) })];
      sc.envelopes = env;
      return [normalizeScene(sc), new Map([['f', { channels: [sig] }]])];
    };
    const diff = (a, b) => { let d = 0, p = 0; for (let ch = 0; ch < 2; ch++) for (let i = 0; i < Math.min(a[ch].length, b[ch].length); i++) { d = Math.max(d, Math.abs(a[ch][i] - b[ch][i])); p = Math.max(p, Math.abs(b[ch][i])); } return d / p; };
    const A = renderScene(...base(x, [{ path: 'sources.@a.gainDb', points: [[0, 0], [0.5, -20]] }])).channels;
    const B = renderScene(...base(pre, [])).channels;
    const dGain = diff(A, B);
    if (!(dGain < 1e-6)) fail(`gain curve vs multiplied signal: ${dGain}`);
    const M = renderScene(...base(x, [{ path: 'sources.@a.position.0', points: [[0, 2], [0.5, 12]] }])).channels;
    const L = renderScene(...base(x, [], { type: 'line', to: [12, 3, 0], duration: 0.5, start: 0 })).channels;
    const dPos = diff(M, L);
    if (!(dPos < 1e-6)) fail(`x curve vs line motion: ${dPos}`);
    return `largest difference / peak: gain ${dGain.toExponential(1)}, position ${dPos.toExponential(1)}`;
  } },
  { group: 'envelope', name: 'world at emission time: blocks add up to the plain render; each sound hears the walls of its time; chunks add up', run() {
    const sig = new Float32Array(Math.round(1.6 * SR));
    sig[Math.round(0.1 * SR)] = 1; sig[Math.round(1.5 * SR)] = 1;
    const only = (k) => { const y = new Float32Array(sig.length); y[Math.round(k * SR)] = 1; return y; };
    const room = (env, alpha = 0.3) => {
      const sc = defaultScene();
      sc.world.shape.maxOrder = 3; sc.world.shape.wallAbsorption = alpha; sc.render.irLength = 0.4;
      sc.signals = [makeSignal({ id: 'f', kind: 'file', file: { name: 'f' }, channels: 1, duration: 1.6 })];
      sc.sources = [makeSource({ id: 'a', signal: 'f', position: [2, 3.5, 1.5, 0, 0] })];
      sc.envelopes = env;
      return normalizeScene(sc);
    };
    const R = (sc, y, o) => renderScene(sc, new Map([['f', { channels: [y] }]]), o).channels;
    const diff = (a, b) => { let d = 0, p = 0; for (let ch = 0; ch < 2; ch++) for (let i = 0; i < Math.max(a[ch].length, b[ch].length); i++) { d = Math.max(d, Math.abs((a[ch][i] || 0) - (b[ch][i] || 0))); p = Math.max(p, Math.abs(b[ch][i] || 0)); } return d / p; };
    // a curve on a number that does not change the sound (the reference frequency at n = 3): every block differs, the sum does not / 소리에 영향 없는 수의 곡선
    const still = diff(R(room([{ path: 'world.reference.frequency', points: [[0, 1000], [1.6, 4000]] }]), sig), R(room([]), sig));
    if (!(still < 1e-6)) fail(`blocks do not add up to the plain render: ${still}`);
    const env = [{ path: 'world.shape.wallAbsorption', points: [[0, 0.1], [0.8, 0.1], [0.9, 0.9]] }];
    const both = R(room(env), sig);
    const parts = [R(room([], 0.1), only(0.1)), R(room([], 0.9), only(1.5))];
    const sum = [0, 1].map((ch) => { const o = new Float32Array(Math.max(parts[0][ch].length, parts[1][ch].length)); for (const p of parts) for (let i = 0; i < p[ch].length; i++) o[i] += p[ch][i]; return o; });
    const walls = diff(both, sum);
    if (!(walls < 1e-6)) fail(`impulses at 0.1 s and 1.5 s vs rooms with α = 0.1 and 0.9: ${walls}`);
    const cut = 0.77;
    const a = R(room(env), sig, { window: [0, cut], fade: false }), b = R(room(env), sig, { window: [cut, 1.6], fade: false });
    const off = Math.round(cut * SR);
    const joined = [0, 1].map((ch) => { const o = new Float32Array(Math.max(a[ch].length, off + b[ch].length)); o.set(a[ch]); for (let i = 0; i < b[ch].length; i++) o[off + i] += b[ch][i]; return o; });
    const chunks = diff(joined, both);
    if (!(chunks < 1e-6)) fail(`two chunks vs whole: ${chunks}`);
    return `differences / peak: reference curve ${still.toExponential(1)}, walls of the emission time ${walls.toExponential(1)}, chunks ${chunks.toExponential(1)}`;
  } },
  // switch tracks (core/envelope.js, engine/render.js): choices of the world that change over emission time / 전환 트랙
  { group: 'envelope', name: 'switch tracks: a staircase; values outside the list dropped; stable through the file; older files unchanged; the world key sees switches and numbers', run() {
    const st = [[1, 'a'], [3, 'b'], [3, 'c']];
    const v = [0, 1, 2, 3, 5].map((tt) => stepValue(st, tt));
    if (v.join() !== 'a,a,a,c,c') fail(`staircase ${v}`);
    const s = withSource(defaultScene(), [2, 3, 1.5], { type: 'impulse' });
    s.envelopes = [
      { path: 'world.geometry.type', points: [[2, 'sphere'], [0, 'euclid'], [1, 'bogus'], [4, 'nil']] },
      { path: 'world.geometry.flatAxes', points: [[0, '1'], [1, 0], [2, 7]] },
      { path: 'listener.type', on: false, points: [[0, 'wall']] },
      { path: 'world.shape.axes.1', points: [[0, 'xx']] }, // nothing left: dropped / 남는 점이 없음
      { path: 'world.geometry.radius', points: [[0, 10], [4, 20]] },
    ];
    const n = normalizeScene(JSON.parse(JSON.stringify(s)));
    const [g, f, l, r] = n.envelopes;
    if (n.envelopes.length !== 4 || !g.step || g.points.map((p) => p[1]).join() !== 'euclid,sphere,nil' || f.points.map((p) => p[1]).join() !== '1,0' || typeof f.points[0][1] !== 'number' || l.on !== false || r.step) fail(`kept ${JSON.stringify(n.envelopes)}`);
    if (JSON.stringify(normalizeScene(JSON.parse(serializeScene(n)))) !== JSON.stringify(n)) fail('a scene with switch tracks does not survive save / load');
    const at = (tt) => sceneAt(n, tt, normalizeScene);
    if (at(0.5).world.geometry.type !== 'euclid' || at(3).world.geometry.type !== 'sphere' || at(4.5).world.geometry.type !== 'nil') fail('geometry read at the wrong time');
    if (at(0.5).world.geometry.flatAxes !== 1 || at(1.5).world.geometry.flatAxes !== 0) fail('flat axis read at the wrong time');
    if (at(3).world.geometry.radius !== 17.5) fail('the radius envelope must still run under a switch track');
    const list = worldEnvelopes(n);
    const k = [2.5, 2.9, 3.1].map((tt) => worldKey(list, tt));
    if (k[0] === k[1] || k[1] === k[2]) fail(`world keys ${k}`);
    // an older file (numeric envelopes only) reads as it did: no step field, the same numbers / 예전 파일은 그대로
    const old = withSource(defaultScene(), [2, 3, 1.5], { type: 'impulse' });
    old.envelopes = [{ path: 'world.shape.wallAbsorption', points: [[0, 0.2], [1, 0.4]] }];
    const o = normalizeScene(JSON.parse(JSON.stringify(old)));
    if (JSON.stringify(o.envelopes) !== JSON.stringify([{ path: 'world.shape.wallAbsorption', on: true, points: [[0, 0.2], [1, 0.4]] }])) fail(`older envelopes now read as ${JSON.stringify(o.envelopes)}`);
    if (normalizeScene(defaultScene()).envelopes.length !== 0) fail('default must have none');
    return 'staircase holds each value until the next point; bad values and empty tracks dropped, 0 / 1 kept as numbers; round trip stable; numbers and switches both in the world key; an older file unchanged';
  } },
  { group: 'envelope', name: 'switch tracks: a track that never changes changes nothing; one switch is the crossfade of the two worlds; a refused world names its time', run() {
    const len = 1.6;
    const sig = new Float32Array(Math.round(len * SR));
    let seed = 7;
    for (let i = 0; i < sig.length; i++) { seed = (seed * 16807) % 2147483647; sig[i] = (seed / 2147483647 - 0.5) * (i % 4800 < 400 ? 1 : 0.05); }
    const scene = (mod, env) => {
      const sc = defaultScene();
      sc.world.shape.maxOrder = 2; sc.render.irLength = 0.3;
      sc.signals = [makeSignal({ id: 'f', kind: 'file', file: { name: 'f' }, channels: 1, duration: len })];
      sc.sources = [makeSource({ id: 'a', signal: 'f', position: [2, 3.5, 1.5, 0, 0] })];
      if (mod) mod(sc);
      sc.envelopes = env || [];
      return normalizeScene(sc);
    };
    const R = (sc, y) => renderScene(sc, new Map([['f', { channels: [y] }]]));
    const diff = (a, b) => { let d = 0, p = 0; for (let ch = 0; ch < 2; ch++) for (let i = 0; i < Math.max(a[ch].length, b[ch].length); i++) { d = Math.max(d, Math.abs((a[ch][i] || 0) - (b[ch][i] || 0))); p = Math.max(p, Math.abs(b[ch][i] || 0)); } return d / p; };
    const plain = R(scene(), sig).channels;
    const same1 = diff(R(scene(null, [{ path: 'world.geometry.type', points: [[0, 'euclid']] }]), sig).channels, plain);
    const same2 = diff(R(scene(null, [{ path: 'world.shape.type', points: [[0, 'room'], [0.7, 'room']] }, { path: 'world.geometry.flatAxes', points: [[0, 0], [1, 0]] }]), sig).channels, plain);
    if (!(same1 < 1e-6) || !(same2 < 1e-6)) fail(`constant switch tracks change the sound: ${same1}, ${same2}`);
    // flat room until 0.8 s, then the 3-sphere: = room render of the signal × the first run's weight + S³ render × the second's / 방 → S³ 전환 = 두 세계의 교차 페이드
    const H = ENVELOPE_HOP, T = 0.8, jT = Math.round(T / H), jEnd = Math.ceil(len / H);
    const both = R(scene(null, [{ path: 'world.geometry.type', points: [[0, 'euclid'], [T, 'sphere']] }]), sig);
    const wA = runWeight(0, jT - 1, H), wB = runWeight(jT, jEnd, H);
    const a = R(scene(), sig.map((x, i) => x * wA(i / SR))).channels;
    const b = R(scene((sc) => { sc.world.geometry.type = 'sphere'; }), sig.map((x, i) => x * wB(i / SR))).channels;
    const sum = [0, 1].map((ch) => { const o = new Float32Array(Math.max(a[ch].length, b[ch].length)); for (const p of [a, b]) for (let i = 0; i < p[ch].length; i++) o[i] += p[ch][i]; return o; });
    const cross = diff(both.channels, sum);
    if (!(cross < 1e-6)) fail(`room → S³ vs the crossfade of the two renders: ${cross}`);
    if (both.stats.runs !== 2) fail(`expected 2 runs, got ${both.stats.runs}`);
    // a wall listener in a world that opens: the error says when / 벽 청자 + 열린 세계: 오류가 시각을 말함
    let msg = '';
    try { R(scene(null, [{ path: 'world.shape.type', points: [[0, 'room'], [0.5, 'free']] }, { path: 'listener.type', points: [[0, 'wall']] }]), sig); } catch (err) { msg = String(err.message); }
    if (!/t = 0\.50 s/.test(msg)) fail(`wall listener in open space: "${msg}"`);
    // free space → room with the source outside the room: rendered as it is, with a note / 방 밖의 음원: 그대로 렌더하고 알림
    const out = R(scene((sc) => { sc.world.shape.type = 'free'; sc.sources[0].position[0] = 9; }, [{ path: 'world.shape.type', points: [[0, 'free'], [0.6, 'room']] }]), sig);
    const note = out.stats.notes.find((x) => x.key === 'note.outside');
    if (!note || Math.abs(note.value - 0.6) > 1e-9) fail(`outside note ${JSON.stringify(out.stats.notes)}`);
    return `differences / peak: constant tracks ${same1.toExponential(1)}, ${same2.toExponential(1)}; room → S³ at 0.8 s vs crossfade ${cross.toExponential(1)}; error "${msg.slice(-12)}"; outside note at ${note.value} s`;
  } },
  // passthrough (engine/render.js) and pairs of sources (core/scene.js linkPairs) / 통과와 음원 쌍
  // reference: in flat space a room's direct sound is exactly the free-space render of the same source / 기준: 방의 직접음 = 같은 음원의 자유 공간 렌더
  { group: 'passthrough', name: 'passthrough: 0 changes nothing; a stereo pair at 1 in open space gives the file back; in a room 1 leaves the world minus its direct sound, 0.5 half of it', run() {
    const len = 0.5, n = Math.round(len * SR);
    let seed = 11;
    const noise = () => Float32Array.from({ length: n }, (_, i) => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * (i % 4800 < 600 ? 1 : 0.1); });
    const L = noise(), Rc = noise();
    const sigs = (l, r) => new Map([['f', { channels: r ? [l, r] : [l] }]]);
    const scene = ({ shape = 'room', pass = 0, env = [], pair = false, pos = [2, 3.5, 1.5, 0, 0], yaw = 0, ch = 0, mod } = {}) => {
      const sc = defaultScene();
      sc.world.shape.type = shape; sc.world.shape.maxOrder = 2; sc.render.irLength = 0.3; sc.listener.yaw = yaw;
      sc.signals = [makeSignal({ id: 'f', kind: 'file', file: { name: 'f' }, channels: pair ? 2 : 1, duration: len })];
      sc.sources = [makeSource({ id: 'a', signal: 'f', channel: pair ? 0 : ch, position: [...pos], passthrough: pass })];
      if (pair) sc.sources.push(makeSource({ id: 'b', signal: 'f', channel: 1, position: [pos[0] + 0.3, pos[1], pos[2], 0, 0], passthrough: 0, pair: { of: 'a', offset: [0.3, 0, 0, 0, 0] } }));
      if (mod) mod(sc);
      sc.envelopes = env;
      return normalizeScene(sc);
    };
    const R = (sc, l, r) => renderScene(sc, sigs(l, r)).channels;
    const add = (...xs) => [0, 1].map((c) => { const o = new Float32Array(Math.max(...xs.map(([k, a]) => a[c].length))); for (const [k, a] of xs) for (let i = 0; i < a[c].length; i++) o[i] += k * a[c][i]; return o; });
    const diff = (a, b) => { let d = 0, p = 0; for (let c = 0; c < 2; c++) for (let i = 0; i < Math.max(a[c].length, b[c].length); i++) { d = Math.max(d, Math.abs((a[c][i] || 0) - (b[c][i] || 0))); p = Math.max(p, Math.abs(b[c][i] || 0)); } return d / p; };
    const plain = R(scene(), L);
    const zero = Math.max(diff(R(scene({ pass: 0 }), L), plain), diff(R(scene({ env: [{ path: 'sources.@a.passthrough', points: [[0, 0], [len, 0]] }] }), L), plain));
    if (!(zero < 1e-9)) fail(`passthrough 0 changes the sound: ${zero}`);
    // stereo pair on the listener in open flat space, p = 1, the head turned: the file itself / 열린 평탄 공간, 청자 자리의 쌍, p = 1: 파일 그대로
    const file = [L, Rc];
    const back = diff(R(scene({ shape: 'free', pass: 1, pair: true, pos: [3.5, 1.5, 1.5, 0, 0], yaw: 40 }), L, Rc), file);
    if (!(back < 1e-9)) fail(`pair at 1 in open space vs the file: ${back}`);
    // a room at 1: the file on its own ear plus the room minus its direct sound (= minus the free-space render) / 방에서 1: 파일 + (방 − 직접음)
    const free = R(scene({ shape: 'free' }), L), fileL = [L, new Float32Array(n)];
    const one = diff(R(scene({ pass: 1 }), L), add([1, fileL], [1, plain], [-1, free]));
    const half = diff(R(scene({ pass: 0.5 }), L), add([0.5, fileL], [1, plain], [-0.5, free]));
    const mix = diff(R(scene({ pass: 1, ch: 'mix' }), L), add([1, [L, L]], [1, plain], [-1, free]));
    if (!(one < 1e-5) || !(half < 1e-5) || !(mix < 1e-5)) fail(`room at 1 / 0.5 / mix: ${one}, ${half}, ${mix}`);
    // a curve 1 → 0 under a world envelope (wall absorption): the file once, the direct sound carries (1 − p)·x / 세계 엔벨로프와 함께 1 → 0
    const pOf = (tt) => Math.min(1, Math.max(0, 1 - tt / len));
    const wEnv = { path: 'world.shape.wallAbsorption', points: [[0, 0.1], [len, 0.8]] };
    const curve = R(scene({ env: [{ path: 'sources.@a.passthrough', points: [[0, 1], [len, 0]] }, wEnv] }), L);
    const pL = L.map((v, i) => v * pOf(i / SR));
    const want = add([1, [pL, new Float32Array(n)]], [1, R(scene({ env: [wEnv] }), L)], [-1, R(scene({ shape: 'free' }), pL)]);
    const env = diff(curve, want);
    if (!(env < 1e-5)) fail(`curve 1 → 0 with a world envelope: ${env}`);
    return `differences / peak: p = 0 ${zero.toExponential(1)}; pair at 1 vs file ${back.toExponential(1)}; room at 1 ${one.toExponential(1)}, 0.5 ${half.toExponential(1)}, mix ${mix.toExponential(1)}; curve with world envelope ${env.toExponential(1)}`;
  } },
  { group: 'passthrough', name: 'passthrough on a moving source: at 1 the Doppler of the direct sound is gone and that of the reflections stays', run() {
    const len = 0.6, n = Math.round(len * SR);
    const x = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 700 * i) / SR) * Math.min(1, i / 480, (n - i) / 480));
    const scene = (shape, pass) => {
      const sc = defaultScene();
      sc.world.shape.type = shape; sc.world.shape.maxOrder = 1; sc.render.irLength = 0.3;
      sc.signals = [makeSignal({ id: 'f', kind: 'file', file: { name: 'f' }, channels: 1, duration: len })];
      sc.sources = [makeSource({ id: 'a', signal: 'f', channel: 0, position: [1, 4, 1.5, 0, 0], passthrough: pass, motion: { type: 'line', to: [6, 4, 1.5], duration: len, start: 0 } })];
      return normalizeScene(sc);
    };
    const R = (sc) => renderScene(sc, new Map([['f', { channels: [x] }]])).channels;
    const diff = (a, b) => { let d = 0, p = 0; for (let c = 0; c < 2; c++) for (let i = 0; i < Math.max(a[c].length, b[c].length); i++) { d = Math.max(d, Math.abs((a[c][i] || 0) - (b[c][i] || 0))); p = Math.max(p, Math.abs(b[c][i] || 0)); } return d / p; };
    const room = R(scene('room', 0)), free = R(scene('free', 0)), at1 = R(scene('room', 1));
    const want = [0, 1].map((c) => { const o = new Float32Array(Math.max(room[c].length, free[c].length, n)); for (let i = 0; i < room[c].length; i++) o[i] += room[c][i]; for (let i = 0; i < free[c].length; i++) o[i] -= free[c][i]; if (c === 0) for (let i = 0; i < n; i++) o[i] += x[i]; return o; });
    const d = diff(at1, want);
    if (!(d < 1e-4)) fail(`moving source at 1 vs file + room − free: ${d}`);
    return `difference / peak ${d.toExponential(1)} (direct path chosen again every trajectory segment)`;
  } },
  { group: 'passthrough', name: 'pairs: the follower keeps its offset under the leader\'s curves and motion, shares its passthrough, survives the file; bad links and older files', run() {
    const sc = defaultScene();
    sc.signals = [makeSignal({ id: 'f', kind: 'file', file: { name: 'f' }, channels: 2, duration: 2 })];
    sc.sources = [
      makeSource({ id: 'a', signal: 'f', channel: 0, position: [1, 2, 1, 0, 0], passthrough: 0.7, motion: { type: 'orbit', center: [3, 3], period: 2, start: 0 } }),
      makeSource({ id: 'b', signal: 'f', channel: 1, position: [9, 9, 9, 0, 0], passthrough: 0, pair: { of: 'a', offset: [0.3, 0, 0.1, 0.5, 0] }, motion: { type: 'line', to: [0, 0, 0], duration: 1, start: 0 } }),
      makeSource({ id: 'c', signal: 'f', channel: 0, position: [1, 1, 1, 0, 0], pair: { of: 'b', offset: [1, 0, 0, 0, 0] } }), // follows a follower: unlinked / 따라가는 음원을 따름: 끊김
      makeSource({ id: 'd', signal: 'f', channel: 0, position: [1, 1, 1, 0, 0], pair: { of: 'nobody', offset: [1, 0, 0, 0, 0] } }),
    ];
    sc.envelopes = [
      { path: 'sources.@a.position.2', points: [[0, 1], [2, 3]] },
      { path: 'sources.@a.passthrough', points: [[0, 1], [2, 0]] },
      { path: 'sources.@b.position.0', points: [[0, 5], [2, 6]] }, // a follower's own place: dropped / 따라가는 음원 자신의 위치: 버림
      { path: 'sources.@b.pair.offset.0', points: [[0, 0.3], [2, 0.9]] },
      { path: 'sources.@b.gainDb', points: [[0, 0], [2, -6]] },
    ];
    const s = normalizeScene(JSON.parse(JSON.stringify(sc)));
    const [a, b, c, d] = s.sources;
    if (!b.pair || c.pair || d.pair) fail(`links kept: b ${!!b.pair}, c ${!!c.pair}, d ${!!d.pair}`);
    if (b.position.join() !== '1.3,2,1.1,0.5,0' || b.motion.type !== 'fixed' || b.passthrough !== 0.7) fail(`follower not put at its leader: ${b.position} ${b.motion.type} ${b.passthrough}`);
    if (s.envelopes.map((e) => e.path).join() !== 'sources.@a.position.2,sources.@a.passthrough,sources.@b.pair.offset.0,sources.@b.gainDb') fail(`envelopes kept: ${s.envelopes.map((e) => e.path)}`);
    const pa = makeSourcePositionAt(s, a, sourcePositionAt), pb = makeSourcePositionAt(s, b, sourcePositionAt);
    const A = new Float64Array(5), B = new Float64Array(5);
    let worst = 0;
    for (const tt of [0, 0.37, 1, 1.5, 2]) {
      pa(tt, A); pb(tt, B);
      const off = [0.3 + 0.3 * tt, 0, 0.1, 0.5, 0];
      for (let k = 0; k < 5; k++) worst = Math.max(worst, Math.abs(B[k] - A[k] - off[k]));
    }
    if (!(worst < 1e-12)) fail(`offset not kept: ${worst}`);
    if (!sourceMoves(s, b)) fail('a follower of a moving leader must move');
    const pt = [sourcePassthrough(s, a), sourcePassthrough(s, b)].map((q) => q.at(1.5));
    if (Math.abs(pt[0] - 0.25) > 1e-12 || pt[1] !== pt[0]) fail(`shared passthrough ${pt}`);
    if (JSON.stringify(normalizeScene(JSON.parse(serializeScene(s)))) !== JSON.stringify(s)) fail('a scene with a pair does not survive save / load');
    // an older file: sources get passthrough 0 and no pair, nothing else changes / 예전 파일: 통과 0, 쌍 없음
    const old = JSON.parse(serializeScene(normalizeScene(defaultScene())));
    old.sources = [{ id: 'z', name: 'z', signal: null, channel: 'mix', gainDb: -3, position: [1, 2, 3, 0, 0], motion: { type: 'fixed' } }];
    const o = normalizeScene(old).sources[0];
    if (o.passthrough !== 0 || 'pair' in o || o.gainDb !== -3) fail(`older source now ${JSON.stringify(o)}`);
    return `follower = leader + offset within ${worst.toExponential(1)} over an orbit with z and offset curves; c (follows a follower) and d (missing leader) unlinked; its own position curve dropped; passthrough shared (${pt[0]}); round trip stable; older source unchanged`;
  } },
  // output stage (dsp/output.js, dsp/loudness.js, ui/outputbus.js) — the same checks as Flexatone's, plus the offline pass
  // 출력 단계 — Flexatone과 같은 점검에 오프라인 통과 점검을 더함
  { group: 'output', name: 'fader tapers A / B, meter mapping, modes, clamps', run() {
    const A = createDbTaper({ dbMin: -60, mode: 'linear' });
    if (A.normToAmp(0) !== 0) fail('A: x = 0 must be silence');
    near(A.normToAmp(1), 1, 1e-12, 'A: x = 1 → 0 dB');
    near(A.normToDb(0.5), -30, 1e-9, 'A: linear dB');
    near(A.ampToNorm(A.normToAmp(0.37)), 0.37, 1e-9, 'A: round trip');
    const B = createDbTaper({ dbMin: -60, mode: 'daw', knee: 0.15 });
    near(B.normToAmp(0.15), B.eps, 1e-12, 'B: knee amplitude = ε');
    near(B.normToAmp(0.075), B.eps / 2, 1e-12, 'B: linear below the knee');
    near(B.normToDb(0.15 + 0.85 / 2), -30, 1e-9, 'B: dB linear above the knee');
    for (const x of [0.03, 0.1, 0.2, 0.6, 0.99]) near(B.ampToNorm(B.normToAmp(x)), x, 1e-9, `B: round trip ${x}`);
    for (let x = 0.001, prev = 0; x <= 1; x += 0.001) { const v = B.normToAmp(x); if (v < prev) fail(`B not monotonic at ${x}`); prev = v; }
    if (A.meterTicks(15).map((k) => k.x.toFixed(2)).join() !== '0.00,0.25,0.50,0.75,1.00') fail('meter ticks not equally spaced');
    near(A.meterNorm(Math.pow(10, -45 / 20)), 0.25, 1e-9, 'meter −45 dB');
    const d = createDefaultOutputConfig();
    near(faderAmp(d), 1, 1e-12, 'default fader = unity');
    if (!outputIsNeutral(d)) fail('the default output stage must leave the sound alone');
    near(faderDb({ ...d, faderNorm: faderNormForDb(d, -18) }), -18, 1e-9, 'typed dB → fader');
    near(outputAmpFor({ ...d, mode: 'amp', ampLevel: 0.25 }), 0.25, 1e-12, 'amp mode = linear amplitude');
    near(outputAmpFor({ ...d, mode: 'sone' }, -6), Math.pow(10, -6 / 20), 1e-12, 'sone mode uses the lock gain');
    if (normalizeOutputConfig({ mode: 'amp', ampLevel: 3 }).ampLevel !== 1) fail('amp must clamp to 1');
    if (normalizeOutputConfig({ mode: 'x', dbMin: -500 }).mode !== 'db' || normalizeOutputConfig({ dbMin: -500 }).dbMin !== -120) fail('mode / dbMin clamps');
    return 'A: −30 dB at half travel; B: continuous at the knee (ε), monotonic, round trips; meter ticks every 15 dB equally spaced; −18 dB typed → −18 dB; default = unity';
  } },
  { group: 'output', name: 'loudness: 1 kHz at 40 dB SPL ≈ 1 sone, +10 dB ≈ ×2, masking, silence; Loudness Lock converges', run() {
    const an = new LoudnessAnalyzer(SR, { fullScaleDbSpl: 90 });
    const buf = new Float32Array(128);
    let n = 0;
    const feed = (freq, dbSpl, blocks = 120) => {
      const amp = Math.pow(10, (dbSpl - 90) / 20);
      for (let b = 0; b < blocks; b++) { for (let i = 0; i < 128; i++, n++) buf[i] = amp * Math.sin((2 * Math.PI * freq * n) / SR); an.push(buf, null, 128); }
      return an.totalSone;
    };
    const refs = [an.ring, an.re, an.im, an.bandI, an.excI, an.specific];
    const s40 = feed(1000, 40);
    near(s40, 1, 0.15, '1 kHz @ 40 dB SPL (sone)');
    const s50 = feed(1000, 50);
    if (!(s50 / s40 > 1.7 && s50 / s40 < 2.6)) fail(`+10 dB gave ×${(s50 / s40).toFixed(2)}, expected about ×2`);
    const s100 = feed(100, 40);
    if (!(s100 < s40)) fail('100 Hz must be quieter than 1 kHz at the same SPL');
    const s3k = feed(3300, 40);
    if (!(s3k > s40)) fail('3.3 kHz (ear-canal resonance) must be louder');
    feed(1000, 80);
    if (!(an.maskDb[11] > an.maskDb[5])) fail('upward masking must spread further at 80 dB');
    if (!refs.every((r, i) => r === [an.ring, an.re, an.im, an.bandI, an.excI, an.specific][i])) fail('buffers reallocated');
    an.pushSilence(4096);
    if (!(an.totalSone < 1e-3)) fail('silence must give 0 sone');
    const pkt = new Float32Array(an.packetSize);
    an.writePacket(pkt);
    if (pkt.length !== 101) fail(`packet size ${pkt.length}`);
    const cfg = { ...createDefaultOutputConfig(), mode: 'sone', soneTarget: 4 };
    let db = 0;
    for (let k = 0; k < 200; k++) db = loudnessLockStep(db, 8 * Math.pow(10, (LOCK_ALPHA / 10) * db), cfg);
    near(8 * Math.pow(10, (LOCK_ALPHA / 10) * db), 4, 0.05, 'lock reaches the target (sone)');
    if (loudnessLockStep(-3, 0, cfg) !== -3) fail('silence must hold the lock gain');
    const src = buildLoudnessWorkletSource();
    if (LoudnessAnalyzer.toString().includes('import') || !src.includes('registerProcessor')) fail('worklet source not self-contained');
    return `1 kHz: ${s40.toFixed(3)} sone at 40 dB, ×${(s50 / s40).toFixed(2)} at 50 dB; 100 Hz ${s100.toFixed(2)}, 3.3 kHz ${s3k.toFixed(2)}; lock gain ${db.toFixed(2)} dB`;
  } },
  { group: 'output', name: 'EQ: clamps, flat when off, drawn curve = BiquadFilterNode response', run() {
    const d = normalizeOutputEq(null);
    if (d.on || eqIsActive({ ...d, on: true })) fail('EQ must be off and flat by default');
    const c = normalizeOutputEq({ on: true, low: { f: 5, g: 99 }, mid: { q: -1 }, highCut: { on: true, f: 1e6 } });
    if (c.low.f !== 20 || c.low.g !== 18 || c.mid.q < 0.3 || c.highCut.f !== 20000) fail('EQ clamps');
    for (const b of eqBiquads({ ...d, on: true }, SR)) near(biquadMagDb(biquadCoefs(b, SR), 1000, SR), 0, 1e-9, `${b.key} flat`);
    near(eqResponseDb({ on: true, lowCut: { on: true, f: 80 } }, [80], SR)[0], -3.01, 0.05, 'low cut at its frequency (dB)');
    near(eqResponseDb({ on: true, highCut: { on: true, f: 15000 } }, [15000], SR)[0], -3.01, 0.05, 'high cut at its frequency (dB)');
    near(eqResponseDb({ on: true, mid: { f: 1000, g: -6, q: 2 } }, [1000], SR)[0], -6, 1e-6, 'peak gain at its frequency (dB)');
    const eq = { on: true, lowCut: { on: true, f: 80 }, low: { f: 150, g: 4 }, mid: { f: 1200, g: -6, q: 2 }, high: { f: 6000, g: 3 }, highCut: { on: true, f: 15000 } };
    const freqs = [30, 80, 150, 500, 1200, 3000, 6000, 12000, 15000, 20000];
    const r = eqResponseDb(eq, freqs, SR);
    const ctx = new OfflineAudioContext(1, 128, SR);
    const f32 = new Float32Array(freqs), mag = new Float32Array(freqs.length), ph = new Float32Array(freqs.length), tot = new Float32Array(freqs.length);
    for (const b of eqBiquads(eq, SR)) {
      const node = ctx.createBiquadFilter();
      node.type = b.type; node.frequency.value = b.frequency; node.Q.value = b.Q; node.gain.value = b.gain;
      node.getFrequencyResponse(f32, mag, ph);
      for (let i = 0; i < freqs.length; i++) tot[i] += 20 * Math.log10(Math.max(1e-15, mag[i]));
    }
    let worst = 0;
    for (let i = 0; i < freqs.length; i++) { near(r[i], tot[i], 0.05, `matches BiquadFilterNode at ${freqs[i]} Hz`); worst = Math.max(worst, Math.abs(r[i] - tot[i])); }
    return `cuts −3.01 dB at their frequency, peak −6 dB; largest difference from BiquadFilterNode over 10 frequencies ${worst.toExponential(2)} dB`;
  } },
  { group: 'output', name: 'offline output pass: neutral leaves the sound bit for bit, fader scales, limiter holds the ceiling', async run() {
    const n = SR / 2;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 2 * Math.sin((2 * Math.PI * 440 * i) / SR); // +6 dBFS sine / +6 dBFS 사인
    const d = createDefaultOutputConfig();
    const same = await renderThroughOutput([x, x], SR, d);
    let diff = 0;
    for (let i = 0; i < n; i++) diff = Math.max(diff, Math.abs(same[0][i] - x[i]), Math.abs(same[1][i] - x[i]));
    if (diff !== 0) fail(`neutral stage changed the sound by ${diff}`);
    const half = await renderThroughOutput([x], SR, { ...d, faderNorm: faderNormForDb(d, -6) });
    near(half[0][1000] / x[1000], Math.pow(10, -6 / 20), 1e-6, 'fader −6 dB (gain)');
    const lim = await renderThroughOutput([x, x], SR, { ...d, limiter: true, limiterCeilDb: -1 });
    let peak = 0;
    for (let i = SR / 10; i < n; i++) peak = Math.max(peak, Math.abs(lim[0][i]));
    const ceil = Math.pow(10, -1 / 20);
    if (!(peak <= ceil * 1.02)) fail(`limited peak ${dB(peak).toFixed(2)} dBFS above the −1 dBFS ceiling`);
    if (!(peak > ceil * 0.7)) fail(`limited peak ${dB(peak).toFixed(2)} dBFS, far below the ceiling`);
    return `neutral: identical; −6 dB fader: ×${(half[0][1000] / x[1000]).toFixed(4)}; +6 dBFS sine limited at −1 dBFS ceiling → peak ${dB(peak).toFixed(2)} dBFS`;
  } },
  { group: 'preview', name: 'long preview: head + continuation chunks (no fades) add up to one render of the whole window', run() {
    // the Worker's continuation (engine/worker.js): head through previewScene with fade off, then chunks of the frozen
    // scene rendered with fade off and overlap-added at their offset / 앞부분 + 이어 계산 조각의 합 = 통째 렌더
    const sc = defaultScene();
    const n = 4 * SR;
    const x = new Float32Array(n);
    let seed = 7;
    for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; x[i] = seed / 2147483647 - 0.5; }
    const sig = makeSignal({ name: 'noise.wav', kind: 'file', file: { name: 'noise.wav' }, channels: 1, duration: 4 });
    sc.signals = [sig];
    sc.sources = [makeSource({ signal: sig.id, position: [2, 3.5, 1.5, 0, 0] })];
    const signals = new Map([[sig.id, { channels: [x] }]]);
    const t0 = 0.5, head = 1, total = 3, chunk = 0.7;
    const whole = renderScene(sc, signals, { window: [t0, t0 + total], fade: false, ctx: prepare(sc, { maxPaths: 200000 }) }).channels;
    const sum = [new Float32Array(whole[0].length + SR), new Float32Array(whole[0].length + SR)];
    const add = (chs, off) => { for (let c = 0; c < 2; c++) for (let i = 0; i < chs[c].length && off + i < sum[c].length; i++) sum[c][off + i] += chs[c][i]; };
    add(previewScene(sc, signals, { mode: 'scene', t0, length: head, fade: false }).audio, 0);
    const frozen = sceneAt(sc, t0 + head, normalizeScene, 'all');
    const ctx = prepare(frozen, { maxPaths: 200000 });
    let pieces = 1;
    for (let t = t0 + head; t < t0 + total - 1e-9; t = Math.min(t0 + total, t + chunk)) {
      add(renderScene(frozen, signals, { window: [t, Math.min(t0 + total, t + chunk)], fade: false, ctx }).channels, Math.round((t - t0) * SR));
      pieces++;
    }
    let peak = 0, diff = 0;
    for (let c = 0; c < 2; c++) for (let i = 0; i < whole[c].length; i++) { peak = Math.max(peak, Math.abs(whole[c][i])); diff = Math.max(diff, Math.abs(whole[c][i] - sum[c][i])); }
    if (!(peak > 0)) fail('silent render');
    if (!(diff <= 1e-5 * peak)) fail(`largest difference ${dB(diff / peak).toFixed(1)} dB below the peak`);
    return `${pieces} pieces vs one render of ${total} s: largest difference ${diff === 0 ? '0' : `${dB(diff / peak).toFixed(1)} dB`} re peak`;
  } },
];
