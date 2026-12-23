/**
 * Builds a complete articulated character and four animations through the editor UI,
 * and reports how many actions it took.
 *
 *   npx vite --port 3111            # in another terminal
 *   node scripts/ui-character.mjs [output.json] [url]
 */
import { EditorDriver } from './ui-driver.mjs';

const [output = 'wanderer.spritemotion.json', url = 'http://localhost:3111/'] = process.argv.slice(2);
const ui = await EditorDriver.open(url);

const INK = '#222034';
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

/** Outline, flood fill, then shading strokes: how the part would be drawn by hand. */
const draw = async (name, base, seed, outline, shading = []) => {
  if (name === 'scarf_tail') await ui.renameLayer(0, name);
  else await ui.addLayer(name);
  await ui.stroke(INK, [...outline, outline[0]]);
  await ui.fill(base, seed);
  for (const [color, ...points] of shading) await ui.stroke(color, points);
};

await phase('project', () => ui.createProject('wanderer', '128x128', 12));

await phase('drawing 16 sprites', async () => {
  await draw('scarf_tail', '#ac3232', [38, 55], [[46, 51], [46, 56], [38, 60], [28, 60], [31, 56], [27, 52], [37, 52]],
    [['#d95763', [45, 53], [37, 54], [33, 54]]]);
  await draw('scarf', '#ac3232', [50, 53], [[58, 49], [58, 55], [50, 57], [44, 56], [44, 50], [51, 50]],
    [['#d95763', [57, 51], [51, 52], [46, 52]]]);
  await draw('cape', '#45283c', [50, 70], [[52, 51], [59, 51], [57, 72], [54, 92], [48, 90], [44, 94], [40, 90], [45, 74], [49, 60]],
    [['#663931', [54, 54], [51, 72], [47, 87]], ['#663931', [50, 64], [46, 80]]]);
  await draw('arm_back', '#306082', [63, 60], [[60, 52], [65, 52], [66, 58], [65, 67], [61, 67], [60, 58]]);
  await draw('hand_back', '#663931', [63, 72], [[61, 64], [65, 64], [66, 72], [65, 80], [62, 80], [61, 72]]);
  await draw('leg_back', '#323c39', [62, 84], [[58, 74], [66, 74], [66, 84], [64, 95], [60, 95], [59, 84]]);
  await draw('foot_back', '#45283c', [62, 100], [[60, 91], [65, 91], [64, 105], [70, 108], [70, 111], [59, 111], [60, 101]]);
  await draw('leg_front', '#595652', [58, 84], [[53, 74], [62, 74], [62, 84], [60, 95], [56, 95], [54, 84]],
    [['#847e87', [60, 77], [59, 90]]]);
  await draw('foot_front', '#663931', [58, 100], [[56, 91], [61, 91], [60, 105], [66, 108], [66, 111], [55, 111], [56, 101]],
    [['#8f563b', [59, 93], [59, 104], [63, 109]], ['#d9a066', [57, 95], [60, 95]]]);
  await draw('torso', '#306082', [59, 60], [[54, 50], [64, 50], [67, 56], [65, 67], [68, 81], [62, 79], [59, 84], [55, 79], [50, 82], [53, 67], [52, 56]],
    [['#5b6ee1', [64, 53], [65, 57], [63, 66]], ['#5b6ee1', [64, 73], [66, 79]], ['#663931', [54, 69], [65, 69]],
      ['#663931', [54, 70], [65, 70]], ['#fbf236', [61, 69], [61, 70]]]);
  await draw('head', '#306082', [57, 38], [[55, 51], [51, 45], [47, 41], [50, 33], [56, 28], [63, 29], [68, 34], [69, 42], [66, 49], [62, 51]],
    [['#5b6ee1', [55, 31], [62, 31], [66, 35]], [INK, [65, 31], [62, 36], [61, 42], [64, 51]]]);
  await ui.fill('#ead4aa', [66, 43]);
  await ui.stroke('#ac3232', [[65, 40], [67, 40]]);
  await ui.stroke('#ac3232', [[54, 50], [63, 51]]);
  await ui.stroke('#d95763', [[54, 51], [64, 52]]);
  await draw('sword', '#cbdbfc', [80, 78], [[63, 76], [94, 76], [99, 78], [94, 80], [63, 80]],
    [['#9badb7', [64, 79], [93, 79]], ['#d9a066', [62, 73], [62, 83]], ['#8f563b', [53, 78], [61, 78]]]);
  await draw('arm_front', '#306082', [58, 60], [[55, 52], [61, 52], [62, 58], [61, 67], [56, 67], [55, 58]],
    [['#5b6ee1', [59, 54], [60, 63]], ['#d9a066', [56, 54], [59, 53]]]);
  await draw('hand_front', '#8f563b', [58, 72], [[56, 64], [61, 64], [61, 73], [61, 80], [57, 80], [56, 72]],
    [['#d9a066', [57, 74], [60, 74]]]);
  // An empty part that only shows a drawing on the frames of the slash.
  await ui.addLayer('smear');
  // A sprite of its own, attached to nothing: it is only seen when the character lands.
  await ui.addLayer('dust');
});

