/**
 * Microphony — ui/app.js
 * The app shell: panels on the left, the monitor on the right. The main thread edits the scene and draws;
 * all audio computation happens in engine/worker.js.
 * 앱 껍데기: 왼쪽 패널, 오른쪽 모니터. 메인 스레드는 장면 편집과 그리기만 하고 소리 계산은 모두 Worker에서.
 */

import { HRIR_MIN_FILES, parseHrirName } from '../audio/hrir.js';
import { fiberedParams } from '../engine/fibered.js';
import { enumerateGroup, groupPresets, hasGroup } from '../engine/group.js';
import { wallPresets } from '../engine/walls.js';
import { anglesValid, isSheared, latticeVectors, makeShape, worldAxes } from '../engine/world.js';
import { decodeWav, encodeWavFloat, resample } from '../audio/wav.js';
import { createHistory } from '../core/history.js';
import { getLang, setLang, t } from '../core/i18n.js';
import { AIR_ABSORPTION, SAMPLE_RATE, defaultScene, extraDims, isMoving, makeSignal, makeSource, normalizeScene, sceneDuration, serializeScene } from '../core/scene.js';
import { BUILTIN_DEFAULTS, makeBuiltin } from '../dsp/signals.js';
import { audioContext, isPlaying, play, playPosition, stop, unlockAudio } from './audio.js';
import { createTimeline } from './timeline.js';
import { COLOURS, createMonitor } from './monitor.js';
import { createAutosave } from './autosave.js';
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
  time: 0, playBase: 0, // the playhead, in emission time; where the playing buffer starts / 재생 머리 (방출 시각)
  render: { busy: false, progress: 0, result: null, normalize: false, message: '' },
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

