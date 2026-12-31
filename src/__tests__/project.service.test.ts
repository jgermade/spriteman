import { beforeEach, describe, expect, it } from 'vitest';
import { projectService } from '../services/project.service';

const newProject = (width = 8, height = 8) => {
  const json = projectService.createNewProject('test_sprite', width, height, 12);
  projectService.setProjectJson(json);
  projectService.clearHistory();
};

describe('pixel editing', () => {
  beforeEach(() => newProject());

  it('paints into the selected layer and recomposes the frame', () => {
    projectService.setPixels(0, [{ x: 1, y: 1 }, { x: 2, y: 1 }], '#ff0000');
    const composite = projectService.getFrameComposite(0);
    expect(composite['1,1']).toBe('#ff0000');
    expect(composite['2,1']).toBe('#ff0000');
  });

  it('bumps the frame revision so thumbnails invalidate on a same-count repaint', () => {
    projectService.setPixels(0, [{ x: 1, y: 1 }], '#ff0000');
    const first = projectService.getFrameRevisions()[0];
    // Repaint the same pixel a different color: the pixel count does not change.
    projectService.setPixels(0, [{ x: 1, y: 1 }], '#00ff00');
    expect(projectService.getFrameRevisions()[0]).toBeGreaterThan(first);
  });

  it('changes the thumbnail cache epoch when a document is replaced', () => {
    const replacement = projectService.createNewProject('replacement', 8, 8, 12);
    const before = projectService.getFramesEpoch();
    projectService.setProjectJson(replacement);
    expect(projectService.getFramesEpoch()).toBeGreaterThan(before);
  });
});

describe('frame reordering', () => {
  beforeEach(() => newProject());

  it('moves per-layer frame content to the requested index', () => {
    projectService.setPixels(0, [{ x: 1, y: 1 }], '#ff0000');
    projectService.addFrame(false);
    projectService.setPixels(1, [{ x: 2, y: 2 }], '#00ff00');
    projectService.addFrame(false);
    projectService.setPixels(2, [{ x: 3, y: 3 }], '#0000ff');

    projectService.reorderFrame(0, 2);

    expect(projectService.getFrameComposite(0)['2,2']).toBe('#00ff00');
    expect(projectService.getFrameComposite(1)['3,3']).toBe('#0000ff');
    expect(projectService.getFrameComposite(2)['1,1']).toBe('#ff0000');
  });
});

