import { describe, expect, it } from 'vitest';
import { formatSize, parseSize } from '../helpers/palette.helper';
import { canvasService } from '../services/canvas.service';

describe('sizes written by hand', () => {
  it('reads the usual ways of writing one', () => {
    for (const text of ['96x64', '96 × 64', ' 96 X 64 px', '96 64', '96,64', '96*64']) {
      expect(parseSize(text)).toEqual({ width: 96, height: 64 });
    }
    expect(parseSize('96')).toEqual({ width: 96, height: 96 });
    expect(parseSize(formatSize(200, 7))).toEqual({ width: 200, height: 7 });
  });

  it('refuses what cannot be a canvas', () => {
    for (const text of ['', 'big', '0', '3x64', '64x257', '-8x8', '96.5', '96x64x2']) expect(parseSize(text)).toBeNull();
  });
});

describe('zooming to the drawing', () => {
  const view = [800, 600] as const;
  const zoomTo = (area: { left: number; top: number; right: number; bottom: number } | null) => {
    canvasService.toggleFit(area, ...view);
    return canvasService.getZoom();
  };

  it('comes closer, with room around, and goes back the second time', () => {
    canvasService.setCanvasSize(128, 128);
    const art = { left: 10, top: 90, right: 40, bottom: 120 };
    expect(zoomTo(art)).toBe(13); // 30 + 6 on each side in 576 px
    const { x, y } = canvasService.getArtboardOrigin(...view);
    expect([x + 25 * 13, y + 105 * 13]).toEqual([400, 300]);
    expect(zoomTo(art)).toBe(4);
    zoomTo(art);
    expect(zoomTo({ left: 0, top: 0, right: 20, bottom: 20 })).toBeGreaterThan(13);
  });

  it('shows the whole canvas when there is nothing to come closer to', () => {
    canvasService.setCanvasSize(128, 128);
    expect(zoomTo(null)).toBe(4);
    expect(zoomTo({ left: 0, top: 0, right: 128, bottom: 128 })).toBe(4);
  });
});
