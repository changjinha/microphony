/**
 * Microphony — core/envelope.js
 * Envelopes: any number in the scene can follow a curve over time instead of staying put. Pure data helpers (no DOM).
 * 엔벨로프: 장면의 어떤 수든 고정값 대신 시간에 따른 곡선을 따르게 함. 순수 데이터 도우미.
 *
 * In the scene file / 장면 파일에서
 *   scene.envelopes = [{ path, on, points: [[t, value], …] }]
 *   path    the number it drives, as dot-separated keys from the scene root; an element of `sources` is named by its id
 *           with '@' (sources.@src12.position.0), other arrays by index (world.shape.generators.1.turn).
 *   on      false keeps the curve but uses the plain value. / 끄면 곡선은 남기고 원래 값을 씀
 *   points  breakpoints (emission time in seconds, value), sorted; straight lines between them, the first and the last
 *           value held before and after. / 꺾은선, 처음과 끝 값은 그 앞뒤로 유지
 *   Signals (signals.*) are not driven: their sound is made once from fixed parameters, and shaping a sound over time
 *   is Flexatone's work. / 신호의 매개변수는 대상이 아님 (소리를 시간에 따라 빚는 것은 Flexatone의 몫)
 *
 * Switch tracks / 전환 트랙
 *   An entry whose path is one of the scene's choices (SWITCHES in core/scene.js: the geometry, the shape, the axis
 *   boundaries, the flat axis w, the listener type, the translation) is a switch track: { path, on, step: true,
 *   points: [[t, value], …] } with values from that choice's list (strings, or 0 / 1 for the flat axis). It is a
 *   staircase: each value holds from its time until the next point (before the first point the first value). `step`
 *   is worked out from the path on load; it is written so that a reader of the file can tell.
 *   They are rendered as the world at emission time (below), so a switch is a crossfade one block long. What is and is
 *   not continuous at a switch: the sound already in flight keeps the world it was emitted into, and the new world is
 *   faded in over one block. Coordinates are NOT converted: the same numbers name another point in another geometry
 *   (a position in S³ is a geodesic distance and direction from the origin, in the stretch family a point of its own
 *   coordinates; a room occupies [0, size], free space has no walls), so a source may jump in distance and direction,
 *   or lie outside a room it was inside of (then the render says so in a note). The dimension n, the filter basis and
 *   the reference level change with the world; nothing is matched across the switch. Numbers (radius, κ, τ, rates,
 *   sizes) are read from their own envelopes at the same time, whatever the choice.
 *   선택 값(기하, 모양, 축 경계, 평탄한 축 w, 청자 종류, 번역)의 경로는 전환 트랙: 다음 점까지 값을 유지하는 계단.
 *   방출 시각의 세계로 렌더되므로 전환은 블록 하나 길이의 교차 페이드. 이미 날아가는 소리는 옛 세계를 유지.
 *   좌표는 변환하지 않음: 같은 수가 다른 기하에서는 다른 점이므로 음원이 거리·방향을 건너뛰거나 방 밖에 놓일 수 있음(알림).
 *   차원 n, 필터 기저, 기준 음량도 세계를 따라 바뀜. 숫자 값은 그 시각의 자기 엔벨로프 값을 그대로 씀.
 *
 * How the renderer uses them (engine/render.js) / 렌더러가 쓰는 방식
 *   source gain     exact: the emitted signal is multiplied by the curve, sample by sample.
 *   source passthrough   exact: per emission sample, like the gain (engine/render.js); a follower of a pair uses its
 *                   leader's. 통과 몫도 표본 단위로 정확.
 *   source position and motion   exact: the source becomes a moving source and the curve is read at every trajectory
 *                   sample (200 per second), so Doppler follows from the changing delay as for any motion.
 *   everything else (world, listener, translation, render length)   the WORLD AT EMISSION TIME: emission time is cut into
 *                   overlapping blocks of ENVELOPE_HOP seconds with raised-cosine weights that add up to 1; the sound
 *                   emitted in a block is rendered through the scene as it is at the block's centre. Linear, so a curve
 *                   that does not move gives exactly the plain render. What it does not do: a sound already in flight
 *                   keeps the world it was emitted into (a room that grows does not stretch an echo already travelling),
 *                   a moving listener is heard as a crossfade of responses (no Doppler from the listener's motion), and
 *                   a change faster than the block rate is smoothed to it.
 *   소스 이득·위치·운동은 표본 단위로 정확. 나머지는 "방출 시각의 세계": 방출 시간을 겹치는 블록(합이 1인 코사인 창)으로 나눠
 *   블록 중심 시각의 장면으로 렌더. 이미 날아가는 소리는 방출될 때의 세계를 유지하고, 청자 이동은 응답 사이의 교차 페이드
 *   (청자 쪽 도플러 없음), 블록보다 빠른 변화는 매끄럽게 됨.
 */

