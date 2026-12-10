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
import { defaultScene, makeSignal, makeSource, normalizeScene, serializeScene } from '../core/scene.js';
import { convolve, convolveMulti, magnitudeSpectrum } from '../dsp/fft.js';
import { bandKernels } from '../dsp/kernels.js';
import { makeBuiltin } from '../dsp/signals.js';
import { distance } from '../engine/geometry.js';
import { prepare, previewScene, renderScene, sourceIR } from '../engine/render.js';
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
import { sightProvider } from '../ui/inside.js';
import { outsideMap } from '../ui/outside.js';
import { timelineModel } from '../ui/timeline.js';
import { brightness, flashShell, laserPath, makeTracer } from '../ui/light.js';
import { VIEWS, frameSphere, makeCamera, makeProjector, rayAxis, rayPlane } from '../ui/camera.js';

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
];
