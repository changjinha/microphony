/**
 * Microphony — ui/app.js
 * The app shell: panels on the left, the monitor on the right. The main thread edits the scene and draws;
 * all audio computation happens in engine/worker.js.
 * 앱 껍데기: 왼쪽 패널, 오른쪽 모니터. 메인 스레드는 장면 편집과 그리기만 하고 소리 계산은 모두 Worker에서.
 */

import { HRIR_MIN_FILES, parseHrirName } from '../audio/hrir.js';
import { fiberedParams } from '../engine/fibered.js';
import { SOLV_PRESETS, solvKind } from '../engine/solv.js';
import { enumerateGroup, groupPresets, hasGroup } from '../engine/group.js';
import { wallPresets } from '../engine/walls.js';
import { anglesValid, isSheared, latticeVectors, makeShape, worldAxes } from '../engine/world.js';
import { decodeWav, encodeWavFloat, resample } from '../audio/wav.js';
import { createHistory } from '../core/history.js';
import { getLang, setLang, t } from '../core/i18n.js';
import { MATERIAL_KEYS, MEDIUM_KEYS, applyMediumPreset, mediumPresetOf, wallReflection } from '../core/media.js';
import { AIR_ABSORPTION, BLEND_GEOMETRIES, SURFACE_BLEND, blendPlane, SAMPLE_RATE, SHAPE_TYPES, SWITCHES, SYNTH_WAVES, normalizeSynthParams, defaultScene, curvedDims, extraDims, isMoving, makeSignal, makeSource, normalizeScene, sceneDuration, serializeScene } from '../core/scene.js';
import { BUILTIN_DEFAULTS, makeBuiltin } from '../dsp/signals.js';
import { append, audioContext, finish, isPlaying, play, playingTag, playPosition, stop, unlockAudio } from './audio.js';
import { createOutputStrip } from './output.js';
import { getOutputConfig, getLockDb, renderThroughOutput } from './outputbus.js';
import { outputIsNeutral } from '../dsp/output.js';
import { RATE_CHOICES, SPEED_DEFAULT, autoRate, createKeyMove } from './keymove.js';
import { createTimeline, timelineModel } from './timeline.js';
import { createTransport } from './transport.js';
import { AXIS_NAMES, axisCount, axisTriples } from './axes.js';
import { COLOURS, createMonitor } from './monitor.js';
import { createAutosave } from './autosave.js';
import { detectPath, envelopeValue, readPath, sceneAt, switchTracks, worldKey } from '../core/envelope.js';
import { createEnvelopeEditor, createSwitchEditor, switchDragging } from './envelope.js';
import { kvDelete, kvGet, kvPut } from './store.js';

const TEST_TYPES = ['impulse', 'clicks', 'sweep', 'noise'];

const state = {
  scene: null,
  selected: null,
  demo: false, // the start-up click train is still the only content / 시작할 때 넣은 클릭 열만 있는 상태
  fileData: new Map(), // signal id → { channels } (48 kHz) / 파일 신호의 소리
  preview: { mode: 'test', testType: 'impulse', t0: 0, length: 3, auto: true, levelDb: 0, autoLevel: true },
  last: null,
  busy: false, dirty: false, job: 0, lastChange: 0, playWhenSettled: false, settleTimer: 0,
  error: '', autoGainDb: 0,
  sentAt: 0, previewMs: 0, // when the running preview was sent; how long one takes, send → answer (smoothed) / 미리듣기 한 번의 왕복 시간
  live: false, // the arrow keys are moving something: a new preview takes over the sound where it was / 방향키 이동 중: 새 미리듣기가 소리를 이어받음
  time: 0, playBase: 0, // the playhead, in emission time; where the playing buffer starts / 재생 머리 (방출 시각)
  render: { busy: false, progress: 0, result: null, normalize: false, throughOutput: false, exporting: false, message: '' },
  open: { more: false },
  hrir: null, // model built from a measured HRIR set (audio/hrir.js) / 측정 HRIR 세트에서 만든 모델
  hrirBusy: false,
  fileBaseline: '', // the scene (JSON) as of the last file Save / Load / New / 마지막 파일 저장·불러오기·새 장면 시점의 장면
};

// undo / redo: whole-scene snapshots, one step per finished change (core/history.js) / 실행 취소: 변경이 끝날 때마다 장면 스냅숏 한 단계
const history = createHistory({ limit: 200 });
const COMMIT_MS = 400;
let commitTimer = 0;
let autosave = null;

// Arrow-key movement (ui/keymove.js): a preference of this browser, not part of the scene / 방향키 이동: 장면이 아니라 이 브라우저의 설정
const KEYS_LS = 'microphony.keymove';
const keyPrefs = { speed: SPEED_DEFAULT, rate: 'auto' };
try {
  const p = JSON.parse(localStorage.getItem(KEYS_LS) || 'null');
  if (Number.isFinite(p?.speed)) keyPrefs.speed = Math.min(50, Math.max(0.05, p.speed));
  if (RATE_CHOICES.includes(p?.rate)) keyPrefs.rate = p.rate;
} catch { /* storage unavailable / 저장소 없음 */ }
const saveKeyPrefs = () => { try { localStorage.setItem(KEYS_LS, JSON.stringify(keyPrefs)); } catch { /* ignore */ } };
const keyRate = () => (keyPrefs.rate === 'auto' ? autoRate(state.previewMs) : keyPrefs.rate);
let keymove = null;

let worker = null;
let renderWorkers = [];
let monitor = null;
let timeline = null;
let binds = [];
let transport = null; // playing the timeline (ui/transport.js) / 타임라인 재생
let timeBinds = []; // redrawn when the playhead moves (envelope strips, values read at the playhead) / 재생 머리가 움직이면 다시 그림
let pendingEnv = []; // envelope editors made by controls, placed under the next row (row) / 다음 행 아래에 놓일 엔벨로프 편집기
const dom = {};

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(3)) if (kid !== null && kid !== undefined && kid !== false) e.append(kid);
  return e;
}
const fmtNum = (v) => (Number.isFinite(v) ? String(+v.toFixed(4)) : '');
const dbText = (v) => (v > 0 ? `${(20 * Math.log10(v)).toFixed(1)} dBFS` : '−∞');

// ───────────────────────────── controls
/**
 * A number field. When it shows a number of the scene (found by detectPath), a small box next to it turns that number
 * into an envelope (core/envelope.js): the field then shows the value at the playhead and an editor opens under the row.
 * Every new number control gets this by going through num(); `envelope: false` leaves it out (a value that is not
 * the scene's, or one that must not change over time).
 * 숫자 칸. 장면의 수를 보여 주면 옆의 작은 상자로 그 수를 엔벨로프로 바꿈: 칸은 재생 머리 시각의 값을 보이고 행 아래에 편집기가 열림.
 * 새 숫자 조절기는 모두 num()을 거쳐 이 기능을 얻는다.
 */
function num(get, set, { step = 0.1, min, max, unit, commit, envelope = true, axis } = {}) {
  const input = el('input', { type: 'number', step, min, max });
  const path = envelope ? detectPath(() => state.scene, (x) => { state.scene = x; }, get) : null;
  const E = () => (path ? state.scene.envelopes.find((e) => e.path === path) : null);
  const shown = () => { const e = E(); return e?.on ? envelopeValue(e.points, state.time) : get(); };
  input.value = fmtNum(shown());
  input.addEventListener('input', () => { const v = parseFloat(input.value); if (Number.isFinite(v)) { set(v); changed(); } });
  input.addEventListener('change', () => { input.value = fmtNum(shown()); if (commit) commit(); });
  binds.push(() => { if (document.activeElement !== input) input.value = fmtNum(shown()); });
  const field = unit ? el('span', { class: 'unit' }, input, el('i', { text: unit })) : input;
  if (!path) return field;
  const on = !!E()?.on;
  input.disabled = on;
  if (on) {
    timeBinds.push(() => { input.value = fmtNum(shown()); });
    const ed = createEnvelopeEditor({
      getEnv: E, getTime: () => state.time, getSpan: envelopeSpan, min, max, fmt: fmtNum, title: axis || '', hint: t('env.textHint'),
      setPoints: (pts) => { const e = E(); if (e) { e.points = pts; changed(); } },
    });
    timeBinds.push(ed.draw); binds.push(ed.draw);
    pendingEnv.push(ed.root);
  }
  const box = el('input', { type: 'checkbox', class: 'env-box', title: t('env.box') });
  box.checked = on;
  box.addEventListener('change', () => {
    const e = E();
    if (box.checked) {
      if (e) e.on = true;
      else { const v = get(); state.scene.envelopes.push({ path, on: true, points: [[0, v], [envelopeSpan(), v]] }); }
    } else if (e) e.on = false;
    changed({ panels: true });
  });
  return el('span', { class: `env-field${on ? ' on' : ''}` }, field, box);
}
/** Seconds an envelope strip shows: the scene, the preview window, at least 4 s. / 엔벨로프 띠가 보여 주는 시간 */
function envelopeSpan() {
  const p = state.preview;
  return Math.max(4, sceneDuration(state.scene), p.mode === 'scene' ? p.t0 + p.length : 0);
}
/**
 * The scene as the panels and the viewport show it: the switch tracks read at the playhead (the plain scene when there
 * are none). Edits still go to state.scene. / 패널과 뷰포트가 보여 주는 장면: 전환 트랙을 재생 머리에서 읽음
 */
const viewCache = { scene: null, key: '', view: null };
const viewKey = () => worldKey(switchTracks(state.scene), state.time);
function viewScene() {
  if (!switchTracks(state.scene).length) return state.scene;
  const key = viewKey();
  if (viewCache.scene !== state.scene || viewCache.key !== key) Object.assign(viewCache, { scene: state.scene, key, view: sceneAt(state.scene, state.time, normalizeScene, 'switches') });
  return viewCache.view;
}
let builtViewKey = '';
/** The playhead crossed a switch, or an edit moved one past it: the panels show another world. / 다른 세계를 보여야 함 */
const viewMoved = () => viewKey() !== builtViewKey && !switchDragging();
function refreshTime() {
  // not while a control of the panels has the focus (an open list, a field being typed in): the next change catches up / 패널의 조절기에 초점이 있으면 미룸
  if (viewMoved() && !dom.panels.contains(document.activeElement)) { buildPanels(); monitor?.drawTop(); return; }
  for (const b of timeBinds) b();
}
/**
 * The box after a choice (select or check) that turns it into a switch track (core/envelope.js): when ticked the
 * control shows the value at the playhead and is still, and an editor opens under the row. `values` are the choice's
 * own values (SWITCHES of core/scene.js) with their labels; `get` reads the plain value.
 * 선택 값 옆의 전환 상자: 켜면 조절기는 재생 머리 시각의 값을 보이며 멈추고, 행 아래에 편집기가 열림.
 */
function switchBox(path, labels, get) {
  const E = () => state.scene.envelopes.find((e) => e.path === path);
  const on = !!E()?.on;
  if (on) {
    const ed = createSwitchEditor({
      options: SWITCHES[path].map((v) => [v, labels(v)]), getEnv: E, getTime: () => state.time, getSpan: envelopeSpan, fmt: fmtNum,
      title: '', hint: t('sw.textHint'), fromText: t('sw.from'),
      setPoints: (pts) => { const e = E(); if (e) { e.points = pts; changed(); } },
      onDragEnd: () => { if (viewMoved()) changed({ panels: true }); },
    });
    timeBinds.push(ed.draw); binds.push(ed.draw);
    pendingEnv.push(ed.root);
  }
  const box = el('input', { type: 'checkbox', class: 'env-box', title: t('sw.box') });
  box.checked = on;
  box.addEventListener('change', () => {
    const e = E();
    if (box.checked) {
      if (e) e.on = true;
      else state.scene.envelopes.push({ path, on: true, step: true, points: [[0, get()]] });
    } else if (e) e.on = false;
    changed({ panels: true, fit: true });
  });
  return { box, on };
}
/** A select with a switch box. / 전환 상자가 붙은 select */
function switchSelect(path, labels, options, get, set) {
  const s = select(options, get, set);
  const { box, on } = switchBox(path, labels, () => readPath(state.scene, path));
  s.disabled = on;
  return el('span', { class: `env-field${on ? ' on' : ''}` }, s, box);
}
/** A check with a switch box (values 0 / 1). / 전환 상자가 붙은 체크 */
function switchCheck(path, label, get, set) {
  const c = check(label, get, set);
  const { box, on } = switchBox(path, (v) => `${label}: ${v ? t('sw.on') : t('sw.off')}`, () => readPath(state.scene, path));
  c.querySelector('input').disabled = on;
  return el('span', { class: `env-field${on ? ' on' : ''}` }, c, box);
}
/** Is a switch track on for this path? (its row is then shown whatever the playhead's world) / 이 경로의 전환 트랙이 켜져 있는가 */
const tracked = (path) => state.scene.envelopes.some((e) => e.on && e.step && e.path === path);
/**
 * A slider: drags call `apply(value)`; a double click puts it back to `def` (its default). Every new slider is made here.
 * 슬라이더: 끌면 apply(값), 두 번 클릭하면 기본값 def로 돌아감. 새 슬라이더는 모두 이것으로 만든다.
 */
function slider({ min, max, step, get, apply, def, onChange }) {
  const r = el('input', { type: 'range', min, max, step, title: `${t('slider.reset')} ${fmtNum(def)}` });
  r.value = get();
  r.addEventListener('input', () => apply(+r.value));
  if (onChange) r.addEventListener('change', onChange);
  r.addEventListener('dblclick', () => { if (r.disabled) return; r.value = def; apply(def); onChange?.(); });
  binds.push(() => { if (document.activeElement !== r) r.value = get(); });
  return r;
}
function select(options, get, set) {
  const s = el('select', {}, options.map(([value, label, disabled]) => el('option', { value, text: label, disabled })));
  s.value = get();
  s.addEventListener('change', () => { set(s.value); });
  return s;
}
function check(label, get, set) {
  const input = el('input', { type: 'checkbox' });
  input.checked = !!get();
  input.addEventListener('change', () => set(input.checked));
  return el('label', { class: 'check' }, input, el('span', { text: label }));
}
/** A labelled row; envelope editors opened by its controls go right under it, and its sliders rest while one is open. / 행 */
function row(label, ...controls) {
  const r = el('div', { class: 'row' }, el('span', { class: 'label', text: label }), el('div', { class: 'controls' }, controls));
  if (!pendingEnv.length) return r;
  const eds = pendingEnv; pendingEnv = [];
  for (const s of r.querySelectorAll('input[type=range]')) s.disabled = true;
  for (const ed of eds) { const h = ed.querySelector('.env-head > span'); h.textContent = [label, h.textContent].filter(Boolean).join(' · ') || t(ed.classList.contains('sw') ? 'sw.title' : 'env.title'); }
  return el('div', { class: 'row-env' }, r, eds);
}
const vec = (labels, get, set, opts) => labels.map((name, i) => el('label', { class: 'axis' }, el('b', { text: name }), num(() => get()[i], (v) => { set(i, v); }, { ...opts, axis: name })));
const section = (key, ...kids) => el('section', {}, el('h2', { text: t(key) }), kids);
const button = (label, onclick, cls = '') => el('button', { type: 'button', class: cls, onclick, text: label });

