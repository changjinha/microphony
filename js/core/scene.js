/**
 * Microphony — core/scene.js
 * The scene document: one versioned JSON object. Pure data helpers (no DOM).
 * 장면 문서: 버전이 붙은 JSON 하나. 순수 데이터 도우미.
 *
 * Conventions written into every scene file / 모든 장면 파일에 적히는 규약:
 *   units       metres, seconds, degrees; 48 kHz.
 *   axes        right-handed. x = right, y = front, z = up (the monitor looks down the z axis: x to the right, y up the screen).
 *               Extra dimensions are w (4th) and v (5th); every shape is unbounded along them.
 *               A curved geometry uses x, y, z, and w as a flat axis when world.geometry.flatAxes = 1.
 *   yaw         0 = facing +y; positive turns to the right (clockwise seen from above).
 *   times       signal start times are EMISSION times. Propagation delay, Doppler and distance loss are applied here.
 *   clock       rendered audio runs on the listener's clock.
 *   signals vs sources  a signal is audio (a file or a built-in test signal); a source places one channel of a signal in the world.
 */

import { normalizeEnvelopes } from './envelope.js';
import { MATERIAL_KEYS, mediumPresetOf } from './media.js';

export const SCENE_FORMAT = 'microphony.scene';
export const GEOMETRY_TYPES = ['euclid', 'sphere', 'hyperbolic', 's2r', 'h2r', 'nil', 'sl2', 'fibered', 'sol', 'surfaces', 'solvable'];
export const SHAPE_TYPES = ['free', 'room', 'torus', 'custom', 'group', 'walls'];
export const BOUNDARY_KINDS = ['hard', 'soft', 'wrap', 'flip', 'open'];
/**
 * Choices that a switch track may change over emission time (core/envelope.js): path → the values it may take.
 * The first value of each list is not special; a value outside the list is dropped from the track.
 * 전환 트랙이 시간에 따라 바꿀 수 있는 선택 값: 경로 → 허용 값.
 */
export const SWITCHES = {
  'world.geometry.type': GEOMETRY_TYPES,
  'world.geometry.flatAxes': [0, 1],
  'world.shape.type': SHAPE_TYPES,
  'world.shape.axes.0': BOUNDARY_KINDS, 'world.shape.axes.1': BOUNDARY_KINDS, 'world.shape.axes.2': BOUNDARY_KINDS,
  'listener.type': ['point', 'wall'],
  'translation.type': ['stereo', 'binaural'],
};
export const SCENE_VERSION = 1;
export const SAMPLE_RATE = 48000;
export const TRAJECTORY_RATE = 200;

// Air at 20 °C, 50 % relative humidity (approximate ISO 9613-1 values), dB per metre. / 20 °C, 습도 50 % 공기의 근사값
export const AIR_ABSORPTION = { freqs: [250, 1000, 4000, 16000], dBPerMeter: [0.0013, 0.0047, 0.029, 0.2] };

/**
 * The six geometries that are points of the (κ, τ) plane (engine/fibered.js), each at its own radius R; H³ and Sol are
 * not on it. A blend is the straight line between two of them, (κ, τ) = (1 − t)·A + t·B.
 * (κ, τ) 평면 위의 여섯 기하 (반지름 R에서의 점). H³과 Sol은 이 평면에 없음. 보간은 두 점 사이의 직선.
 */
export const BLEND_GEOMETRIES = ['euclid', 'sphere', 's2r', 'h2r', 'nil', 'sl2'];
export function blendPoint(type, R) {
  const r = Math.max(0.5, +R || 10);
  switch (type) {
    case 'sphere': return [4 / (r * r), 1 / r]; // round S³ of radius R: κ = 4τ², τ = 1/R
    case 's2r': return [1 / (r * r), 0];
    case 'h2r': return [-1 / (r * r), 0];
    case 'nil': return [0, 1 / (2 * r)]; // engine/nil.js: τ = 1/(2R)
    case 'sl2': return [-1 / (r * r), 1 / (2 * r)]; // engine/sl2.js: λ = 1/R, τ = 1/(2R)
    default: return [0, 0];
  }
}
/** (κ, τ) of a blend, clamped as normalizeScene clamps them. / 보간의 (κ, τ) */
export function blendKappaTau(blend, R) {
  const a = blendPoint(blend.from, R), b = blendPoint(blend.to, R), t = blend.t;
  return [Math.min(4, Math.max(-4, (1 - t) * a[0] + t * b[0])), Math.min(2, Math.max(-2, (1 - t) * a[1] + t * b[1]))];
}

