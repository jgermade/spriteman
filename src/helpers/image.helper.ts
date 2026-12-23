/**
 * Turns pictures into pixel maps: reduces them, limits their colours and cuts them into
 * animation frames or loose pieces. Pure, so it works on any RGBA buffer.
 */
import type { PixelMap } from './cel.helper';
import { pixelBounds, shiftPixels, type Bounds } from './bounds.helper';
import { MAX_CANVAS, STANDARD_PIXEL_SIZES } from './palette.helper';

export interface Raster { width: number; height: number; data: Uint8ClampedArray }

export type ImportMode = 'image' | 'frames' | 'sheet' | 'pieces';

export interface ImportOptions {
  mode: ImportMode;
  /** Cells of a sheet. */
  columns: number;
  rows: number;
  /** The picture is made this many times smaller. */
  reduce: number;
  maxColors: number;
}

export interface ImportedLayer { name: string; frames: PixelMap[] }

export interface ImportPlan {
  layers: ImportedLayer[];
  colors: string[];
  /** Those of the longest layer, even if they do not fit in the clip. */
  frames: number;
  width: number;
  height: number;
  /** The artwork is larger than the largest canvas and loses its edges. */
  cropped: boolean;
}

export { MAX_CANVAS };
/** Longest side of a picture that is accepted at all. */
export const MAX_IMAGE_SIDE = 16384;
const MIN_CELL = 8;
const MAX_CELLS = 64;
/** Pieces with fewer pixels are specks left by the background. */
const MIN_PIECE = 6;
export const MAX_PIECES = 64;
/** Longest clip the editor allows. */
export const MAX_FRAMES = 240;
const SOLID = 128;

const solidAt = ({ data, width }: Raster, x: number, y: number): boolean => data[(y * width + x) * 4 + 3] >= SOLID;

/** The flat colour behind an opaque picture, as RGB: the one its four corners share. */
export function findBackground({ width, height, data }: Raster): number | null {
  const corners = [0, width - 1, (height - 1) * width, height * width - 1].map((i) =>
    (data[i * 4 + 3] < 255 ? -1 : (data[i * 4] << 16) | (data[i * 4 + 1] << 8) | data[i * 4 + 2]));
  return corners[0] >= 0 && corners.every((color) => color === corners[0]) ? corners[0] : null;
}

export function clearColor(raster: Raster, rgb: number): Raster {
  const data = new Uint8ClampedArray(raster.data);
  for (let i = 0; i < data.length; i += 4) {
    if (((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]) === rgb) data[i + 3] = 0;
  }
  return { ...raster, data };
}

/** How many times pixel art was enlarged: the largest block size that is uniform everywhere. */
export function detectEnlargement(raster: Raster): number {
  const { width, height, data } = raster;
  const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
  for (let size = 16; size > 1; size--) {
    if (width % size || height % size) continue;
    let uniform = true;
    for (let y = 0; y < height && uniform; y++) {
      const top = (y - (y % size)) * width;
      for (let x = 0; x < width; x++) {
        if (pixels[y * width + x] !== pixels[top + x - (x % size)]) { uniform = false; break; }
      }
    }
    if (uniform) return size;
  }
  return 1;
}

/**
 * Guesses how many cells there are along one axis: the most that leave no empty cell and
 * no artwork crossing from one cell to the next.
 */
function guessCells(length: number, across: number, solid: (along: number, across: number) => boolean): number {
  const filled = new Uint8Array(length);
  const crosses = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    for (let j = 0; j < across; j++) {
      if (!solid(i, j)) continue;
      filled[i] = 1;
      if (i && solid(i - 1, j)) { crosses[i] = 1; break; }
    }
  }
  for (let count = Math.min(MAX_CELLS, Math.floor(length / MIN_CELL)); count > 1; count--) {
    if (length % count) continue;
    const cell = length / count;
    let good = true;
    for (let i = 0; i < count && good; i++) {
      good = !(i && crosses[i * cell]) && filled.subarray(i * cell, (i + 1) * cell).includes(1);
    }
    if (good) return count;
  }
  return 1;
}

