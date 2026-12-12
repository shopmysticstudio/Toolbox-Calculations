// Dev helper: screenshots of the 2D flow tool. Usage: TBX_URL=... node scripts/flow-shots.cjs
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: +(process.env.DSF || 1) });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(process.env.TBX_URL || 'http://localhost:5173/');
  await page.locator('.tree.project li', { hasText: 'Wing section in a wind tunnel' }).click();
  await page.locator('.status', { hasText: 'simulated' }).waitFor();
  await page.locator('.tree.model li', { hasText: 'NACA 2412' }).click();
  await page.locator('.status', { hasText: /averaged|settled/ }).waitFor({ timeout: 120000 });
  await page.waitForTimeout(+(process.env.WAIT || 6000));
  await page.screenshot({ path: `${__dirname}/../shots/flow-wing.png` });
  for (const view of ['Pressure', 'Vorticity']) {
    await page.locator('.canvas-bar').getByRole('button', { name: view, exact: true }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${__dirname}/../shots/flow-${view.toLowerCase()}.png`, clip: { x: 237, y: 125, width: 903, height: 750 } });
  }
  console.log(await page.locator('.status').innerText());
  if (errors.length) console.log('ERRORS:\n' + errors.join('\n'));
  await browser.close();
})();
