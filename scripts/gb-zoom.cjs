const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 3 });
  await page.goto('http://localhost:5173/');
  await page.locator('.tree.project li', { hasText: 'Two-stage reducer' }).click();
  await page.getByRole('button', { name: 'End view' }).click();
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.screenshot({ path: 'shots/gb-mesh1.png', clip: { x: 380, y: 440, width: 90, height: 120 } });
  await page.screenshot({ path: 'shots/gb-mesh2.png', clip: { x: 590, y: 380, width: 110, height: 240 } });
  await browser.close();
})();
