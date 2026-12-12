// End-to-end check of the gearbox designer against the running dev server.
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto((process.env.TBX_URL || 'http://localhost:5173/'));
  await page.locator('.tree.project li', { hasText: 'Two-stage reducer' }).click();
  await page.waitForSelector('.canvas svg [data-id]');
  const log = (k, v) => console.log(k.padEnd(44), v);
  const parts = async () => (await page.locator('.phead', { hasText: 'Model' }).first().innerText()).replace(/\s+/g, ' ');
  const status = async () => (await page.locator('.status').innerText()).replace(/\s+/g, ' ');
  const box = async (id) => page.locator(`.canvas [data-id="${id}"]`).boundingBox();
  const centre = async (id) => { const b = await box(id); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const drag = async (from, dx, dy) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 }); await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 }); await page.mouse.up(); };
  const kv = async (label) => (await page.locator('.kv span', { hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::span[1]').innerText());
  log('start', `${await parts()} | ${await status()}`);

  // 1. drag the intermediate shaft out of mesh, then back: it snaps to the centre distance
  const mid = await box('mid');
  const grip = { x: mid.x + mid.width * 0.42, y: mid.y + mid.height / 2 };
  await drag(grip, 0, 40);
  log('shaft dragged 40 px down', await status());
  log('  message', await page.locator('.canvas-msg').first().innerText().catch(() => 'none'));
  const mid2 = await box('mid');
  await drag({ x: mid2.x + mid2.width * 0.42, y: mid2.y + mid2.height / 2 }, 0, -36);
  log('dragged back to within 4 px', `axis ${await page.getByLabel('Axis position').inputValue()} mm | ${await status()}`);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  log('after two undos', `axis ${await page.getByLabel('Axis position').inputValue()} mm`);

  // 2. slide a gear along its shaft out of mesh and back (snaps to the mate's face)
  const g2 = await centre('g2');
  await drag({ x: g2.x, y: g2.y + 60 }, 70, 0);
  log('z54 slid 70 px along the shaft', await status());
  const g2b = await centre('g2');
  await drag({ x: g2b.x, y: g2b.y + 60 }, -66, 0);
  log('slid back to within 4 px', `position ${await page.getByLabel('Position on shaft').inputValue()} mm | ${await status()}`);

  // 3. a third stage: new shaft below, a gear sized to mesh, two bearings
  await page.getByRole('button', { name: 'Fit' }).click();
  const out = await centre('out');
  const g4 = await centre('g4');
  await page.getByRole('button', { name: 'Shaft', exact: true }).click();
  await page.mouse.click(out.x, out.y + 215);
  log('added a shaft', await parts());
  const newShaft = await page.locator('.canvas .d-selected [data-id]').getAttribute('data-id');
  await page.getByRole('button', { name: 'Spur gear' }).click();
  await page.mouse.click(g4.x, out.y + 215);
  const title = await page.locator('.side.right .phead .title').first().innerText();
  log('added a gear next to z64', `${title}: teeth ${await page.getByLabel('Teeth').inputValue()}, module ${await page.getByLabel('Module').inputValue()}`);
  log('  mesh before snapping the shaft', await kv('Mesh').catch(async () => 'meshes with ' + await kv('Meshes with')));
  const ns = await box(newShaft);
  await drag({ x: ns.x + 20, y: ns.y + ns.height / 2 }, 0, 5);
  await page.locator(`.canvas [data-id="${newShaft}"]`).click({ position: { x: 20, y: 5 } });
  log('  shaft nudged: axis snaps to', `${await page.getByLabel('Axis position').inputValue()} mm`);
  for (const f of [0.08, 0.92]) { await page.getByRole('button', { name: 'Ball brg' }).click(); const b = await box(newShaft); await page.mouse.click(b.x + b.width * f, b.y + b.height / 2); }
  log('added two ball bearings', `${await parts()} | size ${await page.getByLabel('Bearing size').inputValue()}`);
  await page.keyboard.press('Escape');
  await page.locator('.canvas svg.drawing').click({ position: { x: 30, y: 300 } });
  await page.getByLabel('Output shaft').selectOption({ label: 'Shaft 4' });
  log('output moved to the new shaft', await status());
  await page.screenshot({ path: 'shots/gb-three-stage.png' });

  // 4. a tooth count that no longer fits is reported
  await page.locator('.tree.model li', { hasText: 'gear z18' }).first().click();
  await page.getByLabel('Teeth').fill('19'); await page.getByLabel('Teeth').press('Enter');
  log('z18 changed to 19 teeth', await page.locator('.canvas-msg').first().innerText().catch(() => 'no message'));
  await page.keyboard.press('Control+z');
  log('undo', await status());

  // 5. helical pair: axial load needs a bearing that can take it (ball bearings can)
  await page.locator('.tree.model li', { hasText: 'gear z18' }).first().click();
  await page.getByLabel('Helix angle').fill('15'); await page.getByLabel('Helix angle').press('Enter');
  log('only one gear made helical', await page.locator('.canvas-msg').first().innerText().catch(() => 'no message'));
  await page.locator('.tree.model li', { hasText: 'gear z54' }).click();
  await page.getByLabel('Helix angle').fill('-15'); await page.getByLabel('Helix angle').press('Enter');
  log('both helical, wider centre distance', await page.locator('.canvas-msg').first().innerText().catch(() => 'no message'));
  await page.getByRole('button', { name: 'Re-space shafts to mesh' }).click();
  log('after re-spacing', await status());
  await page.locator('.tree.model li', { hasText: 'Input shaft' }).click();
  log('  input shaft axial force', await kv('Axial force'));
  await page.locator('.tree.model li', { hasText: 'Intermediate shaft' }).click();
  log('  intermediate axis', `${await page.getByLabel('Axis position').inputValue()} mm`);
  await page.screenshot({ path: 'shots/gb-helical.png' });
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  log('three undos', await status());

  // 6. zoom, pan, fit
  const scale = () => page.locator('.canvas-bar.right .num').innerText();
  const s0 = await scale();
  await page.mouse.move(700, 500); await page.mouse.wheel(0, -400);
  const s1 = await scale();
  await page.getByRole('button', { name: 'Fit' }).click();
  log('scale: fit, after wheel, after Fit', `${s0} | ${s1} | ${await scale()}`);

  // 7. exports
  const grab = async (trigger, file) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), trigger()]); await d.saveAs(`shots/${file}`); return `${d.suggestedFilename()} ${fs.statSync(`shots/${file}`).size} bytes`; };
  const fileMenu = async (item) => { await page.locator('.titlebar').getByRole('button', { name: 'File', exact: true }).click(); await page.getByRole('menuitem', { name: item }).click(); };
  log('section sheet', await grab(() => page.getByRole('button', { name: 'Export drawing' }).click(), 'gb-sheet.svg'));
  log('parts list', await grab(() => fileMenu('Export parts list (CSV)'), 'gb-parts.csv'));
  console.log(fs.readFileSync('shots/gb-parts.csv', 'utf8').split('\r\n').slice(0, 4).map((l) => '    ' + l.slice(0, 150)).join('\n'));
  await page.getByRole('button', { name: 'End view' }).click();
  log('end view sheet', await grab(() => page.getByRole('button', { name: 'Export drawing' }).click(), 'gb-end-sheet.svg'));
  log('animation', await grab(() => fileMenu('Export animation (WebM)'), 'gb-animation.webm'));
  for (const f of ['gb-sheet', 'gb-end-sheet']) {
    const sheet = await ctx.newPage();
    await sheet.setViewportSize({ width: 1123, height: 794 });
    await sheet.goto('file://' + process.cwd() + `/shots/${f}.svg`);
    await sheet.waitForTimeout(300);
    await sheet.screenshot({ path: `shots/${f}.png` });
    await sheet.close();
  }

  // 8. report
  await page.evaluate(() => { window.print = () => { window.__printed = [...document.querySelectorAll('.print-root h2')].map((h) => h.textContent).join(', '); }; });
  await page.getByRole('button', { name: 'Report' }).click();
  log('report sections', await page.evaluate(() => window.__printed));
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: 'shots/gb-report.pdf', format: 'A4' });
  await page.emulateMedia({ media: 'screen' });

  // 9. survives a reload
  await page.waitForTimeout(600);
  log('before reload', `${await parts()} | ${await status()}`);
  await page.reload(); await page.waitForSelector('.canvas svg.drawing');
  log('after reload', `${await parts()} | ${await status()}`);
  if (!(await status()).includes('All checks pass')) log('  PROBLEM', await page.locator('.canvas-msg').first().innerText().catch(() => 'no message'));
  console.log(errors.length ? 'CONSOLE ERRORS:\n' + errors.join('\n') : 'no console errors');
  await browser.close();
})().catch((e) => { console.error(String(e).slice(0, 1500)); process.exit(1); });
