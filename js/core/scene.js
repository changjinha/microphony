/**
 * Microphony — core/scene.js
 * The scene document: one versioned JSON object. Pure data helpers (no DOM).
 * 장면 문서: 버전이 붙은 JSON 하나. 순수 데이터 도우미.
 *
 * Conventions written into every scene file / 모든 장면 파일에 적히는 규약:
 *   units       metres, seconds, degrees; 48 kHz.
 *   axes        right-handed. x = right, y = front, z = up (the monitor looks down the z axis: x to the right, y up the screen).
 *               Extra dimensions are w (4th) and v (5th); every shape is unbounded along them.
 *   yaw         0 = facing +y; positive turns to the right (clockwise seen from above).
 *   times       signal start times are EMISSION times. Propagation delay, Doppler and distance loss are applied here.
 *   clock       rendered audio runs on the listener's clock.
 *   signals vs sources  a signal is audio (a file or a built-in test signal); a source places one channel of a signal in the world.
 */

export const SCENE_FORMAT = 'microphony.scene';
export const SCENE_VERSION = 1;
export const SAMPLE_RATE = 48000;
export const TRAJECTORY_RATE = 200;

// Air at 20 °C, 50 % relative humidity (approximate ISO 9613-1 values), dB per metre. / 20 °C, 습도 50 % 공기의 근사값
export const AIR_ABSORPTION = { freqs: [250, 1000, 4000, 16000], dBPerMeter: [0.0013, 0.0047, 0.029, 0.2] };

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
      curved: 'in S3 and H3 a position is the point at geodesic distance |p| from the origin in the direction p/|p|; axes elsewhere are parallel-transported from the origin; in S2xR and H2xR this holds for (x, y) and z is the flat axis',
    },
    signals: [],
    sources: [],
    world: {
      dimension: 3,
      nearField: true,
      // euclid | sphere (S³) | hyperbolic (H³) | s2r (S²×R) | h2r (H²×R; in both the flat axis is z) | nil (metric in engine/nil.js, τ = 1/(2·radius)) | sl2 (SL₂R~, engine/sl2.js); radius = radius of curvature in metres. Curved: open space, n = 3. / 곡률 반지름
      geometry: { type: 'euclid', radius: 10, kappa: -0.04, tau: 0.1 },
      // type free | room | torus | custom; custom takes axes: one of hard | soft | wrap | flip | open per axis (engine/world.js)
      shape: { type: 'room', size: [7, 5, 3], maxOrder: 8, wallAbsorption: 0.3, axes: ['hard', 'hard', 'hard'], angles: [90, 90, 90], generators: [], walls: [] },
      medium: { soundSpeed: 343, absorption: structuredClone(AIR_ABSORPTION), lowCut: 20, field: { type: 'none', gradient: [0, 0, 0.01], center: [0, 4, 0], width: 1.5, strength: -0.3 } },
      reference: { distance: 1, frequency: 1000 },
      exaggerations: [], // { quantity, factor, note } for every real-world constant that was scaled / 과장한 현실 상수의 배율 기록
    },
    listener: { type: 'point', position: [3.5, 1.5, 1.5, 0, 0], yaw: 0, wall: { patchSize: 0.15, reflective: false } },
    translation: { type: 'stereo', hrtf: 'sphere' },
    render: { irLength: 2 },
  };
}

let idCounter = 0;
export const newId = (prefix) => `${prefix}${Date.now().toString(36)}${(idCounter++).toString(36)}`;

export function makeSignal(partial) {
  return { id: newId('sig'), name: 'signal', kind: 'builtin', channels: 1, duration: 0, start: 0, ...partial };
}

export function makeSource(partial) {
  return { id: newId('src'), name: 'source', signal: null, channel: 'mix', gainDb: 0, position: [2, 3.5, 1.5, 0, 0], motion: { type: 'fixed' }, ...partial };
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
    })),
    world: {
      dimension: Math.min(5, Math.max(1, num(w.dimension, 3))),
      nearField: w.nearField !== false,
      geometry: {
        type: ['sphere', 'hyperbolic', 's2r', 'h2r', 'nil', 'sl2', 'fibered', 'sol'].includes(w.geometry?.type) ? w.geometry.type : 'euclid',
        radius: Math.min(1e6, Math.max(0.5, num(w.geometry?.radius, 10))),
        // type 'fibered' only: curvature of the surface under (x, y) in 1/m², and the twist in 1/m (engine/fibered.js) / 'fibered' 전용: 바닥 곡률과 뒤틀림
        kappa: Math.min(4, Math.max(-4, num(w.geometry?.kappa, -0.04))),
        tau: Math.min(2, Math.max(-2, num(w.geometry?.tau, 0.1))),
      },
      shape: {
        type: ['free', 'room', 'torus', 'custom', 'group', 'walls'].includes(sh.type) ? sh.type : 'room',
        // type 'walls' only (flat space): flat polygons, each with its corners in order; absorption null = the shape's (engine/walls.js) / 'walls' 전용: 다각형 벽
        walls: (Array.isArray(sh.walls) ? sh.walls : []).slice(0, 64).filter((w) => Array.isArray(w?.points) && w.points.length >= 3).map((w) => ({
          points: w.points.slice(0, 24).map((p) => vec(p, 3, [0, 0, 0])),
          absorption: Number.isFinite(w.absorption) ? Math.min(1, Math.max(0, w.absorption)) : null, soft: !!w.soft,
        })),
        // type 'group' only (E³, S³, H³): the rigid motions that change nothing (engine/group.js) / 'group' 전용: 생성원 목록
        generators: (Array.isArray(sh.generators) ? sh.generators : []).slice(0, 12).map((g) => ({
          move: vec(g?.move, 3, [0, 0, 0]), axis: vec(g?.axis, 3, [0, 0, 0]),
          turn: Math.min(360, Math.max(-360, num(g?.turn, 0))), mirror: ['x', 'y', 'z'].includes(g?.mirror) ? g.mirror : 'none',
        })),
        // torus only: angles between the cell's edges [yz, xz, xy] in degrees; an impossible triple falls back to a box / 토러스 전용: 변 사이의 각
        angles: normalizeAngles(sh.angles),
        axes: [0, 1, 2].map((a) => (['hard', 'soft', 'wrap', 'flip', 'open'].includes(sh.axes?.[a]) ? sh.axes[a] : 'hard')),
        size: vec(sh.size, 3, d.world.shape.size).map((v) => Math.max(0.1, v)),
        maxOrder: Math.min(200, Math.max(0, num(sh.maxOrder, 8) | 0)),
        wallAbsorption: Math.min(1, Math.max(0, num(sh.wallAbsorption, 0.3))),
      },
      medium: {
        soundSpeed: Math.max(1, num(med.soundSpeed, 343)),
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
      ...(raw.translation?.hrtfSet ? { hrtfSet: String(raw.translation.hrtfSet) } : {}),
    },
    render: { irLength: Math.min(30, Math.max(0.05, num(raw.render?.irLength, 2))) },
  };
  return scene;
}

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
