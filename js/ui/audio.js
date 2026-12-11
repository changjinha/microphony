/**
 * Microphony — ui/audio.js
 * Playback of rendered buffers through Web Audio, into the output stage (ui/outputbus.js).
 * 렌더된 버퍼를 Web Audio로 재생 — 출력 단계(ui/outputbus.js)로.
 */

import { attachOutputBus } from './outputbus.js';

let ctx = null;
let current = null;

export function audioContext() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
    attachOutputBus(ctx); // every sound goes through the output stage (ui/outputbus.js) / 모든 소리는 출력 단계를 거침
  }
  return ctx;
}

/** Browsers start audio only after a user gesture; call this from pointer and key handlers. / 사용자 동작 뒤에만 소리가 시작됨 */
export function unlockAudio() {
  const c = audioContext();
  if (c.state === 'suspended') c.resume().catch(() => {});
}

export function stop() {
  const me = current;
  if (!me) return;
  current = null; me.pending = false;
  for (const src of me.srcs) { try { src.stop(); } catch { /* already stopped / 이미 멈춤 */ } }
}

/** The playing sound ends once its last buffer has played and no more is coming. / 마지막 버퍼가 끝나고 더 올 것이 없으면 끝 */
function maybeEnd(me) {
  if (me.srcs.size || me.pending || me.ended) return;
  me.ended = true;
  if (current === me) current = null;
  if (me.onEnded) me.onEnded();
}
/** Start one buffer of a playing sound at context time `when` (already past: start now, that much into it). / 버퍼 하나를 when에 시작 */
function schedule(me, buf, when) {
  const c = ctx;
  const now = c.currentTime;
  let skip = 0;
  if (when < now) { skip = now - when; when = now; if (skip >= buf.duration) return; }
  const src = c.createBufferSource();
  src.buffer = buf;
  src.connect(me.gain);
  me.srcs.add(src);
  src.onended = () => { me.srcs.delete(src); maybeEnd(me); };
  src.start(when, skip);
}
const toBuffer = (channels, sampleRate) => {
  const buf = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
  channels.forEach((ch, i) => buf.copyToChannel(ch, i));
  return buf;
};

/**
 * Play [L, R] Float32Arrays. `levelDb` scales; `autoLevel` first brings a peak above 0.9 down to 0.9.
 * `offset` (seconds) starts inside the buffer. `crossfade` (seconds) > 0 fades what is playing into the new buffer
 * instead of cutting it: with the same offset, a re-rendered buffer takes over where the old one was.
 * `more` = more buffers will follow through append(); the sound then lasts until finish() and its last buffer.
 * `tag` names what is playing (playingTag()). Returns the gain applied on top of the level, in dB (0 when none).
 * [L, R]을 재생. offset은 버퍼 안의 시작점, crossfade > 0이면 재생 중인 소리를 끊지 않고 새 버퍼로 넘김.
 * more면 append()로 버퍼가 이어 붙음 (finish()까지). 적용된 자동 감쇠(dB)를 돌려줌.
 */
export function play(channels, sampleRate, { levelDb = 0, autoLevel = true, onEnded, offset = 0, crossfade = 0, more = false, tag = null } = {}) {
  const c = audioContext();
  const now = c.currentTime;
  const old = crossfade > 0 && channels?.[0]?.length ? current : null;
  if (old) {
    current = null; old.pending = false;
    const g = old.gain.gain;
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + crossfade);
    for (const src of old.srcs) { try { src.stop(now + crossfade + 0.01); } catch { /* already stopped / 이미 멈춤 */ } }
  } else stop();
  if (!channels?.[0]?.length) return 0;
  const buf = toBuffer(channels, sampleRate);
  let peak = 0;
  for (const ch of channels) for (let i = 0; i < ch.length; i++) { const v = Math.abs(ch[i]); if (v > peak) peak = v; }
  const level = Math.pow(10, levelDb / 20);
  let auto = 1;
  if (autoLevel && peak * level > 0.9) auto = 0.9 / (peak * level);
  const gain = c.createGain();
  const value = Number.isFinite(level * auto) ? level * auto : 0;
  if (old) { gain.gain.setValueAtTime(0, now); gain.gain.linearRampToValueAtTime(value, now + crossfade); } else gain.gain.value = value;
  gain.connect(attachOutputBus(c));
  // on the sample grid (currentTime moves in whole render quanta), so appended buffers line up sample for sample
  // 표본 격자 위에 둠: 이어 붙는 버퍼가 표본 단위로 맞음
  const at = Math.round(Math.min(Math.max(0, offset), more ? Infinity : Math.max(0, buf.duration - 0.001)) * sampleRate) / sampleRate;
  const me = { gain, srcs: new Set(), t0: now - at, sampleRate, pending: more, ended: false, onEnded, tag };
  current = me;
  schedule(me, buf, me.t0);
  return 20 * Math.log10(auto);
}

/** Add a buffer to the playing sound, starting `offsetSamples` after its sample 0 (overlap-adds with what is there). / 재생 중인 소리에 버퍼를 더함 */
export function append(channels, offsetSamples, { last = false } = {}) {
  const me = current;
  if (!me || !channels?.[0]?.length) { if (me && last) finish(); return; }
  schedule(me, toBuffer(channels, me.sampleRate), me.t0 + offsetSamples / me.sampleRate);
  if (last) finish();
}
/** No more buffers will come for the playing sound. / 더 올 버퍼가 없음 */
export function finish() {
  const me = current;
  if (!me) return;
  me.pending = false;
  maybeEnd(me);
}
/** The tag given to play() for the sound now playing, or null. / 재생 중인 소리의 이름표 */
export const playingTag = () => current?.tag ?? null;

export const isPlaying = () => !!current;
/** Seconds since the playing buffer started, or null. / 재생 중인 버퍼가 시작된 뒤의 시간 */
export const playPosition = () => (current && ctx ? Math.max(0, ctx.currentTime - current.t0) : null);
