/**
 * Microphony — ui/outputbus.js
 * The output stage every sound passes on its way to the speakers (Web Audio, main thread).
 * 스피커로 가는 모든 소리가 지나는 출력 단계 (Web Audio, 메인 스레드).
 *
 * Copied from Flexatone js/audio/output-bus.js (v0.171.0, 2026-12-10) and fitted to Microphony: the settings are a
 * preference of this browser (localStorage 'microphony.output'), not part of the scene file; there is no video feed.
 * Flexatone js/audio/output-bus.js에서 복사해 맞춤: 설정은 장면이 아니라 이 브라우저의 설정.
 *
 *   play() (ui/audio.js) → input = fader GainNode
 *     fader.gain ← setTargetAtTime(A, t, τ = smoothMs)  (one-pole: no zipper noise)
 *     fader → EQ (5 biquads + bypass) → limiter (compressor → 2× oversampled clamp, or bypass) → destination
 *     limiter out → [AudioWorklet 'mph-loudness' (Blob of dsp/loudness.js)] → silent sink   (analysis tap)
 *     limiter out → AnalyserNode (live spectrum behind the EQ curve)
 *   Loudness Lock (mode 'sone') steers the fader from the analyzer, ~30 steps a second.
 *   renderThroughOutput(): the same stage in an OfflineAudioContext (static gain), so an exported file = what is heard.
 */

import { LoudnessAnalyzer, decodeLoudnessPacket } from '../dsp/loudness.js';
import { ampDb, eqBiquads, loudnessLockStep, normalizeOutputConfig, outputAmpFor } from '../dsp/output.js';

export const LOUDNESS_PROCESSOR = 'mph-loudness';
export const METER_FPS = 30;
const LS_KEY = 'microphony.output';

let config = normalizeOutputConfig(null);
try { config = normalizeOutputConfig(JSON.parse(localStorage.getItem(LS_KEY) || 'null')); } catch { /* storage unavailable / 저장소 없음 */ }

let bus = null; // { ctx, fader, eq, limiter, out, meter, sink, tap, status, connected }
let lockDb = 0;
let lastMode = null;
let lastStaticAmp = 1; // gain of the last amp / dB setting (Sone Lock starts from it) / 락 시작 게인
let latest = null;
const frameListeners = new Set();
const configListeners = new Set();

/** The current output settings (normalised). / 현재 출력 설정 */
export const getOutputConfig = () => config;

/** Change some settings, keep them in this browser and push them to the audio graph. / 설정 변경·보관·반영 */
export function setOutputConfig(patch) {
  config = normalizeOutputConfig({ ...config, ...patch });
  try { localStorage.setItem(LS_KEY, JSON.stringify(config)); } catch { /* session only / 이번 세션만 */ }
  applyOutputConfig();
  for (const fn of configListeners) fn(config);
}
export function onOutputConfig(fn) { configListeners.add(fn); return () => configListeners.delete(fn); }

/** Source of the AudioWorklet module: the self-contained analyzer class + a thin processor. / 워클릿 소스 (Blob) */
export function buildLoudnessWorkletSource() {
  return `${LoudnessAnalyzer.toString()}
class MphLoudnessProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.an = new LoudnessAnalyzer(sampleRate, o);
    this.packet = new Float32Array(this.an.packetSize);
    this.postEvery = Math.max(1, Math.round(sampleRate / (o.fps || ${METER_FPS}) / 128));
    this.blocks = 0;
    this.port.onmessage = (e) => { const d = e.data; if (d && d.type === 'calib') this.an.setCalibration(d.fullScaleDbSpl); };
  }
  process(inputs) {
    const inp = inputs[0];
    if (inp && inp.length) this.an.push(inp[0], inp.length > 1 ? inp[1] : null, inp[0].length);
    else this.an.pushSilence(128);
    if (++this.blocks >= this.postEvery) {
      this.blocks = 0;
      this.an.writePacket(this.packet);
      this.port.postMessage(this.packet);
    }
    return true;
  }
}
registerProcessor('${LOUDNESS_PROCESSOR}', MphLoudnessProcessor);
`;
}

