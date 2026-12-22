/**
 * Separates an imported sprite sheet into layers with the lasso and generates the
 * in-betweens of each one, through the editor UI only. Same reference as ui-demon.mjs.
 *
 *   npx vite --port 3111            # in another terminal
 *   node scripts/ui-demon-layers.mjs [output.json] [url]
 */
import { fileURLToPath } from 'node:url';
import { EditorDriver } from './ui-driver.mjs';

const [output = 'demon-layers.spritemotion.json', url = 'http://localhost:3111/'] = process.argv.slice(2);
/** Where the 240x192 cells sit on the 256x256 canvas. */
const [LEFT, TOP] = [8, 32];
const SKULL_CYAN = ['#00b2dd', '#00dff5', '#006280'];
const BLACK = '#0d0415';
const ROBE = [BLACK, '#21112a'];
const EVERYTHING = [[-4, -28], [244, -28], [244, 220], [-4, 220]];
const BREATH = [[-4, -28], [104, -28], [104, 111.5], [118.5, 111.5], [118.5, 118], [109, 126], [107, 140], [107, 220], [-4, 220]];

// Back to front, with the joint of each on the first frame.
const LAYERS = [
  ['wing_l', [122, 96]], ['wing_r', [155, 100]], ['body', [135, 140]], ['chain_l', [111, 132]],
  ['chain_r', [161, 153]], ['head', [133, 98]], ['fire', [118, 112]],
];

const HANGING = [[97, 107], [106, 107], [106, 135], [109.5, 137], [110, 131], [112, 126], [116, 126.5], [116, 129], [114, 131], [113, 138], [110, 142], [102, 142], [99, 130], [97, 118]];
const BREATHING = [[95, 109], [105, 109], [105, 122], [98, 128], [98, 134], [109, 134], [109, 131], [113, 130], [116, 126.5], [119.5, 125], [120, 129], [117, 134], [109.5, 136.5], [108, 140], [96, 140], [96, 122]];
/** Outlines around the left chain. The ones marked black cross the wing. */
const CHAIN_L = [
  [0, [[94, 107], [104, 107], [104, 122], [106, 128], [112, 130.5], [112, 134], [100, 134], [96, 120]]],
  [1, [[88, 104], [98, 104], [98, 116], [97, 121], [101, 124], [105, 127], [109, 129.5], [109, 132.5], [103, 132], [93, 125], [92, 114]]],
  [2, [[86, 101], [97, 101], [97, 117], [96.5, 124], [84, 124], [86, 113]]],
  [3, [[73, 144], [82, 144], [82, 156], [73, 156]]],
  [4, [[83, 137], [93.5, 137], [93.5, 148], [83, 148]]],
  [5, [[92.5, 129], [100, 129], [100, 137], [92.5, 137]]],
  [6, BREATHING], [7, HANGING], [8, BREATHING], [9, HANGING], [10, HANGING],
];
const CHAIN_L_BLACK = [
  [3, [[80, 157], [86, 157], [95, 148], [97, 141], [104, 138], [108, 133], [112, 130], [112, 126], [106, 126], [102, 133], [92, 138], [87, 147], [80, 150]]],
  [4, [[90, 143], [90, 149], [101, 149], [101, 138], [99, 133], [108, 132], [108, 129], [96, 129], [94, 143]]],
  [5, [[95, 137], [95, 145], [106, 145], [108, 136], [109, 130], [115, 129], [115, 125], [104, 125], [103, 137]]],
];
/** Links hidden by the fire. Drawn behind it they change nothing, but no in-between breaks. */
const HIDDEN_LINKS = [
  [6, [[101, 122], [101, 124]]], [6, [[99, 126], [99, 135]]], [7, [[99, 126], [99, 131], [102, 137]]],
  [8, [[102, 124], [102, 136]]], [9, [[99, 125], [99, 131], [102, 136]]],
];
const RAISED = [[185, 138], [187, 131], [183, 128], [183, 122], [186, 114], [192, 113], [198, 115], [205, 115], [205, 128], [196, 128], [193, 120], [190, 121], [188, 126], [188.5, 137], [186, 140]];
const RESTING = [[184.5, 132], [184.5, 118], [193, 117], [196, 118], [205, 118], [205, 130], [196, 130], [191, 126], [188, 124], [188, 133]];
const CHAIN_R = [
  [0, [[160, 150.5], [171, 149], [174, 133], [175, 123], [187, 123], [187, 136], [180, 137], [177, 150], [173, 156], [160, 156]]],
  [1, [[165.5, 141], [166, 128], [170, 120], [171, 112], [182, 112], [182, 124], [175, 126], [171, 136], [171, 146], [165.5, 146]]],
  [2, [[168, 117], [170, 108], [180, 108], [180, 120], [172, 121], [176, 127], [176, 140], [166, 140], [166, 127.5], [170, 126], [168, 121]]],
  [3, [[162, 149], [174, 148], [178, 153], [181, 161], [184, 160], [185, 149], [196, 149], [196, 162], [189, 163], [187, 167], [178, 167], [174, 155], [171, 153], [165, 153], [162, 157]]],
  [4, [[162.5, 149], [166, 150], [169, 159], [176, 160], [180, 153], [182, 148], [183, 145.5], [191, 145.5], [191, 156], [186, 156], [181, 163], [174, 166], [166, 165], [162.5, 157]]],
  [5, [[161.5, 151.5], [164, 151], [168, 159], [175, 160], [178, 150], [178, 140], [189, 140], [189, 151], [183, 152], [180, 163], [176, 166], [166, 166], [161.5, 157]]],
  [6, RAISED], [7, RESTING], [8, RAISED], [9, RESTING], [10, RESTING],
];

