import { describe, expect, it } from 'vitest';
import { BrushStroke, brushSize, normalizeBrush, stampPixels } from '../helpers/brush.helper';

const brush = (kind: any, size = 1, pressure = true) => ({ kind, size, pressure });
const at = (x: number, y: number) => ({ x: x + 0.5, y: y + 0.5 });
const draw = (rows: Array<{ x: number; y: number }>) => new Set(rows.map((p) => `${p.x},${p.y}`));

describe('stamps', () => {
  it('has the expected area for each size', () => {
    expect([1, 2, 3, 4, 5].map((size) => stampPixels({ x: 0, y: 0 }, size).length)).toEqual([1, 4, 5, 12, 21]);
    expect(stampPixels({ x: 0, y: 0 }, 3, true)).toHaveLength(9);
  });
});

describe('strokes', () => {
  it('leaves no gaps however far apart the points are', () => {
    const stroke = new BrushStroke(brush('round'));
    stroke.moveTo(at(0, 0));
    stroke.moveTo(at(9, 4));
    const pixels = stroke.pixels();
    expect(pixels).toHaveLength(10);
    pixels.slice(1).forEach((p, i) => expect(Math.abs(p.y - pixels[i].y)).toBeLessThanOrEqual(1));
  });

  it('gets wider with pressure and ignores it for a mouse or when disabled', () => {
    expect([0, 0.5, 1].map((p) => brushSize(brush('round', 5), p))).toEqual([1, 3, 5]);
    expect(brushSize(brush('round', 5), null)).toBe(5);
    expect(brushSize(brush('round', 5, false), 0.1)).toBe(5);
  });

  it('changes width gradually along one fast movement', () => {
    const stroke = new BrushStroke(brush('square', 9));
    stroke.moveTo(at(0, 20), 0);
    stroke.moveTo(at(30, 20), 1);
    const width = (x: number) => stroke.pixels().filter((p) => p.x === x).length;
    expect(width(3)).toBeLessThan(width(28));
  });

  it('dithers on a fixed canvas pattern, denser when pressing harder', () => {
    const cover = (pressure: number | null) => {
      const stroke = new BrushStroke(brush('dither', 8));
      stroke.moveTo(at(8, 8), pressure);
      return draw(stroke.pixels());
    };
    const [light, medium, hard] = [cover(0.1), cover(0.5), cover(1)];
    expect(light.size).toBeLessThan(medium.size);
    expect(medium.size).toBeLessThan(hard.size);
    for (const key of medium) {
      const [x, y] = key.split(',').map(Number);
      expect((x + y) % 2).toBe(0);
    }
    expect(cover(null)).toEqual(medium);
  });
});

describe('clean line', () => {
  it('removes double corners and reports what to give back', () => {
    const stroke = new BrushStroke(brush('clean'));
    const shown = new Set<string>();
    const apply = ({ add, remove }: any) => {
      for (const p of add) shown.add(`${p.x},${p.y}`);
      for (const p of remove) shown.delete(`${p.x},${p.y}`);
    };
    for (let i = 0; i < 8; i++) {
      apply(stroke.moveTo(at(i, i)));
      apply(stroke.moveTo(at(i + 1, i)));
    }
    apply(stroke.finish());
    const path = stroke.pixels();
    expect(shown).toEqual(draw(path));
    for (const p of path) {
      const beside = path.filter((q) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y) === 1);
      const corner = beside.some((q) => q.x === p.x) && beside.some((q) => q.y === p.y);
      expect(corner).toBe(false);
    }
  });

  it('hides a tremor and still ends where the pen was lifted', () => {
    const stroke = new BrushStroke(brush('clean'));
    stroke.moveTo(at(0, 5));
    for (let x = 1; x <= 20; x++) stroke.moveTo({ x: x + 0.5, y: 5.5 + (x % 2 ? 0.6 : -0.6) });
    stroke.moveTo(at(21, 5));
    stroke.finish();
    expect(new Set(stroke.pixels().map((p) => p.y)).size).toBe(1);
    expect(stroke.pixels().at(-1)).toEqual({ x: 21, y: 5 });
  });

  it('keeps a crossing when a later corner is dropped on it', () => {
    const stroke = new BrushStroke(brush('clean'));
    for (const [x, y] of [[0, 2], [4, 2], [4, 0], [2, 0], [2, 2], [3, 3]]) stroke.moveTo(at(x, y));
    stroke.finish();
    expect(draw(stroke.pixels()).has('2,2')).toBe(true);
  });
});

it('repairs damaged settings', () => {
  expect(normalizeBrush({ kind: 'x' as any, size: 900 })).toEqual({ kind: 'round', size: 16, pressure: true });
  expect(normalizeBrush(null)).toEqual({ kind: 'round', size: 1, pressure: true });
});
