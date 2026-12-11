/**
 * Microphony — ui/viewport.js
 * The 3-D viewport of the monitor, following the conventions of 3-D modelling programs: an orbiting camera,
 * a floor grid at z = 0, axis colours x red / y green / z blue, view presets, selection and a move gizmo.
 * It shows the scene's coordinates as they are. In a curved geometry that is a chart, not a view from outside:
 * straight lines here are not the straight lines of the space.
 * 모니터의 3차원 뷰포트. 장면 좌표를 그대로 그림: 휜 기하에서는 바깥에서 본 모습이 아니라 좌표 그림.
 *
 *   drag the background        orbit            Shift + drag, or right drag    pan
 *   wheel                      zoom             click an object                select
 *   drag an object             move it level (or in the view plane when looking from the side)
 *   drag a gizmo arrow         move along that axis          drag the listener's nose     turn
 *   keys: 7 top · 1 front · 3 right · 5 perspective/orthographic · . frame the selection · Home frame all
 *         9 auto-turn: off → turn → rock → off
 *
 * Auto-turn (a viewing aid, not saved in the scene): the camera keeps orbiting about its target, either all the way
 * round (`turn`) or swinging ±ROCK degrees (`rock`) — the parallax makes depth readable on a flat screen. It adds to
 * the azimuth, so dragging still orbits while it runs; it waits while a drag is held and in the listener's view.
 * 자동 회전(장면에 저장되지 않는 보기 도구): 카메라가 목표점 둘레를 계속 돌거나(turn) ±ROCK도로 흔들림(rock).
 *
 * Three more ways of looking, besides the listener's view (ui/inside.js): / 그 밖의 세 가지 보기
 *   outside (key 4)   the world as a shape in a larger flat space (ui/outside.js); Alt + drag turns S³ in its
 *                     fourth direction. Things are selected here, not moved.
 *   unfolded (key 6)  a closed flat world laid out as its copies: the cells next to this one, and in each the
 *                     copies of the sources and of the listener — where the images come from.
 *   behind (key 2)    the camera follows the listener from behind and above, and turns with it.
 */

import { t } from '../core/i18n.js';
import { isMoving, sourcePositionAt } from '../core/scene.js';
import { makeSourcePositionAt, sourceEnvelopes } from '../core/envelope.js';
import { expMap, isCurved } from '../engine/geometry.js';
import { spaceLattice } from './lattice.js';
import { latticeVectors, makeShape, worldAxes } from '../engine/world.js';
import { createInsideView, shortestSight } from './inside.js';
import { outsideMap } from './outside.js';
import { RANGE, brightness, flashShell, laserPath } from './light.js';
import { AXIS_NAMES, axesLabel, axisCount, displayPoint, droppedAxes, droppedOffset, padRange, validAxes } from './axes.js';
import { floorAxes, VIEWS, cameraFrame, frameSphere, makeCamera, makeProjector, rayAxis, rayPlane } from './camera.js';

const COL = {
  bg: '#14161a', grid: '#1f232a', gridStrong: '#2a2f38', text: '#8b93a1', wall: '#d8dde6',
  source: '#f2b35d', sourceSel: '#ffd9a0', listener: '#6fd3c7', path: '111, 211, 199', image: '242, 179, 93',
  lattice: '#f5d64e', // the space lattice / 공간 격자
  axis: ['#e0605a', '#7fbf5a', '#5a8fe0', '#b98be8', '#e07fb4'], // x y z w v
  plus: '#ff9166', minus: '#6aa8ff', // offset along an axis that is not shown / 보이지 않는 축 방향의 차이
};
const AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const ROCK = 25; // auto-turn rock: half the swing, degrees / 흔들기 진폭 (도)
const GIZMO = 62; // arrow length in pixels / 화살표 길이 (화소)
const DASH = { hard: [], soft: [2, 4], wrap: [9, 6], flip: [9, 4, 2, 4] };

/** The point of the cell at fractions (f0, f1, f2) of its three edges. / 칸의 세 변을 따라 (f0, f1, f2)만큼 간 점 */
const cellPoint = (V, f0, f1, f2) => [0, 1, 2].map((x) => f0 * V[0][x] + f1 * V[1][x] + f2 * V[2][x]);

function setupCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(50, canvas.clientWidth), h = Math.max(50, canvas.clientHeight);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h };
}
const niceStep = (span, target) => { const raw = span / target; const p = Math.pow(10, Math.floor(Math.log10(raw))); const m = raw / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; };

