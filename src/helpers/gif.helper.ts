/** Animated GIF writer for pixel art: exact colours, whole-number scaling, no dithering. */
import type { PixelMap } from './cel.helper';
import type { ExportAnimation } from './export.helper';
import { parseHexColor } from './canvas.helper';

export interface GifOptions {
  scale: number;
  /** Hex colour behind the artwork, or null to keep it transparent. */
  background: string | null;
  loop: boolean;
}

/** One index is reserved for transparency. */
const MAX_COLORS = 255;
const MAX_CODES = 4096;
const MAX_SIDE = 1024;
const COMFORTABLE_SIDE = 512;

/** Scales on offer for a canvas, and the one that looks good when shared. */
export function gifScales(width: number, height: number): { scales: number[]; best: number } {
  const side = Math.max(width, height);
  const scales = [1, 2, 3, 4, 6, 8, 10, 12, 16].filter((scale) => scale === 1 || side * scale <= MAX_SIDE);
  return { scales, best: scales.filter((scale) => scale === 1 || side * scale <= COMFORTABLE_SIDE).at(-1)! };
}

/** Variable-length LZW, in the 255-byte blocks GIF asks for. */
export function lzw(indices: Uint8Array, codeSize: number): Uint8Array {
  const clear = 1 << codeSize;
  const out: number[] = [codeSize];
  // children[code << codeSize | index] is the code for "that run plus this index".
  const children = new Uint16Array(MAX_CODES << codeSize);
  let bits = codeSize + 1;
  let next = clear + 2;
  let buffer = 0;
  let filled = 0;
  let block: number[] = [];

  const flush = () => {
    if (!block.length) return;
    out.push(block.length);
    for (const byte of block) out.push(byte);
    block = [];
  };
  const byte = (value: number) => {
    block.push(value);
    if (block.length === 255) flush();
  };
  const emit = (code: number) => {
    buffer |= code << filled;
    filled += bits;
    while (filled >= 8) {
      byte(buffer & 255);
      buffer >>>= 8;
      filled -= 8;
    }
  };

  emit(clear);
  let run = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const slot = (run << codeSize) | indices[i];
    if (children[slot]) {
      run = children[slot];
      continue;
    }
    emit(run);
    if (next === MAX_CODES) {
      emit(clear);
      children.fill(0);
      bits = codeSize + 1;
      next = clear + 2;
    } else {
      if (next === 1 << bits) bits++;
      children[slot] = next++;
    }
    run = indices[i];
  }
  emit(run);
  // The reader has added one more run by now, which may already need a wider code.
  if (next === 1 << bits && bits < 12) bits++;
  emit(clear + 1);
  if (filled) byte(buffer & 255);
  flush();
  out.push(0);
  return Uint8Array.from(out);
}

/** Resolves a colour to opaque RGB, or -1 when it is left transparent. */
const resolve = (color: string, background: number): number => {
  const rgba = parseHexColor(color);
  if (!rgba) return -1;
  const [r, g, b, a] = rgba;
  if (background < 0) return a >= 128 ? (r << 16) | (g << 8) | b : -1;
  const mix = (value: number, shift: number) => Math.round((value * a + ((background >> shift) & 255) * (255 - a)) / 255);
  return (mix(r, 16) << 16) | (mix(g, 8) << 8) | mix(b, 0);
};

/** Every colour used, most common first. What does not fit goes to the nearest one. */
function buildPalette(frames: Int32Array[]): { palette: number[]; indexOf: Map<number, number> } {
  const uses = new Map<number, number>();
  for (const frame of frames) for (const color of frame) if (color >= 0) uses.set(color, (uses.get(color) ?? 0) + 1);
  const colors = [...uses.keys()].sort((a, b) => uses.get(b)! - uses.get(a)!);
  const palette = colors.slice(0, MAX_COLORS);
  const indexOf = new Map(palette.map((color, index) => [color, index]));
  const distance = (a: number, b: number) =>
    [16, 8, 0].reduce((sum, shift) => sum + (((a >> shift) & 255) - ((b >> shift) & 255)) ** 2, 0);
  for (const color of colors.slice(MAX_COLORS)) {
    let nearest = 0;
    for (let i = 1; i < palette.length; i++) if (distance(color, palette[i]) < distance(color, palette[nearest])) nearest = i;
    indexOf.set(color, nearest);
  }
  return { palette, indexOf };
}

const u16 = (value: number): number[] => [value & 255, value >> 8];

export function buildGif(animation: ExportAnimation, { scale, background, loop }: GifOptions): Uint8Array {
  const { width, height, fps } = animation;
  const behind = background ? resolve(background, 0) : -1;

  // Repeated frames become one that lasts longer. Times come from the running total, so
  // the hundredths GIF rounds to do not add up over the clip.
  const frames: Array<{ pixels: Int32Array; delay: number }> = [];
  animation.frames.forEach((map: PixelMap, i) => {
    const pixels = new Int32Array(width * height).fill(behind);
    for (const key in map) {
      const [x, y] = key.split(',').map(Number);
      if (x >= 0 && y >= 0 && x < width && y < height) pixels[y * width + x] = resolve(map[key], behind);
    }
    const delay = Math.round(((i + 1) * 100) / fps) - Math.round((i * 100) / fps);
    const last = frames.at(-1);
    if (last && last.pixels.every((color, at) => color === pixels[at])) last.delay += delay;
    else frames.push({ pixels, delay });
  });

  const { palette, indexOf } = buildPalette(frames.map((frame) => frame.pixels));
  const transparent = palette.length;
  const codeSize = Math.max(2, Math.ceil(Math.log2(palette.length + 1)));

  const parts: Array<number[] | Uint8Array> = [
    [...'GIF89a'].map((c) => c.charCodeAt(0)),
    [...u16(width * scale), ...u16(height * scale), 0xf0 | (codeSize - 1), 0, 0],
    Array.from({ length: 1 << codeSize }, (_, i) => palette[i] ?? 0).flatMap((c) => [c >> 16, (c >> 8) & 255, c & 255]),
  ];
  if (loop) parts.push([0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0]);

  frames.forEach(({ pixels, delay }, i) => {
    // Over a background only what changed is stored. Without one each frame is wiped
    // before the next, and only the part with artwork is stored.
    const before = behind >= 0 && i > 0 ? frames[i - 1].pixels : null;
    let left = width, top = height, right = 0, bottom = 0;
    pixels.forEach((color, at) => {
      if (before ? color === before[at] : color < 0) return;
      const x = at % width;
      const y = (at - x) / width;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    });
    if (right <= left) [left, top, right, bottom] = [0, 0, 1, 1];

    const boxWidth = (right - left) * scale;
    const boxHeight = (bottom - top) * scale;
    const indices = new Uint8Array(boxWidth * boxHeight);
    for (let y = top; y < bottom; y++) {
      const start = (y - top) * scale * boxWidth;
      for (let x = left; x < right; x++) {
        const color = pixels[y * width + x];
        const from = start + (x - left) * scale;
        indices.fill(color < 0 ? transparent : indexOf.get(color)!, from, from + scale);
      }
      for (let copy = 1; copy < scale; copy++) indices.copyWithin(start + copy * boxWidth, start, start + boxWidth);
    }

    parts.push(
      [0x21, 0xf9, 4, (behind >= 0 ? 1 << 2 : 2 << 2) | 1, ...u16(Math.min(65535, delay)), transparent, 0],
      [0x2c, ...u16(left * scale), ...u16(top * scale), ...u16(boxWidth), ...u16(boxHeight), 0],
      lzw(indices, codeSize),
    );
  });
  parts.push([0x3b]);

  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
