import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearColor, countColors, detectEnlargement, findBackground, groupFrames, guessGrid, looksLikeFrames, planImport, reduceRaster, splitPieces, type Raster,
} from '../helpers/image.helper';
import { projectService } from '../services/project.service';

const raster = (width: number, height: number, color: (x: number, y: number) => number[] | null): Raster => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(color(x, y) || [0, 0, 0, 0], (y * width + x) * 4);
  return { width, height, data };
};
const red = [200, 0, 0, 255];
/** Four 20 x 16 cells with a figure that grows; the last cell of a second row is empty. */
const sheet = (rows = 1) => raster(80, 16 * rows, (x, y) => {
  const [cell, row] = [Math.floor(x / 20), Math.floor(y / 16)];
  if (row === 1 && cell === 3) return null;
  return x % 20 >= 5 && x % 20 < 9 + cell && y % 16 >= 4 && y % 16 < 14 ? red : null;
});
const options = { mode: 'image' as const, columns: 1, rows: 1, reduce: 1, maxColors: Infinity };

describe('reading pictures', () => {
  it('guesses the grid of a sheet', () => {
    expect(guessGrid(sheet())).toEqual({ columns: 4, rows: 1 });
    expect(guessGrid(sheet(2))).toEqual({ columns: 4, rows: 2 });
    expect(guessGrid(raster(32, 32, () => red))).toEqual({ columns: 1, rows: 1 });
  });

  it('recovers enlarged pixel art', () => {
    const small = raster(12, 9, (x, y) => (x + y) % 3 ? [x * 20, y * 20, 90, 255] : null);
    const large = raster(48, 36, (x, y) => {
      const at = (Math.floor(y / 4) * 12 + Math.floor(x / 4)) * 4;
      return [...small.data.slice(at, at + 4)];
    });
    expect(detectEnlargement(large)).toBe(4);
    expect(reduceRaster(large, 4)).toEqual(small);
  });

  it('removes a flat background', () => {
    const picture = raster(10, 10, (x, y) => (x > 3 && x < 7 && y > 3 && y < 7 ? red : [255, 0, 255, 255]));
    expect(findBackground(picture)).toBe(0xff00ff);
    expect(countColors(clearColor(picture, 0xff00ff))).toBe(1);
    expect(findBackground(sheet())).toBeNull();
  });
});