export function createViewport({ canvas, getState, getCursor = () => null, getTime = () => null, onMoveSource, onMoveListener, onYaw, onSelect, onDragEnd, onViewChange, onCamera }) {
  const cam = makeCamera();
  let fitted = false;
  let drag = null;
  let listenerSelected = false;
  let hover = false;
  const overlay = { paths: true, front: true, trail: true, lattice: false, mesh: false, latticeSize: 2.5, latticeWidth: 0.8 }; // view aids, not saved in the scene / 보기 도구, 장면에 저장 안 함
  const insideView = createInsideView();
  // probe light from the listener (ui/light.js): speeds in m/s, `half` = metres over which it halves / 청자에서 쏘는 탐사광
  const light = { laser: false, flash: false, laserSpeed: 8, flashSpeed: 4, loop: true, half: 10 };
  let lightT0 = 0, lightRaf = 0, laserCache = null;
  const lightDir = (scene) => { const y = (scene.listener.yaw * Math.PI) / 180, p = (look.pitch * Math.PI) / 180; return [Math.sin(y) * Math.cos(p), Math.cos(y) * Math.cos(p), Math.sin(p)]; };
  /** How far each light has got; null when it is off or spent. / 각 빛이 간 거리 */
  function lightState() {
    const t = (performance.now() - lightT0) / 1000, range = RANGE * light.half;
    const at = (on, speed, stay) => { if (!on) return null; const s = t * speed; return light.loop ? s % range : s <= range ? s : stay ? range : null; };
    const moving = (light.laser && (light.loop || t * light.laserSpeed <= range)) || (light.flash && (light.loop || t * light.flashSpeed <= range));
    return { laser: at(light.laser, light.laserSpeed, true), flash: at(light.flash, light.flashSpeed, false), moving };
  }
  function lightTick() { lightRaf = 0; draw(); }
  // auto-turn: `speed` in degrees per second (for rock, the fastest point of the swing) / 자동 회전: 초당 각도
  const spin = { mode: 'off', speed: 12 };
  let spinRaf = 0, spinLast = 0, spinPhase = 0;
  function spinTick(now) {
    spinRaf = 0;
    if (spin.mode === 'off') return;
    const dt = Math.min(0.1, Math.max(0, (now - spinLast) / 1000));
    spinLast = now;
    const holding = !!drag;
    if (!look.on && !holding && dt > 0) {
      let d;
      if (spin.mode === 'turn') d = spin.speed * dt;
      else { // peak speed of ROCK·sin(ωt) is ROCK·ω degrees per second / 흔들림의 최고 속도
        const w = spin.speed / ROCK, p0 = spinPhase;
        spinPhase = (spinPhase + w * dt) % (2 * Math.PI); d = ROCK * (Math.sin(spinPhase) - Math.sin(p0)); }
      cam.azimuth = ((cam.azimuth + d + 540) % 360) - 180;
      if (mode === 'third') third.offset += d;
      if (cam.ortho) { cam.ortho = false; onViewChange?.(); } // turning leaves an axis view, as orbiting does / 축 보기에서 돌면 원근으로
      draw();
    }
    spinRaf = requestAnimationFrame(spinTick);
  }
  function setSpin(patch) {
    if (patch.mode && patch.mode !== spin.mode) spinPhase = 0;
    Object.assign(spin, patch);
    spin.speed = Math.min(90, Math.max(1, +spin.speed || 12));
    if (spin.mode !== 'off' && !spinRaf) { spinLast = performance.now(); spinPhase = 0; spinRaf = requestAnimationFrame(spinTick); }
    if (spin.mode === 'off' && spinRaf) { cancelAnimationFrame(spinRaf); spinRaf = 0; }
    onViewChange?.();
  }
  /** Where the light starts: the listener, with its w and v in a world of more than three axes. / 빛의 출발점 */
  const lightFrom = (scene) => scene.listener.position.slice(0, axisCount(scene.world));
  function laserOf(scene, lp, unfold = false) {
    const dir = lightDir(scene);
    const key = JSON.stringify([scene.world.geometry, scene.world.shape, lp, dir, light.half, unfold]);
    if (!laserCache || laserCache.key !== key) laserCache = { key, ...laserPath(scene.world, lp, dir, light.half, { unfold }) };
    return laserCache;
  }
  let mode = 'chart'; // 'chart' | 'outside' | 'unfold' | 'third' / 보기 방식
  let turn4 = 0; // outside view of S³: rotation in the (z, fourth axis) plane, degrees / S³를 넷째 방향으로 돌린 각
  const third = { offset: 0 }; // behind view: camera azimuth relative to the listener's facing / 청자 방향에 대한 카메라 방위
  const savedCams = {};
  const outside = (scene) => (mode === 'outside' ? outsideMap(scene.world, { turn: turn4 }) : null);
  // Worlds with more than three axes (ui/axes.js): the three that are shown. The camera then lives in those three
  // coordinates. Only the plain view takes another choice than x y z. / 축이 셋보다 많은 세계에서 보여 줄 세 축
  let axesPick = [0, 1, 2], chartAxesKey = '0,1,2';
  const shownAxes = (scene) => (mode === 'chart' ? validAxes(axesPick, axisCount(scene.world)) : [0, 1, 2]);
  const isXYZ = (S) => S[0] === 0 && S[1] === 1 && S[2] === 2;
  /** The projector of the current view: through the outside map when there is one, or onto the shown axes. / 지금 보기의 투영기 */
  function projector(scene, w, h) {
    if (mode === 'third') { cam.target = listenerAt(scene); cam.azimuth = third.offset - scene.listener.yaw; }
    const P0 = makeProjector(cam, w, h), M = outside(scene), S = shownAxes(scene);
    const v = [0, 0, 0];
    if (M) return { P: { ...P0, project: (p, out) => P0.project(M.map(p, v), out) }, P0, M, S };
    if (isXYZ(S)) return { P: P0, P0, M, S };
    return { P: { ...P0, project: (p, out) => P0.project(displayPoint(p, S, v), out) }, P0, M, S };
  }
  /** Copies of the cell around the one the scene is in, for the unfolded view: [i, j, k] without [0, 0, 0]. / 펼친 보기의 이웃 칸 */
  function neighbours(scene) {
    const axes = worldAxes(scene.world), sh = scene.world.shape;
    if (mode !== 'unfold' || !axes.some((b) => b !== 'open') || !Array.isArray(sh.size)) return [];
    const n = axes.map((b, ax) => (b === 'open' ? 0 : ax === 2 ? 1 : 2)), out = [];
    for (let i = -n[0]; i <= n[0]; i++) for (let j = -n[1]; j <= n[1]; j++) for (let k = -n[2]; k <= n[2]; k++) if (i || j || k) out.push([i, j, k]);
    return out;
  }
  const look = { on: false, pitch: 0, fov: 80 }; // the listener's view; yaw is the listener's own / 청자 시점. 좌우 각은 청자의 방향 그대로
  let pathCache = null, frontCache = null, latticeCache = null;

  /** The arrivals as the geodesics they travelled, from the listener back to the source. / 도착들이 실제로 지나온 측지선 */
  function geodesicPaths(scene, last, lp, scale) {
    if (pathCache && pathCache.last === last) return pathCache.lines;
    const mk = last.markers, n = Math.min(70, mk.length / 5), lines = [];
    for (let i = 0; i < n; i++) {
      const d = [mk[i * 5] - lp[0], mk[i * 5 + 1] - lp[1], mk[i * 5 + 2] - lp[2]];
      const L = Math.hypot(d[0], d[1], d[2]);
      if (!(L > 1e-9)) { lines.push(null); continue; }
      d[0] /= L; d[1] /= L; d[2] /= L;
      // steps short against the curvature, or a path that goes round many times is drawn as chords; a very long one is
      // drawn only as far as 400 steps reach (the rest retraces it) / 곡률보다 짧은 걸음. 아주 긴 경로는 400걸음까지만
      const step = Math.min(1 / 3, scale / 8), N = Math.max(24, Math.min(400, Math.ceil(L / step))), pts = [];
      const shown = Math.min(L, N * step);
      for (let k = 0; k <= N; k++) pts.push(expMap(scene.world, lp, d, (shown * k) / N));
      lines.push(pts);
    }
    pathCache = { last, lines };
    return lines;
  }
  /** The wavefront: the points a pulse from `from` has reached after travelling `radius`. Rings of a globe. / 파면: 충격음이 radius만큼 간 자리 */
  function wavefront(scene, from, radius) {
    const key = `${scene.world.geometry.type}|${scene.world.geometry.radius}|${scene.world.geometry.kappa}|${scene.world.geometry.tau}|${scene.world.geometry.kappa2}|${scene.world.geometry.stretch}|${scene.world.geometry.shear}|${scene.world.geometry.flatAxes}|${from.join(',')}|${radius}`;
    if (frontCache && frontCache.key === key) return frontCache.lines;
    const lines = [];
    for (let j = 1; j < 12; j++) { // parallels / 위선
      const th = (j * Math.PI) / 12, pts = [];
      for (let k = 0; k <= 72; k++) { const ph = (k * Math.PI) / 36; pts.push(expMap(scene.world, from, [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)], radius)); }
      lines.push(pts);
    }
    for (let k = 0; k < 12; k++) { // meridians / 경선
      const ph = (k * Math.PI) / 6, pts = [];
      for (let j = 0; j <= 48; j++) { const th = (j * Math.PI) / 48; pts.push(expMap(scene.world, from, [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)], radius)); }
      lines.push(pts);
    }
    frontCache = { key, lines };
    return lines;
  }
  canvas.tabIndex = 0;

  function trajectory(src, tmp, scene) {
    const env = scene ? sourceEnvelopes(scene, src).motion : [];
    const lead = scene && src.pair ? scene.sources.find((x) => x.id === src.pair.of && !x.pair) : null;
    if (lead && !env.length) { // a follower of a pair: its leader's path, moved by the offset / 쌍의 따라가는 음원: 이끄는 음원의 길을 간격만큼 옮김
      const pts = trajectory(lead, tmp, scene);
      return pts && pts.map((q) => q.map((v, k) => v + (src.pair.offset[k] || 0)));
    }
    if (env.length) { // position or motion follows envelopes: draw it over the span of their points / 엔벨로프가 움직이는 음원
      const at = makeSourcePositionAt(scene, src, sourcePositionAt);
      const ts = env.flatMap((e) => e.points.map((q) => q[0]));
      const a = Math.min(0, ...ts), b = Math.max(a + 0.1, ...ts, isMoving(src) ? (src.motion.start || 0) + (src.motion.duration || Math.abs(src.motion.period) || 0) : 0);
      const pts = [];
      for (let i = 0; i <= 96; i++) { at(a + ((b - a) * i) / 96, tmp); pts.push([tmp[0], tmp[1], tmp[2], tmp[3], tmp[4]]); }
      return pts;
    }
    if (!isMoving(src)) return null;
    const m = src.motion;
    const span = m.type === 'line' ? m.duration : m.type === 'orbit' ? Math.abs(m.period) : (m.xyz.length / 3 - 1) / m.rate;
    const pts = [];
    for (let i = 0; i <= 72; i++) { sourcePositionAt(src, m.start + (span * i) / 72, tmp); pts.push([tmp[0], tmp[1], tmp[2], tmp[3], tmp[4]]); }
    return pts;
  }
  const listenerAt = (scene) => {
    const sh = scene.world.shape;
    return scene.listener.type === 'wall' && !worldAxes(scene.world).includes('open') ? cellPoint(latticeVectors(sh), 0.5, 0.5, 0.5) : scene.listener.position.slice(0, 3);
  };
  /** The listener's place with its extra coordinates. / 추가 좌표까지 포함한 청자 위치 */
  const listenerFull = (scene) => { const p = listenerAt(scene), q = scene.listener.position; return [p[0], p[1], p[2], q[3] || 0, q[4] || 0]; };

  function bounds(scene, onlySelection) {
    const pts = [];
    const tmp = new Float64Array(5);
    const st = getState();
    if (onlySelection) {
      const s = scene.sources.find((v) => v.id === st.selected);
      pts.push(listenerSelected || !s ? listenerFull(scene) : Array.from(s.position));
      return { pts, margin: 2 };
    }
    const axes = worldAxes(scene.world), sh = scene.world.shape;
    if (axes.some((b) => b !== 'open')) {
      const V = latticeVectors(sh);
      for (let i = 0; i < 8; i++) pts.push(cellPoint(V, i & 1, (i >> 1) & 1, (i >> 2) & 1));
      for (const c of neighbours(scene)) pts.push(cellPoint(V, c[0] + 0.5, c[1] + 0.5, c[2] + 0.5));
    }
    if (sh.type === 'walls' && scene.world.geometry.type === 'euclid') for (const w of sh.walls) pts.push(...w.points);
    pts.push(listenerFull(scene));
    for (const s of scene.sources) { pts.push(Array.from(s.position)); const tr = trajectory(s, tmp, scene); if (tr) pts.push(...tr); }
    return { pts, margin: axes.every((b) => b === 'open') ? 2 : 0.3 };
  }
  function frame(onlySelection = false) {
    const { scene } = getState();
    const M = outside(scene);
    if (M && !onlySelection) { frameSphere(cam, M.centre, M.radius, canvas.clientWidth / Math.max(1, canvas.clientHeight)); fitted = true; return; }
    const { pts: raw, margin } = bounds(scene, onlySelection);
    const S = shownAxes(scene);
    const pts = M ? raw.map((p) => M.map(p, [0, 0, 0])) : raw.map((p) => displayPoint(p, S)); // the camera lives in the shown coordinates / 카메라는 보이는 좌표에 있음
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of pts) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
    const c = [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2);
    const r = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 + margin;
    frameSphere(cam, c, r, canvas.clientWidth / Math.max(1, canvas.clientHeight));
    fitted = true;
  }

  // ───────────────────────────── camera by numbers / 숫자로 정하는 카메라
  // The anchor is the point the distance is measured from: the orbit target, the listener or the selected source.
  // 거리의 기준점: 궤도 목표점, 청자, 선택한 음원.
  const camAnchor = { kind: 'target' };
  function anchorPoint(scene) {
    let p = null;
    if (camAnchor.kind === 'listener') p = listenerFull(scene);
    else if (camAnchor.kind === 'source') { const s = scene.sources.find((v) => v.id === getState().selected); if (s) p = s.position; }
    if (!p) return cam.target.slice();
    const M = outside(scene); // seen from outside, the camera lives in the mapped space / 바깥 보기에서는 사상된 공간
    return M ? M.map(p, [0, 0, 0]) : displayPoint(p, shownAxes(scene));
  }
  /** Put the eye at `eye`, looking at `target`. / 눈을 eye에 두고 target을 바라보게 */
  function aim(eye, target) {
    const d = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]], n = Math.hypot(d[0], d[1], d[2]);
    if (!(n > 1e-6)) return false;
    const f = d.map((v) => v / n), el = Math.asin(Math.max(-1, Math.min(1, -f[2])));
    cam.target = target.slice(); cam.distance = n; cam.elevation = (el * 180) / Math.PI;
    if (Math.hypot(f[0], f[1]) > 1e-9) cam.azimuth = (Math.atan2(-f[0], f[1]) * 180) / Math.PI;
    if (mode === 'third') third.offset = cam.azimuth + getState().scene.listener.yaw;
    return true;
  }
  /** The behind view keeps its target on the listener; another anchor lets go of it, as the axis views do. / 청자 뒤 보기는 청자 기준만 */
  function leaveThirdFor(kind) { if (mode === 'third' && kind !== 'listener') { savedCams.third = null; mode = 'chart'; onViewChange?.(); } }
  const camApi = {
    eye() { return cameraFrame(cam).eye; },
    setEye(eye) { const { scene } = getState(); if (mode === 'third') cam.target = listenerAt(scene); if (!aim(eye, cam.target)) return; if (look.on) { look.on = false; onViewChange?.(); } draw(); },
    anchor: () => camAnchor.kind,
    setAnchor(kind) { camAnchor.kind = kind; draw(); },
    /** Distance from the eye to the anchor. / 눈에서 기준점까지의 거리 */
    anchorDistance() { const e = cameraFrame(cam).eye, a = anchorPoint(getState().scene); return Math.hypot(e[0] - a[0], e[1] - a[1], e[2] - a[2]); },
    /** Move along the line of sight so that the anchor is `d` metres away and in the centre. / 기준점을 가운데 두고 거리 d로 */
    setAnchorDistance(d) {
      leaveThirdFor(camAnchor.kind);
      const { scene } = getState();
      cam.target = mode === 'third' ? listenerAt(scene) : anchorPoint(scene);
      cam.distance = Math.min(1e5, Math.max(0.05, d));
      draw();
    },
    /** One step of the ± buttons: a round step about a tenth of the distance. / ± 버튼 한 칸: 거리의 약 1/10 */
    step() { return niceStep(Math.max(0.05, this.anchorDistance()), 10); },
    reset() {
      look.on = false;
      Object.assign(cam, makeCamera());
      if (mode === 'third') { third.offset = 0; Object.assign(cam, { elevation: 22, distance: 7, ortho: false }); } else frame();
      draw(); onViewChange?.();
    },
  };

  // ───────────────────────────── drawing
  function draw() { drawScene(); onCamera?.(); }
  function drawScene() {
    const st = getState();
    const { scene, selected, last } = st;
    const { g, w, h } = setupCanvas(canvas);
    if (!fitted) frame();
    if (look.on) {
      const ls = lightState();
      const beam = ls.laser != null ? { path: laserOf(scene, scene.listener.position.slice(0, 3)), head: ls.laser, half: light.half } : null;
      const flash = ls.flash != null && ls.flash > 0 ? { r: ls.flash, range: RANGE * light.half, half: light.half } : null;
      const info = insideView.draw(g, w, h, scene, selected, { yaw: scene.listener.yaw, pitch: look.pitch, fov: look.fov }, COL, beam, flash);
      if (ls.moving && !lightRaf) lightRaf = requestAnimationFrame(lightTick);
      g.fillStyle = COL.text; g.font = '11px system-ui, sans-serif'; g.textBaseline = 'bottom';
      g.fillText(`listener's view · ${Math.round(look.fov)}° · facing ${Math.round(scene.listener.yaw)}°, tilt ${Math.round(look.pitch)}° · ${info.spots} images`, 8, h - 6);
      g.textBaseline = 'top';
      return;
    }
    if (mode === 'chart') { const key = shownAxes(scene).join(); if (key !== chartAxesKey) { chartAxesKey = key; frame(); } } // other axes, other coordinates: frame again / 축이 바뀌면 다시 맞춤
    const { P, P0, M, S } = projector(scene, w, h);
    const AX = !isXYZ(S); // three other axes than x y z are shown / x y z가 아닌 세 축을 보는 중
    const nAx = axisCount(scene.world), dropped = droppedAxes(S, nAx);
    g.fillStyle = COL.bg; g.fillRect(0, 0, w, h);
    g.font = '11px system-ui, sans-serif'; g.textBaseline = 'top'; g.lineCap = 'round';
    const a = [0, 0, 0], b = [0, 0, 0];
    /** A 3-D segment of the picture, clipped at the near plane. / 가까운 면에서 잘라낸 3차원 선분 */
    const rawSeg = (p, q) => {
      P0.project(p, a); P0.project(q, b);
      if (!P.ortho) {
        if (a[2] <= P.near && b[2] <= P.near) return;
        if (a[2] <= P.near || b[2] <= P.near) {
          const t = (P.near * 1.001 - a[2]) / (b[2] - a[2]);
          const m = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])];
          if (a[2] <= P.near) P0.project(m, a); else P0.project(m, b);
        }
      }
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    };
    /** A segment in scene coordinates: in the outside view it is cut fine and each piece carried to the shape. / 장면 좌표의 선분. 바깥 보기에서는 잘게 잘라 모양 위로 옮김 */
    const m0 = [0, 0, 0], m1 = [0, 0, 0];
    const seg = !M ? (AX ? (p, q) => rawSeg(displayPoint(p, S, m0), displayPoint(q, S, m1)) : rawSeg) : (p, q) => {
      const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      const n = Math.max(1, Math.min(240, Math.ceil(Math.hypot(d[0], d[1], d[2]) / (M.scale / 10))));
      M.map(p, m0);
      for (let k = 1; k <= n; k++) {
        M.map([p[0] + (d[0] * k) / n, p[1] + (d[1] * k) / n, p[2] + (d[2] * k) / n], m1);
        rawSeg(m0, m1);
        m0[0] = m1[0]; m0[1] = m1[1]; m0[2] = m1[2];
      }
    };
    const poly = (pts) => { for (let i = 1; i < pts.length; i++) seg(pts[i - 1], pts[i]); };
    /** A curve given in chart coordinates; a jump (the chart of a closed space wraps round) is not drawn. / 좌표로 주어진 곡선. 좌표가 건너뛰는 곳은 긋지 않음 */
    const jump0 = !isCurved(scene.world) ? Infinity : scene.world.geometry.type === 'fibered' ? 1.5 / Math.sqrt(Math.max(Math.abs(scene.world.geometry.kappa), 1e-4)) : scene.world.geometry.type === 'surfaces' ? 1.5 / Math.sqrt(Math.max(Math.abs(scene.world.geometry.kappa), Math.abs(scene.world.geometry.kappa2), 1e-4)) : scene.world.geometry.type === 'solvable' ? 1.5 / Math.max(0.02, ...scene.world.geometry.stretch.map(Math.abs), ...scene.world.geometry.shear.map(Math.abs)) : scene.world.geometry.radius * 1.5;
    const jump = M ? Infinity : jump0; // on the shape a curve does not jump / 모양 위에서는 곡선이 건너뛰지 않음
    const chart = (pts) => { for (let i = 1; i < pts.length; i++) { const p = pts[i - 1], q = pts[i]; if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < jump) seg(p, q); } };
    const visible = (s) => (P.ortho || s[2] > P.near) && s[0] > -40 && s[1] > -40 && s[0] < w + 40 && s[1] < h + 40;

    // floor grid at z = 0, or at 0 of the third shown axis; it is drawn in the shown coordinates / 바닥 격자 (보이는 좌표로 그림)
    const step = niceStep(cam.distance * 1.6, 12);
    const N = 24;
    const gx = Math.round(cam.target[0] / step) * step, gy = Math.round(cam.target[1] / step) * step;
    g.lineWidth = 1;
    if (M) {
      // the lines that show the shape, in place of the floor grid / 바닥 격자 대신 모양을 보여 주는 선
      for (const line of M.guides) {
        g.strokeStyle = line.strong ? '#56606f' : '#343b47'; g.globalAlpha = 1;
        for (let i = 1; i < line.pts.length; i++) (line.display ? rawSeg : seg)(line.pts[i - 1], line.pts[i]);
      }
    }
    for (let i = -N; i <= N && !M; i++) {
      const fade = 1 - Math.abs(i) / (N + 1);
      for (const along of [0, 1]) {
        const v = (along ? gy : gx) + i * step;
        const isAxis = Math.abs(v) < step * 1e-6;
        g.globalAlpha = isAxis ? 0.9 : 0.35 + 0.65 * fade;
        g.strokeStyle = isAxis ? COL.axis[S[along ? 0 : 1]] : Math.round(v / step) % 5 === 0 ? COL.gridStrong : COL.grid;
        if (along) rawSeg([gx - N * step, v, 0], [gx + N * step, v, 0]); else rawSeg([v, gy - N * step, 0], [v, gy + N * step, 0]);
      }
    }
    if (!M) { g.globalAlpha = 0.9; g.strokeStyle = COL.axis[S[2]]; rawSeg([0, 0, 0], [0, 0, step * 2]); }
    g.globalAlpha = 1;

    // the space lattice (ui/lattice.js): spheres and thin lines that show the world itself, apart from the paths
    // 공간 격자: 경로와 별개로 세계 자체를 보여 주는 구와 얇은 선
    if ((overlay.lattice || overlay.mesh) && !AX) {
      const half = 5, c = M ? [0, 0, 0] : [0, 1, 2].map((k) => Math.round(cam.target[k] / step) * step); // the outside view's camera is not in scene coordinates / 바깥 보기의 카메라는 장면 좌표가 아님
      const key = JSON.stringify([scene.world.geometry, c, step]);
      if (!latticeCache || latticeCache.key !== key) latticeCache = { key, ...spaceLattice(scene.world, c, step, half) };
      const fadeAt = (r) => Math.max(0.12, 1 - r / (half + 1.5));
      if (overlay.mesh) {
        g.strokeStyle = COL.lattice; g.lineWidth = overlay.latticeWidth;
        for (const line of latticeCache.lines) { g.globalAlpha = 0.45 * fadeAt(line.r); chart(line); }
      }
      if (overlay.lattice) {
        g.fillStyle = COL.lattice;
        for (const q of latticeCache.pts) {
          P.project(q.p, a);
          if (!visible(a)) continue;
          // a little larger near the camera, as a sphere would be / 카메라에 가까우면 조금 크게
          const rad = overlay.latticeSize * (P.ortho ? 1 : Math.max(0.5, Math.min(2, cam.distance / Math.max(1e-6, a[2]))));
          g.globalAlpha = 0.85 * fadeAt(q.r); g.beginPath(); g.arc(a[0], a[1], rad, 0, 7); g.fill();
        }
      }
      g.globalAlpha = 1;
    }

    // world shape / 세계 모양
    const sh = scene.world.shape, L = sh.size;
    const V = latticeVectors(sh); // edges of the cell: a box, or the parallelepiped of a sheared torus / 칸의 변
    const axes = worldAxes(scene.world);
    const lis = scene.listener;
    const wallListener = lis.type === 'wall';
    if (axes.some((k) => k !== 'open')) {
      g.strokeStyle = wallListener ? COL.listener : COL.wall;
      g.lineWidth = wallListener ? 2.5 : 1.6;
      // the two faces across each closed axis, drawn in that boundary's line style / 닫힌 축마다 마주 보는 두 면
      for (let ax = 0; ax < 3; ax++) {
        if (axes[ax] === 'open') continue;
        g.setLineDash(DASH[axes[ax]]);
        const b1 = (ax + 1) % 3, b2 = (ax + 2) % 3;
        for (const at of [0, 1]) {
          const c = (u, v) => { const f = [0, 0, 0]; f[ax] = at; f[b1] = u; f[b2] = v; return cellPoint(V, f[0], f[1], f[2]); };
          poly([c(0, 0), c(1, 0), c(1, 1), c(0, 1), c(0, 0)]);
        }
      }
      g.setLineDash([]);
      if (AX) {
        // the cell has no end along w and v: lines through its corners run on along a shown extra axis / 칸은 w, v 방향으로 끝이 없음
        g.lineWidth = 1; g.globalAlpha = 0.3; g.setLineDash([2, 5]);
        for (let k = 0; k < 3; k++) {
          if (S[k] < 3) continue;
          for (let i = 0; i < 8; i++) {
            const c = displayPoint(cellPoint(V, i & 1, (i >> 1) & 1, (i >> 2) & 1), S), p = c.slice(), q = c.slice();
            p[k] -= step * 8; q[k] += step * 8;
            rawSeg(p, q);
          }
        }
        g.setLineDash([]); g.globalAlpha = 1; g.lineWidth = wallListener ? 2.5 : 1.6;
      }
      const cells = neighbours(scene);
      if (cells.length) {
        // the copies of the cell, and in each the copies of the sources and of the listener / 칸의 복제들과 그 안의 음원·청자 복제
        g.strokeStyle = COL.wall; g.lineWidth = 1; g.globalAlpha = 0.16;
        for (const c of cells) for (let ax = 0; ax < 3; ax++) for (const u of [0, 1]) for (const v of [0, 1]) {
          const f = [c[0], c[1], c[2]], t = [c[0], c[1], c[2]];
          f[(ax + 1) % 3] += u; t[(ax + 1) % 3] += u; f[(ax + 2) % 3] += v; t[(ax + 2) % 3] += v; t[ax] += 1;
          seg(cellPoint(V, f[0], f[1], f[2]), cellPoint(V, t[0], t[1], t[2]));
        }
        const shape = makeShape(sh), im = [0, 0, 0];
        const inCell = (p) => (shape.wrap ? shape.wrap(p) : p);
        for (const c of cells) {
          for (const s of scene.sources) {
            shape.image(inCell(s.position), c[0], c[1], c[2], im); P.project(im, a);
            if (!visible(a)) continue;
            g.globalAlpha = 0.55; g.strokeStyle = COL.source; g.lineWidth = 1.2; g.beginPath(); g.arc(a[0], a[1], 4, 0, 7); g.stroke();
          }
          if (!wallListener) {
            shape.image(inCell(lis.position), c[0], c[1], c[2], im); P.project(im, a);
            if (visible(a)) { g.globalAlpha = 0.4; g.strokeStyle = COL.listener; g.lineWidth = 1.2; g.beginPath(); g.arc(a[0], a[1], 5, 0, 7); g.stroke(); }
          }
        }
        g.globalAlpha = 1;
      }
      P.project(V[2], a);
      if (visible(a)) { g.fillStyle = COL.text; g.textBaseline = 'bottom'; g.fillText(`${L[0]} × ${L[1]} × ${L[2]} m`, a[0] + 4, a[1] - 3); g.textBaseline = 'top'; }
    }
    if (sh.type === 'walls' && scene.world.geometry.type === 'euclid') {
      // polygon walls: outline, and a faint fill so that a screen reads as a surface / 다각형 벽: 윤곽과 옅은 면
      g.strokeStyle = COL.wall; g.lineWidth = 1.6;
      for (const w of sh.walls) {
        g.setLineDash(w.soft ? DASH.soft : []);
        poly([...w.points, w.points[0]]);
        const s2 = w.points.map((p) => { const o = [0, 0, 0]; P.project(p, o); return o; });
        if (s2.every(visible)) { g.beginPath(); s2.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.closePath(); g.globalAlpha = 0.07; g.fillStyle = COL.wall; g.fill(); g.globalAlpha = 1; }
      }
      g.setLineDash([]);
    }
    const fld = scene.world.medium.field;
    if (fld && fld.type === 'lens' && sh.type === 'free' && scene.world.geometry.type === 'euclid') {
      // the ball of slower or faster sound: circles at one width from its centre / 음속이 다른 덩어리: 중심에서 너비만큼 떨어진 원
      g.strokeStyle = COL.wall; g.lineWidth = 1; g.setLineDash([4, 4]);
      for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) { const pts = []; for (let k = 0; k <= 48; k++) { const p = fld.center.slice(); p[i] += fld.width * Math.cos((k * Math.PI) / 24); p[j] += fld.width * Math.sin((k * Math.PI) / 24); pts.push(p); } poly(pts); }
      g.setLineDash([]);
    }
    const geo = scene.world.geometry;
    if (geo.type !== 'euclid') {
      const NAME = { sphere: 'S³', hyperbolic: 'H³', s2r: 'S²×R', h2r: 'H²×R', nil: 'Nil', sl2: 'SL₂R~', sol: 'Sol', fibered: '(κ, τ)' }[geo.type];
      g.strokeStyle = COL.wall; g.lineWidth = 1;
      let label = geo.type === 'fibered' ? `κ = ${+(+geo.kappa).toPrecision(3)} /m²  ·  τ = ${+(+geo.tau).toPrecision(3)} /m` : `${NAME}  R = ${geo.radius} m`;
      if ((geo.type === 'sphere' || geo.type === 's2r') && !M) {
        // the points opposite to the origin, πR away / 원점의 반대편 (πR 거리)
        const R = Math.PI * geo.radius;
        g.setLineDash([9, 6]);
        const circle = (i, j) => { const pts = []; for (let k = 0; k <= 96; k++) { const p = [0, 0, 0]; p[i] = R * Math.cos((k * Math.PI) / 48); p[j] = R * Math.sin((k * Math.PI) / 48); pts.push(p); } poly(pts); };
        circle(0, 1);
        if (geo.type === 'sphere') { circle(0, 2); circle(1, 2); }
        g.setLineDash([]);
        label += `  ·  πR = ${R.toFixed(2)} m`;
      }
      P.project([0, 0, 0], a);
      if (visible(a)) { g.fillStyle = COL.text; g.fillText(label, a[0] + 8, a[1] + 8); }
    }

    // paths: where each arrival seems to come from / 경로: 각 도착이 오는 것처럼 보이는 곳
    const lp = listenerFull(scene);
    const mk = last?.markers;
    if (mk && mk.length && !AX) { // the markers are places in x y z / 표식은 x y z의 점
      const n = mk.length / 5;
      let gMax = 0, dMin = Infinity, dMax = 0;
      for (let i = 0; i < n; i++) { gMax = Math.max(gMax, mk[i * 5 + 3]); dMin = Math.min(dMin, mk[i * 5 + 4]); dMax = Math.max(dMax, mk[i * 5 + 4]); }
      const wallKind = last.stats?.provider?.kind === 'wall';
      const curved = isCurved(scene.world) && !wallKind;
      // surface × surface: a marker lacks the w part of its direction, so the path cannot be retraced / 곡면 × 곡면: 표시에 방향의 w 성분이 없어 경로를 되짚을 수 없음
      const bent = curved && overlay.paths && scene.world.geometry.type !== 'surfaces' && !(scene.world.geometry.type === 'solvable' && scene.world.geometry.flatAxes) ? geodesicPaths(scene, last, lp, jump0 / 1.5) : null;
      const m = [0, 0, 0];
      for (let i = 0; i < n && overlay.paths; i++) {
        m[0] = mk[i * 5]; m[1] = mk[i * 5 + 1]; m[2] = mk[i * 5 + 2];
        const al = Math.max(0.06, Math.min(1, 1 + (20 * Math.log10(mk[i * 5 + 3] / gMax)) / 45));
        if (!wallKind && i < 70) {
          g.strokeStyle = `rgba(${COL.path}, ${(curved ? 0.8 : 0.45) * al})`; g.lineWidth = curved ? 1.4 : 1;
          if (bent) { if (bent[i]) chart(bent[i]); } else seg(m, scene.listener.position);
        }
        if (curved) continue; // the curve ends at the source itself; there is no separate image to mark / 곡선이 음원에서 끝남
        P.project(m, a);
        if (!visible(a)) continue;
        if (wallKind) {
          const u = dMax > dMin ? (mk[i * 5 + 4] - dMin) / (dMax - dMin) : 0; // early = warm, late = cool / 이른 도착은 따뜻한 색
          g.fillStyle = `hsla(${30 + 170 * u}, 80%, 62%, ${0.25 + 0.6 * al})`;
          g.fillRect(a[0] - 1.5, a[1] - 1.5, 3, 3);
        } else if (i > 0) { g.fillStyle = `rgba(${COL.image}, ${al})`; g.beginPath(); g.arc(a[0], a[1], 2.2, 0, 7); g.fill(); }
      }
    }

    // probe light from the listener / 청자에서 쏘는 탐사광
    const ls = lightState();
    if (ls.laser != null || ls.flash != null) {
      // unfolded view: straight on through the copies; other axes: drawn through the shown ones / 펼쳐 보기: 복제 칸을 지나 곧게
      const from = lightFrom(scene), unfold = mode === 'unfold';
      const stroke = (line, alphaAt, upTo = line.pts.length - 1) => {
        for (let k = 1; k <= upTo; k++) {
          const p = line.pts[k - 1], q = line.pts[k];
          if (line.cut[k] || Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) >= jump) continue;
          g.globalAlpha = alphaAt(k); seg(p, q);
        }
      };
      if (ls.laser != null) {
        const path = laserOf(scene, from, unfold), n = Math.min(path.pts.length - 1, Math.floor(ls.laser / path.step));
        g.strokeStyle = '#ff5a6e'; g.lineWidth = 2;
        stroke(path, (k) => 0.12 + 0.88 * brightness(k * path.step, light.half), n);
        P.project(path.pts[n], a);
        if (visible(a)) { g.globalAlpha = 1; g.fillStyle = '#ffd0d6'; g.beginPath(); g.arc(a[0], a[1], 3.5, 0, 7); g.fill(); }
      }
      if (ls.flash != null && ls.flash > 0) {
        g.strokeStyle = '#ffe9a8'; g.lineWidth = 1;
        const al = 0.1 + 0.6 * brightness(ls.flash, light.half);
        for (const line of flashShell(scene.world, from, ls.flash, { axes: S, unfold })) stroke(line, () => al);
      }
      g.globalAlpha = 1;
      if (ls.moving && !lightRaf) lightRaf = requestAnimationFrame(lightTick);
    }

    // wavefront of the selected source at the graph's cursor time / 그래프 커서 시각의 파면
    const cursor = getCursor();
    if (overlay.front && !AX && cursor != null && cursor > 0) {
      const src = scene.sources.find((v) => v.id === selected) || scene.sources[0];
      if (src) {
        g.strokeStyle = COL.wall; g.globalAlpha = 0.42; g.lineWidth = 1;
        for (const line of wavefront(scene, src.position.slice(0, axisCount(scene.world)), cursor * scene.world.medium.soundSpeed)) chart(line);
        g.globalAlpha = 1;
      }
    }

    /** What the picture leaves out: a ring and the numbers for the offset from the listener along the axes not shown. / 그림에 없는 것: 보이지 않는 축 방향으로 청자와 떨어진 정도 */
    const offsetMark = (pos, x, y, r, tx, ty) => {
      const off = dropped.length ? droppedOffset(pos, lp, dropped) : null;
      if (!off || !off.parts.length) return;
      g.strokeStyle = g.fillStyle = off.sign > 0 ? COL.plus : COL.minus; g.lineWidth = 2;
      g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
      g.fillText(off.parts.map((q) => `${AXIS_NAMES[q.axis]} ${q.delta > 0 ? '+' : '−'}${+Math.abs(q.delta).toFixed(2)}`).join(' · '), tx, ty);
    };

    // a line down to the floor tells the height / 바닥까지의 수선으로 높이를 알림
    const drop = (p, colour) => {
      if (Math.abs(p[S[2]] || 0) < 1e-6) return;
      const foot = Array.from(p); foot[S[2]] = 0;
      g.strokeStyle = colour; g.globalAlpha = 0.45; g.lineWidth = 1; g.setLineDash([2, 3]);
      seg(p, foot);
      g.setLineDash([]);
      P.project(foot, a);
      if (visible(a)) { g.beginPath(); g.moveTo(a[0] - 3, a[1]); g.lineTo(a[0] + 3, a[1]); g.moveTo(a[0], a[1] - 3); g.lineTo(a[0], a[1] + 3); g.stroke(); }
      g.globalAlpha = 1;
    };

    // sources / 음원
    const now = getTime();
    const tmp = new Float64Array(5);
    const s2 = [0, 0, 0];
    for (const s of scene.sources) {
      const sel = s.id === selected && !listenerSelected;
      const pts = trajectory(s, tmp, scene);
      if (pts && overlay.trail) { // the whole path of the motion, dotted (off for videos) / 움직임 전체 경로
        g.strokeStyle = sel ? COL.sourceSel : COL.source; g.globalAlpha = 0.6; g.lineWidth = 1.5; g.setLineDash([2, 4]);
        poly(pts);
        g.setLineDash([]); g.globalAlpha = 1;
      }
      if (pts && now) { // where it is at the playhead / 재생 머리 시각의 위치
        const mo = (s.pair && scene.sources.find((x) => x.id === s.pair.of)) || s; // a follower moves on its leader's clock / 따라가는 음원은 이끄는 음원의 시계로
        makeSourcePositionAt(scene, s, sourcePositionAt)(now.test && !sourceEnvelopes(scene, mo).motion.length && !sourceEnvelopes(scene, s).motion.length ? now.t + (mo.motion.start || 0) : now.t, tmp);
        P.project(tmp, s2);
        if (visible(s2)) {
          g.fillStyle = COL.wall; g.beginPath(); g.arc(s2[0], s2[1], 4, 0, 7); g.fill();
          g.strokeStyle = COL.source; g.lineWidth = 1.5; g.beginPath(); g.arc(s2[0], s2[1], 7, 0, 7); g.stroke();
        }
      }
      drop(s.position, COL.source);
      P.project(s.position, s2);
      if (!visible(s2)) continue;
      g.fillStyle = sel ? COL.sourceSel : COL.source;
      g.beginPath(); g.arc(s2[0], s2[1], sel ? 7 : 5.5, 0, 7); g.fill();
      if (s.id === selected) { g.strokeStyle = COL.sourceSel; g.lineWidth = 1; g.beginPath(); g.arc(s2[0], s2[1], 11, 0, 7); g.stroke(); }
      g.fillStyle = COL.text; g.fillText(s.name, s2[0] + 12, s2[1] - 16);
      offsetMark(s.position, s2[0], s2[1], s.id === selected ? 14.5 : 9.5, s2[0] + 12, s2[1] - 3);
    }

    // listener: a head ring lying level, ears, and a nose pointing where it faces / 청자: 수평 고리, 귀, 코
    P.project(lp, s2);
    if (visible(s2)) {
      if (!wallListener) drop(lp, COL.listener);
      const ppm = P.pixelsPerMetre(s2[2]);
      const rad = 9 / ppm, nose = 24 / ppm;
      const yaw = (lis.yaw * Math.PI) / 180;
      const fw = [Math.sin(yaw), Math.cos(yaw), 0], rt = [Math.cos(yaw), -Math.sin(yaw), 0];
      g.strokeStyle = COL.listener; g.fillStyle = COL.listener; g.lineWidth = 2;
      if (wallListener) { g.globalAlpha = 0.75; g.setLineDash([3, 3]); }
      const ring = [];
      for (let k = 0; k <= 32; k++) { const t = (k * Math.PI) / 16; ring.push([lp[0] + rad * Math.cos(t), lp[1] + rad * Math.sin(t), lp[2], lp[3], lp[4]]); }
      poly(ring);
      g.setLineDash([]);
      const at = (v, d) => [lp[0] + v[0] * d, lp[1] + v[1] * d, lp[2] + v[2] * d, lp[3], lp[4]];
      for (const side of [1, -1]) { P.project(at(rt, side * rad), a); g.beginPath(); g.arc(a[0], a[1], 2.5, 0, 7); g.fill(); if (side === 1) { g.fillStyle = COL.text; g.fillText('R', a[0] + 5, a[1] - 5); g.fillStyle = COL.listener; } }
      seg(at(fw, rad), at(fw, nose));
      P.project(at(fw, nose), a); g.beginPath(); g.arc(a[0], a[1], 4, 0, 7); g.fill();
      g.globalAlpha = 1;
      if (listenerSelected) { g.strokeStyle = COL.listener; g.lineWidth = 1; g.beginPath(); g.arc(s2[0], s2[1], 15, 0, 7); g.stroke(); }
      // where the listener is along the axes not shown / 보이지 않는 축에서의 청자 위치
      const own = dropped.filter((ax) => Math.abs(lp[ax] || 0) > 1e-9).map((ax) => `${AXIS_NAMES[ax]} ${+lp[ax].toFixed(2)}`.replace('-', '−'));
      if (own.length) { g.fillStyle = COL.text; g.fillText(own.join(' · '), s2[0] + 18, s2[1] + 8); }
    }

    // move gizmo on the selection / 선택한 것의 이동 기즈모
    if (mode === 'third' && !wallListener) {
      // what the listener's view takes in / 청자 시점에 들어오는 범위
      g.strokeStyle = COL.listener; g.lineWidth = 1; g.globalAlpha = 0.35; g.setLineDash([6, 5]);
      for (const side of [-1, 1]) { const t = ((lis.yaw + (side * look.fov) / 2) * Math.PI) / 180; seg(lp, [lp[0] + 4 * Math.sin(t), lp[1] + 4 * Math.cos(t), lp[2], lp[3], lp[4]]); }
      g.setLineDash([]); g.globalAlpha = 1;
    }
    const giz = M ? null : gizmoTarget(scene, selected);
    if (giz) {
      P.project(giz.pos, s2);
      if (visible(s2)) {
        const len = GIZMO / P.pixelsPerMetre(s2[2]), g0 = displayPoint(giz.pos, S);
        for (let ax = 0; ax < 3; ax++) { // one arrow per shown axis, in the shown coordinates / 보이는 축마다 화살표
          const tip = [g0[0] + AXES[ax][0] * len, g0[1] + AXES[ax][1] * len, g0[2] + AXES[ax][2] * len];
          g.strokeStyle = g.fillStyle = COL.axis[S[ax]]; g.lineWidth = drag?.kind === 'axis' && drag.axis === ax ? 3.5 : 2;
          rawSeg(g0, tip);
          P0.project(tip, a);
          g.beginPath(); g.arc(a[0], a[1], 4.5, 0, 7); g.fill();
        }
      }
    }

    drawWidget(g, w, S);
    const pad = padModel(scene, w, h, dropped, drag?.kind === 'pad' ? drag.ranges : null);
    if (pad) drawPad(g, pad, dropped, selected);
    g.fillStyle = COL.text; g.textBaseline = 'bottom';
    const axesNote = nAx > 3 ? ` · ${t('vp.showing')} ${axesLabel(S)} · ${t('vp.dropped')} ${axesLabel(dropped)}${AX ? ` · ${t('vp.noOverlay')}` : ''}` : '';
    const OUT = { sphere: `seen from outside: S³ in R⁴, one axis dropped · the floor is the globe · turned ${Math.round(turn4)}° (Alt + drag)`, ball: 'seen from outside: Poincaré ball, the rim is infinitely far', shells: 'seen from outside: (x, y) on the globe, height = radius of the shell', cylinder: 'seen from outside: Poincaré disc × height', torus: 'seen from outside: x round the hole, y round the tube, z = thickness (lengths not true)' };
    const note = M ? OUT[M.kind]
      : mode === 'outside' ? `${cam.ortho ? 'orthographic' : 'perspective'} · no outside shape for this world: ${geo.type === 'euclid' ? 'flat space is drawn as it is' : 'coordinate chart'}`
      : `${mode === 'third' ? 'behind the listener · ' : mode === 'unfold' ? (neighbours(scene).length ? 'unfolded: copies of the cell · ' : 'unfolded: this world has no cell to copy · ') : ''}${cam.ortho ? 'orthographic' : 'perspective'} · grid ${+step.toPrecision(3)} m${geo.type !== 'euclid' ? ' · coordinate chart' : ''}`;
    g.fillText(note + axesNote, 8, h - 6);
    g.textBaseline = 'top';
  }

  // the axis widget in the corner; its ends set the view / 모서리의 축 표시. 끝을 누르면 그 방향 보기
  const widget = { cx: 0, cy: 0, ends: [] };
  function drawWidget(g, w, S) {
    const { r, u, f } = cameraFrame(cam);
    widget.cx = w - 44; widget.cy = 44; widget.ends = [];
    const order = [0, 1, 2].map((ax) => ({ ax, depth: AXES[ax][0] * f[0] + AXES[ax][1] * f[1] + AXES[ax][2] * f[2] })).sort((p, q) => q.depth - p.depth);
    for (const { ax } of order) {
      const x = widget.cx + 28 * (AXES[ax][0] * r[0] + AXES[ax][1] * r[1] + AXES[ax][2] * r[2]);
      const y = widget.cy - 28 * (AXES[ax][0] * u[0] + AXES[ax][1] * u[1] + AXES[ax][2] * u[2]);
      g.strokeStyle = g.fillStyle = COL.axis[S[ax]]; g.lineWidth = 2;
      g.beginPath(); g.moveTo(widget.cx, widget.cy); g.lineTo(x, y); g.stroke();
      g.beginPath(); g.arc(x, y, 8, 0, 7); g.fill();
      g.fillStyle = COL.bg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(AXIS_NAMES[S[ax]], x, y + 0.5);
      g.textAlign = 'left'; g.textBaseline = 'top';
      widget.ends.push({ ax, x, y });
    }
  }

  // The pad in the corner: where everything is along the axes that are not shown — a strip for one axis, a square
  // for two. Its dots can be dragged. / 모서리의 패드: 보이지 않는 축에서의 위치. 한 축이면 띠, 두 축이면 네모. 점을 끌 수 있음
  function padModel(scene, w, h, dropped, frozen) {
    if (!dropped.length || w < 320 || h < 220) return null;
    const two = dropped.length > 1;
    const bw = two ? 136 : 190, bh = two ? 136 : 42, x0 = w - bw - 10, y0 = h - bh - 12, m = 12;
    const items = scene.sources.map((s) => ({ kind: 'source', id: s.id, pos: s.position }));
    if (scene.listener.type !== 'wall') items.push({ kind: 'listener', pos: scene.listener.position });
    const ranges = frozen || dropped.slice(0, 2).map((ax) => padRange(items.map((it) => it.pos[ax] || 0)));
    const X = (v) => x0 + m + ((v - ranges[0][0]) / (ranges[0][1] - ranges[0][0])) * (bw - 2 * m);
    const Y = two ? (v) => y0 + bh - m - ((v - ranges[1][0]) / (ranges[1][1] - ranges[1][0])) * (bh - 2 * m) : () => y0 + bh / 2 + 5;
    const valX = (px) => ranges[0][0] + ((px - x0 - m) / (bw - 2 * m)) * (ranges[0][1] - ranges[0][0]);
    const valY = (py) => ranges[1][0] + ((y0 + bh - m - py) / (bh - 2 * m)) * (ranges[1][1] - ranges[1][0]);
    const at = (it) => [X(it.pos[dropped[0]] || 0), Y(two ? it.pos[dropped[1]] || 0 : 0)];
    return { x0, y0, bw, bh, two, items, ranges, X, Y, valX, valY, at };
  }
  function drawPad(g, pad, dropped, selected) {
    const { x0, y0, bw, bh, two } = pad;
    g.save();
    g.globalAlpha = 0.9; g.fillStyle = COL.bg; g.fillRect(x0, y0, bw, bh);
    g.globalAlpha = 1; g.strokeStyle = COL.gridStrong; g.lineWidth = 1; g.strokeRect(x0 + 0.5, y0 + 0.5, bw - 1, bh - 1);
    g.beginPath(); g.rect(x0, y0, bw, bh); g.clip();
    g.font = '10px system-ui, sans-serif'; g.textBaseline = 'top';
    // the lines of 0 / 0의 선
    const zx = pad.X(0), zy = pad.Y(0);
    g.globalAlpha = 0.6;
    if (two) { g.strokeStyle = COL.axis[dropped[0]]; g.beginPath(); g.moveTo(x0, zy); g.lineTo(x0 + bw, zy); g.stroke(); }
    else { g.strokeStyle = COL.axis[dropped[0]]; g.beginPath(); g.moveTo(x0 + 6, zy); g.lineTo(x0 + bw - 6, zy); g.stroke(); }
    g.strokeStyle = two ? COL.axis[dropped[1]] : COL.text; g.beginPath(); g.moveTo(zx, two ? y0 : zy - 6); g.lineTo(zx, two ? y0 + bh : zy + 6); g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = COL.axis[dropped[0]]; g.fillText(`${AXIS_NAMES[dropped[0]]} →`, x0 + bw - 24, two ? zy + 2 : y0 + bh - 14);
    if (two) { g.fillStyle = COL.axis[dropped[1]]; g.fillText(`${AXIS_NAMES[dropped[1]]} ↑`, zx + 3, y0 + 3); }
    g.fillStyle = COL.text; g.fillText(t('vp.dropped'), x0 + 5, two ? y0 + bh - 14 : y0 + 3);
    if (!two) g.fillText('0', zx + 3, zy + 5);
    for (const it of pad.items) {
      const [x, y] = pad.at(it);
      const sel = it.kind === 'listener' ? listenerSelected : it.id === selected && !listenerSelected;
      if (it.kind === 'listener') { g.strokeStyle = COL.listener; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 5, 0, 7); g.stroke(); }
      else { g.fillStyle = sel ? COL.sourceSel : COL.source; g.beginPath(); g.arc(x, y, 4.5, 0, 7); g.fill(); }
      if (sel) {
        g.strokeStyle = it.kind === 'listener' ? COL.listener : COL.sourceSel; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 8.5, 0, 7); g.stroke();
        const label = dropped.slice(0, 2).map((ax) => `${+(it.pos[ax] || 0).toFixed(2)}`.replace('-', '−')).join(', ');
        g.fillStyle = COL.wall; g.fillText(label, Math.min(x0 + bw - 8 - g.measureText(label).width, x + 11), Math.max(y0 + 2, y - 16));
      }
    }
    g.restore();
  }

  // ───────────────────────────── interaction
  function gizmoTarget(scene, selected) {
    if (listenerSelected) return scene.listener.type === 'wall' ? null : { kind: 'listener', pos: Array.from(scene.listener.position) };
    const s = scene.sources.find((v) => v.id === selected);
    return s ? { kind: 'source', id: s.id, pos: Array.from(s.position) } : null;
  }
  /** Hand a new position to the app: x, y, z and the extra coordinates. / 새 위치를 앱에 전달 */
  function moveTo(target, to) {
    if (target.kind === 'source') onMoveSource(target.id, to[0], to[1], to[2], to.slice(3)); else onMoveListener(to[0], to[1], to[2], to.slice(3));
  }
  /**
   * Arrow keys (ui/keymove.js): move the selection by metres to the right of the view, away from it, and up.
   * Inside the listener's view "away" is where the listener faces; seen from outside (a map, not the space) the
   * keys follow the world's x and y. In a world with more axes they act on the three that are shown.
   * 방향키: 선택한 것을 보는 방향 기준 오른쪽·앞·위로 옮김. 청자 시점에서는 청자가 향한 쪽, 바깥 보기에서는 세계의 x, y.
   */
  function nudge(right, forward, up) {
    const { scene, selected } = getState();
    const target = gizmoTarget(scene, selected);
    if (!target) return false;
    let ax;
    if (look.on) { const y = (scene.listener.yaw * Math.PI) / 180; ax = { right: [Math.cos(y), -Math.sin(y)], forward: [Math.sin(y), Math.cos(y)] }; }
    else if (outside(scene)) ax = { right: [1, 0], forward: [0, 1] };
    else { if (mode === 'third') cam.azimuth = third.offset - scene.listener.yaw; ax = floorAxes(cam); }
    const S = look.on ? [0, 1, 2] : shownAxes(scene);
    const d = [right * ax.right[0] + forward * ax.forward[0], right * ax.right[1] + forward * ax.forward[1], up];
    const full = target.pos.slice();
    for (let k = 0; k < 3; k++) full[S[k]] = Math.round((full[S[k]] + d[k]) * 1e6) / 1e6;
    moveTo(target, full);
    return true;
  }
  /** Show these three axes (indices into x y z w v); it returns to the plain view. / 이 세 축을 보여 줌 */
  function setAxes(pick) {
    if (look.on) look.on = false;
    if (mode !== 'chart') setView(mode);
    axesPick = pick.slice(0, 3).sort((p, q) => p - q);
    draw(); onViewChange?.();
  }
  function setView(name) {
    if (name === 'inside') { look.on = !look.on; draw(); onViewChange?.(); return; }
    look.on = false;
    if (name === 'outside' || name === 'unfold' || name === 'third') {
      const next = mode === name ? 'chart' : name;
      savedCams[mode] = { ...cam, target: cam.target.slice() };
      mode = next;
      if (savedCams[mode]) Object.assign(cam, savedCams[mode], { target: savedCams[mode].target.slice() });
      else if (mode === 'third') { third.offset = 0; Object.assign(cam, { elevation: 22, distance: 7, ortho: false }); } else frame();
      draw(); onViewChange?.(); return;
    }
    if (mode === 'third') { savedCams.third = null; mode = 'chart'; const sc = getState().scene; cam.target = displayPoint(listenerFull(sc), shownAxes(sc)); } // an axis view lets go of the listener / 축 보기는 청자를 놓아 줌
    if (name === 'ortho') cam.ortho = !cam.ortho; else if (VIEWS[name]) { cam.azimuth = VIEWS[name].azimuth; cam.elevation = VIEWS[name].elevation; cam.ortho = true; } else if (name === 'persp') { cam.azimuth = -30; cam.elevation = 30; cam.ortho = false; }
    draw(); onViewChange?.();
  }

  function hit(e) {
    const { scene, selected } = getState();
    const rc = canvas.getBoundingClientRect();
    const px = e.clientX - rc.left, py = e.clientY - rc.top;
    const { P, P0, M, S } = projector(scene, rc.width, rc.height);
    const s = [0, 0, 0];
    const dropped = droppedAxes(S, axisCount(scene.world));
    const pad = padModel(scene, rc.width, rc.height, dropped, null);
    if (pad && px >= pad.x0 && py >= pad.y0 && px <= pad.x0 + pad.bw && py <= pad.y0 + pad.bh) {
      for (let i = pad.items.length - 1; i >= 0; i--) {
        const it = pad.items[i], [x, y] = pad.at(it);
        if (Math.hypot(px - x, py - y) < 10) return { kind: 'pad', item: { kind: it.kind, id: it.id }, start: Array.from(it.pos), ranges: pad.ranges, dropped, px, py, moved: false };
      }
      return { kind: 'pad-bg', fixed: true };
    }
    if (M?.kind === 'sphere' && e.altKey) return { kind: 'turn4', px, turn: turn4 };
    for (const end of widget.ends) if (Math.hypot(px - end.x, py - end.y) < 10) return { kind: 'widget', axis: end.ax };
    const giz = M ? null : gizmoTarget(scene, selected);
    if (giz) {
      P.project(giz.pos, s);
      if (P.ortho || s[2] > P.near) {
        const len = GIZMO / P.pixelsPerMetre(s[2]);
        const g0 = displayPoint(giz.pos, S);
        for (let ax = 0; ax < 3; ax++) {
          P0.project([g0[0] + AXES[ax][0] * len, g0[1] + AXES[ax][1] * len, g0[2] + AXES[ax][2] * len], s);
          if (Math.hypot(px - s[0], py - s[1]) < 9) return { kind: 'axis', axis: ax, target: giz, start: giz.pos, d0: g0, s0: rayAxis(P.ray(px, py), g0, AXES[ax]) };
        }
      }
    }
    const lp = listenerFull(scene);
    P.project(lp, s);
    const lisDepth = s[2], lx = s[0], ly = s[1];
    if (P.ortho || lisDepth > P.near) {
      const yaw = (scene.listener.yaw * Math.PI) / 180, nose = 24 / P.pixelsPerMetre(lisDepth);
      P.project([lp[0] + Math.sin(yaw) * nose, lp[1] + Math.cos(yaw) * nose, lp[2], lp[3], lp[4]], s);
      // the nose turns in the x–y plane, so it is a handle only while x and y are both shown / 코는 x–y 평면에서 도므로 x, y가 다 보일 때만
      if (!M && S[0] === 0 && S[1] === 1 && Math.hypot(px - s[0], py - s[1]) < 9) return { kind: 'yaw', centre: displayPoint(lp, S) };
    }
    for (let i = scene.sources.length - 1; i >= 0; i--) {
      const src = scene.sources[i];
      P.project(src.position, s);
      if ((P.ortho || s[2] > P.near) && Math.hypot(px - s[0], py - s[1]) < 12) return { kind: 'source', id: src.id, start: Array.from(src.position), d0: displayPoint(src.position, S), grab: [s[0] - px, s[1] - py], fixed: !!M };
    }
    if ((P.ortho || lisDepth > P.near) && Math.hypot(px - lx, py - ly) < 14) return scene.listener.type === 'wall' || M ? { kind: 'pick-listener' } : { kind: 'listener', start: lp, d0: displayPoint(lp, S), grab: [lx - px, ly - py] };
    if ((e.shiftKey || e.button === 2 || e.button === 1) && mode !== 'third') return { kind: 'pan', px, py, target: cam.target.slice() };
    return { kind: 'orbit', px, py, azimuth: cam.azimuth, elevation: cam.elevation, moved: false };
  }

  const snap = (v) => Math.round(v * 100) / 100;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    drag = look.on ? { kind: 'look', px: e.clientX, py: e.clientY, yaw: getState().scene.listener.yaw, pitch: look.pitch } : hit(e);
    canvas.setPointerCapture(e.pointerId);
    canvas.focus({ preventScroll: true });
    if (drag.kind === 'source') { listenerSelected = false; onSelect(drag.id); }
    if (drag.kind === 'pad') { listenerSelected = drag.item.kind === 'listener'; if (!listenerSelected) onSelect(drag.item.id); }
    if (drag.kind === 'listener' || drag.kind === 'pick-listener' || drag.kind === 'yaw') listenerSelected = true;
    if (drag.kind === 'widget') { setView(['right', 'front', 'top'][drag.axis]); drag = null; }
    draw();
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    const rc = canvas.getBoundingClientRect();
    const px = e.clientX - rc.left, py = e.clientY - rc.top;
    if (look.on) {
      canvas.style.cursor = 'move';
      if (drag?.kind !== 'look') return;
      const k = look.fov / rc.height; // drag the scenery: one screen height = the field of view / 풍경을 잡아 끄는 느낌
      look.pitch = Math.max(-89, Math.min(89, drag.pitch + (e.clientY - drag.py) * k));
      onYaw(Math.round((drag.yaw - (e.clientX - drag.px) * k) * 10) / 10);
      draw();
      return;
    }
    if (!drag) { const k = hit(e).kind; canvas.style.cursor = k === 'orbit' || k === 'pan' || k === 'turn4' || k === 'pad-bg' ? 'default' : k === 'yaw' ? 'crosshair' : k === 'widget' ? 'pointer' : 'grab'; return; }
    const { P0: P, S } = projector(getState().scene, rc.width, rc.height);
    if (drag.kind === 'turn4') { turn4 = Math.round(drag.turn + (px - drag.px) * 0.5); draw(); return; }
    if (drag.kind === 'pad') {
      if (Math.hypot(px - drag.px, py - drag.py) > 3) drag.moved = true;
      if (!drag.moved) return;
      const pad = padModel(getState().scene, rc.width, rc.height, drag.dropped, drag.ranges); // the range it had when the drag began / 끌기 시작할 때의 범위
      if (!pad) return;
      const to = drag.start.slice();
      to[drag.dropped[0]] = snap(pad.valX(px));
      if (pad.two) to[drag.dropped[1]] = snap(pad.valY(py));
      moveTo(drag.item, to);
      return;
    }
    if (drag.fixed) return; // seen from outside, things are selected but not moved / 바깥 보기에서는 선택만
    if (drag.kind === 'orbit') {
      if (Math.hypot(px - drag.px, py - drag.py) > 3) drag.moved = true;
      cam.azimuth = drag.azimuth - (px - drag.px) * 0.4;
      if (mode === 'third') third.offset = cam.azimuth + getState().scene.listener.yaw;
      cam.elevation = Math.max(-90, Math.min(90, drag.elevation + (py - drag.py) * 0.4));
      if (drag.moved && cam.ortho && (cam.elevation !== drag.elevation || cam.azimuth !== drag.azimuth)) cam.ortho = false; // orbiting leaves an axis view, as in modelling programs / 축 보기에서 돌리면 원근으로
      draw(); return;
    }
    if (drag.kind === 'pan') {
      const k = 1 / P.pixelsPerMetre(cam.distance), dx = -(px - drag.px) * k, dy = (py - drag.py) * k;
      cam.target = [drag.target[0] + dx * P.r[0] + dy * P.u[0], drag.target[1] + dx * P.r[1] + dy * P.u[1], drag.target[2] + dx * P.r[2] + dy * P.u[2]];
      draw(); return;
    }
    if (drag.kind === 'yaw') {
      const p = rayPlane(P.ray(px, py), drag.centre, [0, 0, 1]);
      if (p) onYaw(Math.round((Math.atan2(p[0] - drag.centre[0], p[1] - drag.centre[1]) * 180) / Math.PI));
      return;
    }
    let to = null;
    if (drag.kind === 'axis') {
      const s = rayAxis(P.ray(px, py), drag.d0, AXES[drag.axis]) - drag.s0;
      to = drag.d0.map((v, i) => v + AXES[drag.axis][i] * s);
    } else if (drag.kind === 'source' || drag.kind === 'listener') {
      // level with the floor, unless the view is too flat for that: then in the view plane / 수평면에서 이동. 옆에서 볼 때는 화면 평면에서
      const normal = Math.abs(P.f[2]) > 0.25 ? [0, 0, 1] : P.f;
      to = rayPlane(P.ray(px + drag.grab[0], py + drag.grab[1]), drag.d0, normal);
    }
    if (!to) return;
    // `to` is in the shown coordinates: they go back to their axes, the others stay / 보이는 좌표를 제 축에 되돌리고 나머지는 그대로
    const full = drag.start.slice();
    for (let k = 0; k < 3; k++) full[S[k]] = snap(to[k]);
    moveTo(drag.kind === 'axis' ? drag.target : drag, full);
  });
  const end = (e) => {
    if (!drag) return;
    const d = drag; drag = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    if (d.kind === 'orbit' && !d.moved && listenerSelected) { listenerSelected = false; } // a click on the background drops the listener selection / 빈 곳을 누르면 청자 선택 해제
    if (d.kind !== 'orbit' && d.kind !== 'pan' && d.kind !== 'pick-listener' && d.kind !== 'turn4' && !d.fixed && !(d.kind === 'pad' && !d.moved)) onDragEnd();
    draw();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (look.on) { look.fov = Math.min(140, Math.max(20, look.fov * Math.exp(e.deltaY * 0.0015))); draw(); return; }
    cam.distance = Math.min(1e5, Math.max(0.05, cam.distance * Math.exp(e.deltaY * 0.0015)));
    draw();
  }, { passive: false });
  canvas.addEventListener('pointerenter', () => { hover = true; });
  canvas.addEventListener('pointerleave', () => { hover = false; });
  window.addEventListener('keydown', (e) => {
    if (!(hover || document.activeElement === canvas) || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '') || e.metaKey || e.ctrlKey || e.altKey) return;
    const view = { Digit7: 'top', Numpad7: 'top', Digit1: 'front', Numpad1: 'front', Digit3: 'right', Numpad3: 'right', Digit5: 'ortho', Numpad5: 'ortho', Digit0: 'inside', Numpad0: 'inside', Digit4: 'outside', Numpad4: 'outside', Digit6: 'unfold', Numpad6: 'unfold', Digit2: 'third', Numpad2: 'third' }[e.code];
    if (view) { setView(view); e.preventDefault(); } else if (e.code === 'Digit9' || e.code === 'Numpad9') { setSpin({ mode: { off: 'turn', turn: 'rock', rock: 'off' }[spin.mode] }); e.preventDefault(); } else if (e.code === 'Period' || e.code === 'NumpadDecimal') { frame(true); draw(); e.preventDefault(); } else if (e.code === 'Home') { frame(); draw(); e.preventDefault(); }
  });

  new ResizeObserver(() => draw()).observe(canvas);

  return {
    draw, setView,
    overlay: () => overlay,
    inside: () => look.on,
    mode: () => (look.on ? 'inside' : mode),
    light: () => light,
    spin: () => ({ ...spin }),
    setSpin,
    setLight(patch) { Object.assign(light, patch); lightT0 = performance.now(); draw(); },
    /**
     * Turn the listener and tilt the view so that the laser leaves along the shortest path to the selected source —
     * the line on which that source's direct sound arrives. Returns the length of that path, or null when there is none
     * within sight (no source, or none within 60 m). / 레이저가 선택한 음원까지의 가장 짧은 경로를 따라 나가도록 청자를 돌림
     */
    aimLaser() {
      const { scene, selected } = getState();
      const src = scene.sources.find((v) => v.id === selected) || scene.sources[0];
      if (!src) return null;
      const hit = shortestSight(scene, scene.listener.position.slice(0, 3), src.position);
      if (!hit) return null;
      const d = hit.dir;
      look.pitch = Math.max(-89, Math.min(89, (Math.asin(Math.max(-1, Math.min(1, d[2]))) * 180) / Math.PI));
      if (Math.hypot(d[0], d[1]) > 1e-9) onYaw?.((Math.atan2(d[0], d[1]) * 180) / Math.PI);
      onDragEnd?.();
      light.laser = true; lightT0 = performance.now(); draw();
      return hit.length;
    },
    setOverlay(name, on) { overlay[name] = on; draw(); },
    fit() { frame(); draw(); },
    frameSelection() { frame(true); draw(); },
    camera: () => cam,
    cam: camApi,
    /** count: axes of the world (3 to 5); shown: the three in the picture; dropped: the rest. / 세계의 축 수, 보이는 세 축, 나머지 */
    axes() { const { scene } = getState(), count = axisCount(scene.world), shown = look.on ? [0, 1, 2] : shownAxes(scene); return { count, shown, dropped: droppedAxes(shown, count) }; },
    setAxes,
    nudge,
    isDragging: () => !!drag && drag.kind !== 'orbit' && drag.kind !== 'pan',
  };
}
