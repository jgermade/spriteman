import { describe, expect, it } from 'vitest';
import { createMorph } from '../helpers/morph.helper';
import type { PixelMap } from '../helpers/cel.helper';

const disc = (cx: number, cy: number, r: number, color: string): PixelMap => {
  const out: PixelMap = {};
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) if (Math.hypot(x - cx, y - cy) <= r) out[`${x},${y}`] = color;
  return out;
};
const overlap = (a: PixelMap, b: PixelMap) => {
  const shared = Object.keys(a).filter((key) => key in b).length;
  return shared / (Object.keys(a).length + Object.keys(b).length - shared);
};

describe('morph of two drawings', () => {
  it('starts and ends on the drawings themselves', () => {
    const [a, b] = [{ ...disc(20, 20, 9, '#aa0000'), '18,18': '#ffffff' }, { ...disc(40, 30, 14, '#0000aa'), '42,30': '#ffffff' }];
    const morph = createMorph(a, b)!;
    expect(morph(0)).toEqual(a);
    expect(morph(1)).toEqual(b);
  });

  it('goes through the shapes in between, without inventing colours', () => {
    const morph = createMorph(disc(20, 20, 8, '#aa0000'), disc(40, 40, 16, '#0000aa'))!;
    expect(overlap(morph(0.5), disc(30, 30, 12, '#000000'))).toBeGreaterThan(0.93);
    expect(Object.values(morph(0.5)).every((color) => ['#aa0000', '#0000aa'].includes(color))).toBe(true);
  });

  it('has nothing to do with an empty drawing', () => {
    expect(createMorph({}, disc(5, 5, 3, '#aa0000'))).toBeNull();
  });
});