/** The most likely grid of a sprite sheet; 1 x 1 for a single picture. */
export function guessGrid(raster: Raster): { columns: number; rows: number } {
  return {
    columns: guessCells(raster.width, raster.height, (x, y) => solidAt(raster, x, y)),
    rows: guessCells(raster.height, raster.width, (y, x) => solidAt(raster, x, y)),
  };
}

/** Averages blocks of pixels. Enlarged pixel art gets its original pixels back. */
export function reduceRaster(raster: Raster, factor: number): Raster {
  if (factor <= 1) return raster;
  const width = Math.max(1, Math.round(raster.width / factor));
  const height = Math.max(1, Math.round(raster.height / factor));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const endY = Math.min(raster.height, (y + 1) * factor);
    for (let x = 0; x < width; x++) {
      const endX = Math.min(raster.width, (x + 1) * factor);
      let [r, g, b, a, count] = [0, 0, 0, 0, 0];
      for (let sy = y * factor; sy < endY; sy++) {
        for (let sx = x * factor; sx < endX; sx++) {
          const at = (sy * raster.width + sx) * 4;
          const alpha = raster.data[at + 3];
          r += raster.data[at] * alpha;
          g += raster.data[at + 1] * alpha;
          b += raster.data[at + 2] * alpha;
          a += alpha;
          count++;
        }
      }
      if (a) data.set([r / a, g / a, b / a, a / count], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

const hex = (rgb: number): string => `#${rgb.toString(16).padStart(6, '0')}`;

/** Median cut: maps every colour to one of at most `limit`. */
function limitColors(amounts: Map<number, number>, limit: number): Map<number, string> {
  if (amounts.size <= limit) return new Map([...amounts.keys()].map((rgb) => [rgb, hex(rgb)]));
  const channel = (rgb: number, shift: number) => (rgb >> shift) & 255;
  const measure = (colors: number[]) => {
    let widest = { shift: 16, range: -1 };
    for (const shift of [16, 8, 0]) {
      let [low, high] = [255, 0];
      for (const rgb of colors) {
        low = Math.min(low, channel(rgb, shift));
        high = Math.max(high, channel(rgb, shift));
      }
      if (high - low > widest.range) widest = { shift, range: high - low };
    }
    const amount = colors.reduce((sum, rgb) => sum + amounts.get(rgb)!, 0);
    // The square root keeps small but distinct colours, such as eyes, from being merged.
    return { colors, ...widest, weight: widest.range * Math.sqrt(amount), amount };
  };
  const boxes = [measure([...amounts.keys()])];
  while (boxes.length < limit) {
    const box = boxes.reduce((best, other) => (other.weight > best.weight ? other : best));
    if (box.range <= 0) break;
    const sorted = box.colors.sort((a, b) => channel(a, box.shift) - channel(b, box.shift));
    let seen = 0;
    let cut = sorted.findIndex((rgb) => (seen += amounts.get(rgb)!) >= box.amount / 2) + 1;
    cut = Math.max(1, Math.min(sorted.length - 1, cut));
    boxes.splice(boxes.indexOf(box), 1, measure(sorted.slice(0, cut)), measure(sorted.slice(cut)));
  }
  const result = new Map<number, string>();
  for (const { colors, amount } of boxes) {
    const mean = [16, 8, 0].reduce((value, shift) => {
      const sum = colors.reduce((total, rgb) => total + channel(rgb, shift) * amounts.get(rgb)!, 0);
      return value | (Math.round(sum / amount) << shift);
    }, 0);
    for (const rgb of colors) result.set(rgb, hex(mean));
  }
  return result;
}

export function countColors(raster: Raster): number {
  const seen = new Set<number>();
  for (let i = 0; i < raster.data.length; i += 4) {
    if (raster.data[i + 3] >= SOLID) seen.add((raster.data[i] << 16) | (raster.data[i + 1] << 8) | raster.data[i + 2]);
  }
  return seen.size;
}

/** Groups touching pixels, diagonals included, from left to right. */
export function splitPieces(map: PixelMap, smallest = MIN_PIECE): PixelMap[] {
  const pending = new Set(Object.keys(map));
  const pieces: PixelMap[] = [];
  for (const start of pending) {
    pending.delete(start);
    const piece: PixelMap = {};
    const queue = [start];
    while (queue.length) {
      const key = queue.pop()!;
      piece[key] = map[key];
      const [x, y] = key.split(',').map(Number);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const near = `${x + dx},${y + dy}`;
          if (pending.delete(near)) queue.push(near);
        }
      }
    }
    if (Object.keys(piece).length >= smallest) pieces.push(piece);
  }
  const left = new Map(pieces.map((piece) => [piece, pixelBounds([piece])!.left]));
  return pieces.sort((a, b) => left.get(a)! - left.get(b)!);
}

/**
 * The pieces a picture is imported as. Specks, and pieces past the limit, go with the nearest
 * large one: an eye or a spark must not be lost.
 */
export function gatherPieces(map: PixelMap): PixelMap[] {
  const all = splitPieces(map, 1).map((piece) => ({ piece, box: pixelBounds([piece])!, size: Object.keys(piece).length }));
  const bySize = [...all].sort((a, b) => b.size - a.size);
  const kept = new Set(bySize.filter(({ size }, i) => i === 0 || (size >= MIN_PIECE && i < MAX_PIECES)));
  const gap = (a: Bounds, b: Bounds) => Math.hypot(
    Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom));
  for (const small of all) {
    if (kept.has(small)) continue;
    const nearest = [...kept].reduce((best, other) => (gap(small.box, other.box) < gap(small.box, best.box) ? other : best));
    Object.assign(nearest.piece, small.piece);
  }
  return all.filter((entry) => kept.has(entry)).map(({ piece }) => piece);
}

