/**
 * What the modifier keys turn the pointer into. They follow Aseprite and Clip Studio Paint,
 * so hands trained there work here: a key held is a tool borrowed, and it goes back when
 * the key is released.
 */
export interface Held { shift: boolean; ctrl: boolean; alt: boolean; space: boolean }
export type Gesture = 'pan' | 'zoom' | 'brush-size' | 'pick-color' | 'move-layer' | 'line' | 'select-add' | 'select-subtract';

interface Point { x: number; y: number }
export interface Selection { left: number; top: number; right: number; bottom: number; cells: Set<string> | null }

export function readGesture({ shift, ctrl, alt, space }: Held, tool: string): Gesture | null {
  if (space) return ctrl ? 'zoom' : 'pan';
  if (ctrl && alt) return 'brush-size';
  if (shift && tool === 'pencil') return 'line';
  if (shift && tool === 'selection') return alt ? 'select-subtract' : ctrl ? null : 'select-add';
  if (alt) return 'pick-color';
  return ctrl ? 'move-layer' : null;
}

/** Bends a line to the closest angle that makes even steps: 0, 26.6, 45, 63.4 or 90 degrees. */
export function snapAngle(from: Point, to: Point): Point {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const reach = Math.max(Math.abs(dx), Math.abs(dy));
  const half = Math.round(reach / 2);
  const angle = Math.atan2(Math.abs(dy), Math.abs(dx));
  const [x, y] = [[reach, 0], [reach, half], [reach, reach], [half, reach], [0, reach]]
    .reduce((best, next) => (Math.abs(Math.atan2(next[1], next[0]) - angle) < Math.abs(Math.atan2(best[1], best[0]) - angle) ? next : best));
  return { x: from.x + Math.sign(dx) * x, y: from.y + Math.sign(dy) * y };
}

/** A shape being dragged: Shift makes it regular, Ctrl grows it from its centre. */
export function constrainShape(tool: string, start: Point, end: Point, held: { shift: boolean; ctrl: boolean }): { start: Point; end: Point } {
  let to = end;
  if (held.shift && tool === 'line') to = snapAngle(start, end);
  else if (held.shift) {
    const side = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y));
    to = { x: start.x + (end.x < start.x ? -side : side), y: start.y + (end.y < start.y ? -side : side) };
  }
  return { start: held.ctrl ? { x: 2 * start.x - to.x, y: 2 * start.y - to.y } : start, end: to };
}

/** Keeps a movement on the axis it goes along the most. */
export function lockAxis(dx: number, dy: number): [number, number] {
  return Math.abs(dx) >= Math.abs(dy) ? [dx, 0] : [0, dy];
}

const cellsOf = ({ left, top, right, bottom, cells }: Selection): Set<string> => {
  if (cells) return cells;
  const all = new Set<string>();
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) all.add(`${x},${y}`);
  return all;
};

export function isSelected(selection: Selection | null, { x, y }: Point): boolean {
  return !!selection && x >= selection.left && x <= selection.right && y >= selection.top && y <= selection.bottom
    && (!selection.cells || selection.cells.has(`${x},${y}`));
}

/** Adds an area to a selection or takes it away. Null when nothing is left. */
export function combineSelection(before: Selection | null, area: Selection, mode: 'add' | 'subtract'): Selection | null {
  if (!before) return mode === 'add' ? area : null;
  const cells = new Set(cellsOf(before));
  for (const cell of cellsOf(area)) if (mode === 'add') cells.add(cell); else cells.delete(cell);
  if (!cells.size) return null;
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const cell of cells) {
    const [x, y] = cell.split(',').map(Number);
    bounds.left = Math.min(bounds.left, x);
    bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y);
    bounds.bottom = Math.max(bounds.bottom, y);
  }
  return { ...bounds, cells };
}

/** Moves a selection; what leaves the canvas is dropped. */
export function shiftSelection(selection: Selection, dx: number, dy: number, width: number, height: number): Selection | null {
  const cells = new Set<string>();
  for (const cell of cellsOf(selection)) {
    const [x, y] = cell.split(',').map(Number);
    if (x + dx >= 0 && y + dy >= 0 && x + dx < width && y + dy < height) cells.add(`${x + dx},${y + dy}`);
  }
  return combineSelection({ left: 0, top: 0, right: 0, bottom: 0, cells }, { left: 0, top: 0, right: -1, bottom: -1, cells: new Set() }, 'add');
}

/** Sides of the cells that border on something not selected, as segments. */
export function selectionEdges(selection: Selection): Array<[number, number, number, number]> {
  const { left, top, right, bottom, cells } = selection;
  if (!cells) return [[left, top, right + 1, top], [right + 1, top, right + 1, bottom + 1], [right + 1, bottom + 1, left, bottom + 1], [left, bottom + 1, left, top]];
  const edges: Array<[number, number, number, number]> = [];
  for (const cell of cells) {
    const [x, y] = cell.split(',').map(Number);
    if (!cells.has(`${x},${y - 1}`)) edges.push([x, y, x + 1, y]);
    if (!cells.has(`${x},${y + 1}`)) edges.push([x, y + 1, x + 1, y + 1]);
    if (!cells.has(`${x - 1},${y}`)) edges.push([x, y, x, y + 1]);
    if (!cells.has(`${x + 1},${y}`)) edges.push([x + 1, y, x + 1, y + 1]);
  }
  return edges;
}
