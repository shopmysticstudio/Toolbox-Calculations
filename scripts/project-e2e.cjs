// End-to-end check of projects: folders, notes, versions with rewind, persistence, exports.
const { chromium } = require('playwright');
const fs = require('fs');
const { unzipSync, strFromU8 } = require('../app/node_modules/fflate');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto((process.env.TBX_URL || 'http://localhost:5173/'));
  await page.waitForSelector('.canvas svg');
  const log = (k, v) => console.log(k.padEnd(40), v);
  const tree = async () => (await page.locator('.tree.project li').allInnerTexts()).map((t) => t.replace(/\s*⋯\s*/, '').trim()).join(' | ');
  const menu = async (rowText, item) => {
    const row = page.locator('.tree.project li', { hasText: rowText }).first();
    await row.hover(); await row.locator('.row-more').click();
    await page.getByRole('menuitem', { name: item, exact: true }).click();
  };
  log('start', await tree());

  // folder + move
  await page.getByRole('button', { name: 'Add to project' }).click();
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  await page.keyboard.type('Balcony'); await page.keyboard.press('Enter');
  await menu('Handrail', 'Move to Balcony');
  log('after folder + move', await tree());

  // new beam inside the folder, renamed
  await menu('Balcony', 'New beam');
  await menu('New beam', 'Rename');
  await page.keyboard.type('Floor joist'); await page.keyboard.press('Enter');
  log('after new beam + rename', await tree());
  log('title shows', (await page.locator('.titlebar .doc').innerText()).replace(/\s+/g, ' '));

  // back to the handrail: notes, version, edit, rewind
  await page.locator('.tree.project li', { hasText: 'Handrail' }).click();
  await page.getByRole('button', { name: 'Notes' }).click();
  await page.getByLabel('Notes').fill('Line load 0.74 kN/m from the occupancy table.\nPost spacing fixed by the slab edge.');
  await page.getByRole('button', { name: /^Versions/ }).click();
  await page.getByLabel('Version label').fill('As built'); await page.getByRole('button', { name: 'Save version' }).click();
  await page.getByRole('button', { name: 'Setup and diagrams' }).click();
  await page.locator('.tree.model li.head').first().click();
  const len = page.getByLabel('Length');
  log('length at version "As built"', await len.inputValue());
  await len.fill('3000'); await len.press('Enter');
  await page.getByRole('button', { name: 'Notes' }).click();
  await page.getByLabel('Notes').fill('changed my mind');
  log('length after edit', (await page.locator('.status').innerText()).split('\n')[0].replace(/\s+/g, ' '));
  await page.getByRole('button', { name: /^Versions/ }).click();
  await page.screenshot({ path: 'shots/versions.png' });
  await page.locator('.versions li', { hasText: 'As built' }).getByRole('button', { name: 'Rewind to this' }).click();
  log('versions after rewind', (await page.locator('.versions li b').allInnerTexts()).join(' | '));
  await page.getByRole('button', { name: 'Setup and diagrams' }).click();
  await page.locator('.tree.model li.head').first().click();
  log('length after rewind', await page.getByLabel('Length').inputValue());
  await page.getByRole('button', { name: 'Notes' }).click();
  log('notes after rewind', (await page.getByLabel('Notes').inputValue()).split('\n')[0]);
  await page.screenshot({ path: 'shots/notes.png' });

  // Ctrl+S
  await page.keyboard.press('Control+s');
  log('ctrl+s', await page.locator('.notice').innerText());

  // persistence across reload
  await page.waitForTimeout(600);
  await page.reload(); await page.waitForSelector('.canvas svg');
  log('after reload', await tree());
  log('versions kept', await page.getByRole('button', { name: /^Versions/ }).innerText());

  // exports
  const grab = async (trigger, file) => { const [d] = await Promise.all([page.waitForEvent('download'), trigger()]); await d.saveAs(`shots/${file}`); return d.suggestedFilename(); };
  const open = async (name) => { await page.locator('.titlebar').getByRole('button', { name, exact: true }).click(); };
  const zipName = await grab(async () => { await open('Project'); await page.getByRole('menuitem', { name: 'Export project as zip' }).click(); }, 'project.zip');
  const z = unzipSync(new Uint8Array(fs.readFileSync('shots/project.zip')));
  log('zip', zipName);
  for (const k of Object.keys(z).sort()) log('  ' + k, z[k].length + ' bytes');
  const notesFile = Object.keys(z).find((k) => k.endsWith('Handrail beam.notes.md') || /andrail.*notes\.md$/.test(k));
  log('notes file starts', notesFile ? strFromU8(z[notesFile]).split('\n').slice(0, 3).join(' / ') : 'MISSING');
  const projName = await grab(async () => { await open('Project'); await page.getByRole('menuitem', { name: /Save project file/ }).click(); }, 'project.tbxproj');
  const pj = JSON.parse(fs.readFileSync('shots/project.tbxproj', 'utf8'));
  log('project file', `${projName}: ${pj.items.length} items, ${pj.folders.length} folder, ${pj.items.map((i) => i.versions.length).join('+')} versions`);
  const folderZip = await grab(() => menu('Balcony', 'Export folder as zip'), 'folder.zip');
  log('folder zip', `${folderZip}: ${Object.keys(unzipSync(new Uint8Array(fs.readFileSync('shots/folder.zip')))).length} files`);

  // import the project file back: becomes a second project, then switch and delete
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), (async () => { await open('Project'); await page.getByRole('menuitem', { name: /Open project/ }).click(); })()]);
  await chooser.setFiles('shots/project.tbxproj');
  await page.waitForTimeout(500);
  log('after import, title', (await page.locator('.titlebar .doc').innerText()).replace(/\s+/g, ' '));
  await open('Project');
  log('project menu', (await page.locator('.pop [role=menuitem]').allInnerTexts()).join(' | ').replace(/\n/g, ' '));
  await page.getByRole('menuitem', { name: /Delete this project/ }).click();
  await page.screenshot({ path: 'shots/confirm.png' });
  await page.getByRole('button', { name: 'Delete project' }).click();
  await page.waitForTimeout(500);
  log('after deleting the import', (await page.locator('.titlebar .doc').innerText()).replace(/\s+/g, ' '));

  // delete an item with confirm
  await menu('Floor joist', 'Delete');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  log('after deleting the joist', await tree());

  // report
  await page.evaluate(() => { window.print = () => { window.__printed = document.querySelector('.print-root')?.innerText.slice(0, 200); }; });
  await page.getByRole('button', { name: 'Report' }).click();
  log('report begins', (await page.evaluate(() => window.__printed) || 'MISSING').replace(/\s+/g, ' ').slice(0, 150));
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: 'shots/report.pdf', format: 'A4', printBackground: true });
  await page.emulateMedia({ media: 'screen' });
  await page.screenshot({ path: 'shots/project-final.png' });
  console.log(errors.length ? 'CONSOLE ERRORS:\n' + errors.join('\n') : 'no console errors');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
