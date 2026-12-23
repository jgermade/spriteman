/**
 * Replicates, through the editor UI only, the sword attack and jump of a CC0 reference:
 * "Knight Hero Platformer Animation Pack" by PixiVan (opengameart.org). The way the slash
 * breaks up follows "Pixel art sword slash effect" by tbbk, also CC0.
 *
 *   npx vite --port 3111            # in another terminal
 *   node scripts/ui-knight.mjs [output.json] [url]
 */
import { EditorDriver } from './ui-driver.mjs';

const [output = 'knight.spritemotion.json', url = 'http://localhost:3111/'] = process.argv.slice(2);
const ui = await EditorDriver.open(url);

// The colours of the reference, added to the project palette.
const COLORS = {
  a: '#aa272c', b: '#871f23', c: '#e5e3e0', d: '#b6b2a8', e: '#352e3f', f: '#76746d',
  g: '#dfb25b', h: '#fffff2', i: '#24404d', j: '#3d2c12', k: '#ad873d',
};
// Where the 40x30 reference frame sits on the 64x64 canvas.
const LEFT = 12;
const TOP = 30;
const at = (x, y) => [x + LEFT, y + TOP];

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

const SHIELD = ['..ggg....', '.gfffgg..', 'gffffdig.', 'gffdddig.', 'gffddiidg', '.gddiiddg', '.giiiddeg', '..ggddeg.', '...ggg...'];
const SHIELD_BACK = ['.kkk.....', '.kfffk...', '.ffffk...', 'hhfffk...', 'hhfffk...', '.hfffk...', '.ffffk...', 'fffkk....', '.........'];

// Back to front, each at its place in the first reference frame.
const SPRITES = [
  ['leg_back', [12, 24], ['.ee.', '.eee', 'eeee', 'eeee', 'jj..', 'j...']],
  ['leg_front', [18, 25], ['iii..', '.iii.', '..iii', '...jj', '....j']],
  ['hips', [14, 23], ['.aaaa.', 'bbaaaa', '.aaaaa', '.aaaa.', '.aab..', '.ab...']],
  ['torso', [13, 19], ['..fffdd', '.dffddf', '.ddddff', '.dddddd', '..ddfb.']],
  ['plume', [12, 10], ['..aaaa..', '.aaaaaa.', 'aaaaaaaa', 'aaab....', 'aab.....', 'aab.....', 'aa......', 'aa......', 'a.......']],
  ['helmet', [14, 13], ['..cccc..', '.ccdddd.', '.ddddddd', 'dcddeedd', 'dddddee.', 'ddfddde.', '..ffdd..']],
  ['shield', [20, 18], SHIELD],
  ['sword', [12, 22], ['jdhhhhhhhhhhh..', 'jdhhhhhhhhhhhhh']],
  ['arm', [11, 19], ['..hh..', 'hhhhh.', 'ehhehh', 'jjj...', '.jj...']],
];

// The slash, as the columns covered on each row of the reference frame.
const SLASH = [
  [17, 30], [15, 32], [13, 34], [12, 35], [11, 36], [10, 37], [9, 37], [8, 38], [27, 38], [28, 39], [28, 39], [28, 39],
  [29, 39], [29, 39], [29, 39], [29, 39], [29, 39], [29, 39], [29, 39], [29, 39], [29, 39], [28, 39], [28, 39], [27, 38],
  [26, 38], [25, 37], [22, 37], [23, 36], [25, 35], [27, 34],
];
const HOLLOW = { 4: [17, 20], 5: [14, 22], 6: [12, 24], 7: [10, 24] };
const slash = (color, keep) => SLASH.map(([from, to], y) => Array.from({ length: 40 }, (_, x) => (
  x >= from && x <= to && !(HOLLOW[y] && x >= HOLLOW[y][0] && x <= HOLLOW[y][1]) && keep(x, y, to) ? color : '.'
)).join(''));
const SLASHES = {
  5: slash('h', () => true),
  // The start of the cut goes first; what is left thins from the inside.
  6: slash('c', (x, y, to) => (x > 24 && x > to - 9) || (y === 3 && x > 14) || (y === 1 && x > 19) || y > 25),
  7: slash('c', (x, y, to) => y > 5 && (x > to - 4 || (y > 26 && x > 25))),
  8: slash('d', (x, y, to) => y > 17 && (x > to - 2 || y > 28)),
};

// Dust thrown outwards from the feet, which end at row 29.
const DUST = [
  ['...............', '........cc...................cc.', '.......cccc.................cccc', '......ccc.cc...............cc.ccc'],
  ['....ccc.........................ccc', '...cc.cc.......................cc.cc', '...c...c.......................c...c', '......cc.......................cc'],
  ['..dd...............................dd', '.d.................................  d'.replace(/ /g, '.'), '.....d...........................d', '....dd...........................dd'],
  ['.d...................................d', '....', '...d.................................d'],
];
const dust = (stage) => ui.paint(DUST[stage], at(-1, 26), COLORS);

await phase('project', async () => {
  await ui.createProject('knight', '64x64', 12);
  await ui.addColors(Object.values(COLORS));
});

await phase('drawing 9 sprites', async () => {
  for (const [index, [name, place, rows]] of SPRITES.entries()) {
    if (index) await ui.addLayer(name); else await ui.renameLayer(0, name);
    await ui.paint(rows, at(...place), COLORS);
  }
  await ui.addLayer('dust');
  await ui.addLayer('trail');
});