/**
 * The six geometries that are points of the (κ₁, κ₂) plane of a 'surfaces' world (engine/surfaces.js), each at the
 * radius R. 'euclid', 's2r' and 'h2r' are its κ₂ = 0 line, which is also the τ = 0 line of the (κ, τ) plane with the
 * flat axis on (E⁴, S²×E², H²×E²): the two planes are joined there, and a blend has both ends in one plane.
 * (κ₁, κ₂) 평면 위의 여섯 기하. 'euclid', 's2r', 'h2r'은 κ₂ = 0인 선이자 평탄한 축을 얹은 (κ, τ) 평면의 τ = 0인 선: 두 평면이 붙는 곳.
 */
export const SURFACE_BLEND = ['euclid', 's2r', 'h2r', 's2s2', 's2h2', 'h2h2'];
export function surfaceBlendPoint(type, R) {
  const r = Math.max(0.5, +R || 10), k = 1 / (r * r);
  switch (type) {
    case 's2r': return [k, 0];
    case 'h2r': return [-k, 0];
    case 's2s2': return [k, k];
    case 's2h2': return [k, -k];
    case 'h2h2': return [-k, -k];
    default: return [0, 0];
  }
}
/** (κ₁, κ₂) of a blend in a 'surfaces' world. / 곡면 × 곡면 보간의 (κ₁, κ₂) */
export function blendSurfaces(blend, R) {
  const a = surfaceBlendPoint(blend.from, R), b = surfaceBlendPoint(blend.to, R), t = blend.t;
  return [Math.min(4, Math.max(-4, (1 - t) * a[0] + t * b[0])), Math.min(4, Math.max(-4, (1 - t) * a[1] + t * b[1]))];
}
/**
 * The geometry type in which two named geometries can be blended in four dimensions: 'fibered' (with the flat axis)
 * when both are on the (κ, τ) plane, 'surfaces' when both are on the (κ₁, κ₂) plane, null when they share neither
 * (S³×E, Nil×E, SL₂R~×E with S²×S², S²×H², H²×H²: go by way of S²×E², H²×E² or E⁴).
 * 4차원에서 두 기하를 보간할 수 있는 평면. 공유하는 평면이 없으면 null.
 */
export const blendPlane = (from, to) => (BLEND_GEOMETRIES.includes(from) && BLEND_GEOMETRIES.includes(to) ? 'fibered' : SURFACE_BLEND.includes(from) && SURFACE_BLEND.includes(to) ? 'surfaces' : null);

