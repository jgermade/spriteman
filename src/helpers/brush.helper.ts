/**
 * Brush strokes for pixel art: turns pointer positions and pen pressure into the set of
 * pixels a stroke covers. Pure geometry; the caller previews and commits the result.
 */

export type BrushKind = 'round' | 'square' | 'clean' | 'dither';

export interface BrushSettings {
  kind: BrushKind;
  /** Diameter in pixels. With pressure, the width reached when pressing fully. */
  size: number;
  /** Whether pen pressure changes the width, or the density when dithering. */
  pressure: boolean;
}

export interface Point { x: number; y: number }

export const BRUSH_KINDS: BrushKind[] = ['round', 'square', 'clean', 'dither'];
export const MAX_BRUSH_SIZE = 16;
export const DEFAULT_BRUSH: BrushSettings = { kind: 'round', size: 1, pressure: true };

/** How far, in pixels, the pen can wander before a clean line follows it. */
const SLACK = 0.7;
/** Ordered so every density is spread as evenly as a 4x4 cell allows. */
const DITHER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

export const normalizeBrush = (brush: Partial<BrushSettings> | null | undefined): BrushSettings => ({
  kind: BRUSH_KINDS.includes(brush?.kind as BrushKind) ? brush!.kind! : DEFAULT_BRUSH.kind,
  size: Math.max(1, Math.min(MAX_BRUSH_SIZE, Math.round(Number(brush?.size)) || DEFAULT_BRUSH.size)),
  pressure: brush?.pressure !== false,
});

/** Pixels of one touch of the brush. Even sizes extend one pixel further up and left. */
export function stampPixels(at: Point, size: number, square = false): Point[] {
  const start = -Math.floor(size / 2);
  const middle = (size - 1) / 2;
  // A strict circle would turn the 3 px brush into a square.
  const reach = size === 3 ? 1 : (size / 2) ** 2;
  const pixels: Point[] = [];
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      if (!square && (i - middle) ** 2 + (j - middle) ** 2 > reach) continue;
      pixels.push({ x: at.x + start + i, y: at.y + start + j });
    }
  }
  return pixels;
}

/** The brush width for a pressure from 0 to 1, or the full size when there is none. */
export const brushSize = (brush: BrushSettings, pressure: number | null): number => {
  if (brush.kind === 'clean') return 1;
  if (pressure === null || !brush.pressure || brush.kind === 'dither') return brush.size;
  return Math.max(1, Math.round(1 + (brush.size - 1) * pressure));
};

const line = (from: Point, to: Point): Point[] => {
  const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  return Array.from({ length: steps + 1 }, (_, i) => ({
    x: Math.round(from.x + (to.x - from.x) * (steps ? i / steps : 0)),
    y: Math.round(from.y + (to.y - from.y) * (steps ? i / steps : 0)),
  }));
};

const cell = (p: Point): Point => ({ x: Math.floor(p.x), y: Math.floor(p.y) });
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

/** What a step of the stroke changed: pixels to paint and pixels to give back. */
export interface StrokeChange { add: Point[]; remove: Point[] }

export class BrushStroke {
  private covered = new Map<string, Point>();
  /** Cells the pointer went through, in order. Only a clean line needs them all. */
  private path: Point[] = [];
  private anchor: Point | null = null;
  private raw: Point | null = null;
  private pressure: number | null = null;

  constructor(private brush: BrushSettings) {}

  /** Adds a pointer position in sprite coordinates. `pressure` is null for a mouse. */
  public moveTo(point: Point, pressure: number | null = null): StrokeChange {
    this.raw = point;
    const before = this.pressure;
    // Sensors jitter; easing keeps the edge of the stroke from wobbling.
    this.pressure = pressure === null || before === null ? pressure : (before + pressure) / 2;
    return this.advance(this.follow(point), before ?? this.pressure);
  }

  /** Brings a clean line all the way to where the pointer was lifted. */
  public finish(): StrokeChange {
    return this.raw && this.brush.kind === 'clean'
      ? this.advance(this.raw, this.pressure)
      : { add: [], remove: [] };
  }

  public pixels(): Point[] {
    return [...this.covered.values()];
  }

  /** A clean line is pulled like a toy on a string, so a trembling hand does not show. */
  private follow(point: Point): Point {
    if (this.brush.kind !== 'clean' || !this.anchor) return point;
    const dx = point.x - this.anchor.x;
    const dy = point.y - this.anchor.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= SLACK) return this.anchor;
    const pull = (distance - SLACK) / distance;
    return { x: this.anchor.x + dx * pull, y: this.anchor.y + dy * pull };
  }

  private advance(to: Point, startPressure: number | null): StrokeChange {
    this.anchor = to;
    const change: StrokeChange = { add: [], remove: [] };
    const target = cell(to);
    const last = this.path.at(-1);
    const cells = last ? line(last, target) : [target];
    cells.forEach((at, i) => {
      if (this.brush.kind === 'clean') this.addClean(at, change);
      else {
        const t = cells.length > 1 ? i / (cells.length - 1) : 1;
        const pressure = this.pressure === null || startPressure === null
          ? this.pressure
          : startPressure + (this.pressure - startPressure) * t;
        this.stamp(at, pressure, change);
      }
    });
    if (this.brush.kind !== 'clean') this.path = [target];
    return change;
  }

  private stamp(at: Point, pressure: number | null, change: StrokeChange): void {
    const density = pressure === null || !this.brush.pressure ? 8 : pressure < 0.34 ? 4 : pressure < 0.67 ? 8 : 12;
    for (const pixel of stampPixels(at, brushSize(this.brush, pressure), this.brush.kind === 'square')) {
      // The pattern belongs to the canvas, so separate strokes line up.
      if (this.brush.kind === 'dither' && DITHER[(pixel.y & 3) * 4 + (pixel.x & 3)] >= density) continue;
      this.cover(pixel, change);
    }
  }

  private cover(pixel: Point, change: StrokeChange): void {
    const key = `${pixel.x},${pixel.y}`;
    if (this.covered.has(key)) return;
    this.covered.set(key, pixel);
    change.add.push(pixel);
  }

  /** Drops the corner of every L, leaving a line one pixel thick throughout. */
  private addClean(at: Point, change: StrokeChange): void {
    const corner = this.path.at(-1);
    if (corner && same(corner, at)) return;
    const previous = this.path.at(-2);
    if (corner && previous && Math.abs(at.x - previous.x) === 1 && Math.abs(at.y - previous.y) === 1) {
      this.path.pop();
      // Kept if the line had already been through there.
      if (!this.path.some((p) => same(p, corner))) {
        this.covered.delete(`${corner.x},${corner.y}`);
        change.add = change.add.filter((p) => !same(p, corner));
        change.remove.push(corner);
      }
    }
    this.path.push(at);
    this.cover(at, change);
  }
}