/** Block length of the world-at-emission-time render, seconds (full render; previews may use a longer one). / 블록 길이 */
export const ENVELOPE_HOP = 0.05;
export const ENVELOPE_MAX_POINTS = 256;
export const ENVELOPE_MAX = 512;

const SOURCE_PREFIX = 'sources.';

/** Path string → keys. Numeric keys become numbers. / 경로 문자열 → 키 목록 */
export function parsePath(path) {
  return String(path).split('.').filter((k) => k !== '').map((k) => (/^\d+$/.test(k) ? +k : k));
}

/**
 * The object and key a path ends in, when the value there is a finite number (with `any`: a string or a boolean as
 * well, for switch tracks); else null. / 경로가 가리키는 수의 자리 (any면 문자열·참거짓도)
 */
export function resolvePath(scene, path, any = false) {
  const keys = parsePath(path);
  if (!keys.length) return null;
  let obj = scene;
  for (let i = 0; i < keys.length - 1; i++) {
    obj = step(obj, keys[i]);
    if (obj == null || typeof obj !== 'object') return null;
  }
  const key = keys[keys.length - 1];
  if (obj == null || typeof obj !== 'object' || !(key in obj)) return null;
  const v = obj[key];
  if (typeof v === 'number' ? !Number.isFinite(v) : !(any && (typeof v === 'string' || typeof v === 'boolean'))) return null;
  return { obj, key };
}
function step(obj, key) {
  if (Array.isArray(obj) && typeof key === 'string' && key[0] === '@') return obj.find((x) => x && String(x.id) === key.slice(1));
  return obj?.[key];
}
export const readPath = (scene, path) => { const r = resolvePath(scene, path, true); return r ? r.obj[r.key] : undefined; };
export function writePath(scene, path, value) { const r = resolvePath(scene, path, typeof value !== 'number'); if (r) r.obj[r.key] = value; return !!r; }

/** Is this path one an envelope may drive? / 엔벨로프가 움직일 수 있는 경로인가 */
export const drivable = (path) => typeof path === 'string' && !path.startsWith('signals.') && !path.startsWith('envelopes.') && !/^(format|version|sampleRate)$/.test(path);

/** Value of a breakpoint list at time t: straight lines, ends held. / 꺾은선의 t에서의 값 */
export function envelopeValue(points, t) {
  const n = points.length;
  if (!n) return NaN;
  if (t <= points[0][0]) return points[0][1];
  if (t >= points[n - 1][0]) return points[n - 1][1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (points[mid][0] <= t) lo = mid; else hi = mid; }
  const [t0, v0] = points[lo], [t1, v1] = points[hi];
  return t1 > t0 ? v0 + ((v1 - v0) * (t - t0)) / (t1 - t0) : v1;
}