/** Current linear gain of the output stage (fader or Loudness Lock). / 현재 출력 게인 */
export const currentOutputAmp = (cfg = config) => outputAmpFor(cfg, lockDb);
/** Loudness Lock gain in dB (runtime only). / 라우드니스 락 게인 */
export const getLockDb = () => lockDb;
/** 'idle' (no audio yet) | 'off' | 'loading' | 'ready' | 'unsupported' | 'error'. */
export function getLoudnessStatus() {
  if (!bus) return 'idle';
  if (!config.analyzer) return 'off';
  return bus.status;
}
/** Latest decoded analyzer frame or null. / 최신 분석 프레임 */
export const getLoudnessFrame = () => latest;
/** Subscribe to analyzer frames (~30/s). / 분석 프레임 구독 */
export function onLoudnessFrame(fn) { frameListeners.add(fn); return () => frameListeners.delete(fn); }

function handlePacket(data) {
  if (!config.analyzer) { latest = null; return; }
  latest = decodeLoudnessPacket(data);
  if (config.mode === 'sone' && bus) {
    lockDb = loudnessLockStep(lockDb, latest.totalSone, config);
    setFaderGain(0.05);
  }
  for (const fn of frameListeners) { try { fn(latest); } catch (e) { console.error(e); } }
}

function setFaderGain(tauSec) {
  if (!bus) return;
  const now = bus.ctx.currentTime;
  const p = bus.fader.gain;
  p.cancelScheduledValues(now);
  p.setValueAtTime(p.value, now);
  p.setTargetAtTime(currentOutputAmp(), now, tauSec);
}

