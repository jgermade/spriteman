/**
 * Builds a four-legged drake through the editor UI: two pairs of legs, a tail of four pieces,
 * a jaw and fire. It is the example that is not a person.
 *
 *   npx vite --port 3111            # in another terminal
 *   node scripts/ui-drake.mjs [output.json] [url]
 */
import { EditorDriver } from './ui-driver.mjs';

const [output = 'drake.spritemotion.json', url = 'http://localhost:3111/'] = process.argv.slice(2);
const COLORS = {
  p: '#5b3a8c', l: '#8a62c9', d: '#37215c', c: '#e8b36a', s: '#f2c14e', y: '#fff275', k: '#160f24', w: '#f3ead2',
  1: '#fff6c2', 2: '#ffb52e', 3: '#e2491f',
};

// --- Drawings: rounded limbs lit from above, as cells of the canvas ---
const NEAR = ['l', 'p', 'd'];
/** A limb from one point to another, each with its thickness. */
const limb = ([x0, y0, r0], [x1, y1, r1], [light, base, dark] = NEAR) => {
  const cells = new Map();
  const length = Math.hypot(x1 - x0, y1 - y0) || 1;
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 128; x++) {
      const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / length ** 2));
      const [dx, dy] = [x - x0 - (x1 - x0) * t, y - y0 - (y1 - y0) * t];
      const radius = r0 + (r1 - r0) * t;
      if (Math.hypot(dx, dy) > radius) continue;
      const height = dy / radius;
      cells.set(`${x},${y}`, height < -0.45 ? light : height > 0.5 ? dark : base);
    }
  }
  return cells;
};
/** Puts rows of colour keys, or another drawing, over a drawing. */
const over = (cells, ...details) => {
  const out = new Map(cells);
  for (const detail of details) {
    if (detail instanceof Map) for (const [key, color] of detail) out.set(key, color);
    else {
      const [left, top, ...rows] = detail;
      rows.forEach((row, y) => [...row].forEach((color, x) => { if (color !== '.') out.set(`${left + x},${top + y}`, color); }));
    }
  }
  return out;
};
const toRows = (cells) => {
  const places = [...cells.keys()].map((key) => key.split(',').map(Number));
  const [left, top] = [0, 1].map((axis) => Math.min(...places.map((place) => place[axis])));
  const rows = [];
  for (const [x, y] of places) (rows[y - top] ||= [])[x - left] = cells.get(`${x},${y}`);
  return { place: [left, top], rows: Array.from(rows, (row) => Array.from(row || [], (cell) => cell || '.')) };
};
const spike = (x, y) => [x, y, '.s..', 'sss.', 'ssss'];

const leg = (x, back, tone) => limb([x, 42, back ? 5.2 : 4.2], [x + (back ? 3 : -2), 50, 2.6], tone);
const shin = (x, back, tone) => limb([x + (back ? 3 : -2), 50, 2.4], [x - (back ? 1 : 0), 57, 2], tone);
const foot = (x, back, tone) => over(limb([x - (back ? 1 : 0), 58, 1.8], [x + 4, 58.6, 1.5], tone), [x + 4, 59, 'w.w']);

