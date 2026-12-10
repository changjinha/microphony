/**
 * Microphony — ui/autosave.js
 * Keeps the scene being edited in the browser, so a reload or a closed tab brings the work back.
 * 편집 중인 장면을 브라우저에 보관해, 새로고침하거나 탭을 닫아도 작업이 돌아오게 함.
 *
 *  - The record is { scene (JSON string), demo, selected, baseline, savedAt }. `baseline` is the scene as of the last
 *    file Save / Load / New, so "changes that exist only in the browser" survive a reload too.
 *    기록 = 장면 JSON, 데모 여부, 선택, 기준선(마지막 파일 저장·불러오기·새 장면 시점), 저장 시각.
 *  - Primary copy in IndexedDB (ui/store.js, key `autosave`), written 0.8 s after the last change. On `pagehide` the same
 *    record is also written synchronously to localStorage (`microphony.autosave.unload`), because an IndexedDB write may
 *    not finish while the page goes away. Restore takes whichever copy is newer.
 *    기본 저장은 IndexedDB(마지막 변경 0.8초 뒤). 페이지를 떠날 때 localStorage에도 동기로 기록하고, 복원 시 더 최신 쪽을 씀.
 *  - The audio of file signals is stored apart (`autosave.files`), only when the set of files changes, and only up to
 *    FILES_CAP bytes in all; above that the scene is kept and the audio is not (filesKept() → false).
 *    파일 신호의 소리는 따로, 파일 구성이 바뀔 때만, 합계 FILES_CAP 바이트까지만 저장.
 *  - Nothing is written before restore() has finished, so the default scene made at start-up never overwrites the
 *    stored work. Open the app with `?new` to skip the restore once.
 *    복원이 끝나기 전에는 저장하지 않음. `?new`로 열면 복원을 한 번 건너뜀.
 *  - Storage that fails (private mode, quota) turns `ok()` false; the app then warns before the page is left.
 *    저장소가 실패하면 ok() = false, 앱은 페이지를 떠나기 전에 경고함.
 */

import { kvGet, kvPut } from './store.js';

const LS_KEY = 'microphony.autosave.unload';
const DEBOUNCE_MS = 800;
export const FILES_CAP = 512 * 1024 * 1024;

/**
 * @param {object} o
 * @param {() => object} o.record   the record to store, without savedAt / 저장할 기록
 * @param {() => Map<string, {channels: Float32Array[]}>} o.files  audio of the file signals the scene uses / 장면이 쓰는 파일 소리
 */
export function createAutosave({ record, files }) {
  let ready = false;
  let timer = 0;
  let ok = true;
  let filesKept = true;
  let filesKey = null;

  async function save() {
    timer = 0;
    if (!ready) return;
    ok = await kvPut('autosave', { ...record(), savedAt: Date.now() });
    const map = files();
    const key = [...map.keys()].sort().join('|');
    if (key === filesKey) return;
    let bytes = 0;
    for (const d of map.values()) for (const c of d.channels) bytes += c.byteLength;
    if (bytes > FILES_CAP) { filesKept = false; filesKey = key; return; }
    const obj = {};
    for (const [id, d] of map) obj[id] = d.channels;
    filesKept = await kvPut('autosave.files', obj);
    if (filesKept) filesKey = key;
  }

  return {
    /** The stored work, or null (nothing stored, `?new`, storage blocked). Allows saving afterwards. / 저장된 작업 */
    async restore({ skip = false } = {}) {
      try {
        if (skip) return null;
        const idb = await kvGet('autosave');
        let ls = null;
        try { ls = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch { ls = null; }
        const rec = [idb, ls].filter((r) => r && typeof r.scene === 'string').sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0] || null;
        if (!rec) return null;
        const stored = (await kvGet('autosave.files')) || {};
        const audio = new Map();
        for (const [id, channels] of Object.entries(stored)) if (Array.isArray(channels) && channels.every((c) => c instanceof Float32Array)) audio.set(id, { channels });
        filesKey = [...audio.keys()].sort().join('|');
        return { ...rec, audio };
      } finally { ready = true; }
    },
    /** Something changed: save a moment later. / 변경됨: 잠시 뒤 저장 */
    touch() {
      if (!ready) return;
      clearTimeout(timer);
      timer = setTimeout(save, DEBOUNCE_MS);
    },
    /** Synchronous last copy for pagehide. / 페이지를 떠날 때의 동기 저장 */
    flushSync() {
      if (!ready) return;
      try { localStorage.setItem(LS_KEY, JSON.stringify({ ...record(), savedAt: Date.now() })); } catch { ok = false; }
      if (timer) { clearTimeout(timer); save(); }
    },
    ok: () => ok,
    filesKept: () => filesKept,
  };
}
