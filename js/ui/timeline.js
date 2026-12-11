/**
 * Microphony — ui/timeline.js
 * The scene laid out in emission time: one row per source with the stretch its signal sounds and, for a moving
 * source, the stretch its motion takes; the window the preview renders; the times where a switch track changes a
 * choice of the world (small marks on the ruler); and the playhead.
 * 방출 시각으로 펼친 장면: 음원마다 신호가 나는 구간과 움직이는 구간, 미리듣기가 렌더하는 구간, 재생 머리.
 *
 * Drag anywhere to move the playhead. In scene mode letting go also starts the preview window there.
 */

import { isMoving, sceneDuration } from '../core/scene.js';

/** What the strip shows, in seconds. / 띠가 보여 주는 것 (초) */
export function timelineModel(scene, preview) {
  let span = Math.max(1, sceneDuration(scene));
  const rows = scene.sources.map((src) => {
    const sig = scene.signals.find((s) => s.id === src.signal);
    let motion = null;
    if (isMoving(src)) {
      const m = src.motion, from = m.start || 0;
      // a line and a sampled path end; an orbit goes on for as long as there is anything to hear / 원운동은 끝이 없음
      const to = m.type === 'line' ? from + m.duration : m.type === 'sampled' ? from + Math.max(0, Math.floor(m.xyz.length / 3) - 1) / m.rate : Infinity;
      motion = [from, to];
      if (Number.isFinite(to)) span = Math.max(span, to);
    }
    return { id: src.id, name: src.name, clip: sig ? [sig.start, sig.start + sig.duration] : null, motion };
  });
  const window = preview.mode === 'scene' ? [preview.t0, preview.t0 + Math.min(20, preview.length)] : null;
  if (window) span = Math.max(span, Math.min(window[1], window[0] + 1));
  // where a switch track (core/envelope.js) changes its value / 전환 트랙이 값을 바꾸는 시각
  const switches = [];
  for (const e of scene.envelopes || []) {
    if (!e.on || !e.step) continue;
    for (let i = 1; i < e.points.length; i++) if (e.points[i][1] !== e.points[i - 1][1]) { switches.push({ t: e.points[i][0], value: e.points[i][1] }); span = Math.max(span, e.points[i][0]); }
  }
  return { span, rows, window, switches };
}

const PAD_L = 8, PAD_R = 8, RULER = 16, ROW = 13;
export const timelineHeight = (scene) => RULER + ROW * Math.min(6, Math.max(1, scene.sources.length)) + 6;
const niceStep = (span, target) => { const raw = span / target, p = Math.pow(10, Math.floor(Math.log10(raw))); const f = raw / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p; };

export function createTimeline({ canvas, getState, getTime, onScrub, onCommit, colours }) {
  let span = 1, dragging = false;

  function draw() {
    const { scene, preview, selected } = getState();
    const dpr = window.devicePixelRatio || 1;
    const hCss = timelineHeight(scene);
    canvas.style.height = `${hCss}px`;
    const w = canvas.clientWidth, h = hCss;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = colours.bg; g.fillRect(0, 0, w, h);
    const model = timelineModel(scene, preview);
    span = model.span;
    const gw = w - PAD_L - PAD_R, X = (t) => PAD_L + (t / span) * gw;
    g.font = '10px system-ui, sans-serif'; g.textBaseline = 'top';
    // ruler / 눈금
    const step = niceStep(span, Math.max(2, gw / 70));
    g.strokeStyle = colours.grid; g.fillStyle = colours.text; g.lineWidth = 1;
    for (let tt = 0; tt <= span + 1e-9; tt += step) { const x = Math.round(X(tt)) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.fillText(`${+tt.toFixed(3)} s`, x + 3, 2); }
    // the stretch the preview renders / 미리듣기 구간
    if (model.window) { g.fillStyle = colours.wall; g.globalAlpha = 0.13; g.fillRect(X(model.window[0]), 0, Math.max(2, X(Math.min(span, model.window[1])) - X(model.window[0])), h); g.globalAlpha = 1; }
    model.rows.slice(0, 6).forEach((row, i) => {
      const y = RULER + i * ROW, sel = row.id === selected;
      if (row.clip) {
        g.fillStyle = sel ? colours.sourceSel : colours.source; g.globalAlpha = sel ? 0.95 : 0.6;
        g.fillRect(X(row.clip[0]), y + 1, Math.max(2, X(Math.min(span, row.clip[1])) - X(row.clip[0])), ROW - 6);
        g.globalAlpha = 1;
      }
      if (row.motion) { // a line under the clip: when the source is on the move / 음원이 움직이는 동안
        g.strokeStyle = colours.listener; g.lineWidth = 2;
        g.beginPath(); g.moveTo(X(Math.max(0, row.motion[0])), y + ROW - 3); g.lineTo(X(Math.min(span, row.motion[1])), y + ROW - 3); g.stroke();
      }
      g.fillStyle = colours.text; g.fillText(row.name, PAD_L + 3, y);
    });
    // switch marks: a small triangle under the ruler, the new value beside it / 전환 표시
    g.fillStyle = colours.listener;
    for (const sw of model.switches) {
      const x = X(sw.t);
      g.beginPath(); g.moveTo(x - 4, RULER - 6); g.lineTo(x + 4, RULER - 6); g.lineTo(x, RULER); g.fill();
    }
    const now = getTime();
    if (now != null) {
      const x = Math.round(X(Math.min(span, Math.max(0, now)))) + 0.5;
      g.strokeStyle = colours.text; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
      g.fillStyle = colours.text; g.textAlign = x > w - 60 ? 'right' : 'left';
      g.fillText(`${now.toFixed(2)} s`, x + (x > w - 60 ? -4 : 4), h - 12);
      g.textAlign = 'left';
    }
  }

  const timeAt = (e) => { const r = canvas.getBoundingClientRect(); return Math.min(span, Math.max(0, ((e.clientX - r.left - PAD_L) / (r.width - PAD_L - PAD_R)) * span)); };
  canvas.addEventListener('pointerdown', (e) => { dragging = true; canvas.setPointerCapture(e.pointerId); onScrub(timeAt(e)); });
  canvas.addEventListener('pointermove', (e) => { if (dragging) onScrub(timeAt(e)); });
  const end = (e) => { if (!dragging) return; dragging = false; onCommit(timeAt(e)); };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  new ResizeObserver(() => draw()).observe(canvas);

  return { draw, isDragging: () => dragging };
}
