/**
 * Microphony — ui/monitor.js
 * The monitor: the 3-D viewport (ui/viewport.js) and the impulse-response graph.
 * 모니터: 3차원 뷰포트와 임펄스 응답 그래프.
 */

import { createViewport } from './viewport.js';
import { fft, nextPow2 } from '../dsp/fft.js';

const COL = {
  bg: '#14161a', grid: '#1f232a', gridStrong: '#2a2f38', text: '#8b93a1', wall: '#d8dde6', ghost: '#3a414d',
  source: '#f2b35d', sourceSel: '#ffd9a0', listener: '#6fd3c7', path: '111, 211, 199', image: '242, 179, 93',
  left: '#6fd3c7', right: '#f2906d',
};

function setupCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(50, canvas.clientWidth), h = Math.max(50, canvas.clientHeight);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h };
}

const niceStep = (span, target) => { const raw = span / target; const p = Math.pow(10, Math.floor(Math.log10(raw))); const m = raw / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; };

export const COLOURS = COL;

export function createMonitor({ top, graph, getState, getTime, onMoveSource, onMoveListener, onYaw, onSelect, onDragEnd, onViewChange, onCamera }) {
  // the 3-D viewport (ui/viewport.js) / 3차원 뷰포트
  const viewport = createViewport({ canvas: top, getState, getCursor: () => cursor, getTime, onMoveSource, onMoveListener, onYaw, onSelect, onDragEnd, onViewChange, onCamera });
  const drawTop = () => viewport.draw();
  let graphMode = 'ir';
  let graphScale = 'db';
  let specCache = null;
  let cursor = null; // seconds after emission, set on the impulse-response graph; the viewport draws the wavefront at that time / 방출 뒤의 시각(초)
  let graphSpan = 0; // seconds shown by the graph / 그래프가 보여 주는 길이
  let anim = 0;
  let cursorSet = false;

  // ───────────────────────────── impulse response / spectrum graph
  function spectrum(ir, sr) {
    if (specCache?.ir === ir) return specCache;
    const n = Math.min(1 << 17, nextPow2(Math.max(1024, ir[0].length)));
    const mags = ir.map((c) => {
      const re = new Float64Array(n), im = new Float64Array(n);
      re.set(c.length > n ? c.subarray(0, n) : c);
      fft(re, im);
      const m = new Float32Array(n / 2);
      for (let i = 0; i < n / 2; i++) m[i] = Math.hypot(re[i], im[i]);
      return m;
    });
    specCache = { ir, mags, df: sr / n };
    return specCache;
  }

  function drawGraph() {
    const { last } = getState();
    const { g, w, h } = setupCanvas(graph);
    g.fillStyle = COL.bg; g.fillRect(0, 0, w, h);
    g.font = '11px system-ui, sans-serif'; g.textBaseline = 'top';
    const ir = last?.ir;
    if (!ir || !ir[0].length) return;
    const sr = last.sampleRate || 48000;
    const padL = 38, padB = 16, gw = w - padL - 6, gh = h - padB - 4;
    if (graphMode === 'spectrum') {
      const { mags, df } = spectrum(ir, sr);
      const f0 = 20, f1 = 20000;
      let top = 0;
      const cols = mags.map((m) => {
        const out = new Float32Array(gw);
        for (let x = 0; x < gw; x++) {
          const fa = f0 * Math.pow(f1 / f0, x / gw), fb = f0 * Math.pow(f1 / f0, (x + 1) / gw);
          const a = Math.max(1, Math.floor(fa / df)), b = Math.max(a + 1, Math.ceil(fb / df));
          let s = 0, c = 0;
          for (let i = a; i < b && i < m.length; i++) { s += m[i] * m[i]; c++; }
          out[x] = c ? Math.sqrt(s / c) : 0;
          if (out[x] > top) top = out[x];
        }
        return out;
      });
      const topDb = Math.ceil((20 * Math.log10(top || 1e-9) + 3) / 10) * 10;
      const span = 70;
      g.strokeStyle = COL.grid; g.fillStyle = COL.text; g.lineWidth = 1;
      for (let d = 0; d <= span; d += 10) { const y = 4 + (d / span) * gh; g.beginPath(); g.moveTo(padL, y); g.lineTo(w - 6, y); g.stroke(); g.fillText(`${topDb - d}`, 4, y - 5); }
      for (const f of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) { const x = padL + (gw * Math.log(f / f0)) / Math.log(f1 / f0); g.beginPath(); g.moveTo(x, 4); g.lineTo(x, 4 + gh); g.stroke(); g.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, Math.min(w - 26, x + 2), h - 13); }
      cols.forEach((c, ch) => {
        g.strokeStyle = ch ? COL.right : COL.left; g.lineWidth = 1.3; g.beginPath();
        for (let x = 0; x < gw; x++) { const d = topDb - 20 * Math.log10(c[x] || 1e-12); const y = 4 + (Math.min(span, Math.max(0, d)) / span) * gh; if (x) g.lineTo(padL + x, y); else g.moveTo(padL + x, y); }
        g.stroke();
      });
      g.fillStyle = COL.text; g.fillText('dB · Hz', w - 50, 6);
      return;
    }
    const len = Math.max(ir[0].length, ir[1].length);
    let peak = 0;
    for (const c of ir) for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (v > peak) peak = v; }
    if (!peak) return;
    const laneH = gh / 2;
    const ms = (len / sr) * 1000;
    graphSpan = len / sr;
    const stepT = niceStep(ms, 10);
    g.strokeStyle = COL.grid; g.fillStyle = COL.text; g.lineWidth = 1;
    for (let tt = 0; tt <= ms; tt += stepT) { const x = padL + (tt / ms) * gw; g.beginPath(); g.moveTo(x, 4); g.lineTo(x, 4 + gh); g.stroke(); g.fillText(`${+tt.toFixed(2)}`, Math.min(w - 30, x + 2), h - 13); }
    g.fillText('ms', w - 22, 6);
    ir.forEach((c, ch) => {
      const y0 = 4 + ch * laneH;
      g.fillStyle = COL.text; g.fillText(ch ? 'R' : 'L', 6, y0 + 3);
      g.fillStyle = ch ? COL.right : COL.left;
      const per = len / gw;
      for (let x = 0; x < gw; x++) {
        const a = Math.floor(x * per), b = Math.max(a + 1, Math.floor((x + 1) * per));
        let lo = 0, hi = 0;
        for (let i = a; i < b && i < c.length; i++) { const v = c[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
        if (graphScale === 'db') {
          const m = Math.max(hi, -lo);
          if (m <= 0) continue;
          const d = Math.max(0, 1 + (20 * Math.log10(m / peak)) / 80); // 80 dB range / 80 dB 범위
          if (d > 0) g.fillRect(padL + x, y0 + laneH - 2 - d * (laneH - 6), 1, Math.max(1, d * (laneH - 6)));
        } else {
          const mid = y0 + laneH / 2, sc = (laneH / 2 - 3) / peak;
          g.fillRect(padL + x, mid - hi * sc, 1, Math.max(1, (hi - lo) * sc));
        }
      }
    });
    if (graphScale === 'db') { g.fillStyle = COL.text; g.fillText('0', 22, 5); g.fillText('−80', 12, 4 + laneH - 14); }
    if (cursor != null) {
      const x = padL + (cursor / graphSpan) * gw;
      g.strokeStyle = COL.wall; g.lineWidth = 1; g.beginPath(); g.moveTo(x, 4); g.lineTo(x, 4 + gh); g.stroke();
      const c = getState().scene.world.medium.soundSpeed;
      const label = `${(cursor * 1000).toFixed(1)} ms · ${(cursor * c).toFixed(2)} m`;
      g.fillStyle = COL.wall; g.fillText(label, Math.min(w - 110, x + 5), 6);
    }
  }

  // the cursor: drag on the graph; double-click clears it / 커서: 그래프에서 끌기, 두 번 누르면 지움
  const setCursor = (t) => { cursor = t == null ? null : Math.max(0, Math.min(graphSpan, t)); drawGraph(); viewport.draw(); };
  const cursorAt = (e) => { const r = graph.getBoundingClientRect(); return ((e.clientX - r.left - 38) / (r.width - 38 - 6)) * graphSpan; };
  graph.addEventListener('pointerdown', (e) => { if (graphMode !== 'ir' || !graphSpan) return; stopAnim(); cursorSet = true; graph.setPointerCapture(e.pointerId); setCursor(cursorAt(e)); });
  graph.addEventListener('pointermove', (e) => { if (cursorSet) setCursor(cursorAt(e)); });
  graph.addEventListener('pointerup', () => { cursorSet = false; });
  graph.addEventListener('dblclick', () => { stopAnim(); setCursor(null); });
  function stopAnim() { if (anim) cancelAnimationFrame(anim); anim = 0; }
  /** Let the wavefront run from the source: the whole graph in eight seconds, looping. / 파면을 음원에서부터 흘려 보냄 */
  function playFront() {
    if (anim) { stopAnim(); return false; }
    const t0 = performance.now() - ((cursor || 0) / Math.max(graphSpan, 1e-9)) * 8000;
    const tick = (now) => { if (!graphSpan) { anim = 0; return; } setCursor((((now - t0) / 8000) % 1) * graphSpan); anim = requestAnimationFrame(tick); };
    anim = requestAnimationFrame(tick);
    return true;
  }

  new ResizeObserver(() => drawGraph()).observe(graph);

  return {
    draw() { drawTop(); drawGraph(); },
    drawTop, drawGraph, fit: () => viewport.fit(),
    setView: (name) => viewport.setView(name), camera: () => viewport.camera(), cam: viewport.cam,
    axes: () => viewport.axes(), setAxes: (pick) => viewport.setAxes(pick),
    setGraph(mode, scale) { if (mode) graphMode = mode; if (scale) graphScale = scale; drawGraph(); },
    getGraph: () => ({ mode: graphMode, scale: graphScale }),
    isDragging: () => viewport.isDragging(),
    nudge: (right, forward, up) => viewport.nudge(right, forward, up),
    setCursor, getCursor: () => cursor, playFront, frontPlaying: () => !!anim,
    inside: () => viewport.inside(), viewMode: () => viewport.mode(),
    light: () => viewport.light(), setLight: (patch) => viewport.setLight(patch), aimLaser: () => viewport.aimLaser(),
    spin: () => viewport.spin(), setSpin: (patch) => viewport.setSpin(patch),
    overlay: () => viewport.overlay(), setOverlay: (name, on) => viewport.setOverlay(name, on),
  };
}
