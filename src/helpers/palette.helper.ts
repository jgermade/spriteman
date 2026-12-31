/**
 * Pixel art palette and standard canvas dimensions helper.
 */

export interface CanvasSizePreset {
  /** Message key for the preset's label, resolved through the i18n service. */
  labelKey: string;
  width: number;
  height: number;
}

export const STANDARD_PIXEL_SIZES: CanvasSizePreset[] = [
  { labelKey: 'sizes.16x16', width: 16, height: 16 },
  { labelKey: 'sizes.24x24', width: 24, height: 24 },
  { labelKey: 'sizes.32x32', width: 32, height: 32 },
  { labelKey: 'sizes.48x48', width: 48, height: 48 },
  { labelKey: 'sizes.64x64', width: 64, height: 64 },
  { labelKey: 'sizes.128x128', width: 128, height: 128 },
  { labelKey: 'sizes.256x256', width: 256, height: 256 },
];

export const MIN_CANVAS = 4;
export const MAX_CANVAS = Math.max(...STANDARD_PIXEL_SIZES.map((size) => size.width));

/** Speeds offered in lists, in frames per second. */
export const STANDARD_FPS = [6, 8, 12, 16, 24, 30];

/** The speeds to list: a project can bring one of its own, and the field would look empty without it. */
export const fpsOptions = (current: number): number[] =>
  !(current > 0) || STANDARD_FPS.includes(current) ? STANDARD_FPS : [...STANDARD_FPS, current].sort((a, b) => a - b);

/** How much faster or slower than its speed an animation can be looked at. It is not saved. */
export const PLAYBACK_SPEEDS = [0.1, 0.25, 0.5, 1, 2, 5];

export const formatSize = (width: number, height: number): string => `${width} × ${height}`;

/** Reads `96x64`, `96 × 64`, `96 64` or just `96` for a square. Null if it is not a size that can be used. */
export function parseSize(text: string): { width: number; height: number } | null {
  const match = /^\s*(\d+)(?:\s*[x×*,\s]\s*(\d+))?\s*(?:px)?\s*$/i.exec(text);
  if (!match) return null;
  const [width, height] = [Number(match[1]), Number(match[2] ?? match[1])];
  return [width, height].every((side) => side >= MIN_CANVAS && side <= MAX_CANVAS) ? { width, height } : null;
}

/**
 * Curated 32-color pixel art palette (harmonious tones for retro characters & games).
 */
export const PIXEL_ART_PALETTE: string[] = [
  '#000000', '#222034', '#45283c', '#663931', '#8f563b', '#df7126', '#d9a066', '#eec39a',
  '#fbf236', '#99e550', '#6abe30', '#37946e', '#4b692f', '#524b24', '#323c39', '#3f3f74',
  '#306082', '#5b6ee1', '#639bff', '#5fcde4', '#cbdbfc', '#ffffff', '#9badb7', '#847e87',
  '#696a6a', '#595652', '#76428a', '#ac3232', '#d95763', '#d77643', '#ead4aa', '#e43b44'
];

export function getDefaultPixelSize(): CanvasSizePreset {
  return STANDARD_PIXEL_SIZES[4]; // 64x64
}

/**
 * Reads every colour in a text: `#rgb`, `#rrggbb`, with or without `#`, and lists in any
 * layout, including one pasted into a single-line field, which loses its line breaks.
 * Returns lowercase `#rrggbb` without repeats; anything else is ignored.
 */
export const parseColors = (text: string): string[] => {
  const colors = new Set<string>();
  for (const [, hash, digits] of text.toLowerCase().matchAll(/(#?)([0-9a-z]+)/g)) {
    if (!/^[0-9a-f]+$/.test(digits)) continue;
    if (digits.length % 6 === 0) {
      for (const color of digits.match(/.{6}/g)!) colors.add(`#${color}`);
    } else if (hash && digits.length === 3) {
      colors.add(`#${[...digits].map((digit) => digit + digit).join('')}`);
    }
  }
  return [...colors];
};

/** A `#rrggbb` colour closer to black: 0 leaves it as it is and 1 is black. */
export const darkenColor = (color: string, amount: number): string =>
  color.replace(/[0-9a-f]{2}/gi, (channel) => Math.round(parseInt(channel, 16) * (1 - amount)).toString(16).padStart(2, '0'));
