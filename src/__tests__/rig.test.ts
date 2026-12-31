import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyMatrix, bakeDrawing, computeSway, IDENTITY, jointCentre, localMatrix, oppositeName,
  PoseKey, REST_POSE, RigContext, RigLayer, samplePose, solveReach, unbakeEdit, worldMatrix,
} from '../helpers/rig.helper';
import { readActiveAnimation } from '../helpers/export.helper';
import { projectService } from '../services/project.service';

const key = (frame: number, pose: Partial<PoseKey> = {}): PoseKey => ({ ...REST_POSE, frame, easing: 'linear', ...pose });
const block = (left: number, top: number, right: number, bottom: number, color = '#ff0000') => {
  const pixels: Record<string, string> = {};
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) pixels[`${x},${y}`] = color;
  return pixels;
};
const points = (pixels: Record<string, string>) =>
  Object.keys(pixels).map((k) => { const [x, y] = k.split(',').map(Number); return { x, y }; });

describe('pose sampling', () => {
  it('interpolates, holds the ends and never blends drawings', () => {
    const keys = [key(0), key(4, { rotation: 360, drawing: 1 })];
    expect(samplePose(keys, 2, 8)).toMatchObject({ rotation: 180, drawing: 0 });
    expect(samplePose(keys, 7, 8)).toMatchObject({ rotation: 360, drawing: 1 });
  });

  it('closes a loop without unwinding a full spin', () => {
    const keys = [key(0), key(4, { rotation: 360 })];
    expect(samplePose(keys, 6, 8, true).rotation).toBe(360);
    expect(samplePose([key(0), key(4, { y: 8 })], 6, 8, true).y).toBe(4);
  });
});

describe('baking', () => {
  it('copies unposed artwork exactly and rotates a quarter turn without losing area', () => {
    const drawing = block(8, 4, 9, 9);
    expect(bakeDrawing(drawing, IDENTITY, 16, 16)).toEqual(drawing);
    const rig = { joint: { x: 8, y: 4 }, drawings: [drawing] };
    const turned = bakeDrawing(drawing, localMatrix(rig, { ...REST_POSE, rotation: 90 }), 16, 16);
    // Clockwise on screen: a limb hanging down swings to the left.
    expect(Object.keys(turned).length).toBe(12);
    expect(Math.min(...points(turned).map((p) => p.x))).toBe(3);
  });

  it('carries paint from a rotated frame back without pinholes', () => {
    const drawing = block(6, 6, 9, 13);
    const rig = { joint: { x: 7, y: 7 }, drawings: [drawing] };
    const matrix = localMatrix(rig, { ...REST_POSE, rotation: 35 });
    const before = bakeDrawing(drawing, matrix, 20, 20);
    const after = Object.fromEntries(Object.keys(before).map((k) => [k, '#00ff00']));
    const next = unbakeEdit(drawing, matrix, before, after, 20, 20)!;
    for (const k of Object.keys(bakeDrawing(next, matrix, 20, 20))) expect(bakeDrawing(next, matrix, 20, 20)[k]).toBe('#00ff00');
  });
});

describe('painting on a turned sprite', () => {
  it('keeps thin diagonal strokes closed', () => {
    const rig = { joint: { x: 32, y: 32 }, drawings: [{}] };
    for (const rotation of [12, 20, 33, 47]) {
      const matrix = localMatrix(rig, { ...REST_POSE, rotation });
      const stroke: Record<string, string> = {};
      for (let i = 0; i < 24; i++) stroke[`${18 + i},${20 + Math.floor(i / 2)}`] = '#ffffff';
      const baked = bakeDrawing(unbakeEdit({}, matrix, {}, stroke, 64, 64)!, matrix, 64, 64);
      expect(Object.keys(stroke).filter((k) => !baked[k])).toEqual([]);
    }
  });

  it('never flattens a flip into a sliver', () => {
    const keys = [key(0), key(4, { scale_x: -1 })];
    const widths = [0, 1, 2, 3, 4].map((frame) => samplePose(keys, frame, 5).scale_x);
    expect(widths.every((w) => Math.abs(w) >= 0.45)).toBe(true);
    expect(widths[1]).toBeGreaterThan(0);
    expect(widths[2]).toBeLessThan(0);
  });
});

