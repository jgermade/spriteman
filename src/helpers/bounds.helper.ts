/**
 * Bounding boxes and offsets of pixel maps, used to resize the canvas and to trim exports.
 */
import type { PixelMap } from './cel.helper';

/** `right` and `bottom` are exclusive. */
export interface Bounds { left: number; top: number; right: number; bottom: number }

export function pixelBounds(maps: Iterable<PixelMap>): Bounds | null {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const map of maps) {
    for (const key in map) {
      const comma = key.indexOf(',');
      const x = Number(key.slice(0, comma));
      const y = Number(key.slice(comma + 1));
      if (x < left) left = x;
      if (y < top) top = y;
      if (x >= right) right = x + 1;
      if (y >= bottom) bottom = y + 1;
    }
  }
  return right > left ? { left, top, right, bottom } : null;
}

/** Moves the artwork, all of it. */
export function movePixels(map: PixelMap, dx: number, dy: number): PixelMap {
  const out: PixelMap = {};
  for (const key in map) {
    const comma = key.indexOf(',');
    out[`${Number(key.slice(0, comma)) + dx},${Number(key.slice(comma + 1)) + dy}`] = map[key];
  }
  return out;
}

/** Moves the artwork and drops what ends up outside the canvas. */
export function shiftPixels(map: PixelMap, dx: number, dy: number, width: number, height: number): PixelMap {
  const out: PixelMap = {};
  for (const key in map) {
    const comma = key.indexOf(',');
    const x = Number(key.slice(0, comma)) + dx;
    const y = Number(key.slice(comma + 1)) + dy;
    if (x >= 0 && y >= 0 && x < width && y < height) out[`${x},${y}`] = map[key];
  }
  return out;
}

/**
 * How far to move the artwork along one axis when the canvas goes from `from` to `to`.
 * The anchor keeps its relative place, unless a smaller shift is what keeps the art inside.
 */
export function resizeShift(anchor: number, from: number, to: number, start: number, end: number): number {
  const ideal = Math.round((anchor * to) / from) - Math.round(anchor);
  if (end - start > to) return ideal;
  return Math.max(-start, Math.min(to - end, ideal));
}

/** Where a figure stands: the middle of its lowest rows, just under the last one. */
export function feetPoint(map: PixelMap): { x: number; y: number } | null {
  const all = pixelBounds([map]);
  if (!all) return null;
  const band = all.bottom - Math.max(1, Math.ceil((all.bottom - all.top) * 0.1));
  const feet = pixelBounds([Object.fromEntries(Object.entries(map).filter(([key]) => Number(key.split(',')[1]) >= band))])!;
  return { x: Math.round((feet.left + feet.right) / 2), y: all.bottom };
}