describe('history', () => {
  beforeEach(() => newProject());

  it('undoes and redoes a stroke without touching the engine document', () => {
    projectService.setPixels(0, [{ x: 3, y: 3 }], '#123456');
    expect(projectService.getFrameComposite(0)['3,3']).toBe('#123456');

    expect(projectService.undo()).toBe(true);
    expect(projectService.didLastHistoryChangeStructure()).toBe(false);
    expect(projectService.getFrameComposite(0)['3,3']).toBeUndefined();

    expect(projectService.redo()).toBe(true);
    expect(projectService.getFrameComposite(0)['3,3']).toBe('#123456');
  });

  it('reports nothing to undo on a fresh document', () => {
    expect(projectService.canUndo()).toBe(false);
    expect(projectService.undo()).toBe(false);
  });

  it('marks structural steps so the caller reloads the engine', () => {
    projectService.addLayer('Second layer');
    expect(projectService.undo()).toBe(true);
    expect(projectService.didLastHistoryChangeStructure()).toBe(true);
  });

  it('records no history entry for a stroke that changes nothing', () => {
    projectService.setPixels(0, [{ x: 4, y: 4 }], '#abcdef');
    projectService.setPixels(0, [{ x: 4, y: 4 }], '#abcdef');
    expect(projectService.undo()).toBe(true);
    expect(projectService.getFrameComposite(0)['4,4']).toBeUndefined();
  });

  it('transforms one or all layers of one frame as one undoable edit', () => {
    projectService.setPixels(0, [{ x: 1, y: 1 }], '#111');
    const otherId = projectService.addLayer('Other');
    projectService.setPixels(0, [{ x: 2, y: 1 }], '#111', otherId);
    projectService.addFrame(false);
    projectService.setPixels(1, [{ x: 2, y: 1 }], '#111', otherId);
    projectService.clearHistory();

    expect(projectService.transformFramePixels(0, 'all', (pixels) =>
      Object.fromEntries(Object.entries(pixels).map(([key, color]) => [key, color === '#111' ? '#222' : color]))
    )).toBe(true);
    expect(projectService.getState().layers.every((layer) =>
      Object.values(layer.frame_pixels?.[0] || {}).includes('#222'))).toBe(true);
    expect(projectService.getState().layers.find((layer) => layer.id === otherId)?.frame_pixels?.[1]['2,1']).toBe('#111');
    expect(projectService.undo()).toBe(true);
    expect(projectService.getState().layers.every((layer) =>
      Object.values(layer.frame_pixels?.[0] || {}).includes('#111'))).toBe(true);
    expect(projectService.canUndo()).toBe(false);
    expect(projectService.redo()).toBe(true);
    expect(projectService.getState().layers.every((layer) =>
      Object.values(layer.frame_pixels?.[0] || {}).includes('#222'))).toBe(true);
  });

  it('limits an active-layer transform to the selected layer', () => {
    projectService.setPixels(0, [{ x: 1, y: 1 }], '#111');
    const otherId = projectService.addLayer('Other');
    projectService.setPixels(0, [{ x: 2, y: 1 }], '#111', otherId);
    projectService.clearHistory();
    const selectedId = projectService.getState().selectedLayerId;
    expect(projectService.transformFramePixels(0, 'active', (pixels) =>
      Object.fromEntries(Object.entries(pixels).map(([key]) => [key, '#222']))
    )).toBe(true);
    expect(projectService.getState().layers.find((layer) => layer.id === selectedId)?.frame_pixels?.[0]['2,1']).toBe('#222');
    expect(projectService.getState().layers.find((layer) => layer.id !== selectedId)?.frame_pixels?.[0]['1,1']).toBe('#111');
    expect(projectService.undo()).toBe(true);
    expect(projectService.canUndo()).toBe(false);
  });

  it('does not transform auto-generated intermediate frames', () => {
    projectService.setPixels(0, [{ x: 1, y: 1 }], '#111');
    projectService.setPixels(2, [{ x: 1, y: 1 }], '#111');
    projectService.createFrameGroup('layer_base', 0, 2, 'Linked');
    const before = { ...projectService.getState().layers[0].frame_pixels?.[1] };
    projectService.clearHistory();
    expect(projectService.transformFramePixels(1, 'all', () => ({ '1,1': '#222' }))).toBe(false);
    expect(projectService.getState().layers[0].frame_pixels?.[1]).toEqual(before);
    expect(projectService.canUndo()).toBe(false);
  });
});

