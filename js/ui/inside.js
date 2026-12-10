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
 */

import { allocPaths, makeProvider } from '../engine/listener.js';
import { latticeVectors, worldAxes } from '../engine/world.js';
import { makeProjector } from './camera.js';
import { brightness } from './light.js';

const VIEW_DISTANCE = 60; // metres of path shown / 보여 주는 경로 길이
const HUES = [36, 200, 290, 120]; // image colour by the number of focal lines its path has passed (mod 4) / 지난 초점선 수에 따른 색

/** A stand-in for the filter basis: one flat band, so that a path's gain is just 1/√|J| (in units of 1/m). / 기저의 대역: 경로 이득이 곧 1/√|J| */
function sightBasis(world) {
  const focal = ['s2r', 'nil', 'sl2', 'fibered'].includes(world.geometry?.type);
  return { n: 3, c: 1, K: focal ? 2 : 1, bands: 1, modes: focal ? 2 : 1, bandNeper: [0], rRef: 1, exponent: 1, nearCoef: 0 };
}

export function sightProvider(scene, eye) {
  const sh = scene.world.shape;
  const sc = { ...scene, listener: { ...scene.listener, type: 'point', position: [eye[0], eye[1], eye[2], 0, 0] }, world: { ...scene.world, dimension: 3, shape: { ...sh, maxOrder: Math.min(sh.maxOrder, 3), wallAbsorption: 0 } } }; // mirrors do not shrink what they show / 거울은 상을 줄이지 않음
  const basis = sightBasis(scene.world);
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

export function createInsideView() {
  let cache = null, beamCache = null;

  function compute(scene) {
    const eye = scene.listener.position.slice(0, 3);
    const key = JSON.stringify([scene.world.geometry, scene.world.shape, eye, scene.sources.map((s) => s.position)]);
    if (cache && cache.key === key) return cache;
    const sight = sightProvider(scene, eye);
    const n = sight.count;
    const lines = landmarks(scene, eye).map((line) => ({ kind: line.kind, images: line.pts.map((p) => sight.images(p, new Float32Array(n * 5))) }));
    const sources = scene.sources.map((s) => { const im = sight.images(s.position, new Float32Array(n * 5)); return { id: s.id, name: s.name, images: im, phases: Array.from({ length: n }, (_, i) => sight.phase(i)) }; });
    cache = { key, n, lines, sources };
    return cache;
  }

  /** @param view { yaw, pitch, fov } in degrees. Returns what was drawn, for the self-checks. */
  function draw(g, w, h, scene, selected, view, colours, beam = null) {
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
    // sources, far to near / 음원: 먼 것부터
    const spots = [];
    for (const s of data.sources) for (let i = 0; i < data.n; i++) {
      const o = i * 5;
      if (!(s.images[o + 4] > 0)) continue;
      P.project(s.images.subarray(o, o + 3), a);
      if (a[2] <= 0.02) continue;
      spots.push({ x: a[0], y: a[1], L: s.images[o + 3], size: Math.max(1.5, Math.min(h * 0.45, F * 0.12 * s.images[o + 4])), phase: s.phases[i], name: s.name, sel: s.id === selected, first: i === 0 });
    }
    spots.sort((p, q) => q.L - p.L);
    g.font = '11px system-ui, sans-serif'; g.textBaseline = 'top';
    for (const s of spots) {
      if (s.x < -s.size || s.y < -s.size || s.x > w + s.size || s.y > h + s.size) continue;
      g.globalAlpha = Math.min(1, 0.25 + 0.75 * fog(s.L));
      g.fillStyle = `hsl(${HUES[s.phase]}, 80%, ${s.sel ? 72 : 62}%)`;
      g.beginPath(); g.arc(s.x, s.y, s.size, 0, 7); g.fill();
      if (s.first) { g.fillStyle = colours.text; g.fillText(`${s.name} · ${s.L.toFixed(1)} m`, s.x + s.size + 5, s.y - 6); }
    }
    g.globalAlpha = 1;
    // where the head points / 머리가 향하는 곳
    g.strokeStyle = colours.text; g.lineWidth = 1;
    g.beginPath(); g.moveTo(w / 2 - 7, h / 2); g.lineTo(w / 2 + 7, h / 2); g.moveTo(w / 2, h / 2 - 7); g.lineTo(w / 2, h / 2 + 7); g.stroke();
    return { segments, spots: spots.length };
  }

  return { draw, compute, invalidate() { cache = null; } };
}