export function defaultScene() {
  return {
    format: SCENE_FORMAT,
    version: SCENE_VERSION,
    units: { length: 'm', time: 's', angle: 'deg' },
    sampleRate: SAMPLE_RATE,
    axes: {
      handedness: 'right', x: 'right', y: 'front', z: 'up', extra: ['w', 'v'],
      yaw: '0 = facing +y, positive = clockwise seen from above',
      origin: 'room and torus occupy [0, size] on each axis',
      curved: 'in S3 and H3 a position is the point at geodesic distance |p| from the origin in the direction p/|p|; axes elsewhere are parallel-transported from the origin; in S2xR and H2xR this holds for (x, y) and z is the flat axis; with world.geometry.flatAxes = 1 the coordinate w is a flat axis on top of a curved geometry; in a surfaces world (x, y) and (z, w) are each such coordinates on their own surface',
    },
    signals: [],
    sources: [],
    world: {
      dimension: 3,
      nearField: true,
      // euclid | sphere (S³) | hyperbolic (H³) | s2r (S²×R) | h2r (H²×R; in both the flat axis is z) | nil (metric in engine/nil.js, τ = 1/(2·radius)) | sl2 (SL₂R~, engine/sl2.js); radius = radius of curvature in metres. Curved: open space, n = 3. / 곡률 반지름
      // solvable: the stretch family ds² = dz² + |e^(−zA)·dx|² (engine/solv.js); with flatAxes = 1 the axis w is one of its own, four dimensions / 늘임 가족
      // surfaces: (x, y) on a surface of curvature kappa, (z, w) on one of curvature kappa2 — four dimensions (engine/surfaces.js) / 곡면 × 곡면
      // flatAxes (curved types only, not surfaces): 1 lays a flat axis w on top of the three curved coordinates — four dimensions (engine/lift.js) / 휜 기하 위에 평탄한 축 w를 얹음
      // blend: when on, 'fibered' takes κ and τ from the line between two of BLEND_GEOMETRIES at t ∈ [0, 1], 'surfaces' takes κ₁ and κ₂ from the line between two of SURFACE_BLEND / 보간
      geometry: { type: 'euclid', radius: 10, flatAxes: 0, kappa: -0.04, tau: 0.1, kappa2: 0.04, stretch: [0.1, -0.1, 0], shear: [0, 0], blend: { on: false, from: 'euclid', to: 'nil', t: 0.5 } },
      // type free | room | torus | custom; custom takes axes: one of hard | soft | wrap | flip | open per axis (engine/world.js)
      // material: 'none' or a key of MATERIALS (core/media.js): what hard walls are made of; their reflection then follows from the impedances / 벽 재질
      shape: { type: 'room', size: [7, 5, 3], maxOrder: 8, wallAbsorption: 0.3, material: 'none', axes: ['hard', 'hard', 'hard'], angles: [90, 90, 90], generators: [], walls: [] },
      // preset: the key of MEDIA (core/media.js) these numbers equal, or 'custom' — worked out from them on load; density in kg/m³ / 사전 설정 이름은 값에서 다시 계산됨
      medium: { preset: 'air', soundSpeed: 343, density: 1.204, absorption: structuredClone(AIR_ABSORPTION), lowCut: 20, field: { type: 'none', gradient: [0, 0, 0.01], center: [0, 4, 0], width: 1.5, strength: -0.3 } },
      reference: { distance: 1, frequency: 1000 },
      exaggerations: [], // { quantity, factor, note } for every real-world constant that was scaled / 과장한 현실 상수의 배율 기록
    },
    listener: { type: 'point', position: [3.5, 1.5, 1.5, 0, 0], yaw: 0, wall: { patchSize: 0.15, reflective: false } },
    // head (binaural sphere model): 'air' = a head that hears the world's medium as we hear air; 'medium' = a human head put into that medium (engine/translate.js) / 머리가 놓인 매질
    translation: { type: 'stereo', hrtf: 'sphere', head: 'air' },
    render: { irLength: 2 },
    // numbers that follow a curve over emission time: { path, on, points: [[t, value], …] } (core/envelope.js) / 시간에 따라 곡선을 따르는 값
    // a path of SWITCHES makes a switch track instead: step: true, the value holds until the next point / SWITCHES의 경로는 전환 트랙(계단)
    envelopes: [],
  };
}

/**
 * Additive synth signal (builtin type 'synth', dsp/signals.js): a fundamental with five weighted analytic waves, one note
 * shaped by an ADSR envelope; with loop on, the note repeats back to back until `total` seconds.
 *   frequency Hz · timbre { sine, tri, saw, sqr, rich } ∈ [0, 1] · note s (one note, envelope included)
 *   attack, decay, release s · sustain level ∈ [0, 1] · loop bool · total s (signal length when looping)
 * 가산 합성 신호: 기본음 + 다섯 파형 가중합, ADSR 포락선 한 음; 반복이 켜지면 total 초까지 음을 이어 반복.
 */