/** Value of a switch track's points at time t: the last point at or before t (the first before them all). / 계단의 t에서의 값 */
export function stepValue(points, t) {
  const n = points.length;
  if (!n) return undefined;
  if (t < points[0][0]) return points[0][1];
  let lo = 0, hi = n; // first index with time > t / t보다 늦은 첫 점
  while (lo < hi) { const mid = (lo + hi) >> 1; if (points[mid][0] <= t) lo = mid + 1; else hi = mid; }
  return points[lo - 1][1];
}
/** Value of an envelope or a switch track at time t. / 엔벨로프 또는 전환 트랙의 t에서의 값 */
export const trackValue = (e, t) => (e.step ? stepValue(e.points, t) : envelopeValue(e.points, t));

/**
 * Defaults and clamps for scene.envelopes, against the scene they belong to (already normalised otherwise).
 * `switches` (SWITCHES of core/scene.js): paths that make switch tracks, with their allowed values.
 * 기본값과 범위. switches: 전환 트랙이 되는 경로와 허용 값.
 */
export function normalizeEnvelopes(raw, scene, switches = {}) {
  const out = [];
  const seen = new Set();
  for (const e of Array.isArray(raw) ? raw.slice(0, ENVELOPE_MAX) : []) {
    const path = typeof e?.path === 'string' ? e.path : '';
    const allowed = Object.prototype.hasOwnProperty.call(switches, path) ? switches[path] : null;
    if (allowed) {
      if (seen.has(path) || !resolvePath(scene, path, true)) continue;
      // values as the list has them: 0 / 1 from '0' / '1' too; anything else is dropped / 목록에 있는 값만
      const points = (Array.isArray(e.points) ? e.points : [])
        .map((p) => [+p?.[0], allowed.find((a) => a === p?.[1] || (typeof a === 'number' && p?.[1] !== '' && p?.[1] != null && a === +p[1]))])
        .filter((p) => Number.isFinite(p[0]) && p[1] !== undefined)
        .sort((a, b) => a[0] - b[0]).slice(0, ENVELOPE_MAX_POINTS);
      if (!points.length) continue;
      seen.add(path);
      out.push({ path, on: e.on !== false, step: true, points });
      continue;
    }
    if (!drivable(path) || seen.has(path) || !resolvePath(scene, path)) continue;
    const points = (Array.isArray(e.points) ? e.points : [])
      .map((p) => [+p?.[0], +p?.[1]]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .sort((a, b) => a[0] - b[0]).slice(0, ENVELOPE_MAX_POINTS);
    if (!points.length) continue;
    seen.add(path);
    out.push({ path, on: e.on !== false, points });
  }
  return out;
}

export const activeEnvelopes = (scene) => (scene.envelopes || []).filter((e) => e.on && e.points.length);
export const isSourceEnvelope = (e) => e.path.startsWith(SOURCE_PREFIX);
/** Envelopes rendered by blocks (everything but the sources). / 블록으로 렌더되는 엔벨로프 (음원 외 전부) */
export const worldEnvelopes = (scene) => activeEnvelopes(scene).filter((e) => !isSourceEnvelope(e));
export const hasWorldEnvelopes = (scene) => worldEnvelopes(scene).length > 0;
/** Active envelopes on one source: gain, passthrough, and the rest (position, motion, pair offset). / 음원 하나의 엔벨로프 */
export function sourceEnvelopes(scene, src) {
  const pre = `${SOURCE_PREFIX}@${src.id}.`;
  const all = activeEnvelopes(scene).filter((e) => e.path.startsWith(pre));
  const gain = all.find((e) => e.path === `${pre}gainDb`) || null, passthrough = all.find((e) => e.path === `${pre}passthrough`) || null;
  return { gain, passthrough, motion: all.filter((e) => e !== gain && e !== passthrough), prefix: pre };
}
/** The source a follower moves with (core/scene.js linkPairs), or null. / 따라가는 음원의 이끄는 음원 */
const leaderOf = (scene, src) => (src.pair ? scene.sources.find((s) => s.id === src.pair.of && !s.pair) || null : null);
/** Does this source move, by its motion, by an envelope on where it is, or with the source it follows? / 음원이 움직이는가 */
export function sourceMoves(scene, src) {
  const lead = leaderOf(scene, src);
  if (lead) return sourceMoves(scene, lead) || sourceEnvelopes(scene, src).motion.length > 0;
  return (!!src.motion && src.motion.type !== 'fixed') || sourceEnvelopes(scene, src).motion.length > 0;
}

/**
 * (t, out) → position of `src` at emission time t with its envelopes applied, using `positionAt(src, t, out)`
 * (core/scene.js sourcePositionAt, passed in to keep this file free of imports). A follower of a pair is its
 * leader's position plus its offset (each with their curves). / 엔벨로프를 적용한 음원 위치 함수 (쌍: 이끄는 음원 + 간격)
 */
export function makeSourcePositionAt(scene, src, positionAt) {
  const lead = leaderOf(scene, src);
  if (lead) {
    const at = makeSourcePositionAt(scene, lead, positionAt);
    const { motion, prefix } = sourceEnvelopes(scene, src);
    const off = src.pair.offset;
    const curves = motion.map((e) => ({ e, k: +e.path.slice(prefix.length).split('.')[2] })).filter((c) => c.k >= 0 && c.k < 5);
    return (t, out) => {
      at(t, out);
      for (let k = 0; k < 5; k++) out[k] += off[k];
      for (const { e, k } of curves) out[k] += envelopeValue(e.points, t) - off[k];
      return out;
    };
  }
  const { motion, prefix } = sourceEnvelopes(scene, src);
  if (!motion.length) return (t, out) => positionAt(src, t, out);
  const s = structuredClone(src);
  const slots = motion.map((e) => ({ e, r: resolvePath({ sources: [s] }, `sources.@${src.id}.${e.path.slice(prefix.length)}`) })).filter((x) => x.r);
  return (t, out) => {
    for (const { e, r } of slots) r.obj[r.key] = clampSourceValue(r.key, envelopeValue(e.points, t));
    return positionAt(s, t, out);
  };
}
/** The clamps normalizeScene puts on a source's motion, for the keys a curve may cross. / 곡선이 넘을 수 있는 값의 범위 */
function clampSourceValue(key, v) {
  if (key === 'duration') return Math.max(0.01, v);
  if (key === 'period') return Math.abs(v) < 1e-3 ? (v < 0 ? -1e-3 : 1e-3) : v;
  return v;
}

/** Gain factor of a source at emission time t (its gainDb, or its gain curve in dB). / 음원의 이득 (배수) */
export function sourceGainAt(scene, src) {
  const { gain } = sourceEnvelopes(scene, src);
  if (!gain) { const g = Math.pow(10, src.gainDb / 20); return () => g; }
  return (t) => Math.pow(10, envelopeValue(gain.points, t) / 20);
}

/**
 * Passthrough of a source at emission time t (its leader's, for a follower of a pair): { at(t), curve, value }.
 * `curve` false means the constant `value`. / 음원의 통과 몫 (쌍의 따라가는 음원은 이끄는 음원의 것)
 */
export function sourcePassthrough(scene, src) {
  const own = leaderOf(scene, src) || src;
  const { passthrough } = sourceEnvelopes(scene, own);
  const value = Math.min(1, Math.max(0, +own.passthrough || 0));
  if (!passthrough) return { curve: false, value, at: () => value };
  // a flat curve is a constant: the same render as the plain value / 평평한 곡선은 상수와 같은 렌더
  const v0 = passthrough.points[0][1];
  if (passthrough.points.every((q) => q[1] === v0)) { const c = Math.min(1, Math.max(0, v0)); return { curve: false, value: c, at: () => c }; }
  return { curve: true, value, at: (t) => Math.min(1, Math.max(0, envelopeValue(passthrough.points, t))) };
}

/**
 * The scene as it is at time t: a copy with the chosen envelopes' values written in, then passed through `normalize`
 * (normalizeScene) so every value keeps its clamp. which: 'world' (all but the sources, which stay driven) or 'all'
 * (everything, and the envelopes are dropped: a frozen picture), 'switches' (the switch tracks only, the envelopes
 * kept: what the panels and the viewport show at the playhead). / 시각 t의 장면 (복사본)
 */
export function sceneAt(scene, t, normalize, which = 'world') {
  const list = which === 'all' ? activeEnvelopes(scene) : which === 'switches' ? switchTracks(scene) : worldEnvelopes(scene);
  if (!list.length && which !== 'all') return scene;
  const s = structuredClone(scene);
  for (const e of list) writePath(s, e.path, trackValue(e, t));
  if (which === 'all') s.envelopes = [];
  return normalize ? normalize(s) : s;
}
/** Values of the world envelopes (and switch tracks) at t, as a key: equal keys = the same world. / 세계 엔벨로프 값의 열쇠 */
export const worldKey = (list, t) => list.map((e) => trackValue(e, t)).join(',');
/** The switch tracks that are on. / 켜진 전환 트랙 */
export const switchTracks = (scene) => activeEnvelopes(scene).filter((e) => e.step);

/**
 * Raised-cosine weight of a run of blocks with centres j0·H … j1·H: 1 between the centres, cos² down to 0 one hop beyond
 * each end. Runs side by side add up to 1. / 블록 묶음의 가중치: 중심 사이는 1, 양끝은 한 hop에 걸쳐 cos²로 0까지
 */
export function runWeight(j0, j1, H) {
  const a = j0 * H, b = j1 * H;
  return (t) => {
    if (t < a) { const u = (a - t) / H; return u >= 1 ? 0 : Math.cos((Math.PI / 2) * u) ** 2; }
    if (t > b) { const u = (t - b) / H; return u >= 1 ? 0 : Math.cos((Math.PI / 2) * u) ** 2; }
    return 1;
  };
}

/**
 * Find which scene number a UI getter reads, so a control can offer an envelope for it. `get` reads through
 * `getScene()`; the candidate paths are the numbers it touched, and one is confirmed by writing a marker value there
 * and seeing `get` return it (then the value is put back). Paths through `sources` are given by id.
 * Returns the path, or null (the control shows something derived, not a scene number).
 * 조절기가 읽는 장면의 수를 찾음: 읽힌 수들 중 표식값을 써 넣었을 때 get이 그 값을 돌려주는 경로를 확인.
 */
export function detectPath(getScene, setScene, get) {
  const real = getScene();
  const touched = [];
  const wrap = (obj, keys) => new Proxy(obj, {
    get(target, prop, recv) {
      const v = Reflect.get(target, prop, recv);
      if (typeof prop === 'symbol') return v;
      const k = /^\d+$/.test(prop) ? +prop : prop;
      const id = Array.isArray(target) && typeof k === 'number' && target[k] && typeof target[k] === 'object' && 'id' in target[k] ? `@${target[k].id}` : null;
      const next = [...keys, id && keys.length === 1 && keys[0] === 'sources' ? id : k];
      if (typeof v === 'number') touched.push(next);
      return v && typeof v === 'object' ? wrap(v, next) : v;
    },
  });
  let value;
  setScene(wrap(real, []));
  try { value = get(); } catch { value = undefined; } finally { setScene(real); }
  if (typeof value !== 'number') return null;
  const tried = new Set();
  for (let i = touched.length - 1; i >= 0; i--) {
    const path = touched[i].join('.');
    if (tried.has(path) || !drivable(path)) continue;
    tried.add(path);
    const r = resolvePath(real, path);
    if (!r) continue;
    const keep = r.obj[r.key];
    const marker = keep + 0.123456789 + (Math.abs(keep) * 1e-7);
    let back;
    r.obj[r.key] = marker;
    try { back = get(); } catch { back = undefined; } finally { r.obj[r.key] = keep; }
    if (back === marker) return path;
  }
  return null;
}
