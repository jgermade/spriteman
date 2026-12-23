/**
 * Drives the editor the way a person does: every method is one or more real mouse or
 * keyboard actions, and each one is counted; `person()` estimates the effort behind them. Application state is only ever *read*, to
 * know where things are on screen; nothing is written through it.
 */
import { createRequire } from 'node:module';
import { planPaint } from './painter.mjs';
import { printPerson, readPerson, watchPerson } from './person.mjs';

const load = () => {
  // Playwright is not a project dependency: use a local install or a global one.
  for (const base of [import.meta.url, 'file:///']) {
    try { return createRequire(base)('playwright'); } catch { /* try the next one */ }
  }
  throw new Error('This script needs Playwright: npm install --no-save playwright');
};

const TOOL_KEYS = { pencil: 'b', fill: 'g', selection: 'm', lasso: 'l', joint: 'j', rotate: 'r', reach: 'h', 'move-part': 'v' };
/**
 * HANDS=mouse does everything by pointing, like somebody who does not know the shortcuts, and
 * HANDS=keys uses them but not the modifiers that borrow a tool while they are held. HANDS=held
 * adds those, and by default the menu next to the pointer is used too.
 */
const KEYS = process.env.HANDS !== 'mouse';
const HELD = KEYS && process.env.HANDS !== 'keys';
const MENU = HELD && process.env.HANDS !== 'held';
/** More presses in a row than this are slower than pointing. */
const FEW = 4;

export class EditorDriver {
  counts = {};
  phases = [{ name: 'setup', at: 0 }];
  get phase() { return this.phases.at(-1).name; }
  set phase(name) { this.phases.push({ name, at: Date.now() }); }
  tool = 'pencil';
  primary = null;
  secondary = null;
  frame = 0;
  errors = [];

  static async open(url) {
    const driver = new EditorDriver();
    // VIEWPORT=1440x800 measures the editor on a laptop.
    const [width, height] = (process.env.VIEWPORT || '1500x1250').split('x').map(Number);
    const viewport = { width, height };
    driver.browser = await load().chromium.launch();
    driver.page = await driver.browser.newPage({ viewport, acceptDownloads: true });
    driver.page.on('pageerror', (error) => driver.errors.push(error.message));
    driver.page.on('console', (message) => { if (message.type() === 'error') driver.errors.push(message.text()); });
    driver.page.setDefaultTimeout(5000);
    await watchPerson(driver.page);
    await driver.page.goto(url);
    await driver.page.waitForSelector('#welcome-btn-create');
    return driver;
  }

  count(amount = 1) { this.counts[this.phase] = (this.counts[this.phase] || 0) + amount; }

  async click(selector, options) {
    await this.page.locator(selector).first().click(options);
    this.count();
  }

  /** Presses a shortcut; `times` in a row is one gesture. */
  async press(key, times = 1) {
    for (let i = 0; i < times; i++) await this.page.keyboard.press(key);
    this.count();
  }

  /** Puts the pointer over a place of the drawing. */
  async hover(point) {
    const { x, y } = await this.screen(point);
    await this.page.mouse.move(x, y);
  }

  /** Picks from the menu that opens where the pointer is; false if it is not in there. */
  async menu(selector) {
    await this.press('w');
    const item = this.page.locator(`.quick-menu ${selector}`);
    if (!await item.count()) {
      await this.press('Escape');
      return false;
    }
    await item.click();
    this.count();
    return true;
  }

  async type(selector, value) {
    const input = this.page.locator(selector).first();
    await input.fill(String(value));
    await input.press('Enter');
    this.count();
  }

  async choose(selector, option) {
    await this.page.locator(selector).first().selectOption(option);
    this.count();
  }

  async createProject(name, size, fps) {
    await this.page.fill('#welcome-input-name', name);
    if (await this.page.locator(`#welcome-select-size option[value="${size}"]`).count()) await this.page.selectOption('#welcome-select-size', size);
    else {
      await this.page.selectOption('#welcome-select-size', 'custom');
      await this.page.fill('[data-size="custom"]', size);
      this.count();
    }
    await this.page.selectOption('#welcome-select-fps', String(fps));
    this.count(3);
    await this.click('#welcome-btn-create');
    await this.page.waitForSelector('.layer-item .layer-name');
    await this.click('.btn-reset-view');
  }

  // --- Reading the screen ---
  read(fn, arg) {
    return this.page.evaluate(async ([source, value]) => {
      const { projectService } = await import('/services/project.service.ts');
      return new Function('service', 'arg', `return (${source})(service, arg)`)(projectService, value);
    }, [fn.toString(), arg]);
  }

