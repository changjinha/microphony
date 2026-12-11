/**
 * Microphony — ui/inside.js
 * The listener's view: what an eye at the listener would see if light followed the same geodesics as the sound.
 * It is the path engine drawn instead of played — a point of the scene is asked for its paths to the listener, and
 * each path puts one image of the point on the screen:
 *     where      the direction the path arrives from (a camera sees directions only)
 *     how big    1/√|J|, the spreading of the bundle — the same number that sets the loudness of that arrival
 *     in front   the shorter path; far ones fade
 * So a thing is seen as many times as it is heard, and looks large where it sounds loud.
 * 청자의 시점: 빛이 소리와 같은 측지선을 따른다면 청자의 눈에 보일 풍경. 경로 엔진을 소리 대신 그림으로 냄.
 *
 * Landmarks / 표지: a floor grid at z = 0 with posts one metre high (open and curved worlds), or the edges of the
 * cell (closed flat worlds), and the sources.
 *
 * Probe light (ui/light.js) / 탐사광: the laser and the flash are drawn the same way — each point of them is an object
 * seen along its paths. The flash is worked out at FLASH_STEPS radii only, a few milliseconds of it per frame, and is
 * shown at the radius nearest to where it has got that is ready; until the first one is ready it is not shown.
 * 레이저와 퍼지는 빛도 같은 방식. 퍼지는 빛은 FLASH_STEPS개의 반지름에서만, 한 장면에 몇 ms씩 나눠 구하고, 준비된 것
 * 중 가장 가까운 반지름을 보임.
 */

import { allocPaths, makeProvider } from '../engine/listener.js';
import { latticeVectors, worldAxes } from '../engine/world.js';
import { makeProjector } from './camera.js';
import { FLASH_STEPS, brightness, flashShell } from './light.js';

const VIEW_DISTANCE = 60; // metres of path shown / 보여 주는 경로 길이
const MIN_SPOT = 4; // px: a far source stays findable / 먼 음원도 찾을 수 있는 최소 크기
const HUES = [36, 200, 290, 120]; // image colour by the number of focal lines its path has passed (mod 4) / 지난 초점선 수에 따른 색

/**
 * A stand-in for the filter basis: one flat band, so that a path's gain is just 1/√|J| (in units of 1/m), on kernel 0
 * or — after an odd number of focal lines — on kernel 1 (engine/basis.js turnPath). / 기저의 대역: 경로 이득이 곧 1/√|J|
 */
function sightBasis() {
  return { n: 3, c: 1, K: 2, bands: 1, modes: 2, terms: 1, focal: true, bandNeper: [0], rRef: 1, exponent: 1, nearCoef: 0 };
}

export function sightProvider(scene, eye) {
  const sh = scene.world.shape;
  const sc = { ...scene, listener: { ...scene.listener, type: 'point', position: [eye[0], eye[1], eye[2], 0, 0] }, world: { ...scene.world, dimension: 3, shape: { ...sh, maxOrder: Math.min(sh.maxOrder, 3), wallAbsorption: 0, material: 'none', walls: (sh.walls || []).map((w) => ({ ...w, material: null })) } } }; // mirrors do not shrink what they show / 거울은 상을 줄이지 않음
  const basis = sightBasis();
  const provider = makeProvider(sc, basis, { maxDist: VIEW_DISTANCE, maxPaths: 4000 });
  const P = allocPaths(provider.count, basis.K);
  const src = new Float64Array(5);
  /** Images of the point p: rows of 5 = direction (3), path length, signed code (size 1/√|J|; 0 = no such path). */
  return {
    count: provider.count,
    images(p, out) {
      src[0] = p[0]; src[1] = p[1]; src[2] = p[2];
      provider.evaluate(src, P);
      for (let i = 0; i < provider.count; i++) {
        const g0 = P.gain[i * basis.K], g1 = basis.K === 2 ? P.gain[i * basis.K + 1] : 0;
        const L = P.delay[i]; // c = 1: the delay is the length / c = 1이므로 지연이 곧 길이
        const amp = Math.abs(g0) + Math.abs(g1);
        out[i * 5] = P.dir[i * 3]; out[i * 5 + 1] = P.dir[i * 3 + 1]; out[i * 5 + 2] = P.dir[i * 3 + 2];
        out[i * 5 + 3] = L;
        out[i * 5 + 4] = L <= VIEW_DISTANCE ? amp : 0;
      }
      return out;
    },
    /** Focal lines passed by path i of the last point, mod 4. / 마지막 점의 i번 경로가 지난 초점선 수 (mod 4) */
    phase(i) { const g0 = P.gain[i * basis.K], g1 = basis.K === 2 ? P.gain[i * basis.K + 1] : 0; return (g1 !== 0 ? 1 : 0) + (g0 < 0 || g1 < 0 ? 2 : 0); },
  };
}

