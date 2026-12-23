import { beforeEach, describe, expect, it } from 'vitest';
import { composeTrail, trailColors } from '../helpers/trail.helper';
import { projectService } from '../services/project.service';

const COLORS = ['#ffffff', '#808080', '#000000'];

describe('trail helper', () => {
  it('goes from the newest colour to the oldest', () => {
    expect(trailColors('#ffffff', '#010101', 3)).toEqual(['#ffffff', '#808080', '#010101']);
    expect(trailColors('#ffffff', '#000000', 1)).toEqual(['#ffffff']);
  });

  it('draws the newest silhouette on top and only goes round in a loop', () => {
    const images = [{ frame: 1, pixels: { '0,0': '#ff0000', '1,0': '#ff0000' } }, { frame: 2, pixels: { '1,0': '#ff0000' } }];
    expect(composeTrail(images, ['#aaaaaa', '#bbbbbb'], 4, false)).toEqual(new Map([
      [3, { '0,0': '#bbbbbb', '1,0': '#aaaaaa' }], [2, { '0,0': '#aaaaaa', '1,0': '#aaaaaa' }],
    ]));
    expect([...composeTrail(images, ['#aaaaaa', '#bbbbbb'], 4, true).keys()].sort()).toEqual([0, 2, 3]);
  });
});

describe('leaving a trail', () => {
  let body: string;
  let hand: string;

  beforeEach(() => {
    projectService.setProjectJson(projectService.createNewProject('trail', 32, 32, 12));
    projectService.clearHistory();
    body = projectService.state.layers[0].id;
    projectService.setPixels(0, [{ x: 4, y: 8 }], '#0000ff', body);
    projectService.placeJoint(body, 0, { x: 4, y: 8 });
    hand = projectService.addLayer('hand');
    projectService.setPixels(0, [{ x: 4, y: 9 }], '#ff0000', hand);
    projectService.placeJoint(hand, 0, { x: 4, y: 9 });
    projectService.setLayerParent(hand, body);
    projectService.setTotalFrames(10);
    projectService.setPose(body, 0, { easing: 'linear' });
    projectService.setPose(body, 9, { x: 18 });
    projectService.state.selectedLayerId = body;
  });

  const seen = (id: string) => Array.from({ length: 10 }, (_, frame) => Object.keys(projectService.getLayerFramePixels(id, frame)).length);

  it('traces the sprite with what hangs from it, behind them, in one step', () => {
    const trail = projectService.addTrail(body, 2, 2, COLORS)!;
    expect(projectService.state.layers.map((l) => l.id)).toEqual([trail, body, hand]);
    expect(projectService.state.selectedLayerId).toBe(body);
    expect(seen(trail)).toEqual([0, 0, 0, 2, 4, 4, 2, 0, 0, 0]);
    expect(projectService.getLayerFramePixels(trail, 4)).toEqual({ '8,8': '#808080', '8,9': '#808080', '10,8': '#ffffff', '10,9': '#ffffff' });
    projectService.undo();
    expect(projectService.state.layers.map((l) => l.id)).toEqual([body, hand]);
    projectService.redo();
    expect(seen(trail)).toEqual([0, 0, 0, 2, 4, 4, 2, 0, 0, 0]);
  });

  it('is redone from the same frame and extended from another', () => {
    const trail = projectService.addTrail(body, 2, 3, COLORS)!;
    expect(projectService.addTrail(body, 2, 1, COLORS)).toBe(trail);
    expect(seen(trail)).toEqual([0, 0, 0, 2, 2, 2, 0, 0, 0, 0]);
    projectService.addTrail(body, 3, 1, COLORS);
    expect(seen(trail)).toEqual([0, 0, 0, 2, 4, 4, 2, 0, 0, 0]);
    expect(projectService.state.layers).toHaveLength(3);
  });

  it('keeps the trails of other clips', () => {
    const trail = projectService.addTrail(body, 2, 1, COLORS)!;
    const first = projectService.state.activeAnimationId!;
    projectService.addAnimation('other');
    projectService.setTotalFrames(10);
    expect(seen(trail).every((count) => count === 0)).toBe(true);
    projectService.addTrail(body, 5, 1, ['#123456']);
    expect(seen(trail)).toEqual([0, 0, 0, 0, 0, 0, 2, 0, 0, 0]);
    projectService.selectAnimation(first);
    expect(seen(trail)).toEqual([0, 0, 0, 2, 2, 2, 0, 0, 0, 0]);
  });

  it('does nothing without a drawing or a frame to show it on', () => {
    expect(projectService.addTrail(body, 9, 3, COLORS)).toBeNull();
    expect(projectService.addTrail(projectService.addLayer('empty'), 0, 3, COLORS)).toBeNull();
    expect(projectService.state.layers).toHaveLength(3);
  });

  it('works on layers that are not sprites', () => {
    const flat = projectService.addLayer('flat');
    projectService.setPixels(1, [{ x: 20, y: 20 }], '#00ff00', flat);
    const trail = projectService.addTrail(flat, 1, 1, ['#111111'])!;
    expect(projectService.getLayerFramePixels(trail, 2)).toEqual({ '20,20': '#111111' });
    expect(seen(flat)).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});