/** Splits `walk-03` into `walk` and 3; null when the name does not end in a number. */
function readSequence(name: string): { base: string; index: number } | null {
  const match = /^(.*?)[\s._(-]*(\d+)\)?$/.exec(name);
  return match && { base: match[1], index: Number(match[2]) };
}

/** Groups numbered files into animations, in order. Without numbers they are one, as given. */
export function groupFrames<T extends { name: string }>(images: T[]): Array<{ name: string; items: T[] }> {
  const groups = new Map<string, Array<{ index: number; image: T }>>();
  for (const image of images) {
    const sequence = readSequence(image.name);
    if (!sequence) return [{ name: images[0].name, items: images }];
    groups.set(sequence.base, [...(groups.get(sequence.base) || []), { index: sequence.index, image }]);
  }
  return [...groups].map(([base, items]) => ({
    name: base || items[0].image.name,
    items: items.sort((a, b) => a.index - b.index).map(({ image }) => image),
  }));
}

/** Whether several files look like the frames of an animation: numbered and of one size. */
export function looksLikeFrames(images: Array<{ name: string; raster: Raster }>): boolean {
  return images.length > 1 && images.every(({ name }) => readSequence(name)) && groupFrames(images).every(({ items }) =>
    items.length > 1 && items.every(({ raster }) => raster.width === items[0].raster.width && raster.height === items[0].raster.height));
}

/**
 * Works out everything an import will do: the layers, their colours and the canvas they
 * need, which grows to a standard size but never shrinks.
 */
