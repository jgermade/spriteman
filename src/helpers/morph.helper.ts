/**
 * In-betweens of two drawings of the same sprite.
 *
 * Fading or averaging pixels ruins pixel art, so shapes are blended instead: each drawing
 * becomes a signed distance field (how deep inside or far outside every pixel is) and the
 * in-between outline is where the blended field crosses zero. The large areas of colour
 * are blended the same way; small details and thin lines, which would melt, come from the
 * nearer drawing. No colour is ever invented.
 */
import type { PixelMap } from './cel.helper';
import { splitPieces } from './image.helper';

interface Box { left: number; top: number; width: number; height: number }
/** Depth at a point of the drawing's own space. */
type Field = (x: number, y: number) => number;
/** Takes a point of the first drawing to its place in the second: `scale * p + shift`. */
interface Fit { sx: number; sy: number; dx: number; dy: number }

/** Colours covering this share of either drawing are areas; the rest is detail. */
const AREA_SHARE = 0.12;
/** Depth given to a colour that one of the drawings lacks. */
const ABSENT = -8;
const FAR = 1e9;
/** Thin strokes shorter than this are just the corners of a shape. */
const MIN_LINE = 8;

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
  return (px, py) => {
    const x = px - box.left + 0.5;
    const y = py - box.top + 0.5;
    const [ix, iy] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - ix, y - iy];
    return (depth(ix, iy) * (1 - fx) + depth(ix + 1, iy) * fx) * (1 - fy)
      + (depth(ix, iy + 1) * (1 - fx) + depth(ix + 1, iy + 1) * fx) * fy;
  };
}

const colorAt = (drawing: PixelMap, x: number, y: number): string | undefined => drawing[`${Math.floor(x)},${Math.floor(y)}`];

/**
 * Chooses how the drawings correspond. Fitting their boxes follows a shape that stretches,
 * but when something sprouts from a figure it would distort the rest, and then leaving it
 * in place or just moving it matches better.
 */
function chooseFit(from: PixelMap, to: PixelMap, a: Box, b: Box): Fit {
  const middle = (drawing: PixelMap) => {
    const points = Object.keys(drawing).map((key) => key.split(',').map(Number));
    return [0, 1].map((axis) => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
  };
  const [ma, mb] = [middle(from), middle(to)];
  const [sx, sy] = [b.width / a.width, b.height / a.height];
  const candidates: Fit[] = [
    { sx, sy, dx: b.left - sx * a.left, dy: b.top - sy * a.top },
    { sx: 1, sy: 1, dx: 0, dy: 0 },
    { sx: 1, sy: 1, dx: Math.round(mb[0] - ma[0]), dy: Math.round(mb[1] - ma[1]) },
  ];
  const score = ({ sx: scaleX, sy: scaleY, dx, dy }: Fit) => {
    let same = 0;
    for (const key in to) {
      const [x, y] = key.split(',').map(Number);
      const match = colorAt(from, (x + 0.5 - dx) / scaleX, (y + 0.5 - dy) / scaleY);
      if (match) same += match === to[key] ? 1 : 0.4;
    }
    // What the first drawing leaves uncovered counts against, at the size it would have.
    return same / (Object.keys(to).length + Object.keys(from).length * scaleX * scaleY - same);
  };
  return candidates.reduce((best, fit) => (score(fit) > score(best) + 0.02 ? fit : best));
}

/** Lines and other strokes too thin for a 3 x 3 block, such as a chain or a blade. */
function thinParts(drawing: PixelMap): PixelMap {
  const thick = new Set<string>();
  for (const key in drawing) {
    const [x, y] = key.split(',').map(Number);
    const block: string[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) block.push(`${x + dx},${y + dy}`);
    if (block.every((near) => near in drawing)) for (const near of block) thick.add(near);
  }
  const rest = Object.fromEntries(Object.entries(drawing).filter(([key]) => !thick.has(key)));
  return Object.assign({}, ...splitPieces(rest).filter((piece) => Object.keys(piece).length >= MIN_LINE));
}

/**
 * Places a line at another size without breaking it: every pixel keeps at least one, and
 * the space it takes ends where its neighbour's begins. Reading the source backwards would
 * skip whole rows of a line that shrinks.
 */
function placeLine(line: PixelMap, scaleX: number, scaleY: number, shiftX: number, shiftY: number): PixelMap {
  const range = (at: number, scale: number, shift: number) => {
    const start = Math.floor(at * scale + shift);
    return [start, Math.max(start, Math.floor((at + 1) * scale + shift) - 1)];
  };
  const out: PixelMap = {};
  for (const key in line) {
    const [px, py] = key.split(',').map(Number);
    const [left, right] = range(px, scaleX, shiftX);
    const [top, bottom] = range(py, scaleY, shiftY);
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) out[`${x},${y}`] = line[key];
  }
  return out;
}

