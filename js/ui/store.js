/**
 * Microphony — ui/store.js
 * A small key–value store in IndexedDB (database `microphony`, object store `kv`). Every call resolves, never throws:
 * when storage is blocked (private mode, quota, no IndexedDB) get gives null and put gives false.
 * IndexedDB의 작은 키–값 저장소. 호출은 실패해도 예외 없이 끝남: 저장소를 못 쓰면 get → null, put → false.
 *
 * Keys in use / 쓰는 키:
 *   hrir             the measured HRIR model (audio/hrir.js) / 측정 HRIR 모델
 *   autosave         the scene being edited (ui/autosave.js) / 편집 중인 장면
 *   autosave.files   audio of its file signals / 그 파일 신호들의 소리
 */

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const rq = indexedDB.open('microphony', 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
        rq.onerror = () => resolve(null);
        rq.onblocked = () => resolve(null);
        rq.onsuccess = () => resolve(rq.result);
      } catch { resolve(null); }
    });
  }
  return dbPromise;
}

function op(mode, fn) {
  return db().then((d) => new Promise((resolve) => {
    if (!d) { resolve(mode === 'readonly' ? null : false); return; }
    try {
      const tx = d.transaction('kv', mode);
      const rq = fn(tx.objectStore('kv'));
      if (mode === 'readonly') { rq.onsuccess = () => resolve(rq.result ?? null); rq.onerror = () => resolve(null); return; }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch { resolve(mode === 'readonly' ? null : false); }
  }));
}

export const kvGet = (key) => op('readonly', (s) => s.get(key));
export const kvPut = (key, value) => op('readwrite', (s) => s.put(value, key));
export const kvDelete = (key) => op('readwrite', (s) => s.delete(key));
