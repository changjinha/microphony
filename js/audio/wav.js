/**
 * Microphony — audio/wav.js
 * WAV reading (PCM 8/16/24/32-bit, float 32/64-bit, plain or WAVE_FORMAT_EXTENSIBLE) and 32-bit float writing.
 * The writer follows Flexatone's js/audio/wav-multichannel.js (copied, not imported).
 * WAV 읽기와 32비트 부동소수 쓰기. 쓰기 부분은 Flexatone의 wav-multichannel.js를 복사해 옴.
 */

// KSDATAFORMAT_SUBTYPE_IEEE_FLOAT {00000003-0000-0010-8000-00AA00389B71}
const SUBTYPE_FLOAT = [0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

/** Encode { channels: Float32Array[], sampleRate } as 32-bit float WAV. / 32비트 부동소수 WAV로 인코딩 */
export function encodeWavFloat({ channels, sampleRate }, { gain = 1 } = {}) {
  const numCh = channels.length;
  const frames = channels.reduce((m, c) => Math.max(m, c.length), 0);
  const blockAlign = numCh * 4;
  const dataBytes = frames * blockAlign;
  const ab = new ArrayBuffer(68 + dataBytes);
  const dv = new DataView(ab);
  const str = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
  str(0, 'RIFF');
  dv.setUint32(4, 60 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  dv.setUint32(16, 40, true);
  dv.setUint16(20, WAVE_FORMAT_EXTENSIBLE, true);
  dv.setUint16(22, numCh, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * blockAlign, true);
  dv.setUint16(32, blockAlign, true);
  dv.setUint16(34, 32, true);
  dv.setUint16(36, 22, true);
  dv.setUint16(38, 32, true);
  dv.setUint32(40, numCh === 2 ? 3 : numCh === 1 ? 4 : 0, true); // stereo: FL|FR, mono: FC / 스테레오 FL|FR, 모노 FC
  SUBTYPE_FLOAT.forEach((b, i) => dv.setUint8(44 + i, b));
  str(60, 'data');
  dv.setUint32(64, dataBytes, true);
  const f32 = new Float32Array(ab, 68, frames * numCh); // 68 is a multiple of 4 / 68은 4의 배수
  const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  if (littleEndian) {
    for (let c = 0; c < numCh; c++) {
      const src = channels[c];
      for (let i = 0, o = c; i < src.length; i++, o += numCh) { const v = src[i] * gain; f32[o] = Number.isFinite(v) ? v : 0; }
    }
  } else {
    let off = 68;
    for (let i = 0; i < frames; i++) for (let c = 0; c < numCh; c++) { dv.setFloat32(off, (channels[c][i] || 0) * gain, true); off += 4; }
  }
  return ab;
}

/** Decode a WAV file to { channels: Float32Array[], sampleRate }. Throws on formats it does not read. / WAV 디코딩 */
export function decodeWav(ab) {
  const dv = new DataView(ab);
  const tag = (off) => String.fromCharCode(dv.getUint8(off), dv.getUint8(off + 1), dv.getUint8(off + 2), dv.getUint8(off + 3));
  if (ab.byteLength < 12 || (tag(0) !== 'RIFF' && tag(0) !== 'RF64') || tag(8) !== 'WAVE') throw new Error('not a WAV file');
  let off = 12;
  let fmt = null;
  let data = null;
  while (off + 8 <= ab.byteLength) {
    const id = tag(off);
    const size = dv.getUint32(off + 4, true);
    if (id === 'fmt ') {
      fmt = { format: dv.getUint16(off + 8, true), channels: dv.getUint16(off + 10, true), sampleRate: dv.getUint32(off + 12, true), blockAlign: dv.getUint16(off + 20, true), bits: dv.getUint16(off + 22, true) };
      if (fmt.format === WAVE_FORMAT_EXTENSIBLE && size >= 40) fmt.format = dv.getUint16(off + 32, true);
    } else if (id === 'data') {
      data = { offset: off + 8, bytes: Math.min(size === 0xffffffff ? Infinity : size, ab.byteLength - off - 8) };
      break;
    }
    off += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('WAV file has no fmt or data chunk');
  const { format, channels: numCh, bits } = fmt;
  const bytes = bits / 8;
  if (!numCh || !(format === 1 || format === 3) || ![8, 16, 24, 32, 64].includes(bits)) throw new Error(`unsupported WAV encoding (format ${format}, ${bits}-bit)`);
  const blockAlign = fmt.blockAlign || numCh * bytes;
  const frames = Math.floor(data.bytes / blockAlign);
  const channels = Array.from({ length: numCh }, () => new Float32Array(frames));
  let p = data.offset;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numCh; c++) {
      let v;
      if (format === 3) v = bits === 64 ? dv.getFloat64(p, true) : dv.getFloat32(p, true);
      else if (bits === 8) v = (dv.getUint8(p) - 128) / 128;
      else if (bits === 16) v = dv.getInt16(p, true) / 32768;
      else if (bits === 24) v = ((dv.getInt8(p + 2) << 16) | (dv.getUint8(p + 1) << 8) | dv.getUint8(p)) / 8388608;
      else v = dv.getInt32(p, true) / 2147483648;
      channels[c][i] = v;
      p += bytes;
    }
    p += blockAlign - numCh * bytes;
  }
  return { channels, sampleRate: fmt.sampleRate };
}

/**
 * Band-limited resampling to `to` Hz (windowed sinc, cutoff at the lower Nyquist). Used when a dropped file is not 48 kHz.
 * 대역 제한 리샘플링. 놓은 파일이 48 kHz가 아닐 때 사용.
 */
export function resample(x, from, to) {
  if (from === to) return x;
  const ratio = from / to;
  const n = Math.floor(x.length / ratio);
  const out = new Float32Array(n);
  const cut = Math.min(1, to / from) * 0.95;
  const half = Math.ceil(16 / cut);
  for (let i = 0; i < n; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    let acc = 0;
    for (let j = i0 - half + 1; j <= i0 + half; j++) {
      if (j < 0 || j >= x.length) continue;
      const d = pos - j;
      const u = d / half;
      const w = 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u);
      const a = Math.PI * d * cut;
      acc += x[j] * (Math.abs(a) < 1e-9 ? 1 : Math.sin(a) / a) * w * cut;
    }
    out[i] = acc;
  }
  return out;
}