async function loadAnalyzer(ctx) {
  if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') { bus.status = 'unsupported'; return; }
  bus.status = 'loading';
  const url = URL.createObjectURL(new Blob([buildLoudnessWorkletSource()], { type: 'text/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
    const meter = new AudioWorkletNode(ctx, LOUDNESS_PROCESSOR, {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit',
      processorOptions: { fullScaleDbSpl: config.fullScaleDbSpl, fps: METER_FPS },
    });
    meter.port.onmessage = (e) => handlePacket(e.data);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    meter.connect(sink);
    sink.connect(ctx.destination);
    bus.meter = meter;
    bus.sink = sink;
    bus.status = 'ready';
    applyOutputConfig();
  } catch (e) {
    console.error('[outputbus] loudness worklet failed', e);
    bus.status = 'error';
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Limiter: bypass path + (compressor → hard ceiling clamp) path, switched by two gains. The compressor (ratio 20,
 * knee 0, 2 ms attack, 120 ms release) brings peaks down smoothly; the 2×-oversampled clamp guarantees the ceiling.
 * 리미터: 바이패스 + (컴프레서 → 하드 천장). 컴프레서가 부드럽게 줄이고 클램프가 천장을 보장.
 */
export function createLimiterSection(ctx, cfg = config) {
  const input = ctx.createGain(), output = ctx.createGain(), bypass = ctx.createGain(), lim = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.knee.value = 0; comp.ratio.value = 20; comp.attack.value = 0.002; comp.release.value = 0.12;
  const clampNode = ctx.createWaveShaper();
  clampNode.oversample = '2x';
  input.connect(bypass).connect(output);
  input.connect(comp).connect(clampNode).connect(lim).connect(output);
  let lastCeil = null;
  const set = (on, ceilDb, glide = true) => {
    const t = ctx.currentTime;
    if (glide) { bypass.gain.setTargetAtTime(on ? 0 : 1, t, 0.005); lim.gain.setTargetAtTime(on ? 1 : 0, t, 0.005); } else { bypass.gain.value = on ? 0 : 1; lim.gain.value = on ? 1 : 0; }
    if (ceilDb !== lastCeil) {
      lastCeil = ceilDb;
      const c = Math.pow(10, ceilDb / 20);
      const N = 2049;
      const curve = new Float32Array(N);
      for (let i = 0; i < N; i++) curve[i] = Math.max(-c, Math.min(c, (i / (N - 1)) * 2 - 1));
      clampNode.curve = curve;
      comp.threshold.value = ceilDb - 1.5;
    }
  };
  const c = normalizeOutputConfig(cfg);
  set(c.limiter, c.limiterCeilDb, false);
  return { input, output, comp, set };
}

/** EQ: five biquads in series (bands that are off are exact pass-throughs) + bypass; changes glide (τ 15 ms). / EQ */
export function createEqSection(ctx, cfg = config) {
  const input = ctx.createGain(), output = ctx.createGain(), bypass = ctx.createGain(), wet = ctx.createGain();
  const filters = eqBiquads(null, ctx.sampleRate).map((b) => { const f = ctx.createBiquadFilter(); f.type = b.type; return f; });
  input.connect(bypass).connect(output);
  let node = input;
  for (const f of filters) node = node.connect(f);
  node.connect(wet).connect(output);
  const set = (eq, glide = true) => {
    const t = ctx.currentTime;
    const on = !!eq?.on;
    const put = (p, v) => { if (glide) p.setTargetAtTime(v, t, 0.015); else p.value = v; };
    put(bypass.gain, on ? 0 : 1);
    put(wet.gain, on ? 1 : 0);
    eqBiquads(eq, ctx.sampleRate).forEach((b, i) => { put(filters[i].frequency, b.frequency); put(filters[i].Q, b.Q); put(filters[i].gain, b.gain); });
  };
  set(normalizeOutputConfig(cfg).eq, false);
  return { input, output, filters, set };
}

/** Current gain reduction of the live limiter in dB (≤ 0), 0 when off. / 현재 리미터 게인 감소 */
export function getLimiterReductionDb() {
  if (!bus?.limiter || !config.limiter) return 0;
  return Math.min(0, bus.limiter.comp.reduction);
}

/** Build the stage on the live context (once). Returns the node players connect to. / 실시간 출력 단계 생성 */
export function attachOutputBus(ctx) {
  if (bus?.ctx === ctx) return bus.fader;
  const fader = ctx.createGain();
  fader.gain.value = currentOutputAmp();
  const eq = createEqSection(ctx);
  const limiter = createLimiterSection(ctx);
  fader.connect(eq.input);
  eq.output.connect(limiter.input);
  limiter.output.connect(ctx.destination);
  bus = { ctx, fader, eq, limiter, out: limiter.output, meter: null, sink: null, tap: null, status: 'loading', connected: false };
  latest = null;
  loadAnalyzer(ctx);
  return fader;
}

/** Analyser on the post-limiter output (what the speakers get), made on first use. / 마스터 출력 분석기 */
export function getMasterTap() {
  if (!bus) return null;
  if (!bus.tap) {
    bus.tap = bus.ctx.createAnalyser();
    bus.tap.fftSize = 4096;
    bus.tap.smoothingTimeConstant = 0.72;
    bus.out.connect(bus.tap);
  }
  return bus.tap;
}

/** Push the settings to the live graph: fader target, EQ, limiter, analyzer on / off, calibration. / 설정 반영 */
export function applyOutputConfig() {
  const c = config;
  if (c.mode !== 'sone') lastStaticAmp = outputAmpFor(c);
  if (c.mode !== lastMode) {
    if (c.mode === 'sone') { const d = ampDb(lastStaticAmp); lockDb = Number.isFinite(d) ? Math.max(d, c.dbMin) : c.dbMin; } // lock starts from what was heard / 직전 게인에서 시작
    lastMode = c.mode;
  }
  if (!bus) return;
  setFaderGain(c.smoothMs / 1000);
  bus.eq.set(c.eq);
  bus.limiter.set(c.limiter, c.limiterCeilDb);
  if (bus.meter) {
    if (c.analyzer && !bus.connected) { bus.out.connect(bus.meter); bus.connected = true; }
    else if (!c.analyzer && bus.connected) { try { bus.out.disconnect(bus.meter); } catch { /* already / 이미 끊김 */ } bus.connected = false; latest = null; }
    bus.meter.port.postMessage({ type: 'calib', fullScaleDbSpl: c.fullScaleDbSpl });
  }
}

/**
 * Pass [L, R] through the output stage offline (static gain = the gain heard now, same EQ and limiter).
 * Resolves to new Float32Arrays of the same length. With the limiter on, the browser's compressor delays the sound by its
 * look-ahead (about 6 ms in Chrome) and the last few ms are cut. / 리미터가 켜지면 압축기의 미리보기(약 6 ms)만큼 늦어지고 끝이 잘림.
 * 출력 단계를 오프라인으로 통과 (지금 들리는 게인, 같은 EQ·리미터)
 */
export async function renderThroughOutput(channels, sampleRate, cfg = config) {
  const OAC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const n = channels[0].length, k = channels.length;
  const ctx = new OAC(k, n, sampleRate);
  const buf = ctx.createBuffer(k, n, sampleRate);
  channels.forEach((ch, i) => buf.copyToChannel(ch, i));
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  g.gain.value = outputAmpFor(cfg, lockDb);
  const eq = createEqSection(ctx, cfg);
  const lim = createLimiterSection(ctx, cfg);
  src.connect(g).connect(eq.input);
  eq.output.connect(lim.input);
  lim.output.connect(ctx.destination);
  src.start();
  const out = await ctx.startRendering();
  return channels.map((_, i) => out.getChannelData(i).slice());
}
