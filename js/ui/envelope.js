/**
 * Microphony — ui/envelope.js
 * The editor under a control whose envelope box is ticked (core/envelope.js): a strip with the curve over emission
 * time and the playhead, and the same points as text.
 *   click on the strip       add a point there (and drag it)
 *   drag a point             move it in time and value
 *   double-click a point     remove it (one point always stays)
 *   text                     "t v; t v; …" (seconds, value), applied when the field is left
 * 엔벨로프 상자를 켠 조절기 아래의 편집기: 방출 시간 위의 곡선과 재생 머리, 그리고 같은 점들의 글자 표기.
 *   클릭 = 점 추가(이어서 끌기), 끌기 = 이동, 더블클릭 = 삭제(점 하나는 남음), 글자 = "t v; t v" (떠날 때 적용).
 */

import { envelopeValue } from '../core/envelope.js';

const HIT = 7; // px / 점을 잡는 반경

/**
 * @param o.getEnv    () → the envelope { path, on, points } as it is now in the scene (it is replaced on every change)
 * @param o.setPoints (points) → write them into the scene and announce the change
 * @param o.getSpan   () → seconds shown (from 0)
 * @param o.getTime   () → playhead, seconds
 * @param o.min, o.max  the control's limits (either may be undefined)
 * @param o.title     text before the strip
 * @param o.fmt       number → text
 * Returns { root, draw }.
 */