  view() {
    return this.page.evaluate(async () => {
      const { canvasService } = await import('/services/canvas.service.ts');
      const rect = document.querySelector('.stage-canvas-full').getBoundingClientRect();
      const origin = canvasService.getArtboardOrigin(rect.width, rect.height);
      return { x: rect.left + origin.x, y: rect.top + origin.y, zoom: canvasService.getZoom() };
    });
  }

  async screen(point) {
    const view = await this.view();
    return { x: view.x + point[0] * view.zoom, y: view.y + point[1] * view.zoom };
  }

  /** Brings closer what is drawn on this frame. */
  zoomToDrawing() {
    this.closer = true;
    return KEYS ? this.press('z') : this.click('.btn-fit-view');
  }

  /** Goes back to the whole canvas if some place is out of sight. */
  async inSight(points) {
    const inside = async () => {
      const box = await this.page.locator('.stage-canvas-full').boundingBox();
      const places = await Promise.all(points.map((point) => this.screen(point)));
      return places.every(({ x, y }) => x > box.x && y > box.y && x < box.x + box.width && y < box.y + box.height);
    };
    for (let i = 0; i < 2 && !await inside(); i++) await this.zoomToDrawing();
  }

  // --- Painting ---
  async useTool(tool) {
    if (this.tool === tool) return;
    if (KEYS && TOOL_KEYS[tool]) await this.press(TOOL_KEYS[tool]);
    else await this.click(`[data-paint-tool="${tool}"]`);
    await this.page.waitForSelector(`[data-paint-tool="${tool}"][aria-pressed="true"]`);
    this.tool = tool;
  }

  /** Adds a whole list of colours to the project palette in one go. */
  async addColors(colors) {
    await this.click('[data-color="new"]');
    await this.type('[data-color="hex"]', colors.join(' '));
    await this.page.waitForSelector(`.palette-swatch[style*="${colors.at(-1)}"]`);
    this.primary = null;
  }

  async colors(primary, secondary) {
    if (primary && this.primary !== primary) {
      // A colour already on the canvas is taken from there, if it covers enough to hit it.
      const seen = KEYS && await this.page.evaluate(async (color) => {
        const { canvasService } = await import('/services/canvas.service.ts');
        const pixels = canvasService.getFramePixels();
        const found = Object.keys(pixels).filter((key) => pixels[key] === color).map((key) => key.split(',').map(Number));
        const is = (x, y) => pixels[`${x},${y}`] === color;
        return found.find(([x, y]) => is(x - 1, y) && is(x + 1, y) && is(x, y - 1) && is(x, y + 1)) || null;
      }, primary);
      if (seen) {
        await this.hover([seen[0] + 0.5, seen[1] + 0.5]);
        await this.press('i');
      } else if (!MENU || !await this.menu(`[data-quick-color="${primary}"]`)) await this.click(`.palette-swatch[style*="${primary}"]`);
      this.primary = primary;
    }
    if (secondary && this.secondary !== secondary) {
      await this.click(`.palette-swatch[style*="${secondary}"]`, { button: 'right' });
      this.secondary = secondary;
    }
  }

  async drag(points, button = 'left') {
    // Only the corners matter: the editor joins the points of a gesture with straight lines.
    const corners = points.filter(([x, y], i) => {
      const [from, to] = [points[i - 1], points[i + 1]];
      return !from || !to || x - from[0] !== to[0] - x || y - from[1] !== to[1] - y;
    });
    if (this.closer) await this.inSight(corners);
    const path = [];
    for (const point of corners) path.push(await this.screen(point));
    await this.page.mouse.move(path[0].x, path[0].y);
    await this.page.mouse.down({ button });
    for (const { x, y } of path.slice(1)) await this.page.mouse.move(x, y);
    await this.page.mouse.up({ button });
    this.count();
  }

  /** One freehand stroke through the centres of the given pixels. */
  async stroke(color, points) {
    await this.colors(color);
    await this.useTool('pencil');
    await this.drag(points.map(([x, y]) => [x + 0.5, y + 0.5]));
  }

  async fill(color, point) {
    await this.colors(null, color);
    await this.useTool('fill');
    await this.drag([[point[0] + 0.5, point[1] + 0.5]], 'right');
  }