// Back to front: name, drawing, joint and parent.
const PARTS = [
  ['tail_4', over(limb([14, 43, 2], [6, 44, 1]), [1, 40, '..ss...', '.sssss.', 'sssssss', '.sssss.', '..ss...']), [14, 43], 'tail_3'],
  ['tail_3', over(limb([23, 41, 2.8], [14, 43, 2]), [16, 36, '.s.', 'sss']), [22, 41], 'tail_2'],
  ['tail_2', over(limb([32, 39, 3.8], [23, 41, 2.8]), [25, 34, '.s.', 'sss']), [31, 39], 'tail_1'],
  ['tail_1', over(limb([42, 38, 5.2], [32, 39, 3.8]), spike(33, 32)), [41, 38], 'hips'],
  ['hips', over(limb([47, 39, 7.5], [58, 38, 7]), limb([50, 45, 1.6], [60, 44, 1.6], ['c', 'c', 'c']), spike(43, 29), spike(51, 28)), [57, 38], 'body'],
  ['body', over(limb([58, 38, 7.2], [70, 37, 8]), limb([58, 44, 1.6], [72, 43, 1.8], ['c', 'c', 'c']), spike(59, 28), spike(67, 26)), [64, 38]],
  ['jaw', over(limb([90, 27, 2], [100, 28.5, 1.2], ['p', 'd', 'd']), [93, 25, 'w..w']), [89, 26], 'head'],
  ['neck', over(limb([72, 34, 6.2], [84, 23, 4.2]), limb([78, 36, 1.4], [87, 26, 1.2], ['c', 'c', 'c']), spike(73, 23)), [74, 35], 'body'],
  ['head', over(limb([87, 21, 5], [99, 23.5, 2.8]), [80, 13, 's.....', 'ss....', '.sss..', '..ssss', '...sss'], [90, 18, 'yyy', 'yky', '.k.'], [100, 21, 'k'], [92, 26, 'w..w..w']), [84, 23], 'neck'],
  ['leg_back_near', leg(47, true), [47, 42], 'hips'],
  ['foot_back_near', foot(47, true), [46, 57], 'shin_back_near'],
  ['shin_back_near', shin(47, true), [50, 50], 'leg_back_near'],
  ['leg_front_near', leg(69, false), [69, 42], 'body'],
  ['foot_front_near', foot(69, false), [69, 57], 'shin_front_near'],
  ['shin_front_near', shin(69, false), [67, 50], 'leg_front_near'],
];
/** The far legs are copies of the near ones. */
const FAR = { dx: 6, dy: 0, darken: 30 };
/** The end of each foot, which is what gets grabbed. */
const FEET = Object.fromEntries(PARTS.filter(([name]) => name.startsWith('foot')).map(([name, cells, joint]) => {
  const far = ([x, y]) => Math.hypot(x - joint[0], y - joint[1]);
  const [x, y] = [...cells.keys()].map((key) => key.split(',').map(Number)).sort((a, b) => far(b) - far(a))[0];
  const leg = name.slice(5);
  return [[leg, [x, y]], [leg.replace('near', 'far'), [x + FAR.dx, y + FAR.dy]]];
}).flat());

const flame = (length, width, wave, [left, top]) => {
  const cells = new Map();
  for (let i = 0; i <= length; i++) {
    const t = i / length;
    const half = width * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.88)) ** 0.7 * (0.35 + 0.65 * t);
    const middle = top + Math.sin(t * 5 + wave) * 2.2 * t;
    for (let y = Math.ceil(middle - half); y <= middle + half; y++) {
      const edge = Math.abs(y - middle) / (half || 1) + t * 0.45;
      cells.set(`${left + i},${y}`, edge < 0.55 ? '1' : edge < 0.95 ? '2' : '3');
    }
  }
  return cells;
};

