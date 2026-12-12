// End-to-end check of the 2D flow tool: run the example, build a study from nothing with every
// kind of shape, bring shapes in from files, and exercise the editing and the exports.
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { unzipSync, strFromU8 } = require('../app/node_modules/fflate');

/** NACA four-digit outline in Selig order, written here independently of the app. */
function naca(code, n = 40) {
  const m = +code[0] / 100, p = +code[1] / 10, t = +code.slice(2) / 100;
  const yt = (x) => 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const yc = (x) => (m === 0 ? 0 : x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / (1 - p) ** 2) * (1 - 2 * p + 2 * p * x - x * x));
  const xs = Array.from({ length: n + 1 }, (_, k) => 0.5 * (1 - Math.cos((Math.PI * k) / n)));
  return [...xs.slice().reverse().map((x) => [x, yc(x) + yt(x)]), ...xs.slice(1).map((x) => [x, yc(x) - yt(x)])];
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-flow-'));
  const file = (name, text) => { const f = path.join(tmp, name); fs.writeFileSync(f, text); return f; };
  const files = {
    dat: file('naca4412.dat', 'NACA 4412 test section\n' + naca('4412').map(([x, y]) => `  ${x.toFixed(6)}  ${y.toFixed(6)}`).join('\n') + '\n'),
    csv: file('wedge.csv', 'x,y\n0,0\n120,30\n120,-30\n'),
    svg: file('parts.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><g transform="translate(10 10)"><rect x="0" y="0" width="60" height="20"/><circle cx="130" cy="40" r="25"/></g><path d="M0 90 L40 90" fill="none"/></svg>'),
    dxf: file('bracket.dxf', ['0', 'SECTION', '2', 'ENTITIES',
      '0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1', '10', '0', '20', '0', '10', '80', '20', '0', '10', '80', '20', '40', '10', '0', '20', '40',
      '0', 'CIRCLE', '8', '0', '10', '150', '20', '20', '40', '18',
      '0', 'ENDSEC', '0', 'EOF'].join('\n')),
    bad: file('nothing.txt', 'this is not a shape\n'),
  };

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(process.env.TBX_URL || 'http://localhost:5173/');
  await page.waitForSelector('.tree.project');
  const log = (k, v) => console.log(k.padEnd(52), v);
  let failed = 0;
  const expect = (what, ok, detail = '') => { if (!ok) failed++; log(`${ok ? 'ok  ' : 'FAIL'} ${what}`, detail); };
  const kv = async (label, nth = 0) => page.locator('.kv span', { hasText: new RegExp(`^${label}$`) }).nth(nth).locator('xpath=following-sibling::span[1]').innerText();
  const num = (text) => parseFloat(text.replace('−', '-'));
  const setField = async (label, value) => { const el = page.getByLabel(label, { exact: true }); await el.fill(String(value)); await el.press('Enter'); };
  const tool = (name) => page.locator('.ribbon').getByRole('button', { name, exact: true }).click();
  const status = async () => (await page.locator('.status').innerText()).replace(/\s+/g, ' ');
  const tree = async () => (await page.locator('.tree.model li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  const pick = (name) => page.locator('.tree.model li', { hasText: new RegExp(`^${name}`) }).first().click();
  const toast = async () => (await page.locator('.notice').last().innerText().catch(() => '')).replace(/\s+/g, ' ');
  /** Screen position of a point in the tunnel, metres from the inlet and above the floor. */
  const at = async (x, y, length = 2, height = 1) => { const b = await page.locator('.f-tunnel').first().boundingBox(); return [b.x + (x / length) * b.width, b.y + (1 - y / height) * b.height]; };
  const click = async (x, y) => { const [px, py] = await at(x, y); await page.mouse.click(px, py); };
  const averaged = async (timeout = 180000) => { await page.waitForTimeout(400); await page.locator('.status', { hasText: /averaged|settled/ }).waitFor({ timeout }); await page.waitForTimeout(+(process.env.AVERAGE || 5000)); };
  const menu = async (item) => { await page.locator('.titlebar').getByRole('button', { name: 'File' }).click(); await page.getByRole('menuitem', { name: item }).click(); };
  const grab = async (act) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), act()]); return { name: d.suggestedFilename(), path: await d.path() }; };
  const bring = async (f) => { const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tool('Import')]); await chooser.setFiles(f); await page.waitForTimeout(250); };

  // ---- the worked example: a wing section ----
  await page.locator('.tree.project li', { hasText: 'Wing section in a wind tunnel' }).click();
  await page.locator('.status', { hasText: 'simulated' }).waitFor();
  await pick('NACA 2412');
  await averaged();
  const cl = num(await kv('Lift coefficient')), cd = num(await kv('Drag coefficient'));
  expect('example: wing lifts and drags', cl > 0.25 && cl < 0.8 && cd > 0.04 && cd < 0.2, `Cl ${cl}, Cd ${cd}`);
  const sim = await kv('Simulated at');
  expect('example: says which Reynolds number it ran at', num(sim.replace(/\s/g, '')) === 15000 && (await page.locator('.checks .msg').first().innerText()).includes('resolves'), `real ${await kv('Reynolds number')}, simulated ${sim}`);
  const tcl = num(await kv('Lift coefficient', 1)), tcd = num(await kv('Drag coefficient', 1));
  // thin-airfoil theory for a 2412 at 6°: 2π(6° + 2.08°) = 0.89; measured drag at this Reynolds number is near 0.010
  expect('example: airfoil theory at the real Reynolds number', tcl > 0.85 && tcl < 1.05 && tcd > 0.006 && tcd < 0.016, `Cl ${tcl}, Cd ${tcd}, lift to drag ${await kv('Lift to drag')}`);
  for (const view of ['Pressure', 'Vorticity', 'Plain', 'Speed']) {
    await page.locator('.canvas-bar').getByRole('button', { name: view, exact: true }).click();
    await page.waitForTimeout(150);
  }
  expect('example: colour scale follows the view', (await page.locator('.legend').innerText()).startsWith('Speed'), (await page.locator('.legend').innerText()).replace(/\s+/g, ' '));

  // ---- a new study: a cylinder ----
  await page.getByRole('button', { name: 'Add to project' }).click();
  await page.getByRole('menuitem', { name: 'New 2D flow' }).click();
  await page.waitForSelector('.canvas-empty');
  log('blank study', (await page.locator('.canvas-empty').innerText()).slice(0, 70));
  await tool('Circle'); await click(0.5, 0.5);
  expect('circle placed and selected', (await tree()).some((t) => t.startsWith('Cylinder')) && (await page.locator('.f-shape.sel').count()) === 1, (await tree()).join(' | '));
  await averaged();
  await page.locator('.kv span', { hasText: /^Strouhal number$/ }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(6000);
  const ccd = num(await kv('Drag coefficient')), ccl = num(await kv('Lift coefficient')), st = num(await kv('Strouhal number'));
  // two-dimensional simulations of a cylinder near Reynolds 1500 give a drag coefficient of about 1.5
  // (more than the 1.0 measured, where the wake is three-dimensional); filling 16 % of the tunnel raises it further
  expect('cylinder: drag, no mean lift, sheds vortices', ccd > 1.2 && ccd < 1.9 && Math.abs(ccl) < 0.2 && st > 0.19 && st < 0.27, `Cd ${ccd}, Cl ${await kv('Lift coefficient')}, Strouhal ${st}, ${await kv('Vortex shedding').catch(() => 'no shedding')}`);
  await page.screenshot({ path: 'shots/flow-cylinder.png' });

  // sizes, undo and redo
  await setField('Height', 0.08);
  expect('two sizes make an ellipse', (await page.locator('.side.right .phead').first().innerText()).includes('Ellipse'), (await page.locator('.side.right .phead').first().innerText()).replace(/\s+/g, ' '));
  await page.keyboard.press('Escape');
  await page.locator('.canvas').click({ position: { x: 20, y: 300 } });
  await page.keyboard.press('Control+z');
  await pick('Cylinder');
  expect('undo brings the circle back', (await page.locator('.side.right .phead').first().innerText()).includes('Circle'));

  // ---- rectangle, airfoil ----
  await tool('Rectangle'); await click(1.2, 0.25);
  await setField('Width', 0.02); await setField('Height', 0.2);
  await tool('Airfoil'); await click(1.2, 0.75);
  await setField('NACA section', '0012'); await setField('Angle', 0);
  expect('three shapes in the tree', (await tree()).length === 4, (await tree()).join(' | '));
  await setField('NACA section', '99');
  log('bad NACA number', await toast());
  expect('a bad NACA number is refused', (await page.getByLabel('NACA section', { exact: true }).inputValue()) === '0012');

  // ---- move and turn with the pointer ----
  await pick('Block');
  const before = num(await page.getByLabel('From the inlet', { exact: true }).inputValue());
  let [px, py] = await at(1.2, 0.25);
  await page.mouse.move(px, py); await page.mouse.down(); await page.mouse.move(px + 40, py - 10, { steps: 5 }); await page.mouse.up();
  const after = num(await page.getByLabel('From the inlet', { exact: true }).inputValue());
  expect('dragging moves a shape', after > before + 0.05, `${before} m to ${after} m from the inlet`);
  const handle = page.locator('.f-handles .turn');
  const hb = await handle.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down(); await page.mouse.move(hb.x + hb.width / 2 - 10, hb.y - 40, { steps: 6 }); await page.mouse.up();
  const turned = num(await page.getByLabel('Angle', { exact: true }).inputValue());
  expect('the round handle turns it', Math.abs(turned) > 5, `${turned}°`);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  expect('undo puts it back', num(await page.getByLabel('From the inlet', { exact: true }).inputValue()) === before && num(await page.getByLabel('Angle', { exact: true }).inputValue()) === 0);

  // ---- sliders for the angle and the stream speed ----
  await pick('NACA 0012');
  const field = async (label) => num(await page.getByLabel(label, { exact: true }).inputValue());
  await page.getByLabel('Angle slider').focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  expect('the angle slider turns the shape', (await field('Angle')) === 2, `${await field('Angle')}°`);
  const speed0 = await field('Stream speed');
  await page.getByLabel('Stream speed slider').focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
  expect('the speed slider changes the stream', (await field('Stream speed')) > speed0 * 1.2, `${speed0} to ${await field('Stream speed')} m/s`);
  await setField('Stream speed', 150);
  const fastNote = await page.locator('.msg', { hasText: 'Mach' }).first().innerText().catch(() => '');
  expect('a stream fast enough to compress the fluid is flagged', /Mach 0\.4/.test(fastNote), fastNote.slice(0, 60));
  await setField('Stream speed', speed0); await setField('Angle', 0);
  expect('and not a slow one', (await page.locator('.msg', { hasText: 'Mach' }).count()) === 0);

  // ---- angle sweep: two runs on the coarsest grid ----
  await page.locator('.tree.model li.head').click();
  await page.getByLabel('Detail', { exact: true }).selectOption('ultra');
  await page.locator('.msg.bad', { hasText: 'needs a graphics card' }).waitFor({ timeout: 20000 }).catch(() => {});
  expect('Ultra detail is refused without a graphics card', (await page.locator('.msg.bad', { hasText: 'needs a graphics card' }).count()) === 1, await status());
  await page.getByLabel('Detail', { exact: true }).selectOption('draft');
  await pick('NACA 0012');
  await setField('Sweep in steps of', 0);
  expect('a sweep with no step cannot be run', await page.getByRole('button', { name: /Run the sweep/ }).isDisabled());
  await setField('Sweep from', 0); await setField('Sweep to', 6); await setField('Sweep in steps of', 6);
  await page.getByRole('button', { name: 'Run the sweep, 2 runs' }).click();
  await page.getByRole('button', { name: 'Stop the sweep' }).waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: /Run the sweep/ }).waitFor({ timeout: 300000 });
  const swept = await kv('Most lift').catch(() => '');
  expect('an angle sweep plots lift against angle', /at 6°/.test(swept) && (await page.locator('svg[aria-label="Simulated lift coefficient against angle"] .dot').count()) === 2, `most lift ${swept}`);
  expect('and leaves the shape at its angle', (await field('Angle')) === 0);
  const sweepCsv = await grab(() => page.getByRole('button', { name: 'Export (CSV)' }).click());
  const sweepRows = fs.readFileSync(sweepCsv.path, 'utf8').trim().split(/\r?\n/);
  expect('sweep export (CSV)', sweepRows.length === 3 && /Theory lift coefficient/.test(sweepRows[0]), `${sweepCsv.name}: ${sweepRows[1]}`);
  await page.locator('.tree.model li.head').click();
  await page.getByLabel('Detail', { exact: true }).selectOption('normal');

  // ---- draw an outline: corner by corner, then in one stroke ----
  await tool('Draw');
  for (const [x, y] of [[0.9, 0.45], [1.1, 0.5], [0.9, 0.55]]) await click(x, y);
  await page.keyboard.press('Enter');
  expect('corner-by-corner outline', (await tree()).some((t) => t.startsWith('Outline')), (await tree()).join(' | '));
  await tool('Draw');
  [px, py] = await at(1.5, 0.5);
  const b = await page.locator('.f-tunnel').first().boundingBox(), r = 0.06 * b.height;
  await page.mouse.move(px + r, py); await page.mouse.down();
  for (let k = 1; k <= 40; k++) await page.mouse.move(px + r * Math.cos((k / 40) * 2 * Math.PI) * 1.6, py + r * Math.sin((k / 40) * 2 * Math.PI));
  await page.mouse.up();
  expect('one-stroke outline', (await tree()).filter((t) => t.startsWith('Outline')).length === 2, (await tree()).join(' | '));
  await tool('Draw');
  await click(0.3, 0.9); await click(0.4, 0.9); await click(0.3, 0.8); await click(0.4, 0.8); await click(0.3, 0.9);
  await page.keyboard.press('Enter');
  log('outline that crosses itself', await toast());
  expect('an outline that crosses itself is refused', (await tree()).filter((t) => t.startsWith('Outline')).length === 2);
  await page.keyboard.press('Escape');
  await averaged();
  await pick('NACA 0012');
  const scl = num(await kv('Lift coefficient'));
  log('five shapes together', `${await status()}; NACA 0012 at 0° behind the others: Cl ${scl}`);
  await page.screenshot({ path: 'shots/flow-built.png' });

  // ---- shapes from files ----
  await page.getByRole('button', { name: 'Add to project' }).click();
  await page.getByRole('menuitem', { name: 'New 2D flow' }).click();
  await page.waitForSelector('.canvas-empty');
  await bring(files.dat);
  log('airfoil file', await toast());
  expect('airfoil .dat comes in as a wing section', (await tree()).some((t) => /4412/.test(t)) && (await page.locator('.side.right .phead').first().innerText()).includes('Airfoil'), (await tree()).join(' | '));
  await page.locator('.side.right .phead', { hasText: 'Airfoil theory' }).waitFor({ timeout: 20000 });
  await setField('Angle', 4);
  await page.waitForTimeout(600);
  const icl = num(await kv('Lift coefficient', 1));
  // thin-airfoil theory for a 4412 at 4°: 2π(4° + 4.15°) = 0.89; measured about 0.85 to 0.9
  expect('imported 4412: theory lift at 4°', icl > 0.8 && icl < 1.0, `Cl ${icl}, thickness ${await kv('Thickness')}`);
  await bring(files.csv);
  log('points file', await toast());
  await bring(files.svg);
  log('SVG file', await toast());
  await bring(files.dxf);
  log('DXF file', await toast());
  const all = await tree();
  expect('points, SVG and DXF shapes come in', all.length === 1 + 1 + 1 + 2 + 2 && all.includes('wedge'), all.join(' | '));
  await bring(files.bad);
  log('file with no shape', await toast());
  expect('a file with no shape adds nothing', (await tree()).length === all.length);
  await page.screenshot({ path: 'shots/flow-imported.png' });
  for (let k = 0; k < 2; k++) await page.keyboard.press('Control+z');
  expect('undo takes imports away one file at a time', (await tree()).length === 3, (await tree()).join(' | '));

  // ---- run controls ----
  await averaged();
  await page.locator('.canvas-bar').getByRole('button', { name: 'Pause' }).click();
  await page.waitForTimeout(500);
  const held = await status();
  await page.waitForTimeout(1000);
  expect('pause holds the flow', (await status()) === held && held.includes('Paused'), held);
  await page.locator('.canvas-bar').getByRole('button', { name: 'Run' }).click();
  await page.waitForTimeout(700);
  expect('run carries on', (await status()) !== held, await status());
  await page.locator('.canvas-bar').getByRole('button', { name: 'Restart' }).click();
  await page.locator('.status', { hasText: 'settling' }).waitFor({ timeout: 10000 });
  expect('restart starts the stream again', true, await status());
  await averaged();

  // ---- units ----
  await pick('NACA 4412');
  const liftN = num(await kv('Lift per metre of span'));
  await page.getByRole('button', { name: 'in, lbf' }).click();
  const imp = `${await kv('Lift per metre of span').catch(() => kv('Lift per foot of span'))}; ${await status()}`;
  expect('imperial units shown', /lbf/.test(imp) && /ft\/s|mph/.test(imp), imp);
  await page.getByRole('button', { name: 'mm, N' }).click();
  log('lift in newtons', liftN);

  // ---- exports ----
  const sheet = await grab(() => page.getByRole('button', { name: 'Export drawing' }).click());
  const svg = fs.readFileSync(sheet.path, 'utf8');
  expect('drawing sheet (SVG)', svg.includes('Forces from the simulation') && svg.includes('Airfoil theory') && svg.includes('<image') && svg.includes('Simulated at'), `${sheet.name}, ${(svg.length / 1024).toFixed(0)} kB`);
  fs.copyFileSync(sheet.path, 'shots/flow-sheet.svg');
  const png = await grab(() => menu('Export drawing sheet (PNG)'));
  expect('drawing sheet (PNG)', fs.statSync(png.path).size > 50000, `${png.name}, ${(fs.statSync(png.path).size / 1024).toFixed(0)} kB`);
  fs.copyFileSync(png.path, 'shots/flow-sheet.png');
  const pic = await grab(() => menu('Export picture of the flow (PNG)'));
  expect('picture of the flow', fs.statSync(pic.path).size > 50000, `${pic.name}, ${(fs.statSync(pic.path).size / 1024).toFixed(0)} kB`);
  fs.copyFileSync(pic.path, 'shots/flow-picture.png');
  const table = await grab(() => menu('Export forces over time (CSV)'));
  const rows = fs.readFileSync(table.path, 'utf8').replace(/^﻿/, '').split('\r\n\r\n').map((t) => t.split('\r\n'));
  expect('forces over time (CSV)', rows.length === 2 && rows[0].length === 3 && rows[1].length > 50 && rows[1][0].includes('NACA 4412 test section lift coefficient'), `${table.name}: ${rows[0].length - 1} shapes, ${rows[1].length - 1} moments in time`);
  await page.evaluate(() => { window.print = () => { window.__printed = [...document.querySelectorAll('.print-root h2')].map((h) => h.textContent).join(', '); }; });
  await page.getByRole('button', { name: 'Report' }).click();
  await page.waitForFunction(() => window.__printed, null, { timeout: 20000 });
  const printed = await page.evaluate(() => window.__printed);
  expect('report', printed.includes('Forces from the simulation') && printed.includes('Airfoil theory'), printed);
  const video = await grab(() => menu('Export video of the flow (WebM)'));
  expect('video of the flow', fs.statSync(video.path).size > 100000, `${video.name}, ${(fs.statSync(video.path).size / 1024).toFixed(0)} kB`);
  fs.copyFileSync(video.path, 'shots/flow-video.webm');

  // ---- delete, and persistence across a reload ----
  await pick('wedge'); await page.keyboard.press('Delete');
  expect('delete removes a shape', (await tree()).length === 2, (await tree()).join(' | '));
  await page.keyboard.press('Control+z');
  const kept = (await tree()).join(' | ').replace(/ Cd [\d.–-]+/g, '');
  await page.waitForTimeout(600);
  await page.reload();
  await page.locator('.status', { hasText: 'simulated' }).waitFor({ timeout: 30000 });
  const back = (await tree()).join(' | ').replace(/ Cd [\d.–-]+/g, '');
  expect('reload keeps the study and runs it again', back === kept, back);

  // ---- the project export draws the study without it being open ----
  await page.locator('.tree.project li', { hasText: 'Handrail beam' }).click();
  await page.locator('.titlebar').getByRole('button', { name: 'Project', exact: true }).click();
  const zip = await grab(() => page.getByRole('menuitem', { name: 'Export project as zip' }).click());
  const z = unzipSync(new Uint8Array(fs.readFileSync(zip.path)));
  const sheets = Object.keys(z).filter((k) => /flow|wing/i.test(k) && k.endsWith('.svg'));
  const drawn = sheets.map((k) => strFromU8(z[k]));
  expect('project zip draws the flow studies without opening them', sheets.length >= 2 && drawn.every((t) => t.includes('<image') && t.includes('Forces from the simulation')), `${zip.name}: ${Object.keys(z).length} files; ${sheets.join(', ')}`);
  if (drawn[0]) fs.writeFileSync('shots/flow-zip-sheet.svg', drawn[0]);

  console.log(errors.length ? 'CONSOLE ERRORS:\n' + errors.join('\n') : 'no console errors');
  console.log(failed ? `${failed} FAILED` : 'all passed');
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
