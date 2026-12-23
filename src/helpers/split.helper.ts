/**
 * Moves part of a drawing to another layer: which pixels a lasso takes and what is left
 * in their place.
 */
import type { PixelMap } from './cel.helper';

export interface Point { x: number; y: number }

/** The pixels whose centre is inside a freehand outline, closed with a straight line. */
export function lassoFilter(outline: Point[]): (x: number, y: number) => boolean {
  const xs = outline.map((point) => point.x);
  const ys = outline.map((point) => point.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return (px, py) => {
    const [x, y] = [px + 0.5, py + 0.5];
    if (x < left || x > right || y < top || y > bottom) return false;
    let turns = 0;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
      const [a, b] = [outline[j], outline[i]];
      if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) turns += b.y > a.y ? 1 : -1;
    }
    return turns !== 0;
  };
}

/**
 * Paints over the gaps left by `taken` with the nearest remaining colour. Only gaps with
 * artwork on at least three sides are filled: what stuck out of the figure leaves nothing.
 */
export function fillGaps(rest: PixelMap, taken: PixelMap): PixelMap {
  const rows = new Map<number, [number, number]>();
  const columns = new Map<number, [number, number]>();
  const widen = (ranges: Map<number, [number, number]>, line: number, at: number) => {
    const range = ranges.get(line);
    if (!range) ranges.set(line, [at, at]);
    else ranges.set(line, [Math.min(range[0], at), Math.max(range[1], at)]);
  };
  for (const key in rest) {
    const [x, y] = key.split(',').map(Number);
    widen(rows, y, x);
    widen(columns, x, y);
  }
  const gaps = new Set(Object.keys(taken).filter((key) => {
    const [x, y] = key.split(',').map(Number);
    const [row, column] = [rows.get(y), columns.get(x)];
    const sides = [row && row[0] < x, row && row[1] > x, column && column[0] < y, column && column[1] > y];
    return sides.filter(Boolean).length >= 3;
  }));

  const out = { ...rest };
  while (gaps.size) {
    // One ring at a time from the outside in, so colours meet in the middle.
    const ring: Array<[string, string]> = [];
    for (const key of gaps) {
      const [x, y] = key.split(',').map(Number);
      const around = new Map<string, number>();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const color = out[`${x + dx},${y + dy}`];
        if (color) around.set(color, (around.get(color) || 0) + 1);
      }
      if (around.size) ring.push([key, [...around].sort((a, b) => b[1] - a[1])[0][0]]);
    }
    if (!ring.length) break;
    for (const [key, color] of ring) {
      out[key] = color;
      gaps.delete(key);
    }
  }
  return out;
}
