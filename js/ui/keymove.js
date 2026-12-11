/**
 * Microphony — ui/keymove.js
 * Moving the selected source or listener with the arrow keys while a key is held.
 * 방향키를 누르고 있는 동안 선택한 음원·청자를 옮김.
 *
 *   ← → ↑ ↓            across the floor, relative to the view (ui/viewport.js `nudge`) / 바닥면에서, 보는 방향 기준
 *   ⌘ (Ctrl) + ↑ ↓     up and down; Page Up / Page Down do the same / 위아래. Page Up / Down도 같음
 *   Shift              a quarter of the speed / 속도의 1/4
 *
 * The position advances at `speed` metres per second, but it is handed over in steps: `rate` steps per second.
 * Every step redraws the picture and asks for a new preview, so the rate is what a heavy scene has to pay for.
 * `autoRate` picks it from the time one preview takes (send → answer): one step per preview, kept between
 * RATE_MIN and RATE_MAX. The distance covered does not depend on the rate (`makeStepper` keeps the remainder).
 * 위치는 초당 speed 미터로 나아가되 초당 rate 번의 단계로 전달됨. 단계마다 그림과 미리듣기를 새로 만들므로 무거운 장면일수록
 * 단계를 줄임. 자동은 미리듣기 한 번에 걸리는 시간에 맞춤. 간 거리는 단계 수와 무관.
 *
 * macOS does not deliver the keyup of another key while ⌘ is down. A key pressed with ⌘ therefore lives only as
 * long as its keydown events keep coming (the key repeat): a tap is a short push, and there is a pause between the
 * first push and the repeat. Page Up / Page Down (fn + ↑ ↓) have no such pause.
 * macOS는 ⌘를 누른 동안 다른 키의 keyup을 보내지 않음. 그래서 ⌘와 함께 누른 키는 keydown 반복이 오는 동안만 유효:
 * 첫 누름과 반복 사이에 잠깐 멈춤이 있음. Page Up / Down(fn + ↑ ↓)에는 그 멈춤이 없음.
 */

export const RATE_MIN = 10;
export const RATE_MAX = 60;
export const RATE_CHOICES = [60, 30, 20, 10, 5];
export const SPEED_DEFAULT = 1.5;
export const SLOW = 0.25;

/** Steps per second that one preview of `ms` milliseconds can follow. / 미리듣기 한 번이 ms 걸릴 때 따라갈 수 있는 초당 단계 수 */
export function autoRate(ms) {
  if (!(ms > 0)) return 30;
  return Math.round(Math.min(RATE_MAX, Math.max(RATE_MIN, 1000 / ms)));
}

/** Held keys → [right, forward, up], each −1 … 1; the floor part has length ≤ 1. / 눌린 키 → [오른쪽, 앞, 위] */
export function keyDirection(keys) {
  let r = 0, f = 0, u = 0;
  for (const [code, vertical] of keys) {
    if (code === 'ArrowLeft') r -= 1; else if (code === 'ArrowRight') r += 1;
    else if (code === 'PageUp') u += 1; else if (code === 'PageDown') u -= 1;
    else if (code === 'ArrowUp') { if (vertical) u += 1; else f += 1; } else if (code === 'ArrowDown') { if (vertical) u -= 1; else f -= 1; }
  }
  const n = Math.hypot(r, f);
  if (n > 1) { r /= n; f /= n; }
  return [r, f, Math.max(-1, Math.min(1, u))];
}

/**
 * Continuous motion handed over in steps. advance(dt, dir, speed, interval) returns the step that is due
 * ([right, forward, up] in metres) or null; flush() returns what is left.
 * 연속 운동을 단계로 전달. advance는 낼 단계(미터) 또는 null, flush는 남은 몫.
 */
export function makeStepper() {
  const pend = [0, 0, 0];
  let since = Infinity; // the first step goes out at once / 첫 단계는 바로
  const take = () => { const d = pend.slice(); pend[0] = pend[1] = pend[2] = 0; return d[0] || d[1] || d[2] ? d : null; };
  return {
    advance(dt, dir, speed, interval) {
      for (let k = 0; k < 3; k++) pend[k] += dir[k] * speed * dt;
      since += dt;
      if (since < interval - 0.004) return null; // 4 ms of slack: frames do not arrive on the dot / 프레임 간격의 흔들림만큼 여유
      since = 0;
      return take();
    },
    flush() { since = Infinity; return take(); },
  };
}

const CODES = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown']);

/**
 * getSettings() → { speed (m/s), rate (steps per second) };  nudge(right, forward, up) moves the selection;
 * onEnd() when the last key is let go.
 */
export function createKeyMove({ getSettings, nudge, onEnd }) {
  const held = new Map(); // code → { vertical, until (ms, Infinity = until keyup), last, gap }
  const stepper = makeStepper();
  let raf = 0, lastTick = 0, slow = false;

  const typing = () => {
    const a = document.activeElement, tag = a?.tagName || '';
    return tag === 'SELECT' || tag === 'TEXTAREA' || (tag === 'INPUT' && a.type !== 'checkbox');
  };
  function finish() {
    const d = stepper.flush();
    if (d) nudge(d[0], d[1], d[2]);
    onEnd?.();
  }
  function tick(now) {
    raf = 0;
    if (!held.size) { finish(); return; }
    const dt = Math.min(0.1, Math.max(0, (now - lastTick) / 1000));
    lastTick = now;
    const s = getSettings();
    const dir = keyDirection([...held].map(([code, k]) => [code, k.vertical]));
    const d = stepper.advance(dt, dir, s.speed * (slow ? SLOW : 1), 1 / s.rate);
    if (d) nudge(d[0], d[1], d[2]);
    // a key counts for the frame it was let go in, so even the shortest tap moves / 뗀 프레임까지는 셈에 넣어, 짧게 쳐도 움직임
    for (const [code, k] of held) { k.ticks++; if (now >= k.until) held.delete(code); }
    raf = requestAnimationFrame(tick);
  }
  function clear() {
    if (!held.size) return;
    held.clear();
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    finish();
  }

  window.addEventListener('keydown', (e) => {
    slow = e.shiftKey;
    // ⌘ / Ctrl going down or up changes what ↑ ↓ mean, and under ⌘ a keyup may be lost: start again / 의미가 바뀌므로 새로 시작
    if (e.key === 'Meta' || e.key === 'Control') { clear(); return; }
    if (!CODES.has(e.code) || e.altKey || typing()) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) return; // browser history / 브라우저의 뒤로·앞으로
    e.preventDefault();
    const now = performance.now();
    const k = held.get(e.code) || { last: 0, gap: 0, ticks: 0 };
    if (e.repeat && k.wasRepeat) k.gap = now - k.last;
    k.wasRepeat = e.repeat; k.last = now; k.vertical = mod;
    k.until = e.metaKey ? now + (k.gap ? Math.min(600, Math.max(120, 1.6 * k.gap)) : 160) : Infinity;
    held.set(e.code, k);
    if (!raf) { lastTick = now; raf = requestAnimationFrame(tick); }
  });
  window.addEventListener('keyup', (e) => {
    slow = e.shiftKey;
    if (e.key === 'Meta' || e.key === 'Control') { clear(); return; }
    const k = held.get(e.code);
    if (k && !k.ticks) k.until = 0; // let go before its first frame: it still gets that frame / 첫 프레임 전에 뗀 키도 그 프레임은 받음
    else held.delete(e.code);
  });
  window.addEventListener('blur', clear);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });

  return { active: () => held.size > 0 };
}