  /**
   * Paints a small drawing given as rows of colour keys ('.' is empty). `from` holds the rows
   * of the drawing it replaces, if any. How to go about it is worked out in painter.mjs.
   */
  async paint(rows, [left, top], colors, from = []) {
    const { zoom } = await this.view();
    // What is in the way is taken from the canvas, as anybody would see it. Where the drawing
    // says nothing, it stays.
    const held = await this.read((s, frame) => s.getLayerFramePixels(s.state.selectedLayerId, frame) || {}, this.frame);
    const keys = new Map(Object.entries(colors).map(([key, color]) => [color, key]));
    const cell = (map, x, y) => map[y]?.[x] ?? '.';
    const [wanted, now] = [[], []];
    for (let y = 0; y < Math.max(rows.length, from.length); y++) {
      [wanted[y], now[y]] = [[], []];
      for (let x = 0; x < Math.max(...rows.map((r) => r.length), ...from.map((r) => r.length)); x++) {
        const color = held[`${x + left},${y + top}`];
        now[y][x] = color ? keys.get(color) || color : '.';
        wanted[y][x] = cell(rows, x, y) === '.' && cell(from, x, y) === '.' ? now[y][x] : cell(rows, x, y);
      }
    }
    for (const { color, steps } of planPaint(wanted, now, zoom)) {
      if (color) await this.colors(colors[color]);
      else if (this.primary !== 'eraser') {
        if (KEYS) await this.press('e');
        else await this.click('.palette-swatch.eraser');
        this.primary = 'eraser';
      }
      for (const { size, stroke, flood } of steps) {
        if (size) {
          await this.useTool('pencil');
          await this.brushSize(size);
        } else {
          await this.useTool(flood ? 'fill' : 'pencil');
          await this.drag((stroke || [flood]).map(([x, y]) => [x + left + 0.5, y + top + 0.5]));
        }
      }
    }
  }

  /** Empties the layer on this frame. */
  async clearLayer() {
    if (KEYS) {
      await this.press('Control+a');
      this.tool = 'selection';
    } else {
      const { width, height } = await this.read((s) => ({ width: s.state.meta.canvas_width, height: s.state.meta.canvas_height }));
      await this.useTool('selection');
      await this.drag([[0.5, 0.5], [width - 0.5, height - 0.5]]);
    }
    await this.deleteSelection();
  }

  deleteSelection() {
    return KEYS ? this.press('Delete') : this.click('[data-selection-action="delete"]');
  }

  async addLayer(name) {
    await this.click('.layer-item.new');
    await this.renameLayer(await this.read((s) => s.state.layers.length - 1), name);
  }

  async renameLayer(index, name) {
    await this.page.locator('.layer-item .layer-name').nth(index).dblclick();
    this.count();
    await this.page.waitForFunction(() => document.activeElement?.matches('.layer-rename-input'));
    await this.type('.layer-rename-input', name);
  }

  /** Copies a layer and what hangs from it. Only what differs from what the dialog offers is touched. */
  async duplicate(name, wanted = {}) {
    await this.selectLayer(name);
    if (KEYS) await this.press('Control+j'); else await this.click('.layer-item.active .btn-layer-duplicate');
    await this.page.waitForSelector('dialog[open] [data-duplicate="name"]');
    for (const field of ['name', 'dx', 'dy']) {
      const input = this.page.locator(`[data-duplicate="${field}"]`);
      if (wanted[field] === undefined || await input.inputValue() === String(wanted[field])) continue;
      await input.fill(String(wanted[field]));
      this.count();
    }
    if (wanted.darken !== undefined) await this.slide('[data-duplicate="darken"]', wanted.darken / 80);
    await this.click('[data-duplicate="confirm"]');
  }

