// Dev helper: screenshots of the pipe network tool. Usage: TBX_URL=... node scripts/pipes-shots.cjs
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: +(process.env.DSF || 1) });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(process.env.TBX_URL || 'http://localhost:5173/');
  await page.locator('.tree.project li', { hasText: 'Header tank supply' }).click();
  await page.locator('.status', { hasText: 'Solved in' }).waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${__dirname}/../shots/pipes-network.png` });
  await page.locator('svg.drawing [data-id="pu1"]').click({ force: true });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${__dirname}/../shots/pipes-pump.png` });
  await page.locator('svg.drawing [data-id="p3"]').click({ force: true });
  await page.locator('.canvas-bar').getByRole('button', { name: 'Pressure', exact: true }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${__dirname}/../shots/pipes-pipe.png` });
  // the drafting sheet, as exported
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export drawing' }).click()]);
  const fs = require('fs');
  const svg = fs.readFileSync(await download.path(), 'utf8');
  const sheet = await browser.newPage({ viewport: { width: 1123, height: 794 }, deviceScaleFactor: +(process.env.DSF || 1) });
  await sheet.setContent(`<body style="margin:0">${svg.replace(/^<\?xml[^>]*>/, '')}</body>`);
  await sheet.waitForTimeout(300);
  await sheet.screenshot({ path: `${__dirname}/../shots/pipes-sheet.png` });
  if (errors.length) console.log('ERRORS:\n' + errors.join('\n'));
  await browser.close();
})();
