/**
 * Animates the application icon through the editor UI only. Every limb is a layer, and the
 * second pose of the Vitruvian man (the "ghost" limbs) plays the part of the onion skin.
 *
 *   npx vite --port 3111            # in another terminal
 *   node scripts/ui-logo.mjs [output.json] [url]
 */
import { EditorDriver } from './ui-driver.mjs';

const [output = 'logo.spritemotion.json', url = 'http://localhost:3111/'] = process.argv.slice(2);
const ui = await EditorDriver.open(url);

const COLORS = {
  R: '#e9b872', k: '#1b1330', h: '#7a4322', s: '#ffe2b8', r: '#e43b44', y: '#fee761',
  b: '#3f7cf0', o: '#fff4df', c: '#4fa9dc', C: '#a8e4ff',
};
// The 24x24 icon sits in the middle of the canvas.
const at = (x, y) => [x + 12, y + 12];
const mirror = (rows) => rows.map((row) => [...row].reverse().join(''));
const both = (rows) => rows.map((row) => row + [...row].reverse().join(''));

const RING = both([
  '.........RRR', '......RRR...', '....RR......', '...R........', '..R.........', '.R..........', '.R..........',
  ...Array(9).fill('R...........'),
  '.R..........', '.R..........', '..R.........', '...R........', '...R........', '....RR......', '......RRR...', '.........RRR',
]);
const HEAD = both(['kkkk', 'khhh', 'khhh', 'khss', 'ksks', 'ksks', 'ksss', 'kkss']);
const BLINK = both(['kkkk', 'khhh', 'khhh', 'khss', 'ksss', 'ksks', 'ksss', 'kkss']);
const TORSO = both(['krrr', 'krry', 'krry', 'krrr', 'kyyy', 'kbbb', 'kbbb']);
const ARM = ['kkkkkkkkk', 'sssrrrrrr', 'sssrrrrrr', 'kkkkkkkkk'];
const LEG = ['kbbk', 'kbbk', 'kbbk', 'kbbk', 'kook', 'kook', 'kkkk'];
const GHOST_ARM = ['CC......', 'CCcc....', '.cccc...', '...cccc.', '....cccc', '.....ccc'];
const GHOST_LEG = ['.....ccc', '....ccc.', '...ccc..', '..ccc...', '.ccc....', 'CCc.....', 'CC......'];

// Back to front: place in the icon, joint and parent.
const PARTS = [
  ['ring', [0, 0], RING, [11.5, 11.5]],
  ['ghost_arm_l', [2, 4], GHOST_ARM, [9, 9], 'torso'],
  ['ghost_arm_r', [14, 4], mirror(GHOST_ARM), [14, 9], 'torso'],
  ['ghost_leg_l', [2, 15], GHOST_LEG, [9, 15], 'torso'],
  ['ghost_leg_r', [14, 15], mirror(GHOST_LEG), [14, 15], 'torso'],
  ['leg_l', [8, 16], LEG, [9.5, 16], 'torso'],
  ['leg_r', [12, 16], mirror(LEG), [13.5, 16], 'torso'],
  ['arm_l', [0, 9], ARM, [8, 10.5], 'torso'],
  ['arm_r', [15, 9], mirror(ARM), [15, 10.5], 'torso'],
  ['torso', [8, 9], TORSO, [11.5, 11.5]],
  ['head', [8, 1], HEAD, [11.5, 8], 'torso'],
];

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

/** Types pose values for one part in the current frame. */
const pose = async (name, values) => {
  await ui.selectLayer(name);
  for (const [field, value] of Object.entries(values)) {
    if (field === 'easing') await ui.easing(value); else await ui.field(field, value);
  }
};
/** The same turn on both sides of the body. */
const pair = async (name, rotation) => {
  await pose(`${name}_l`, { rotation });
  await pose(`${name}_r`, { rotation: -rotation });
};
const startClip = async (name, frames, loop) => {
  await ui.newClip(name, frames, loop);
  await ui.button('paste');
};

await phase('project', async () => {
  await ui.createProject('logo', '48x48', 12);
  await ui.addColors(Object.values(COLORS));
});

await phase('drawing 11 sprites', async () => {
  for (const [index, [name, place, rows]] of PARTS.entries()) {
    if (index) await ui.addLayer(name); else await ui.renameLayer(0, name);
    await ui.paint(rows, at(...place), COLORS);
  }
});

