/**
 * Microphony — ui/output.js
 * The output strip under the top bar (Flexatone's "Loudness Manager"), with its band view and EQ panel below it.
 * 상단 바 아래의 출력 스트립 (Flexatone의 "라우드니스 매니저"), 그 아래 대역 뷰와 EQ 패널.
 *
 * Copied from Flexatone js/ui/output-panel.js (v0.171.0, 2026-12-10), restyled for styles.css (no Tailwind):
 *   [title] [Amp | dB | Sone Lock] [fader ──●──] [−6.0 dB] [Taper A|B] [dB min] [τ ms]
 *   [Peak/RMS meter] [Loudness 3.2 sone · 56.8 phon] [Analyzer] [Bands ▾] [EQ ON|OFF ▾] [Ceiling] [GR] [Limiter]
 *   Bands: 24 Bark bars (specific loudness) + excitation line + dashed masking threshold + Total Sone history.
 *   EQ: response curve 20 Hz – 20 kHz / ±18 dB over the live spectrum, five draggable band handles
 *   (wheel on Mid = Q, double-click = reset band) + number boxes.
 * Double-click the strip (not a control) folds it to the title and the meter.
 */

import { t } from '../core/i18n.js';
import { EQ_BAND_KEYS, ampDb, createDbTaper, eqResponseDb, faderDb, faderNormForDb, formatDb, normalizeOutputConfig, soneToPhon } from '../dsp/output.js';
import { getLimiterReductionDb, getLockDb, getLoudnessFrame, getLoudnessStatus, getMasterTap, getOutputConfig, onLoudnessFrame, onOutputConfig, setOutputConfig } from './outputbus.js';

const BAND_EDGES = [0, 100, 200, 300, 400, 510, 630, 770, 920, 1080, 1270, 1480, 1720, 2000, 2320, 2700, 3150, 3700, 4400, 5300, 6400, 7700, 9500, 12000, 15500];
const HISTORY = 240; // ~8 s at 30 fps
const FOLD_KEY = 'microphony.output.folded';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Sone target slider: log scale 0.1 … 200 sone / 목표 Sone 슬라이더 (로그)
const TARGET_MIN = 0.1, TARGET_MAX = 200, TARGET_DEFAULT = 8;
const targetToNorm = (s) => Math.log(clamp(s, TARGET_MIN, TARGET_MAX) / TARGET_MIN) / Math.log(TARGET_MAX / TARGET_MIN);
const normToTarget = (n) => TARGET_MIN * Math.pow(TARGET_MAX / TARGET_MIN, clamp(n, 0, 1));
const roundTarget = (s) => Math.round(s * 100) / 100;