await phase('rigging', async () => {
  await ui.placeJoint('torso', [59, 77]);
  await ui.placeJoint('head', [59, 50]);
  await ui.placeJoint('cape', [56, 53]);
  await ui.placeJoint('scarf', [57, 52]);
  await ui.placeJoint('scarf_tail', [45, 53]);
  await ui.placeJoint('leg_back', [62, 77]);
  await ui.placeJoint('foot_back', [62, 93]);
  await ui.placeJoint('leg_front', [58, 77]);
  await ui.placeJoint('foot_front', [58, 93]);
  await ui.placeJoint('arm_back', [63, 54]);
  await ui.placeJoint('hand_back', [63, 66], 'arm_back');
  await ui.placeJoint('arm_front', [58, 54]);
  await ui.placeJoint('hand_front', [58, 66]);
  await ui.placeJoint('sword', [58, 78]);
  await ui.placeJoint('smear', [59, 77]);
  await ui.placeJoint('dust', [64, 118]);
  await ui.sway('cape', 50);
  await ui.sway('scarf', 60);
  await ui.sway('scarf_tail', 75);
});

await phase('idle (12 frames)', async () => {
  await ui.field('frames', 12);
  await ui.button('loop');
  await ui.rotate('arm_front', 15);
  await ui.rotate('hand_front', -50);
  await ui.rotate('sword', 75);
  await ui.rotate('arm_back', 12);
  await ui.rotate('hand_back', -30);
  await ui.rotate('scarf', -25);
  await ui.rotate('scarf_tail', -20);
  await ui.move('torso', 0, 1);
  await ui.reach('foot_front', [60, 111]);
  await ui.reach('foot_back', [75, 111]);
  await ui.goTo(6);
  await ui.move('torso', 0, 3);
  await ui.reach('foot_front', [60, 111]);
  await ui.reach('foot_back', [75, 111]);
  await ui.rotate('head', 5);
  await ui.rotate('arm_front', 20);
  await ui.rotate('scarf', -12);
  await ui.rotate('cape', 6);
});

await phase('run (8 frames)', async () => {
  await ui.newClip('run', 8, true);
  await ui.move('torso', 0, 2);
  await ui.rotate('torso', 14);
  await ui.rotate('head', -8);
  await ui.reach('foot_front', [82, 107]);
  await ui.reach('foot_back', [36, 98]);
  await ui.rotate('arm_front', 48);
  await ui.rotate('hand_front', -60);
  await ui.rotate('arm_back', -55);
  await ui.rotate('hand_back', -70);
  await ui.rotate('sword', 110);
  await ui.rotate('cape', 30);
  await ui.rotate('scarf', 8);
  await ui.button('copy');
  await ui.goTo(4);
  await ui.button('paste-swap');
  await ui.goTo(2);
  await ui.move('torso', 0, -3);
  await ui.reach('foot_front', [58, 110]);
  await ui.reach('foot_back', [50, 92]);
  await ui.button('copy');
  await ui.goTo(6);
  await ui.button('paste-swap');
});