await phase('rigging', async () => {
  for (const [name, , , joint, parent] of PARTS) await ui.placeJoint(name, at(...joint), parent);
  await ui.selectLayer('head');
  await ui.button('drawing-add');
  await ui.paint(BLINK, at(8, 1), COLORS, HEAD);
  await ui.button('drawing-prev');
});

await phase('idle: breathes and blinks (24 frames)', async () => {
  await ui.field('frames', 24);
  await ui.button('loop');
  await ui.button('key-all');
  await ui.button('copy');
  await ui.goTo(12);
  await pose('head', { y: 1 });
  await pose('arm_l', { rotation: -8 });
  await pose('arm_r', { rotation: 8 });
  await ui.goTo(17);
  await ui.selectLayer('head');
  await ui.button('drawing-next');
  await ui.goTo(19);
  await ui.button('drawing-prev');
});

await phase('intro: lands and opens the circle (18 frames)', async () => {
  await startClip('intro', 18, false);
  await ui.goTo(14);
  await ui.button('paste');
  // Falls from above the canvas, limbs left behind; the circle waits out of sight
  await ui.goTo(0);
  await pose('torso', { y: -38, easing: 'easeIn' });
  await pair('arm', 60);
  await pose('ring', { x: 60, scale_x: 5, scale_y: 5, easing: 'step' });
  for (const name of ['ghost_arm_l', 'ghost_arm_r', 'ghost_leg_l', 'ghost_leg_r']) await pose(name, { scale_x: 5, scale_y: 5 });
  await ui.goTo(5);
  await ui.button('key-all');
  await pose('torso', { y: 3, scale_x: 115, scale_y: 75 });
  await pair('arm', -35);
  await pose('ring', { x: 0, scale_x: 10, scale_y: 10, easing: 'easeOut' });
  // Springs back while the circle and the second pose burst out
  await ui.goTo(8);
  await ui.button('key-all');
  await pose('torso', { y: -3, scale_x: 95, scale_y: 108 });
  await pair('arm', 25);
  await ui.goTo(10);
  await pose('ring', { scale_x: 115, scale_y: 115 });
  await pose('torso', { y: 0, scale_x: 100, scale_y: 100 });
  await pair('arm', 0);
});

await phase('jacks: both poses trade places (12 frames)', async () => {
  await startClip('jacks', 12, true);
  for (const name of ['arm', 'ghost_arm', 'leg', 'ghost_leg']) for (const side of ['l', 'r']) await pose(`${name}_${side}`, { easing: 'easeInOut' });
  await ui.goTo(6);
  await pair('arm', 38);
  await pair('ghost_arm', -38);
  await pair('leg', 38);
  await pair('ghost_leg', -38);
  await ui.goTo(3);
  await pose('torso', { y: -4 });
  await ui.goTo(6);
  await pose('torso', { y: 0 });
  await ui.goTo(9);
  await pose('torso', { y: -4 });
});

await phase('wheel: cartwheel inside the circle (16 frames)', async () => {
  await startClip('wheel', 16, true);
  await pose('torso', { easing: 'easeInOut' });
  await ui.goTo(13);
  await pose('torso', { rotation: 360 });
});

await phase('wave: says hello (20 frames)', async () => {
  await startClip('wave', 20, true);
  await ui.goTo(19);
  await ui.button('paste');
  // The ghost arm repeats the wave two frames late
  for (const [frame, arm] of [[4, -58], [7, -18], [10, -58], [13, -18], [16, -58]]) {
    await ui.goTo(frame);
    await pose('arm_r', { rotation: arm });
    if (frame > 16) continue;
    await ui.goTo(frame + 2);
    await pose('ghost_arm_r', { rotation: arm + 38 });
  }
  await ui.goTo(4);
  await pose('head', { rotation: 8 });
  await ui.goTo(16);
  await pose('head', { rotation: 8 });
  await ui.goTo(8);
  await ui.button('drawing-next');
  await ui.goTo(10);
  await ui.button('drawing-prev');
});

await phase('export', () => ui.exportProject(output));
console.log(`${String(ui.total()).padStart(4)} actions in total`);
await ui.page.screenshot({ path: output.replace(/\.json$/, '.png') });
if (ui.errors.length) console.log('Browser errors:', ui.errors);
await ui.browser.close();
