import { beforeEach, describe, expect, it } from 'vitest';
import { decodeDrawing, encodeDrawing } from '../helpers/cel.helper';
import { gatherPieces, planImport } from '../helpers/image.helper';
import { projectService as service } from '../services/project.service';

const layer = (id: string) => service.getState().layers.find((l) => l.id === id)!;
const cel = (id: string, frame = 0) => Object.keys(layer(id).frame_pixels![frame]);
const along = (id: string, read: 'x' | 'drawing') =>
  Array.from({ length: service.getState().meta.total_frames }, (_, frame) => Math.round(service.getPoseAt(id, frame)![read]));

let part: string;
beforeEach(() => {
  service.createNewProject('x', 32, 32, 12);
  part = service.getState().layers[0].id;
  service.setPixel(0, 5, 5, '#ff0000', part);
  service.placeJoint(part, 0, { x: 5, y: 5 });
});

describe('frames of a rigged clip', () => {
  it('keeps what later frames held when the frame of a key goes', () => {
    service.setTotalFrames(8);
    service.addDrawing(part, 3);
    service.setPose(part, 3, { x: 6 });
    const [drawings, places] = [along(part, 'drawing'), along(part, 'x')];
    service.deleteFrame(3);
    expect(along(part, 'drawing')).toEqual(drawings.filter((_, frame) => frame !== 3));
    expect(along(part, 'x')).toEqual(places.filter((_, frame) => frame !== 3));
  });

  it('keeps the frames before when the last one goes', () => {
    service.setTotalFrames(5);
    service.setPose(part, 4, { x: 8, easing: 'linear' });
    service.setPose(part, 0, { easing: 'linear' });
    service.deleteFrame(4);
    expect(along(part, 'x')).toEqual([0, 2, 4, 6]);
  });

  it('duplicates a frame without moving the ones before', () => {
    service.setTotalFrames(10);
    service.setPose(part, 5, { x: 10 });
    const before = along(part, 'x');
    service.duplicateFrame(0);
    expect(along(part, 'x')).toEqual([...before, 0]);
  });
});

describe('gestures and undo', () => {
  it('forgets a drag that is undone halfway', () => {
    service.beginPoseEdit(part, 0, 'move', { x: 5, y: 5 });
    service.updatePoseEdit({ x: 9, y: 5 });
    service.undo();
    service.updatePoseEdit({ x: 12, y: 5 });
    expect(service.finishPoseEdit()).toBe(false);
    expect(service.getPoseAt(part, 0)!.x).toBe(0);
  });

  it('can undo what a layer moves after an undo halfway', () => {
    service.startLayerTranslation(part, 0);
    service.translateLayer(part, 3, 0, 0, false);
    service.undo();
    service.translateLayer(part, 2, 0, 0, true);
    expect(cel(part)).toEqual(['7,5']);
    service.undo();
    expect(cel(part)).toEqual(['5,5']);
  });

  it('does not move the pixels of a rigged part with a plain layer', () => {
    const plain = service.addLayer('plain');
    service.setPixel(0, 10, 10, '#00ff00', plain);
    service.setLayerParent(part, plain);
    service.startLayerTranslation(plain, 0);
    service.translateLayer(plain, 3, 0, 0, true);
    expect([cel(plain), cel(part)]).toEqual([['13,10'], ['5,5']]);
  });
});

describe('pasted poses', () => {
  it('never show a drawing that is gone', () => {
    service.addDrawing(part, 0);
    service.copyPose(0);
    service.undo();
    service.pastePose(0);
    expect(service.getPoseAt(part, 0)!.drawing).toBe(0);
    service.setPixel(0, 8, 8, '#00ff00', part);
    expect(cel(part)).toContain('8,8');
  });

  it('do not go to another project', () => {
    service.copyPose(0);
    service.createNewProject('y', 32, 32, 12);
    expect(service.hasCopiedPose()).toBe(false);
  });
});

describe('drawings past the canvas', () => {
  it('can be painted where the part was moved, saved, undone and resized', () => {
    service.setPose(part, 0, { x: 20 });
    service.setPixels(0, [{ x: 10, y: 5 }, { x: 21, y: 5 }], '#00ff00', part);
    const painted = ['10,5', '21,5', '25,5'];
    expect(cel(part).sort()).toEqual(painted);
    service.setProjectJson(service.getRawJson());
    expect(cel(part).sort()).toEqual(painted);
    service.setCanvasSize(64, 64);
    expect(cel(part)).toHaveLength(3);
    service.undo();
    service.undo();
    expect(cel(part)).toEqual(['25,5']);
  });

  it('only take a box when they need it, and a damaged one is empty', () => {
    expect(encodeDrawing({ '1,1': '#ff0000' }, 4, 4)).not.toHaveProperty('b');
    const far = { '-3,2': '#ff0000', '5,-1': '#00ff00' };
    expect(decodeDrawing(encodeDrawing(far, 4, 4), 4, 4)).toEqual(far);
    expect(decodeDrawing({ p: ['#ff0000'], r: [1, 1], b: [0, 0, 1e9, 1e9] }, 4, 4)).toEqual({});
  });
});

describe('importing', () => {
  it('leaves nothing past the longest clip', () => {
    service.createNewProject('x', 32, 32, 12);
    service.setTotalFrames(200);
    const frames = Array.from({ length: 100 }, () => ({ '1,1': '#ff0000' }));
    service.importLayers({ layers: [{ name: 'a', frames }], colors: [], frames: 100, width: 32, height: 32, cropped: false }, 190);
    const { layers, meta } = service.getState();
    expect(meta.total_frames).toBe(240);
    expect(Math.max(...Object.keys(layers[0].frame_pixels!).map(Number))).toBe(239);
  });

  it('counts the frames that will not fit', () => {
    const raster = { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) };
    const files = Array.from({ length: 250 }, (_, i) => ({ name: `run-${i}`, raster }));
    const plan = planImport(files, { mode: 'frames', columns: 1, rows: 1, reduce: 1, maxColors: 8 }, { width: 8, height: 8 });
    expect(plan.frames).toBe(250);
  });

  it('keeps every pixel of a picture cut into pieces', () => {
    const map: Record<string, string> = {};
    for (let i = 0; i < 70; i++) for (let y = 0; y < 7; y++) map[`${i * 3},${y}`] = '#ff0000';
    map['0,9'] = '#ffffff';
    const pieces = gatherPieces(map);
    expect(pieces).toHaveLength(64);
    expect(pieces[0]).toHaveProperty('0,9');
    expect(Object.assign({}, ...pieces)).toEqual(map);
    expect(gatherPieces({ '1,1': 'a' })).toHaveLength(1);
  });
});
