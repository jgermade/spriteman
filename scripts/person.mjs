/**
 * Estimates what a session driven by a script would cost a person.
 *
 * Counting actions hides most of the effort: one "stroke" may have thirty corners that must
 * land on one pixel, panels scroll by themselves for a script, and fields are filled without
 * clicking them. This records the gestures that reach the page and prices them with two
 * standard models of interaction: Fitts's law for aiming and the keystroke-level model for
 * the rest. The constants are textbook averages, not measurements of real users.
 *
 * It is a floor: somebody who knows the editor, never fails and already knows where every
 * point goes. Looking at the result, thinking about the drawing and correcting are not in it.
 */
const COST = {
  press: 0.1, key: 0.28, homing: 0.4, think: 1.2, scroll: 0.9, zoom: 2.5, file: 6,
};
/** Aiming at something of size `width` from `distance` pixels away. */
export const aim = (distance, width) => 0.2 + 0.15 * Math.log2(distance / Math.max(1, width) + 1);
/** How far off each tool may land, in pixels of the drawing. */
const TOLERANCE = { lasso: 2, selection: 2, joint: 3, rotate: 2, reach: 2, 'move-part': 2, fill: 4 };
/** Smaller targets than this, in pixels of the screen, need zooming in first. */
const FINE = 6;

/** Runs inside the page. Only listens. */
function observe() {
  const log = [];
  window.__person = log;
  let drag = null;
  let pointer = [750, 400];
  const now = () => Date.now();
  const describe = (node) => {
    const control = node.closest?.('button, input, select, label, a, .palette-swatch, .frame-cell, .layer-item, [data-rig], canvas') || node;
    const { left, top, width, height } = control.getBoundingClientRect();
    const data = Object.entries(control.dataset || {})[0];
    return {
      canvas: control.classList?.contains('stage-canvas-full') || false,
      name: data && !control.matches('.frame-cell') ? `${data[0]}=${data[1]}`
        : control.id || (control.className?.split?.(' ') || []).find((name) => !/^(btn|is-|active)/.test(name)) || control.tagName,
      left, top, width, height,
    };
  };
  addEventListener('pointerdown', (event) => {
    const target = describe(event.target);
    const zoom = parseFloat(document.querySelector('.hud-zoom-badge')?.textContent) || 1;
    const tool = document.querySelector('[data-paint-tool][aria-pressed="true"]')?.dataset.paintTool;
    drag = { kind: 'press', at: now(), x: event.clientX, y: event.clientY, target, zoom, tool, held: event.ctrlKey || event.altKey, path: [[event.clientX, event.clientY]] };
    log.push(drag);
  }, true);
  addEventListener('pointermove', (event) => {
    pointer = [event.clientX, event.clientY];
    if (!drag) return;
    for (const { clientX, clientY } of event.getCoalescedEvents?.() || [event]) drag.path.push([clientX, clientY]);
  }, true);
  addEventListener('pointerup', () => { drag = null; }, true);
  addEventListener('keydown', (event) => log.push({
    kind: 'key', at: now(), key: event.key, pointer, ctrl: event.ctrlKey || event.metaKey, modifier: ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key),
    typing: event.target.matches?.('input:not([type="range"]):not([type="checkbox"]), textarea') || false,
  }), true);
  addEventListener('input', (event) => {
    const node = event.target;
    if (node.type === 'checkbox' || node.type === 'file') return;
    log.push({ kind: node.matches('select') ? 'select' : node.type === 'range' ? 'range' : 'text', at: now(), length: String(node.value ?? '').length, target: describe(node) });
  }, true);
  addEventListener('change', (event) => { if (event.target.type === 'file') log.push({ kind: 'file', at: now() }); }, true);
  addEventListener('scroll', (event) => {
    if (event.target.nodeType === 1) log.push({ kind: 'scroll', at: now(), area: event.target.className?.split?.(' ')[0] || '' });
  }, true);
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) log.push({ kind: 'wait', at: performance.timeOrigin + entry.startTime, seconds: entry.duration / 1000 });
  }).observe({ entryTypes: ['longtask'] });
}

export const watchPerson = (page) => page.addInitScript(observe);