await phase('spin slash (16 frames)', async () => {
  await ui.newClip('spin_slash', 16, false);
  // Guard
  await ui.move('torso', 0, 5);
  await ui.reach('foot_front', [50, 111]);
  await ui.reach('foot_back', [80, 111]);
  await ui.rotate('arm_front', -30);
  await ui.rotate('hand_front', -45);
  await ui.rotate('sword', 25);
  await ui.rotate('arm_back', 25);
  await ui.rotate('hand_back', -60);
  await ui.button('key-all');
  await ui.button('copy');
  // Recovery first: the same guard closes the move
  await ui.goTo(15);
  await ui.button('paste');
  // Anticipation: weight back, blade behind
  await ui.goTo(4);
  await ui.move('torso', -6, 7);
  await ui.rotate('torso', -14);
  await ui.reach('foot_front', [48, 111]);
  await ui.reach('foot_back', [78, 111]);
  await ui.rotate('arm_front', -250);
  await ui.rotate('hand_front', -30);
  await ui.rotate('sword', 60);
  await ui.rotate('head', 12);
  // First cut: two frames later everything has travelled
  await ui.goTo(6);
  await ui.move('torso', 8, 5);
  await ui.rotate('torso', 20);
  await ui.reach('foot_front', [44, 108]);
  await ui.reach('foot_back', [90, 111]);
  await ui.rotate('arm_front', -95);
  await ui.rotate('hand_front', -8);
  await ui.rotate('sword', 5);
  await ui.rotate('head', -14);
  await ui.selectLayer('smear');
  await ui.button('drawing-add');
  await ui.stroke('#ffffff', [[34, 38], [48, 24], [68, 20], [90, 28], [106, 44], [112, 62], [108, 74], [104, 58], [94, 42], [78, 32], [62, 28], [48, 30], [34, 38]]);
  await ui.fill('#cbdbfc', [84, 30]);
  await ui.goTo(7);
  await ui.selectLayer('smear');
  await ui.button('drawing-prev');
  // The turn: through the back, where the hood hides the face, and round again
  await ui.goTo(8);
  await ui.selectLayer('head');
  await ui.button('drawing-add');
  await ui.fill('#306082', [77, 51]);
  await ui.selectLayer('torso');
  await ui.field('scale_x', 100);
  await ui.goTo(10);
  await ui.selectLayer('torso');
  await ui.button('flip');
  await ui.move('torso', 10, 3);
  await ui.reach('foot_back', [54, 111]);
  await ui.reach('foot_front', [76, 111]);
  await ui.selectLayer('head');
  await ui.button('drawing-prev');
  await ui.goTo(12);
  await ui.selectLayer('torso');
  await ui.field('scale_x', 100);
  await ui.move('torso', 12, 7);
  await ui.rotate('torso', 24);
  await ui.reach('foot_front', [48, 108]);
  await ui.reach('foot_back', [94, 111]);
  await ui.rotate('arm_front', -88);
  await ui.selectLayer('smear');
  await ui.button('drawing-next');
  await ui.goTo(13);
  await ui.selectLayer('smear');
  await ui.button('drawing-prev');
});

await phase('somersault (12 frames)', async () => {
  await ui.newClip('somersault', 12, false);
  await ui.rotate('arm_front', 20);
  await ui.rotate('hand_front', -50);
  await ui.rotate('sword', 100);
  await ui.button('key-all');
  await ui.button('copy');
  await ui.goTo(11);
  await ui.button('paste');
  // Squash
  await ui.goTo(2);
  await ui.move('torso', 0, 14);
  await ui.selectLayer('torso');
  await ui.field('scale_y', 85);
  await ui.field('scale_x', 112);
  await ui.reach('foot_front', [58, 110]);
  await ui.reach('foot_back', [66, 110]);
  await ui.rotate('arm_front', 60);
  // Stretch
  await ui.goTo(3);
  await ui.move('torso', 2, -10);
  await ui.selectLayer('torso');
  await ui.field('scale_y', 115);
  await ui.field('scale_x', 90);
  await ui.reach('foot_front', [54, 108]);
  await ui.reach('foot_back', [58, 106]);
  await ui.easing('linear');
  // Tuck, a full turn later
  await ui.goTo(5);
  await ui.move('torso', 2, -26);
  await ui.selectLayer('torso');
  await ui.field('scale_y', 100);
  await ui.field('scale_x', 100);
  await ui.rotate('leg_front', -115);
  await ui.rotate('foot_front', 125);
  await ui.rotate('leg_back', -105);
  await ui.rotate('foot_back', 120);
  await ui.rotate('torso', 100);
  await ui.goTo(8);
  await ui.rotate('leg_front', -100);
  await ui.rotate('leg_back', -95);
  await ui.rotate('foot_front', 110);
  await ui.rotate('foot_back', 105);
  await ui.rotate('torso', 330);
  // Landing
  await ui.goTo(9);
  await ui.move('torso', 0, 12);
  await ui.selectLayer('torso');
  await ui.field('rotation', 360);
  await ui.field('scale_y', 85);
  await ui.field('scale_x', 112);
  await ui.reach('foot_front', [54, 110]);
  await ui.reach('foot_back', [68, 110]);
  await ui.selectLayer('dust');
  await ui.button('drawing-add');
  await ui.stroke('#9badb7', [[44, 111], [40, 108], [43, 105], [48, 107], [46, 111]]);
  await ui.stroke('#9badb7', [[82, 111], [86, 108], [83, 105], [78, 107], [80, 111]]);
  await ui.goTo(11);
  await ui.selectLayer('dust');
  await ui.field('scale_x', 170);
  await ui.selectLayer('torso');
  await ui.field('rotation', 360);
});

await phase('export', () => ui.exportProject(output));
console.log(`${String(ui.total()).padStart(4)} actions in total`);
await ui.page.screenshot({ path: output.replace(/\.json$/, '.png') });
if (ui.errors.length) console.log('Browser errors:', ui.errors);
await ui.person();
await ui.browser.close();
