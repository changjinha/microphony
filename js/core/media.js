/**
 * Microphony — core/media.js
 * What the sound travels through, and what the walls are made of. Pure data (no DOM).
 * 소리가 지나가는 매질과 벽의 재질. 순수 데이터.
 *
 * A medium is three things for the engine: the speed of sound c (m/s), the density ρ (kg/m³) and the loss per metre
 * in a few frequency bands (dB/m). c sets every delay; the loss sets the colour over distance; ρ·c is the
 * characteristic impedance Z, which decides how much of the sound a wall sends back.
 * 매질 = 음속 c, 밀도 ρ, 대역별 거리당 손실. Z = ρ·c (특성 임피던스)가 벽의 반사를 정함.
 *
 * Media / 매질 (20 °C, 1 atm unless said otherwise)
 *   air      343 m/s, 1.204 kg/m³. Loss: approximate ISO 9613-1 values at 50 % relative humidity.
 *   water    fresh water, 1481 m/s, 998 kg/m³. Loss: the classical α = 25·10⁻¹⁵·f² Np/m (viscosity; no relaxation
 *            in fresh water at audio frequencies).
 *   sea      sea water of 35 ‰, 1521 m/s, 1025 kg/m³. Loss: Thorp's formula, which was fitted to the deep ocean
 *            near 4 °C — it is used here as it stands.
 *   helium   1007 m/s, 0.166 kg/m³. Loss: the classical viscous + thermal value (a monatomic gas has nothing else).
 *   sf6      sulphur hexafluoride, 135 m/s, 6.07 kg/m³. Loss: the classical value ONLY. Real SF₆ also loses sound
 *            to molecular vibration, which is not in the number: the true loss is higher. Not verified against data.
 *
 * What a medium does NOT do: it does not change the pitch of a sound that passes through it (the frequency stays,
 * the wavelength changes). A voice in helium is higher because the mouth's resonances are — that is the source.
 * 매질은 지나가는 소리의 음높이를 바꾸지 않음 (주파수는 그대로, 파장이 바뀜). 헬륨 목소리는 음원 쪽의 일.
 *
 * Wall materials / 벽 재질
 *   A wall of a material is treated as a half-space of fluid with that material's ρ and (longitudinal) c, met head on:
 *       R = (Z_wall − Z_medium) / (Z_wall + Z_medium)                (pressure, normal incidence)
 *   Right: the sign (a lighter wall — air seen from water — inverts the sound: R → −1), the loss into walls that are
 *   not much stiffer than the medium (concrete under water keeps only 70 %), and R = 0 for a wall of the medium itself.
 *   Not in it: the change of R with the angle of arrival (and total reflection beyond the critical angle), shear waves
 *   in solids, walls of finite thickness (a pane of glass in air moves as a whole and lets low notes through), and
 *   the sound that goes on into the wall — the wall still blocks what is behind it. Values are nominal.
 *   벽 = 그 재질의 반무한 유체로 보고 수직 입사 계수를 씀. 맞는 것: 부호, 임피던스가 비슷한 벽으로 빠지는 손실.
 *   없는 것: 입사각에 따른 변화(전반사), 고체의 횡파, 벽 두께, 벽 속으로 들어간 소리 (벽 뒤는 여전히 가려짐).
 */

const BANDS = [250, 1000, 4000, 16000];
const NP_TO_DB = 20 / Math.LN10;

/** Fresh water: classical absorption, dB per metre at f Hz. / 민물의 고전 흡수 */
export const freshWaterAbsorption = (f) => NP_TO_DB * 25e-15 * f * f;
/** Sea water: Thorp's formula (dB/km with f in kHz), returned in dB per metre. / 바닷물: 소프의 식 */
export function thorpAbsorption(f) {
  const k2 = (f / 1000) ** 2;
  return ((0.11 * k2) / (1 + k2) + (44 * k2) / (4100 + k2) + 2.75e-4 * k2 + 0.003) / 1000;
}
/** A gas with viscosity μ and heat conduction κ only: α = 2π²f²/(ρc³)·(4μ/3 + (γ − 1)κ/c_p), dB per metre. / 점성과 열전도만 있는 기체 */
export const classicalAbsorption = (f, { density, soundSpeed, viscosity, conductivity, gamma, cp }) =>
  NP_TO_DB * ((2 * Math.PI * Math.PI * f * f) / (density * soundSpeed ** 3)) * ((4 / 3) * viscosity + ((gamma - 1) * conductivity) / cp);

