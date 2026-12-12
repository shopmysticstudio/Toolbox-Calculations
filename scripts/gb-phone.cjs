const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://localhost:5173/');
  await page.waitForSelector('.canvas svg.drawing');
  await page.locator('.tree.project li', { hasText: 'Two-stage reducer' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'shots/gb-phone.png' });
  await page.getByRole('button', { name: 'End view' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'shots/gb-phone-end.png' });
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
})();
