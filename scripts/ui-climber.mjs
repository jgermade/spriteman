/**
 * Builds a small climber through the editor UI, with moves that the other examples lack:
 * climbing a wall, a dash that leaves afterimages, and turning round through the front.
 *
 *   npx vite --port 3111            # in another terminal
 *   node scripts/ui-climber.mjs [output.json] [url]
 */
import { EditorDriver } from './ui-driver.mjs';

const [output = 'climber.spritemotion.json', url = 'http://localhost:3111/'] = process.argv.slice(2);
const COLORS = {
  o: '#df7126', d: '#8a3a1c', w: '#f6e7c8', k: '#222034', g: '#37946e', l: '#6fcf8e', n: '#1f5b4a',
  y: '#fbd236', Y: '#d9902f', s: '#a0673f', p: '#3f3f74', q: '#5a5a9c', B: '#663931', b: '#45283c',
};
/** Afterimages, from the newest to the oldest. */
const GHOST = ['#8ef0ff', '#4a9fd8', '#34548f'];
/** The character is drawn around x 32 with the floor at y 56, and stands in the middle. */
const at = (x, y) => [x + 32, y + 56];

const HEAD = [
  '.o.....o....',
  '.oo...ooo...',
  '.odo..odo...',
  '.ooooooooo..',
  'ooooooooooo.',
  'ooooowkoowk.',
  'oooowwkwwwk.',
  '.ooowwwwwwwk',
  '..oowwwwwww.',
  '...dwwwwd...',
];
const HEAD_FRONT = [
  '.o........o.',
  '.oo......oo.',
  '.odo....odo.',
  '.oooooooooo.',
  'oooooooooooo',
  'ooowkookwooo',
  'oowwkwwkwwoo',
  '.owwwkkwwwo.',
  '..wwwwwwww..',
  '...dwwwwd...',
];
const BODY = [
  '...nggn...',
  '..gggggg..',
  '.gglggggg.',
  '.glgggggg.',
  'gglggggggg',
  'gggggggggg',
  'yyyyyyyyyy',
  'ggggggggggg'.slice(1),
  'nggggggggn',
  '.nn.nn.nn.',
];
const ARM = ['.gg.', 'gggg', 'gggn', '.ggn', '.gg.'];
const HAND = ['ss.', 'ss.', 'ss.', 'www', 'ww.'];
const LEG = ['ppp', 'pqp', 'pqp', 'ppp', 'ppp'];
const BOOT = ['BB..', 'BB..', 'BB..', 'BBBB', 'bbbb'];

// Back to front: name, place, drawing, joint and parent.
const PARTS = [
  ['ribbon_tip', [9, 37], ['.yyyyyyyyy', 'yyyyyyyyyy', 'YYYYYyyyyY', '...YYYY...'], [19, 38], 'ribbon'],
  ['ribbon', [18, 36], ['yyyyyyyyyyy', 'yyyyyyyyyyy', 'YYYYyyyyyYY'], [28, 37], 'body'],
  ['arm_back', [34, 38], ARM, [36, 39], 'body'],
  ['hand_back', [35, 42], HAND, [36, 43], 'arm_back'],
  ['leg_back', [28, 46], LEG, [29, 47], 'body'],
  ['foot_back', [28, 51], BOOT, [29, 51], 'leg_back'],
  ['leg_front', [33, 46], LEG, [34, 47], 'body'],
  ['foot_front', [33, 51], BOOT, [34, 51], 'leg_front'],
  ['body', [27, 37], BODY, [32, 45]],
  ['head', [27, 28], HEAD, [32, 37], 'body'],
  ['arm_front', [28, 38], ARM, [30, 39], 'body'],
  ['hand_front', [29, 42], HAND, [30, 43], 'arm_front'],
];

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
/** Types pose values for one part in the current frame. */
const pose = async (name, values) => {
  await ui.selectLayer(name);
  for (const [field, value] of Object.entries(values)) {
    if (field === 'easing') await ui.easing(value); else await ui.field(field, value);
  }
};

await phase('project', async () => {
  await ui.createProject('climber', '128x128', 12);
  await ui.addColors([...Object.values(COLORS), ...GHOST]);
});

await phase('drawing 12 sprites', async () => {
  // The afterimages go behind everything; they are drawn later, over the finished dash.
  await ui.renameLayer(0, 'ghost_1');
  for (const name of ['ghost_2', 'ghost_3']) await ui.addLayer(name);
  for (const [name, place, rows] of PARTS) {
    await ui.addLayer(name);
    await ui.paint(rows, at(...place), COLORS);
  }
});

await phase('rigging', async () => {
  for (const name of ['ghost_1', 'ghost_2', 'ghost_3']) await ui.placeJoint(name, at(32, 56));
  for (const [name, , , joint, parent] of PARTS) await ui.placeJoint(name, at(...joint), parent);
  await ui.selectLayer('head');
  await ui.button('drawing-add');
  await ui.paint(HEAD_FRONT, at(27, 28), COLORS, HEAD);
  await ui.button('drawing-prev');
  await ui.sway('ribbon', 45);
  await ui.sway('ribbon_tip', 70);
});

/** The standing pose, copied from the first clip, at a distance from the middle. */
const stand = async (x) => {
  await ui.button('paste');
  if (x) await ui.move('body', x, 0);
};