describe('planning an import', () => {
  it('cuts frames, drops the empty tail and centres them', () => {
    const plan = planImport([{ name: 'walk', raster: sheet(2) }], { ...options, mode: 'sheet', columns: 4, rows: 2 }, { width: 32, height: 32 });
    expect(plan).toMatchObject({ frames: 7, width: 32, height: 32, colors: ['#c80000'], cropped: false });
    expect(plan.layers).toHaveLength(1);
    expect(plan.layers[0].frames.map((frame) => Object.keys(frame).length)).toEqual([40, 50, 60, 70, 40, 50, 60]);
    expect(plan.layers[0].frames[0]['11,12']).toBe('#c80000');
  });

  it('grows the canvas to a standard size and says when that is not enough', () => {
    const size = (side: number) => planImport([{ name: 'a', raster: raster(side, 40, () => red) }], options, { width: 32, height: 32 });
    expect(size(150)).toMatchObject({ width: 256, height: 256, cropped: false });
    expect(size(300)).toMatchObject({ width: 256, height: 256, cropped: true });
  });

  it('limits the colours', () => {
    const picture = raster(64, 64, (x, y) => [x * 4, y * 4, 128, 255]);
    const plan = planImport([{ name: 'a', raster: picture }], { ...options, maxColors: 16 }, { width: 64, height: 64 });
    expect(plan.colors).toHaveLength(16);
    expect(Object.keys(plan.layers[0].frames[0])).toHaveLength(64 * 64);
  });

  it('makes a layer of every loose piece', () => {
    const picture = raster(30, 12, (x, y) => ((x < 4 || (x > 10 && x < 20)) && y < 8 ? red : x === 28 && y === 11 ? red : null));
    const plan = planImport([{ name: 'arm', raster: picture }], { ...options, mode: 'pieces' }, { width: 32, height: 32 });
    expect(plan.layers.map(({ name, frames }) => [name, Object.keys(frames[0]).length])).toEqual([['arm_1', 32], ['arm_2', 72]]);
    expect(splitPieces({ '0,0': 'a', '1,1': 'a', '2,2': 'a', '3,3': 'a', '4,4': 'a', '5,5': 'a' })).toHaveLength(1);
  });

  it('turns numbered files into the frames of a layer per animation', () => {
    const file = (name: string, width = 8, height = 8) => ({ name, raster: raster(width, height, () => red) });
    const files = [file('run-10'), file('run-2'), file('idle (1)'), file('run-1'), file('idle (2)')];
    expect(groupFrames(files).map(({ name, items }) => [name, items.map((item) => item.name)]))
      .toEqual([['run', ['run-1', 'run-2', 'run-10']], ['idle', ['idle (1)', 'idle (2)']]]);
    expect(looksLikeFrames(files)).toBe(true);
    const plan = planImport(files, { ...options, mode: 'frames' }, { width: 16, height: 16 });
    expect(plan.layers.map(({ name, frames }) => [name, frames.length])).toEqual([['run', 3], ['idle', 2]]);
    expect(plan.frames).toBe(3);
    // Parts of a character, a single picture and different sizes are not an animation.
    expect(looksLikeFrames([file('arm'), file('leg')])).toBe(false);
    expect(looksLikeFrames([file('hero-1')])).toBe(false);
    expect(looksLikeFrames([file('part-1'), file('part-2', 12)])).toBe(false);
  });

  it('stands frames of different sizes on the same floor', () => {
    const file = (name: string, width: number, height: number) => ({ name, raster: raster(width, height, () => red) });
    const { layers } = planImport([file('a1', 4, 4), file('a2', 8, 10)], { ...options, mode: 'frames' }, { width: 16, height: 16 });
    const bottoms = layers[0].frames.map((frame) => Math.max(...Object.keys(frame).map((key) => Number(key.split(',')[1]))));
    expect(bottoms[0]).toBe(bottoms[1]);
    expect(Object.keys(layers[0].frames[0])).toHaveLength(16);
  });
});

describe('importing into a project', () => {
  beforeEach(() => {
    projectService.setProjectJson(projectService.createNewProject('import', 16, 16, 12));
    projectService.clearHistory();
  });

  it('adds everything in one undo step and survives a reload', () => {
    const plan = planImport([{ name: 'walk', raster: sheet() }], { ...options, mode: 'sheet', columns: 4 }, { width: 16, height: 16 });
    projectService.importLayers(plan, 0);
    const { meta, layers, colors } = projectService.state;
    expect([meta.total_frames, layers.length, layers[0].name, colors.includes('#c80000')]).toEqual([4, 1, 'walk', true]);
    const id = layers[0].id;
    expect([0, 1, 2, 3].map((f) => projectService.getLayerFramePixels(id, f))).toEqual(plan.layers[0].frames);
    projectService.setProjectJson(projectService.getRawJson());
    expect(projectService.getFrameComposite(3)).toEqual(plan.layers[0].frames[3]);
  });

  it('keeps the existing artwork, starts on the current frame and undoes at once', () => {
    projectService.setPixels(0, [{ x: 1, y: 1 }], '#111111');
    projectService.setTotalFrames(3);
    const before = projectService.getRawJson();
    const plan = planImport([{ name: 'fx', raster: sheet() }], { ...options, mode: 'sheet', columns: 4 }, { width: 16, height: 16 });
    projectService.importLayers(plan, 2);
    expect(projectService.state.layers.map((l) => l.name)).toHaveLength(2);
    expect(projectService.state.meta.total_frames).toBe(6);
    expect(Object.keys(projectService.getLayerFramePixels(projectService.state.layers[1].id, 1) || {})).toHaveLength(0);
    projectService.undo();
    expect(JSON.parse(projectService.getRawJson()).layers).toEqual(JSON.parse(before).layers);
    expect(projectService.state.meta.total_frames).toBe(3);
  });
});
