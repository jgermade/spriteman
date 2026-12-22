import { beforeEach, describe, expect, it } from 'vitest';
import { parseColors } from '../helpers/palette.helper';
import { projectService } from '../services/project.service';

describe('parseColors', () => {
  it('reads single codes in any usual form', () => {
    expect(parseColors('#AA272C')).toEqual(['#aa272c']);
    expect(parseColors('aa272c')).toEqual(['#aa272c']);
    expect(parseColors('#f0a')).toEqual(['#ff00aa']);
  });

  it('reads lists, even when a single-line field removed the line breaks', () => {
    const list = ['#aa272c', '#871f23', '#e5e3e0'];
    expect(parseColors('#aa272c, #871f23;\n#e5e3e0 #AA272C')).toEqual(list);
    expect(parseColors('#aa272c#871f23#e5e3e0')).toEqual(list);
    expect(parseColors('aa272c871f23e5e3e0')).toEqual(list);
  });

  it('ignores what is not a colour', () => {
    expect(parseColors('red add #12 #12345 url(x)')).toEqual([]);
    expect(parseColors('')).toEqual([]);
  });
});

describe('project colours', () => {
  beforeEach(() => {
    projectService.setProjectJson(projectService.createNewProject('colors', 8, 8, 12));
    projectService.clearHistory();
  });

  it('adds without repeats, survives a reload and can be undone', () => {
    projectService.addColors(['#aa272c']);
    projectService.addColors(['#aa272c', '#871f23']);
    projectService.setProjectJson(projectService.getRawJson());
    expect(projectService.getState().colors).toEqual(['#aa272c', '#871f23']);
    projectService.undo();
    expect(projectService.getState().colors).toEqual(['#aa272c']);
    projectService.redo();
    expect(projectService.getState().colors).toEqual(['#aa272c', '#871f23']);
  });

  it('removes a colour without touching the artwork', () => {
    projectService.addColors(['#aa272c']);
    projectService.setPixels(0, [{ x: 1, y: 1 }], '#aa272c');
    projectService.removeColor('#aa272c');
    expect(projectService.getState().colors).toEqual([]);
    expect(projectService.getFrameComposite(0)['1,1']).toBe('#aa272c');
  });

  it('belongs to one project and drops invalid values from a file', () => {
    projectService.addColors(['#aa272c']);
    projectService.createNewProject('other', 8, 8, 12);
    expect(projectService.getState().colors).toEqual([]);
    const doc = JSON.parse(projectService.getRawJson());
    projectService.setProjectJson(JSON.stringify({ ...doc, colors: ['red;background:url(x)', 5, '#123456'] }));
    expect(projectService.getState().colors).toEqual(['#123456']);
  });
});
