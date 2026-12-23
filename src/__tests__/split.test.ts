import { beforeEach, describe, expect, it } from 'vitest';
import { fillGaps, lassoFilter } from '../helpers/split.helper';
import type { PixelMap } from '../helpers/cel.helper';
import { projectService } from '../services/project.service';

const block = (left: number, top: number, right: number, bottom: number, color: string): PixelMap => {
  const out: PixelMap = {};
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) out[`${x},${y}`] = color;
  return out;
};
const at = (map: PixelMap) => Object.keys(map).map((key) => { const [x, y] = key.split(',').map(Number); return { x, y }; });
const square = (left: number, top: number, right: number, bottom: number) => [
  { x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom },
];

describe('lasso', () => {
  it('takes the pixels whose centre is inside, whatever the direction', () => {
    const triangle = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }];
    for (const inside of [lassoFilter(triangle), lassoFilter([...triangle].reverse())]) {
      expect([inside(1, 1), inside(8, 0), inside(8, 8), inside(-1, 2)]).toEqual([true, true, false, false]);
    }
  });

  it('fills gaps inside the figure but not what stuck out of it', () => {
    const body = block(0, 0, 9, 9, '#111111');
    const taken = { ...block(4, 4, 5, 5, '#ff0000'), ...block(10, 4, 12, 5, '#ff0000') };
    for (const key of Object.keys(taken)) delete body[key];
    const filled = fillGaps(body, taken);
    expect(filled['4,4']).toBe('#111111');
    expect(filled['11,4']).toBeUndefined();
    expect(Object.keys(filled)).toHaveLength(100);
  });
});

describe('moving artwork to another layer', () => {
  let source: string;
  const options = { target: null, color: null, frame: 0, fill: false };
  beforeEach(() => {
    projectService.setProjectJson(projectService.createNewProject('split', 16, 16, 12));
    source = projectService.state.layers[0].id;
    projectService.setPixels(0, at(block(0, 0, 9, 9, '')), '#111111', source);
    projectService.setPixels(0, at(block(2, 2, 3, 3, '')), '#ff0000', source);
    projectService.setTotalFrames(3);
    projectService.clearHistory();
  });
  const count = (id: string, frame: number) => Object.keys(projectService.getLayerFramePixels(id, frame) || {}).length;

  it('creates the layer, keeps the picture and undoes in one step', () => {
    const before = projectService.getFrameComposite(0);
    const made = projectService.splitToLayer(source, square(0, 0, 5, 10), options)!;
    expect([count(source, 0), count(made, 0), count(made, 1)]).toEqual([50, 50, 0]);
    expect(projectService.getFrameComposite(0)).toEqual(before);
    expect(projectService.state.selectedLayerId).toBe(source);
    projectService.undo();
    expect([projectService.state.layers.length, count(source, 0)]).toEqual([1, 100]);
  });

  it('takes one colour on every frame and fills the gap', () => {
    const made = projectService.splitToLayer(source, square(0, 0, 16, 16), { ...options, color: '#ff0000', frame: null, fill: true })!;
    for (const frame of [0, 1, 2]) {
      expect([count(source, frame), count(made, frame)]).toEqual([100, 4]);
      expect(projectService.getLayerFramePixels(source, frame)['2,2']).toBe('#111111');
    }
    expect(projectService.splitToLayer(source, square(0, 0, 16, 16), { ...options, target: made, color: '#ff0000' })).toBeNull();
  });

  it('keeps the picture when touching colours are moved one after the other', () => {
    projectService.setPixels(0, at(block(4, 2, 5, 3, '')), '#00ff00', source);
    const before = projectService.getFrameComposite(0);
    const all = square(0, 0, 16, 16);
    const made = projectService.splitToLayer(source, all, { ...options, color: '#ff0000', fill: true })!;
    projectService.splitToLayer(source, all, { ...options, target: made, color: '#00ff00', fill: true });
    expect(projectService.getFrameComposite(0)).toEqual(before);
    expect(count(source, 0)).toBe(100);
  });

  it('does not cover what it moves to a layer behind', () => {
    const front = projectService.addLayer('front');
    projectService.setPixels(0, at(block(0, 0, 9, 9, '')), '#222222', front);
    projectService.setPixels(0, at(block(4, 4, 5, 5, '')), '#ff0000', front);
    const before = projectService.getFrameComposite(0);
    projectService.splitToLayer(front, square(4, 4, 6, 6), { ...options, target: source, fill: true });
    expect(projectService.getFrameComposite(0)).toEqual(before);
    expect(count(front, 0)).toBe(96);
  });

  it('leaves rigged layers alone', () => {
    projectService.placeJoint(source, 0, { x: 4, y: 4 });
    expect(projectService.splitToLayer(source, square(0, 0, 9, 9), options)).toBeNull();
  });
});