export function planImport(
  images: Array<{ name: string; raster: Raster }>, options: ImportOptions, canvas: { width: number; height: number }
): ImportPlan {
  const reduced = images.map(({ name, raster }) => ({ name, raster: reduceRaster(raster, options.reduce) }));
  const amounts = new Map<number, number>();
  const read = ({ data }: Raster, at: number) => (data[at] << 16) | (data[at + 1] << 8) | data[at + 2];
  for (const { raster } of reduced) {
    for (let i = 0; i < raster.data.length; i += 4) {
      if (raster.data[i + 3] >= SOLID) amounts.set(read(raster, i), (amounts.get(read(raster, i)) || 0) + 1);
    }
  }
  const palette = limitColors(amounts, Math.max(1, options.maxColors));

  const cut = ({ name, raster }: { name: string; raster: Raster }) => {
    const [columns, rows] = options.mode === 'sheet' ? [options.columns, options.rows] : [1, 1];
    const width = Math.floor(raster.width / columns);
    const height = Math.floor(raster.height / rows);
    const cells: PixelMap[] = [];
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const cell: PixelMap = {};
        // A reduced sheet may not divide evenly, and the error must not add up.
        const left = Math.min(raster.width - width, Math.round((column * raster.width) / columns));
        const top = Math.min(raster.height - height, Math.round((row * raster.height) / rows));
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const at = ((top + y) * raster.width + left + x) * 4;
            if (raster.data[at + 3] >= SOLID) cell[`${x},${y}`] = palette.get(read(raster, at))!;
          }
        }
        cells.push(cell);
      }
    }
    // Sheets often leave the end of the last row empty.
    while (cells.length > 1 && !Object.keys(cells.at(-1)!).length) cells.pop();
    return { name, width, height, cells };
  };
  // Frames of different sizes stand on the same floor, centred.
  const join = ({ name, items }: { name: string; items: typeof reduced }) => {
    const parts = items.map(cut);
    const [width, height] = [Math.max(...parts.map((part) => part.width)), Math.max(...parts.map((part) => part.height))];
    const cells = parts.map((part) => shiftPixels(part.cells[0], Math.floor((width - part.width) / 2), height - part.height, width, height));
    return { name, width, height, cells };
  };
  const sources = options.mode === 'frames' ? groupFrames(reduced).map(join) : reduced.map(cut);
  const groups = sources.map((source) => ({ ...source, art: pixelBounds(source.cells) })).filter((group): group is typeof group & { art: Bounds } => !!group.art);

  const needed = (from: 'left' | 'top', to: 'right' | 'bottom') => Math.max(0, ...groups.map(({ art }) => art[to] - art[from]));
  const [needWidth, needHeight] = [needed('left', 'right'), needed('top', 'bottom')];
  let { width, height } = canvas;
  if (needWidth > width || needHeight > height) {
    const size = STANDARD_PIXEL_SIZES.find((preset) =>
      preset.width >= Math.max(needWidth, width) && preset.height >= Math.max(needHeight, height));
    width = Math.max(width, size?.width ?? MAX_CANVAS);
    height = Math.max(height, size?.height ?? MAX_CANVAS);
  }

  const layers = groups.flatMap(({ name, cells, art, ...cell }): ImportedLayer[] => {
    // Cells are centred whole, which keeps sheets of one character aligned with each other.
    const place = (size: number, room: number, start: number, end: number) => {
      const shift = Math.floor((room - size) / 2);
      return start + shift >= 0 && end + shift <= room ? shift : Math.floor((room - (end - start)) / 2) - start;
    };
    const dx = place(cell.width, width, art.left, art.right);
    const dy = place(cell.height, height, art.top, art.bottom);
    const frames = cells.map((map) => shiftPixels(map, dx, dy, width, height));
    if (options.mode !== 'pieces') return [{ name, frames }];
    return gatherPieces(frames[0]).map((piece, i) => ({ name: `${name}_${i + 1}`, frames: [piece] }));
  });

  const used = new Map<string, number>();
  for (const [rgb, color] of palette) used.set(color, (used.get(color) || 0) + amounts.get(rgb)!);
  return {
    layers,
    colors: [...used].sort((a, b) => b[1] - a[1]).map(([color]) => color),
    frames: Math.max(0, ...layers.map((layer) => layer.frames.length)),
    width,
    height,
    cropped: needWidth > width || needHeight > height,
  };
}
