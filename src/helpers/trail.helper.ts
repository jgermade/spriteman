/**
 * Afterimages: flat silhouettes that a moving sprite leaves behind and that change colour
 * as they get older.
 */
import type { PixelMap } from './cel.helper';

/** One colour per age, from `newest` to `oldest`. */
export function trailColors(newest: string, oldest: string, length: number): string[] {
  const channels = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  const [from, to] = [channels(newest), channels(oldest)];
  return Array.from({ length }, (_, age) => {
    const part = length > 1 ? age / (length - 1) : 0;
    return `#${from.map((value, i) => Math.round(value + (to[i] - value) * part).toString(16).padStart(2, '0')).join('')}`;
  });
}

/**
 * The frames that show a trail and what is drawn on them. Every frame of `images` leaves its
 * silhouette, seen from the next frame on, once per colour. The newest is on top.
 */
export function composeTrail(
  images: Array<{ frame: number; pixels: PixelMap }>, colors: string[], total: number, loop: boolean
): Map<number, PixelMap> {
  const frames = new Map<number, PixelMap>();
  for (let age = colors.length - 1; age >= 0; age--) {
    for (const { frame, pixels } of images) {
      const at = frame + 1 + age;
      if (at >= total && !loop) continue;
      const cel = frames.get(at % total) ?? {};
      for (const key in pixels) cel[key] = colors[age];
      frames.set(at % total, cel);
    }
  }
  return frames;
}

/** What a moving sprite covers at one instant: cells as `y * width + x`, and how far out each is. */
export interface SweepSample {
  time: number;
  cells: Int32Array;
  /** Distance from the joint, 0 to 1, where 1 is the far end. */
  reach: Float32Array;
}

/** How far out the arc begins where it is newest. From there it narrows to nothing. */
const ARC_START = 0.35;

/**
 * The arc drawn by a swing, on every frame that shows it. On each one it goes back `length`
 * frames from there: whole next to the sprite, and thinner and older away from it.
 */
export function composeArc(
  samples: SweepSample[], colors: string[], length: number, width: number, total: number, loop: boolean
): Map<number, PixelMap> {
  const frames = new Map<number, PixelMap>();
  if (!samples.length) return frames;
  const newestFirst = [...samples].sort((a, b) => b.time - a.time);
  const first = Math.floor(newestFirst[newestFirst.length - 1].time);
  const last = Math.ceil(newestFirst[0].time) + length - 1;
  for (let at = first + 1; at <= last; at++) {
    if (at >= total && !loop) break;
    const cel: PixelMap = {};
    for (const { time, cells, reach } of newestFirst) {
      const age = (at - time) / length;
      if (age < 0 || age >= 1) continue;
      const from = ARC_START + (1 - ARC_START) * age;
      const color = colors[Math.floor(age * colors.length)];
      for (let i = 0; i < cells.length; i++) {
        if (reach[i] < from) continue;
        const key = `${cells[i] % width},${Math.floor(cells[i] / width)}`;
        cel[key] ??= color;
      }
    }
    frames.set(at % total, { ...frames.get(at % total), ...cel });
  }
  return frames;
}