export const SYNTH_WAVES = ['sine', 'tri', 'saw', 'sqr', 'rich'];
export const SYNTH_DEFAULTS = {
  frequency: 220, timbre: { sine: 1, tri: 0, saw: 0, sqr: 0, rich: 0 },
  note: 1, attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.3, loop: false, total: 4,
};
/** Defaults and clamps for the synth parameters; attack + decay + release never exceed the note. / 기본값과 범위 */
export function normalizeSynthParams(p = {}) {
  const c = (v, d, lo, hi) => Math.min(hi, Math.max(lo, num(v, d)));
  const D = SYNTH_DEFAULTS;
  const note = c(p.note, D.note, 0.01, 60);
  const out = {
    frequency: c(p.frequency, D.frequency, 1, 20000),
    timbre: Object.fromEntries(SYNTH_WAVES.map((k) => [k, c(p.timbre?.[k], D.timbre[k], 0, 1)])),
    note,
    attack: c(p.attack, D.attack, 0, 60), decay: c(p.decay, D.decay, 0, 60), sustain: c(p.sustain, D.sustain, 0, 1), release: c(p.release, D.release, 0, 60),
    loop: !!p.loop, total: c(p.total, D.total, 0.01, 600),
  };
  const sum = out.attack + out.decay + out.release;
  if (sum > note) { const k = note / sum; out.attack *= k; out.decay *= k; out.release *= k; } // squeezed in proportion / 비례해서 줄임
  return out;
}
/** Length of a synth signal in seconds. / 가산 합성 신호의 길이 */
export const synthLength = (p) => (p.loop ? p.total : p.note);

let idCounter = 0;
export const newId = (prefix) => `${prefix}${Date.now().toString(36)}${(idCounter++).toString(36)}`;

export function makeSignal(partial) {
  return { id: newId('sig'), name: 'signal', kind: 'builtin', channels: 1, duration: 0, start: 0, ...partial };
}

export function makeSource(partial) {
  return { id: newId('src'), name: 'source', signal: null, channel: 'mix', gainDb: 0, position: [2, 3.5, 1.5, 0, 0], motion: { type: 'fixed' }, passthrough: 0, ...partial };
}

const num = (v, d) => (Number.isFinite(+v) ? +v : d);
const vec = (v, n, d) => Array.from({ length: n }, (_, i) => num(v?.[i], d[i] ?? 0));