await phase('idle (12 frames)', async () => {
  await ui.field('frames', 12);
  await ui.button('loop');
  await pose('ribbon', { rotation: -20 });
  await pose('ribbon_tip', { rotation: -25 });
  await pose('arm_front', { rotation: 10 });
  await pose('hand_front', { rotation: -20 });
  await pose('arm_back', { rotation: -8 });
  await ui.button('key-all');
  await ui.button('copy');
  await ui.goTo(6);
  await ui.move('body', 0, 1);
  await ui.reach('foot_front', at(35.5, 55.5));
  await ui.reach('foot_back', at(30.5, 55.5));
  await pose('ribbon', { rotation: -10 });
});

await phase('dash (12 frames)', async () => {
  await ui.newClip('dash', 12, false);
  const START = -42;
  await ui.goTo(11);
  await stand(START + 76);
  await ui.goTo(0);
  await stand(START);
  // Crouches back to gather strength...
  await ui.goTo(2);
  await ui.move('body', START - 4, 4);
  await pose('body', { rotation: 12, easing: 'easeIn' });
  await ui.reach('foot_front', at(35.5 + START, 55.5));
  await ui.reach('foot_back', at(27.5 + START, 55.5));
  await pose('arm_front', { rotation: 60 });
  await pose('arm_back', { rotation: 50 });
  // ...and shoots forward, stretched and off the floor.
  await ui.goTo(3);
  await ui.move('body', START + 14, -4);
  await pose('body', { rotation: 62, scale_x: 88, scale_y: 118, easing: 'linear' });
  await pose('head', { rotation: -48 });
  await pose('leg_front', { rotation: 18 });
  await pose('foot_front', { rotation: 12 });
  await pose('leg_back', { rotation: -6 });
  await pose('foot_back', { rotation: 22 });
  await ui.button('key-all');
  await ui.goTo(5);
  await ui.move('body', START + 62, -5);
  await ui.button('key-all');
  // Skids to a stop.
  await ui.goTo(7);
  await ui.move('body', START + 76, 3);
  await pose('body', { rotation: -14, scale_x: 100, scale_y: 100 });
  await pose('head', { rotation: 8 });
  await ui.reach('foot_front', at(43 + START + 76, 55.5));
  await ui.reach('foot_back', at(31 + START + 76, 55.5));
});

await phase('afterimages', async () => {
  // Each one is the outline of the character two frames before, traced and filled. It
  // darkens on the next frames and goes back to its first drawing, which is empty.
  const outlines = await ui.read((s) => [3, 4, 5].map((frame) => Object.keys(s.getFrameComposite(frame)).map((key) => key.split(',').map(Number))));
  for (const [i, cells] of outlines.entries()) {
    const [left, top] = [0, 1].map((axis) => Math.min(...cells.map((cell) => cell[axis])));
    const rows = (key) => {
      const map = [];
      for (const [x, y] of cells) (map[y - top] ||= [])[x - left] = key;
      return Array.from(map, (row) => Array.from(row || [], (cell) => cell || '.'));
    };
    for (const [age, key] of ['1', '2', '3'].entries()) {
      await ui.goTo(4 + i + age);
      await ui.selectLayer(`ghost_${i + 1}`);
      await ui.button('drawing-add');
      await ui.paint(rows(key), [left, top], { 1: GHOST[0], 2: GHOST[1], 3: GHOST[2] }, age ? rows(String(age)) : []);
    }
    await ui.goTo(7 + i);
    await ui.selectLayer(`ghost_${i + 1}`);
    await ui.button('drawing-next');
  }
});

await phase('turn (9 frames)', async () => {
  await ui.newClip('turn', 9, false);
  await stand(0);
  await ui.goTo(8);
  await stand(0);
  await pose('body', { scale_x: -100 });
  await ui.button('key-all');
  await ui.button('copy');
  await ui.goTo(6);
  await ui.button('paste');
  // Through the front, narrower. The head keeps its width and shows the face.
  await ui.goTo(3);
  await pose('body', { scale_x: 60, y: 2 });
  await pose('head', { scale_x: 165 });
  await ui.button('drawing-next');
  await ui.reach('foot_front', at(34.5, 55.5));
  await ui.reach('foot_back', at(31.5, 55.5));
  await ui.button('key-all');
  await ui.button('copy');
  await ui.goTo(4);
  await ui.button('paste');
  await ui.selectLayer('body');
  await ui.button('flip');
});

await phase('climb (8 frames)', async () => {
  await ui.newClip('climb', 8, true);
  // One hand and the other foot high, holding on to a wall at x 43.
  await ui.move('body', 5, -5);
  await pose('body', { rotation: 6 });
  await pose('head', { rotation: -24 });
  await ui.reach('hand_front', at(43, 25));
  await ui.reach('hand_back', at(43, 39));
  await ui.reach('foot_front', at(42, 52));
  await ui.reach('foot_back', at(42, 45));
  await pose('ribbon', { rotation: -72 });
  await pose('ribbon_tip', { rotation: -10 });
  await ui.button('key-all');
  await ui.button('copy');
  await ui.goTo(4);
  await ui.button('paste-swap');
  // Swapping copies the angles, but the shoulders are not in the same place: hold on again.
  await ui.reach('hand_back', at(43, 25));
  await ui.reach('hand_front', at(43, 39));
  await ui.reach('foot_back', at(42, 52));
  await ui.reach('foot_front', at(42, 45));
  // Halfway the body pulls itself up, closer to the wall.
  for (const frame of [2, 6]) {
    await ui.goTo(frame);
    await ui.move('body', 6, -8);
  }
});

await ui.exportProject(output);
await ui.page.screenshot({ path: output.replace(/\.json$/, '.png') });
if (ui.errors.length) console.log('Browser errors:', ui.errors);
await ui.person();
await ui.browser.close();
