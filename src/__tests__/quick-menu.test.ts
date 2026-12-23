import { describe, expect, it } from 'vitest';
import { quickColors } from '../helpers/quick-menu.helper';

describe('colours next to the pointer', () => {
  const base = Array.from({ length: 20 }, (_, i) => `#0000${String(i).padStart(2, '0')}`);

  it('keeps the order of the palette, whatever is painted first', () => {
    const own = ['#AA0000', '#BB0000'];
    const list = quickColors(['#ff00ff', '#000009', '#000002'], base, own);
    expect(list.slice(0, 5)).toEqual(['#000002', '#000009', '#aa0000', '#bb0000', '#ff00ff']);
    expect(quickColors(['#000002', '#ff00ff', '#000009'], base, own)).toEqual(list);
  });

  it('completes a short list with the base palette and never repeats', () => {
    expect(quickColors([], base, [])).toEqual(base.slice(0, 11));
    const many = Array.from({ length: 30 }, (_, i) => `#11${String(i).padStart(2, '0')}00`);
    expect(quickColors(many, base, [])).toHaveLength(30);
    expect(new Set(quickColors(base, base, base)).size).toBe(20);
  });
});
