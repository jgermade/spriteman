/**
 * In-betweens of two drawings of the same sprite.
 *
 * Fading or averaging pixels ruins pixel art, so shapes are blended instead: each drawing
 * becomes a signed distance field (how deep inside or far outside every pixel is) and the
 * in-between outline is where the blended field crosses zero. The large areas of colour
 * are blended the same way; small details, which would melt, come from the nearer drawing.
 * No colour is ever invented.
 */
import type { PixelMap } from './cel.helper';

interface Box { left: number; top: number; width: number; height: number }
type Field = (u: number, v: number) => number;

/** Colours covering this share of either drawing are areas; the rest is detail. */
const AREA_SHARE = 0.12;
/** Depth given to a colour that one of the drawings lacks. */
const ABSENT = -8;
const FAR = 1e9;

function readBox(drawing: PixelMap): Box | null {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const key in drawing) {
    const [x, y] = key.split(',').map(Number);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return left === Infinity ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** Squared distance to the nearest zero along one line (Felzenszwalb and Huttenlocher). */
function sweep(values: Float64Array, start: number, stride: number, count: number): void {
  const source = Array.from({ length: count }, (_, i) => values[start + i * stride]);
  const at = [0];
  const from = [-Infinity];
  for (let q = 1; q < count; q++) {
    const meet = () => {
      const p = at[at.length - 1];
      return (source[q] + q * q - source[p] - p * p) / (2 * q - 2 * p);
    };
    let edge = meet();
    while (edge <= from[from.length - 1]) {
      at.pop();
      from.pop();
      edge = meet();
    }
    at.push(q);
    from.push(edge);
  }
  let k = 0;
  for (let q = 0; q < count; q++) {
    while (k + 1 < at.length && from[k + 1] < q) k++;
    values[start + q * stride] = (q - at[k]) ** 2 + source[at[k]];
  }
}

/** Signed distance to the edge of the pixels accepted by `has`; positive inside. */
function distanceField(box: Box, has: (x: number, y: number) => boolean): Field {
  // One empty pixel all around, so the outside always exists.
  const width = box.width + 2;
  const height = box.height + 2;
  const inside = new Float64Array(width * height);
  const outside = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const solid = has(box.left + x - 1, box.top + y - 1);
      inside[y * width + x] = solid ? FAR : 0;
      outside[y * width + x] = solid ? 0 : FAR;
    }
  }
  for (const grid of [inside, outside]) {
    for (let x = 0; x < width; x++) sweep(grid, x, width, height);
    for (let y = 0; y < height; y++) sweep(grid, y * width, 1, width);
  }
  const depth = (x: number, y: number) => {
    const i = Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x));
    return inside[i] > 0 ? Math.sqrt(inside[i]) - 0.5 : 0.5 - Math.sqrt(outside[i]);
  };
  return (u, v) => {
    const x = u * box.width + 0.5;
    const y = v * box.height + 0.5;
    const [ix, iy] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - ix, y - iy];
    return (depth(ix, iy) * (1 - fx) + depth(ix + 1, iy) * fx) * (1 - fy)
      + (depth(ix, iy + 1) * (1 - fx) + depth(ix + 1, iy + 1) * fx) * fy;
  };
}

/**
 * Prepares the change from one drawing to another and returns the drawing at any point
 * of the way (0 to 1). Null when either is empty: there is no shape to go to.
 */
export function createMorph(from: PixelMap, to: PixelMap): ((t: number) => PixelMap) | null {
  const ends = [from, to].map((drawing) => ({ drawing, box: readBox(drawing), amount: new Map<string, number>() }));
  if (!ends[0].box || !ends[1].box) return null;
  const boxes = ends.map((end) => end.box!);

  const areas = new Set<string>();
  for (const { drawing, amount } of ends) {
    const colors = Object.values(drawing);
    for (const color of colors) amount.set(color, (amount.get(color) || 0) + 1);
    const most = Math.max(...amount.values());
    for (const [color, count] of amount) if (count === most || count >= colors.length * AREA_SHARE) areas.add(color);
  }
  const shapes = ends.map(({ drawing }, i) => distanceField(boxes[i], (x, y) => drawing[`${x},${y}`] !== undefined));
  const fields = [...areas].map((color) => ({
    color,
    depth: ends.map(({ drawing, amount }, i): Field => (amount.has(color)
      ? distanceField(boxes[i], (x, y) => drawing[`${x},${y}`] === color)
      : () => ABSENT)),
  }));

  return (t) => {
    const mix = (a: number, b: number) => a + (b - a) * t;
    const left = mix(boxes[0].left, boxes[1].left);
    const top = mix(boxes[0].top, boxes[1].top);
    const width = mix(boxes[0].width, boxes[1].width);
    const height = mix(boxes[0].height, boxes[1].height);
    const near = t < 0.5 ? 0 : 1;
    const out: PixelMap = {};
    for (let y = Math.floor(top); y < top + height; y++) {
      for (let x = Math.floor(left); x < left + width; x++) {
        const u = (x + 0.5 - left) / width;
        const v = (y + 0.5 - top) / height;
        if (u < 0 || v < 0 || u >= 1 || v >= 1 || mix(shapes[0](u, v), shapes[1](u, v)) <= 0) continue;
        const { left: nearLeft, top: nearTop, width: nearWidth, height: nearHeight } = boxes[near];
        const detail = ends[near].drawing[`${nearLeft + Math.floor(u * nearWidth)},${nearTop + Math.floor(v * nearHeight)}`];
        let color = detail;
        if (!detail || areas.has(detail)) {
          let deepest = -Infinity;
          for (const field of fields) {
            const depth = mix(field.depth[0](u, v), field.depth[1](u, v));
            if (depth > deepest) [deepest, color] = [depth, field.color];
          }
        }
        out[`${x},${y}`] = color;
      }
    }
    return out;
  };
}