  async selectLayer(name) {
    const active = await this.read((s) => s.state.layers.find((l) => l.id === s.state.selectedLayerId)?.name);
    if (active === name) return;
    const steps = await this.read((s, wanted) => {
      const at = (test) => s.state.layers.findIndex(test);
      return at((l) => l.name === wanted) - at((l) => l.id === s.state.selectedLayerId);
    }, name);
    if (HELD && Math.abs(steps) > FEW) {
      // Far in the list but in sight on the canvas: Ctrl and a click on it.
      const spot = await this.read((s, { wanted, frame }) => {
        const target = s.state.layers.find((l) => l.name === wanted);
        const active = s.getLayerFramePixels(s.state.selectedLayerId, frame) || {};
        const above = s.state.layers.filter((l) => l.visible !== false && l.z_index > target.z_index).map((l) => s.getLayerFramePixels(l.id, frame) || {});
        const free = new Set(Object.keys(s.getLayerFramePixels(target.id, frame) || {}).filter((key) => !active[key] && !above.some((cel) => cel[key])));
        const found = [...free].map((key) => key.split(',').map(Number)).find(([x, y]) =>
          free.has(`${x - 1},${y}`) && free.has(`${x + 1},${y}`) && free.has(`${x},${y - 1}`) && free.has(`${x},${y + 1}`));
        return found && target.visible !== false ? found : null;
      }, { wanted: name, frame: this.frame });
      if (spot) {
        await this.page.keyboard.down('Control');
        await this.drag([[spot[0] + 0.5, spot[1] + 0.5]]);
        await this.page.keyboard.up('Control');
        return;
      }
    }
    if (KEYS && Math.abs(steps) <= FEW) await this.press(steps > 0 ? 'ArrowDown' : 'ArrowUp', Math.abs(steps));
    else if (!MENU || !await this.menu(`[data-quick-layer="${name}"]`)) await this.click(`.layer-item .layer-name:text-is("${name}")`);
  }

  // --- Posing ---
  async goTo(frame) {
    // The counter over the timeline; some actions move to another frame by themselves.
    this.frame = Number(/(\d+)\s*\/\s*\d+/.exec(await this.page.locator('.timeline-docked-panel').innerText())[1]) - 1;
    if (this.frame === frame) return;
    const steps = frame - this.frame;
    if (KEYS && Math.abs(steps) <= FEW) await this.press(steps > 0 ? 'ArrowRight' : 'ArrowLeft', Math.abs(steps));
    else await this.click(`.frame-cell[data-frame-index="${frame}"]`);
    this.frame = frame;
  }

  async placeJoint(name, point, parent) {
    await this.selectLayer(name);
    await this.useTool('joint');
    await this.drag([[point[0] + 0.5, point[1] + 0.5]]);
    if (parent) await this.choose('[data-rig="parent"]', { label: parent });
  }

  part(name) {
    return this.read((service, { name, frame }) => {
      const layer = service.state.layers.find((l) => l.name === name);
      const joint = service.getRigView(frame).joints.find((j) => j.id === layer.id);
      const pixels = Object.keys(layer.frame_pixels[frame] || {}).map((k) => k.split(',').map(Number));
      const active = service.state.selectedLayerId === layer.id;
      const free = active ? pixels : pixels.filter(([x, y]) => service.pickPart(frame, { x, y }) === layer.id);
      return { joint, pixels, free, pose: service.getPoseAt(layer.id, frame) };
    }, { name, frame: this.frame });
  }

  /** Grabs the part where it can be seen; a hidden one is picked in the layer list first. */
  async grab(name, towards) {
    let part = await this.part(name);
    const { joint } = part;
    const best = (pixels) => {
      const cost = ([x, y]) => towards
        ? Math.hypot(x + 0.5 - towards[0], y + 0.5 - towards[1])
        : -Math.hypot(x + 0.5 - joint.x, y + 0.5 - joint.y);
      return [...pixels].sort((a, b) => cost(a) - cost(b))[0];
    };
    let pixel = best(part.free);
    const wanted = best(part.pixels);
    if (!pixel || (towards && Math.hypot(pixel[0] - wanted[0], pixel[1] - wanted[1]) > 2)) {
      await this.selectLayer(name);
      part = await this.part(name);
      pixel = best(part.free);
    }
    return { ...part, point: [pixel[0] + 0.5, pixel[1] + 0.5] };
  }

  async rotate(name, angle) {
    await this.useTool('rotate');
    const { joint, pose, point } = await this.grab(name);
    const turn = angle - pose.rotation;
    if (Math.abs(turn) < 1) return;
    const radius = Math.max(14, Math.hypot(point[0] - joint.x, point[1] - joint.y));
    const start = Math.atan2(point[1] - joint.y, point[0] - joint.x);
    const facing = await this.read((service, { id, frame }) => {
      let sign = 1;
      const layers = service.state.layers;
      for (let at = layers.find((l) => l.id === id).parent_id; at; at = layers.find((l) => l.id === at).parent_id) {
        const pose = service.getPoseAt(at, frame);
        if (pose && pose.scale_x * pose.scale_y < 0) sign = -sign;
      }
      return sign;
    }, { id: joint.id, frame: this.frame });
    const steps = Math.max(3, Math.ceil(Math.abs(turn) / 25));
    const path = [point];
    for (let i = 1; i <= steps; i++) {
      const at = start + (facing * turn * i / steps) * Math.PI / 180;
      path.push([joint.x + Math.cos(at) * radius, joint.y + Math.sin(at) * radius]);
    }
    await this.drag(path);
  }