let worker = null;
let renderWorkers = [];
let monitor = null;
let timeline = null;
let binds = [];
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
function num(get, set, { step = 0.1, min, max, unit, commit } = {}) {
  const input = el('input', { type: 'number', step, min, max });
  input.value = fmtNum(get());
  input.addEventListener('input', () => { const v = parseFloat(input.value); if (Number.isFinite(v)) { set(v); changed(); } });
  input.addEventListener('change', () => { input.value = fmtNum(get()); if (commit) commit(); });
  binds.push(() => { if (document.activeElement !== input) input.value = fmtNum(get()); });
  return unit ? el('span', { class: 'unit' }, input, el('i', { text: unit })) : input;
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
const row = (label, ...controls) => el('div', { class: 'row' }, el('span', { class: 'label', text: label }), el('div', { class: 'controls' }, controls));
const vec = (labels, get, set, opts) => labels.map((name, i) => el('label', { class: 'axis' }, el('b', { text: name }), num(() => get()[i], (v) => { set(i, v); }, opts)));
const section = (key, ...kids) => el('section', {}, el('h2', { text: t(key) }), kids);
const button = (label, onclick, cls = '') => el('button', { type: 'button', class: cls, onclick, text: label });

// ───────────────────────────── scene edits
function changed({ panels = false, fit = false, audio = true } = {}) {
  state.scene = normalizeScene(state.scene);
  if (panels) buildPanels(); else for (const b of binds) b();
  if (fit) monitor.fit(); else monitor.drawTop();
  timeline?.draw();
  if (audio) requestPreview();
  scheduleCommit();
}

// ───────────────────────────── undo / redo, file state / 실행 취소, 파일 상태
const sceneKey = () => JSON.stringify(state.scene);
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
  const sh = state.scene.world.shape;
  const axes = worldAxes(state.scene.world);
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
  const params = { ...BUILTIN_DEFAULTS[type] };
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
  if (mode === 'split') {
    const n = Math.min(sig.channels, 8);
    for (let c = 0; c < n; c++) {
      const p = [...anchor];
      p[0] += (c - (n - 1) / 2) * 0.3; // 0.3 m apart along x / x축으로 0.3 m 간격
      addSource(sig, { name: `${name} ${n === 2 ? 'LR'[c] : c + 1}`, channel: c, position: p, gainDb });
    }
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
    if (duration > 6 && state.preview.mode === 'test') state.preview.mode = 'scene';
  }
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
  if (scene.signals.some((s) => s.kind === 'file')) state.preview.mode = 'scene';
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
  dom.stats.classList.add('busy');
  const p = state.preview;
  worker.postMessage({ type: 'preview', job: state.job, scene: state.scene, opts: { mode: p.mode, testType: p.testType, t0: p.t0, length: Math.min(20, p.length), selected: state.selected } });
}
function onWorkerMessage(e) {
  const m = e.data;
  if (m.type === 'preview') {
    state.busy = false; state.error = '';
    state.last = m;
    monitor.draw();
    if (state.dirty) sendPreview(); else { dom.stats.classList.remove('busy'); settle(); }
    showStats();
  } else if (m.type === 'hrir') {
    setHrirModel(m.model);
    setStatus(`${m.model.name}: ${m.model.count} ${t('tr.setInfo')}`);
    changed({ panels: true });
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
function playPreview() {
  if (!state.last?.audio) return;
  const c = audioContext();
  if (c.state === 'suspended') return; // no user gesture yet / 아직 사용자 동작이 없음
  state.autoGainDb = play(state.last.audio, state.last.sampleRate, { levelDb: state.preview.levelDb, autoLevel: state.preview.autoLevel, onEnded: showStats });
  state.playBase = state.preview.mode === 'scene' ? state.preview.t0 : 0;
  followPlayback();
  showStats();
}
/** While a preview plays, the playhead follows it. / 미리듣기가 재생되는 동안 재생 머리가 따라감 */
let following = 0;
function followPlayback() {
  if (following) return;
  const tick = () => {
    following = 0;
    const pos = playPosition();
    if (pos == null) return;
    if (!timeline?.isDragging()) { state.time = state.playBase + pos; timeline?.draw(); monitor.drawTop(); }
    following = requestAnimationFrame(tick);
  };
  following = requestAnimationFrame(tick);
}
function setStatus(text, bad = false) { dom.status.textContent = text; dom.status.className = bad ? 'status bad' : 'status'; }
function showStats() {
  if (state.error) { dom.stats.textContent = state.error; dom.stats.classList.add('bad'); return; }
  dom.stats.classList.remove('bad');
  const s = state.last?.stats;
  if (!s) { dom.stats.textContent = ''; return; }
  if (!s.sources) { dom.stats.textContent = t('listen.noSources'); return; }
  const parts = [`${s.paths.toLocaleString()} ${t('stats.paths')}`, `${t('stats.time')} ${s.ms} ms`, `${t('stats.peak')} ${dbText(s.peak)}`];
  if (state.autoGainDb < -0.05 && isPlaying()) parts.push(`${state.autoGainDb.toFixed(1)} dB`);
  for (const n of s.notes || []) parts.push(`${t(n.key)} ${n.value ?? ''}`);
  dom.stats.textContent = parts.join(' · ');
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
    r.result = { channels: out, sampleRate: sr, stats: { paths, peak, ms: Math.round(performance.now() - started), seconds: len / sr, notes, workers: pool } };
    drawRenderBox();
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
function exportWav() {
  const res = state.render.result;
  if (!res) return;
  const gain = state.render.normalize && res.stats.peak > 0 ? Math.pow(10, -1 / 20) / res.stats.peak : 1;
  const w = state.scene.world;
  const name = `microphony-${w.geometry.type !== 'euclid' ? w.geometry.type : w.shape.type}-n${fmtNum(w.geometry.type !== 'euclid' ? 3 : w.dimension)}-${state.scene.listener.type}-${state.scene.translation.type}.wav`;
  download(name, new Blob([encodeWavFloat({ channels: res.channels, sampleRate: res.sampleRate }, { gain })], { type: 'audio/wav' }));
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
    kids.push(el('div', { class: 'row' }, button(t('render.download'), exportWav, 'primary'), button(t('render.play'), () => { unlockAudio(); play(r.result.channels, r.result.sampleRate, { levelDb: state.preview.levelDb, autoLevel: state.preview.autoLevel }); }), button(t('listen.stop'), stop)));
  }
  dom.renderBox.replaceChildren(...kids);
}

// ───────────────────────────── panels
function buildPanels() {
  binds = [];
  const sc = state.scene;
  const w = sc.world;
  const sh = w.shape;
  const nx = extraDims(w.dimension);
  const keep = dom.panels.scrollTop;
  const out = [];

  // signals / 신호
  const sigRows = sc.signals.map((sig) => {
    const missing = !playable(sig);
    const meta = `${sig.channels} ch · ${sig.duration.toFixed(2)} s`;
    const kids = [
      el('div', { class: 'item-head' }, el('span', { class: 'name', text: sig.name, title: sig.name }), el('span', { class: 'muted', text: meta }), button('×', () => { state.demo = false; removeSignal(sig.id); changed({ panels: true }); }, 'icon')),
      row(t('sig.start'), num(() => state.scene.signals.find((s) => s.id === sig.id)?.start ?? 0, (v) => { state.scene.signals.find((s) => s.id === sig.id).start = v; }, { step: 0.1, unit: 's' })),
    ];
    if (sig.channels > 1) kids.push(row(t('sig.placement'), select([['mix', t('sig.mix')], ['split', t('sig.split')]], () => (sc.sources.some((s) => s.signal === sig.id && s.channel !== 'mix') ? 'split' : 'mix'), (v) => { setPlacement(sig, v); changed({ panels: true }); })));
    if (missing) kids.push(el('p', { class: 'warn', text: t('sig.missing') }));
    return el('div', { class: 'item' }, kids);
  });
  const testSel = el('select', {}, TEST_TYPES.map((k) => el('option', { value: k, text: t(`test.${k}`) })));
  out.push(section('sec.signals',
    el('p', { class: 'muted' }, `${t('sig.drop')} `, el('a', { href: '#', onclick: (e) => { e.preventDefault(); dom.fileAudio.click(); }, text: t('sig.choose') }), '.'),
    sigRows.length ? sigRows : el('p', { class: 'muted', text: t('sig.none') }),
    el('div', { class: 'row' }, testSel, button(t('sig.addTest'), () => { clearDemo(); const sig = addBuiltin(testSel.value); addSource(sig); changed({ panels: true }); })),
  ));

  // sources / 음원
  const src = selectedSource();
  const srcList = sc.sources.map((s) => el('div', { class: `pick${s.id === state.selected ? ' on' : ''}`, onclick: () => { state.selected = s.id; changed({ panels: true }); } },
    el('span', { class: 'dot' }), el('span', { class: 'name', text: s.name }), el('span', { class: 'muted', text: `${signalOf(s)?.name ?? '—'}${s.channel === 'mix' ? '' : ` · ${s.channel + 1}`}${isMoving(s) ? ' · ↝' : ''}` }),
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
    ed.push(row(t('src.position'), vec(['x', 'y', 'z'], () => S().position, (i, v) => { S().position[i] = v; }, { step: 0.1 })));
    if (nx) ed.push(row(t('src.extra'), vec(['w', 'v'].slice(0, nx), () => S().position.slice(3), (i, v) => { S().position[3 + i] = v; }, { step: 0.1 })));
    ed.push(row(t('src.gain'), num(() => S().gainDb, (v) => { S().gainDb = v; }, { step: 1, unit: 'dB' })));
    const motionOpts = [['fixed', t('motion.fixed')], ['line', t('motion.line')], ['orbit', t('motion.orbit')]];
    if (m.type === 'sampled') motionOpts.push(['sampled', t('motion.sampled')]);
    ed.push(row(t('src.motion'), select(motionOpts, () => m.type, (v) => {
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
  const dimRange = el('input', { type: 'range', min: 1, max: 5, step: 0.01 });
  dimRange.value = w.dimension;
  dimRange.addEventListener('input', () => { W().dimension = +dimRange.value; changed(); });
  dimRange.addEventListener('change', () => { if (extraDims(W().dimension) !== nx) buildPanels(); });
  binds.push(() => { if (document.activeElement !== dimRange) dimRange.value = W().dimension; });
  const geo = w.geometry;
  const curved = geo.type !== 'euclid';
  const axes = worldAxes(w);
  const worldKids = [
    row(t('world.geometry'), select([['euclid', t('geo.euclid')], ['sphere', t('geo.sphere')], ['hyperbolic', t('geo.hyperbolic')], ['s2r', t('geo.s2r')], ['h2r', t('geo.h2r')], ['nil', t('geo.nil')], ['sl2', t('geo.sl2')], ['sol', t('geo.sol')], ['fibered', t('geo.fibered')]], () => geo.type, (v) => { W().geometry.type = v; settleWorld(); changed({ panels: true, fit: true }); })),
  ];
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
  if (geo.type === 'fibered') {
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
    const slider = (key, min, max, step) => {
      const r = el('input', { type: 'range', min, max, step });
      r.value = W().geometry[key];
      r.addEventListener('input', () => { W().geometry[key] = +r.value; changed(); });
      binds.push(() => { if (document.activeElement !== r) r.value = W().geometry[key]; });
      return row(t(`world.${key}`), r, num(() => W().geometry[key], (v) => { W().geometry[key] = Math.min(max, Math.max(min, v)); }, { step, min, max, unit: key === 'kappa' ? '1/m²' : '1/m' }));
    };
    worldKids.push(slider('kappa', -0.25, 0.25, 0.0025), slider('tau', -0.5, 0.5, 0.005), readout, el('p', { class: 'muted hint', text: t('geo.fiberedHint') }));
    describe();
  } else if (curved) {
    worldKids.push(row(t('world.radius'), num(() => W().geometry.radius, (v) => { if (v > 0) W().geometry.radius = v; }, { step: 0.5, min: 0.5, unit: 'm' })));
    worldKids.push(el('p', { class: 'muted hint', text: t(`geo.${geo.type}Hint`) }));
    if (geo.type === 'sphere' || geo.type === 'hyperbolic') {
      worldKids.push(row(t('world.shape'), select([['free', t('shape.free')], ['group', t('shape.group')]], () => (sh.type === 'group' ? 'group' : 'free'), (v) => { W().shape.type = v; changed({ panels: true, fit: true }); })));
      if (sh.type === 'group') groupEditor();
    }
  } else {
    worldKids.push(row(t('world.shape'), select([['free', t('shape.free')], ['room', t('shape.room')], ['torus', t('shape.torus')], ['custom', t('shape.custom')], ['group', t('shape.group')], ['walls', t('shape.walls')]], () => sh.type, (v) => { W().shape.type = v; settleWorld(); changed({ panels: true, fit: true }); })));
    if (sh.type === 'group') groupEditor();
    if (sh.type === 'walls') {
      const presets = wallPresets(sh);
      const rebuild = () => changed({ panels: true, fit: true });
      const fmt = (walls) => walls.map((w) => w.points.map((p) => p.map((v) => +v.toFixed(4)).join(' ')).join('; ') + (w.soft ? ' soft' : '') + (w.absorption != null ? ` a=${w.absorption}` : '')).join('\n');
      const parse = (text) => text.split('\n').map((line) => {
        const soft = /\bsoft\b/.test(line), a = line.match(/\ba=([0-9.]+)/);
        const points = line.replace(/\bsoft\b|\ba=[0-9.]+/g, '').split(';').map((s) => s.trim().split(/[\s,]+/).map(Number)).filter((p) => p.length === 3 && p.every(Number.isFinite));
        return { points, soft, absorption: a ? +a[1] : null };
      }).filter((w) => w.points.length >= 3);
      worldKids.push(row(t('grp.preset'), select([['', t('grp.choose')], ...Object.keys(presets).map((k) => [k, t(`wl.p.${k}`)])], () => '', (v) => { if (presets[v]) { W().shape.walls = structuredClone(presets[v]); rebuild(); } })));
      worldKids.push(row(t('world.size'), vec(['x', 'y', 'z'], () => W().shape.size, (i, v) => { if (v > 0) W().shape.size[i] = v; }, { step: 0.5, min: 0.1 })));
      const area = el('textarea', { rows: 7, spellcheck: false, style: 'width:100%;font:11px ui-monospace,monospace;white-space:pre;overflow:auto' });
      area.value = fmt(sh.walls);
      area.addEventListener('change', () => { W().shape.walls = parse(area.value); rebuild(); });
      worldKids.push(el('p', { class: 'muted', text: `${t('wl.list')} (${sh.walls.length})` }), area);
      worldKids.push(row(t('world.order'), num(() => W().shape.maxOrder, (v) => { W().shape.maxOrder = Math.round(v); }, { step: 1, min: 0, max: 12 })));
      worldKids.push(row(t('world.wallAbs'), num(() => W().shape.wallAbsorption, (v) => { W().shape.wallAbsorption = v; }, { step: 0.05, min: 0, max: 1 })));
      worldKids.push(el('p', { class: 'muted hint', text: t('wl.hint') }));
    }
    if (sh.type === 'custom') {
      const kinds = ['hard', 'soft', 'wrap', 'flip', 'open'].map((b) => [b, t(`bc.${b}`)]);
      ['x', 'y', 'z'].forEach((name, a) => worldKids.push(row(`${t('world.axes')} ${name}`, select(kinds, () => W().shape.axes[a], (v) => { W().shape.axes[a] = v; settleWorld(); changed({ panels: true, fit: true }); }))));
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
    }
    worldKids.push(row(t('world.dimension'), dimRange, num(() => W().dimension, (v) => { W().dimension = v; }, { step: 0.05, min: 1, max: 5, commit: () => { if (extraDims(W().dimension) !== nx) buildPanels(); } })));
    worldKids.push(el('p', { class: 'muted hint', text: t('world.dimHint') }));
  }
  worldKids.push(row(t('world.c'), num(() => W().medium.soundSpeed, (v) => { W().medium.soundSpeed = v; }, { step: 1, min: 1, unit: 'm/s' })));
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
    changed({ panels: true });
  })));
  const more = el('details', { class: 'more' }, el('summary', { text: t('world.advanced') }),
    row(`${t('world.absorption')} dB/m`, el('div', { class: 'bands' }, w.medium.absorption.freqs.map((f, i) => el('label', { class: 'axis' }, el('b', { text: f >= 1000 ? `${f / 1000}k` : `${f}` }), num(() => W().medium.absorption.dBPerMeter[i] ?? 0, (v) => { W().medium.absorption.dBPerMeter[i] = Math.max(0, v); }, { step: 0.001, min: 0, commit: () => buildPanels() }))))),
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
  const lis = sc.listener;
  const lisKids = [row(t('lis.type'), select([['point', t('lis.point')], ['wall', t('lis.wall'), worldAxes(w).includes('open')]], () => lis.type, (v) => { L().type = v; changed({ panels: true }); }))];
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
  const tr = sc.translation;
  const trKids = [row(t('tr.type'), select([['stereo', t('tr.stereo')], ['sphere', t('tr.binaural')], ['measured', t('tr.measured')]], () => (tr.type === 'stereo' ? 'stereo' : tr.hrtf === 'measured' ? 'measured' : 'sphere'), (v) => {
    const T = state.scene.translation;
    T.type = v === 'stereo' ? 'stereo' : 'binaural'; T.hrtf = v === 'measured' ? 'measured' : 'sphere';
    if (v === 'measured' && state.hrir) T.hrtfSet = state.hrir.name;
    changed({ panels: true });
  }))];
  if (tr.type === 'binaural' && tr.hrtf === 'sphere') trKids.push(el('p', { class: 'muted hint', text: t('tr.binauralHint') }));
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
  const listenKids = [row(t('listen.what'), select([['test', t('listen.test')], ['scene', t('listen.scene')]], () => p.mode, (v) => { p.mode = v; changed({ panels: true }); }))];
  if (p.mode === 'test') listenKids.push(row(t('listen.test'), select(TEST_TYPES.map((k) => [k, t(`test.${k}`)]), () => p.testType, (v) => { p.testType = v; changed(); })));
  else listenKids.push(row(t('listen.from'), num(() => p.t0, (v) => { p.t0 = Math.max(0, v); }, { step: 0.5, min: 0, unit: 's' })), row(t('listen.length'), num(() => p.length, (v) => { p.length = Math.min(20, Math.max(0.1, v)); }, { step: 0.5, min: 0.1, max: 20, unit: 's' })));
  const level = el('input', { type: 'range', min: -40, max: 40, step: 1 });
  level.value = p.levelDb;
  const levelText = el('span', { class: 'muted', text: `${p.levelDb} dB` });
  level.addEventListener('input', () => { p.levelDb = +level.value; levelText.textContent = `${p.levelDb} dB`; });
  level.addEventListener('change', () => playPreview());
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
  dom.fileAudio = el('input', { type: 'file', accept: '.wav,audio/*', multiple: true, hidden: true });
  dom.fileScene = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  dom.fileHrir = el('input', { type: 'file', accept: '.wav', multiple: true, hidden: true });
  dom.dirHrir = el('input', { type: 'file', webkitdirectory: true, hidden: true });
  for (const inp of [dom.fileHrir, dom.dirHrir]) inp.addEventListener('change', () => { const files = [...inp.files].filter((f) => /\.wav$/i.test(f.name)); inp.value = ''; if (files.length) importHrir(files); });
  dom.fileAudio.addEventListener('change', () => { importFiles([...dom.fileAudio.files]); dom.fileAudio.value = ''; });
  dom.fileScene.addEventListener('change', () => { importFiles([...dom.fileScene.files], { asked: true }); dom.fileScene.value = ''; });
  dom.veil = el('div', { class: 'veil', text: 'WAV · scene.json' });
  dom.header = el('header', { class: 'bar' });
  dom.monHead = el('div', { class: 'mon-head' });
  dom.lightBar = el('div', { class: 'mon-head light-bar' });
  dom.graphHead = el('div', { class: 'mon-head' });
  document.body.replaceChildren(dom.header, el('div', { class: 'layout' }, dom.panels, el('main', {}, dom.monHead, dom.lightBar, dom.top, dom.timeline, dom.graphHead, dom.graph)), dom.veil, dom.fileAudio, dom.fileScene, dom.fileHrir, dom.dirHrir);
}
function buildChrome() {
  const langBtn = (code, label) => button(label, () => { setLang(code); buildChrome(); buildPanels(); showStats(); }, getLang() === code ? 'seg on' : 'seg');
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
      el('span', { class: 'spacer' }), button(t('light.again'), () => monitor.setLight({})));
  }
  dom.graphHead.replaceChildren(...[
    el('span', { class: 'segs' }, seg(t('mon.ir'), g.mode === 'ir', () => monitor.setGraph('ir')), seg(t('mon.spectrum'), g.mode === 'spectrum', () => monitor.setGraph('spectrum'))),
    g.mode === 'ir' ? el('span', { class: 'segs' }, seg(t('mon.db'), g.scale === 'db', () => monitor.setGraph(null, 'db')), seg(t('mon.linear'), g.scale === 'lin', () => monitor.setGraph(null, 'lin'))) : null,
    g.mode === 'ir' && monitor ? button(monitor.frontPlaying() ? `■ ${t('ov.front')}` : `▶ ${t('ov.front')}`, () => { monitor.playFront(); buildChrome(); }) : null,
    el('span', { class: 'muted', text: `(${t('mon.selected')})` }), el('span', { class: 'spacer' }), dom.stats,
  ].filter(Boolean));
  updateDocState();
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
  monitor = createMonitor({
    top: dom.top, graph: dom.graph,
    getState: () => state,
    getTime: () => ({ t: state.time, test: state.preview.mode === 'test' }),
    onSelect(id) { if (state.selected !== id) { state.selected = id; buildPanels(); } },
    onMoveSource(id, x, y, z) { const s = state.scene.sources.find((v) => v.id === id); if (!s) return; s.position[0] = x; s.position[1] = y; s.position[2] = z; clampToShape(s.position); changed(); },
    onMoveListener(x, y, z) { const p = state.scene.listener.position; p[0] = x; p[1] = y; p[2] = z; clampToShape(p); changed(); },
    onYaw(deg) { state.scene.listener.yaw = deg; changed(); },
    onDragEnd() { settle(); },
    onViewChange() { buildChrome(); },
  });
  timeline = createTimeline({
    canvas: dom.timeline, colours: COLOURS,
    getState: () => state, getTime: () => state.time,
    onScrub(tt) { state.time = tt; timeline.draw(); monitor.drawTop(); },
    // in scene mode the preview starts where the playhead was let go / 장면 모드에서는 놓은 자리에서 미리듣기가 시작
    onCommit(tt) { state.time = tt; if (state.preview.mode === 'scene') { state.preview.t0 = Math.round(tt * 100) / 100; changed(); } else { timeline.draw(); monitor.drawTop(); } },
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
    if (e.code === 'Space' && !/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(document.activeElement?.tagName || '')) { e.preventDefault(); if (isPlaying()) stop(); else playPreview(); }
  }, true);
  let depth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; dom.veil.classList.add('on'); });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) dom.veil.classList.remove('on'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; dom.veil.classList.remove('on'); unlockAudio(); if (e.dataTransfer) droppedFiles(e.dataTransfer).then((files) => { if (files.length) importFiles(files); }); });
  // handle for the self-checks and for debugging in the console / 자기 점검과 콘솔 디버깅용 손잡이
  window.microphony = { state, changed, importFiles, importHrir, startRender, monitor };
}