describe('layer opacity', () => {
  beforeEach(() => newProject());

  it('updates, clamps and serializes the base layer opacity', () => {
    projectService.setLayerOpacity('layer_base', 1.5);
    expect(projectService.getState().layers[0].default_transform?.opacity).toBe(1);

    projectService.setLayerOpacity('layer_base', 0.5);
    expect(projectService.getState().layers[0].default_transform?.opacity).toBe(0.5);
    expect(JSON.parse(projectService.getRawJson()).layers[0].default_transform.opacity).toBe(0.5);

    expect(projectService.undo()).toBe(true);
    expect(projectService.getState().layers[0].default_transform?.opacity).toBe(1);
  });

  it('applies layer opacity to the composited raster frame', () => {
    projectService.setPixels(0, [{ x: 2, y: 3 }], '#ff0000');
    projectService.setLayerOpacity('layer_base', 0.5);

    expect(projectService.getFrameComposite(0)['2,3']).toBe('#ff000080');
  });

  it('groups continuous opacity updates into one undo step', () => {
    const revisionsBeforePreview = projectService.getFrameRevisions();
    projectService.beginLayerOpacityEdit('layer_base');
    projectService.previewLayerOpacity('layer_base', 0.8, [0]);
    projectService.previewLayerOpacity('layer_base', 0.5, [0]);
    projectService.previewLayerOpacity('layer_base', 0.2, [0]);

    const revisionsDuringPreview = projectService.getFrameRevisions();
    expect(revisionsDuringPreview[0]).toBe(revisionsBeforePreview[0] + 3);
    expect(revisionsDuringPreview.slice(1)).toEqual(revisionsBeforePreview.slice(1));

    projectService.finishLayerOpacityEdit();

    expect(projectService.getState().layers[0].default_transform?.opacity).toBe(0.2);
    expect(projectService.getFrameRevisions().slice(1)).toEqual(
      revisionsBeforePreview.slice(1).map((revision) => revision + 1)
    );
    expect(projectService.undo()).toBe(true);
    expect(projectService.getState().layers[0].default_transform?.opacity).toBe(1);
    expect(projectService.undo()).toBe(false);
  });
});

describe('group reference points', () => {
  beforeEach(() => newProject());

  it('warps nearby pixels with their reference displacement', () => {
    projectService.setPixels(0, [{ x: 1, y: 1 }], '#ff0000');
    projectService.setPixels(0, [{ x: 6, y: 6 }], '#0000ff');
    projectService.setPixels(2, [{ x: 1, y: 3 }], '#ff0000');
    projectService.setPixels(2, [{ x: 6, y: 4 }], '#0000ff');
    const group = projectService.createFrameGroup('layer_base', 0, 2, 'Warp');
    expect(group).not.toBeNull();

    const firstId = projectService.addGroupReferencePoint('layer_base', group!.id, 1, 1)!;
    projectService.setGroupReferencePoint('layer_base', group!.id, firstId, 'end', 1, 3);
    const secondId = projectService.addGroupReferencePoint('layer_base', group!.id, 6, 6)!;
    projectService.setGroupReferencePoint('layer_base', group!.id, secondId, 'end', 6, 4);

    const middle = projectService.getState().layers[0].frame_pixels?.[1] || {};
    expect(middle['1,2']).toBe('#ff0000');
    expect(middle['6,5']).toBe('#0000ff');
    expect(JSON.parse(projectService.getRawJson()).animations[0].layer_groups.layer_base[0].reference_points).toHaveLength(2);
  });

  it('treats one stationary reference as a fixed anchor', () => {
    projectService.setPixels(0, [{ x: 2, y: 2 }], '#ff0000');
    projectService.setPixels(2, [{ x: 4, y: 2 }], '#ff0000');
    const group = projectService.createFrameGroup('layer_base', 0, 2, 'Anchor')!;
    projectService.addGroupReferencePoint('layer_base', group.id, 2, 2);

    expect(projectService.getState().layers[0].frame_pixels?.[1]?.['2,2']).toBe('#ff0000');
  });

  it('groups a dragged reference endpoint into one undo step', () => {
    const group = projectService.createFrameGroup('layer_base', 0, 2, 'Drag')!;
    const referenceId = projectService.addGroupReferencePoint('layer_base', group.id, 2, 2)!;
    projectService.finishGroupReferenceEdit();
    projectService.clearHistory();

    expect(projectService.beginGroupReferenceEdit('layer_base', group.id, referenceId)).toBe(true);
    projectService.setGroupReferencePoint('layer_base', group.id, referenceId, 'end', 3, 2);
    projectService.setGroupReferencePoint('layer_base', group.id, referenceId, 'end', 4, 2);
    projectService.finishGroupReferenceEdit();

    expect(projectService.undo()).toBe(true);
    const restored = projectService.getState().layers[0].groups?.[0].reference_points?.[0];
    expect(restored?.end).toEqual({ x: 2, y: 2 });
    expect(projectService.undo()).toBe(false);
  });
});