// EQ view / EQ 보기
const EQ_F_MIN = 20, EQ_F_MAX = 20000, EQ_DB = 18, EQ_N = 240;
const eqFreqs = new Float32Array(EQ_N).map((_, i) => EQ_F_MIN * Math.pow(EQ_F_MAX / EQ_F_MIN, i / (EQ_N - 1)));
const eqCurve = new Float32Array(EQ_N);
const EQ_COLORS = { lowCut: '#94a3b8', low: '#f59e0b', mid: '#2dd4bf', high: '#a78bfa', highCut: '#94a3b8' };
const isCut = (k) => k === 'lowCut' || k === 'highCut';
const fToX = (f, w) => (Math.log(f / EQ_F_MIN) / Math.log(EQ_F_MAX / EQ_F_MIN)) * w;
const xToF = (x, w) => EQ_F_MIN * Math.pow(EQ_F_MAX / EQ_F_MIN, clamp(x / w, 0, 1));
const dbToY = (db, h) => h / 2 - (clamp(db, -EQ_DB - 6, EQ_DB + 6) / EQ_DB) * (h / 2 - 8);
const yToDb = (y, h) => -((y - h / 2) / (h / 2 - 8)) * EQ_DB;
const fmtHz = (f) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 1 : 2)}k` : `${Math.round(f)}`);
const bandPoint = (e, k) => ({ f: e[k].f, db: isCut(k) ? 0 : e[k].g });

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid) e.append(kid);
  return e;
}
/** Write a value into an input unless the user is typing in it. / 입력 중이 아니면 값 반영 */
function sync(input, value) {
  if (document.activeElement === input) return;
  const s = String(value);
  if (input.value !== s) input.value = s;
}
function sizeCanvas(cv) {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const w = Math.max(10, cv.clientWidth), h = Math.max(10, cv.clientHeight);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h };
}

/**
 * Build the strip and its panels. `onResize` is called when the strip folds or a panel opens, so the monitor can
 * fit its canvases again. Returns { strip, panels, relabel } — relabel() after a language change.
 * 스트립과 패널을 만듦. 접히거나 패널이 열리면 onResize 호출. relabel()은 언어가 바뀐 뒤.
 */
export function createOutputStrip({ onResize } = {}) {
  const cfg = getOutputConfig;
  const set = (patch) => setOutputConfig(patch);
  const setEq = (patch) => {
    const e = cfg().eq, next = { ...e };
    for (const [k, v] of Object.entries(patch)) next[k] = v && typeof v === 'object' ? { ...e[k], ...v } : v;
    set({ eq: next });
  };
  let expanded = false, eqOpen = false, frameDirty = true, peakHold = 0, peakHoldT = 0;
  let spec = null, eqDrag = null, eqHover = null;
  const soneHist = new Float32Array(HISTORY);
  let histPos = 0;

  const u = {};
  const seg = (onclick) => el('button', { type: 'button', class: 'seg', onclick });
  const numBox = (min, max, step, onChange) => el('input', { type: 'number', min, max, step, class: 'out-num', onchange: (e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(v); } });
  const lbl = () => el('span', { class: 'muted' });

  u.title = el('strong', { class: 'out-title' });
  u.modeAmp = seg(() => set({ mode: 'amp' }));
  u.modeDb = seg(() => set({ mode: 'db' }));
  u.modeSone = seg(() => set({ mode: 'sone' }));
  u.fader = el('input', { type: 'range', min: 0, max: 1, step: 0.001, class: 'out-fader' });
  u.fader.addEventListener('input', () => {
    const m = cfg().mode, v = Number(u.fader.value);
    set(m === 'amp' ? { ampLevel: v } : m === 'sone' ? { soneTarget: roundTarget(normToTarget(v)) } : { faderNorm: v });
  });
  u.fader.addEventListener('dblclick', () => {
    const m = cfg().mode;
    set(m === 'amp' ? { ampLevel: 1 } : m === 'sone' ? { soneTarget: TARGET_DEFAULT } : { faderNorm: faderNormForDb(cfg(), 0) });
  });
  u.dbIn = el('input', { type: 'number', class: 'out-num wide', step: 0.1 });
  u.dbIn.addEventListener('change', () => {
    const v = u.dbIn.value.trim(), m = cfg().mode;
    if (m === 'amp') set({ ampLevel: v === '' ? 0 : clamp(Number(v) || 0, 0, 1) });
    else if (m === 'sone') set({ soneTarget: v === '' ? TARGET_DEFAULT : clamp(Number(v) || TARGET_DEFAULT, TARGET_MIN, TARGET_MAX) });
    else set({ faderNorm: v === '' || /inf/i.test(v) ? 0 : faderNormForDb(cfg(), Number(v)) });
  });
  u.dbUnit = el('span', { class: 'muted out-unit' });
  u.taperA = seg(() => set({ taper: 'linear' }));
  u.taperB = seg(() => set({ taper: 'daw' }));
  u.taperA.textContent = 'A'; u.taperB.textContent = 'B'; u.modeDb.textContent = 'dB';
  u.taperSeg = el('span', { class: 'segs' }, u.taperA, u.taperB);
  u.dbMinLbl = lbl(); u.dbMin = numBox(-120, -12, 1, (v) => set({ dbMin: v }));
  u.smoothLbl = lbl(); u.smooth = numBox(5, 10, 0.5, (v) => set({ smoothMs: v }));
  u.meter = el('canvas', { class: 'out-meter' });
  u.soneLbl = lbl();
  u.soneVal = el('span', { class: 'out-sone' });
  u.analyzer = el('button', { type: 'button', onclick: () => set({ analyzer: !cfg().analyzer }) });
  u.expand = el('button', { type: 'button', onclick: () => { expanded = !expanded; frameDirty = true; render(); onResize?.(); } });
  u.eqBtn = el('button', { type: 'button', onclick: () => setEq({ on: !cfg().eq.on }) });
  u.eqOpenBtn = el('button', { type: 'button', onclick: () => { eqOpen = !eqOpen; render(); onResize?.(); } });
  u.limiter = el('button', { type: 'button', onclick: () => set({ limiter: !cfg().limiter }) });
  u.limGr = el('span', { class: 'out-gr' });
  u.limCeilLbl = lbl(); u.limCeil = numBox(-12, 0, 0.5, (v) => set({ limiterCeilDb: v }));
  u.limCeilWrap = el('span', { class: 'unit' }, u.limCeilLbl, u.limCeil);

  // band view / 대역 뷰
  u.bands = el('canvas', { class: 'out-bands' });
  u.calibLbl = lbl(); u.calib = numBox(60, 130, 1, (v) => set({ fullScaleDbSpl: v })); u.calibUnit = lbl();
  u.legend = el('span', { class: 'muted hint' });
  u.lockInfo = el('span', { class: 'out-lock' });
  u.bandPanel = el('div', { class: 'out-panel' }, u.bands, el('div', { class: 'row' }, el('span', { class: 'unit' }, u.calibLbl, u.calib, u.calibUnit), u.lockInfo, u.legend));

  buildEq();

  const strip = el('div', { class: 'out-strip' },
    u.title,
    el('span', { class: 'segs' }, u.modeAmp, u.modeDb, u.modeSone),
    u.fader,
    el('span', { class: 'unit' }, u.dbIn, u.dbUnit),
    u.taperSeg,
    el('span', { class: 'unit out-more' }, u.dbMinLbl, u.dbMin),
    el('span', { class: 'unit out-more' }, u.smoothLbl, u.smooth),
    u.meter,
    el('span', { class: 'unit' }, u.soneLbl, u.soneVal),
    u.analyzer, u.expand,
    el('span', { class: 'segs out-more' }, u.eqBtn, u.eqOpenBtn),
    u.limCeilWrap, u.limGr, u.limiter);
  const panels = el('div', { class: 'out-panels' }, u.bandPanel, u.eqPanel);
  try { strip.classList.toggle('folded', localStorage.getItem(FOLD_KEY) === '1'); } catch { /* storage unavailable / 저장소 없음 */ }
  strip.addEventListener('dblclick', (e) => {
    if (e.target.closest('input, button, select, textarea, canvas.out-meter')) return;
    const on = !strip.classList.contains('folded');
    strip.classList.toggle('folded', on);
    try { localStorage.setItem(FOLD_KEY, on ? '1' : '0'); } catch { /* session only / 이번 세션만 */ }
    onResize?.();
  });

  onLoudnessFrame((f) => { soneHist[histPos] = f.totalSone; histPos = (histPos + 1) % HISTORY; frameDirty = true; });
  onOutputConfig(() => render());
  render();
  const loop = () => {
    requestAnimationFrame(loop);
    if (document.hidden || !strip.isConnected) return;
    drawMeters();
    if (eqOpen) drawEq();
  };
  requestAnimationFrame(loop);

  // ───────────── sync the controls with the settings / 설정 → 컨트롤
  function paint(btn, on) { btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  function render() {
    const c = cfg();
    u.title.textContent = t('out.title');
    strip.title = t('out.foldTip');
    u.modeAmp.textContent = t('out.mode.amp');
    u.modeSone.textContent = t('out.mode.sone');
    u.modeAmp.title = t('out.tip.amp'); u.modeDb.title = t('out.tip.fader'); u.modeSone.title = t('out.tip.lock');
    paint(u.modeAmp, c.mode === 'amp'); paint(u.modeDb, c.mode === 'db'); paint(u.modeSone, c.mode === 'sone');
    paint(u.taperA, c.taper === 'linear'); paint(u.taperB, c.taper === 'daw');
    u.taperA.title = u.taperB.title = u.dbMin.title = t('out.tip.taper');
    const tip = c.mode === 'amp' ? t('out.tip.amp') : c.mode === 'sone' ? t('out.tip.lock') : t('out.tip.fader');
    u.fader.title = u.dbIn.title = u.smooth.title = tip;
    u.fader.setAttribute('aria-label', c.mode === 'sone' ? 'Sone target' : 'Output fader');
    u.taperSeg.hidden = c.mode !== 'db';
    if (c.mode === 'amp') {
      Object.assign(u.dbIn, { min: '0', max: '1', step: '0.01', placeholder: '0' });
      sync(u.fader, c.ampLevel);
      sync(u.dbIn, Math.round(c.ampLevel * 1000) / 1000);
      u.dbUnit.textContent = `× (${formatDb(ampDb(c.ampLevel))} dB)`;
    } else if (c.mode === 'sone') {
      Object.assign(u.dbIn, { min: String(TARGET_MIN), max: String(TARGET_MAX), step: '0.1', placeholder: String(TARGET_DEFAULT) });
      u.dbUnit.textContent = `sone ${t('out.target')}`;
      sync(u.fader, targetToNorm(c.soneTarget));
      sync(u.dbIn, roundTarget(c.soneTarget));
    } else {
      Object.assign(u.dbIn, { min: '-120', max: '12', step: '0.1', placeholder: '−∞' });
      u.dbUnit.textContent = 'dB';
      sync(u.fader, c.faderNorm);
      const d = faderDb(c);
      sync(u.dbIn, Number.isFinite(d) ? Math.round(d * 10) / 10 : '');
    }
    u.dbMinLbl.textContent = t('out.dbMin'); sync(u.dbMin, c.dbMin);
    u.smoothLbl.textContent = t('out.smooth'); sync(u.smooth, c.smoothMs);
    u.meter.title = t('out.tip.meter');
    u.soneLbl.textContent = t('out.sone');
    u.soneVal.title = u.analyzer.title = u.expand.title = u.bands.title = t('out.tip.sone');
    u.limiter.textContent = `${t('out.limiter')} ${c.limiter ? 'ON' : 'OFF'}`;
    u.limiter.title = u.limGr.title = u.limCeil.title = t('out.tip.limiter');
    u.limiter.classList.toggle('out-on-red', c.limiter);
    u.limCeilLbl.textContent = t('out.limiterCeil'); sync(u.limCeil, c.limiterCeilDb);
    u.limCeilWrap.hidden = !c.limiter;
    u.analyzer.textContent = `${t('out.analyzer')} ${c.analyzer ? 'ON' : 'OFF'}`;
    u.analyzer.classList.toggle('out-on-green', c.analyzer);
    u.expand.textContent = `${t('out.expand')} ${expanded ? '▴' : '▾'}`;
    u.bandPanel.hidden = !expanded;
    u.eqBtn.textContent = `${t('out.eq')} ${c.eq.on ? 'ON' : 'OFF'}`;
    u.eqBtn.title = t('out.tip.eq');
    paint(u.eqBtn, c.eq.on);
    u.eqOpenBtn.textContent = eqOpen ? '▴' : '▾';
    u.eqOpenBtn.title = t('out.eq.open');
    u.eqPanel.hidden = !eqOpen;
    panels.hidden = !expanded && !eqOpen;
    renderEqControls(c.eq);
    u.calibLbl.textContent = t('out.calib'); u.calibUnit.textContent = t('out.calibUnit'); u.calib.title = t('out.tip.calib');
    sync(u.calib, c.fullScaleDbSpl);
    u.legend.textContent = t('out.legend');
    frameDirty = true;
  }

  // ───────────── meter, loudness, bands / 미터·라우드니스·대역
  function drawMeters() {
    if (!frameDirty) return;
    frameDirty = false;
    const c = cfg();
    const f = getLoudnessFrame();
    const status = getLoudnessStatus();
    const meterTaper = createDbTaper({ dbMin: c.dbMin, dbMax: 0, mode: 'linear' });
    const { g, w, h } = sizeCanvas(u.meter);
    g.fillStyle = '#0b0d11';
    g.fillRect(0, 0, w, h);
    const peak = f ? f.peak : 0, rms = f ? f.rms : 0;
    const now = performance.now();
    if (peak >= peakHold || now - peakHoldT > 1500) { peakHold = peak; peakHoldT = now; }
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#059669'); grad.addColorStop(0.75, '#84cc16'); grad.addColorStop(0.9, '#f59e0b'); grad.addColorStop(1, '#ef4444');
    g.fillStyle = grad;
    g.globalAlpha = 0.45;
    g.fillRect(0, 3, meterTaper.meterNorm(peak) * w, h - 12);
    g.globalAlpha = 1;
    g.fillRect(0, 6, meterTaper.meterNorm(rms) * w, h - 18);
    const xh = meterTaper.meterNorm(peakHold) * w;
    if (xh > 0) { g.fillStyle = peakHold >= 1 ? '#ef4444' : '#d6dae1'; g.fillRect(Math.min(w - 2, xh), 2, 2, h - 10); }
    g.fillStyle = '#6b7482';
    g.font = '8px ui-monospace, monospace';
    g.textBaseline = 'bottom';
    for (const tk of meterTaper.meterTicks(15)) {
      const x = tk.x * w;
      g.fillRect(Math.round(x), h - 8, 1, 3);
      g.textAlign = tk.x <= 0 ? 'left' : tk.x >= 1 ? 'right' : 'center';
      g.fillText(String(Math.round(tk.db)), x, h);
    }
    const gr = getLimiterReductionDb();
    u.limGr.textContent = c.limiter ? `${gr < -0.05 ? gr.toFixed(1) : '0.0'} dB` : '';
    if (f) {
      const ph = soneToPhon(f.totalSone);
      u.soneVal.textContent = `${f.totalSone.toFixed(2)} sone · ${Number.isFinite(ph) && f.totalSone > 0.01 ? ph.toFixed(1) : '—'} phon`;
    } else u.soneVal.textContent = t(`out.status.${status === 'ready' ? 'idle' : status}`);
    u.lockInfo.textContent = c.mode === 'sone' ? `${t('out.lockGain')}: ${formatDb(getLockDb())} dB` : '';
    if (expanded) drawBands(f, c);
  }

  function drawBands(f, c) {
    const { g, w, h } = sizeCanvas(u.bands);
    g.fillStyle = '#0b0d11';
    g.fillRect(0, 0, w, h);
    const padL = 30, padR = 96, padB = 14;
    const plotW = w - padL - padR, plotH = h - padB - 6;
    const B = 24, bw = plotW / B, dbHi = 110;
    const yDb = (db) => 6 + plotH * (1 - clamp(db / dbHi, 0, 1));
    g.font = '9px ui-monospace, monospace';
    g.fillStyle = '#4a5361';
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (let db = 0; db <= dbHi; db += 20) { const y = yDb(db); g.fillRect(padL, y, plotW, 1); g.fillText(String(db), padL - 3, y); }
    g.textAlign = 'center';
    g.textBaseline = 'bottom';
    for (let b = 0; b < B; b += 3) {
      const fc = (BAND_EDGES[b] + BAND_EDGES[b + 1]) / 2;
      g.fillText(fc >= 1000 ? `${(fc / 1000).toFixed(1)}k` : `${Math.round(fc)}`, padL + (b + 0.5) * bw, h);
    }
    if (f) {
      let maxSpec = 0.05;
      for (let b = 0; b < B; b++) maxSpec = Math.max(maxSpec, f.specific[b]);
      g.fillStyle = 'rgba(245, 158, 11, 0.55)';
      for (let b = 0; b < B; b++) { const hh = (f.specific[b] / maxSpec) * plotH; g.fillRect(padL + b * bw + 1, 6 + plotH - hh, bw - 2, hh); }
      const line = (arr, color, dash) => {
        g.strokeStyle = color; g.setLineDash(dash); g.lineWidth = 1.5;
        g.beginPath();
        for (let b = 0; b < B; b++) { const x = padL + (b + 0.5) * bw, y = yDb(arr[b]); if (b === 0) g.moveTo(x, y); else g.lineTo(x, y); }
        g.stroke(); g.setLineDash([]);
      };
      line(f.excDb, '#38bdf8', []);
      line(f.maskDb, '#f472b6', [4, 3]);
    }
    // Total Sone history / Total Sone 기록
    const hx = w - padR + 8, hw = padR - 12;
    g.strokeStyle = '#1e232b';
    g.strokeRect(hx, 6, hw, plotH);
    let maxS = Math.max(1, c.mode === 'sone' ? c.soneTarget * 1.5 : 0);
    for (let i = 0; i < HISTORY; i++) maxS = Math.max(maxS, soneHist[i]);
    g.strokeStyle = '#fbbf24'; g.lineWidth = 1.2;
    g.beginPath();
    for (let i = 0; i < HISTORY; i++) { const x = hx + (i / (HISTORY - 1)) * hw, y = 6 + plotH * (1 - soneHist[(histPos + i) % HISTORY] / maxS); if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); }
    g.stroke();
    if (c.mode === 'sone') {
      const y = 6 + plotH * (1 - c.soneTarget / maxS);
      g.strokeStyle = '#38bdf8'; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(hx, y); g.lineTo(hx + hw, y); g.stroke(); g.setLineDash([]);
    }
    g.fillStyle = '#939ba8'; g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillText(`${maxS.toFixed(1)} sone`, hx + 2, 7);
  }

  // ───────────── EQ panel / EQ 패널
  function buildEq() {
    const cv = u.eqCanvas = el('canvas', { class: 'out-eq' });
    const pick = (ev) => {
      const r = cv.getBoundingClientRect();
      const x = ev.clientX - r.left, y = ev.clientY - r.top;
      const e = cfg().eq;
      let best = null, bd = 14 * 14;
      for (const k of EQ_BAND_KEYS) {
        const p = bandPoint(e, k);
        const dx = fToX(p.f, r.width) - x, dy = dbToY(p.db, r.height) - y;
        if (dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; best = k; }
      }
      return best;
    };
    cv.addEventListener('pointerdown', (ev) => { const k = pick(ev); if (!k) return; eqDrag = { key: k }; cv.setPointerCapture(ev.pointerId); ev.preventDefault(); });
    cv.addEventListener('pointermove', (ev) => {
      const r = cv.getBoundingClientRect();
      if (eqDrag) {
        const key = eqDrag.key, f = Math.round(xToF(ev.clientX - r.left, r.width));
        if (isCut(key)) setEq({ on: true, [key]: { on: true, f } });
        else setEq({ on: true, [key]: { f, g: Math.round(clamp(yToDb(ev.clientY - r.top, r.height), -EQ_DB, EQ_DB) * 10) / 10 } });
      } else {
        const k = pick(ev);
        if (k !== eqHover) { eqHover = k; cv.style.cursor = k ? 'grab' : 'crosshair'; }
      }
    });
    const end = () => { eqDrag = null; };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('dblclick', (ev) => {
      const k = pick(ev);
      if (!k) return;
      const d = normalizeOutputConfig({}).eq[k];
      setEq({ [k]: isCut(k) ? { on: false } : { g: 0, ...(k === 'mid' ? { q: d.q } : {}) } });
    });
    cv.addEventListener('wheel', (ev) => {
      if (pick(ev) !== 'mid') return;
      ev.preventDefault();
      const q = cfg().eq.mid.q * Math.pow(1.1, ev.deltaY < 0 ? 1 : -1);
      setEq({ mid: { q: Math.round(clamp(q, 0.3, 8) * 100) / 100 } });
    }, { passive: false });

    u.eqCtl = {};
    const group = [];
    for (const k of EQ_BAND_KEYS) {
      const c = { name: el('b', { style: `color:${EQ_COLORS[k]}` }) };
      if (isCut(k)) {
        c.on = el('button', { type: 'button', class: 'seg', onclick: () => setEq({ on: true, [k]: { on: !cfg().eq[k].on } }) });
        c.f = numBox(k === 'lowCut' ? 20 : 1000, k === 'lowCut' ? 1000 : 20000, 1, (v) => setEq({ [k]: { f: v } }));
      } else {
        const fr = { low: [20, 2000], mid: [40, 16000], high: [500, 20000] }[k];
        c.f = numBox(fr[0], fr[1], 1, (v) => setEq({ [k]: { f: v } }));
        c.g = numBox(-EQ_DB, EQ_DB, 0.1, (v) => setEq({ [k]: { g: v } }));
        if (k === 'mid') c.q = numBox(0.3, 8, 0.05, (v) => setEq({ mid: { q: v } }));
      }
      u.eqCtl[k] = c;
      group.push(el('span', { class: 'out-band' }, c.name, c.on, c.f, el('i', { text: 'Hz' }), c.g, c.g && el('i', { text: 'dB' }), c.q, c.q && el('i', { text: 'Q' })));
    }
    u.eqReset = el('button', { type: 'button', onclick: () => set({ eq: { ...normalizeOutputConfig({}).eq, on: cfg().eq.on } }) });
    u.eqTitle = el('strong', {});
    u.eqHint = el('span', { class: 'muted hint' });
    u.eqPanel = el('div', { class: 'out-panel' }, el('div', { class: 'row' }, u.eqTitle, u.eqHint), cv, el('div', { class: 'out-bandrow' }, group, u.eqReset));
  }

  function renderEqControls(e) {
    u.eqTitle.textContent = t('out.eq.title');
    u.eqHint.textContent = t('out.eq.hint');
    u.eqReset.textContent = t('out.eq.reset');
    u.eqCanvas.title = t('out.tip.eq');
    for (const k of EQ_BAND_KEYS) {
      const c = u.eqCtl[k];
      c.name.textContent = t(`out.eq.${k}`);
      sync(c.f, Math.round(e[k].f));
      if (c.on) { c.on.textContent = e[k].on ? 'ON' : 'OFF'; paint(c.on, e[k].on); c.f.classList.toggle('dim', !e[k].on); }
      if (c.g) sync(c.g, e[k].g);
      if (c.q) sync(c.q, e[k].q);
    }
    u.eqPanel.classList.toggle('dim', !e.on);
  }

  function drawEq() {
    const { g, w, h } = sizeCanvas(u.eqCanvas);
    const e = cfg().eq;
    g.fillStyle = '#0b0d11';
    g.fillRect(0, 0, w, h);
    g.font = '9px ui-monospace, monospace';
    g.textBaseline = 'bottom';
    g.textAlign = 'center';
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      const x = Math.round(fToX(f, w));
      g.fillStyle = '#1e232b'; g.fillRect(x, 0, 1, h);
      g.fillStyle = '#4a5361'; g.fillText(fmtHz(f), x, h - 1);
    }
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    for (const db of [-12, -6, 0, 6, 12]) {
      const y = Math.round(dbToY(db, h));
      g.fillStyle = db === 0 ? '#334155' : '#1a1f27'; g.fillRect(0, y, w, 1);
      g.fillStyle = '#4a5361'; g.fillText(`${db > 0 ? '+' : ''}${db}`, 2, y - 5);
    }
    // live spectrum after the limiter / 리미터 뒤 실시간 스펙트럼
    const tap = getMasterTap();
    if (tap) {
      if (!spec || spec.length !== tap.frequencyBinCount) spec = new Float32Array(tap.frequencyBinCount);
      tap.getFloatFrequencyData(spec);
      const binHz = tap.context.sampleRate / tap.fftSize;
      g.beginPath();
      g.moveTo(0, h);
      for (let i = 0; i < EQ_N; i++) {
        const v = clamp((spec[Math.min(spec.length - 1, Math.round(eqFreqs[i] / binHz))] + 100) / 90, 0, 1); // −100 … −10 dBFS → 0 … 1
        g.lineTo(fToX(eqFreqs[i], w), h - v * h);
      }
      g.lineTo(w, h);
      g.closePath();
      g.fillStyle = 'rgba(56, 189, 248, 0.12)';
      g.fill();
    }
    eqResponseDb({ ...e, on: true }, eqFreqs, tap?.context.sampleRate || 48000, eqCurve);
    g.beginPath();
    for (let i = 0; i < EQ_N; i++) { const x = fToX(eqFreqs[i], w), y = dbToY(eqCurve[i], h); if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); }
    g.strokeStyle = e.on ? '#2dd4bf' : '#64748b';
    g.lineWidth = 2;
    if (!e.on) g.setLineDash([5, 4]);
    g.stroke();
    g.setLineDash([]);
    for (const k of EQ_BAND_KEYS) {
      const p = bandPoint(e, k);
      const x = fToX(p.f, w), y = dbToY(p.db, h);
      const hot = k === eqDrag?.key || k === eqHover;
      g.beginPath();
      g.arc(x, y, hot ? 7 : 5.5, 0, Math.PI * 2);
      g.fillStyle = isCut(k) && !e[k].on ? '#0b0d11' : EQ_COLORS[k];
      g.globalAlpha = e.on ? 1 : 0.6;
      g.fill();
      g.strokeStyle = EQ_COLORS[k]; g.lineWidth = 1.5; g.stroke();
      g.globalAlpha = 1;
      if (hot) {
        g.fillStyle = '#d6dae1';
        g.textAlign = x > w - 90 ? 'right' : 'left';
        g.textBaseline = 'bottom';
        const label = isCut(k) ? `${fmtHz(p.f)} Hz${e[k].on ? '' : ' (off)'}` : `${fmtHz(p.f)} Hz ${p.db > 0 ? '+' : ''}${p.db.toFixed(1)} dB${k === 'mid' ? ` Q ${e.mid.q}` : ''}`;
        g.fillText(label, x + (g.textAlign === 'left' ? 9 : -9), y - 6);
      }
    }
  }

  return { strip, panels, relabel: render };
}