/**
 * The shortest path from the eye to the point p: { dir (unit, at the eye, towards p), length }, or null when there is
 * none within VIEW_DISTANCE. Light sent from the eye along dir reaches p after `length`. / 눈에서 p까지 가장 짧은 경로
 */
export function shortestSight(scene, eye, p) {
  const sight = sightProvider(scene, eye), im = sight.images(p, new Float64Array(sight.count * 5));
  let best = -1;
  for (let i = 0; i < sight.count; i++) if (im[i * 5 + 4] > 0 && (best < 0 || im[i * 5 + 3] < im[best * 5 + 3])) best = i;
  if (best < 0) return null;
  const d = [im[best * 5], im[best * 5 + 1], im[best * 5 + 2]], n = Math.hypot(d[0], d[1], d[2]);
  return n > 0 ? { dir: [d[0] / n, d[1] / n, d[2] / n], length: im[best * 5 + 3] } : null;
}

function landmarks(scene, eye) {
  const lines = [];
  const axes = worldAxes(scene.world);
  if (axes.some((b) => b !== 'open')) {
    // the twelve edges of the cell / 칸의 열두 변
    const V = latticeVectors(scene.world.shape);
    const at = (u, v, w) => [u * V[0][0] + v * V[1][0] + w * V[2][0], u * V[0][1] + v * V[1][1] + w * V[2][1], u * V[0][2] + v * V[1][2] + w * V[2][2]];
    for (let ax = 0; ax < 3; ax++) for (const u of [0, 1]) for (const v of [0, 1]) {
      const pts = [];
      for (let k = 0; k <= 16; k++) { const c = [0, 0, 0]; c[ax] = k / 16; c[(ax + 1) % 3] = u; c[(ax + 2) % 3] = v; pts.push(at(c[0], c[1], c[2])); }
      lines.push({ pts, kind: 'edge' });
    }
    return lines;
  }
  const step = 1, half = 8, sub = 2;
  const cx = Math.round(eye[0] / step) * step, cy = Math.round(eye[1] / step) * step;
  for (let i = -half; i <= half; i++) {
    const a = [], b = [];
    for (let k = -half * sub; k <= half * sub; k++) { a.push([cx + i * step, cy + (k * step) / sub, 0]); b.push([cx + (k * step) / sub, cy + i * step, 0]); }
    lines.push({ pts: a, kind: 'grid' }, { pts: b, kind: 'grid' });
  }
  for (let i = -half; i <= half; i += 2) for (let j = -half; j <= half; j += 2) lines.push({ pts: [[cx + i * step, cy + j * step, 0], [cx + i * step, cy + j * step, 0.5], [cx + i * step, cy + j * step, 1]], kind: 'post' });
  return lines;
}

const FLASH_BUDGET_MS = 8; // work on the flash per frame / 한 장면에 퍼지는 빛 계산에 쓰는 시간