export async function readPerson(page, phases) {
  const log = (await page.evaluate(() => window.__person)).sort((a, b) => a.at - b.at);
  const phaseAt = (at) => phases.findLast((phase) => phase.at <= at)?.name || phases[0].name;
  const rows = new Map();
  const uses = new Map();
  const totals = {
    gestures: 0, corners: 0, fine: 0, scrolls: 0, zooms: 0,
    seconds: { deciding: 0, aiming: 0, drawing: 0, typing: 0, scrolling: 0, zooming: 0, waiting: 0 },
  };
  let hand = [750, 400];
  let typing = false;
  let previous = '';
  let field = '';
  let zoomedAt = null;
  let scrolledFor = -Infinity;
  for (const event of log) {
    const phase = phaseAt(event.at);
    if (!rows.has(phase)) rows.set(phase, { gestures: 0, seconds: 0 });
    const row = rows.get(phase);
    const spend = (kind, seconds) => { totals.seconds[kind] += seconds; row.seconds += seconds; };
    const gesture = () => { totals.gestures++; row.gestures++; };
    const mouse = () => { if (typing) spend('typing', COST.homing); typing = false; };
    const point = (target, width) => {
      mouse();
      const to = [target.left + target.width / 2, target.top + target.height / 2];
      spend('aiming', aim(Math.hypot(to[0] - hand[0], to[1] - hand[1]), width) + COST.press);
      hand = to;
    };
    const use = (target) => {
      // The same control again, or drawing on, needs no decision. What to pick from the menu
      // was already decided when opening it.
      if (target.name !== previous && !(previous === 'key w' && target.name.startsWith('quick'))) spend('deciding', COST.think);
      previous = target.name;
      uses.set(target.name, (uses.get(target.name) || 0) + 1);
    };
    if (event.kind === 'press' && event.target.canvas) {
      gesture();
      // Borrowing a tool with a held key is a choice, like the shortcut that does the same.
      const name = event.held ? 'canvas held' : 'canvas';
      if (previous !== name) spend('deciding', event.held ? COST.think : COST.think / 2);
      previous = name;
      if (event.held) uses.set('held key', (uses.get('held key') || 0) + 1);
      // Borrowing the eyedropper or grabbing a layer needs any point of it.
      const tolerance = (event.held ? 3 : TOLERANCE[event.tool] || 1) * event.zoom;
      if (event.held) spend('typing', COST.key);
      if (tolerance < FINE) {
        totals.fine++;
        // Zooming in lasts while the work stays around the same place.
        if (!zoomedAt || Math.hypot(event.x - zoomedAt[0], event.y - zoomedAt[1]) > 150) { spend('zooming', COST.zoom); totals.zooms++; }
        zoomedAt = [event.x, event.y];
      }
      const width = Math.max(FINE, tolerance);
      mouse();
      spend('aiming', aim(Math.hypot(event.x - hand[0], event.y - hand[1]), width) + COST.press);
      const scale = width / tolerance;
      for (let i = 1; i < event.path.length; i++) {
        const [a, b] = [event.path[i - 1], event.path[i]];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]) * scale;
        if (length < 1) continue;
        spend('drawing', aim(length, width));
        totals.corners++;
      }
      hand = event.path.at(-1);
    } else if (event.kind === 'press') {
      gesture();
      use(event.target);
      point(event.target, Math.min(event.target.width, event.target.height));
      field = event.target.name;
    } else if (event.kind === 'text') {
      gesture();
      if (field !== event.target.name) { use(event.target); point(event.target, Math.min(event.target.width, event.target.height)); }
      spend('typing', COST.homing + event.length * COST.key);
      typing = true;
      field = '';
    } else if (event.kind === 'range') {
      // The press already reached it; what is left is stopping at the right value.
      spend('aiming', aim(60, 8));
    } else if (event.kind === 'select') {
      gesture();
      use(event.target);
      point(event.target, Math.min(event.target.width, event.target.height));
      // The list opens next to the field.
      spend('aiming', aim(100, 20) + COST.press);
    } else if (event.kind === 'key') {
      if (event.modifier) continue;
      spend('typing', COST.key * (event.ctrl ? 2 : 1));
      if (event.typing) continue;
      // A shortcut: the other hand is already on the keyboard, so the pointer does not move.
      const name = `key ${event.key}`;
      if (event.key === 'i' || event.key === 'q') {
        // These act on what is under the pointer, which has to get there first.
        spend('aiming', aim(Math.hypot(event.pointer[0] - hand[0], event.pointer[1] - hand[1]), 12));
        hand = event.pointer;
      }
      if (name === previous) continue;
      gesture();
      use({ name });
    } else if (event.kind === 'file') {
      spend('deciding', COST.file);
    } else if (event.kind === 'wait') {
      if (event.seconds > 0.1) spend('waiting', event.seconds);
    } else if (event.kind === 'scroll' && event.at - scrolledFor > 250) {
      spend('scrolling', COST.scroll);
      totals.scrolls++;
      scrolledFor = event.at;
    }
  }
  const seconds = Object.values(totals.seconds).reduce((sum, value) => sum + value, 0);
  return { ...totals, total: seconds, phases: [...rows], uses: [...uses].sort((a, b) => b[1] - a[1]) };
}

export function printPerson(report) {
  const time = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
  console.log(`As a person: at least ${time(report.total)} min · ${report.gestures} gestures · ${report.corners} corners drawn · `
    + `${report.scrolls} panel scrolls · ${report.fine} gestures too fine at this zoom (${report.zooms} zooms)`);
  console.log(`  ${Object.entries(report.seconds).map(([kind, seconds]) => `${kind} ${time(seconds)}`).join(' · ')}`);
  for (const [name, { gestures, seconds }] of report.phases) console.log(`  ${time(seconds).padStart(6)}  ${String(gestures).padStart(4)}  ${name}`);
  console.log(`  most used: ${report.uses.slice(0, 10).map(([name, times]) => `${name} ×${times}`).join(', ')}`);
}
