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
