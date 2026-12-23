/**
 * Keyboard shortcuts of the editor. One hand stays on the keyboard and the other draws, so
 * the plain letters follow what other pixel art editors use.
 */
export type ShortcutAction =
  | { tool: string }
  | { selection: 'copy' | 'cut' | 'paste' | 'delete' }
  | { stage: 'select-all' | 'deselect' | 'pick-color' | 'pick-layer' | 'fit' }
  | { frame: number }
  | { layer: number }
  | { command: 'eraser' | 'play' | 'help' | 'menu' | 'duplicate' };

interface KeyPress { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }

const TOOLS: Record<string, string> = {
  b: 'pencil', g: 'fill', u: 'shape', m: 'selection', l: 'lasso', j: 'joint', r: 'rotate', h: 'reach', v: 'move-part',
};

const PLAIN: Record<string, ShortcutAction> = {
  e: { command: 'eraser' },
  p: { command: 'play' },
  w: { command: 'menu' },
  '?': { command: 'help' },
  i: { stage: 'pick-color' },
  q: { stage: 'pick-layer' },
  z: { stage: 'fit' },
  delete: { selection: 'delete' },
  backspace: { selection: 'delete' },
  arrowleft: { frame: -1 },
  arrowright: { frame: 1 },
  ',': { frame: -1 },
  '.': { frame: 1 },
  arrowup: { layer: -1 },
  arrowdown: { layer: 1 },
  ...Object.fromEntries(Object.entries(TOOLS).map(([key, tool]) => [key, { tool }])),
};

const WITH_CTRL: Record<string, ShortcutAction> = {
  a: { stage: 'select-all' },
  d: { stage: 'deselect' },
  c: { selection: 'copy' },
  x: { selection: 'cut' },
  v: { selection: 'paste' },
  j: { command: 'duplicate' },
};

export function readShortcut(event: KeyPress): ShortcutAction | null {
  if (event.altKey) return null;
  const table = event.ctrlKey || event.metaKey ? WITH_CTRL : PLAIN;
  const key = event.key.toLowerCase();
  return Object.hasOwn(table, key) ? table[key] : null;
}

/**
 * Whether a key belongs to the focused control. A slider or a checkbox keeps the focus after
 * being used, and must not leave the letters dead: it only needs the arrows.
 */
export function isTyping(target: { tagName?: string; type?: string; isContentEditable?: boolean } | null, key: string): boolean {
  if (!target) return false;
  if (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true;
  if (target.tagName !== 'INPUT') return false;
  if (target.type === 'range') return key.startsWith('Arrow');
  return target.type !== 'checkbox' && target.type !== 'color';
}

/** What the help lists: the keys and the message that says what they do. */
export const SHORTCUT_HELP: Array<{ title: string; items: Array<[string, string]> }> = [
  { title: 'draw', items: [['B', 'pencil'], ['E', 'eraser'], ['G', 'fill'], ['U', 'shape'], ['I', 'pick_color'], ['X', 'swap'], ['[ ]', 'size']] },
  { title: 'move', items: [['← →', 'frame'], ['↑ ↓', 'layer'], ['Q', 'pick_layer'], ['Ctrl J', 'duplicate'], ['W', 'menu'], ['Z', 'fit'], ['P', 'play'], ['+', 'add_frame']] },
  { title: 'select', items: [['M', 'selection'], ['Ctrl A', 'select_all'], ['Ctrl D', 'deselect'], ['Del', 'delete'], ['Ctrl C X V', 'clipboard'], ['L', 'lasso'], ['Ctrl Z', 'undo']] },
  { title: 'pose', items: [['J', 'joint'], ['R', 'rotate'], ['H', 'reach'], ['V', 'move_part']] },
  { title: 'held', items: [['Space', 'pan'], ['Ctrl Space', 'zoom'], ['Alt', 'pick'], ['Ctrl', 'move_layer'], ['Ctrl Alt', 'brush'], ['Shift', 'line']] },
  { title: 'held_shapes', items: [['Shift', 'regular'], ['Ctrl', 'centre'], ['Space', 'relocate']] },
  { title: 'held_selection', items: [['Shift', 'add'], ['Shift Alt', 'subtract'], ['Ctrl', 'move_inside']] },
  { title: 'held_pose', items: [['Shift', 'snap']] },
];
