// Dev helper: screenshot the running app. Usage: node scripts-shot.cjs <name> [width height] [dsf]
const { chromium } = require('playwright');
(async () => {
  const [name = 'app', w = '1440', h = '900', dsf = '1'] = process.argv.slice(2);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +dsf });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto((process.env.TBX_URL || 'http://localhost:5173/'));
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${__dirname}/../shots/${name}.png` });
  if (errors.length) console.log('ERRORS:\n' + errors.join('\n'));
  await browser.close();
})();
