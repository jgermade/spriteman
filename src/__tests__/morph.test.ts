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

  it('leaves a figure in place when something sprouts from it', () => {
    const body = disc(60, 40, 14, '#220022');
    const breath: PixelMap = {};
    for (let x = 10; x < 47; x++) for (let y = 38; y < 46; y++) breath[`${x},${y}`] = '#00ccff';
    const half = createMorph(body, { ...breath, ...body })!(0.5);
    expect(Object.keys(body).every((key) => half[key] === '#220022')).toBe(true);
    expect(Object.values(half).filter((color) => color === '#00ccff').length).toBeGreaterThan(0);
  });

  it('keeps thin lines whole', () => {
    const chain = (y: number) => Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`${40 + i},${y + (i % 2)}`, '#333333']));
    const half = createMorph({ ...disc(25, 30, 12, '#aa0000'), ...chain(26) }, { ...disc(25, 30, 12, '#aa0000'), ...chain(33) })!(0.4);
    expect(Object.values(half).filter((color) => color === '#333333')).toHaveLength(20);
  });

  it('has nothing to do with an empty drawing', () => {
    expect(createMorph({}, disc(5, 5, 3, '#aa0000'))).toBeNull();
  });

  it('never breaks a thin line that changes size', () => {
    const chain = (height: number): PixelMap => Object.fromEntries(
      Array.from({ length: height }, (_, y) => [`${Math.round(6 * Math.sin(y / 5)) + 10},${y}`, '#111111'])
        .concat(Array.from({ length: 5 }, (_, x) => [`${10 + x},0`, '#111111'])),
    );
    for (const [from, to] of [[40, 18], [18, 40]]) {
      const morph = createMorph(chain(from), chain(to))!;
      for (const t of [0.2, 0.4, 0.6, 0.8]) {
        const rows = new Set(Object.keys(morph(t)).map((key) => Number(key.split(',')[1])));
        expect(rows.size).toBe(Math.max(...rows) - Math.min(...rows) + 1);
      }
    }
  });

  it('does not spill the outline over a trail that appears', () => {
    const figure: PixelMap = {};
    for (let y = 20; y < 60; y++) for (let x = 20; x < 40; x++) figure[`${x},${y}`] = x < 23 || x > 36 || y < 23 || y > 56 ? '#000000' : '#aabbcc';
    const trail: PixelMap = {};
    for (let y = 20; y < 60; y++) for (let x = 40; x < 53; x++) trail[`${x},${y}`] = '#ffffff';
    const morph = createMorph(figure, { ...trail, ...figure })!;
    for (const t of [0.33, 0.67]) {
      const beyond = Object.entries(morph(t)).filter(([key]) => Number(key.split(',')[0]) >= 41);
      expect(beyond.length).toBeGreaterThan(0);
      expect(beyond.filter(([, color]) => color === '#000000')).toHaveLength(0);
    }
  });

  it('does not depend on the order the pixels were painted in', () => {
    // Half of each colour: halfway, the border is exactly as deep in both.
    const drawing = (left: number) => Object.fromEntries(Array.from({ length: 12 * 10 }, (_, i) => {
      const [x, y] = [i % 12, Math.floor(i / 12)];
      return [`${x + left},${y}`, x < 6 ? '#aa0000' : '#0000aa'];
    }));
    const backwards = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).reverse());
    const [a, b] = [drawing(0), drawing(1)];
    for (const t of [0.25, 0.5, 0.75]) expect(createMorph(backwards(a), backwards(b))!(t)).toEqual(createMorph(a, b)!(t));
  });
});
