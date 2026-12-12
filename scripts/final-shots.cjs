// Screenshots of the three tools for the README or a quick look. Needs the dev server running.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.goto((process.env.TBX_URL || 'http://localhost:5173/'));
  await page.waitForSelector('.canvas svg.drawing');
  await page.screenshot({ path: 'shots/final-beam.png' });
  await page.locator('.tree.project li', { hasText: 'Actuator push rod' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'shots/final-rod.png' });
  await page.locator('.tree.project li', { hasText: 'Two-stage reducer' }).click();
  await page.waitForTimeout(300);
  await page.locator('.tree.model li', { hasText: 'gear z54' }).click();
  await page.screenshot({ path: 'shots/final-gearbox.png' });
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.waitForSelector('.view3d canvas');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'shots/final-gearbox-3d.png' });
  const sheet = await browser.newPage({ viewport: { width: 1123, height: 794 }, deviceScaleFactor: 2 });
  await sheet.goto('file://' + process.cwd() + '/shots/gb-sheet.svg');
  await sheet.waitForTimeout(300);
  await sheet.screenshot({ path: 'shots/final-gearbox-sheet.png' });
  await browser.close();
})();