const HELIUM = { density: 0.1664, soundSpeed: 1007, viscosity: 1.96e-5, conductivity: 0.1513, gamma: 5 / 3, cp: 5193 };
const SF6 = { density: 6.07, soundSpeed: 135, viscosity: 1.53e-5, conductivity: 0.013, gamma: 1.094, cp: 665 };
const table = (fn) => ({ freqs: [...BANDS], dBPerMeter: BANDS.map((f) => +fn(f).toPrecision(4)) });

export const MEDIA = {
  air: { soundSpeed: 343, density: 1.204, absorption: { freqs: [...BANDS], dBPerMeter: [0.0013, 0.0047, 0.029, 0.2] } },
  water: { soundSpeed: 1481, density: 998, absorption: table(freshWaterAbsorption) },
  sea: { soundSpeed: 1521, density: 1025, absorption: table(thorpAbsorption) },
  helium: { soundSpeed: HELIUM.soundSpeed, density: HELIUM.density, absorption: table((f) => classicalAbsorption(f, HELIUM)) },
  sf6: { soundSpeed: SF6.soundSpeed, density: SF6.density, absorption: table((f) => classicalAbsorption(f, SF6)) },
};
export const MEDIUM_KEYS = Object.keys(MEDIA);

/** The preset a medium equals (speed, density and loss table), or 'custom'. / 매질이 어느 사전 설정과 같은가 */
export function mediumPresetOf(medium) {
  const same = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
  for (const key of MEDIUM_KEYS) {
    const m = MEDIA[key], a = medium.absorption;
    if (!same(medium.soundSpeed, m.soundSpeed) || !same(medium.density, m.density)) continue;
    if (a?.freqs?.length !== m.absorption.freqs.length) continue;
    if (m.absorption.freqs.every((f, i) => same(a.freqs[i], f) && same(a.dBPerMeter[i], m.absorption.dBPerMeter[i]))) return key;
  }
  return 'custom';
}
/** Put a preset's speed, density and loss table into a medium (the field and the low cut stay). / 사전 설정 값을 매질에 넣음 */
export function applyMediumPreset(medium, key) {
  const m = MEDIA[key];
  if (!m) return medium;
  medium.soundSpeed = m.soundSpeed; medium.density = m.density; medium.absorption = structuredClone(m.absorption); medium.preset = key;
  return medium;
}

// density kg/m³, speed of the longitudinal wave m/s; nominal values / 밀도와 종파 속도, 대표값
export const MATERIALS = {
  air: { density: 1.204, soundSpeed: 343 },
  water: { density: 998, soundSpeed: 1481 },
  ice: { density: 917, soundSpeed: 3800 },
  sand: { density: 1900, soundSpeed: 1650 }, // a sandy sea or lake bed, soaked / 물에 잠긴 모래 바닥
  concrete: { density: 2400, soundSpeed: 3400 },
  glass: { density: 2500, soundSpeed: 5600 },
  steel: { density: 7850, soundSpeed: 5900 },
};
export const MATERIAL_KEYS = Object.keys(MATERIALS);

export const impedance = (m) => m.density * m.soundSpeed;
/** Pressure reflection factor of a wall of `material` seen from `medium`, normal incidence. null when no material is set. / 수직 입사 반사 계수 */
export function wallReflection(material, medium) {
  const m = MATERIALS[material];
  if (!m) return null;
  const zw = impedance(m), zm = Math.max(1e-9, medium.density) * medium.soundSpeed;
  return (zw - zm) / (zw + zm);
}