await phase('rigging', async () => {
  await ui.placeJoint('hips', at(17, 24));
  await ui.placeJoint('torso', at(17, 23));
  await ui.placeJoint('helmet', at(17, 19), 'torso');
  await ui.placeJoint('plume', at(15, 14), 'helmet');
  await ui.placeJoint('leg_back', at(15, 25), 'hips');
  await ui.placeJoint('leg_front', at(18, 25), 'hips');
  await ui.placeJoint('shield', at(22, 22), 'torso');
  await ui.placeJoint('arm', at(15, 20), 'torso');
  await ui.placeJoint('sword', at(12, 23), 'arm');
  await ui.placeJoint('dust', at(17, 31));
  await ui.placeJoint('trail', at(34, 31));
  // The shield seen behind the body, for the frames where the knight turns.
  await ui.selectLayer('shield');
  await ui.button('drawing-add');
  await ui.paint(SHIELD_BACK, at(20, 18), COLORS, SHIELD);
  await ui.button('drawing-prev');
});

await phase('idle (6 frames)', async () => {
  await ui.field('frames', 6);
  await ui.button('loop');
  await ui.rotate('sword', 18);
  await ui.button('key-all');
  await ui.button('copy');
  await ui.goTo(3);
  await ui.move('torso', 0, 1);
});

await phase('attack (10 frames)', async () => {
  await ui.newClip('attack', 10, false);
  await ui.button('paste');
  await ui.goTo(9);
  await ui.button('paste');
  // Wind up: the blade goes low, then behind and up, and waits
  await ui.goTo(1);
  await ui.rotate('sword', 158);
  await ui.goTo(2);
  await ui.move('torso', 0, -1);
  await ui.rotate('sword', 203);
  await ui.goTo(4);
  await ui.rotate('sword', 199);
  await ui.button('key-all');
  // The cut takes a single frame; only the slash shows it
  await ui.goTo(5);
  await ui.move('torso', 1, 0);
  await ui.move('leg_back', -1, 0);
  await ui.rotate('arm', -60);
  await ui.rotate('sword', 88);
  await ui.selectLayer('shield');
  await ui.button('drawing-next');
  await ui.goTo(6);
  await ui.move('torso', 1, 1);
  await ui.goTo(8);
  await ui.move('torso', 1, 0);
  await ui.rotate('arm', -60);
  await ui.rotate('sword', 65);
  // The slash, last frame first: each new drawing then starts from the empty one
  await ui.goTo(9);
  await ui.selectLayer('trail');
  for (const frame of [8, 7, 6, 5]) {
    await ui.goTo(frame);
    await ui.button('drawing-add');
    await ui.paint(SLASHES[frame], at(0, 0), COLORS);
  }
});

await phase('jump (14 frames)', async () => {
  await ui.newClip('jump', 14, false);
  await ui.button('paste');
  await ui.goTo(13);
  await ui.button('paste');
  // Squash
  await ui.goTo(1);
  await ui.move('hips', 0, 1);
  await ui.selectLayer('hips');
  await ui.field('scale_y', 75);
  // Take-off
  await ui.goTo(2);
  await ui.selectLayer('hips');
  await ui.field('scale_y', 115);
  await ui.move('hips', 0, -7);
  await ui.rotate('leg_front', 40);
  await ui.rotate('arm', -15);
  await ui.rotate('sword', 65);
  await ui.selectLayer('shield');
  await ui.button('drawing-next');
  // Top
  await ui.goTo(5);
  await ui.move('hips', 0, -20);
  await ui.selectLayer('hips');
  await ui.field('scale_y', 100);
  await ui.selectLayer('plume');
  await ui.field('rotation', 0);
  // Fall: the plume is left behind
  await ui.goTo(7);
  await ui.move('hips', 0, -10);
  await ui.rotate('plume', 50);
  await ui.rotate('leg_front', 25);
  // Landing
  await ui.goTo(8);
  await ui.move('hips', 0, 1);
  await ui.selectLayer('hips');
  await ui.field('scale_y', 75);
  await ui.rotate('leg_front', 0);
  await ui.selectLayer('shield');
  await ui.button('drawing-prev');
  await ui.goTo(9);
  await ui.rotate('plume', -15);
  await ui.goTo(11);
  await ui.move('hips', 0, 0);
  await ui.selectLayer('hips');
  await ui.field('scale_y', 100);
  // Dust, drawn once at take-off and used again on landing
  await ui.goTo(6);
  await ui.selectLayer('dust');
  for (const [frame, stage] of [[5, 3], [4, 2], [3, 1], [2, 0]]) {
    await ui.goTo(frame);
    await ui.button('drawing-add');
    await dust(stage);
  }
  for (const frame of [6, 8, 9, 10, 11, 12]) {
    await ui.goTo(frame);
    await ui.button('drawing-prev');
  }
  // Speed lines under the feet, gone at the top
  await ui.goTo(5);
  await ui.button('key-all');
  await ui.selectLayer('trail');
  await ui.goTo(4);
  await ui.button('drawing-add');
  await ui.stroke(COLORS.d, [at(14, 15), at(14, 19)]);
  await ui.stroke(COLORS.d, [at(20, 17), at(20, 20)]);
  await ui.goTo(3);
  await ui.button('drawing-add');
  await ui.stroke(COLORS.c, [at(14, 19), at(14, 26)]);
  await ui.stroke(COLORS.c, [at(17, 21), at(17, 27)]);
  await ui.stroke(COLORS.c, [at(20, 20), at(20, 25)]);
});

await phase('export', () => ui.exportProject(output));
console.log(`${String(ui.total()).padStart(4)} actions in total`);
await ui.page.screenshot({ path: output.replace(/\.json$/, '.png') });
if (ui.errors.length) console.log('Browser errors:', ui.errors);
await ui.person();
await ui.browser.close();
