/**
 * In-betweening exercise: takes the 6-frame sword attack of a CC0 reference and, through the
 * editor UI only, builds the 21 frames that go from each original pose to the next.
 * Reference: "Gothicvania Patreon's Collection" by ansimuz (opengameart.org), CC0. Its frames
 * are traced as separate sprites in ui-hero.sprites.json.
 *
 *   npx vite --port 3111            # in another terminal
 *   node scripts/ui-hero.mjs [output.json] [url]
 */
import { readFileSync } from 'node:fs';
import { EditorDriver } from './ui-driver.mjs';

const [output = 'hero.spritemotion.json', url = 'http://localhost:3111/'] = process.argv.slice(2);
const SPRITES = JSON.parse(readFileSync(new URL('./ui-hero.sprites.json', import.meta.url)));
const COLORS = {
  R: '#ed053e', m: '#810936', k: '#130a1b', b: '#983e1d', o: '#bc6c17', W: '#ffd9b9', y: '#ffcc61', g: '#af9785',
  d: '#671915', s: '#e1924d', p: '#573b60', P: '#966495', c: '#ffc98b',
};
/** Frames from one original pose to the next. */
const STEP = 4;
/** Where the 96x48 reference sits on the canvas. */
const at = (x, y) => [x + 14, y + 70];

// Back to front: joint in the reference and parent.
const PARTS = [
  ['cape', [44, 16]],
  ['thigh_back', [46, 34]], ['shin_back', [42, 41], 'thigh_back'],
  ['thigh_front', [49, 34]], ['shin_front', [55, 36], 'thigh_front'],
  ['arm', [55, 19]], ['blade', [65, 18], 'arm'],
  ['torso', [47, 33]], ['scabbard', [43, 33]], ['head', [51, 22]], ['pad', [46, 18]],
];

const REST = { rotation: 0, x: 0, y: 0, scale_x: 100, scale_y: 100 };
// Pose of each rigid sprite in the six original frames. A missing value is the rest one.
const POSES = {
  thigh_back: [{ rotation: -34 }, { rotation: 17, x: -3 }, { x: -1 }, {}, {}, {}],
  shin_back: [{ rotation: -31 }, { rotation: -81 }, {}, {}, {}, {}],
  thigh_front: [{ rotation: 37, x: -1 }, { rotation: 49, x: -5 }, {}, {}, {}, {}],
  shin_front: [{ rotation: -30 }, { rotation: -72 }, {}, {}, {}, {}],
  arm: [{ rotation: 90, y: 1 }, { rotation: 110, x: -9, y: 6 }, { scale_x: 135, x: 2, y: 1 }, {}, { x: -12, y: -1 }, { x: -13 }],
  blade: [{ scale_x: 5, scale_y: 5 }, { scale_x: 5, scale_y: 5 }, { scale_x: 30 }, {}, { scale_x: 40 }, { scale_x: 5, scale_y: 5 }],
  scabbard: [{ rotation: -14, x: -1, y: -1 }, { rotation: -40, scale_x: 30, scale_y: 30, x: 2 }, { rotation: 56, x: -2, y: -1 }, { rotation: 28, x: -1 }, {}, {}],
  pad: [{ x: -2, y: -2 }, { x: 3, y: 6 }, { x: -3 }, { x: -1 }, {}, {}],
};
// Drawing of the sprites that change shape in the six original frames.
const DRAWN = { cape: [0, 1, 2, 3, 4, 5], torso: [0, 1, 0, 0, 0, 0], head: [0, 1, 0, 0, 0, 0] };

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
const round = (value) => Math.round(value * 10) / 10;

/** Types only the values that differ from what the panel shows. */
const pose = async (name, values) => {
  await ui.selectLayer(name);
  for (const [field, value] of Object.entries(values)) {
    const input = ui.page.locator(`[data-rig="${field}"]`);
    if (Math.abs(Number(await input.inputValue()) - value) > 0.04) await ui.field(field, value);
  }
};

