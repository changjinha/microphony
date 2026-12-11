/**
 * Microphony — engine/translate.js
 * Translation: the listener's sensation → two human ears. Two steps, kept apart:
 *   1) every path arrives with a direction in the listener's 3-D frame (engine/listener.js);
 *   2) a translation maps that direction to delays and weights on a few output buses, and turns the buses into channels.
 * 번역: 청자의 감각 → 사람의 두 귀. 방향 분포로 줄이는 단계와 재생 형식으로 내는 단계를 분리.
 *
 * Common form (what the path engine consumes) / 공통 형식:
 *   groups G, `per` buses per group. project(dx, dy, dz, W, D) writes, for each group g, an extra delay D[g] (samples)
 *   and the weights W[g·per … g·per + per − 1] of its buses. finalize(buses) → [left, right]. `latency` whole samples
 *   are trimmed after.
 *
 *   stereo    G = 1. Equal-power pan by the lateral component of the direction. Buses are the channels.
 *   binaural  G = 2 (one per ear). Rigid-sphere head model: Woodworth arrival-time difference plus the Brown–Duda
 *             head-shadow filter H(s) = (α·s + β)/(s + β) = α + (1 − α)·β/(s + β), β = 2c/a. Per ear the two buses are
 *             "as is" (weight α) and "through the one-pole low-pass β/(s+β)" (weight 1 − α), so the filter is exact for
 *             every direction without a table. It is a model, not a measured HRTF: left/right and distance cues are
 *             there, front/back and elevation cues are not.
 *             Which medium the head is in (translation.head):
 *               'air'     (default) a human head in air (c = 343 m/s, a = 8.75 cm) whatever the world's medium is:
 *                         a listener who hears that medium the way we hear air. Translation belongs to the human side.
 *               'medium'  the same head put into the world's medium: c is the world's speed of sound. A rigid sphere's
 *                         response depends on frequency only through ω·a/c, so this is exact for the model — in water
 *                         (c × 4.3) the time difference shrinks 4.3 times and the head's shadow starts 4.3 times higher.
 *                         What it leaves out: under water a real head is not rigid (flesh is nearly water) and the
 *                         sound reaches the inner ear through the skull, so real direction cues are weaker still and
 *                         sensitivity drops. Sphere model only; a measured HRIR set stays as it was measured, in air.
 *             머리가 놓인 매질: 'air' = 언제나 공기 속 사람 머리 (그 매질을 우리가 공기를 듣듯 듣는 청자),
 *             'medium' = 같은 머리를 세계의 매질에 넣음 (단단한 구 모델로는 정확; 실제 물속에서는 골전도 때문에 단서가 더 약함).
 *   measured  G = 2, per = Q. A measured HRIR set reduced to an onset delay per ear plus Q principal components
 *             (audio/hrir.js). The buses are the components; finalize convolves each with its component.
 *             측정된 HRIR 세트: 귀마다 시작 지연 + 주성분 Q개. 버스가 곧 성분.
 */

import { convolveMulti } from '../dsp/fft.js';

const HEAD_RADIUS = 0.0875;
const HEAD_C = 343;

function frame(yawDeg) {
  const y = (yawDeg * Math.PI) / 180;
  return { rx: Math.cos(y), ry: -Math.sin(y) }; // unit vector to the listener's right / 청자의 오른쪽 단위 벡터
}

