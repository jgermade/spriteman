import { describe, expect, it } from 'vitest';
import {
  combineSelection, constrainShape, isSelected, lockAxis, readGesture, selectionEdges, shiftSelection, snapAngle,
} from '../helpers/modifier.helper';

const held = (keys: string) => ({ shift: keys.includes('s'), ctrl: keys.includes('c'), alt: keys.includes('a'), space: keys.includes('_') });

describe('modifiers', () => {
  it('borrow the same tools as other editors', () => {
    const table: Array<[string, string, string | null]> = [
      ['', 'pencil', null], ['_', 'pencil', 'pan'], ['_c', 'rotate', 'zoom'], ['a', 'fill', 'pick-color'], ['c', 'pencil', 'move-layer'],
      ['ca', 'pencil', 'brush-size'], ['s', 'pencil', 'line'], ['sc', 'pencil', 'line'], ['s', 'selection', 'select-add'],
      ['sa', 'selection', 'select-subtract'], ['s', 'rotate', null], ['s', 'rectangle', null],
    ];
    for (const [keys, tool, gesture] of table) expect([keys, tool, readGesture(held(keys), tool)]).toEqual([keys, tool, gesture]);
  });

  it('snaps lines to even steps in every direction', () => {
    const from = { x: 10, y: 10 };
    expect(snapAngle(from, { x: 20, y: 11 })).toEqual({ x: 20, y: 10 });
    expect(snapAngle(from, { x: 20, y: 14 })).toEqual({ x: 20, y: 15 });
    expect(snapAngle(from, { x: 1, y: 2 })).toEqual({ x: 1, y: 1 });
    expect(snapAngle(from, { x: 9, y: 0 })).toEqual({ x: 10, y: 0 });
    expect(snapAngle(from, from)).toEqual(from);
  });

  it('makes shapes regular and centred', () => {
    const [start, end] = [{ x: 10, y: 10 }, { x: 14, y: 7 }];
    expect(constrainShape('rectangle', start, end, { shift: true, ctrl: false })).toEqual({ start, end: { x: 14, y: 6 } });
    expect(constrainShape('circle', start, end, { shift: false, ctrl: true })).toEqual({ start: { x: 6, y: 13 }, end });
    expect(lockAxis(3, -5)).toEqual([0, -5]);
  });

  it('adds to a selection, takes away from it and moves it', () => {
    const area = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, cells: null });
    const both = combineSelection(area(0, 0, 1, 1), area(4, 0, 5, 1), 'add')!;
    expect(both).toMatchObject({ left: 0, top: 0, right: 5, bottom: 1 });
    expect([isSelected(both, { x: 1, y: 1 }), isSelected(both, { x: 3, y: 0 }), isSelected(null, { x: 0, y: 0 })]).toEqual([true, false, false]);
    expect(selectionEdges(both)).toHaveLength(16);
    expect(combineSelection(both, area(0, 0, 3, 3), 'subtract')).toMatchObject({ left: 4, right: 5 });
    expect(combineSelection(both, area(0, 0, 9, 9), 'subtract')).toBeNull();
    expect(shiftSelection(both, 3, 0, 8, 8)).toMatchObject({ left: 3, right: 7 });
    expect(shiftSelection(both, 20, 0, 8, 8)).toBeNull();
  });
});