/** Fill in anything missing and coerce types; throws on a file that is not a scene. / 빠진 값을 채우고 형을 맞춤 */
export function normalizeScene(raw) {
  if (!raw || typeof raw !== 'object' || raw.format !== SCENE_FORMAT) throw new Error('not a Microphony scene file');
  if (num(raw.version, 0) > SCENE_VERSION) throw new Error(`scene version ${raw.version} is newer than this build reads (${SCENE_VERSION})`);
  const d = defaultScene();
  const w = raw.world || {};
  const sh = w.shape || {};
  const med = w.medium || {};
  const abs = med.absorption || {};
  const freqs = Array.isArray(abs.freqs) && abs.freqs.length === abs.dBPerMeter?.length && abs.freqs.length >= 1 ? abs.freqs.map(Number) : d.world.medium.absorption.freqs;
  const scene = {
    ...d,
    signals: (raw.signals || []).map((s) => ({
      id: String(s.id), name: String(s.name ?? 'signal'), kind: s.kind === 'file' ? 'file' : 'builtin',
      ...(s.kind === 'file' ? { file: { name: String(s.file?.name ?? s.name ?? '') } } : { builtin: { type: String(s.builtin?.type ?? 'impulse'), params: { ...(s.builtin?.params || {}) } } }),
      channels: Math.max(1, num(s.channels, 1) | 0), duration: Math.max(0, num(s.duration, 0)), start: num(s.start, 0),
    })),
    sources: (raw.sources || []).map((s) => ({
      id: String(s.id), name: String(s.name ?? 'source'), signal: s.signal == null ? null : String(s.signal),
      channel: s.channel === 'mix' || s.channel == null ? 'mix' : Math.max(0, num(s.channel, 0) | 0),
      gainDb: num(s.gainDb, 0), position: vec(s.position, 5, [0, 0, 0, 0, 0]), motion: normalizeMotion(s.motion),
      // share of the direct sound that is the signal itself, untouched (engine/render.js "passthrough"); 0 = all through the world / 직접음 가운데 신호 그대로인 몫
      passthrough: Math.min(1, Math.max(0, num(s.passthrough, 0))),
      // a source that moves with another one: its position is the other's plus `offset` (checked below) / 다른 음원과 함께 움직이는 음원
      ...(s.pair && typeof s.pair === 'object' ? { pair: { of: String(s.pair.of), offset: vec(s.pair.offset, 5, [0, 0, 0, 0, 0]) } } : {}),
    })),
    world: {
      dimension: Math.min(5, Math.max(1, num(w.dimension, 3))),
      nearField: w.nearField !== false,
      geometry: {
        type: GEOMETRY_TYPES.includes(w.geometry?.type) ? w.geometry.type : 'euclid',
        radius: Math.min(1e6, Math.max(0.5, num(w.geometry?.radius, 10))),
        // curved types only: number of flat axes on top of the curved three (0 or 1; files from before have none) / 휜 기하 전용: 얹은 평탄한 축의 수
        flatAxes: num(w.geometry?.flatAxes, 0) >= 1 ? 1 : 0,
        // type 'fibered' only: curvature of the surface under (x, y) in 1/m², and the twist in 1/m (engine/fibered.js) / 'fibered' 전용: 바닥 곡률과 뒤틀림
        kappa: Math.min(4, Math.max(-4, num(w.geometry?.kappa, -0.04))),
        tau: Math.min(2, Math.max(-2, num(w.geometry?.tau, 0.1))),
        // type 'solvable' only (engine/solv.js): ds² = dz² + |e^(−zA)·dx|², A = −diag(stretch) + shear (A_xy, A_yw), in 1/m; the w entries count when flatAxes = 1 / 'solvable' 전용: 축마다 늘어나는 비율과 밀림
        stretch: vec(w.geometry?.stretch, 3, [0.1, -0.1, 0]).map((v) => Math.min(1, Math.max(-1, v))),
        shear: vec(w.geometry?.shear, 2, [0, 0]).map((v) => Math.min(1, Math.max(-1, v))),
        // type 'surfaces' only: (x, y) on a surface of curvature kappa, (z, w) on one of curvature kappa2, in 1/m² (engine/surfaces.js) / 'surfaces' 전용: 둘째 곡면의 곡률
        kappa2: Math.min(4, Math.max(-4, num(w.geometry?.kappa2, 0.04))),
        // types 'fibered' and 'surfaces': the line between two named geometries of that type's plane; the curvatures are recomputed from it when on / 두 기하 사이 보간
        blend: {
          on: !!w.geometry?.blend?.on,
          from: BLEND_GEOMETRIES.includes(w.geometry?.blend?.from) || SURFACE_BLEND.includes(w.geometry?.blend?.from) ? w.geometry.blend.from : 'euclid',
          to: BLEND_GEOMETRIES.includes(w.geometry?.blend?.to) || SURFACE_BLEND.includes(w.geometry?.blend?.to) ? w.geometry.blend.to : 'nil',
          t: Math.min(1, Math.max(0, num(w.geometry?.blend?.t, 0.5))),
        },
      },
      shape: {
        type: SHAPE_TYPES.includes(sh.type) ? sh.type : 'room',
        // type 'walls' only (flat space): flat polygons, each with its corners in order; absorption null = the shape's (engine/walls.js) / 'walls' 전용: 다각형 벽
        walls: (Array.isArray(sh.walls) ? sh.walls : []).slice(0, 64).filter((w) => Array.isArray(w?.points) && w.points.length >= 3).map((w) => ({
          points: w.points.slice(0, 24).map((p) => vec(p, 3, [0, 0, 0])),
          absorption: Number.isFinite(w.absorption) ? Math.min(1, Math.max(0, w.absorption)) : null, soft: !!w.soft,
          material: MATERIAL_KEYS.includes(w.material) ? w.material : null, // null = the shape's / null이면 모양의 재질
        })),
        // type 'group' only (E³, S³, H³): the rigid motions that change nothing (engine/group.js) / 'group' 전용: 생성원 목록
        generators: (Array.isArray(sh.generators) ? sh.generators : []).slice(0, 12).map((g) => ({
          move: vec(g?.move, 3, [0, 0, 0]), axis: vec(g?.axis, 3, [0, 0, 0]),
          turn: Math.min(360, Math.max(-360, num(g?.turn, 0))), mirror: ['x', 'y', 'z'].includes(g?.mirror) ? g.mirror : 'none',
        })),
        // torus only: angles between the cell's edges [yz, xz, xy] in degrees; an impossible triple falls back to a box / 토러스 전용: 변 사이의 각
        angles: normalizeAngles(sh.angles),
        axes: [0, 1, 2].map((a) => (BOUNDARY_KINDS.includes(sh.axes?.[a]) ? sh.axes[a] : 'hard')),
        size: vec(sh.size, 3, d.world.shape.size).map((v) => Math.max(0.1, v)),
        maxOrder: Math.min(200, Math.max(0, num(sh.maxOrder, 8) | 0)),
        wallAbsorption: Math.min(1, Math.max(0, num(sh.wallAbsorption, 0.3))),
        material: MATERIAL_KEYS.includes(sh.material) ? sh.material : 'none',
      },
      medium: {
        preset: 'custom', // set below from the numbers / 아래에서 값으로부터 정함
        soundSpeed: Math.max(1, num(med.soundSpeed, 343)),
        density: Math.min(1e5, Math.max(1e-3, num(med.density, 1.204))), // kg/m³; files from before 0.11 have none: air / 예전 파일에는 없음: 공기
        absorption: { freqs, dBPerMeter: freqs.map((_, i) => Math.max(0, num(abs.dBPerMeter?.[i], d.world.medium.absorption.dBPerMeter[i] ?? 0))) },
        lowCut: Math.min(1000, Math.max(0.5, num(med.lowCut, 20))),
        // free flat space only: the speed of sound is soundSpeed × f(x) (engine/field.js) / 자유 평탄 공간 전용: 음속 = soundSpeed × f(x)
        //   gradient: f = 1 + gradient·x (per metre);  lens: f = 1 + strength·exp(−|x − center|²/2·width²)
        field: {
          type: ['gradient', 'lens'].includes(med.field?.type) ? med.field.type : 'none',
          gradient: vec(med.field?.gradient, 3, [0, 0, 0.01]).map((v) => Math.min(0.2, Math.max(-0.2, v))),
          center: vec(med.field?.center, 3, [0, 4, 0]), width: Math.min(100, Math.max(0.05, num(med.field?.width, 1.5))),
          strength: Math.min(3, Math.max(-0.8, num(med.field?.strength, -0.3))),
        },
      },
      reference: { distance: Math.max(0.01, num(w.reference?.distance, 1)), frequency: Math.max(1, num(w.reference?.frequency, 1000)) },
      exaggerations: Array.isArray(w.exaggerations) ? w.exaggerations : [],
    },
    listener: {
      type: raw.listener?.type === 'wall' ? 'wall' : 'point',
      position: vec(raw.listener?.position, 5, d.listener.position),
      yaw: num(raw.listener?.yaw, 0),
      wall: { patchSize: Math.max(0.02, num(raw.listener?.wall?.patchSize, 0.15)), reflective: !!raw.listener?.wall?.reflective },
    },
    translation: {
      type: raw.translation?.type === 'binaural' ? 'binaural' : 'stereo',
      hrtf: raw.translation?.hrtf === 'measured' ? 'measured' : 'sphere', // 'measured' = a loaded HRIR set; the scene keeps only its name / 장면에는 세트 이름만 남음
      head: raw.translation?.head === 'medium' ? 'medium' : 'air',
      ...(raw.translation?.hrtfSet ? { hrtfSet: String(raw.translation.hrtfSet) } : {}),
    },
    render: { irLength: Math.min(30, Math.max(0.05, num(raw.render?.irLength, 2))) },
  };
  scene.world.medium.preset = mediumPresetOf(scene.world.medium);
  const g = scene.world.geometry;
  // a blend lives in one plane: (κ, τ) for 'fibered', (κ₁, κ₂) for 'surfaces'; an end that is not on it falls back / 보간은 한 평면 안에서만
  if (g.type === 'surfaces') {
    if (!SURFACE_BLEND.includes(g.blend.from)) g.blend.from = 'euclid';
    if (!SURFACE_BLEND.includes(g.blend.to)) g.blend.to = 's2s2';
    if (g.blend.on) [g.kappa, g.kappa2] = blendSurfaces(g.blend, g.radius);
  } else {
    if (!BLEND_GEOMETRIES.includes(g.blend.from)) g.blend.from = 'euclid';
    if (!BLEND_GEOMETRIES.includes(g.blend.to)) g.blend.to = 'nil';
    if (g.type !== 'fibered') g.blend.on = false;
    if (g.blend.on) [g.kappa, g.tau] = blendKappaTau(g.blend, g.radius);
  }
  for (const s of scene.signals) {
    if (s.kind !== 'builtin' || s.builtin.type !== 'synth') continue;
    s.builtin.params = normalizeSynthParams(s.builtin.params);
    s.channels = 1;
    s.duration = synthLength(s.builtin.params);
  }
  linkPairs(scene.sources);
  scene.envelopes = normalizeEnvelopes(raw.envelopes, scene, SWITCHES); // after everything else: a curve must point at a number (a switch track at a choice) that exists / 맨 마지막: 곡선은 있는 수(전환 트랙은 있는 선택 값)를 가리켜야 함
  // a follower's place, motion and passthrough are its leader's: only its gain and its offset may have curves / 따라가는 음원은 세기와 간격만 곡선을 가짐
  const followers = new Set(scene.sources.filter((s) => s.pair).map((s) => s.id));
  scene.envelopes = scene.envelopes.filter((e) => {
    const m = /^sources\.@([^.]+)\.(.*)$/.exec(e.path);
    return !m || !followers.has(m[1]) || m[2] === 'gainDb' || m[2].startsWith('pair.offset.');
  });
  return scene;
}

