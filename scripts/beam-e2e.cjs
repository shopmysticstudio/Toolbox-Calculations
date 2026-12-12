// End-to-end check of the beam tool against the running dev server.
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
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload();
  await page.waitForSelector('.canvas svg');
  const items = async () => (await page.locator('.phead', { hasText: 'Model' }).first().innerText()).replace(/\s+/g, ' ');
  const log = (k, v) => console.log(k.padEnd(34), v);
  log('start', await items());

  // 1. place a point load with the ribbon tool
  await page.getByRole('button', { name: 'Point load' }).click();
  const box = await page.locator('.canvas svg').boundingBox();
  await page.mouse.click(box.x + box.width * 0.3, box.y + 130);
  log('after adding a point load', await items());
  log('inspector shows', await page.locator('.side.right .phead .title').first().innerText());

  // 2. edit its force by typing with a unit
  const force = page.getByLabel('Force');
  await force.fill('2 kN'); await force.press('Enter');
  log('force field after "2 kN"', await force.inputValue());

  // 3. drag the roller support from 2000 to the right end
  const roller = page.locator('.tree.model li', { hasText: 'Roller support' });
  await roller.click();
  const sx = (x) => box.x + 64 + (x / 2.4) * (box.width - 64 - 40);
  await page.mouse.move(sx(2.0), box.y + 135); await page.mouse.down();
  await page.mouse.move(sx(2.2), box.y + 135, { steps: 5 }); await page.mouse.move(sx(2.4), box.y + 135, { steps: 5 }); await page.mouse.up();
  log('roller position after drag', await page.getByLabel('Position').inputValue());

  // 4. undo twice brings the roller back and restores the force edit
  await page.keyboard.press('Control+z');
  log('roller after undo', await page.getByLabel('Position').inputValue());

  // 5. delete the selection with the keyboard
  await page.locator('.tree.model li', { hasText: 'Point load' }).last().click();
  await page.keyboard.press('Delete');
  log('after delete', await items());

  // 6. remove all supports -> clear error message
  for (const name of ['Pin support', 'Roller support']) { await page.locator('.tree.model li', { hasText: name }).click(); await page.keyboard.press('Delete'); }
  log('no supports message', await page.locator('.canvas-msg').innerText());
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');

  // 7. imperial units
  await page.getByRole('button', { name: 'in, lbf' }).click();
  await page.locator('.tree.model li.head').first().click();
  log('length in imperial', await page.getByLabel('Length').inputValue());
  await page.screenshot({ path: 'shots/beam-imperial.png' });
  await page.getByRole('button', { name: 'mm, N' }).click();

  // 8. export the drafting sheet
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export drawing' }).click()]);
  await download.saveAs('shots/beam-sheet.svg');
  log('exported', `${download.suggestedFilename()} ${fs.statSync('shots/beam-sheet.svg').size} bytes`);
  const sheet = await ctx.newPage();
  await sheet.setViewportSize({ width: 1123, height: 794 });
  await sheet.goto('file://' + process.cwd() + '/shots/beam-sheet.svg');
  await sheet.waitForTimeout(300);
  await sheet.screenshot({ path: 'shots/beam-sheet.png' });

  await page.screenshot({ path: 'shots/beam-final.png' });
  console.log(errors.length ? 'CONSOLE ERRORS:\n' + errors.join('\n') : 'no console errors');
  await browser.close();
})();