function measured(model, rx, ry) {
  const { Q, table, azN, elN, step, width, basis } = model;
  return {
    type: 'measured', channels: 2, groups: 2, per: Q, buses: 2 * Q, latency: model.latency,
    project(dx, dy, dz, W, D) {
      const right = dx * rx + dy * ry;
      const front = -dx * ry + dy * rx; // front = (sin yaw, cos yaw) = (−ry, rx) / 정면 벡터
      const len = Math.hypot(right, front, dz);
      let ia = 60, ie = 30; // straight ahead when the direction lies entirely along the extra dimensions / 방향이 추가 차원에만 있으면 정면
      if (len > 1e-9) {
        ia = Math.round((Math.atan2(right, front) * 180 / Math.PI + 180) / step) % azN;
        ie = Math.min(elN - 1, Math.max(0, Math.round((Math.asin(Math.max(-1, Math.min(1, dz / len))) * 180 / Math.PI + 90) / step)));
      }
      const o = (ie * azN + ia) * width;
      for (let k = 0; k < 2 * Q; k++) W[k] = table[o + k];
      D[0] = table[o + 2 * Q]; D[1] = table[o + 2 * Q + 1];
    },
    finalize(b) {
      const out = [null, null];
      for (let ear = 0; ear < 2; ear++) {
        const acc = new Float32Array(b[0].length + model.length - 1);
        for (let q = 0; q < Q; q++) { const y = convolveMulti(b[ear * Q + q], [basis[q]])[0]; for (let i = 0; i < y.length; i++) acc[i] += y[i]; }
        out[ear] = acc;
      }
      return out;
    },
  };
}

/** @param resources  { hrir: model from audio/hrir.js } — needed when translation.hrtf is 'measured'. */
export function makeTranslation(scene, sampleRate, resources = {}) {
  const { rx, ry } = frame(scene.listener.yaw);
  if (scene.translation.type === 'binaural' && scene.translation.hrtf === 'measured') {
    if (!resources.hrir) throw new Error('no HRIR set is loaded');
    if (resources.hrir.sampleRate !== sampleRate) throw new Error('the HRIR model was built for another sample rate');
    return measured(resources.hrir, rx, ry);
  }
  if (scene.translation.type === 'binaural') {
    const headC = scene.translation.head === 'medium' ? scene.world.medium.soundSpeed : HEAD_C;
    const tau = (HEAD_RADIUS / headC) * sampleRate; // a/c in samples / 표본 단위의 a/c
    const latency = Math.ceil(tau);
    const ear = (cosTheta, W, D, g) => {
      // cosTheta: cosine of the angle between the arrival direction and this ear / 도착 방향과 이 귀 사이 각의 코사인
      const theta = Math.acos(cosTheta);
      D[g] = latency + (theta <= Math.PI / 2 ? -tau * cosTheta : tau * (theta - Math.PI / 2));
      const alpha = 1.05 + 0.95 * Math.cos(theta * 1.2); // α_min = 0.1 at θ = 150° / θ = 150°에서 α 최소 0.1
      W[2 * g] = alpha; W[2 * g + 1] = 1 - alpha;
    };
    const beta = (2 * headC) / HEAD_RADIUS;
    const k = 2 * sampleRate;
    const b0 = beta / (k + beta);
    const a1 = (beta - k) / (k + beta);
    const lowpass = (x) => { // bilinear one-pole β/(s+β) / 쌍선형 1극 저역 통과
      const y = new Float32Array(x.length);
      let x1 = 0, y1 = 0;
      for (let i = 0; i < x.length; i++) { const v = b0 * (x[i] + x1) - a1 * y1; x1 = x[i]; y1 = v; y[i] = v; }
      return y;
    };
    return {
      type: 'binaural', channels: 2, groups: 2, per: 2, buses: 4, latency,
      project(dx, dy, dz, W, D) {
        const s = Math.min(1, Math.max(-1, dx * rx + dy * ry));
        ear(-s, W, D, 0);
        ear(s, W, D, 1);
      },
      finalize(b) {
        const out = [lowpass(b[1]), lowpass(b[3])];
        for (let i = 0; i < out[0].length; i++) { out[0][i] += b[0][i]; out[1][i] += b[2][i]; }
        return out;
      },
    };
  }
  return {
    type: 'stereo', channels: 2, groups: 1, per: 2, buses: 2, latency: 0,
    project(dx, dy, dz, W, D) {
      const s = Math.min(1, Math.max(-1, dx * rx + dy * ry));
      const a = ((s + 1) * Math.PI) / 4;
      D[0] = 0; W[0] = Math.cos(a); W[1] = Math.sin(a);
    },
    finalize: (b) => b,
  };
}
