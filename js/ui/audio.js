/**
 * Microphony — ui/audio.js
 * Playback of rendered buffers through Web Audio.
 * 렌더된 버퍼를 Web Audio로 재생.
 */

let ctx = null;
let current = null;

export function audioContext() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
  return ctx;
}

/** Browsers start audio only after a user gesture; call this from pointer and key handlers. / 사용자 동작 뒤에만 소리가 시작됨 */
export function unlockAudio() {
  const c = audioContext();
  if (c.state === 'suspended') c.resume().catch(() => {});
}

export function stop() {
  if (current) { try { current.src.stop(); } catch { /* already stopped / 이미 멈춤 */ } current = null; }
}

/**
 * Play [L, R] Float32Arrays. `levelDb` scales; `autoLevel` first brings a peak above 0.9 down to 0.9.
 * Returns the gain that was applied on top of the level, in dB (0 when nothing was changed).
 * [L, R]을 재생. 적용된 자동 감쇠(dB)를 돌려줌.
 */
export function play(channels, sampleRate, { levelDb = 0, autoLevel = true, onEnded } = {}) {
  stop();
  const c = audioContext();
  if (!channels?.[0]?.length) return 0;
  const buf = c.createBuffer(channels.length, channels[0].length, sampleRate);
  channels.forEach((ch, i) => buf.copyToChannel(ch, i));
  let peak = 0;
  for (const ch of channels) for (let i = 0; i < ch.length; i++) { const v = Math.abs(ch[i]); if (v > peak) peak = v; }
  const level = Math.pow(10, levelDb / 20);
  let auto = 1;
  if (autoLevel && peak * level > 0.9) auto = 0.9 / (peak * level);
  const src = c.createBufferSource();
  src.buffer = buf;
  const gain = c.createGain();
  gain.gain.value = Number.isFinite(level * auto) ? level * auto : 0;
  src.connect(gain).connect(c.destination);
  const me = { src, t0: c.currentTime };
  src.onended = () => { if (current === me) current = null; if (onEnded) onEnded(); };
  current = me;
  src.start();
  return 20 * Math.log10(auto);
}

export const isPlaying = () => !!current;
/** Seconds since the playing buffer started, or null. / 재생 중인 버퍼가 시작된 뒤의 시간 */
export const playPosition = () => (current && ctx ? Math.max(0, ctx.currentTime - current.t0) : null);
