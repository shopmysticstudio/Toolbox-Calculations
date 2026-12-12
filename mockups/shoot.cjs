// Renders each style draft: desktop gearbox screen + phone beam screen, then a combined sheet.
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');

const dir = __dirname;
const out = path.join(dir, 'out');
fs.mkdirSync(out, { recursive: true });
const styles = process.argv.slice(2).length ? process.argv.slice(2) : ['drafting', 'cad', 'utility'];
const names = { drafting: '1 · Drafting-table instrument', cad: '2 · Dark CAD workstation', utility: '3 · Clean modern utility' };

(async () => {
const browser = await chromium.launch();
for (const s of styles) {
  const url = pathToFileURL(path.join(dir, `${s}.html`)).href;
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await desk.goto(`${url}?screen=gearbox`);
  await desk.waitForTimeout(300);
  await desk.screenshot({ path: path.join(out, `${s}-desktop.png`) });
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await phone.goto(`${url}?screen=beam`);
  await phone.waitForTimeout(300);
  await phone.screenshot({ path: path.join(out, `${s}-phone.png`) });

  const sheet = await browser.newPage({ viewport: { width: 1900, height: 980 }, deviceScaleFactor: 1 });
  const sheetFile = path.join(out, `${s}-sheet.html`);
  fs.writeFileSync(sheetFile, `<body style="margin:0;background:#8a8d91;font:600 20px system-ui;color:#fff;padding:22px 30px 30px">
    <div style="margin-bottom:14px">${names[s]}</div>
    <div style="display:flex;gap:30px;align-items:flex-start">
      <img src="${s}-desktop.png" style="width:1400px;box-shadow:0 6px 30px rgba(0,0,0,.35)">
      <img src="${s}-phone.png" style="width:410px;border-radius:26px;box-shadow:0 6px 30px rgba(0,0,0,.35)">
    </div></body>`);
  await sheet.goto(pathToFileURL(sheetFile).href);
  await sheet.waitForTimeout(200);
  await sheet.screenshot({ path: path.join(out, `${s}-sheet.png`) });
  await Promise.all([desk.close(), phone.close(), sheet.close()]);
  console.log('rendered', s);
}
await browser.close();
})();
