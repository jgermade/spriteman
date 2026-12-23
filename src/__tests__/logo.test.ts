import { describe, expect, it } from 'vitest';
import { nextClip } from '../helpers/logo.helper';

describe('animated logo', () => {
  it('rests after the intro and waves every few breaths', () => {
    const played = ['intro'];
    for (let i = 0; i < 10; i++) played.push(nextClip(played));
    expect(played.join(' ')).toBe('intro idle idle idle idle wave idle idle idle idle wave');
  });
});