// ───────────────────────────── scene edits
/**
 * Pairs that move together (core/scene.js linkPairs): when an edit moved a follower (its leader did not move since
 * the last change), the leader takes the same step, so that normalizeScene, which puts every follower at its leader
 * plus the offset, keeps the move. / 따라가는 음원을 옮기면 이끄는 음원도 같은 만큼 옮김
 */
const pairSeen = new Map();
function followPairs() {
  const sc = state.scene;
  for (const f of sc.sources) {
    if (!f.pair) continue;
    const lead = sc.sources.find((s) => s.id === f.pair.of && !s.pair);
    if (!lead) continue;
    const want = lead.position.map((v, k) => v + (f.pair.offset[k] || 0));
    if (want.every((v, k) => Math.abs(v - f.position[k]) < 1e-12)) continue;
    const seenL = pairSeen.get(lead.id), seenF = pairSeen.get(f.id);
    if (seenL && seenF && seenL.every((v, k) => v === lead.position[k]) && seenF.some((v, k) => v !== f.position[k])) {
      for (let k = 0; k < 5; k++) lead.position[k] += f.position[k] - want[k];
    }
  }
}
function changed({ panels = false, fit = false, audio = true } = {}) {
  followPairs();
  state.scene = normalizeScene(state.scene);
  pairSeen.clear();
  for (const s of state.scene.sources) pairSeen.set(s.id, [...s.position]);
  if (panels || viewMoved()) buildPanels(); else for (const b of binds) b();
  if (fit) monitor.fit(); else monitor.drawTop();
  timeline?.draw();
  if (state.render.result) drawTransport();
  if (audio) requestPreview();
  scheduleCommit();
}

// ───────────────────────────── undo / redo, file state / 실행 취소, 파일 상태
const sceneKey = () => JSON.stringify(state.scene);
/** Signals that only sound in 'scene' listen mode (the test mode replaces every signal by the test signal). / 장면 모드에서만 들리는 신호 */
const wantsScene = (scene) => scene.signals.some((s) => s.kind === 'file' || s.builtin?.type === 'synth');
/**
 * Preview length (seconds). The preview is re-rendered after every change and its cost grows with its length (about
 * 15 ms/s for a fixed source, 50 ms/s for a moving one), so after a change only the first PREVIEW_HEAD seconds are
 * computed, with everything (motion, envelopes). When no source moves, the Worker then goes on in chunks up to the
 * length (at most PREVIEW_MAX), with the scene frozen at the end of the head (envelopes held, not followed), and the
 * chunks join the playing sound as they come. The full render follows everything.
 * 미리듣기 길이: 변경 뒤에는 앞 HEAD초만 (움직임·엔벨로프 포함) 계산. 움직이는 음원이 없으면 Worker가 나머지를 조각으로
 * 이어 계산 (엔벨로프는 HEAD 끝 값에 고정) 해 재생 중인 소리에 붙임. 전체 렌더는 모두 따름.
 */
const PREVIEW_HEAD = 20, PREVIEW_MAX = 540, PREVIEW_FIT = PREVIEW_MAX;
/** Stretch the scene-mode preview to the end of the scene's sounding signals (up to PREVIEW_FIT). / 미리듣기 길이를 신호 끝까지 맞춤 */
function fitPreview() {
  const p = state.preview;
  const used = new Set(state.scene.sources.map((s) => s.signal));
  const end = Math.max(0, ...state.scene.signals.filter((s) => used.has(s.id) && (s.kind === 'file' || s.builtin?.type === 'synth')).map((s) => (s.start || 0) + (s.duration || 0)));
  if (end > p.t0 + p.length && p.length < PREVIEW_FIT) p.length = Math.min(PREVIEW_FIT, Math.max(p.length, end - p.t0));
}
const fileIds = (scene) => scene.signals.filter((s) => s.kind === 'file').map((s) => s.id);
const snapshot = () => ({ key: sceneKey(), demo: state.demo, selected: state.selected, files: fileIds(state.scene) });
function scheduleCommit() {
  clearTimeout(commitTimer);
  commitTimer = setTimeout(commitNow, COMMIT_MS);
}
/** A change is finished once nothing changed for COMMIT_MS and nothing is being dragged. / 변경이 멎고 끌기도 끝나면 한 단계로 확정 */
function commitNow(force = false) {
  clearTimeout(commitTimer); commitTimer = 0;
  if (!force && monitor?.isDragging()) { scheduleCommit(); return; }
  if (history.commit(snapshot())) pruneFileData();
  autosave?.touch();
  updateDocState();
}
/** Audio of file signals is kept while any undo step still refers to it. / 실행 취소 단계가 참조하는 동안 파일 소리를 유지 */
function pruneFileData() {
  const keep = new Set([...fileIds(state.scene), ...history.entries().flatMap((e) => e.files || [])]);
  for (const id of [...state.fileData.keys()]) if (!keep.has(id)) { state.fileData.delete(id); worker.postMessage({ type: 'dropSignal', id }); }
}
function resetHistory() {
  clearTimeout(commitTimer); commitTimer = 0;
  history.reset(snapshot());
  pruneFileData();
  autosave?.touch();
  updateDocState();
}
function applyEntry(e) {
  state.scene = normalizeScene(JSON.parse(e.key));
  state.demo = !!e.demo;
  state.selected = state.scene.sources.some((s) => s.id === e.selected) ? e.selected : state.scene.sources[0]?.id || null;
  history.rebase({ ...e, key: sceneKey() });
  changed({ panels: true });
  clearTimeout(commitTimer); commitTimer = 0;
  autosave?.touch();
  updateDocState();
}
function undo() { if (commitTimer || monitor?.isDragging()) commitNow(true); const e = history.undo(); if (e) applyEntry(e); }
function redo() { if (commitTimer) commitNow(true); const e = history.redo(); if (e) applyEntry(e); }
const unsavedFileChanges = () => sceneKey() !== state.fileBaseline;
/** Undo / redo buttons, the unsaved mark on Save and in the tab title. / 실행 취소 버튼, 저장 버튼과 탭 제목의 미저장 표시 */
function updateDocState() {
  if (dom.undo) dom.undo.disabled = !history.canUndo();
  if (dom.redo) dom.redo.disabled = !history.canRedo();
  const unsaved = unsavedFileChanges();
  if (dom.save) { dom.save.textContent = unsaved ? `${t('scene.save')} •` : t('scene.save'); dom.save.title = unsaved ? t('scene.unsaved') : ''; }
  document.title = unsaved ? '• Microphony' : 'Microphony';
}
/** Ask before throwing away changes that are not in a file. / 파일에 없는 변경을 버리기 전에 물음 */
const mayDiscard = () => !unsavedFileChanges() || window.confirm(t('scene.discard'));
function saveSceneFile() {
  commitNow(true);
  download('scene.microphony.json', new Blob([serializeScene(state.scene)], { type: 'application/json' }));
  state.fileBaseline = sceneKey();
  autosave?.touch();
  updateDocState();
}
function startOver() {
  if (!mayDiscard()) return;
  newScene();
  changed({ panels: true, fit: true });
  state.fileBaseline = sceneKey();
  resetHistory();
}
const selectedSource = () => state.scene.sources.find((s) => s.id === state.selected) || null;
const signalOf = (src) => state.scene.signals.find((s) => s.id === src?.signal) || null;
const playable = (sig) => !!sig && (sig.kind === 'builtin' || state.fileData.has(sig.id));

function clampToShape(p) {
  const sh = viewScene().world.shape;
  const axes = worldAxes(viewScene().world);
  if (axes[0] === 'wrap' && isSheared(sh)) { const q = makeShape(sh).wrap(p); for (let a = 0; a < 3; a++) p[a] = q[a]; return; }
  for (let a = 0; a < 3; a++) {
    if (axes[a] === 'wrap') p[a] = ((p[a] % sh.size[a]) + sh.size[a]) % sh.size[a];
    else if (axes[a] !== 'open') p[a] = Math.min(sh.size[a] - 0.01, Math.max(0.01, p[a])); // walls, and flip faces (crossing one would mirror the position) / 벽과 뒤집히는 면
  }
}
const allOpen = () => worldAxes(state.scene.world).every((b) => b === 'open');
/** After the world changed: keep positions inside it and drop a wall listener that has no walls left. / 세계가 바뀐 뒤 정리 */
function settleWorld() {
  if (worldAxes(state.scene.world).includes('open') && state.scene.listener.type === 'wall') state.scene.listener.type = 'point';
  for (const s of state.scene.sources) clampToShape(s.position);
  clampToShape(state.scene.listener.position);
}

function addBuiltin(type) {
  const params = structuredClone(BUILTIN_DEFAULTS[type]);
  const sig = makeSignal({ name: t(`test.${type}`), kind: 'builtin', builtin: { type, params }, duration: makeBuiltin(type, params, SAMPLE_RATE).length / SAMPLE_RATE });
  state.scene.signals.push(sig);
  return sig;
}
function addSource(sig, partial = {}) {
  const n = state.scene.sources.length;
  const sh = state.scene.world.shape;
  const base = allOpen() ? [-1.5 + 0.6 * n, 2, 0] : [Math.min(sh.size[0] - 0.3, 2 + 0.6 * n), sh.size[1] * 0.7, Math.min(sh.size[2] - 0.2, 1.5)];
  const src = makeSource({ name: sig.name.replace(/\.[a-z0-9]+$/i, ''), signal: sig.id, position: [...base, 0, 0], ...partial });
  state.scene.sources.push(src);
  state.selected = src.id;
  return src;
}
function removeSignal(id) {
  state.scene.signals = state.scene.signals.filter((s) => s.id !== id);
  state.scene.sources = state.scene.sources.filter((s) => s.signal !== id);
  // the audio stays in memory while an undo step needs it (pruneFileData) / 실행 취소에 필요한 동안 소리는 메모리에 남김
  if (!selectedSource()) state.selected = state.scene.sources[0]?.id || null;
}
function clearDemo() {
  if (!state.demo) return null;
  state.demo = false;
  const pos = state.scene.sources[0]?.position;
  for (const s of [...state.scene.signals]) removeSignal(s.id);
  return pos ? [...pos] : null;
}
function setPlacement(sig, mode) {
  const mine = state.scene.sources.filter((s) => s.signal === sig.id);
  const anchor = [0, 1, 2, 3, 4].map((a) => (mine.length ? mine.reduce((m, s) => m + s.position[a], 0) / mine.length : 0));
  const gainDb = mine[0]?.gainDb || 0;
  state.scene.sources = state.scene.sources.filter((s) => s.signal !== sig.id);
  const name = sig.name.replace(/\.[a-z0-9]+$/i, '');
  if (mode === 'split' || mode === 'pair') {
    const n = Math.min(sig.channels, 8);
    let lead = null;
    for (let c = 0; c < n; c++) {
      const p = [...anchor];
      p[0] += (c - (n - 1) / 2) * 0.3; // 0.3 m apart along x / x축으로 0.3 m 간격
      const s = addSource(sig, { name: `${name} ${n === 2 ? 'LR'[c] : c + 1}`, channel: c, position: p, gainDb });
      // 'pair': every channel after the first moves with the first / 첫 채널을 나머지가 따라감
      if (mode === 'pair' && lead) s.pair = { of: lead.id, offset: p.map((v, k) => v - lead.position[k]) };
      if (!lead) lead = s;
    }
    if (lead) state.selected = lead.id;
  } else addSource(sig, { name, channel: 'mix', position: mine.length ? anchor : undefined, gainDb });
}

// ───────────────────────────── files
async function importAudio(file) {
  setStatus(`${t('sig.reading')} ${file.name}`);
  let dec;
  const ab = await file.arrayBuffer();
  try { dec = decodeWav(ab); } catch (err) {
    try { const b = await audioContext().decodeAudioData(ab.slice(0)); dec = { channels: Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i).slice()), sampleRate: b.sampleRate }; } catch { setStatus(`${t('sig.readError')}: ${file.name} (${err.message})`, true); return; }
  }
  let note = '';
  if (dec.sampleRate !== SAMPLE_RATE) { note = ` (${t('sig.resampled')} ${dec.sampleRate} Hz)`; dec.channels = dec.channels.map((c) => resample(c, dec.sampleRate, SAMPLE_RATE)); }
  const duration = dec.channels[0].length / SAMPLE_RATE;
  let sig = state.scene.signals.find((s) => s.kind === 'file' && s.file.name === file.name && !state.fileData.has(s.id));
  if (sig) { sig.channels = dec.channels.length; sig.duration = duration; } else {
    const pos = clearDemo();
    sig = makeSignal({ name: file.name, kind: 'file', file: { name: file.name }, channels: dec.channels.length, duration });
    state.scene.signals.push(sig);
    addSource(sig, pos ? { position: pos } : {});
    state.preview.mode = 'scene'; state.preview.t0 = sig.start || 0;
  }
  if (state.preview.mode === 'scene') fitPreview();
  state.fileData.set(sig.id, { channels: dec.channels });
  worker.postMessage({ type: 'signal', id: sig.id, channels: dec.channels });
  setStatus(`${file.name}: ${dec.channels.length} ch, ${duration.toFixed(2)} s${note}`);
  changed({ panels: true });
}
async function importFiles(files, { asked = false } = {}) {
  // many stereo WAVs whose names carry a direction = an HRIR set, not signals / 이름에 방향이 있는 WAV가 많으면 HRIR 세트
  const hr = files.filter((f) => /\.wav$/i.test(f.name) && parseHrirName(f.name));
  if (hr.length >= HRIR_MIN_FILES) { await importHrir(hr); files = files.filter((f) => !hr.includes(f)); }
  for (const f of files) {
    if (/\.json$/i.test(f.name)) { if (asked || mayDiscard()) await loadSceneFile(f); } else if (!/^\./.test(f.name)) await importAudio(f);
  }
}

