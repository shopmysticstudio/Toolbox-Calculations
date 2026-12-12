const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto((process.env.TBX_URL || 'http://localhost:5173/'));
  await page.locator('.tree.project li', { hasText: 'Two-stage reducer' }).click();
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.waitForSelector('.view3d canvas', { timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.screenshot({ path: 'shots/gb-3d.png' });
  // orbit and zoom
  await page.mouse.move(700, 500); await page.mouse.down(); await page.mouse.move(520, 430, { steps: 8 }); await page.mouse.up();
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'shots/gb-3d-close.png' });
  // helical pair in 3D
  await page.getByRole('button', { name: 'Section' }).click();
  for (const [g, v] of [['gear z18', '20'], ['gear z54', '-20']]) { await page.locator('.tree.model li', { hasText: g }).click(); await page.getByLabel('Helix angle').fill(v); await page.getByLabel('Helix angle').press('Enter'); }
  await page.getByRole('button', { name: 'Re-space shafts to mesh' }).click();
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'shots/gb-3d-helical.png' });
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), (async () => { await page.locator('.titlebar').getByRole('button', { name: 'File', exact: true }).click(); await page.getByRole('menuitem', { name: 'Export 3D image (PNG)' }).click(); })()]);
  await d.saveAs('shots/gb-3d-export.png');
  console.log('3D image', d.suggestedFilename(), fs.statSync('shots/gb-3d-export.png').size, 'bytes');
  console.log(errors.length ? 'CONSOLE ERRORS:\n' + errors.join('\n') : 'no console errors');
  await browser.close();
})().catch((e) => { console.error(String(e).slice(0, 1200)); process.exit(1); });
