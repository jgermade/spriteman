/**
 * Imports a large sprite sheet and generates its in-betweens, through the editor UI only.
 * Reference: demon attack of "Gothicvania Patreon's Collection" by ansimuz
 * (opengameart.org), CC0, stored next to this script.
 *
 *   npx vite --port 3111            # in another terminal
 *   node scripts/ui-demon.mjs [output.json] [url]
 */
import { fileURLToPath } from 'node:url';
import { EditorDriver } from './ui-driver.mjs';

const [output = 'demon.spritemotion.json', url = 'http://localhost:3111/'] = process.argv.slice(2);
const ui = await EditorDriver.open(url);
const { page } = ui;
page.setDefaultTimeout(30000);
ui.phase = 'demon';
const timed = async (name, work) => {
  const started = Date.now();
  await work();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
  console.log(`${name}: ${((Date.now() - started) / 1000).toFixed(1)} s`);
};

await ui.createProject('demon', '128x128', 24);
await timed('import', async () => {
  const chooser = page.waitForEvent('filechooser');
  await ui.click('[data-import="open"]');
  await (await chooser).setFiles(fileURLToPath(new URL('./ui-demon.reference.png', import.meta.url)));
  ui.count();
  await ui.click('#btn-confirm-import');
  await page.waitForSelector('.frame-cell[data-frame-index="10"]');
});
const [name] = await ui.read((s) => s.state.layers.map((layer) => layer.name));
await timed('joint', () => ui.placeJoint(name, [150, 200]));
await timed('spread', () => ui.button('spread-3'));
await timed('in-betweens', () => ui.button('inbetween-all'));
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
console.log(`${ui.total()} actions in total`);
await page.screenshot({ path: output.replace(/\.json$/, '.png') });
if (ui.errors.length) console.log('Browser errors:', ui.errors);
await ui.person();
await ui.browser.close();