describe('solver', () => {
  const chain = (flip = 1): RigContext => {
    const part = (id: string, parent_id: string | null, y: number, pose: Partial<PoseKey> = {}): RigLayer => ({
      id, parent_id, rig: { joint: { x: 16, y }, drawings: [block(15, y, 17, y + 8)] }, poses: [key(0, pose)],
    });
    return {
      layers: [part('body', null, 4, { scale_x: flip }), part('thigh', 'body', 8, { rotation: 20 }), part('shin', 'thigh', 16, { rotation: 10 })],
      total: 1, loop: false,
    };
  };

  for (const flip of [1, -1]) {
    it(`lands the grabbed point on the target (facing ${flip})`, () => {
      const context = chain(flip);
      const [, thigh, shin] = context.layers;
      const grabbed = { x: 16.5, y: 24 };
      const target = { x: 20, y: 20 };
      const turn = solveReach(context, shin, 0, grabbed, target)!;
      thigh.poses![0].rotation += turn.upper;
      shin.poses![0].rotation += turn.lower;
      const landed = applyMatrix(worldMatrix(context, shin, 0), grabbed);
      expect(landed.x).toBeCloseTo(target.x, 3);
      expect(landed.y).toBeCloseTo(target.y, 3);
    });
  }

  it('makes a swaying part lag behind its carrier and settle', () => {
    const context: RigContext = {
      total: 24, loop: false,
      layers: [
        { id: 'head', parent_id: null, rig: { joint: { x: 8, y: 8 }, drawings: [block(6, 6, 9, 9)] }, poses: [key(0), key(3, { x: 12 })] },
        { id: 'hair', parent_id: 'head', rig: { joint: { x: 8, y: 8 }, drawings: [block(8, 8, 8, 16)], sway: 0.8 }, poses: [] },
      ],
    };
    const angles = computeSway(context).get('hair')!;
    // Moving right leaves the tip on the left, a clockwise turn on screen.
    expect(angles[3]).toBeGreaterThan(5);
    expect(Math.abs(angles[23])).toBeLessThan(2);
    expect(jointCentre(context.layers[1].rig!)).toEqual({ x: 8.5, y: 8.5 });
  });

  it('pairs limbs by name', () => {
    expect(oppositeName('arm_front')).toBe('arm_back');
    expect(oppositeName('Pierna izq')).toBe('pierna der');
    expect(oppositeName('Torso')).toBeNull();
  });
});

