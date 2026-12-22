import { beforeEach, describe, expect, it } from 'vitest';
import { feetPoint, pixelBounds, resizeShift } from '../helpers/bounds.helper';
import { buildSpriteSheets } from '../helpers/export.helper';
import { buildZip, crc32 } from '../helpers/zip.helper';
import { projectService as service } from '../services/project.service';

const paint = (points: number[][], frame = 0, layer?: string) =>
  service.setPixels(frame, points.map(([x, y]) => ({ x, y })), '#ff0000', layer);
const pixels = (frame = 0) => Object.keys(service.getFrameComposite(frame)).sort();

beforeEach(() => {
  service.setProjectJson(service.createNewProject('sizes', 32, 32, 12));
  service.clearHistory();
});

describe('bounds', () => {
  it('measures artwork and finds the feet', () => {
    expect(pixelBounds([{}, {}])).toBeNull();
    expect(pixelBounds([{ '3,4': 'a' }, { '6,9': 'a' }])).toEqual({ left: 3, top: 4, right: 7, bottom: 10 });
    // A sword sticking out high up does not move the anchor off the feet.
    expect(feetPoint({ '10,29': 'a', '13,29': 'a', '12,0': 'a', '30,5': 'a' })).toEqual({ x: 12, y: 30 });
  });

  it('keeps the anchor in proportion, but the artwork inside first', () => {
    expect(resizeShift(16, 32, 64, 10, 20)).toBe(16);
    expect(resizeShift(16, 32, 16, 8, 24)).toBe(-8);
    expect(resizeShift(16, 32, 16, 1, 15)).toBe(-1);
  });
});

describe('canvas size', () => {
  it('grows around the anchor and comes back without losses', () => {
    paint([[16, 31], [10, 5]]);
    service.setCanvasSize(64, 64);
    expect(pixels()).toEqual(['26,37', '32,63']);
    expect(service.getAnchor()).toEqual({ x: 32, y: 64 });
    service.setCanvasSize(32, 32);
    expect(pixels()).toEqual(['10,5', '16,31']);
  });

  it('moves every clip by the same amount', () => {
    paint([[16, 31]]);
    const first = service.getState().activeAnimationId;
    service.addAnimation('attack');
    paint([[20, 31]]);
    service.setCanvasSize(64, 64);
    expect(pixels()).toEqual(['36,63']);
    service.selectAnimation(first);
    expect(pixels()).toEqual(['32,63']);
  });

  it('says what would be cropped, and undo brings it back', () => {
    paint([[2, 31], [29, 31]]);
    expect(service.planCanvasResize(64, 64).cropped).toEqual([]);
    expect(service.planCanvasResize(16, 16).cropped).toEqual(['idle']);
    service.setCanvasSize(16, 16);
    service.undo();
    expect(pixels()).toEqual(['2,31', '29,31'].sort());
    expect(service.getState().meta.canvas_width).toBe(32);
  });

  it('moves rigged sprites, joints included, without changing how they look', () => {
    paint([[16, 20], [16, 21], [16, 22], [16, 23]]);
    const id = service.getState().layers[0].id;
    service.placeJoint(id, 0, { x: 16, y: 20 });
    service.setPose(id, 0, { rotation: 90 });
    const before = pixels().map((key) => key.split(',').map(Number));
    service.setCanvasSize(64, 64);
    expect(pixels()).toEqual(before.map(([x, y]) => `${x + 16},${y + 32}`).sort());
  });

  it('saves the anchor', () => {
    service.setAnchor(12, 28);
    service.setProjectJson(service.getRawJson());
    expect(service.getAnchor()).toEqual({ x: 12, y: 28 });
    service.setProjectJson(service.createNewProject('other', 32, 32, 12));
    expect(service.getAnchor()).toEqual({ x: 16, y: 32 });
  });
});

describe('sprite sheets', () => {
  it('trims each clip on its own and keeps the anchor in place', () => {
    paint([[14, 20], [17, 31]]);
    service.addAnimation('idle');
    paint([[4, 10], [27, 31]]);
    const { images, data } = buildSpriteSheets(service.getRawJson());
    expect(images.map(({ name, width, height }) => [name, width, height]))
      .toEqual([['idle.png', 4, 12], ['idle_2.png', 24, 22]]);
    expect(data.animations.idle.anchor).toEqual({ x: 2, y: 12 });
    expect(data.animations.idle_2.anchor).toEqual({ x: 12, y: 22 });
    expect(buildSpriteSheets(service.getRawJson(), true).images).toHaveLength(1);
  });

  it('uses the latest artwork of a shared sprite in clips that are not open', () => {
    paint([[16, 20]]);
    const id = service.getState().layers[0].id;
    service.placeJoint(id, 0, { x: 16, y: 20 });
    service.addAnimation('attack');
    service.setPose(id, 0, { x: 2 });
    paint([[18, 19]], 0, id);
    service.refreshAllClips();
    expect(buildSpriteSheets(service.getRawJson()).data.animations.idle.frame_height).toBe(2);
  });

  it('writes a valid zip', () => {
    const text = new TextEncoder().encode('123456789');
    expect(crc32(text)).toBe(0xcbf43926);
    const zip = buildZip([{ name: 'a.txt', data: text }]);
    expect([...zip.slice(0, 4)]).toEqual([0x50, 0x4b, 3, 4]);
    expect(zip).toHaveLength(30 + 5 + 9 + 46 + 5 + 22);
  });
});