const box = (rows, [left, top]) => {
  const cells = rows.flatMap((row, y) => [...row].flatMap((c, x) => (c === '.' ? [] : [[x + left, y + top]])));
  const [xs, ys] = [cells.map((c) => c[0]), cells.map((c) => c[1])];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 1, Math.max(...ys) + 1];
};
/** The pose that makes drawing `from` fill the space `t` of the way to drawing `to`. */
const stretch = (name, from, to, t) => {
  const { at: place, drawings } = SPRITES[name];
  const [a, b] = [box(drawings[from], place), box(drawings[to], place)];
  const goal = a.map((value, i) => value + (b[i] - value) * t);
  const joint = PARTS.find((part) => part[0] === name)[1].map((value) => value + 0.5);
  const scale = [0, 1].map((i) => (goal[i + 2] - goal[i]) / (a[i + 2] - a[i]));
  const shift = [0, 1].map((i) => goal[i] - joint[i] - scale[i] * (a[i] - joint[i]));
  return { scale_x: round(scale[0] * 100), scale_y: round(scale[1] * 100), x: round(shift[0]), y: round(shift[1]) };
};

await phase('project', async () => {
  await ui.createProject('hero', '128x128', 24);
  await ui.addColors(Object.values(COLORS));
});

await phase('drawing 11 sprites', async () => {
  for (const [index, [name]] of PARTS.entries()) {
    if (index) await ui.addLayer(name); else await ui.renameLayer(0, name);
    const { at: place, drawings } = SPRITES[name];
    await ui.paint(drawings[0], at(...place), COLORS);
  }
  await ui.addLayer('slash');
});

await phase('rigging', async () => {
  for (const [name, joint, parent] of PARTS) {
    await ui.placeJoint(name, at(...joint));
    await ui.choose('[data-rig="parent"]', parent ? { label: parent } : '');
    await ui.easing('linear');
  }
  await ui.placeJoint('slash', at(70, 27));
  await ui.choose('[data-rig="parent"]', '');
  // Only now: a joint placed on a longer clip would keep the still empty frames empty.
  await ui.field('frames', 5 * STEP + 1);
});

await phase('other drawings', async () => {
  for (const [name, order] of Object.entries(DRAWN)) {
    await ui.selectLayer(name);
    const { at: place, drawings } = SPRITES[name];
    for (let key = 1; key < order.length; key++) {
      if (order[key] === order[key - 1]) continue;
      await ui.goTo(key * STEP);
      if (order[key] < order[key - 1]) { await ui.button('drawing-prev'); continue; }
      await ui.button('drawing-add');
      await ui.paint(drawings[order[key]], at(...place), COLORS, drawings[order[key - 1]]);
    }
  }
});

await phase('original poses', async () => {
  for (let key = 0; key < 6; key++) {
    await ui.goTo(key * STEP);
    for (const [name, poses] of Object.entries(POSES)) await pose(name, { ...REST, ...poses[key] });
    await ui.button('key-all');
  }
});

await phase('in-betweens of changing drawings', async () => {
  for (const [name, order] of Object.entries(DRAWN)) {
    for (let key = 1; key < order.length; key++) {
      const [from, to] = [order[key - 1], order[key]];
      if (from === to) continue;
      // The old drawing reaches out for the new one, which takes over half way.
      await ui.goTo((key - 1) * STEP + 1);
      await pose(name, stretch(name, from, to, 1 / STEP));
      await ui.goTo((key - 1) * STEP + STEP / 2);
      await ui.selectLayer(name);
      await ui.button(to > from ? 'drawing-next' : 'drawing-prev');
      await pose(name, stretch(name, to, from, 0.5));
    }
  }
});

await phase('slash', async () => {
  await ui.goTo(3 * STEP - 1);
  await ui.selectLayer('slash');
  await ui.button('drawing-add'); // left empty: nothing of it remains from here on
  const { at: place, drawings } = SPRITES.slash;
  for (const index of [3, 2, 1, 0]) {
    await ui.goTo(2 * STEP - 1 + index);
    await ui.button('drawing-add');
    await ui.paint(drawings[index], at(...place), COLORS);
  }
});

await phase('export', async () => {
  await ui.exportProject(output);
  await ui.click('#btn-menu-export');
  await ui.page.locator('.export-option').nth(1).click();
  await ui.page.locator('.export-format:has-text("GIF")').click();
  await ui.page.locator('[data-gif="transparent"]').click();
  await ui.page.locator('[data-gif="background"]').fill('#5c6274');
  const download = ui.page.waitForEvent('download');
  await ui.page.click('#btn-confirm-export');
  ui.count(5);
  await (await download).saveAs(output.replace(/(\.spritemotion)?\.json$/, '.gif'));
});
console.log(`${String(ui.total()).padStart(4)} actions in total`);
await ui.page.screenshot({ path: output.replace(/\.json$/, '.png') });
if (ui.errors.length) console.log('Browser errors:', ui.errors);
await ui.browser.close();