/**
 * Pairs of sources that move together (a stereo file placed as two sources). A follower (`pair: { of, offset }`)
 * is where its leader is, plus `offset` (x, y, z, w, v), at every time: its own position is rewritten from the
 * leader's, its motion is unused (fixed) and it shares the leader's passthrough. A leader that is itself a follower,
 * or is missing, unlinks it. The offset is a difference of coordinates, not a geodesic distance: in a curved geometry
 * the two can be farther apart or nearer than |offset| (core/envelope.js makeSourcePositionAt).
 * 함께 움직이는 음원 쌍: 따라가는 음원 = 이끄는 음원 + 간격(좌표의 차, 휜 기하에서는 측지 거리를 보존하지 않음).
 */
export function linkPairs(sources) {
  const leaders = new Map(sources.filter((s) => !s.pair).map((s) => [s.id, s]));
  for (const s of sources) {
    if (!s.pair) continue;
    const lead = leaders.get(s.pair.of);
    if (!lead || lead === s) { delete s.pair; continue; }
    for (let k = 0; k < 5; k++) s.position[k] = lead.position[k] + s.pair.offset[k];
    s.motion = { type: 'fixed' };
    s.passthrough = lead.passthrough;
  }
  return sources;
}
/** The source a follower moves with (null for any other source). / 따라가는 음원의 이끄는 음원 */
export const pairLeader = (scene, src) => (src.pair ? scene.sources.find((s) => s.id === src.pair.of && !s.pair) || null : null);