export function createInsideView() {
  let cache = null, beamCache = null;
  // flash: radius index → [{ cut, images }]; `work` is the radius being worked out / 반지름 번호 → 상들
  let flashCache = { key: '', ready: new Map(), work: null };

  /** Go on with the flash, for at most FLASH_BUDGET_MS; returns the index of the ready radius nearest to `want`. / 퍼지는 빛 계산을 이어 감 */
  function flashAt(scene, data, flash) {
    const key = `${data.key}|${flash.range}`;
    if (flashCache.key !== key) flashCache = { key, ready: new Map(), work: null };
    const step = flash.range / FLASH_STEPS, want = Math.max(1, Math.min(FLASH_STEPS, Math.round(flash.r / step)));
    const t0 = performance.now();
    while (performance.now() - t0 < FLASH_BUDGET_MS) {
      if (!flashCache.work) {
        if (flashCache.ready.has(want)) break;
        const lines = flashShell(scene.world, scene.listener.position.slice(0, 3), want * step, { coarse: true });
        flashCache.work = { i: want, lines: lines.map((l) => ({ cut: l.cut, pts: l.pts, images: [] })), li: 0 };
      }
      const wk = flashCache.work, line = wk.lines[wk.li];
      line.images.push(data.sight.images(line.pts[line.images.length], new Float32Array(data.n * 5)));
      if (line.images.length === line.pts.length && ++wk.li === wk.lines.length) { flashCache.ready.set(wk.i, wk.lines); flashCache.work = null; }
    }
    let best = -1;
    for (const i of flashCache.ready.keys()) if (best < 0 || Math.abs(i - want) < Math.abs(best - want)) best = i;
    return { index: best, r: best * step, pending: !flashCache.ready.has(want) };
  }

  function compute(scene) {
    const eye = scene.listener.position.slice(0, 3);
    const key = JSON.stringify([scene.world.geometry, scene.world.shape, eye, scene.sources.map((s) => s.position)]);
    if (cache && cache.key === key) return cache;
    const sight = sightProvider(scene, eye);
    const n = sight.count;
    const lines = landmarks(scene, eye).map((line) => ({ kind: line.kind, images: line.pts.map((p) => sight.images(p, new Float32Array(n * 5))) }));
    const sources = scene.sources.map((s) => { const im = sight.images(s.position, new Float32Array(n * 5)); return { id: s.id, name: s.name, images: im, phases: Array.from({ length: n }, (_, i) => sight.phase(i)) }; });
    cache = { key, n, lines, sources, sight };
    return cache;
  }

  /** @param view { yaw, pitch, fov } in degrees. Returns what was drawn, for the self-checks. */
  function draw(g, w, h, scene, selected, view, colours, beam = null, flash = null) {
    const data = compute(scene);
    const yaw = (view.yaw * Math.PI) / 180, pitch = (view.pitch * Math.PI) / 180;
    const P = makeProjector({ target: [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)], distance: 1, azimuth: -view.yaw, elevation: -view.pitch, ortho: false, fov: view.fov }, w, h);
    const F = h / 2 / Math.tan((view.fov * Math.PI) / 360);
    g.fillStyle = colours.bg; g.fillRect(0, 0, w, h);
    const a = [0, 0, 0], b = [0, 0, 0];
    const fog = (L) => Math.exp((-2.2 * L) / VIEW_DISTANCE);
    g.lineCap = 'round';
    let segments = 0;
    for (const line of data.lines) {
      g.strokeStyle = line.kind === 'post' ? colours.listener : line.kind === 'edge' ? colours.wall : '#5b6676';
      g.lineWidth = line.kind === 'grid' ? 1 : 1.6;
      for (let i = 0; i < data.n; i++) {
        for (let k = 1; k < line.images.length; k++) {
          const p = line.images[k - 1], q = line.images[k], o = i * 5;
          if (!(p[o + 4] > 0 && q[o + 4] > 0)) continue; // the path exists at both ends / 양 끝에서 경로가 있어야 함
          P.project(p.subarray(o, o + 3), a); P.project(q.subarray(o, o + 3), b);
          if (a[2] <= 0.02 || b[2] <= 0.02) continue;
          if (Math.hypot(a[0] - b[0], a[1] - b[1]) > w * 0.35) continue; // the image tore between the samples / 표본 사이에서 상이 찢어짐
          if ((a[0] < 0 && b[0] < 0) || (a[0] > w && b[0] > w) || (a[1] < 0 && b[1] < 0) || (a[1] > h && b[1] > h)) continue;
          g.globalAlpha = Math.min(1, 0.15 + 0.85 * fog(0.5 * (p[o + 3] + q[o + 3])));
          g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
          segments++;
        }
      }
    }
    // the laser sent from here: seen only where it comes back into view / 여기서 쏜 레이저: 시야로 돌아오는 곳에서만 보임
    if (beam) {
      if (!beamCache || beamCache.path !== beam.path.pts || beamCache.key !== data.key) {
        const sight = sightProvider(scene, scene.listener.position.slice(0, 3));
        const every = Math.max(1, Math.ceil(beam.path.pts.length / 500)), images = [], at = [];
        for (let k = 0; k < beam.path.pts.length; k += every) { images.push(sight.images(beam.path.pts[k], new Float32Array(data.n * 5))); at.push(k * beam.path.step); }
        beamCache = { path: beam.path.pts, key: data.key, images, at };
      }
      g.strokeStyle = '#ff5a6e'; g.lineWidth = 2;
      for (let i = 0; i < data.n; i++) {
        for (let k = 1; k < beamCache.images.length && beamCache.at[k] <= beam.head; k++) {
          const p = beamCache.images[k - 1], q = beamCache.images[k], o = i * 5;
          if (!(p[o + 4] > 0 && q[o + 4] > 0)) continue;
          P.project(p.subarray(o, o + 3), a); P.project(q.subarray(o, o + 3), b);
          if (a[2] <= 0.02 || b[2] <= 0.02 || Math.hypot(a[0] - b[0], a[1] - b[1]) > w * 0.35) continue;
          g.globalAlpha = Math.min(1, (0.12 + 0.88 * brightness(beamCache.at[k], beam.half)) * (0.2 + 0.8 * fog(q[o + 3])));
          g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
        }
      }
      g.globalAlpha = 1;
    }
    // the flash sent from here, at the nearest radius worked out / 여기서 퍼진 빛: 구해 둔 가장 가까운 반지름
    let flashInfo = null;
    if (flash) {
      flashInfo = flashAt(scene, data, flash);
      const lines = flashCache.ready.get(flashInfo.index);
      if (lines) {
        g.strokeStyle = '#ffe9a8'; g.lineWidth = 1;
        const al = 0.1 + 0.6 * brightness(flashInfo.r, flash.half);
        for (const line of lines) for (let i = 0; i < data.n; i++) {
          for (let k = 1; k < line.images.length; k++) {
            if (line.cut[k]) continue;
            const p = line.images[k - 1], q = line.images[k], o = i * 5;
            if (!(p[o + 4] > 0 && q[o + 4] > 0)) continue;
            P.project(p.subarray(o, o + 3), a); P.project(q.subarray(o, o + 3), b);
            if (a[2] <= 0.02 || b[2] <= 0.02 || Math.hypot(a[0] - b[0], a[1] - b[1]) > w * 0.35) continue;
            if ((a[0] < 0 && b[0] < 0) || (a[0] > w && b[0] > w) || (a[1] < 0 && b[1] < 0) || (a[1] > h && b[1] > h)) continue;
            g.globalAlpha = Math.min(1, al * (0.2 + 0.8 * fog(q[o + 3])));
            g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
          }
        }
        g.globalAlpha = 1;
      }
    }
    // sources, far to near; the nearest image of each carries its name / 음원: 먼 것부터. 각 음원의 가장 가까운 상에 이름
    const spots = [], away = [];
    const onScreen = (s) => !(s.x < -s.size || s.y < -s.size || s.x > w + s.size || s.y > h + s.size);
    for (const s of data.sources) {
      let near = -1;
      for (let i = 0; i < data.n; i++) if (s.images[i * 5 + 4] > 0 && (near < 0 || s.images[i * 5 + 3] < s.images[near * 5 + 3])) near = i;
      if (near < 0) continue; // nothing within VIEW_DISTANCE / 보이는 거리 안에 경로 없음
      let shown = 0;
      for (let i = 0; i < data.n; i++) {
        const o = i * 5;
        if (!(s.images[o + 4] > 0)) continue;
        P.project(s.images.subarray(o, o + 3), a);
        if (a[2] <= 0.02) continue;
        const spot = { x: a[0], y: a[1], L: s.images[o + 3], size: Math.max(MIN_SPOT, Math.min(h * 0.45, F * 0.12 * s.images[o + 4])), phase: s.phases[i], name: s.name, sel: s.id === selected, first: i === near };
        spots.push(spot);
        if (onScreen(spot)) shown++;
      }
      if (!shown) away.push({ dir: s.images.subarray(near * 5, near * 5 + 3), L: s.images[near * 5 + 3], name: s.name, sel: s.id === selected, phase: s.phases[near] });
    }
    spots.sort((p, q) => q.L - p.L);
    g.font = '11px system-ui, sans-serif'; g.textBaseline = 'top';
    let drawn = 0;
    for (const s of spots) {
      if (!onScreen(s)) continue;
      drawn++;
      g.globalAlpha = Math.min(1, 0.25 + 0.75 * fog(s.L));
      g.fillStyle = `hsl(${HUES[s.phase]}, 80%, ${s.sel ? 72 : 62}%)`;
      g.beginPath(); g.arc(s.x, s.y, s.size, 0, 7); g.fill();
      g.lineWidth = s.sel ? 2 : 1.2; g.strokeStyle = s.sel ? colours.text : colours.bg; g.stroke(); // an edge that keeps it off the grid / 격자와 구별되는 테두리
      if (s.first) {
        g.globalAlpha = 1;
        g.lineWidth = 1; g.strokeStyle = colours.text;
        g.beginPath(); g.arc(s.x, s.y, s.size + 4, 0, 7); g.stroke();
        g.fillStyle = colours.text; g.fillText(`${s.name} · ${s.L.toFixed(1)} m`, s.x + s.size + 7, s.y - 6);
      }
    }
    g.globalAlpha = 1;
    // sources with no image on screen: an arrow at the edge towards the nearest one / 화면에 상이 없는 음원: 가장 가까운 상 쪽 가장자리에 화살표
    const fwd = [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)], rgt = [Math.cos(yaw), -Math.sin(yaw), 0];
    const up = [rgt[1] * fwd[2] - rgt[2] * fwd[1], rgt[2] * fwd[0] - rgt[0] * fwd[2], rgt[0] * fwd[1] - rgt[1] * fwd[0]];
    const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    for (const s of away) {
      let sx = dot(s.dir, rgt), sy = -dot(s.dir, up);
      const n = Math.hypot(sx, sy);
      if (n < 1e-9) { sx = 0; sy = 1; } else { sx /= n; sy /= n; } // straight behind: point down / 바로 뒤: 아래를 가리킴
      const m = 18, t = Math.min(sx ? (w / 2 - m) / Math.abs(sx) : Infinity, sy ? (h / 2 - m - (sy > 0 ? 16 : 0)) / Math.abs(sy) : Infinity); // clear of the status line / 아래 상태 줄을 피함
      const x = w / 2 + sx * t, y = h / 2 + sy * t;
      g.fillStyle = `hsl(${HUES[s.phase]}, 80%, ${s.sel ? 72 : 62}%)`;
      g.beginPath(); g.moveTo(x + sx * 9, y + sy * 9); g.lineTo(x - sx * 5 - sy * 6, y - sy * 5 + sx * 6); g.lineTo(x - sx * 5 + sy * 6, y - sy * 5 - sx * 6); g.closePath(); g.fill();
      g.fillStyle = colours.text;
      g.textAlign = sx > 0.3 ? 'right' : sx < -0.3 ? 'left' : 'center'; g.textBaseline = sy > 0.3 ? 'bottom' : sy < -0.3 ? 'top' : 'middle';
      g.fillText(`${s.name} · ${s.L.toFixed(1)} m`, x - sx * 12, y - sy * 12);
      g.textAlign = 'left'; g.textBaseline = 'top';
    }
    // where the head points / 머리가 향하는 곳
    g.strokeStyle = colours.text; g.lineWidth = 1;
    g.beginPath(); g.moveTo(w / 2 - 7, h / 2); g.lineTo(w / 2 + 7, h / 2); g.moveTo(w / 2, h / 2 - 7); g.lineTo(w / 2, h / 2 + 7); g.stroke();
    return { segments, spots: spots.length, drawn, away: away.length, flash: flashInfo };
  }

  return { draw, compute, invalidate() { cache = null; } };
}