  async move(name, x, y) {
    await this.useTool('move-part');
    const { pose, point } = await this.grab(name);
    if (pose.x === x && pose.y === y) return;
    await this.drag([point, [point[0] + (x - pose.x) / 2, point[1] + (y - pose.y) / 2], [point[0] + x - pose.x, point[1] + y - pose.y]]);
  }

  /** Ctrl and a drag, whatever the tool: moves the sprite if it can be seen, and selects it. */
  async nudge(name, dx, dy) {
    if (!HELD || (!dx && !dy)) return;
    const spot = await this.read((s, { wanted, frame }) => {
      const { id } = s.state.layers.find((l) => l.name === wanted);
      const seen = new Set(Object.keys(s.getLayerFramePixels(id, frame) || {}).filter((key) => {
        const [x, y] = key.split(',').map(Number);
        return s.layerUnder(frame, { x, y }) === id;
      }));
      return [...seen].map((key) => key.split(',').map(Number)).find(([x, y]) => seen.has(`${x + 1},${y}`) && seen.has(`${x},${y + 1}`)) || null;
    }, { wanted: name, frame: this.frame });
    if (!spot) return;
    await this.page.keyboard.down('Control');
    await this.drag([[spot[0] + 0.5, spot[1] + 0.5], [spot[0] + dx + 0.5, spot[1] + dy + 0.5]]);
    await this.page.keyboard.up('Control');
  }

  /** Drags the far end of a limb to a place on the canvas. */
  async reach(name, target) {
    await this.useTool('reach');
    const { point } = await this.grab(name);
    await this.drag([point, [(point[0] + target[0]) / 2, (point[1] + target[1]) / 2], target]);
  }

  /** Afterimages of a sprite and what hangs from it, from this frame on. */
  async trail(name, { count = 3, length = 3, newest, oldest, shape = 'silhouettes' }) {
    await this.selectLayer(name);
    await this.colors(newest, oldest);
    for (const [field, value] of [['trail-count', count], ['trail-length', length]]) {
      if (Number(await this.page.inputValue(`[data-rig="${field}"]`)) !== value) await this.field(field, value);
    }
    if (await this.page.inputValue('[data-rig="trail-shape"]') !== shape) await this.choose('[data-rig="trail-shape"]', shape);
    await this.button('trail');
  }

  button(name) { return this.click(`[data-rig="${name}"]`); }
  field(name, value) { return this.type(`[data-rig="${name}"]`, value); }
  easing(value) { return this.choose('[data-rig="easing"]', value); }

  /** Clicks a slider at a place between 0 and 1 of its length. */
  async slide(selector, part) {
    const slider = this.page.locator(selector);
    await slider.scrollIntoViewIfNeeded();
    const box = await slider.boundingBox();
    await this.page.mouse.click(box.x + 8 + (box.width - 16) * part, box.y + box.height / 2);
    this.count();
  }

  async sway(name, percent) {
    await this.selectLayer(name);
    await this.slide('[data-rig="sway"]', percent / 100);
  }

  async brushSize(size) {
    const selector = '[data-brush-option="size"]';
    const { value, min, max } = await this.page.locator(selector).evaluate((node) => ({ value: +node.value, min: +node.min, max: +node.max }));
    if (value === size) return;
    if (KEYS && Math.abs(size - value) <= FEW) await this.press(size > value ? ']' : '[', Math.abs(size - value));
    else await this.slide(selector, (size - min) / (max - min));
  }

  async newClip(name, frames, loop) {
    await this.click('.btn-anim-tab-new');
    await this.type('.text-modal-wrapper input', name);
    this.frame = 0;
    await this.page.waitForFunction((n) => document.querySelector('.btn-anim-tab.active')?.textContent.includes(n), name);
    await this.field('frames', frames);
    if (loop) await this.button('loop');
  }

  async exportProject(path) {
    await this.click('#btn-menu-export');
    await this.page.locator('.export-option').nth(2).click();
    const download = this.page.waitForEvent('download');
    await this.page.click('#btn-confirm-export');
    this.count(2);
    await (await download).saveAs(path);
  }

  /** What this session would cost a person; see person.mjs. */
  async person() {
    const report = await readPerson(this.page, this.phases);
    printPerson(report);
    return report;
  }

  total() { return Object.values(this.counts).reduce((a, b) => a + b, 0); }
}