function normalizeAngles(v) {
  const a = [0, 1, 2].map((i) => Math.min(165, Math.max(15, num(v?.[i], 90))));
  const [ca, cb, cg] = a.map((x) => Math.cos((x * Math.PI) / 180));
  return 1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg > 1e-3 ? a : [90, 90, 90];
}

function normalizeMotion(m) {
  if (!m || m.type === 'fixed' || !m.type) return { type: 'fixed' };
  if (m.type === 'line') return { type: 'line', to: vec(m.to, 3, [0, 0, 0]), duration: Math.max(0.01, num(m.duration, 2)), start: num(m.start, 0) };
  if (m.type === 'orbit') return { type: 'orbit', center: vec(m.center, 2, [0, 0]), period: num(m.period, 4) || 4, start: num(m.start, 0) };
  if (m.type === 'sampled') return { type: 'sampled', rate: Math.max(1, num(m.rate, TRAJECTORY_RATE)), start: num(m.start, 0), xyz: Array.from(m.xyz || [], Number) };
  return { type: 'fixed' };
}

export const isMoving = (src) => !!src.motion && src.motion.type !== 'fixed';

/**
 * Source position at emission time t (seconds) → out[0..4]. Extra coordinates (w, v) never move.
 *   line     from `position` to `to` over `duration` seconds starting at `start`, then stays.
 *   orbit    circle in the xy plane around `center`, one turn per `period` seconds (negative = counter-clockwise).
 *   sampled  x, y, z triples at a fixed rate (the form Flexatone bundles will bring), linearly interpolated.
 * 방출 시각 t에서의 음원 위치. 추가 좌표(w, v)는 움직이지 않음.
 */
