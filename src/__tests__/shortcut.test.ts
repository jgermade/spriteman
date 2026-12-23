import { beforeEach, describe, expect, it } from 'vitest';
import { isTyping, readShortcut } from '../helpers/shortcut.helper';
import { projectService } from '../services/project.service';

describe('shortcuts', () => {
  it('reads plain keys and keys with Ctrl or Cmd apart', () => {
    expect(readShortcut({ key: 'b' })).toEqual({ tool: 'pencil' });
    expect(readShortcut({ key: 'B', shiftKey: true })).toEqual({ tool: 'pencil' });
    expect(readShortcut({ key: 'v' })).toEqual({ tool: 'move-part' });
    expect(readShortcut({ key: 'v', metaKey: true })).toEqual({ selection: 'paste' });
    expect(readShortcut({ key: 'b', ctrlKey: true })).toBeNull();
    expect(readShortcut({ key: 'b', altKey: true })).toBeNull();
    expect(readShortcut({ key: 'constructor' })).toBeNull();
  });

  it('leaves the keys to a field that is being typed in, but not to a slider or a checkbox', () => {
    expect(isTyping({ tagName: 'INPUT', type: 'text' }, 'b')).toBe(true);
    expect(isTyping({ tagName: 'SELECT' }, 'b')).toBe(true);
    expect(isTyping({ tagName: 'INPUT', type: 'range' }, 'b')).toBe(false);
    expect(isTyping({ tagName: 'INPUT', type: 'range' }, 'ArrowLeft')).toBe(true);
    expect(isTyping({ tagName: 'INPUT', type: 'checkbox' }, 'b')).toBe(false);
    expect(isTyping({ tagName: 'BUTTON' }, 'b')).toBe(false);
  });
});

describe('picking a layer under a point', () => {
  beforeEach(() => projectService.setProjectJson(projectService.createNewProject('pick', 16, 16, 12)));

  it('takes the topmost visible one and goes down when repeated', () => {
    const back = projectService.state.layers[0].id;
    projectService.setPixels(0, [{ x: 2, y: 2 }], '#111111');
    const front = projectService.addLayer('front');
    projectService.selectLayer(front);
    projectService.setPixels(0, [{ x: 2, y: 2 }], '#222222');
    const hidden = projectService.addLayer('hidden');
    projectService.selectLayer(hidden);
    projectService.setPixels(0, [{ x: 2, y: 2 }], '#333333');
    projectService.toggleLayerVisibility(hidden);
    expect(projectService.layerUnder(0, { x: 2, y: 2 }, true)).toBe(front);
    projectService.selectLayer(front);
    expect(projectService.layerUnder(0, { x: 2, y: 2 }, true)).toBe(back);
    projectService.selectLayer(back);
    expect(projectService.layerUnder(0, { x: 2, y: 2 }, true)).toBe(front);
    expect(projectService.layerUnder(0, { x: 2, y: 2 })).toBe(back);
    expect(projectService.layerUnder(0, { x: 9, y: 9 })).toBeNull();
  });
});
