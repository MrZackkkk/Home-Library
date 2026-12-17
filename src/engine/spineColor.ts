import { normalizeHex } from './defaults';

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;

  if (d === 0) return [0, 0, l];

  const s = d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (max === r) {
    h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  } else if (max === g) {
    h = ((b - r) / d + 2) / 6;
  } else {
    h = ((r - g) / d + 4) / 6;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hueToChannel = (tRaw: number): number => {
    let t = tRaw;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [hueToChannel(h + 1 / 3), hueToChannel(h), hueToChannel(h - 1 / 3)];
}

function toHexByte(channel01: number): string {
  return Math.round(clamp01(channel01) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
}

const renderedSpineColorCache = new Map<string, string>();

/**
 * Render-layer-only spine color normalization.
 *
 * Keeps stored SQLite HEX values untouched while gently taming extreme
 * saturation (such as neon magenta, electric cyan, and neon teal) and
 * extreme luminance (blinding pure white or near-black spines) so every
 * book stays true to its physical cover while harmonizing with the dark
 * slate bookshelf interface.
 */
export function getRenderedSpineColor(hex: string): string {
  const cached = renderedSpineColorCache.get(hex);
  if (cached !== undefined) return cached;

  const normalized = normalizeHex(hex);
  if (!normalized) {
    renderedSpineColorCache.set(hex, '#3A4E8C');
    return '#3A4E8C';
  }

  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;

  const [h, rawS, rawL] = rgbToHsl(r, g, b);
  const originalChroma = Math.max(r, g, b) - Math.min(r, g, b);
  const hueDeg = h * 360;

  let s = rawS;
  let l = rawL;

  // Apply extra gentle restraint in neon cyan/teal and magenta bands
  const inNeonBand =
    (hueDeg >= 160 && hueDeg <= 215) || (hueDeg >= 300 && hueDeg <= 350);
  const satKnee = inNeonBand ? 0.36 : 0.44;
  const satCeiling = inNeonBand ? 0.52 : 0.6;

  if (s > satKnee) {
    const excess = (s - satKnee) / (1 - satKnee);
    s = satKnee + (satCeiling - satKnee) * (1 - Math.pow(1 - excess, 1.55));
  }

  // Soft-knee ceiling for blinding pure white / near-white paper
  const lightHighKnee = 0.76;
  const lightHighCeiling = 0.85;
  if (l > lightHighKnee) {
    const excess = (l - lightHighKnee) / (1 - lightHighKnee);
    l = lightHighKnee + (lightHighCeiling - lightHighKnee) * Math.pow(excess, 0.85);
  }

  // Soft-knee floor so pitch-black spines remain subtly distinct from the recessed shelf cavity
  const lightLowKnee = 0.16;
  const lightLowFloor = 0.135;
  if (l < lightLowKnee) {
    const t = l / lightLowKnee;
    l = lightLowFloor + (lightLowKnee - lightLowFloor) * t;
  }

  // Slightly ground mid-bright saturated spines so they feel like matte paper rather than backlit LEDs
  if (rawS > 0.55 && l > 0.36 && l < 0.72) {
    const damp = Math.min(1, (rawS - 0.55) / 0.45);
    l = Math.max(0.32, l - damp * 0.045);
  }

  // Never amplify chroma on near-white or near-black neutrals when adjusting lightness
  const newMaxChroma = 1 - Math.abs(2 * l - 1);
  if (newMaxChroma > 0 && s * newMaxChroma > originalChroma) {
    s = originalChroma / newMaxChroma;
  }

  const [nr, ng, nb] = hslToRgb(h, clamp01(s), clamp01(l));
  const result = `#${toHexByte(nr)}${toHexByte(ng)}${toHexByte(nb)}`;
  renderedSpineColorCache.set(hex, result);
  return result;
}