// ───────────────────────────── measured HRIR sets
async function importHrir(files) {
  const items = [];
  let rate = 0;
  for (const f of files) {
    const dir = parseHrirName(f.name);
    if (!dir) continue;
    try {
      const d = decodeWav(await f.arrayBuffer());
      if (d.channels.length < 2) continue;
      rate = rate || d.sampleRate;
      if (d.sampleRate !== rate) continue;
      const cut = Math.round(0.05 * rate); // longer than 50 ms would be a room response / 50 ms보다 길면 방의 응답
      items.push({ ...dir, L: d.channels[0].slice(0, cut), R: d.channels[1].slice(0, cut) });
    } catch { /* not a WAV this reader knows: skipped / 읽지 못한 파일은 건너뜀 */ }
  }
  if (items.length < HRIR_MIN_FILES) { setStatus(`${t('tr.tooFew')} (${items.length})`, true); return; }
  const folder = (files[0].webkitRelativePath || files[0].relPath || '').split('/').slice(0, -1).pop();
  state.hrirBusy = true;
  setStatus(`${t('tr.building')} (${items.length})`);
  buildPanels();
  worker.postMessage({ type: 'hrirBuild', set: { name: folder || `HRIR × ${items.length}`, sampleRate: rate, items } }, items.flatMap((x) => [x.L.buffer, x.R.buffer]));
}
const hrirStore = (mode, value) => (mode === 'get' ? kvGet('hrir') : value ? kvPut('hrir', value) : kvDelete('hrir'));
function setHrirModel(model, { persist = true, select = true } = {}) {
  state.hrir = model; state.hrirBusy = false;
  if (persist) hrirStore('put', model);
  if (model && select) { state.scene.translation.type = 'binaural'; state.scene.translation.hrtf = 'measured'; state.scene.translation.hrtfSet = model.name; }
  if (!model && state.scene.translation.hrtf === 'measured') state.scene.translation.hrtf = 'sphere';
}
/** Files of a drop, folders included. / 놓은 것의 파일들 (폴더 포함) */
async function droppedFiles(dt) {
  const entries = [...(dt.items || [])].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.some((e) => e.isDirectory)) return [...dt.files];
  const out = [];
  const walk = async (entry) => {
    if (entry.isFile) { const f = await new Promise((res) => entry.file(res, () => res(null))); if (f) { f.relPath = entry.fullPath.replace(/^\//, ''); out.push(f); } return; }
    const reader = entry.createReader();
    for (;;) { const batch = await new Promise((res) => reader.readEntries(res, () => res([]))); if (!batch.length) break; for (const e of batch) await walk(e); }
  };
  for (const e of entries) await walk(e);
  return out;
}
/** Bring back the work autosave kept (ui/autosave.js). / 자동 저장이 보관한 작업을 되살림 */
function restoreWork(rec) {
  let scene;
  try { scene = normalizeScene(JSON.parse(rec.scene)); } catch { return; }
  for (const id of state.fileData.keys()) worker.postMessage({ type: 'dropSignal', id });
  state.fileData.clear();
  for (const s of scene.signals) {
    const a = s.kind === 'file' && rec.audio.get(s.id);
    if (a) { state.fileData.set(s.id, a); worker.postMessage({ type: 'signal', id: s.id, channels: a.channels }); }
  }
  state.scene = scene; state.demo = !!rec.demo; state.render.result = null;
  state.selected = scene.sources.some((s) => s.id === rec.selected) ? rec.selected : scene.sources[0]?.id || null;
  if (wantsScene(scene)) { state.preview.mode = 'scene'; fitPreview(); }
  changed({ panels: true, fit: true });
  state.fileBaseline = typeof rec.baseline === 'string' ? rec.baseline : '';
  resetHistory();
  const missing = scene.signals.filter((s) => s.kind === 'file' && !state.fileData.has(s.id)).length;
  setStatus(missing ? `${t('auto.restored')} — ${t('auto.missing')} ${missing}` : t('auto.restored'), missing > 0);
}
async function loadSceneFile(file) {
  try {
    const scene = normalizeScene(JSON.parse(await file.text()));
    // keep audio already in memory when the file name matches / 파일 이름이 같으면 메모리의 소리를 유지
    const byName = new Map();
    for (const s of state.scene.signals) if (s.kind === 'file' && state.fileData.has(s.id)) byName.set(s.file.name, state.fileData.get(s.id));
    for (const id of state.fileData.keys()) worker.postMessage({ type: 'dropSignal', id });
    state.fileData.clear();
    for (const s of scene.signals) if (s.kind === 'file' && byName.has(s.file.name)) { state.fileData.set(s.id, byName.get(s.file.name)); worker.postMessage({ type: 'signal', id: s.id, channels: byName.get(s.file.name).channels }); }
    state.scene = scene; state.demo = false; state.selected = scene.sources[0]?.id || null; state.render.result = null;
    if (wantsScene(scene)) { state.preview.mode = 'scene'; fitPreview(); }
    setStatus(`${t('scene.loaded')}: ${file.name}`);
    changed({ panels: true, fit: true });
    state.fileBaseline = sceneKey();
    resetHistory();
  } catch (err) { setStatus(`${t('scene.loadError')}: ${err.message}`, true); }
}
function download(name, blob) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function newScene() {
  for (const id of state.fileData.keys()) worker.postMessage({ type: 'dropSignal', id });
  state.fileData.clear();
  state.scene = defaultScene();
  const sig = addBuiltin('clicks');
  addSource(sig, { position: [2, 3.5, 1.5, 0, 0] });
  state.demo = true; state.render.result = null;
  state.preview.mode = 'test';
}

// ───────────────────────────── preview
function requestPreview() {
  state.dirty = true;
  state.lastChange = performance.now();
  if (state.preview.auto) state.playWhenSettled = true;
  if (!state.busy) sendPreview();
}
function sendPreview() {
  state.dirty = false; state.busy = true; state.job++;
  state.sentAt = performance.now();
  dom.stats.classList.add('busy');
  const p = state.preview;
  worker.postMessage({ type: 'preview', job: state.job, scene: state.scene, opts: { mode: p.mode, testType: p.testType, t0: p.t0, length: Math.min(PREVIEW_HEAD, p.length), total: Math.min(PREVIEW_MAX, p.length), selected: state.selected, at: state.time } });
}
function onWorkerMessage(e) {
  const m = e.data;
  if (m.type === 'preview') {
    state.busy = false; state.error = '';
    if (playingTag() != null && playingTag() !== m.job) finish(); // the older sound gets no more chunks / 이전 소리에는 더 붙지 않음
    state.last = m;
    state.more = m.more ? { chunks: [], upTo: m.more.head, total: m.more.total, done: false } : null;
    const took = performance.now() - state.sentAt;
    state.previewMs = state.previewMs ? 0.6 * state.previewMs + 0.4 * took : took;
    monitor.draw();
    if (state.live && state.preview.auto) { playLive(); state.playWhenSettled = false; }
    if (state.dirty) sendPreview(); else { dom.stats.classList.remove('busy'); settle(); if (!keymove?.active()) state.live = false; }
    showStats();
  } else if (m.type === 'hrir') {
    setHrirModel(m.model);
    setStatus(`${m.model.name}: ${m.model.count} ${t('tr.setInfo')}`);
    changed({ panels: true });
  } else if (m.type === 'previewMore') {
    const mo = state.more;
    if (!mo || m.job !== state.last?.job) return;
    mo.chunks.push({ offset: m.offset, channels: m.channels });
    mo.upTo = m.upTo; mo.done = m.done;
    if (playingTag() === m.job) append(m.channels, m.offset, { last: m.done });
    showStats();
  } else if (m.type === 'error' && m.request === 'previewMore') {
    if (state.more && m.job === state.last?.job) state.more.done = true;
    if (playingTag() === m.job) finish();
    setStatus(m.message, true); showStats();
  } else if (m.type === 'error' && m.request === 'hrirBuild') {
    state.hrirBusy = false; setStatus(m.message, true); buildPanels();
  } else if (m.type === 'error') {
    state.busy = false; state.error = m.message; state.last = null;
    monitor.draw(); showStats();
    if (state.dirty) sendPreview(); else dom.stats.classList.remove('busy');
  }
}
/** Play the latest preview once nothing has changed for a moment and nothing is being dragged. / 변화가 멎으면 최신 미리듣기를 재생 */
function settle() {
  clearTimeout(state.settleTimer);
  if (!state.playWhenSettled || state.busy || state.dirty || monitor.isDragging()) return;
  const wait = 160 - (performance.now() - state.lastChange);
  if (wait > 0) { state.settleTimer = setTimeout(settle, wait + 5); return; }
  state.playWhenSettled = false;
  playPreview();
}
/** Play the latest preview with the chunks computed so far; the rest joins as it comes. / 최신 미리듣기와 지금까지의 조각을 재생 */
function playLast({ offset = 0, crossfade = 0 } = {}) {
  const mo = state.more;
  state.autoGainDb = play(state.last.audio, state.last.sampleRate, { levelDb: state.preview.levelDb, autoLevel: state.preview.autoLevel, onEnded: showStats, offset, crossfade, more: !!mo, tag: state.last.job });
  if (!mo) return;
  for (const ch of mo.chunks) append(ch.channels, ch.offset);
  if (mo.done) finish();
}
function playPreview() {
  if (!state.last?.audio) return;
  const c = audioContext();
  if (c.state === 'suspended') return; // no user gesture yet / 아직 사용자 동작이 없음
  playLast();
  state.playBase = state.preview.mode === 'scene' ? state.preview.t0 : 0;
  followPlayback();
  showStats();
}
/**
 * While the arrow keys move something: the new preview takes over at the place the playing one had reached (a short
 * crossfade), or starts when nothing is playing. / 방향키 이동 중: 새 미리듣기가 재생 중이던 자리에서 이어받음 (짧은 교차 페이드)
 */
function playLive() {
  const a = state.last?.audio;
  if (!a?.[0]?.length || audioContext().state === 'suspended') return;
  const pos = playPosition();
  const avail = Math.max(a[0].length / state.last.sampleRate, state.more ? state.more.upTo : 0);
  const offset = pos != null && pos < avail - 0.05 ? pos : 0;
  playLast({ offset, crossfade: pos != null ? 0.03 : 0 });
  if (!offset) state.playBase = state.preview.mode === 'scene' ? state.preview.t0 : 0;
  followPlayback();
}
/** While a preview plays, the playhead follows it. / 미리듣기가 재생되는 동안 재생 머리가 따라감 */
let following = 0;
function followPlayback() {
  if (following) return;
  const tick = () => {
    following = 0;
    const pos = playPosition();
    if (pos == null) return;
    if (!timeline?.isDragging()) { state.time = state.playBase + pos; timeline?.draw(); monitor.drawTop(); refreshTime(); }
    following = requestAnimationFrame(tick);
  };
  following = requestAnimationFrame(tick);
}
function setStatus(text, bad = false) { dom.status.textContent = text; dom.status.className = bad ? 'status bad' : 'status'; }
function showStats() {
  showKeyInfo();
  if (state.error) { dom.stats.textContent = state.error; dom.stats.classList.add('bad'); return; }
  dom.stats.classList.remove('bad');
  const s = state.last?.stats;
  if (!s) { dom.stats.textContent = ''; return; }
  if (!s.sources) { dom.stats.textContent = t('listen.noSources'); return; }
  const parts = [`${s.paths.toLocaleString()} ${t('stats.paths')}`, `${t('stats.time')} ${s.ms} ms`, `${t('stats.peak')} ${dbText(s.peak)}`];
  if (state.autoGainDb < -0.05 && isPlaying()) parts.push(`${state.autoGainDb.toFixed(1)} dB`);
  for (const n of s.notes || []) parts.push(`${t(n.key)} ${n.value ?? ''}`);
  const p = state.preview;
  if (state.more && !state.more.done) parts.push(`${t('listen.more')} ${Math.floor(state.more.upTo)} / ${Math.round(state.more.total)} s`);
  else if (!state.more && p.mode === 'scene' && p.length > PREVIEW_HEAD) parts.push(t('listen.headOnly'));
  dom.stats.textContent = parts.join(' · ');
}

/** Settings panel: the step rate in use and the preview time it follows. / 설정 패널: 지금의 단계 수와 그 근거인 미리듣기 시간 */
function showKeyInfo() {
  if (!dom.keyInfo) return;
  const ms = state.previewMs ? `${t('keys.preview')} ${Math.round(state.previewMs)} ms` : '';
  dom.keyInfo.textContent = [`${t('keys.now')} ${keyRate()} ${t('keys.perSec')}`, ms].filter(Boolean).join(' · ');
}

// ───────────────────────────── playing the timeline / 타임라인 재생
let resumeAfterScrub = false; // the timeline was playing when a drag on it began / 끌기 시작할 때 재생 중이었음
const timelineSpan = () => timelineModel(state.scene, state.preview).span;
/** The full render, when it is of the scene as it is now. / 지금 장면의 전체 렌더 */
function currentRender() {
  const res = state.render.result;
  return res && res.key === sceneKey() ? res : null;
}
const clock = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
function drawTransportTime() {
  if (dom.transportTime) dom.transportTime.textContent = `${clock(Math.max(0, state.time))} / ${clock(timelineSpan())}`;
}
/** The bar over the timeline: play / pause, back to the start, the time, and what will be heard. / 타임라인 위의 막대 */
function drawTransport() {
  if (!dom.transport || !transport) return;
  const on = transport.playing();
  const res = state.render.result;
  const sound = on ? (transport.mode() === 'sound' ? 'tp.withRender' : res ? 'tp.stale' : 'tp.noSound') : currentRender() ? 'tp.withRender' : res ? 'tp.stale' : 'tp.noSound';
  const playBtn = button(on ? t('tp.pause') : t('tp.play'), () => transport.toggle(), on ? '' : 'primary');
  playBtn.title = t('tp.hint');
  const toStart = button(t('tp.start'), () => { const was = transport.playing(); transport.pause(); state.time = 0; timeline.draw(); monitor.drawTop(); refreshTime(); drawTransportTime(); if (was) transport.start(); });
  dom.transportTime = el('span', { class: 'transport-time' });
  dom.transport.replaceChildren(el('strong', { text: t('tp.title') }), playBtn, toStart, dom.transportTime, el('span', { class: 'muted', text: t(sound) }));
  drawTransportTime();
}

// ───────────────────────────── full render
/**
 * Full render. Emission time is cut into chunks that are rendered in parallel Workers and added up — exact, because
 * the pipeline is linear and one-way. Each Worker receives only its slice of every file signal.
 * 전체 렌더. 방출 시간을 조각으로 나누어 여러 Worker에서 병렬로 렌더한 뒤 더함. 파이프라인이 선형·단방향이라 정확함.
 */
function startRender() {
  const r = state.render;
  if (r.busy) return;
  const scene = state.scene;
  const total = sceneDuration(scene);
  if (!(total > 0) || !scene.sources.some((s) => playable(signalOf(s)))) { r.message = t('render.empty'); drawRenderBox(); return; }
  const sr = scene.sampleRate;
  const totalSamples = Math.ceil(total * sr);
  // chunks of at most 20 s, handed out to a pool of Workers / 20초 이하의 조각을 Worker 풀에 나누어 줌
  const nChunks = Math.max(1, Math.ceil(total / 20), Math.min(8, Math.floor(total / 2)));
  const per = Math.ceil(totalSamples / nChunks);
  const pool = Math.max(1, Math.min(nChunks, 8, (navigator.hardwareConcurrency || 4) - 1));
  const started = performance.now();
  r.busy = true; r.progress = 0; r.result = null; r.message = '';
  const key = sceneKey(); // what the render is of: the timeline plays it only while the scene is still this / 렌더한 장면
  renderWorkers = [];
  const parts = new Array(nChunks).fill(null);
  const progress = new Float32Array(nChunks);
  let nextChunk = 0;
  const failed = (message) => { cancelRender(); r.message = message; drawRenderBox(); };
  const finish = () => {
    let len = 0;
    parts.forEach((p, k) => { len = Math.max(len, k * per + p.channels[0].length); });
    const out = [new Float32Array(len), new Float32Array(len)];
    let paths = 0;
    const notes = [];
    parts.forEach((p, k) => {
      for (let ch = 0; ch < 2; ch++) { const o = out[ch], v = p.channels[ch]; const off = k * per; for (let i = 0; i < v.length; i++) o[off + i] += v[i]; }
      paths = Math.max(paths, p.stats.paths);
      for (const n of p.stats.notes) if (!notes.some((x) => x.key === n.key)) notes.push(n);
    });
    let peak = 0;
    for (const c of out) for (let i = 0; i < len; i++) { const v = Math.abs(c[i]); if (v > peak) peak = v; }
    for (const w of renderWorkers) w.terminate();
    renderWorkers = [];
    r.busy = false;
    r.result = { key, channels: out, sampleRate: sr, stats: { paths, peak, ms: Math.round(performance.now() - started), seconds: len / sr, notes, workers: pool } };
    drawRenderBox();
    drawTransport();
  };
  const give = (w) => {
    if (nextChunk >= nChunks) return;
    const k = nextChunk++;
    const a = (k * per) / sr;
    const b = Math.min(totalSamples, (k + 1) * per) / sr;
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') { progress[k] = m.value; r.progress = progress.reduce((x, y) => x + y, 0) / nChunks; if (dom.progress) dom.progress.value = r.progress; } else if (m.type === 'render') { parts[k] = m; progress[k] = 1; if (parts.every(Boolean)) finish(); else give(w); } else if (m.type === 'error') failed(m.message);
    };
    // this chunk's slice of every file signal, with the signal's start moved to match / 파일 신호에서 이 조각에 해당하는 부분만 보냄
    const chunkScene = { ...scene, signals: scene.signals.map((sig) => {
      const d = state.fileData.get(sig.id);
      if (sig.kind !== 'file' || !d) return sig;
      const n = d.channels[0].length;
      const i0 = Math.min(n, Math.max(0, Math.round((a - sig.start) * sr)));
      const i1 = Math.min(n, Math.max(i0, Math.round((b - sig.start) * sr)));
      const slices = d.channels.map((c) => c.slice(i0, i1));
      w.postMessage({ type: 'signal', id: sig.id, channels: slices }, slices.map((c) => c.buffer));
      return { ...sig, start: sig.start + i0 / sr, duration: (i1 - i0) / sr };
    }) };
    w.postMessage({ type: 'render', job: k, scene: chunkScene, window: [a, b], fade: false });
  };
  for (let i = 0; i < pool; i++) {
    const w = new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' });
    w.onerror = (e) => failed(e.message || 'Worker error');
    if (state.hrir && scene.translation.hrtf === 'measured') w.postMessage({ type: 'hrirModel', model: state.hrir });
    renderWorkers.push(w);
    give(w);
  }
  drawRenderBox();
}
function cancelRender() {
  for (const w of renderWorkers) w.terminate();
  renderWorkers = [];
  state.render.busy = false;
  drawRenderBox();
}
/**
 * Download the render. With "through the output stage" the file is first passed through the fader, EQ and limiter as
 * they are now (ui/outputbus.js, offline), so it is what is heard; normalising then works on that result.
 * 렌더 내려받기. "출력 단계를 거쳐"면 지금의 페이더·EQ·리미터를 오프라인으로 통과시킨 뒤(들리는 그대로) 정규화.
 */
async function exportWav() {
  const r = state.render, res = r.result;
  if (!res || r.exporting) return;
  let channels = res.channels, peak = res.stats.peak;
  if (r.throughOutput && !outputIsNeutral(getOutputConfig(), getLockDb())) {
    r.exporting = true; drawRenderBox();
    try {
      channels = await renderThroughOutput(res.channels, res.sampleRate);
      peak = 0;
      for (const ch of channels) for (let i = 0; i < ch.length; i++) { const v = Math.abs(ch[i]); if (v > peak) peak = v; }
    } catch (err) { r.message = String(err?.message || err); r.exporting = false; drawRenderBox(); return; }
    r.exporting = false; drawRenderBox();
  }
  const gain = r.normalize && peak > 0 ? Math.pow(10, -1 / 20) / peak : 1;
  const w = state.scene.world;
  const name = `microphony-${w.geometry.type !== 'euclid' ? w.geometry.type : w.shape.type}-n${fmtNum(w.geometry.type !== 'euclid' ? curvedDims(w) : w.dimension)}-${state.scene.listener.type}-${state.scene.translation.type}.wav`;
  download(name, new Blob([encodeWavFloat({ channels, sampleRate: res.sampleRate }, { gain })], { type: 'audio/wav' }));
}
function drawRenderBox() {
  const r = state.render;
  const kids = [];
  if (r.busy) {
    dom.progress = el('progress', { max: 1, value: r.progress });
    kids.push(el('div', { class: 'row' }, dom.progress, button(t('render.cancel'), cancelRender)));
  } else {
    kids.push(el('div', { class: 'row' }, button(t('render.go'), startRender, 'primary'), el('span', { class: 'muted', text: `${sceneDuration(state.scene).toFixed(2)} s` })));
  }
  if (r.message) kids.push(el('p', { class: 'warn', text: r.message }));
  if (r.result) {
    const s = r.result.stats;
    kids.push(el('p', { class: 'muted', text: `${t('render.done')}: ${s.seconds.toFixed(2)} s · ${s.paths.toLocaleString()} ${t('stats.paths')} · ${(s.ms / 1000).toFixed(1)} s (${s.workers} ${t('render.workers')}) · ${t('stats.peak')} ${dbText(s.peak)}` }));
    for (const n of s.notes) kids.push(el('p', { class: 'warn', text: `${t(n.key)} ${n.value ?? ''}` }));
    if (s.peak > 1 && !r.normalize) kids.push(el('p', { class: 'warn', text: t('render.over') }));
    kids.push(check(t('render.normalize'), () => r.normalize, (v) => { r.normalize = v; drawRenderBox(); }));
    kids.push(check(t('render.throughOutput'), () => r.throughOutput, (v) => { r.throughOutput = v; drawRenderBox(); }));
    if (r.exporting) kids.push(el('p', { class: 'muted', text: t('render.outputBusy') }));
    kids.push(el('div', { class: 'row' }, button(t('render.download'), exportWav, 'primary'), button(t('render.play'), () => { unlockAudio(); play(r.result.channels, r.result.sampleRate, { levelDb: state.preview.levelDb, autoLevel: state.preview.autoLevel }); }), button(t('listen.stop'), stop)));
  }
  dom.renderBox.replaceChildren(...kids);
}

/** Controls of an additive synth signal (dsp/signals.js); clamps happen in normalizeScene. / 가산 합성 신호의 조절기 */
function synthEditor(id) {
  const P = () => state.scene.signals.find((s) => s.id === id)?.builtin.params ?? normalizeSynthParams();
  const env = ['attack', 'decay', 'sustain', 'release'];
  const rows = [
    row(t('synth.timbre'), vec(SYNTH_WAVES.map((k) => t(`synth.w.${k}`)), () => SYNTH_WAVES.map((k) => P().timbre[k]), (i, v) => { P().timbre[SYNTH_WAVES[i]] = v; }, { step: 0.05, min: 0, max: 1 })),
    row(t('synth.frequency'), num(() => P().frequency, (v) => { P().frequency = v; }, { step: 1, min: 1, max: 20000, unit: 'Hz' })),
    row(t('synth.note'), num(() => P().note, (v) => { P().note = v; }, { step: 0.1, min: 0.01, unit: 's' })),
    row(t('synth.envelope'), vec(['A', 'D', 'S', 'R'], () => env.map((k) => P()[k]), (i, v) => { P()[env[i]] = v; }, { step: 0.01, min: 0 })),
    el('p', { class: 'muted hint', text: t('synth.envHint') }),
    row('', check(t('synth.loop'), () => P().loop, (v) => { P().loop = v; changed({ panels: true }); })),
  ];
  if (P().loop) rows.push(row(t('synth.total'), num(() => P().total, (v) => { P().total = v; }, { step: 0.5, min: 0.01, unit: 's' })));
  return rows;
}

// ───────────────────────────── panels
function buildPanels() {
  binds = []; timeBinds = []; pendingEnv = [];
  const sc = state.scene;
  // the world, listener and translation as they are at the playhead (switch tracks); edits go to state.scene / 재생 머리 시각의 세계
  const V = viewScene();
  builtViewKey = viewKey();
  const w = V.world;
  const sh = w.shape;
  const nx = axisCount(w) - 3; // extra coordinates the sound uses: w, v / 소리가 쓰는 추가 좌표
  const keep = dom.panels.scrollTop;
  const out = [];

  // signals / 신호
  const sigRows = sc.signals.map((sig) => {
    const missing = !playable(sig);
    const metaOf = (g) => `${g.channels} ch · ${g.duration.toFixed(2)} s`;
    const meta = el('span', { class: 'muted', text: metaOf(sig) });
    binds.push(() => { const g = state.scene.signals.find((s) => s.id === sig.id); if (g) meta.textContent = metaOf(g); });
    const kids = [
      el('div', { class: 'item-head' }, el('span', { class: 'name', text: sig.name, title: sig.name }), meta, button('×', () => { state.demo = false; removeSignal(sig.id); changed({ panels: true }); }, 'icon')),
      row(t('sig.start'), num(() => state.scene.signals.find((s) => s.id === sig.id)?.start ?? 0, (v) => { state.scene.signals.find((s) => s.id === sig.id).start = v; }, { step: 0.1, unit: 's' })),
    ];
    if (sig.kind === 'builtin' && sig.builtin.type === 'synth') kids.push(...synthEditor(sig.id));
    if (sig.channels > 1) kids.push(row(t('sig.placement'), select([['mix', t('sig.mix')], ['split', t('sig.split')], ['pair', t('sig.pair')]], () => (sc.sources.some((s) => s.signal === sig.id && s.pair) ? 'pair' : sc.sources.some((s) => s.signal === sig.id && s.channel !== 'mix') ? 'split' : 'mix'), (v) => { setPlacement(sig, v); changed({ panels: true }); })));
    if (missing) kids.push(el('p', { class: 'warn', text: t('sig.missing') }));
    return el('div', { class: 'item' }, kids);
  });
  const testSel = el('select', {}, TEST_TYPES.map((k) => el('option', { value: k, text: t(`test.${k}`) })));
  out.push(section('sec.signals',
    el('p', { class: 'muted' }, `${t('sig.drop')} `, el('a', { href: '#', onclick: (e) => { e.preventDefault(); dom.fileAudio.click(); }, text: t('sig.choose') }), '.'),
    sigRows.length ? sigRows : el('p', { class: 'muted', text: t('sig.none') }),
    el('div', { class: 'row' }, testSel, button(t('sig.addTest'), () => { clearDemo(); const sig = addBuiltin(testSel.value); addSource(sig); changed({ panels: true }); })),
    el('div', { class: 'row' }, button(t('synth.add'), () => { clearDemo(); const sig = addBuiltin('synth'); addSource(sig); state.preview.mode = 'scene'; state.preview.t0 = sig.start; fitPreview(); changed({ panels: true }); })),
  ));

  // sources / 음원
  const src = selectedSource();
  const srcList = sc.sources.map((s) => el('div', { class: `pick${s.id === state.selected ? ' on' : ''}`, onclick: () => { state.selected = s.id; changed({ panels: true }); } },
    el('span', { class: 'dot' }), el('span', { class: 'name', text: s.name }), el('span', { class: 'muted', text: `${signalOf(s)?.name ?? '—'}${s.channel === 'mix' ? '' : ` · ${s.channel + 1}`}${isMoving(s) ? ' · ↝' : ''}${s.pair ? ` · ⇢ ${sc.sources.find((x) => x.id === s.pair.of)?.name ?? ''}` : ''}` }),
    button('×', (e) => { e.stopPropagation(); state.demo = false; sc.sources = sc.sources.filter((x) => x.id !== s.id); if (state.selected === s.id) state.selected = sc.sources[0]?.id || null; changed({ panels: true }); }, 'icon')));
  const srcKids = [srcList.length ? srcList : el('p', { class: 'muted', text: t('src.none') })];
  if (sc.signals.length) srcKids.push(el('div', { class: 'row' }, button(t('src.add'), () => { state.demo = false; addSource(signalOf(src) || sc.signals[0]); changed({ panels: true }); })));
  if (src) {
    const S = () => selectedSource() || src;
    const sig = signalOf(src);
    const m = src.motion;
    const ed = [
      row(t('src.signal'), select(sc.signals.map((x) => [x.id, x.name]), () => src.signal, (v) => { S().signal = v; S().channel = 'mix'; changed({ panels: true }); })),
    ];
    if (sig && sig.channels > 1) ed.push(row(t('src.channel'), select([['mix', t('src.channelMix')], ...Array.from({ length: sig.channels }, (_, i) => [String(i), `${i + 1}`])], () => String(src.channel), (v) => { S().channel = v === 'mix' ? 'mix' : +v; changed({ panels: true }); })));
    const lead = src.pair ? sc.sources.find((x) => x.id === src.pair.of) : null;
    // a follower's position is its leader's plus the offset: typing here moves both, and its curves live on the leader and the offset (envelope: false) / 따라가는 음원의 위치 칸: 둘을 함께 옮김, 곡선은 이끄는 음원과 간격에
    const posOpts = lead ? { step: 0.1, envelope: false } : { step: 0.1 };
    ed.push(row(t('src.position'), vec(['x', 'y', 'z'], () => S().position, (i, v) => { S().position[i] = v; }, posOpts)));
    if (nx) ed.push(row(t('src.extra'), vec(['w', 'v'].slice(0, nx), () => S().position.slice(3), (i, v) => { S().position[3 + i] = v; }, posOpts)));
    ed.push(row(t('src.gain'), num(() => S().gainDb, (v) => { S().gainDb = v; }, { step: 1, unit: 'dB' })));
    // passthrough (engine/render.js): a follower shares its leader's / 통과: 따라가는 음원은 이끄는 음원의 값을 씀
    if (lead) ed.push(row(t('src.pass'), el('span', { class: 'muted', text: `${t('src.passShared')} ${lead.name}` })));
    else {
      ed.push(row(t('src.pass'),
        slider({ min: 0, max: 1, step: 0.01, get: () => S().passthrough, def: makeSource({}).passthrough, apply: (v) => { S().passthrough = v; changed(); } }),
        num(() => S().passthrough, (v) => { S().passthrough = v; }, { step: 0.05, min: 0, max: 1 })));
      ed.push(el('p', { class: 'muted hint', text: t('src.passHint') }));
    }
    // moves with another source (a pair); a source that others follow cannot follow in turn / 다른 음원과 함께 움직임 (쌍)
    if (!sc.sources.some((x) => x.pair?.of === src.id)) {
      ed.push(row(t('src.pairWith'), select([['', t('src.pairNone')], ...sc.sources.filter((x) => x.id !== src.id && !x.pair).map((x) => [x.id, x.name])], () => src.pair?.of || '', (v) => {
        const s = S();
        const l = state.scene.sources.find((x) => x.id === v);
        if (l) s.pair = { of: l.id, offset: s.position.map((p, k) => p - l.position[k]) }; else delete s.pair;
        changed({ panels: true });
      })));
    }
    if (lead) {
      ed.push(row(t('src.pairOffset'), vec(['x', 'y', 'z'], () => S().pair.offset, (i, v) => { S().pair.offset[i] = v; }, { step: 0.1 })));
      if (nx) ed.push(row(`${t('src.pairOffset')} (${['w', 'v'].slice(0, nx).join(', ')})`, vec(['w', 'v'].slice(0, nx), () => S().pair.offset.slice(3), (i, v) => { S().pair.offset[3 + i] = v; }, { step: 0.1 })));
      ed.push(el('p', { class: 'muted hint', text: t('src.pairHint') }));
    }
    const motionOpts = [['fixed', t('motion.fixed')], ['line', t('motion.line')], ['orbit', t('motion.orbit')]];
    if (m.type === 'sampled') motionOpts.push(['sampled', t('motion.sampled')]);
    if (!lead) ed.push(row(t('src.motion'), select(motionOpts, () => m.type, (v) => {
      const p = S().position;
      const start = signalOf(S())?.start ?? 0;
      if (v === 'line') S().motion = { type: 'line', to: [p[0] + 3, p[1], p[2]], duration: Math.max(1, signalOf(S())?.duration ?? 2), start };
      else if (v === 'orbit') S().motion = { type: 'orbit', center: [state.scene.listener.position[0], state.scene.listener.position[1]], period: 4, start };
      else if (v === 'fixed') S().motion = { type: 'fixed' };
      changed({ panels: true });
    })));
    if (m.type === 'line') {
      const speed = el('span', { class: 'muted' });
      const upd = () => { const s = S(); if (s.motion.type !== 'line') return; speed.textContent = `${t('motion.speed')} ${(Math.hypot(s.motion.to[0] - s.position[0], s.motion.to[1] - s.position[1], s.motion.to[2] - s.position[2]) / s.motion.duration).toFixed(2)} m/s`; };
      upd(); binds.push(upd);
      ed.push(row(t('motion.to'), vec(['x', 'y', 'z'], () => S().motion.to, (i, v) => { S().motion.to[i] = v; upd(); }, { step: 0.1 })));
      ed.push(row(t('motion.duration'), num(() => S().motion.duration, (v) => { S().motion.duration = v; upd(); }, { step: 0.1, min: 0.01, unit: 's' }), speed));
      ed.push(row(t('motion.start'), num(() => S().motion.start, (v) => { S().motion.start = v; }, { step: 0.1, unit: 's' })));
    } else if (m.type === 'orbit') {
      ed.push(row(t('motion.center'), vec(['x', 'y'], () => S().motion.center, (i, v) => { S().motion.center[i] = v; }, { step: 0.1 })));
      ed.push(row(t('motion.period'), num(() => S().motion.period, (v) => { if (v !== 0) S().motion.period = v; }, { step: 0.1, unit: 's' })));
      ed.push(row(t('motion.start'), num(() => S().motion.start, (v) => { S().motion.start = v; }, { step: 0.1, unit: 's' })));
    }
    srcKids.push(el('div', { class: 'item editor' }, ed));
  }
  out.push(section('sec.sources', srcKids));

  // world / 세계
  const W = () => state.scene.world;
  const absKind = () => { const a = W().medium.absorption; if (a.dBPerMeter.every((v) => v === 0)) return 'none'; if (a.freqs.length === 4 && a.dBPerMeter.every((v, i) => Math.abs(v - AIR_ABSORPTION.dBPerMeter[i]) < 1e-9)) return 'air'; return 'custom'; };
  const syncMedium = () => { W().medium.preset = mediumPresetOf(W().medium); };
  // what the walls are made of, and the reflection factor that follows from the two impedances / 벽 재질과 그에 따른 반사 계수
  const materialRows = () => {
    worldKids.push(row(t('world.material'), select([['none', t('mat.none')], ...MATERIAL_KEYS.map((k) => [k, t(`mat.${k}`)])], () => W().shape.material, (v) => { W().shape.material = v; changed({ panels: true }); })));
    if (W().shape.material === 'none') return;
    const out = el('span', { class: 'muted' });
    const show = () => { const R = wallReflection(W().shape.material, W().medium); out.textContent = R == null ? '' : `R = ${R.toFixed(4)} (${(20 * Math.log10(Math.max(1e-9, Math.abs(R)))).toFixed(1)} dB${R < 0 ? `, ${t('mat.inverts')}` : ''})`; };
    binds.push(show); show();
    worldKids.push(row('', out), el('p', { class: 'muted hint', text: t('mat.hint') }));
  };
  const DEF = defaultScene(); // what a double click on a slider goes back to / 슬라이더 더블클릭이 돌아가는 값
  const dimRange = slider({ min: 1, max: 5, step: 0.01, get: () => W().dimension, def: DEF.world.dimension, apply: (v) => { W().dimension = v; changed(); }, onChange: () => { if (extraDims(W().dimension) !== nx) buildPanels(); } });
  const geo = w.geometry;
  const curved = geo.type !== 'euclid';
  const axes = worldAxes(w);
  const worldKids = [
    row(t('world.geometry'), switchSelect('world.geometry.type', (v) => t(`geo.${v}`), [['euclid', t('geo.euclid')], ['sphere', t('geo.sphere')], ['hyperbolic', t('geo.hyperbolic')], ['s2r', t('geo.s2r')], ['h2r', t('geo.h2r')], ['nil', t('geo.nil')], ['sl2', t('geo.sl2')], ['sol', t('geo.sol')], ['fibered', t('geo.fibered')], ['surfaces', t('geo.surfaces')], ['solvable', t('geo.solvable')]], () => geo.type, (v) => { W().geometry.type = v; settleWorld(); changed({ panels: true, fit: true }); })),
  ];
  // a flat axis w on top of a curved geometry: four dimensions (engine/lift.js); with a switch track on it the row stays whatever the geometry at the playhead / 휜 기하 위에 평탄한 축 w: 4차원 (전환 트랙이 있으면 항상 보임)
  if ((curved && geo.type !== 'surfaces' && geo.type !== 'solvable') || (tracked('world.geometry.flatAxes') && geo.type !== 'solvable')) worldKids.push(row('', switchCheck('world.geometry.flatAxes', t('geo.flatAxis'), () => !!geo.flatAxes, (v) => { W().geometry.flatAxes = v ? 1 : 0; changed({ panels: true, fit: true }); })));
  if (curved && geo.type !== 'surfaces' && geo.type !== 'solvable' && geo.flatAxes) worldKids.push(el('p', { class: 'muted hint', text: t('geo.flatAxisHint') }));
  // blend between two of the six geometries of the (κ, τ) plane; H³ and Sol are off that plane / 여섯 기하 사이 보간 (H³, Sol 제외)
  // in four dimensions there is a second plane, (κ₁, κ₂) of surface × surface, joined to the first along E⁴, S²×E², H²×E² / 4차원에서는 둘째 평면이 이어짐
  const four = geo.type === 'surfaces' || (curved && !!geo.flatAxes);
  const blending = (geo.type === 'fibered' || geo.type === 'surfaces') && geo.blend.on;
  {
    const offPlane = geo.type === 'hyperbolic' || geo.type === 'sol' || geo.type === 'solvable';
    const box = check(t('blend.on'), () => blending, (on) => {
      const g = W().geometry;
      if (on && g.type === 'surfaces') {
        // starts on the named geometry the two curvatures are nearest to / 지금 곡률에 가장 가까운 이름 붙은 기하에서 시작
        const s = (k) => (Math.abs(k) < 1e-7 ? 0 : Math.sign(k)), key = `${s(g.kappa)},${s(g.kappa2)}`;
        g.blend.from = { '1,1': 's2s2', '1,0': 's2r', '1,-1': 's2h2', '0,0': 'euclid', '-1,0': 'h2r', '-1,-1': 'h2h2' }[key] || 's2s2';
        if (!SURFACE_BLEND.includes(g.blend.to) || g.blend.to === g.blend.from) g.blend.to = g.blend.from === 's2s2' ? 's2h2' : 's2s2';
        g.blend.t = 0;
      } else if (on) {
        g.blend.from = BLEND_GEOMETRIES.includes(g.type) ? g.type : 'euclid';
        if (!BLEND_GEOMETRIES.includes(g.blend.to) || g.blend.to === g.blend.from) g.blend.to = g.blend.from === 'nil' ? 'sl2' : 'nil';
        g.blend.t = 0; // starts on the geometry that was chosen / 고른 기하에서 시작
        g.type = 'fibered';
      }
      g.blend.on = on;
      settleWorld(); changed({ panels: true, fit: true });
    });
    if (offPlane) { box.querySelector('input').disabled = true; box.classList.add('muted'); box.title = t('blend.off'); }
    // the stretch family has its own sliders between its geometries: no blend box there / 늘임 가족은 자체 슬라이더로 오가므로 보간 상자 없음
    if (geo.type !== 'solvable') worldKids.push(row('', box));
    if (offPlane && geo.type !== 'solvable') worldKids.push(el('p', { class: 'muted hint', text: t('blend.off') }));
  }
  let shapeRow = false; // the shape row was shown (it is, with its switch track, in every geometry once that track is on) / 모양 행을 보였는가
  /** The generator list of a world folded up by rigid motions (engine/group.js). / 생성원 목록 편집 */
  function groupEditor() {
    const gens = () => W().shape.generators;
    const rebuild = () => changed({ panels: true, fit: true });
    const presets = groupPresets(W());
    worldKids.push(row(t('grp.preset'), select([['', t('grp.choose')], ...Object.keys(presets).map((k) => [k, t(`grp.p.${k}`)])], () => '', (v) => { if (presets[v]) { W().shape.generators = structuredClone(presets[v]); rebuild(); } })));
    if (geo.type === 'euclid') worldKids.push(row(t('world.size'), vec(['x', 'y', 'z'], () => W().shape.size, (i, v) => { if (v > 0) W().shape.size[i] = v; }, { step: 0.5, min: 0.1 })));
    gens().forEach((g, n) => {
      worldKids.push(el('div', { class: 'row' }, el('span', { class: 'label', text: `${t('grp.gen')} ${n + 1}` }), el('div', { class: 'controls' }, button('×', () => { gens().splice(n, 1); rebuild(); }, 'ghost'))));
      worldKids.push(row(t('grp.move'), vec(['x', 'y', 'z'], () => gens()[n].move, (i, v) => { gens()[n].move[i] = v; }, { step: 0.5 })));
      worldKids.push(row(t('grp.axis'), vec(['x', 'y', 'z'], () => gens()[n].axis, (i, v) => { gens()[n].axis[i] = v; }, { step: 1 })));
      worldKids.push(row(t('grp.turn'), num(() => gens()[n].turn, (v) => { gens()[n].turn = Math.min(360, Math.max(-360, v)); }, { step: 15, min: -360, max: 360, unit: '°' }),
        select([['none', t('grp.noMirror')], ['x', `${t('grp.mirror')} x`], ['y', `${t('grp.mirror')} y`], ['z', `${t('grp.mirror')} z`]], () => gens()[n].mirror, (v) => { gens()[n].mirror = v; changed(); })));
    });
    if (gens().length < 12) worldKids.push(row('', button(t('grp.add'), () => { gens().push({ move: [0, 0, geo.type === 'euclid' ? sh.size[2] : geo.radius], axis: [0, 0, 0], turn: 0, mirror: 'none' }); rebuild(); })));
    if (geo.type !== 'sphere') worldKids.push(row(t('world.orderGroup'), num(() => W().shape.maxOrder, (v) => { W().shape.maxOrder = Math.round(v); }, { step: 1, min: 0, max: 60 })));
    const readout = el('p', { class: 'muted' });
    const describe = () => {
      if (!hasGroup(W())) return;
      const far = W().medium.soundSpeed * state.scene.render.irLength;
      const g = enumerateGroup(W(), { centre: state.scene.listener.position, reach: geo.type === 'sphere' ? Infinity : far, depth: W().shape.maxOrder, cap: 20000 });
      readout.textContent = !g.discrete ? `${t('grp.bad')} (${(g.finest * 100).toFixed(1)} %)`
        : g.closed ? `${t('grp.finite')} ${g.elements.length}${geo.type === 'sphere' ? ` · ${t('grp.volume')} 1/${g.elements.length}` : ''}`
          : `${t('grp.images')} ${g.elements.length.toLocaleString()}${g.truncated ? ` (${t('grp.cut')})` : ''}`;
    };
    binds.push(describe);
    describe();
    worldKids.push(readout, el('p', { class: 'muted hint', text: t('grp.hint') }));
  }
  /** The two rows that pick the ends of a blend. In four dimensions the list holds both planes, an end that shares no plane with the other one is greyed out, and the choice sets which plane the world is on. / 보간의 두 끝을 고르는 줄 */
  const blendEnds = () => {
    const names = four ? ['euclid', 'sphere', 's2r', 'h2r', 'nil', 'sl2', 's2s2', 's2h2', 'h2h2'] : ['euclid', 'sphere', 'hyperbolic', 's2r', 'h2r', 'nil', 'sl2', 'sol'];
    return ['from', 'to'].map((key) => {
      const other = geo.blend[key === 'from' ? 'to' : 'from'];
      const options = names.map((k) => [k, t(four ? `geo4.${k}` : `geo.${k}`), four ? !blendPlane(k, other) : !BLEND_GEOMETRIES.includes(k)]);
      return row(t(`blend.${key}`), select(options, () => W().geometry.blend[key], (v) => {
        const g = W().geometry;
        g.blend[key] = v;
        if (!four) { changed(); return; }
        const plane = blendPlane(g.blend.from, g.blend.to);
        if (plane === 'surfaces') g.type = 'surfaces'; else if (plane === 'fibered') { g.type = 'fibered'; g.flatAxes = 1; }
        changed({ panels: true, fit: true });
      }));
    });
  };
  if (geo.type === 'surfaces') {
    // (x, y) on one surface, (z, w) on another: the (κ₁, κ₂) plane (engine/surfaces.js) / 곡면 × 곡면
    const readout = el('p', { class: 'muted' });
    const describe = () => {
      const g = W().geometry, name = (k) => (Math.abs(k) < 1e-7 ? 'E²' : k > 0 ? 'S²' : 'H²'), rad = (k) => (Math.abs(k) < 1e-7 ? '' : ` (${+(1 / Math.sqrt(Math.abs(k))).toPrecision(3)} m)`);
      readout.textContent = `${t('surf.here')} ${name(g.kappa)}${rad(g.kappa)} × ${name(g.kappa2)}${rad(g.kappa2)}`;
    };
    binds.push(describe);
    const surfSlider = (key, label) => {
      const r = slider({ min: -0.25, max: 0.25, step: 0.0025, get: () => W().geometry[key], def: DEF.world.geometry[key], apply: (v) => { W().geometry[key] = v; changed(); } });
      return row(t(label), r, num(() => W().geometry[key], (v) => { W().geometry[key] = Math.min(4, Math.max(-4, v)); }, { step: 0.0025, min: -4, max: 4, unit: '1/m²' }));
    };
    if (blending) {
      const r = slider({ min: 0, max: 1, step: 0.005, get: () => W().geometry.blend.t, def: DEF.world.geometry.blend.t, apply: (v) => { W().geometry.blend.t = v; changed(); } });
      const kk = el('span', { class: 'muted' });
      const showKK = () => { const g = W().geometry; kk.textContent = `κ₁ = ${+g.kappa.toPrecision(3)} /m² · κ₂ = ${+g.kappa2.toPrecision(3)} /m²`; };
      binds.push(showKK); showKK();
      worldKids.push(...blendEnds(),
        row(t('world.radius'), num(() => W().geometry.radius, (v) => { if (v > 0) W().geometry.radius = v; }, { step: 0.5, min: 0.5, unit: 'm' })),
        row(t('blend.t'), r, num(() => W().geometry.blend.t, (v) => { W().geometry.blend.t = Math.min(1, Math.max(0, v)); }, { step: 0.05, min: 0, max: 1 })),
        row('', kk), readout, el('p', { class: 'muted hint', text: t('blend.hintSurf') }), el('p', { class: 'muted hint', text: t('geo.surfacesHint') }));
    } else worldKids.push(surfSlider('kappa', 'surf.kappa1'), surfSlider('kappa2', 'surf.kappa2'), readout, el('p', { class: 'muted hint', text: t('geo.surfacesHint') }));
    describe();
  } else if (geo.type === 'fibered') {
    const readout = el('p', { class: 'muted' });
    const describe = () => {
      const p = fiberedParams(W()), m = (v) => `${+v.toPrecision(3)} m`;
      const exactNil = Math.abs(W().geometry.kappa) < 1e-7;
      let text = p.kind === 'flat' ? t('fib.flat') : p.kind === 's2r' ? `${t('fib.s2r')} ${m(p.base)}` : p.kind === 'h2r' ? `${t('fib.h2r')} ${m(p.base)}`
        : p.kind === 'open' ? (exactNil ? t('fib.nil') : `${t('fib.sl2')} ${m(p.base)}`)
          : Math.abs(p.kappa - 4 * p.tau * p.tau) < 1e-9 ? `${t('fib.round')} ${m(1 / Math.abs(p.tau))}` : `${t('fib.berger')} ${m(p.fibre)} · ${t('fib.round4')} ${+(4 * p.tau * p.tau).toPrecision(3)}`;
      if (p.kind === 'berger' || p.kind === 's2r') text += ` — ${t('fib.collapse')}`;
      readout.textContent = text;
    };
    binds.push(describe);
    const geoSlider = (key, min, max, step) => {
      const r = slider({ min, max, step, get: () => W().geometry[key], def: DEF.world.geometry[key], apply: (v) => { W().geometry[key] = v; changed(); } });
      return row(t(`world.${key}`), r, num(() => W().geometry[key], (v) => { W().geometry[key] = Math.min(max, Math.max(min, v)); }, { step, min, max, unit: key === 'kappa' ? '1/m²' : '1/m' }));
    };
    if (blending) {
      const r = slider({ min: 0, max: 1, step: 0.005, get: () => W().geometry.blend.t, def: DEF.world.geometry.blend.t, apply: (v) => { W().geometry.blend.t = v; changed(); } });
      const kt = el('span', { class: 'muted' });
      const showKT = () => { const g = W().geometry; kt.textContent = `κ = ${+g.kappa.toPrecision(3)} /m² · τ = ${+g.tau.toPrecision(3)} /m`; };
      binds.push(showKT); showKT();
      worldKids.push(...blendEnds(),
        row(t('world.radius'), num(() => W().geometry.radius, (v) => { if (v > 0) W().geometry.radius = v; }, { step: 0.5, min: 0.5, unit: 'm' })),
        row(t('blend.t'), r, num(() => W().geometry.blend.t, (v) => { W().geometry.blend.t = Math.min(1, Math.max(0, v)); }, { step: 0.05, min: 0, max: 1 })),
        row('', kt), readout, el('p', { class: 'muted hint', text: t('blend.hint') }), ...(four ? [el('p', { class: 'muted hint', text: t('blend.hintJoin') })] : []));
    } else worldKids.push(geoSlider('kappa', -0.25, 0.25, 0.0025), geoSlider('tau', -0.5, 0.5, 0.005), readout, el('p', { class: 'muted hint', text: t('geo.fiberedHint') }));
    describe();
  } else if (geo.type === 'solvable') {
    // the stretch family (engine/solv.js): a rate for each axis and the shear between them / 늘임 가족: 축마다의 비율과 밀림
    const fourth = !!geo.flatAxes, dims = fourth ? 4 : 3;
    worldKids.push(row('', switchCheck('world.geometry.flatAxes', t('solv.fourth'), () => fourth, (v) => { W().geometry.flatAxes = v ? 1 : 0; changed({ panels: true, fit: true }); })));
    const readout = el('p', { class: 'muted' });
    const describe = () => { readout.textContent = `${t('surf.here')} ${solvKind(W()) || t('solv.between')}`; };
    binds.push(describe);
    const rate = (list, i, label) => {
      const r = slider({ min: -0.5, max: 0.5, step: 0.005, get: () => W().geometry[list][i], def: DEF.world.geometry[list][i], apply: (v) => { W().geometry[list][i] = v; changed(); } });
      return row(t(label), r, num(() => W().geometry[list][i], (v) => { W().geometry[list][i] = Math.min(1, Math.max(-1, v)); }, { step: 0.005, min: -1, max: 1, unit: '1/m' }));
    };
    worldKids.push(
      row(t('solv.preset'), select([['', '—'], ...Object.keys(SOLV_PRESETS[dims]).map((k) => [k, k])], () => solvKind(W()), (k) => {
        const p = SOLV_PRESETS[dims][k], g = W().geometry;
        if (!p) return;
        g.stretch = p[0].map((v) => v / g.radius); g.shear = p[1].map((v) => v / g.radius);
        changed({ panels: true, fit: true });
      })),
      row(t('world.radius'), num(() => W().geometry.radius, (v) => { if (v > 0) W().geometry.radius = v; }, { step: 0.5, min: 0.5, unit: 'm' })),
      rate('stretch', 0, 'solv.stretchX'), rate('stretch', 1, 'solv.stretchY'), ...(fourth ? [rate('stretch', 2, 'solv.stretchW')] : []),
      rate('shear', 0, 'solv.shearXY'), ...(fourth ? [rate('shear', 1, 'solv.shearYW')] : []),
      readout, el('p', { class: 'muted hint', text: t('geo.solvableHint') }));
    describe();
  } else if (curved) {
    worldKids.push(row(t('world.radius'), num(() => W().geometry.radius, (v) => { if (v > 0) W().geometry.radius = v; }, { step: 0.5, min: 0.5, unit: 'm' })));
    worldKids.push(el('p', { class: 'muted hint', text: t(`geo.${geo.type}Hint`) }));
    if (geo.type === 'sphere' || geo.type === 'hyperbolic') {
      worldKids.push(row(t('world.shape'), switchSelect('world.shape.type', (v) => t(`shape.${v}`), [['free', t('shape.free')], ['group', t('shape.group')]], () => (sh.type === 'group' ? 'group' : 'free'), (v) => { W().shape.type = v; changed({ panels: true, fit: true }); })));
      shapeRow = true;
      if (sh.type === 'group') groupEditor();
    }
  } else {
    worldKids.push(row(t('world.shape'), switchSelect('world.shape.type', (v) => t(`shape.${v}`), [['free', t('shape.free')], ['room', t('shape.room')], ['torus', t('shape.torus')], ['custom', t('shape.custom')], ['group', t('shape.group')], ['walls', t('shape.walls')]], () => sh.type, (v) => { W().shape.type = v; settleWorld(); changed({ panels: true, fit: true }); })));
    shapeRow = true;
    if (sh.type === 'group') groupEditor();
    if (sh.type === 'walls') {
      const presets = wallPresets(sh);
      const rebuild = () => changed({ panels: true, fit: true });
      const fmt = (walls) => walls.map((w) => w.points.map((p) => p.map((v) => +v.toFixed(4)).join(' ')).join('; ') + (w.soft ? ' soft' : '') + (w.absorption != null ? ` a=${w.absorption}` : '') + (w.material ? ` m=${w.material}` : '')).join('\n');
      const parse = (text) => text.split('\n').map((line) => {
        const soft = /\bsoft\b/.test(line), a = line.match(/\ba=([0-9.]+)/), m = line.match(/\bm=([a-z0-9]+)/);
        const points = line.replace(/\bsoft\b|\ba=[0-9.]+|\bm=[a-z0-9]+/g, '').split(';').map((s) => s.trim().split(/[\s,]+/).map(Number)).filter((p) => p.length === 3 && p.every(Number.isFinite));
        return { points, soft, absorption: a ? +a[1] : null, material: m && MATERIAL_KEYS.includes(m[1]) ? m[1] : null };
      }).filter((w) => w.points.length >= 3);
      worldKids.push(row(t('grp.preset'), select([['', t('grp.choose')], ...Object.keys(presets).map((k) => [k, t(`wl.p.${k}`)])], () => '', (v) => { if (presets[v]) { W().shape.walls = structuredClone(presets[v]); rebuild(); } })));
      worldKids.push(row(t('world.size'), vec(['x', 'y', 'z'], () => W().shape.size, (i, v) => { if (v > 0) W().shape.size[i] = v; }, { step: 0.5, min: 0.1 })));
      const area = el('textarea', { rows: 7, spellcheck: false, style: 'width:100%;font:11px ui-monospace,monospace;white-space:pre;overflow:auto' });
      area.value = fmt(sh.walls);
      area.addEventListener('change', () => { W().shape.walls = parse(area.value); rebuild(); });
      worldKids.push(el('p', { class: 'muted', text: `${t('wl.list')} (${sh.walls.length})` }), area);
      worldKids.push(row(t('world.order'), num(() => W().shape.maxOrder, (v) => { W().shape.maxOrder = Math.round(v); }, { step: 1, min: 0, max: 12 })));
      worldKids.push(row(t('world.wallAbs'), num(() => W().shape.wallAbsorption, (v) => { W().shape.wallAbsorption = v; }, { step: 0.05, min: 0, max: 1 })));
      materialRows();
      worldKids.push(el('p', { class: 'muted hint', text: t('wl.hint') }));
    }
    if (sh.type === 'custom' || [0, 1, 2].some((a) => tracked(`world.shape.axes.${a}`))) {
      const kinds = ['hard', 'soft', 'wrap', 'flip', 'open'].map((b) => [b, t(`bc.${b}`)]);
      ['x', 'y', 'z'].forEach((name, a) => worldKids.push(row(`${t('world.axes')} ${name}`, switchSelect(`world.shape.axes.${a}`, (v) => t(`bc.${v}`), kinds, () => sh.axes[a], (v) => { W().shape.axes[a] = v; settleWorld(); changed({ panels: true, fit: true }); }))));
      if (axes.includes('flip')) worldKids.push(el('p', { class: 'muted hint', text: t('bc.hint') }));
    }
    if (axes.some((b) => b !== 'open')) {
      worldKids.push(row(t('world.size'), vec(['x', 'y', 'z'], () => W().shape.size, (i, v) => { if (v > 0) W().shape.size[i] = v; }, { step: 0.5, min: 0.1, commit: () => { settleWorld(); changed({ fit: true }); } })));
      if (sh.type === 'torus') {
        worldKids.push(row(t('world.angles'), vec(['yz', 'xz', 'xy'], () => W().shape.angles, (i, v) => {
          const next = W().shape.angles.slice(); next[i] = Math.min(165, Math.max(15, v));
          if (anglesValid(next)) { W().shape.angles = next; setStatus(''); } else setStatus(t('world.anglesBad'), true);
        }, { step: 5, min: 15, max: 165, commit: () => { settleWorld(); changed({ fit: true }); } })));
        worldKids.push(el('p', { class: 'muted hint', text: t('world.anglesHint') }));
      }
      worldKids.push(row(t(axes.some((b) => b === 'hard' || b === 'soft') ? 'world.order' : 'world.orderTorus'), num(() => W().shape.maxOrder, (v) => { W().shape.maxOrder = Math.round(v); }, { step: 1, min: 0, max: 60 })));
      if (axes.some((b) => b === 'hard' || b === 'soft')) worldKids.push(row(t('world.wallAbs'), num(() => W().shape.wallAbsorption, (v) => { W().shape.wallAbsorption = v; }, { step: 0.05, min: 0, max: 1 })));
      if (axes.includes('hard')) materialRows();
    }
    worldKids.push(row(t('world.dimension'), dimRange, num(() => W().dimension, (v) => { W().dimension = v; }, { step: 0.05, min: 1, max: 5, commit: () => { if (extraDims(W().dimension) !== nx) buildPanels(); } })));
    worldKids.push(el('p', { class: 'muted hint', text: t('world.dimHint') }));
  }
  if (!shapeRow && tracked('world.shape.type')) {
    // the shape has no say in this geometry, but its switch track is shown so that it can be edited / 이 기하에서는 모양이 쓰이지 않지만 전환 트랙은 편집할 수 있게 보임
    worldKids.push(row(t('world.shape'), switchSelect('world.shape.type', (v) => t(`shape.${v}`), SHAPE_TYPES.map((k) => [k, t(`shape.${k}`)]), () => sh.type, () => {})));
  }
  worldKids.push(row(t('world.medium'), select([...MEDIUM_KEYS.map((k) => [k, t(`med.${k}`)]), ['custom', t('abs.custom'), true]], () => mediumPresetOf(W().medium), (v) => { applyMediumPreset(W().medium, v); changed({ panels: true }); })));
  worldKids.push(row(t('world.c'), num(() => W().medium.soundSpeed, (v) => { W().medium.soundSpeed = v; syncMedium(); }, { step: 1, min: 1, unit: 'm/s', commit: () => buildPanels() })));
  worldKids.push(row(t('world.density'), num(() => W().medium.density, (v) => { if (v > 0) W().medium.density = v; syncMedium(); }, { step: 0.1, min: 0.001, unit: 'kg/m³', commit: () => buildPanels() })));
  worldKids.push(el('p', { class: 'muted hint', text: t(['water', 'sea', 'helium', 'sf6'].includes(mediumPresetOf(w.medium)) ? `med.${mediumPresetOf(w.medium)}Hint` : 'med.hint') }));
  if (geo.type === 'euclid' && sh.type === 'free') {
    const F = () => W().medium.field;
    worldKids.push(row(t('fld.type'), select([['none', t('fld.none')], ['gradient', t('fld.gradient')], ['lens', t('fld.lens')]], () => F().type, (v) => { F().type = v; changed({ panels: true, fit: true }); })));
    if (F().type === 'gradient') worldKids.push(row(t('fld.grad'), vec(['x', 'y', 'z'], () => F().gradient, (i, v) => { F().gradient[i] = Math.min(0.2, Math.max(-0.2, v)); }, { step: 0.005, min: -0.2, max: 0.2 })));
    if (F().type === 'lens') {
      worldKids.push(row(t('fld.center'), vec(['x', 'y', 'z'], () => F().center, (i, v) => { F().center[i] = v; }, { step: 0.5 })));
      worldKids.push(row(t('fld.width'), num(() => F().width, (v) => { if (v > 0) F().width = v; }, { step: 0.25, min: 0.05, unit: 'm' })));
      worldKids.push(row(t('fld.strength'), num(() => F().strength, (v) => { F().strength = Math.min(3, Math.max(-0.8, v)); }, { step: 0.05, min: -0.8, max: 3 })));
    }
    if (F().type !== 'none') worldKids.push(el('p', { class: 'muted hint', text: t(`fld.${F().type}Hint`) }));
  }
  worldKids.push(row(t('world.absorption'), select([['air', t('abs.air')], ['none', t('abs.none')], ['custom', t('abs.custom')]], absKind, (v) => {
    if (v === 'air') W().medium.absorption = structuredClone(AIR_ABSORPTION);
    else if (v === 'none') W().medium.absorption = { freqs: [...AIR_ABSORPTION.freqs], dBPerMeter: [0, 0, 0, 0] };
    else { W().medium.absorption = { freqs: [...AIR_ABSORPTION.freqs], dBPerMeter: AIR_ABSORPTION.dBPerMeter.map((x) => x * 10) }; state.open.more = true; }
    syncMedium();
    changed({ panels: true });
  })));
  const more = el('details', { class: 'more' }, el('summary', { text: t('world.advanced') }),
    row(`${t('world.absorption')} dB/m`, el('div', { class: 'bands' }, w.medium.absorption.freqs.map((f, i) => el('label', { class: 'axis' }, el('b', { text: f >= 1000 ? `${f / 1000}k` : `${f}` }), num(() => W().medium.absorption.dBPerMeter[i] ?? 0, (v) => { W().medium.absorption.dBPerMeter[i] = Math.max(0, v); syncMedium(); }, { step: 0.001, min: 0, commit: () => buildPanels() }))))),
    row(t('world.lowCut'), num(() => W().medium.lowCut, (v) => { W().medium.lowCut = v; }, { step: 1, min: 0.5, unit: 'Hz' })),
    row(t('world.ref'), num(() => W().reference.distance, (v) => { W().reference.distance = v; }, { step: 0.1, min: 0.01, unit: 'm' }), num(() => W().reference.frequency, (v) => { W().reference.frequency = v; }, { step: 100, min: 1, unit: 'Hz' })),
    row(t('world.irLength'), num(() => state.scene.render.irLength, (v) => { state.scene.render.irLength = v; }, { step: 0.1, min: 0.05, max: 30, unit: 's' })),
    check(t('world.nearField'), () => w.nearField, (v) => { W().nearField = v; changed(); }),
  );
  more.open = state.open.more;
  more.addEventListener('toggle', () => { state.open.more = more.open; });
  worldKids.push(more);
  out.push(section('sec.world', worldKids));

  // listener / 청자
  const L = () => state.scene.listener;
  const lis = V.listener;
  const lisKids = [row(t('lis.type'), switchSelect('listener.type', (v) => t(`lis.${v}`), [['point', t('lis.point')], ['wall', t('lis.wall'), worldAxes(w).includes('open')]], () => lis.type, (v) => { L().type = v; changed({ panels: true }); }))];
  if (sh.type === 'free') lisKids.push(el('p', { class: 'muted hint', text: t('lis.wallNeedsBox') }));
  if (lis.type === 'point') {
    lisKids.push(row(t('src.position'), vec(['x', 'y', 'z'], () => L().position, (i, v) => { L().position[i] = v; }, { step: 0.1 })));
  } else {
    lisKids.push(row(t('lis.patch'), num(() => L().wall.patchSize, (v) => { L().wall.patchSize = v; }, { step: 0.05, min: 0.02, unit: 'm' })));
    lisKids.push(check(t('lis.reflective'), () => lis.wall.reflective, (v) => { L().wall.reflective = v; changed(); }));
    lisKids.push(el('p', { class: 'muted hint', text: t('lis.wallHint') }));
  }
  if (nx) lisKids.push(row(t('src.extra'), vec(['w', 'v'].slice(0, nx), () => L().position.slice(3), (i, v) => { L().position[3 + i] = v; }, { step: 0.1 })));
  lisKids.push(row(t('lis.yaw'), num(() => L().yaw, (v) => { L().yaw = v; }, { step: 5, unit: '°' })));
  out.push(section('sec.listener', lisKids));

  // translation / 번역
  const tr = V.translation;
  // a switch track changes stereo ↔ binaural; which head (sphere model or measured set) stays as chosen here / 전환 트랙은 스테레오 ↔ 바이노럴만, 머리 모델은 여기서 고른 대로
  const trKids = [row(t('tr.type'), switchSelect('translation.type', (v) => t(v === 'stereo' ? 'tr.stereo' : 'tr.binauralAny'), [['stereo', t('tr.stereo')], ['sphere', t('tr.binaural')], ['measured', t('tr.measured')]], () => (tr.type === 'stereo' ? 'stereo' : tr.hrtf === 'measured' ? 'measured' : 'sphere'), (v) => {
    const T = state.scene.translation;
    T.type = v === 'stereo' ? 'stereo' : 'binaural'; T.hrtf = v === 'measured' ? 'measured' : 'sphere';
    if (v === 'measured' && state.hrir) T.hrtfSet = state.hrir.name;
    changed({ panels: true });
  }))];
  if (tr.type === 'binaural' && tr.hrtf === 'sphere') {
    trKids.push(row(t('tr.head'), select([['air', t('tr.headAir')], ['medium', t('tr.headMedium')]], () => tr.head, (v) => { state.scene.translation.head = v; changed({ panels: true }); })));
    trKids.push(el('p', { class: 'muted hint', text: t(tr.head === 'medium' ? 'tr.headMediumHint' : 'tr.binauralHint') }));
  }
  if (tr.type === 'binaural' && tr.hrtf === 'measured') {
    const h = state.hrir;
    if (state.hrirBusy) trKids.push(el('p', { class: 'muted', text: t('tr.building') }));
    else if (h) trKids.push(el('div', { class: 'item' },
      el('div', { class: 'item-head' }, el('span', { class: 'name', text: h.name, title: h.name }), button('×', () => { setHrirModel(null); worker.postMessage({ type: 'hrirModel', model: null }); changed({ panels: true }); }, 'icon')),
      el('p', { class: 'muted', text: `${h.count} ${t('tr.setInfo')} · ${h.sourceRate} Hz · ${h.Q} ${t('tr.components')}, ${(h.captured * 100).toFixed(1)} % ${t('tr.energy')} · ${t('tr.gap')} ${h.largestGap.toFixed(0)}°` })));
    else trKids.push(el('p', { class: 'warn', text: t('tr.noSet') }));
    trKids.push(el('p', { class: 'muted hint', text: t('tr.measuredHint') }), el('div', { class: 'row' }, button(t('tr.chooseFiles'), () => dom.fileHrir.click()), button(t('tr.chooseFolder'), () => dom.dirHrir.click())));
  }
  out.push(section('sec.translation', trKids));

  // listen / 듣기
  const p = state.preview;
  const listenKids = [row(t('listen.what'), select([['test', t('listen.test')], ['scene', t('listen.scene')]], () => p.mode, (v) => { p.mode = v; if (v === 'scene') fitPreview(); changed({ panels: true }); }))];
  if (p.mode === 'test') listenKids.push(row(t('listen.test'), select(TEST_TYPES.map((k) => [k, t(`test.${k}`)]), () => p.testType, (v) => { p.testType = v; changed(); })));
  else listenKids.push(row(t('listen.from'), num(() => p.t0, (v) => { p.t0 = Math.max(0, v); }, { step: 0.5, min: 0, unit: 's' })), row(t('listen.length'), num(() => p.length, (v) => { p.length = Math.min(PREVIEW_MAX, Math.max(0.1, v)); }, { step: 0.5, min: 0.1, max: PREVIEW_MAX, unit: 's' })));
  const levelText = el('span', { class: 'muted', text: `${p.levelDb} dB` });
  const level = slider({ min: -40, max: 40, step: 1, get: () => p.levelDb, def: 0, apply: (v) => { p.levelDb = v; levelText.textContent = `${p.levelDb} dB`; }, onChange: () => playPreview() });
  listenKids.push(
    el('div', { class: 'row' }, button(`▶ ${t('listen.play')}`, () => { unlockAudio(); audioContext().resume().then(playPreview); }, 'primary'), button(`■ ${t('listen.stop')}`, () => { state.playWhenSettled = false; stop(); })),
    row(t('listen.level'), level, levelText),
    check(t('listen.auto'), () => p.auto, (v) => { p.auto = v; }),
    check(t('listen.autoLevel'), () => p.autoLevel, (v) => { p.autoLevel = v; }),
  );
  out.push(section('sec.listen', listenKids));

  // render / 렌더
  dom.renderBox = el('div', {});
  out.push(section('sec.render', dom.renderBox));

  // settings / 설정 — preferences of this browser, not saved in the scene / 이 브라우저의 설정 (장면에 저장되지 않음)
  {
    const speed = el('input', { type: 'number', step: 0.1, min: 0.05, max: 50 });
    speed.value = fmtNum(keyPrefs.speed);
    speed.addEventListener('change', () => { const v = parseFloat(speed.value); if (Number.isFinite(v)) keyPrefs.speed = Math.min(50, Math.max(0.05, v)); speed.value = fmtNum(keyPrefs.speed); saveKeyPrefs(); });
    const rate = select([['auto', t('keys.auto')], ...RATE_CHOICES.map((r) => [String(r), `${r} ${t('keys.perSec')}`])], () => String(keyPrefs.rate), (v) => { keyPrefs.rate = v === 'auto' ? 'auto' : +v; saveKeyPrefs(); showKeyInfo(); });
    dom.keyInfo = el('p', { class: 'muted' });
    out.push(section('sec.settings',
      el('p', { class: 'muted', text: t('keys.title') }),
      row(t('keys.speed'), el('span', { class: 'unit' }, speed, el('i', { text: 'm/s' }))),
      row(t('keys.rate'), rate),
      dom.keyInfo, el('p', { class: 'muted hint', text: t('keys.hint') })));
    showKeyInfo();
  }

  dom.panels.replaceChildren(...out);
  dom.panels.scrollTop = keep;
  drawRenderBox();
}

function buildShell() {
  dom.status = el('span', { class: 'status' });
  dom.stats = el('span', { class: 'stats' });
  dom.panels = el('aside', { class: 'panels' });
  dom.top = el('canvas', { class: 'top' });
  dom.graph = el('canvas', { class: 'graph' });
  dom.timeline = el('canvas', { class: 'timeline' });
  dom.transport = el('div', { class: 'mon-head light-bar transport' });
  dom.fileAudio = el('input', { type: 'file', accept: '.wav,audio/*', multiple: true, hidden: true });
  dom.fileScene = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  dom.fileHrir = el('input', { type: 'file', accept: '.wav', multiple: true, hidden: true });
  dom.dirHrir = el('input', { type: 'file', webkitdirectory: true, hidden: true });
  for (const inp of [dom.fileHrir, dom.dirHrir]) inp.addEventListener('change', () => { const files = [...inp.files].filter((f) => /\.wav$/i.test(f.name)); inp.value = ''; if (files.length) importHrir(files); });
  dom.fileAudio.addEventListener('change', () => { importFiles([...dom.fileAudio.files]); dom.fileAudio.value = ''; });
  dom.fileScene.addEventListener('change', () => { importFiles([...dom.fileScene.files], { asked: true }); dom.fileScene.value = ''; });
  dom.veil = el('div', { class: 'veil', text: 'WAV · scene.json' });
  dom.header = el('header', { class: 'bar' });
  dom.output = createOutputStrip();
  dom.monHead = el('div', { class: 'mon-head' });
  dom.lightBar = el('div', { class: 'mon-head light-bar' });
  dom.camBar = el('div', { class: 'mon-head light-bar cam-bar' });
  dom.graphHead = el('div', { class: 'mon-head' });
  document.body.replaceChildren(dom.header, dom.output.strip, dom.output.panels, el('div', { class: 'layout' }, dom.panels, el('main', {}, dom.monHead, dom.camBar, dom.lightBar, dom.top, dom.transport, dom.timeline, dom.graphHead, dom.graph)), dom.veil, dom.fileAudio, dom.fileScene, dom.fileHrir, dom.dirHrir);
}
/** Auto-turn of the viewport camera: turn / rock toggles and the speed. A viewing aid, not saved. / 자동 회전 */
function spinControls() {
  const sp = monitor.spin();
  const toggle = (m) => { const b = button(t(`spin.${m}`), () => monitor.setSpin({ mode: sp.mode === m ? 'off' : m }), sp.mode === m ? 'seg on' : 'seg'); b.title = t(`spin.${m}.tip`); return b; };
  const speed = el('input', { type: 'number', min: 1, max: 90, step: 1, title: t('spin.speed') });
  speed.value = sp.speed;
  speed.addEventListener('change', () => monitor.setSpin({ speed: parseFloat(speed.value) }));
  return el('span', { class: 'segs' }, toggle('turn'), toggle('rock'), el('span', { class: 'unit' }, speed, el('i', { text: '°/s' })));
}

function buildChrome() {
  const langBtn = (code, label) => button(label, () => { setLang(code); buildChrome(); buildPanels(); showStats(); dom.output?.relabel(); }, getLang() === code ? 'seg on' : 'seg');
  dom.header.replaceChildren(
    el('h1', { text: 'Microphony' }), el('span', { class: 'sub', text: t('app.subtitle') }), dom.status, el('span', { class: 'spacer' }),
    dom.undo = el('button', { type: 'button', class: 'icon-btn', title: `${t('edit.undo')} (⌘Z)`, 'aria-label': t('edit.undo'), onclick: undo, text: '↶' }),
    dom.redo = el('button', { type: 'button', class: 'icon-btn', title: `${t('edit.redo')} (⇧⌘Z)`, 'aria-label': t('edit.redo'), onclick: redo, text: '↷' }),
    button(t('scene.new'), startOver),
    button(t('scene.load'), () => { if (mayDiscard()) dom.fileScene.click(); }),
    dom.save = button(t('scene.save'), saveSceneFile),
    el('a', { class: 'link', href: '?selfcheck', target: '_blank', text: t('scene.selfcheck') }),
    el('span', { class: 'segs' }, langBtn('en', 'EN'), langBtn('ko', '한국어')),
  );
  const g = monitor ? monitor.getGraph() : { mode: 'ir', scale: 'db' };
  const seg = (label, on, fn) => button(label, () => { fn(); buildChrome(); }, on ? 'seg on' : 'seg');
  dom.monHead.replaceChildren(el('strong', { text: t('mon.title') }), el('span', { class: 'muted', text: t('mon.hint') }), el('span', { class: 'spacer' }),
    el('span', { class: 'segs' }, ...['top', 'front', 'right'].map((v) => button(t(`view.${v}`), () => monitor.setView(v), 'seg')), button(t('view.persp'), () => monitor.setView('persp'), 'seg'), button(t('view.inside'), () => monitor.setView('inside'), monitor?.inside() ? 'seg on' : 'seg')),
    el('span', { class: 'segs' }, ...['outside', 'unfold', 'third'].map((v) => { const b = button(t(`view.${v}`), () => monitor.setView(v), monitor?.viewMode() === v ? 'seg on' : 'seg'); b.title = t(`view.${v}.tip`); return b; })),
    button(t(monitor?.camera().ortho ? 'view.ortho' : 'view.perspShort'), () => monitor.setView('ortho')),
    monitor ? spinControls() : '',
    monitor ? el('span', { class: 'segs' }, seg(t('ov.paths'), monitor.overlay().paths, () => monitor.setOverlay('paths', !monitor.overlay().paths)), seg(t('ov.front'), monitor.overlay().front, () => monitor.setOverlay('front', !monitor.overlay().front))) : '',
    button(t('mon.fit'), () => monitor.fit()));
  if (monitor) {
    // probe light: a viewing aid, not part of the scene / 탐사광: 보기 도구일 뿐 장면에 저장되지 않음
    const li = monitor.light();
    const lnum = (key, min, max, step, unit) => {
      const input = el('input', { type: 'number', min, max, step });
      input.value = li[key];
      input.addEventListener('change', () => { const v = Math.min(max, Math.max(min, parseFloat(input.value) || li[key])); input.value = v; monitor.setLight({ [key]: v }); });
      return el('span', { class: 'unit' }, input, el('i', { text: unit }));
    };
    dom.lightBar.replaceChildren(
      el('span', { class: 'muted', text: t('light.title') }),
      seg(t('light.laser'), li.laser, () => monitor.setLight({ laser: !li.laser })), lnum('laserSpeed', 0.1, 1000, 1, 'm/s'),
      seg(t('light.flash'), li.flash, () => monitor.setLight({ flash: !li.flash })), lnum('flashSpeed', 0.1, 1000, 1, 'm/s'),
      el('span', { class: 'muted', text: t('light.half') }), lnum('half', 0.5, 400, 1, 'm'),
      check(t('light.loop'), () => li.loop, (v) => monitor.setLight({ loop: v })),
      (() => { const b = button(t('light.aim'), () => { monitor.aimLaser(); buildChrome(); }); b.title = t('light.aim.tip'); b.disabled = !state.scene.sources.length; return b; })(),
      el('span', { class: 'spacer' }), button(t('light.again'), () => monitor.setLight({})));
    // space lattice: a viewing aid, not part of the scene / 공간 격자: 보기 도구일 뿐 장면에 저장되지 않음
    const ov = monitor.overlay();
    const onum = (key, min, max, step, unit) => {
      const input = el('input', { type: 'number', min, max, step });
      input.value = ov[key];
      input.addEventListener('change', () => { const v = Math.min(max, Math.max(min, parseFloat(input.value) || ov[key])); input.value = v; monitor.setOverlay(key, v); });
      return el('span', { class: 'unit' }, input, el('i', { text: unit }));
    };
    const tip = (b, key) => { b.title = t(key); return b; };
    dom.lightBar.append(
      el('span', { class: 'muted', text: t('lat.title') }),
      tip(seg(t('lat.spheres'), ov.lattice, () => monitor.setOverlay('lattice', !ov.lattice)), 'lat.tip'), onum('latticeSize', 0.5, 12, 0.5, 'px'),
      tip(seg(t('lat.lines'), ov.mesh, () => monitor.setOverlay('mesh', !ov.mesh)), 'lat.tip'), onum('latticeWidth', 0.2, 6, 0.2, 'px'));
  }
  if (monitor) buildCamBar();
  dom.graphHead.replaceChildren(...[
    el('span', { class: 'segs' }, seg(t('mon.ir'), g.mode === 'ir', () => monitor.setGraph('ir')), seg(t('mon.spectrum'), g.mode === 'spectrum', () => monitor.setGraph('spectrum'))),
    g.mode === 'ir' ? el('span', { class: 'segs' }, seg(t('mon.db'), g.scale === 'db', () => monitor.setGraph(null, 'db')), seg(t('mon.linear'), g.scale === 'lin', () => monitor.setGraph(null, 'lin'))) : null,
    g.mode === 'ir' && monitor ? button(monitor.frontPlaying() ? `■ ${t('ov.front')}` : `▶ ${t('ov.front')}`, () => { monitor.playFront(); buildChrome(); }) : null,
    el('span', { class: 'muted', text: `(${t('mon.selected')})` }), el('span', { class: 'spacer' }), dom.stats,
  ].filter(Boolean));
  updateDocState();
}

// the camera by numbers: eye position, distance from an anchor, back to the default / 카메라 위치·기준 거리·기본값
let camSync = null, camAxesKey = '';
const axesKey = () => { const a = monitor.axes(); return `${a.count}|${a.shown.join()}`; };
function buildCamBar() {
  const c = monitor.cam, inputs = [];
  const ax = monitor.axes();
  camAxesKey = axesKey();
  const field = (get, set, { step = 0.5, min, max, unit = 'm' } = {}) => {
    const input = el('input', { type: 'number', step, min, max });
    input.addEventListener('change', () => { const v = parseFloat(input.value); if (Number.isFinite(v)) set(v); camSync?.(true); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    inputs.push([input, get]);
    return el('span', { class: 'unit' }, input, el('i', { text: unit }));
  };
  const eyeAxis = (i) => el('label', { class: 'axis' }, el('b', { text: AXIS_NAMES[ax.shown[i]] }), field(() => c.eye()[i], (v) => { const e = c.eye(); e[i] = v; c.setEye(e); }));
  const anchor = select([['target', t('cam.target')], ['listener', t('cam.listener')], ['source', t('cam.source')]], () => c.anchor(), (v) => c.setAnchor(v));
  const nudge = (sign) => { const b = button(sign < 0 ? '−' : '+', () => c.setAnchorDistance(c.anchorDistance() + sign * c.step())); b.title = t(sign < 0 ? 'cam.closer' : 'cam.farther'); return b; };
  const reset = button(t('cam.reset'), () => c.reset()); reset.title = t('cam.reset.tip');
  // a world with more than three axes: which three the picture shows (ui/axes.js) / 축이 셋보다 많은 세계: 보여 줄 세 축
  const name = (tr) => tr.map((a) => AXIS_NAMES[a]).join('');
  const triples = ax.count > 3 ? axisTriples(ax.count) : [];
  let axesPick = null;
  if (triples.length > 4) axesPick = select(triples.map((tr) => [tr.join(), name(tr)]), () => ax.shown.join(), (v) => monitor.setAxes(v.split(',').map(Number)));
  else if (triples.length) axesPick = el('span', { class: 'segs' }, ...triples.map((tr) => button(name(tr), () => monitor.setAxes(tr), tr.join() === ax.shown.join() ? 'seg on' : 'seg')));
  if (axesPick) axesPick.title = t('axes.tip');
  dom.camBar.replaceChildren(
    el('span', { class: 'muted', text: t('cam.title') }),
    ...(axesPick ? [el('span', { class: 'muted', text: t('axes.title') }), axesPick] : []),
    el('span', { class: 'muted', text: t('cam.eye') }), eyeAxis(0), eyeAxis(1), eyeAxis(2),
    el('span', { class: 'muted', text: t('cam.from') }), anchor,
    nudge(-1), field(() => c.anchorDistance(), (v) => c.setAnchorDistance(v), { step: 0.5, min: 0.05 }), nudge(1),
    el('span', { class: 'spacer' }), reset);
  // follow the mouse: refresh the numbers after each draw, but not the one being typed in / 마우스로 바뀐 값을 따라감 (입력 중인 칸 제외)
  camSync = (all = false) => { for (const [input, get] of inputs) if (all || document.activeElement !== input) { const v = get(); input.value = Number.isFinite(v) ? String(+v.toFixed(2)) : ''; } anchor.value = c.anchor(); };
  camSync(true);
}

export function startApp() {
  setLang(getLang());
  buildShell();
  worker = new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = onWorkerMessage;
  worker.onerror = (e) => { state.busy = false; state.error = `Worker: ${e.message || 'failed to load'}`; showStats(); };
  newScene();
  state.scene = normalizeScene(state.scene);
  // the HRIR model of the last session, if any / 지난 세션의 HRIR 모델
  hrirStore('get').then((model) => { if (model?.table && !state.hrir) { state.hrir = model; worker.postMessage({ type: 'hrirModel', model }); if (state.scene.translation.hrtf === 'measured') requestPreview(); buildPanels(); } });
  // the viewport draws the world at the playhead (switch tracks); everything else of the state as it is / 뷰포트는 재생 머리 시각의 세계를 그림
  const shown = new Proxy(state, { get: (o, k) => (k === 'scene' ? viewScene() : o[k]) });
  monitor = createMonitor({
    top: dom.top, graph: dom.graph,
    getState: () => shown,
    getTime: () => ({ t: state.time, test: state.preview.mode === 'test' }),
    onSelect(id) { if (state.selected !== id) { state.selected = id; buildPanels(); } },
    onMoveSource(id, x, y, z, extra = []) { const s = state.scene.sources.find((v) => v.id === id); if (!s) return; s.position[0] = x; s.position[1] = y; s.position[2] = z; for (let i = 0; i < 2 && i < extra.length; i++) s.position[3 + i] = extra[i]; clampToShape(s.position); changed(); },
    onMoveListener(x, y, z, extra = []) { const p = state.scene.listener.position; p[0] = x; p[1] = y; p[2] = z; for (let i = 0; i < 2 && i < extra.length; i++) p[3 + i] = extra[i]; clampToShape(p); changed(); },
    onYaw(deg) { state.scene.listener.yaw = deg; changed(); },
    onDragEnd() { settle(); },
    onViewChange() { buildChrome(); },
    onCamera() { if (monitor && axesKey() !== camAxesKey) buildCamBar(); else camSync?.(); }, // the world's axes changed: new choices / 세계의 축이 바뀌면 고를 것도 바뀜
  });
  timeline = createTimeline({
    canvas: dom.timeline, colours: COLOURS,
    getState: () => state, getTime: () => state.time,
    onScrub(tt) { if (transport.playing()) { resumeAfterScrub = true; transport.pause(); } state.time = tt; timeline.draw(); monitor.drawTop(); refreshTime(); drawTransportTime(); },
    // in scene mode the preview starts where the playhead was let go / 장면 모드에서는 놓은 자리에서 미리듣기가 시작
    onCommit(tt) { state.time = tt; refreshTime(); drawTransportTime(); if (resumeAfterScrub) { resumeAfterScrub = false; transport.start(); return; } if (state.preview.mode === 'scene') { state.preview.t0 = Math.round(tt * 100) / 100; changed(); } else { timeline.draw(); monitor.drawTop(); if (state.scene.envelopes.some((e) => e.on)) requestPreview(); } }, // the test signal hears the scene at the playhead / 테스트 신호는 재생 머리 시각의 장면을 들음
  });
  transport = createTransport({
    getSpan: timelineSpan, getTime: () => state.time,
    setTime(tt) { state.time = tt; timeline.draw(); monitor.drawTop(); refreshTime(); drawTransportTime(); },
    getSound: currentRender,
    getLevels: () => ({ levelDb: state.preview.levelDb, autoLevel: state.preview.autoLevel }),
    onState: drawTransport,
  });
  drawTransport();
  keymove = createKeyMove({
    getSettings: () => ({ speed: keyPrefs.speed, rate: keyRate() }),
    nudge(right, forward, up) { if (monitor.nudge(right, forward, up)) state.live = true; },
    onEnd() { if (!state.busy && !state.dirty) state.live = false; },
  });
  buildChrome();
  buildPanels();
  monitor.fit();
  requestPreview();

  // undo history and autosave start from the scene on screen; then the stored work, if any, replaces it
  // 실행 취소와 자동 저장은 화면의 장면에서 시작하고, 저장된 작업이 있으면 그것으로 바꿈
  state.fileBaseline = sceneKey();
  history.reset(snapshot());
  autosave = createAutosave({
    record: () => ({ scene: sceneKey(), demo: state.demo, selected: state.selected, baseline: state.fileBaseline }),
    files: () => new Map(fileIds(state.scene).filter((id) => state.fileData.has(id)).map((id) => [id, state.fileData.get(id)])),
  });
  autosave.restore({ skip: new URLSearchParams(location.search).has('new') }).then((rec) => { if (rec && !history.canUndo()) restoreWork(rec); updateDocState(); });
  window.addEventListener('pagehide', () => { if (commitTimer) commitNow(true); autosave.flushSync(); });
  // autosave keeps the work; warn only when it could not (storage refused, or audio over the cap) / 자동 저장이 못 지킬 때만 경고
  window.addEventListener('beforeunload', (e) => { if (unsavedFileChanges() && (!autosave.ok() || !autosave.filesKept())) { e.preventDefault(); e.returnValue = ''; } });

  window.addEventListener('pointerdown', unlockAudio, true);
  window.addEventListener('keydown', (e) => {
    unlockAudio();
    const mod = e.metaKey || e.ctrlKey;
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '') && document.activeElement.type !== 'checkbox' && document.activeElement.type !== 'range';
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      // inside a text field ⌘Z belongs to the field / 입력란 안의 ⌘Z는 입력란의 것
      if (k === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (k === 'y' && !typing) { e.preventDefault(); redo(); return; }
      if (k === 's') { e.preventDefault(); saveSceneFile(); return; }
      if (k === 'o') { e.preventDefault(); if (mayDiscard()) dom.fileScene.click(); return; }
    }
    if (e.code === 'Space' && e.shiftKey && !/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(document.activeElement?.tagName || '')) { e.preventDefault(); transport.toggle(); return; }
    if (e.code === 'Space' && !/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(document.activeElement?.tagName || '')) { e.preventDefault(); if (isPlaying()) stop(); else playPreview(); }
  }, true);
  let depth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; dom.veil.classList.add('on'); });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) dom.veil.classList.remove('on'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; dom.veil.classList.remove('on'); unlockAudio(); if (e.dataTransfer) droppedFiles(e.dataTransfer).then((files) => { if (files.length) importFiles(files); }); });
  // handle for the self-checks and for debugging in the console / 자기 점검과 콘솔 디버깅용 손잡이
  window.microphony = { state, changed, importFiles, importHrir, startRender, monitor, keyPrefs };
}