describe('rig editing', () => {
  let body: string;
  let arm: string;

  beforeEach(() => {
    projectService.setProjectJson(projectService.createNewProject('rig', 32, 32, 12));
    projectService.clearHistory();
    body = projectService.state.layers[0].id;
    projectService.setPixels(0, points(block(12, 8, 19, 20)), '#0000ff', body);
    arm = projectService.addLayer('arm_front');
    projectService.setPixels(0, points(block(15, 10, 17, 18)), '#ff0000', arm);
    projectService.placeJoint(body, 0, { x: 16, y: 14 });
    projectService.placeJoint(arm, 0, { x: 16, y: 11 });
  });

  const armAt = (frame: number) => projectService.getLayerFramePixels(arm, frame);

  it('attaches a part to the artwork under its joint', () => {
    expect(projectService.state.layers.find((l) => l.id === arm)!.parent_id).toBe(body);
    expect(armAt(0)).toEqual(block(15, 10, 17, 18));
  });

  it('is posed halfway in a frame that keeps what does not change', () => {
    projectService.setTotalFrames(2);
    projectService.beginPoseEdit(arm, 1, 'rotate', { x: 16.5, y: 18 });
    projectService.updatePoseEdit({ x: 10, y: 15 });
    projectService.updatePoseEdit({ x: 9, y: 11.5 });
    projectService.finishPoseEdit();
    const [before, after] = [{ ...armAt(0) }, { ...armAt(1) }];

    expect(projectService.insertUnchangedFrame(0)).toBe(1);
    expect(armAt(0)).toEqual(before);
    expect(armAt(2)).toEqual(after);
    expect(Object.keys(armAt(1)).length).toBeGreaterThan(0);
    expect(armAt(1)).not.toEqual(before);
    expect(armAt(1)).not.toEqual(after);
  });

  it('interpolates one gesture across the clip and undoes it in one step', () => {
    projectService.setTotalFrames(5);
    projectService.beginPoseEdit(arm, 4, 'rotate', { x: 16.5, y: 18 });
    projectService.updatePoseEdit({ x: 10, y: 15 });
    projectService.updatePoseEdit({ x: 9, y: 11.5 });
    projectService.finishPoseEdit();
    expect(projectService.state.layers.find((l) => l.id === arm)!.poses!.map((k) => [k.frame, k.rotation])).toEqual([[0, 0], [4, 90]]);
    expect(armAt(2)).not.toEqual(armAt(0));
    projectService.undo();
    expect(armAt(4)).toEqual(armAt(0));
  });

  it('carries children, and survives a save, a reload and an export', () => {
    projectService.setTotalFrames(3);
    projectService.setPose(body, 2, { x: 5 });
    expect(armAt(2)).toEqual(block(20, 10, 22, 18));
    const json = projectService.getRawJson();
    const exported = readActiveAnimation(json).frames[2];
    projectService.setProjectJson(json);
    expect(armAt(2)).toEqual(block(20, 10, 22, 18));
    expect(exported).toEqual(projectService.getFrameComposite(2));
  });

  it('retouches the shared drawing when painting on any frame', () => {
    projectService.setTotalFrames(3);
    projectService.setPose(body, 2, { x: 5 });
    projectService.setPixels(2, [{ x: 21, y: 12 }], '#ffffff', arm);
    expect(armAt(0)['16,12']).toBe('#ffffff');
    projectService.undo();
    expect(armAt(0)['16,12']).toBe('#ff0000');
    expect(armAt(2)['21,12']).toBe('#ff0000');
  });

  it('keeps alternative drawings apart', () => {
    projectService.setTotalFrames(4);
    projectService.addDrawing(arm, 2);
    projectService.setPixels(2, [{ x: 16, y: 12 }], '#ffffff', arm);
    expect(armAt(1)['16,12']).toBe('#ff0000');
    expect(armAt(3)['16,12']).toBe('#ffffff');
  });

  it('fills the frames between two drawings with changing shapes', () => {
    projectService.setTotalFrames(5);
    projectService.addDrawing(arm, 4);
    projectService.setPixels(4, points(block(15, 19, 17, 26)), '#ff0000', arm);
    projectService.setPose(arm, 4, { x: 4, easing: 'linear' });
    projectService.setPose(arm, 0, { easing: 'linear' });
    projectService.selectLayer(arm);
    expect(projectService.getRigView(4).canInbetween).toBe(false);
    expect(projectService.getRigView(2).canInbetween).toBe(true);
    const ends = [armAt(0), armAt(4)];
    expect(projectService.inbetweenDrawings(arm, 2)).toBe(true);
    const sizes = [0, 1, 2, 3, 4].map((f) => Object.keys(armAt(f)).length);
    expect(sizes).toEqual([27, 33, 39, 45, 51]);
    expect(Object.keys(armAt(2)).every((key) => Number(key.split(',')[0]) >= 17)).toBe(true);
    expect([armAt(0), armAt(4)]).toEqual(ends);
    expect(projectService.inbetweenDrawings(arm, 2)).toBe(false);
    projectService.undo();
    expect(armAt(2)).toEqual(block(17, 10, 19, 18));
  });

  it('spreads the frames of a clip and fills all of them in one step', () => {
    const layer = projectService.addLayer('sheet');
    projectService.setTotalFrames(3);
    [4, 8, 12].forEach((size, f) => projectService.setPixels(f, points(block(2, 2, 1 + size, 5)), '#111111', layer));
    projectService.placeJoint(layer, 0, { x: 2, y: 2 });
    const widths = () => Array.from({ length: projectService.state.meta.total_frames }, (_, f) =>
      Object.keys(projectService.getLayerFramePixels(layer, f)).length / 4);
    projectService.spreadFrames(2);
    expect(widths()).toEqual([4, 4, 8, 8, 12]);
    expect(armAt(4)).toEqual(armAt(0));
    projectService.selectLayer(layer);
    expect(projectService.getRigView(0).canInbetweenAll).toBe(true);
    projectService.inbetweenClip(layer);
    expect(widths()).toEqual([4, 6, 8, 10, 12]);
    expect(projectService.getRigView(0).canInbetweenAll).toBe(false);
    projectService.undo();
    expect(widths()).toEqual([4, 4, 8, 8, 12]);
    projectService.undo();
    expect(widths()).toEqual([4, 8, 12]);
  });

  it('uses a part drawn on one frame along the whole clip', () => {
    projectService.setTotalFrames(3);
    const layer = projectService.addLayer('late');
    projectService.setPixels(1, [{ x: 1, y: 1 }], '#111111', layer);
    projectService.placeJoint(layer, 1, { x: 1, y: 1 });
    for (const frame of [0, 1, 2]) expect(projectService.getLayerFramePixels(layer, frame)).toEqual({ '1,1': '#111111' });
  });

  it('keeps frame-by-frame artwork when a layer becomes a part', () => {
    const layer = projectService.addLayer('drawn');
    projectService.setTotalFrames(3);
    projectService.setPixels(0, [{ x: 1, y: 1 }], '#111111', layer);
    projectService.setPixels(1, [{ x: 2, y: 2 }], '#222222', layer);
    const before = [0, 1, 2].map((f) => projectService.getLayerFramePixels(layer, f));
    projectService.placeJoint(layer, 0, { x: 1, y: 1 });
    expect([0, 1, 2].map((f) => projectService.getLayerFramePixels(layer, f))).toEqual(before);
  });

  it('swaps paired limbs when pasting', () => {
    const back = projectService.addLayer('arm_back');
    projectService.placeJoint(back, 0, { x: 16, y: 11 });
    projectService.setTotalFrames(4);
    projectService.setPose(arm, 0, { rotation: 30 });
    projectService.setPose(back, 0, { rotation: -20 });
    projectService.copyPose(0);
    projectService.pastePose(2, true);
    const rotation = (id: string) => projectService.state.layers.find((l) => l.id === id)!.poses!.find((k) => k.frame === 2)!.rotation;
    expect([rotation(arm), rotation(back)]).toEqual([-20, 30]);
  });

  it('keeps the size of a part on a narrowed or flipped parent', () => {
    const size = () => {
      const at = points(armAt(0));
      const range = (axis: 'x' | 'y') => Math.max(...at.map((p) => p[axis])) - Math.min(...at.map((p) => p[axis])) + 1;
      return [range('x'), range('y')];
    };
    const joint = () => projectService.getRigView(0).joints.find((j) => j.id === arm)!;
    projectService.setPose(body, 0, { scale_x: 0.4, scale_y: 0.5, y: 3 });
    const carried = joint();
    expect(size()).not.toEqual([3, 9]);
    projectService.setRigOptions(arm, { keepSize: true });
    expect(size()).toEqual([3, 9]);
    expect(joint().x).toBeCloseTo(carried.x);
    expect(joint().y).toBeCloseTo(carried.y);
    projectService.setProjectJson(projectService.getRawJson());
    expect(projectService.getRigView(0).joints).toHaveLength(2);
    expect(size()).toEqual([3, 9]);
    // It still turns to the other side with its parent.
    projectService.setPixels(0, [{ x: Math.round(joint().x) + 3, y: Math.round(joint().y) }], '#00ff00', arm);
    const side = () => points(Object.fromEntries(Object.entries(armAt(0)).filter(([, c]) => c === '#00ff00')))[0].x - joint().x;
    expect(side()).toBeGreaterThan(0);
    projectService.setPose(body, 0, { scale_x: -0.4 });
    expect(side()).toBeLessThan(0);
  });

  it('keeps a foot flat while the limb above reaches with it', () => {
    const [thigh, shin, foot] = ['thigh_l', 'shin_l', 'foot_l'].map((name) => projectService.addLayer(name));
    projectService.setPixels(0, points(block(15, 5, 15, 11)), '#00ff00', thigh);
    projectService.setPixels(0, points(block(15, 12, 15, 18)), '#00ff00', shin);
    projectService.setPixels(0, points(block(15, 19, 20, 20)), '#00ff00', foot);
    for (const [part, parent, y] of [[thigh, body, 5], [shin, thigh, 12], [foot, shin, 19]] as const) {
      projectService.placeJoint(part, 0, { x: 15, y });
      projectService.setLayerParent(part, parent);
    }
    const layer = (id: string) => projectService.state.layers.find((l) => l.id === id)!;
    const cells = () => Object.keys(projectService.getLayerFramePixels(foot, 0)!).sort();
    const moved = (dx: number, dy: number) => Object.keys(block(15 + dx, 19 + dy, 20 + dx, 20 + dy)).sort();
    projectService.setRigOptions(foot, { keepAngle: true });
    expect(cells()).toEqual(moved(0, 0));

    // By any place of it, the foot goes as far as the pointer.
    for (const grabbed of [{ x: 15.5, y: 20.5 }, { x: 20.5, y: 19.5 }]) {
      projectService.beginPoseEdit(foot, 0, 'reach', grabbed);
      projectService.updatePoseEdit({ x: grabbed.x + 4, y: grabbed.y - 3 });
      projectService.finishPoseEdit();
      expect(cells()).toEqual(moved(4, -3));
      expect(layer(foot).poses).toEqual([]);
      expect(Math.abs(layer(shin).poses![0].rotation)).toBeGreaterThan(5);
      projectService.undo();
      expect(cells()).toEqual(moved(0, 0));
    }
    // The knee it bends is the one of the shin.
    projectService.state.selectedLayerId = foot;
    const { bend } = projectService.getRigView(0);
    projectService.setRigOptions(foot, { bend: bend === 1 ? -1 : 1 });
    expect(projectService.getRigView(0).bend).toBe(-bend);
    expect(layer(shin).rig!.bend).toBe(-bend);
    projectService.setPose(thigh, 0, { rotation: 40 });
    expect(cells()).toHaveLength(12);
    projectService.setProjectJson(projectService.getRawJson());
    expect(cells()).toHaveLength(12);
    // It still turns by itself, and to the other side with the body.
    projectService.setPose(foot, 0, { rotation: 90 });
    const width = () => new Set(points(projectService.getLayerFramePixels(foot, 0)!).map(({ x }) => x)).size;
    expect(width()).toBe(2);
    projectService.setPose(foot, 0, { rotation: 0 });
    projectService.setPose(thigh, 0, { rotation: 0 });
    projectService.setPose(body, 0, { scale_x: -1 });
    const joint = projectService.getRigView(0).joints.find((j) => j.id === foot)!;
    const xs = points(projectService.getLayerFramePixels(foot, 0)!).map(({ x }) => x);
    expect(joint.x - Math.min(...xs)).toBeGreaterThan(Math.max(...xs) - joint.x);
  });

  it('bends a limb to the side it is drawn with, unless told otherwise', () => {
    const limb = (knee: number) => {
      const [upper, lower] = ['thigh', 'shin'].map((name) => projectService.addLayer(`${name}_${knee}`));
      projectService.setPixels(0, points(block(15, 8, 15, 14)), '#00ff00', upper);
      projectService.setPixels(0, points(block(Math.min(knee, 15), 14, Math.max(knee, 15), 22)), '#00ff00', lower);
      projectService.placeJoint(upper, 0, { x: 15, y: 8 });
      projectService.setLayerParent(upper, body);
      projectService.placeJoint(lower, 0, { x: knee, y: 15 });
      projectService.setLayerParent(lower, upper);
      projectService.state.selectedLayerId = lower;
      return projectService.getRigView(0).bend;
    };
    expect(limb(15)).toBe(1);
    const [forward, backward] = [limb(20), limb(10)];
    expect(forward).toBe(-backward);
    projectService.setRigOptions(projectService.state.selectedLayerId!, { bend: forward });
    projectService.setProjectJson(projectService.getRawJson());
    expect(projectService.getRigView(0).bend).toBe(forward);
  });

  it('swaps near and far on four legs, not front and back', () => {
    expect(oppositeName('leg_front_near')).toBe('leg_front_far');
    expect(oppositeName('Pata delantera izquierda')).toBe('pata delantera derecha');
    expect(oppositeName('arm_front')).toBe('arm_back');
  });

  it('takes hands to where the other one was when asked to', () => {
    // Two arms of two pieces whose shoulders are 5 pixels apart.
    const piece = (name: string, x: number, y: number, parent: string) => {
      const id = projectService.addLayer(name);
      projectService.setPixels(0, points(block(x - 1, y, x + 1, y + 5)), '#00ff00', id);
      projectService.placeJoint(id, 0, { x, y });
      projectService.setLayerParent(id, parent);
      return id;
    };
    const near = piece('arm_near', 13, 10, body);
    const far = piece('arm_far', 18, 10, body);
    const hands = [piece('hand_near', 13, 15, near), piece('hand_far', 18, 15, far)];
    projectService.setPixels(0, points(block(12, 19, 14, 20)), '#ff00ff', hands[0]);
    projectService.setPixels(0, points(block(17, 19, 19, 20)), '#ff00ff', hands[1]);
    projectService.setTotalFrames(4);
    projectService.setPose(near, 0, { rotation: -60 });
    projectService.setPose(hands[0], 0, { rotation: -40 });
    projectService.setPose(far, 0, { rotation: 20 });
    projectService.setPose(hands[1], 0, { rotation: -70 });
    const drawn = (id: string, frame: number) => projectService.getLayerFramePixels(id, frame);
    /** Middle of the painted fingertips. */
    const tip = (id: string, frame: number) => {
      const found = points(Object.fromEntries(Object.entries(drawn(id, frame)).filter(([, color]) => color === '#ff00ff')));
      const middle = (axis: 'x' | 'y') => found.reduce((sum, at) => sum + at[axis], 0) / found.length;
      return { x: middle('x'), y: middle('y') };
    };
    projectService.copyPose(0);
    projectService.pastePose(2, true);
    const angles = tip(hands[1], 2);
    projectService.pastePose(2, true, true);
    expect(tip(hands[1], 2)).not.toEqual(angles);
    for (const [from, to] of [hands, [...hands].reverse()]) {
      const [was, is] = [tip(from, 0), tip(to, 2)];
      expect(Math.hypot(was.x - is.x, was.y - is.y)).toBeLessThanOrEqual(1.5);
    }
    projectService.pastePose(2, false);
    expect(drawn(hands[1], 2)).toEqual(drawn(hands[1], 0));
  });

  describe('mirrored posing', () => {
    let left: string;
    let right: string;
    let handLeft: string;
    let handRight: string;
    const part = (name: string, x: number, y: number, parent: string, to = x) => {
      const id = projectService.addLayer(name);
      projectService.setPixels(0, points(block(Math.min(x, to), y, Math.max(x, to), y + 1)), '#00ff00', id);
      projectService.placeJoint(id, 0, { x, y });
      projectService.setLayerParent(id, parent);
      return id;
    };
    const keys = (id: string) => projectService.state.layers.find((l) => l.id === id)!.poses ?? [];
    const flipped = (id: string, frame: number) => Object.keys(projectService.getLayerFramePixels(id, frame))
      .map((k) => k.split(',').map(Number)).map(([x, y]) => `${31 - x},${y}`).sort();
    const cells = (id: string, frame: number) => Object.keys(projectService.getLayerFramePixels(id, frame)).sort();

    beforeEach(() => {
      projectService.placeJoint(body, 0, { x: 15, y: 14 });
      left = part('arm_l', 11, 12, body, 7);
      right = part('arm_r', 20, 12, body, 24);
      handLeft = part('hand_l', 7, 12, left, 5);
      handRight = part('hand_r', 24, 12, right, 26);
      projectService.setTotalFrames(5);
    });
    afterEach(() => projectService.setSymmetric(false));

    it('copies the whole limb in one undoable step, whichever part is active', () => {
      projectService.setPose(left, 2, { rotation: 90, x: 1, easing: 'easeIn' });
      projectService.setPose(handLeft, 2, { rotation: -90 });
      projectService.mirrorLimb(handLeft, 2);
      expect(keys(right).find((k) => k.frame === 2)).toMatchObject({ rotation: -90, x: -1, easing: 'easeIn' });
      expect(keys(handRight).find((k) => k.frame === 2)).toMatchObject({ rotation: 90 });
      expect(cells(right, 2)).toEqual(flipped(left, 2));
      expect(cells(handRight, 2)).toEqual(flipped(handLeft, 2));
      projectService.undo();
      expect(keys(right)).toEqual([]);
      expect(keys(handRight)).toEqual([]);
    });

    it('poses both sides at once in symmetric mode, only in what changes', () => {
      projectService.setPose(right, 0, { y: 3 });
      projectService.setSymmetric(true);
      projectService.setPose(left, 0, { rotation: 30 });
      expect(keys(right)[0]).toMatchObject({ rotation: -30, y: 3 });
      projectService.deletePoseKey(left, 0);
      expect(keys(right)).toEqual([]);
      projectService.setPose(body, 0, { rotation: 10 });
      expect(keys(left)).toEqual([]);
    });

    it('mirrors a gesture while it is dragged and undoes both sides together', () => {
      projectService.setSymmetric(true);
      projectService.beginPoseEdit(handLeft, 0, 'reach', { x: 5.5, y: 13 });
      for (const y of [10, 7, 4]) projectService.updatePoseEdit({ x: 7, y });
      const [upper, lower] = [keys(left)[0].rotation, keys(handLeft)[0].rotation];
      expect(Math.abs(upper)).toBeGreaterThan(5);
      expect([keys(right)[0].rotation, keys(handRight)[0].rotation]).toEqual([-upper, -lower]);
      expect(cells(handRight, 0).length).toBeGreaterThan(0);
      projectService.finishPoseEdit();
      projectService.undo();
      expect([left, right, handLeft, handRight].flatMap(keys)).toEqual([]);
    });
  });

  it('duplicates a limb with its joints and poses for the other side', () => {
    const layer = (name: string) => projectService.state.layers.find((l) => l.name === name)!;
    projectService.renameLayer(arm, 'Arm_near');
    const hand = projectService.addLayer('hand_near');
    projectService.setPixels(0, points(block(15, 19, 17, 21)), '#ff8040', hand);
    projectService.placeJoint(hand, 0, { x: 16, y: 19 });
    projectService.setLayerParent(hand, arm);
    projectService.setPose(arm, 0, { rotation: 90 });
    const first = projectService.state.activeAnimationId;
    projectService.addAnimation('walk');
    projectService.setPose(hand, 0, { rotation: 45 });
    const before = projectService.getRawJson();

    expect(projectService.planDuplicate(arm)).toEqual({ name: 'Arm_far', children: 1, otherSide: true });
    const options = { name: 'Arm_far', dx: 3, dy: 1, darken: 0.5, behind: true, children: true };
    const preview = projectService.previewDuplicate(arm, 0, options);
    const copy = projectService.duplicateLayer(arm, options)!;
    expect(projectService.state.selectedLayerId).toBe(copy);
    expect(projectService.getFrameComposite(0)).toEqual(preview);
    // In the same order, all of them behind the body they hang from.
    const order = projectService.state.layers.map((l) => l.name);
    expect(order.indexOf('Arm_far')).toBeLessThan(order.indexOf('hand_far'));
    expect(order.indexOf('hand_far')).toBeLessThan(projectService.state.layers.findIndex((l) => l.id === body));
    expect(layer('Arm_far').parent_id).toBe(body);
    expect(layer('hand_far').parent_id).toBe(copy);
    expect(layer('hand_far').rig!.joint).toEqual({ x: 19, y: 20 });
    expect(new Set(Object.values(layer('hand_far').rig!.drawings[0]))).toEqual(new Set(['#804020']));
    expect(projectService.state.colors).toContain('#804020');
    expect(layer('hand_far').poses).toEqual(layer('hand_near').poses);
    projectService.selectAnimation(first);
    expect(layer('Arm_far').poses![0].rotation).toBe(90);

    projectService.undo();
    projectService.undo();
    expect(projectService.state.layers.some((l) => l.name === 'Arm_far')).toBe(false);
    projectService.setProjectJson(before);
    expect(projectService.planDuplicate(body)!.otherSide).toBe(false);
  });

  it('duplicates a plain layer on every frame and counts the copies', () => {
    const plain = projectService.addLayer('coin');
    projectService.setPixels(0, points(block(2, 2, 3, 3)), '#ffcc00', plain);
    projectService.setTotalFrames(2);
    projectService.setPixels(1, points(block(4, 2, 5, 3)), '#ffcc00', plain);
    const options = { name: '', dx: 5, dy: 0, darken: 0, behind: false, children: false };
    const [second, third] = [projectService.duplicateLayer(plain, options)!, projectService.duplicateLayer(plain, options)!];
    const layer = (id: string) => projectService.state.layers.find((l) => l.id === id)!;
    const cells = (id: string, frame: number) => Object.keys(projectService.getLayerFramePixels(id, frame) || {}).sort();
    expect([layer(second).name, layer(third).name]).toEqual(['coin 2', 'coin 3']);
    expect(cells(second, 0)).toEqual(Object.keys(block(7, 2, 8, 3)).sort());
    const shifted = points(projectService.getLayerFramePixels(plain, 1)!).map(({ x, y }) => `${x + 5},${y}`);
    expect(shifted).toContain('9,2');
    expect(cells(second, 1)).toEqual(shifted.sort());
    expect(cells(plain, 0)).toEqual(Object.keys(block(2, 2, 3, 3)).sort());
  });

  it('refuses a parent that would close a cycle and moves keys with their frames', () => {
    projectService.setLayerParent(body, arm);
    expect(projectService.state.layers.find((l) => l.id === body)!.parent_id).toBeNull();
    projectService.setTotalFrames(3);
    projectService.setPose(arm, 2, { rotation: 45 });
    projectService.insertFrame(1);
    expect(projectService.state.layers.find((l) => l.id === arm)!.poses!.map((k) => k.frame)).toEqual([0, 3]);
    projectService.deleteFrame(1);
    expect(projectService.state.layers.find((l) => l.id === arm)!.poses!.map((k) => k.frame)).toEqual([0, 2]);
  });

  it('keeps poses per clip', () => {
    projectService.setPose(arm, 0, { rotation: 90 });
    const posed = armAt(0);
    const first = projectService.state.activeAnimationId;
    projectService.addAnimation('walk');
    expect(armAt(0)).toEqual(block(15, 10, 17, 18));
    projectService.selectAnimation(first);
    expect(armAt(0)).toEqual(posed);
  });
});