describe('frame links', () => {
  beforeEach(() => {
    newProject();
    projectService.addFrame(true);
    projectService.clearHistory();
  });

  it('links adjacent frames with one intermediate frame in one undo step', () => {
    const group = projectService.linkFrames('layer_base', 0);

    expect(group).toMatchObject({ start_frame: 0, end_frame: 2 });
    expect(projectService.getState().meta.total_frames).toBe(3);
    expect(projectService.undo()).toBe(true);
    expect(projectService.getState().meta.total_frames).toBe(2);
    expect(projectService.getState().layers[0].groups).toEqual([]);
    expect(projectService.undo()).toBe(false);
  });

  it('resizes a link while keeping at least one intermediate frame', () => {
    const group = projectService.linkFrames('layer_base', 0)!;
    projectService.clearHistory();

    projectService.setFrameGroupIntermediateCount('layer_base', group.id, 3);
    expect(projectService.getState().meta.total_frames).toBe(5);
    expect(projectService.getState().layers[0].groups?.[0].end_frame).toBe(4);
    expect(projectService.getState().layers[0].groups?.[0].name).toBe('Grupo 1..5');

    projectService.setFrameGroupIntermediateCount('layer_base', group.id, 0);
    expect(projectService.getState().meta.total_frames).toBe(3);
    expect(projectService.getState().layers[0].groups?.[0].end_frame).toBe(2);
  });

  it('dissolves a link and removes only its intermediate frames', () => {
    projectService.setPixels(0, [{ x: 1, y: 1 }], '#ff0000');
    projectService.setPixels(1, [{ x: 6, y: 6 }], '#00ff00');
    const group = projectService.linkFrames('layer_base', 0)!;
    projectService.setFrameGroupIntermediateCount('layer_base', group.id, 3);
    projectService.clearHistory();

    expect(projectService.deleteFrameGroup('layer_base', group.id)).toBe(0);
    expect(projectService.getState().meta.total_frames).toBe(2);
    expect(projectService.getState().layers[0].groups).toEqual([]);
    expect(projectService.getFrameComposite(0)['1,1']).toBe('#ff0000');
    expect(projectService.getFrameComposite(1)['6,6']).toBe('#00ff00');

    expect(projectService.undo()).toBe(true);
    expect(projectService.getState().meta.total_frames).toBe(5);
    expect(projectService.getState().layers[0].groups?.[0]).toMatchObject({ start_frame: 0, end_frame: 4 });
    expect(projectService.undo()).toBe(false);
  });
});

