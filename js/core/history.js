/**
 * Microphony — core/history.js
 * Undo / redo as a list of whole-scene snapshots. Pure data (no DOM): the app decides when a change is finished and
 * hands over an entry; this module only keeps the order.
 * 실행 취소 / 다시 실행: 장면 전체 스냅숏의 목록. 순수 데이터. 변경이 끝난 시점은 앱이 정하고, 여기서는 순서만 관리.
 *
 * An entry is { key, ... }: `key` is the scene as a JSON string (two entries with the same key are the same state);
 * anything else (selection, file ids) rides along untouched.
 * 항목 = { key, ... }: key는 장면의 JSON 문자열(같으면 같은 상태). 나머지는 그대로 실려 다님.
 *
 *   reset(entry)   start over from this state (New, Load, restore) / 이 상태에서 새로 시작
 *   commit(entry)  the state after a finished change; ignored when the key is unchanged; clears redo / 변경 확정
 *   rebase(entry)  replace the current state without a step (e.g. after re-normalising) / 단계 없이 현재 상태 교체
 *   undo(), redo() return the entry to show, or null / 보여 줄 항목 또는 null
 */

export function createHistory({ limit = 200 } = {}) {
  let current = null;
  const back = [];
  const ahead = [];
  return {
    reset(entry) { current = entry; back.length = 0; ahead.length = 0; },
    commit(entry) {
      if (!current) { current = entry; return false; }
      if (entry.key === current.key) { current = { ...current, ...entry }; return false; }
      back.push(current);
      if (back.length > limit) back.splice(0, back.length - limit);
      ahead.length = 0;
      current = entry;
      return true;
    },
    rebase(entry) { current = entry; },
    undo() {
      if (!back.length) return null;
      ahead.push(current);
      current = back.pop();
      return current;
    },
    redo() {
      if (!ahead.length) return null;
      back.push(current);
      current = ahead.pop();
      return current;
    },
    canUndo: () => back.length > 0,
    canRedo: () => ahead.length > 0,
    current: () => current,
    /** Every entry kept, oldest first (to know which audio is still needed). / 보관 중인 모든 항목 */
    entries: () => [...back, ...(current ? [current] : []), ...ahead.slice().reverse()],
  };
}