const [BONE, SKIN, CLAW] = ['#470c24', '#621619', '#983e1d'];
/**
 * The wings while the demon turns, by hand: the shapes before and after are too different to
 * blend. The left one is seen edge-on as it flips; the right one swings up like a fan.
 */
const TURN = [
  [16, 'wing_l', { root: [129, 104], wrist: [119, 89], elbowClaw: [117, 80], hand: [107, 81], handClaw: [102, 74], tip: [100, 104], finger: [109, 113], inner: [118, 119], base: [128, 119] }],
  [16, 'wing_r', { root: [153, 104], wrist: [165, 87], elbowClaw: [161, 77], hand: [188, 75], handClaw: [189, 64], tip: [213, 97], finger: [190, 112], inner: [174, 117], base: [159, 114] }],
  [17, 'wing_l', { root: [131, 98], wrist: [118, 78], elbowClaw: [111, 74], hand: [111, 57], handClaw: [104, 53], tip: [119, 33], finger: [128, 62], inner: [131, 81], base: [136, 98] }],
  [17, 'wing_r', { root: [148, 98], wrist: [154, 76], elbowClaw: [146, 71], hand: [168, 52], handClaw: [162, 42], tip: [203, 47], finger: [197, 82], inner: [181, 98], base: [158, 102] }],
];