const cover = (a: Box, left: number, top: number, right: number, bottom: number): Box => {
  const box = { left: Math.min(a.left, Math.floor(left)), top: Math.min(a.top, Math.floor(top)) };
  return { ...box, width: Math.max(a.left + a.width, Math.ceil(right)) - box.left, height: Math.max(a.top + a.height, Math.ceil(bottom)) - box.top };
};

/** The same drawing gives the same in-betweens, whatever the order its pixels were painted in. */
function inReadingOrder(drawing: PixelMap): PixelMap {
  const points = Object.keys(drawing).map((key) => key.split(',').map(Number));
  points.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  return Object.fromEntries(points.map(([x, y]) => [`${x},${y}`, drawing[`${x},${y}`]]));
}

/**
 * Prepares the change from one drawing to another and returns the drawing at any point
 * of the way (0 to 1). Null when either is empty: there is no shape to go to.
 */
export function createMorph(first: PixelMap, second: PixelMap): ((t: number) => PixelMap) | null {
  const [from, to] = [inReadingOrder(first), inReadingOrder(second)];
  const [a, b] = [readBox(from), readBox(to)];
  if (!a || !b) return null;
  const { sx, sy, dx, dy } = chooseFit(from, to, a, b);
  // Each space also covers the other drawing, so distances are right all over it.
  const spaces = [
    cover(a, (b.left - dx) / sx, (b.top - dy) / sy, (b.left + b.width - dx) / sx, (b.top + b.height - dy) / sy),
    cover(b, a.left * sx + dx, a.top * sy + dy, (a.left + a.width) * sx + dx, (a.top + a.height) * sy + dy),
  ];
  const ends = [from, to].map((drawing) => ({ drawing, thin: thinParts(drawing), amount: new Map<string, number>() }));

  const areas = new Set<string>();
  for (const { drawing, amount } of ends) {
    const colors = Object.values(drawing);
    for (const color of colors) amount.set(color, (amount.get(color) || 0) + 1);
    const most = Math.max(...amount.values());
    for (const [color, count] of amount) if (count === most || count >= colors.length * AREA_SHARE) areas.add(color);
  }
  const shapes = ends.map(({ drawing }, i) => distanceField(spaces[i], (x, y) => drawing[`${x},${y}`] !== undefined));
  // Where two colours are as deep, the one that covers more stays.
  const share = (color: string) => ends.reduce((sum, { amount }) => sum + (amount.get(color) || 0), 0);
  const fields = [...areas].sort((x, y) => share(y) - share(x)).map((color) => ({
    color,
    depth: ends.map(({ drawing, amount }, i): Field => (amount.has(color)
      ? distanceField(spaces[i], (x, y) => drawing[`${x},${y}`] === color)
      : () => ABSENT)),
  }));

  return (t) => {
    const mix = (first: number, second: number) => first + (second - first) * t;
    const [zoomX, zoomY] = [mix(1, sx), mix(1, sy)];
    const near = ends[t < 0.5 ? 0 : 1];
    const [space] = spaces;
    const left = Math.floor(space.left * zoomX + t * dx);
    const top = Math.floor(space.top * zoomY + t * dy);
    const right = Math.ceil((space.left + space.width) * zoomX + t * dx);
    const bottom = Math.ceil((space.top + space.height) * zoomY + t * dy);
    // The second drawing reaches `p` from its own place `sx * a + dx`.
    const out = t < 0.5
      ? placeLine(near.thin, zoomX, zoomY, t * dx, t * dy)
      : placeLine(near.thin, zoomX / sx, zoomY / sy, t * dx - (dx * zoomX) / sx, t * dy - (dy * zoomY) / sy);
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const [ax, ay] = [(x + 0.5 - t * dx) / zoomX, (y + 0.5 - t * dy) / zoomY];
        const [bx, by] = [ax * sx + dx, ay * sy + dy];
        const [nx, ny] = t < 0.5 ? [ax, ay] : [bx, by];
        if (`${x},${y}` in out) continue;
        const depths = [shapes[0](ax, ay), shapes[1](bx, by)];
        if (mix(depths[0], depths[1]) <= 0) continue;
        // Where only one of the drawings has anything, the other has no say in the colour:
        // its outline would win over whatever is appearing there.
        const only = depths[0] <= 0 ? 1 : depths[1] <= 0 ? 0 : null;
        const detail = colorAt(near.drawing, nx, ny);
        let color = detail;
        if (!detail || areas.has(detail)) {
          let deepest = -Infinity;
          for (const field of fields) {
            // A colour that is far away counts the same as one that is missing.
            const [first, second] = [field.depth[0](ax, ay), field.depth[1](bx, by)].map((value) => Math.max(ABSENT, value));
            const depth = only === null ? mix(first, second) : [first, second][only];
            if (depth > deepest) [deepest, color] = [depth, field.color];
          }
        }
        out[`${x},${y}`] = color!;
      }
    }
    return out;
  };
}
