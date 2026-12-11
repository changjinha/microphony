/**
 * Microphony — ui/transport.js
 * Playing the timeline: the playhead runs in real time from where it is to the end of the scene, and whatever shows
 * the scene at the playhead (viewport, timeline, panels, envelope strips) follows it. Nothing is rendered for this:
 * with a full render of the scene as it is now (`getSound`), that sound plays along and drives the playhead; without
 * one the picture runs alone. A preview that takes the speakers ends it.
 * 타임라인 재생: 재생 머리가 실제 속도로 끝까지 흐르고, 재생 머리 시각을 보여 주는 모든 것이 따라감. 이를 위해 렌더하지 않음.
 * 지금 장면의 전체 렌더가 있으면 그 소리가 함께 나며 재생 머리를 이끌고, 없으면 그림만 흐름.
 *
 * The render runs on the listener's clock and the timeline on emission time: with the sound, the playhead is the
 * listener's time, which is the emission time of a sound that arrives at once (and a few to some hundred milliseconds
 * after the emission of what is heard at that moment).
 * 렌더는 청자의 시계, 타임라인은 방출 시각: 소리와 함께일 때 재생 머리는 청자 시각 (들리는 소리는 그보다 조금 앞서 방출된 것).
 */

import { play, playingTag, playPosition, stop, unlockAudio } from './audio.js';

const TAG = 'timeline';

/**
 * @param getSpan   () → seconds the timeline runs to
 * @param getTime   () → the playhead
 * @param setTime   (t) → move the playhead and redraw what follows it
 * @param getSound  () → { channels, sampleRate } of a render of the scene as it is now, or null
 * @param getLevels () → { levelDb, autoLevel } as the preview plays
 * @param onState   () → the transport started or stopped (redraw its controls)
 */
export function createTransport({ getSpan, getTime, setTime, getSound, getLevels, onState }) {
  let mode = null; // null | 'view' (picture only) | 'sound' (with a render) / 그림만 | 렌더와 함께
  let raf = 0, wall0 = 0, from = 0;

  function tick() {
    raf = 0;
    if (!mode) return;
    let t;
    if (mode === 'sound') {
      if (playingTag() !== TAG) { end(); return; } // the render ended, or a preview took over / 끝났거나 미리듣기가 넘겨받음
      t = playPosition();
    } else {
      if (playingTag() != null) { end(); return; } // a preview plays: it moves the playhead now / 미리듣기가 재생 머리를 가져감
      t = from + (performance.now() - wall0) / 1000;
    }
    const span = getSpan();
    if (t >= span) { setTime(span); end(); return; }
    setTime(t);
    raf = requestAnimationFrame(tick);
  }

  function start() {
    unlockAudio();
    const span = getSpan();
    from = getTime();
    if (!(from < span - 0.05)) from = 0; // at the end: from the start again / 끝에 있으면 처음부터
    const sound = getSound();
    if (sound) {
      play(sound.channels, sound.sampleRate, { ...getLevels(), offset: from, tag: TAG });
      mode = 'sound';
    } else {
      stop();
      mode = 'view';
      wall0 = performance.now();
    }
    setTime(from);
    onState();
    if (!raf) raf = requestAnimationFrame(tick);
  }

  function end() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    const was = mode;
    mode = null;
    if (was === 'sound' && playingTag() === TAG) stop();
    if (was) onState();
  }

  return {
    start,
    pause: end,
    toggle() { if (mode) end(); else start(); },
    playing: () => !!mode,
    mode: () => mode,
  };
}