const ui = await EditorDriver.open(url);
const phase = async (name, work) => {
  ui.phase = name;
  const started = Date.now();
  try {
    await work();
  } catch (error) {
    await ui.page.screenshot({ path: output.replace(/\.json$/, '.failed.png') });
    await ui.browser.close();
    throw error;
  }
  console.log(`${String(ui.counts[name] || 0).padStart(4)} actions  ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
};
const pose = async (name, values) => {
  await ui.selectLayer(name);
  for (const [field, value] of Object.entries(values)) {
    if (field === 'easing') await ui.easing(value); else await ui.field(field, value);
  }
};
/** Paints a drawing, over the one it starts from if there is any. */
const paint = (cells, from = new Map()) => {
  const blank = (other) => new Map([...other.keys()].map((key) => [key, '.']));
  const { place, rows } = toRows(over(blank(from), cells));
  return ui.paint(rows, place, COLORS, from.size ? toRows(over(blank(cells), from)).rows : []);
};
/** Puts the feet on the floor, each some pixels away from where it stands. */
const stand = async (moved = {}) => {
  for (const [name, [x, y]] of Object.entries(FEET)) {
    const [dx, dy] = moved[name] || [0, 0];
    await ui.reach(`foot_${name}`, [x + 0.5 + dx, y + 0.5 - dy]);
  }
};
const tail = async (...angles) => {
  for (const [i, angle] of angles.entries()) await ui.rotate(`tail_${i + 1}`, angle);
};

await phase('project', async () => {
  await ui.createProject('drake', '128x64', 12);
  await ui.addColors(Object.values(COLORS));
});

await phase(`drawing ${PARTS.length} sprites`, async () => {
  for (const [index, [name, cells]] of PARTS.entries()) {
    if (index) await ui.addLayer(name); else await ui.renameLayer(0, name);
    await paint(cells);
  }
  await ui.addLayer('fire');
});

await phase('rigging', async () => {
  for (const [name, , joint, parent] of PARTS) await ui.placeJoint(name, joint, parent);
  await ui.placeJoint('fire', [100, 26], 'head');
  // The feet stay flat whatever the leg does.
  for (const name of ['foot_back_near', 'foot_front_near']) {
    await ui.selectLayer(name);
    await ui.button('keep-angle');
  }
  for (const [name, amount] of [['tail_2', 30], ['tail_3', 45], ['tail_4', 60]]) await ui.sway(name, amount);
});

await phase('the far legs, as copies', async () => {
  for (const name of ['leg_front_near', 'leg_back_near']) await ui.duplicate(name, FAR);
});

await phase('idle (12 frames)', async () => {
  await ui.field('frames', 12);
  await ui.button('loop');
  await tail(8, 10, 12, 14);
  await ui.button('key-all');
  await ui.button('copy');
  await ui.goTo(6);
  await ui.move('body', 0, 1);
  await stand();
  await tail(-4, -2, 0, 4);
  await ui.rotate('neck', 5);
  await ui.rotate('head', -3);
});

await phase('walk (8 frames)', async () => {
  await ui.newClip('walk', 8, true);
  await ui.button('paste');
  // Diagonal pairs: the near front leg and the far back one go together.
  await ui.move('body', 0, 1);
  await stand({ front_near: [7, 0], back_far: [7, 0], front_far: [-7, 0], back_near: [-7, 0] });
  await tail(14, 8, 8, 8);
  await ui.button('key-all');
  await ui.button('copy');
  await ui.goTo(4);
  await ui.button('paste-swap');
  // Halfway, the two that go forward are in the air.
  await ui.goTo(2);
  await ui.move('body', 0, -1);
  await stand({ front_far: [0, 6], back_near: [0, 6] });
  await ui.rotate('neck', -4);
  await ui.rotate('head', 5);
  await ui.button('key-all');
  await ui.button('copy');
  await ui.goTo(6);
  await ui.button('paste-swap');
});

await phase('tail slam (12 frames)', async () => {
  await ui.newClip('tail_slam', 12, false);
  await stand();
  await tail(8, 10, 12, 14);
  await ui.button('key-all');
  await ui.button('copy');
  await ui.goTo(11);
  await ui.button('paste');
  // Up and slow...
  await ui.goTo(4);
  await ui.move('body', 3, 1);
  await stand();
  await tail(48, 26, 26, 28);
  await ui.rotate('neck', 8);
  await ui.button('key-all');
  // ...down in two frames, and it stays there for a moment.
  await ui.goTo(6);
  await ui.move('body', -2, 2);
  await stand();
  await tail(-24, -10, -2, 6);
  await ui.rotate('neck', -8);
  await ui.button('key-all');
  await ui.goTo(8);
  await ui.button('key-all');
  await ui.goTo(4);
  await ui.trail('tail_4', { count: 2, length: 2, newest: COLORS.w, oldest: COLORS.l, shape: 'arc' });
});

await phase('fire (14 frames)', async () => {
  await ui.newClip('fire', 14, false);
  await ui.button('paste');
  await ui.goTo(13);
  await ui.button('paste');
  // Breathes in...
  await ui.goTo(3);
  await ui.move('body', -3, 1);
  await stand();
  await ui.rotate('neck', -16);
  await ui.rotate('head', 14);
  await tail(16, 14, 14, 16);
  await ui.button('key-all');
  // ...and out.
  await ui.goTo(5);
  await ui.move('body', 1, 1);
  await stand();
  await ui.rotate('neck', 12);
  await ui.rotate('head', -14);
  await ui.rotate('jaw', 26);
  await tail(-6, 0, 4, 8);
  await ui.button('key-all');
  await ui.goTo(11);
  await ui.button('key-all');
  const mouth = [103, 29];
  const flames = [flame(9, 3, 0, mouth), flame(23, 7, 0, mouth), flame(23, 7, 2.6, mouth)];
  for (const [i, cells] of flames.entries()) {
    await ui.goTo(5 + i * 2);
    await ui.selectLayer('fire');
    await ui.button('drawing-add');
    await paint(cells, flames[i - 1]);
  }
  await ui.goTo(11);
  await ui.selectLayer('fire');
  // It goes out through the small one.
  await ui.button('drawing-next');
  await ui.goTo(12);
  await ui.button('drawing-prev');
  await ui.button('inbetween-all');
});

await ui.exportProject(output);
if (ui.errors.length) console.log('Browser errors:', ui.errors);
await ui.person();
await ui.browser.close();