export function createEnvelopeEditor({ getEnv, setPoints, getSpan, getTime, min, max, title, fmt, hint }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'env-strip';
  const text = document.createElement('input');
  text.type = 'text'; text.className = 'env-text'; text.spellcheck = false; text.title = hint || '';
  const head = document.createElement('div');
  head.className = 'env-head';
  const name = document.createElement('span'); name.textContent = title;
  const now = document.createElement('span'); now.className = 'muted';
  head.append(name, now);
  const root = document.createElement('div');
  root.className = 'env';
  root.append(head, canvas, text);

  let frozen = null; // value range kept while dragging / 끄는 동안 고정한 값 범위
  let drag = -1;

  const range = () => {
    if (frozen) return frozen;
    const pts = getEnv()?.points || [];
    let lo = Number.isFinite(min) ? min : Math.min(...pts.map((p) => p[1]));
    let hi = Number.isFinite(max) ? max : Math.max(...pts.map((p) => p[1]));
    if (!Number.isFinite(lo)) lo = 0;
    if (!Number.isFinite(hi)) hi = 1;
    if (!(Number.isFinite(min) && Number.isFinite(max))) {
      const pad = Math.max(hi - lo, Math.abs(hi) * 0.5, Math.abs(lo) * 0.5, 1) * 0.25;
      if (!Number.isFinite(min)) lo -= pad;
      if (!Number.isFinite(max)) hi += pad;
    }
    return [lo, hi > lo ? hi : lo + 1];
  };
  const span = () => Math.max(0.1, getSpan(), ...(getEnv()?.points || []).map((p) => p[0]));
  const toX = (tt, W) => 4 + ((W - 8) * tt) / span();
  const toY = (v, H, [lo, hi]) => H - 4 - ((H - 8) * (v - lo)) / (hi - lo);
  const fromX = (x, W) => Math.max(0, ((x - 4) / (W - 8)) * span());
  const fromY = (y, H, [lo, hi]) => { let v = lo + ((H - 4 - y) / (H - 8)) * (hi - lo); if (Number.isFinite(min)) v = Math.max(min, v); if (Number.isFinite(max)) v = Math.min(max, v); return v; };

  function draw() {
    const e = getEnv();
    if (!e) return;
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth || 240, H = canvas.clientHeight || 56;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const css = getComputedStyle(canvas);
    const ink = css.getPropertyValue('--accent').trim() || '#6cf';
    const line = css.getPropertyValue('--line').trim() || '#444';
    const muted = css.getPropertyValue('--muted').trim() || '#888';
    const r = range();
    g.strokeStyle = line; g.lineWidth = 1;
    if (r[0] < 0 && r[1] > 0) { const y = toY(0, H, r); g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    // a second line every second / 1초마다 세로선
    const S = span();
    const every = S > 60 ? 10 : S > 12 ? 2 : 1;
    g.globalAlpha = 0.5;
    for (let s = every; s < S; s += every) { const x = toX(s, W); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    g.globalAlpha = 1;
    const pts = e.points;
    g.strokeStyle = ink; g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(0, toY(pts[0][1], H, r));
    for (const [tt, v] of pts) g.lineTo(toX(tt, W), toY(v, H, r));
    g.lineTo(W, toY(pts[pts.length - 1][1], H, r));
    g.stroke();
    g.fillStyle = ink;
    pts.forEach(([tt, v], i) => { g.beginPath(); g.arc(toX(tt, W), toY(v, H, r), i === drag ? 4.5 : 3.5, 0, 7); g.fill(); });
    const tNow = getTime();
    if (Number.isFinite(tNow)) {
      const x = toX(tNow, W);
      g.strokeStyle = muted; g.lineWidth = 1; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
      now.textContent = `${fmt(tNow)} s → ${fmt(envelopeValue(pts, tNow))}`;
    }
    g.fillStyle = muted; g.font = '10px system-ui, sans-serif';
    g.fillText(fmt(r[1]), 6, 11); g.fillText(fmt(r[0]), 6, H - 6);
    g.textAlign = 'right'; g.fillText(`${fmt(S)} s`, W - 6, H - 6); g.textAlign = 'left';
    if (document.activeElement !== text) text.value = pts.map(([tt, v]) => `${fmt(tt)} ${fmt(v)}`).join('; ');
  }

  const local = (ev) => { const b = canvas.getBoundingClientRect(); return [ev.clientX - b.left, ev.clientY - b.top, b.width, b.height]; };
  const hit = (x, y, W, H) => {
    const r = range();
    const pts = getEnv()?.points || [];
    let best = -1, bd = HIT;
    pts.forEach(([tt, v], i) => { const d = Math.hypot(toX(tt, W) - x, toY(v, H, r) - y); if (d <= bd) { bd = d; best = i; } });
    return best;
  };
  canvas.addEventListener('pointerdown', (ev) => {
    const e = getEnv();
    if (!e || ev.button !== 0) return;
    const [x, y, W, H] = local(ev);
    frozen = range();
    let i = hit(x, y, W, H);
    if (i < 0) {
      const p = [fromX(x, W), fromY(y, H, frozen)];
      const pts = [...e.points.map((q) => q.slice()), p].sort((a, b) => a[0] - b[0]);
      setPoints(pts);
      i = pts.indexOf(p);
    }
    drag = i;
    canvas.setPointerCapture(ev.pointerId);
    draw();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (drag < 0) { const [x, y, W, H] = local(ev); canvas.style.cursor = hit(x, y, W, H) >= 0 ? 'grab' : 'crosshair'; return; }
    const e = getEnv();
    if (!e) return;
    const [x, y, W, H] = local(ev);
    const p = [fromX(x, W), fromY(y, H, frozen)];
    const pts = e.points.map((q) => q.slice());
    pts[drag] = p;
    pts.sort((a, b) => a[0] - b[0]);
    drag = pts.indexOf(p);
    setPoints(pts);
    draw();
  });
  const end = () => { drag = -1; frozen = null; draw(); };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('dblclick', (ev) => {
    const e = getEnv();
    if (!e || e.points.length < 2) return;
    const [x, y, W, H] = local(ev);
    const i = hit(x, y, W, H);
    if (i < 0) return;
    setPoints(e.points.filter((_, k) => k !== i).map((q) => q.slice()));
    draw();
  });
  text.addEventListener('change', () => {
    const pts = text.value.split(/[;\n]/).map((s) => s.trim().split(/[\s,:]+/).map(Number)).filter((p) => p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .map(([tt, v]) => [Math.max(0, tt), Number.isFinite(min) ? Math.max(min, Number.isFinite(max) ? Math.min(max, v) : v) : Number.isFinite(max) ? Math.min(max, v) : v]);
    if (pts.length) setPoints(pts.sort((a, b) => a[0] - b[0]));
    text.blur();
    draw();
  });
  requestAnimationFrame(draw); // after the strip has its size / 크기가 정해진 뒤
  return { root, draw };
}

/**
 * The editor under a control whose switch box is ticked (a switch track, core/envelope.js): a strip with the
 * stretches of time each value holds, a mark where each one starts, and the playhead; a list that sets the value of
 * the chosen mark; and the same points as text.
 *   click on the strip       add a switch there (to the next value in the list), chosen
 *   click / drag a mark      choose it / move it in time
 *   double-click a mark      remove it (one mark always stays)
 *   text                     "t value; t value; …" (seconds, value as listed), applied when the field is left
 * 전환 상자를 켠 조절기 아래의 편집기: 값마다 유지되는 구간, 각 구간이 시작하는 표시, 재생 머리. 목록은 고른 표시부터의 값.
 *   띠 클릭 = 전환 추가(목록의 다음 값), 표시 클릭·끌기 = 고르기·이동, 표시 더블클릭 = 삭제(하나는 남음), 글자 = "t 값; t 값".
 *
 * @param o.options   [[value, label], …] the values the track may take
 * @param o.getEnv, o.setPoints, o.getSpan, o.getTime, o.title, o.fmt, o.hint   as createEnvelopeEditor
 * @param o.fromText  text before the list / 목록 앞 글자
 * @param o.onDragEnd called when a drag on the strip ends / 끌기가 끝났을 때
 * Returns { root, draw }.
 */
const chosenMark = new Map(); // path → index of the chosen mark, kept when the panels are rebuilt / 다시 그려도 유지
let switchDrag = false;
/** Is a mark of a switch strip being dragged? (the panels wait to be rebuilt) / 전환 표시를 끄는 중인가 */
export const switchDragging = () => switchDrag;

export function createSwitchEditor({ options, getEnv, setPoints, getSpan, getTime, title, fmt, hint, fromText, onDragEnd }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'env-strip sw-strip';
  const text = document.createElement('input');
  text.type = 'text'; text.className = 'env-text'; text.spellcheck = false; text.title = hint || '';
  const head = document.createElement('div');
  head.className = 'env-head';
  const name = document.createElement('span'); name.textContent = title;
  const pick = document.createElement('select');
  options.forEach(([, label], i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = label; pick.append(o); });
  const from = document.createElement('label'); from.className = 'sw-pick';
  const fromLabel = document.createElement('span'); fromLabel.textContent = fromText || '';
  from.append(fromLabel, pick);
  const now = document.createElement('span'); now.className = 'muted';
  head.append(name, now);
  const root = document.createElement('div');
  root.className = 'env sw';
  root.append(head, from, canvas, text);

  const path = () => getEnv()?.path || '';
  const idx = (v) => options.findIndex(([o]) => o === v);
  const label = (v) => options[idx(v)]?.[1] ?? String(v);
  const chosen = () => { const n = getEnv()?.points.length || 0; return Math.min(n - 1, Math.max(0, chosenMark.get(path()) ?? 0)); };
  const choose = (i) => chosenMark.set(path(), i);
  let drag = -1;

  const span = () => Math.max(0.1, getSpan(), ...(getEnv()?.points || []).map((p) => p[0]));
  const toX = (tt, W) => 4 + ((W - 8) * tt) / span();
  const fromX = (x, W) => Math.max(0, ((x - 4) / (W - 8)) * span());
  const hue = (v) => (idx(v) * 360) / Math.max(1, options.length) + 200;

  function draw() {
    const e = getEnv();
    if (!e) return;
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth || 240, H = canvas.clientHeight || 34;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const css = getComputedStyle(canvas);
    const ink = css.getPropertyValue('--accent').trim() || '#6cf';
    const muted = css.getPropertyValue('--muted').trim() || '#888';
    const pts = e.points;
    const sel = chosen();
    g.font = '10px system-ui, sans-serif'; g.textBaseline = 'middle';
    pts.forEach(([tt, v], i) => {
      const x0 = i === 0 ? 0 : toX(tt, W), x1 = i + 1 < pts.length ? toX(pts[i + 1][0], W) : W;
      g.fillStyle = `hsla(${hue(v)}, 45%, 45%, ${i === sel ? 0.55 : 0.32})`;
      g.fillRect(x0, 6, Math.max(1, x1 - x0), H - 12);
      g.save(); g.beginPath(); g.rect(x0, 0, Math.max(0, x1 - x0 - 2), H); g.clip();
      g.fillStyle = '#e8e8e8'; g.fillText(label(v), Math.max(x0, toX(tt, W)) + 5, H / 2);
      g.restore();
    });
    pts.forEach(([tt], i) => {
      const x = toX(tt, W);
      g.strokeStyle = ink; g.lineWidth = i === sel ? 2.5 : 1.5;
      g.beginPath(); g.moveTo(x, 2); g.lineTo(x, H - 2); g.stroke();
      g.fillStyle = ink; g.beginPath(); g.moveTo(x - 4, 0); g.lineTo(x + 4, 0); g.lineTo(x, 6); g.fill();
    });
    const tNow = getTime();
    if (Number.isFinite(tNow)) {
      const x = toX(tNow, W);
      g.strokeStyle = muted; g.lineWidth = 1; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
      let k = 0; for (let i = 0; i < pts.length; i++) if (pts[i][0] <= tNow) k = i;
      now.textContent = `${fmt(tNow)} s → ${label(pts[k][1])}`;
    }
    g.fillStyle = muted; g.textAlign = 'right'; g.textBaseline = 'alphabetic'; g.fillText(`${fmt(span())} s`, W - 4, H - 2); g.textAlign = 'left';
    if (document.activeElement !== pick) pick.value = String(Math.max(0, idx(pts[sel][1])));
    if (document.activeElement !== text) text.value = pts.map(([tt, v]) => `${fmt(tt)} ${v}`).join('; ');
  }

  const local = (ev) => { const b = canvas.getBoundingClientRect(); return [ev.clientX - b.left, b.width]; };
  const hit = (x, W) => {
    let best = -1, bd = HIT;
    (getEnv()?.points || []).forEach(([tt], i) => { const d = Math.abs(toX(tt, W) - x); if (d <= bd) { bd = d; best = i; } });
    return best;
  };
  canvas.addEventListener('pointerdown', (ev) => {
    const e = getEnv();
    if (!e || ev.button !== 0) return;
    const [x, W] = local(ev);
    let i = hit(x, W);
    if (i < 0) {
      const tt = fromX(x, W);
      let k = 0; for (let j = 0; j < e.points.length; j++) if (e.points[j][0] <= tt) k = j;
      const p = [tt, options[(idx(e.points[k][1]) + 1) % options.length][0]];
      const pts = [...e.points.map((q) => q.slice()), p].sort((a, b) => a[0] - b[0]);
      i = pts.indexOf(p);
      choose(i);
      setPoints(pts);
    } else choose(i);
    drag = i; switchDrag = true;
    canvas.setPointerCapture(ev.pointerId);
    draw();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (drag < 0) { const [x, W] = local(ev); canvas.style.cursor = hit(x, W) >= 0 ? 'ew-resize' : 'copy'; return; }
    const e = getEnv();
    if (!e) return;
    const [x, W] = local(ev);
    const pts = e.points.map((q) => q.slice());
    const p = pts[drag];
    p[0] = fromX(x, W);
    pts.sort((a, b) => a[0] - b[0]);
    drag = pts.indexOf(p);
    choose(drag);
    setPoints(pts);
    draw();
  });
  const end = () => { if (drag < 0) return; drag = -1; switchDrag = false; draw(); onDragEnd?.(); };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('dblclick', (ev) => {
    const e = getEnv();
    if (!e || e.points.length < 2) return;
    const [x, W] = local(ev);
    const i = hit(x, W);
    if (i < 0) return;
    choose(Math.max(0, i - 1));
    setPoints(e.points.filter((_, k) => k !== i).map((q) => q.slice()));
    draw();
    onDragEnd?.();
  });
  pick.addEventListener('change', () => {
    const e = getEnv();
    if (!e) return;
    const pts = e.points.map((q) => q.slice());
    pts[chosen()][1] = options[+pick.value][0];
    setPoints(pts);
    pick.blur();
    draw();
    onDragEnd?.();
  });
  text.addEventListener('change', () => {
    const find = (s) => options.find(([v, l]) => String(v) === s || l === s)?.[0];
    const pts = text.value.split(/[;\n]/).map((s) => s.trim()).filter(Boolean).map((s) => {
      const m = s.match(/^(\S+)\s+(.+)$/);
      return m ? [+m[1], find(m[2].trim())] : null;
    }).filter((p) => p && Number.isFinite(p[0]) && p[1] !== undefined).map(([tt, v]) => [Math.max(0, tt), v]);
    if (pts.length) setPoints(pts.sort((a, b) => a[0] - b[0]));
    text.blur();
    draw();
    onDragEnd?.();
  });
  requestAnimationFrame(draw);
  return { root, draw };
}