describe('frame with what does not change', () => {
  const px = (x: number, y: number) => [{ x, y }];

  beforeEach(() => {
    newProject();
    projectService.setPixels(0, px(1, 1), '#ff0000');
    projectService.setPixels(0, px(2, 2), '#00ff00');
    projectService.setPixels(0, px(3, 3), '#0000ff');
    projectService.addFrame(false);
    projectService.setPixels(1, px(1, 1), '#ff0000');
    projectService.setPixels(1, px(2, 2), '#ffffff');
    projectService.setPixels(1, px(4, 4), '#0000ff');
    projectService.clearHistory();
  });

  it('goes between the two and keeps only the pixels that are the same, in one undo step', () => {
    expect(projectService.insertUnchangedFrame(0)).toBe(1);

    expect(projectService.getState().meta.total_frames).toBe(3);
    expect({ ...projectService.getFrameComposite(1) }).toEqual({ '1,1': '#ff0000' });
    expect({ ...projectService.getFrameComposite(0) }).toEqual({ '1,1': '#ff0000', '2,2': '#00ff00', '3,3': '#0000ff' });
    expect({ ...projectService.getFrameComposite(2) }).toEqual({ '1,1': '#ff0000', '2,2': '#ffffff', '4,4': '#0000ff' });

    expect(projectService.undo()).toBe(true);
    expect(projectService.getState().meta.total_frames).toBe(2);
    expect(projectService.undo()).toBe(false);
  });

  it('is written in the document', () => {
    projectService.insertUnchangedFrame(0);
    projectService.setProjectJson(projectService.getRawJson());
    expect({ ...projectService.getLayerFramePixels('layer_base', 1) }).toEqual({ '1,1': '#ff0000' });
  });

  it('can be painted without touching the frames around it', () => {
    projectService.insertUnchangedFrame(0);
    projectService.setPixels(1, px(1, 1), '#123456');
    expect(projectService.getFrameComposite(0)['1,1']).toBe('#ff0000');
    expect(projectService.getFrameComposite(2)['1,1']).toBe('#ff0000');
  });

  it('compares each layer, and what looks the same from another one', () => {
    const other = projectService.addLayer('other');
    projectService.selectLayer(other);
    projectService.setPixels(0, px(5, 5), '#abcdef');
    projectService.setPixels(1, px(5, 5), '#abcdef');
    projectService.setPixels(1, px(3, 3), '#0000ff');

    projectService.insertUnchangedFrame(0);
    expect({ ...projectService.getLayerFramePixels(other, 1) }).toEqual({ '5,5': '#abcdef' });
    // On the base in the first frame and on the other layer in the second one.
    expect({ ...projectService.getLayerFramePixels('layer_base', 1) }).toEqual({ '1,1': '#ff0000', '3,3': '#0000ff' });
  });

  it('needs a next frame, and leaves linked frames alone', () => {
    expect(projectService.insertUnchangedFrame(1)).toBeNull();
    projectService.linkFrames('layer_base', 0);
    expect(projectService.insertUnchangedFrame(0)).toBeNull();
    expect(projectService.insertUnchangedFrame(1)).toBeNull();
    expect(projectService.getState().meta.total_frames).toBe(3);
  });
});

describe('engine document', () => {
  beforeEach(() => newProject());

  it('excludes pixel data the Rust engine does not declare', () => {
    projectService.setPixels(0, [{ x: 0, y: 0 }], '#ffffff');
    const engineDoc = JSON.parse(projectService.getEngineJson());

    expect(engineDoc.meta.canvas_width).toBe(8);
    expect(engineDoc.layers.length).toBeGreaterThan(0);
    expect(engineDoc.layers[0].frame_pixels).toBeUndefined();
    expect(engineDoc.frame_pixels).toBeUndefined();
    expect(engineDoc.layers[0].tracks).toBeDefined();
  });

  it('stays byte-identical across a pixel-only edit, so the engine can skip reloading', () => {
    const before = projectService.getEngineJson();
    projectService.setPixels(0, [{ x: 5, y: 5 }], '#010203');
    expect(projectService.getEngineJson()).toBe(before);
  });

  it('changes when a layer transform changes', () => {
    const before = projectService.getEngineJson();
    projectService.addLayer('Arm');
    expect(projectService.getEngineJson()).not.toBe(before);
  });
});

describe('animation tabs', () => {
  beforeEach(() => newProject());

  it('publishes new animation array references after add and rename', () => {
    const initial = projectService.getState().animations;
    const animationId = projectService.addAnimation('walk');
    const afterAdd = projectService.getState().animations;

    expect(afterAdd).not.toBe(initial);
    expect(afterAdd).toHaveLength(2);

    projectService.renameAnimation(animationId, 'run');
    const afterRename = projectService.getState().animations;
    expect(afterRename).not.toBe(afterAdd);
    expect(afterRename.find((animation) => animation.id === animationId)?.name).toBe('run');
  });
});

describe('serialization', () => {
  beforeEach(() => newProject());

  it('round-trips the document through save and load', () => {
    projectService.setPixels(0, [{ x: 2, y: 2 }], '#0f0f0f');
    const saved = projectService.getRawJson();

    projectService.setProjectJson(saved);
    expect(projectService.getFrameComposite(0)['2,2']).toBe('#0f0f0f');
  });

  it('serializes compactly, not pretty-printed', () => {
    expect(projectService.getRawJson()).not.toContain('\n  ');
  });
});