export function sourcePositionAt(src, t, out) {
  const p = src.position;
  const m = src.motion;
  out[0] = p[0]; out[1] = p[1]; out[2] = p[2]; out[3] = p[3] || 0; out[4] = p[4] || 0;
  if (!m || m.type === 'fixed') return out;
  if (m.type === 'line') {
    const u = Math.min(1, Math.max(0, (t - m.start) / m.duration));
    out[0] = p[0] + (m.to[0] - p[0]) * u; out[1] = p[1] + (m.to[1] - p[1]) * u; out[2] = p[2] + (m.to[2] - p[2]) * u;
  } else if (m.type === 'orbit') {
    const dx = p[0] - m.center[0];
    const dy = p[1] - m.center[1];
    const a = (-2 * Math.PI * (t - m.start)) / m.period; // positive period = clockwise seen from above / 양수 주기 = 위에서 보아 시계 방향
    out[0] = m.center[0] + dx * Math.cos(a) - dy * Math.sin(a);
    out[1] = m.center[1] + dx * Math.sin(a) + dy * Math.cos(a);
  } else if (m.type === 'sampled') {
    const n = Math.floor(m.xyz.length / 3);
    if (n > 0) {
      const f = Math.min(n - 1, Math.max(0, (t - m.start) * m.rate));
      const i = Math.min(n - 2, Math.floor(f));
      const u = n > 1 ? f - i : 0;
      const a = Math.max(0, i) * 3;
      const b = n > 1 ? a + 3 : a;
      for (let k = 0; k < 3; k++) out[k] = m.xyz[a + k] + (m.xyz[b + k] - m.xyz[a + k]) * u;
    }
  }
  return out;
}

/** Number of extra coordinates in use for dimension n: 0 up to 3, w above 3, w and v above 4. / 차원 n에서 쓰는 추가 좌표 수 */
export const extraDims = (n) => (n > 4 ? 2 : n > 3 ? 1 : 0);

/** Number of flat axes laid on top of a curved geometry: 0, or 1 (the coordinate w; engine/lift.js). / 휜 기하 위에 얹은 평탄한 축의 수 */
export const liftAxes = (world) => (world.geometry && world.geometry.type !== 'euclid' && world.geometry.type !== 'surfaces' && world.geometry.type !== 'solvable' && world.geometry.flatAxes >= 1 ? 1 : 0);

/** Number of coordinates a curved world uses: 4 for surface × surface (engine/surfaces.js); for the stretch family (engine/solv.js) 4 when flatAxes = 1, where w is one of its own axes; else 3 + the flat axes. / 휜 세계가 쓰는 좌표 수 */
export const curvedDims = (world) => (world.geometry?.type === 'surfaces' ? 4 : world.geometry?.type === 'solvable' ? (world.geometry.flatAxes >= 1 ? 4 : 3) : 3 + liftAxes(world));

/** End of the last emission in the scene (seconds). / 장면에서 마지막 방출이 끝나는 시각 */
export function sceneDuration(scene) {
  let end = 0;
  for (const src of scene.sources) {
    const sig = scene.signals.find((s) => s.id === src.signal);
    if (sig) end = Math.max(end, sig.start + sig.duration);
  }
  return end;
}

export const serializeScene = (scene) => JSON.stringify(scene, null, 1);
