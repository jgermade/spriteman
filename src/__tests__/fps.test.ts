import { describe, expect, it } from 'vitest';
import { STANDARD_FPS, fpsOptions } from '../helpers/palette.helper';

describe('fpsOptions', () => {
  it('lists a speed of its own in its place, so the field is never empty', () => {
    expect(fpsOptions(10)).toEqual([6, 8, 10, 12, 16, 24, 30]);
    expect(fpsOptions(60).at(-1)).toBe(60);
  });

  it('leaves the usual list alone', () => {
    expect(fpsOptions(12)).toEqual(STANDARD_FPS);
    expect(fpsOptions(NaN)).toEqual(STANDARD_FPS);
    expect(STANDARD_FPS).toHaveLength(6);
  });
});