const ui = await EditorDriver.open(url);
const { page } = ui;
page.setDefaultTimeout(30000);
const phase = async (name, work) => {
  ui.phase = name;
  const started = Date.now();
  await work();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
  console.log(`${String(ui.counts[name] || 0).padStart(4)} actions  ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
};
/** Sets only the lasso options that change. */
const lassoOptions = async ({ target, color = null, allFrames = false, fill = false }) => {
  await ui.useTool('lasso');
  const select = page.locator('[data-split="target"]');
  if (await select.evaluate((node) => node.selectedOptions[0]?.textContent) !== target) await ui.choose('[data-split="target"]', { label: target });
  if (color) await ui.colors(color);
  for (const [name, on] of [['color', !!color], ['frames', allFrames], ['fill', fill]]) {
    const box = page.locator(`[data-split="${name}"]`);
    if (await box.isChecked() !== on) await ui.click(`[data-split="${name}"]`);
  }
};
const lasso = (outline) => ui.drag([...outline, outline[0]].map(([x, y]) => [x + LEFT, y + TOP]));

await phase('import', async () => {
  await ui.createProject('demon', '128x128', 24);
  const chooser = page.waitForEvent('filechooser');
  await ui.click('[data-import="open"]');
  await (await chooser).setFiles(fileURLToPath(new URL('./ui-demon.reference.png', import.meta.url)));
  ui.count();
  await ui.click('#btn-confirm-import');
  await page.waitForSelector('.frame-cell[data-frame-index="10"]');
  await ui.renameLayer(0, LAYERS[0][0]);
  for (const [name] of LAYERS.slice(1)) await ui.addLayer(name);
});

await phase('head and fire', async () => {
  await ui.selectLayer('wing_l');
  // The breath is in the air and leaves nothing behind; the rest covers the robe and wings.
  for (const [outline, fill] of [[BREATH, false], [EVERYTHING, true]]) {
    for (const color of SKULL_CYAN) {
      await lassoOptions({ target: 'fire', color, allFrames: true, fill });
      await lasso(outline);
    }
  }
  await ui.selectLayer('fire');
  await lassoOptions({ target: 'head', allFrames: true });
  await lasso([[104, 84], [135, 84], [135, 116], [120, 116], [118, 111.5], [104, 104]]);
  await lassoOptions({ target: 'head' });
  for (let frame = 0; frame < 6; frame++) {
    await ui.goTo(frame);
    await lasso(EVERYTHING);
  }
});

await phase('chains', async () => {
  await ui.selectLayer('wing_l');
  for (const [name, outlines] of [['chain_l', CHAIN_L], ['chain_r', CHAIN_R]]) {
    await lassoOptions({ target: name });
    for (const [frame, outline] of outlines) {
      await ui.goTo(frame);
      await lasso(outline);
    }
  }
  await lassoOptions({ target: 'chain_l', color: BLACK, fill: true });
  for (const [frame, outline] of CHAIN_L_BLACK) {
    await ui.goTo(frame);
    await lasso(outline);
  }
});

await phase('hidden links', async () => {
  await ui.selectLayer('chain_l');
  for (const [frame, points] of HIDDEN_LINKS) {
    await ui.goTo(frame);
    await ui.stroke(BLACK, points.map(([x, y]) => [x + LEFT, y + TOP]));
  }
  await ui.selectLayer('wing_l');
});

await phase('robe and wings', async () => {
  for (const color of ROBE) {
    await lassoOptions({ target: 'body', color, allFrames: true });
    await lasso(EVERYTHING);
  }
  await lassoOptions({ target: 'body', allFrames: true });
  await lasso([[128, 113], [132, 107.5], [149, 107.5], [149, 126], [128, 126]]);
  await lassoOptions({ target: 'wing_r', allFrames: true });
  await lasso([[146, -28], [244, -28], [244, 220], [146, 220]]);
  await lassoOptions({ target: 'wing_r' });
  await ui.goTo(1);
  await lasso([[141.5, 60], [160, 60], [160, 115], [141.5, 115]]);
});

await phase('joints', async () => {
  await ui.goTo(0);
  for (const [name, [x, y]] of LAYERS) await ui.placeJoint(name, [x + LEFT, y + TOP]);
});

await phase('in-betweens', async () => {
  await ui.button('spread-3');
  for (const [name] of LAYERS) {
    await ui.selectLayer(name);
    await ui.button('inbetween-all');
  }
});

/** Straight from `a` to `b`, sagging towards `c` in the middle. */
const sag = (a, b, c, amount) => {
  const middle = [0, 1].map((i) => (a[i] + b[i]) / 2);
  return middle.map((value, i) => Math.round(value + (c[i] - value) * amount));
};
const pencil = async (color, size, points) => {
  await ui.useTool('pencil');
  if (pencil.size !== size) {
    await page.locator('[data-brush-option="size"]').fill(String(size));
    ui.count();
    pencil.size = size;
  }
  await ui.stroke(color, points.map(([x, y]) => [x + LEFT, y + TOP]));
};

await phase('wings in the turn', async () => {
  // A tip of the horn that the blend left floating.
  await ui.goTo(16);
  await ui.selectLayer('head');
  await ui.useTool('selection');
  await ui.drag([[133 + LEFT, 85 + TOP], [141 + LEFT, 97 + TOP]]);
  await ui.click('[data-selection-action="delete"]');
  for (const [frame, name, w] of TURN) {
    await ui.goTo(frame);
    await ui.selectLayer(name);
    await ui.useTool('selection');
    await ui.drag([[0.5, 0.5], [255.5, 255.5]]);
    await ui.click('[data-selection-action="delete"]');
    const middle = [0, 1].map((i) => Math.round((w.wrist[i] + w.hand[i] + w.finger[i] + w.inner[i]) / 4));
    await pencil(SKIN, 1, [w.root, w.wrist, w.hand, w.tip, sag(w.tip, w.finger, w.hand, 0.2), w.finger,
      sag(w.finger, w.inner, w.wrist, 0.2), w.inner, sag(w.inner, w.base, w.wrist, 0.2), w.base, w.root]);
    await ui.fill(SKIN, [middle[0] + LEFT, middle[1] + TOP]);
    // Out and back along each finger, so the whole skeleton is one stroke, claws included.
    const claws = [[w.wrist, w.elbowClaw], [w.hand, w.handClaw]].map(([from, to]) => sag(from, to, to, 0.4));
    await pencil(BONE, 3, [w.root, w.wrist, w.hand]);
    await pencil(BONE, 2, [w.hand, w.tip, w.hand, claws[1], w.hand, w.finger, w.hand, w.wrist, claws[0], w.wrist, w.inner]);
    await pencil(BONE, 1, [sag(w.tip, w.finger, w.hand, 0.2), sag(w.tip, w.finger, w.hand, 0.5)]);
    await pencil(BONE, 1, [sag(w.finger, w.inner, w.wrist, 0.2), sag(w.finger, w.inner, w.hand, 0.5)]);
    if (name === 'wing_r') {
      await pencil(CLAW, 1, [w.wrist, claws[0]]);
      await pencil(CLAW, 1, [w.hand, claws[1]]);
    }
  }
});

await phase('fire starting', async () => {
  const [MID, BRIGHT, DARK] = SKULL_CYAN;
  await ui.selectLayer('fire');
  // Each frame needs a drawing of its own: until here they all share an empty one. The
  // later frame goes first because a new drawing starts as a copy of the one before.
  await ui.goTo(17);
  await ui.button('drawing-add');
  await pencil(DARK, 2, [[127, 111], [120, 117], [115, 122], [120, 116], [111, 118]]);
  await pencil(MID, 3, [[132, 108], [123, 111], [116, 118], [121, 112], [110, 114], [120, 111], [114, 108]]);
  await pencil(BRIGHT, 2, [[133, 108], [124, 110], [118, 115], [122, 111], [115, 112]]);
  await pencil(MID, 1, [[106, 110], [107, 109]]);
  await ui.goTo(16);
  await ui.button('drawing-add');
  await pencil(MID, 1, [[141, 109], [145, 109], [143, 109], [143, 107], [143, 111]]);
  await pencil(BRIGHT, 1, [[143, 109], [144, 109]]);
  await pencil(DARK, 1, [[139, 112]]);
});

/** One stroke that goes around every link of a chain hanging along `curve`. */
const links = (curve, step = 4.4) => {
  const centres = [];
  let left = 0;
  for (let i = 1; i < curve.length; i++) {
    const [[ax, ay], [bx, by]] = [curve[i - 1], curve[i]];
    const length = Math.hypot(bx - ax, by - ay);
    for (; left <= length; left += step) centres.push([Math.round(ax + ((bx - ax) * left) / length), Math.round(ay + ((by - ay) * left) / length)]);
    left -= length;
  }
  const corners = ([x, y]) => [[x - 1, y - 1], [x + 1, y - 1], [x + 1, y + 1], [x - 1, y + 1]];
  const nearest = (list, [x, y]) => list.reduce((best, [cx, cy], i) => (
    Math.hypot(cx - x, cy - y) < Math.hypot(list[best][0] - x, list[best][1] - y) ? i : best), 0);
  return centres.flatMap((centre, i) => {
    const ring = corners(centre);
    const from = nearest(ring, centres[i - 1] ?? centre);
    const to = nearest(ring, centres[i + 1] ?? centre);
    return Array.from({ length: 5 + ((to - from + 4) % 4) }, (_, k) => ring[(from + k) % 4]);
  });
};
const SKULL = ['..oooo..', 'ooLLLoo.', 'ooLLLoo.', 'rrooooo.', 'rr###oo.', '.r###o#r', '..roor#r', '..rooor.', '...oro..'];

const SKULL_L = ['.oooooo', 'oLLLooo', 'oLooorr', '#o##orr', '#o##orr', '#oooorr', '.oooor.', '.oro...'];
const SKULL_TILTED = ['...oo...', '..ooo...', '.ooorr..', 'ooorrrr.', 'LLo##rr.', 'LLo##orr', 'o#o#oor.', '.##rroo.', '..#ooo..'];

await phase('chains by hand', async () => {
  for (const [name, frame, curve, end, skull, [x, y]] of [
    ['chain_r', 7, [[163, 141], [169, 139], [173, 143], [178, 141], [179, 134]], [180, 130], SKULL, [176, 123]],
    ['chain_r', 8, [[160, 149], [166, 145], [171, 147], [174, 154], [179, 157], [183, 154], [185, 149]], [186, 145], SKULL, [182, 138]],
    ['chain_l', 7, [[102, 130], [97, 132], [92, 134], [88, 132], [86, 126]], [86, 123], SKULL_L, [82, 116]],
    ['chain_l', 8, [[110, 124], [104, 126], [98, 130], [94, 135], [92, 139], [86, 140]], [83, 138], SKULL_TILTED, [77, 131]],
  ]) {
    await ui.goTo(frame);
    await ui.selectLayer(name);
    await ui.useTool('selection');
    await ui.drag([[0.5, 0.5], [255.5, 255.5]]);
    await ui.click('[data-selection-action="delete"]');
    await pencil(BLACK, 1, [...links(curve), end]);
    await ui.paint(skull, [x + LEFT, y + TOP], { o: CLAW, L: '#e1924d', r: SKIN, '#': BLACK });
  }
  // A link and a fold of the robe, loose in the last of the two frames.
  await ui.selectLayer('body');
  await ui.useTool('selection');
  for (const [from, to] of [[[158, 152], [161, 155]], [[89, 140], [96, 142]]]) {
    await ui.drag([from, to].map(([x, y]) => [x + LEFT + 0.5, y + TOP + 0.5]));
    await ui.click('[data-selection-action="delete"]');
  }
});

await phase('export', async () => {
  await ui.exportProject(output);
  await ui.click('#btn-menu-export');
  await ui.click('.export-option >> nth=1');
  await ui.click('.export-format:has-text("GIF")');
  await ui.click('[data-gif="transparent"]');
  await page.locator('[data-gif="background"]').fill('#5c6274');
  ui.count();
  const download = page.waitForEvent('download');
  await ui.click('#btn-confirm-export');
  await (await download).saveAs(output.replace(/(\.spritemotion)?\.json$/, '.gif'));
});
console.log(`${String(ui.total()).padStart(4)} actions in total`);
await page.screenshot({ path: output.replace(/\.json$/, '.png') });
if (ui.errors.length) console.log('Browser errors:', ui.errors);
await ui.browser.close();
