// End-to-end check of the pipe network tool: draw a network from nothing, compare what the
// Rust solver returns with an independent calculation here, then exercise editing and exports.
const { chromium } = require('playwright');
const fs = require('fs');

const G = 9.80665, RHO = 998.2, MU = 1.002e-3;
/** Darcy friction factor, written here independently of the app. */
function friction(re, rr) {
  if (re < 2000) return 64 / re;
  let f = 0.02;
  for (let i = 0; i < 60; i++) f = 1 / (-2 * Math.log10(rr / 3.7 + 2.51 / (re * Math.sqrt(f)))) ** 2;
  return f;
}
/** Head lost in a pipe at flow q (m³/s). */
function loss(q, length, d, k = 0, rough = 4.5e-5) {
  const v = q / (Math.PI * d * d / 4), re = RHO * v * d / MU;
  return (friction(re, rough / d) * length / d + k) * v * v / (2 * G);
}
/** Flow at which `residual(q)` crosses zero, by bisection. */
function root(residual, hi = 0.05) {
  let lo = 1e-7;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (residual(mid) > 0) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(process.env.TBX_URL || 'http://localhost:5173/');
  await page.waitForSelector('.tree.project');
  const log = (k, v) => console.log(k.padEnd(44), v);
  let failed = 0;
  const expect = (what, ok, detail = '') => { if (!ok) failed++; log(`${ok ? 'ok  ' : 'FAIL'} ${what}`, detail); };
  const kv = async (label) => page.locator('.kv span', { hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::span[1]').innerText();
  const num = (text) => parseFloat(text);
  const setField = async (label, value) => { const el = page.getByLabel(label, { exact: true }); await el.fill(String(value)); await el.press('Enter'); };
  const tool = (name) => page.locator('.ribbon').getByRole('button', { name, exact: true }).click();
  const canvas = page.locator('.canvas svg.drawing');
  const at = async (x, y, opts) => { const b = await canvas.boundingBox(); await page.mouse.click(b.x + x, b.y + y, opts); };
  const pick = (name) => page.locator('.tree.model li', { hasText: new RegExp(`^${name}`) }).first().click();
  const settled = async () => { await page.waitForTimeout(120); await page.locator('.status', { hasText: 'Solved in' }).waitFor(); };
  const csv = async () => {
    await page.locator('.titlebar').getByRole('button', { name: 'File' }).click();
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Export results table (CSV)' }).click()]);
    const text = fs.readFileSync(await d.path(), 'utf8').replace(/^﻿/, '');
    const [links, nodes] = text.split('\r\n\r\n').map((t) => t.split('\r\n').slice(1).map((r) => r.slice(1, -1).split('","')));
    return { links: Object.fromEntries(links.map((r) => [r[0], r])), nodes: Object.fromEntries(nodes.map((r) => [r[0], r])), file: d.suggestedFilename() };
  };

  // ---- the worked example ----
  await page.locator('.tree.project li', { hasText: 'Header tank supply' }).click();
  await settled();
  const ex = await csv();
  const q1 = num(ex.links.PU1[3]) / 1000, pumpHead = 16 - 5 * (q1 / 0.0045) ** 2;
  expect('example: pump head sits on its curve', Math.abs(pumpHead - num(ex.links.PU1[5])) < 0.06, `${ex.links.PU1[3]} L/s, +${num(ex.links.PU1[5])} m shown, curve gives ${pumpHead.toFixed(2)} m`);
  const balance = num(ex.links.P4[3]) + num(ex.links.P5[3]);
  expect('example: flows balance at the tee', Math.abs(balance - num(ex.links.P3[3])) < 0.02, `${ex.links.P4[3]} + ${ex.links.P5[3]} = ${ex.links.P3[3]} L/s`);
  const p2 = loss(q1, 6, 0.0525, 0.75);
  expect('example: riser head loss by hand', Math.abs(p2 - num(ex.links.P2[5])) < 0.01, `${p2.toFixed(3)} m by hand, ${ex.links.P2[5]} m shown`);
  expect('example: all checks pass', (await page.locator('.status').innerText()).includes('All checks pass'), (await page.locator('.chk').allInnerTexts()).map((t) => t.split('\n').slice(0, 2).join(' ')).join(' | '));

  // ---- a new network, drawn from nothing ----
  await page.getByRole('button', { name: 'Add to project' }).click();
  await page.getByRole('menuitem', { name: 'New pipe network' }).click();
  await page.waitForSelector('.canvas-empty');
  log('blank network', (await page.locator('.canvas-empty').innerText()).slice(0, 60));

  await tool('Tank'); await at(250, 220);
  await setField('Liquid level', 2);
  await tool('Pipe');
  await at(250, 215);            // on the tank
  await at(520, 220);            // a new junction, and the first pipe
  await at(520, 520);            // down, second pipe
  await page.keyboard.press('Escape');
  await tool('Pressure pt'); await at(800, 520);
  await tool('Pipe'); await at(520, 520); await at(800, 520); await page.keyboard.press('Escape');
  await settled();
  log('drawn', (await page.locator('.tree.model li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join(' | '));

  let r = await csv();
  const lengths = ['P1', 'P2', 'P3'].map((p) => num(r.links[p][2]));
  const drop = num(r.nodes.T1[3]) - num(r.nodes.B1[3]);
  const byHand = root((q) => drop - lengths.reduce((s, l) => s + loss(q, l, 0.0525), 0));
  expect('gravity line: flow matches hand calculation', Math.abs(byHand * 1000 - num(r.links.P1[3])) < 0.006 * byHand * 1000, `${(byHand * 1000).toFixed(3)} L/s by hand, ${r.links.P1[3]} L/s from the solver (head ${drop} m, pipes ${lengths.join(' + ')} m)`);
  const jPress = (num(r.nodes.T1[3]) - loss(byHand, lengths[0], 0.0525) - num(r.nodes.J1[2])) * RHO * G / 1e5;
  expect('gravity line: pressure at J1 by hand', Math.abs(jPress - num(r.nodes.J1[4])) < 0.003, `${jPress.toFixed(4)} bar by hand, ${r.nodes.J1[4]} bar shown`);

  // a pump dropped into the middle pipe
  await tool('Pump'); await at(520, 370);
  await settled();
  r = await csv();
  const names = Object.keys(r.links);
  const pipes = names.filter((n) => /^P\d/.test(n)).map((n) => num(r.links[n][2]));
  // gravity alone already pushes more than this small pump can pass: it should say so
  const duty = (await page.locator('.tree.model li', { hasText: /^PU1/ }).innerText()).replace(/\s+/g, ' ');
  await page.keyboard.press('Escape');
  const beyond = (await page.locator('.chk.fail').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).find((t) => t.startsWith('PU1 duty')) ?? '';
  expect('undersized pump is flagged', beyond.includes('beyond the end of the pump curve'), `${duty} | ${beyond}`);
  await pick('PU1');
  await setField('Design flow', 8);
  await settled();
  r = await csv();
  const withPump = root((q) => drop + (25 - 7 * (q / 0.008) ** 2) - pipes.reduce((s, l) => s + loss(q, l, 0.0525), 0));
  expect('pump in line: operating point by hand', Math.abs(withPump * 1000 - num(r.links.PU1[3])) < 0.006 * withPump * 1000, `${(withPump * 1000).toFixed(3)} L/s by hand, ${r.links.PU1[3]} L/s shown; parts ${names.join(' ')}`);
  log('  pump panel', `${await kv('Flow')} | ${await kv('Head added')} | shaft ${await kv('Shaft power')} | suction ${await kv('Suction head available')}`);
  expect('pump curve drawn with its running point', await page.locator('.pump-chart .duty').count() === 1);

  // a valve dropped into the first pipe, then shut
  await tool('Valve'); await at(390, 220);
  await settled();
  const open = num(await kv('Flow'));
  await page.getByLabel('Kind', { exact: true }).selectOption('globe');
  await settled();
  const globe = num(await kv('Flow'));
  expect('globe valve throttles the flow', globe < open && globe > 0, `${open} L/s with a gate valve, ${globe} L/s with a globe valve`);
  r = await csv();
  const vHand = 6 * (globe / 1000 / (Math.PI * 0.0525 ** 2 / 4)) ** 2 / (2 * G);
  expect('valve head loss by hand', Math.abs(vHand - num(r.links.V1[5])) < 0.02 * vHand, `${vHand.toFixed(3)} m by hand, ${r.links.V1[5]} m shown`);
  await page.locator('.props .seg').getByRole('button', { name: 'Closed' }).click();
  await settled();
  log('valve closed', `${(await page.locator('.status').innerText()).replace(/\s+/g, ' ')} | ${(await page.locator('.tree.model li', { hasText: /^PU1/ }).innerText()).replace(/\s+/g, ' ')}`);
  expect('closed valve stops the line', (await page.locator('.tree.model li', { hasText: /^P1/ }).first().innerText()).includes('0 L/s'));
  await page.keyboard.press('Control+z');
  await settled();
  expect('undo reopens it', Math.abs(num(await kv('Flow')) - globe) < 1e-9, await kv('Flow'));

  // drawing off flow at a junction
  await pick('J2');
  await setField('Flow drawn off', 1.5);
  await settled();
  r = await csv();
  const into = Object.values(r.links).filter((l) => /^P\d/.test(l[0])).map((l) => num(l[3]));
  expect('demand shows in the flows', Math.max(...into) - Math.min(...into) > 1.49 && Math.max(...into) - Math.min(...into) < 1.51, `pipe flows ${into.join(', ')} L/s`);

  // dragging a point in a side view changes its elevation and the pipe lengths
  const before = { e: await page.getByLabel('Elevation', { exact: true }).inputValue(), p: await kv('Pressure') };
  const node = await page.locator('svg.drawing .d-selected.p-node').boundingBox();
  await page.mouse.move(node.x + node.width / 2, node.y + node.height / 2); await page.mouse.down();
  await page.mouse.move(node.x + node.width / 2, node.y + node.height / 2 - 150, { steps: 8 }); await page.mouse.up();
  await settled();
  const after = { e: await page.getByLabel('Elevation', { exact: true }).inputValue(), p: await kv('Pressure') };
  expect('dragging up raises the point and drops its pressure', num(after.e) > num(before.e) && num(after.p) < num(before.p), `elevation ${before.e} to ${after.e} m, pressure ${before.p} to ${after.p}`);
  await setField('Elevation', 40);
  await settled();
  await page.keyboard.press('Escape');
  const fails = (await page.locator('.chk.fail').allInnerTexts()).map((t) => t.split('\n').slice(0, 2).join(' '));
  expect('a point lifted above the supply fails the pressure check', fails.some((t) => t.startsWith('Lowest pressure')), `${fails.join(' | ')} || ${(await page.locator('.status').innerText()).replace(/\s+/g, ' ')}`);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  await settled();

  // plan view keeps elevations as typed
  await page.locator('.props .seg').getByRole('button', { name: 'Plan' }).click();
  await pick('J2');
  const plan = await page.getByLabel('Elevation', { exact: true }).inputValue();
  expect('plan view keeps the elevation', plan === before.e, `${plan} m`);
  await page.keyboard.press('Control+z');

  // colours, units, exports
  await page.locator('.canvas-bar').getByRole('button', { name: 'Pressure', exact: true }).click();
  expect('pressure legend', (await page.locator('.legend').innerText()).startsWith('Pressure'), (await page.locator('.legend').innerText()).replace(/\s+/g, ' '));
  await page.getByRole('button', { name: 'in, lbf' }).click();
  log('imperial', (await page.locator('.status').innerText()).replace(/\s+/g, ' '));
  expect('imperial units shown', (await page.locator('.status').innerText()).includes('gpm'));
  await page.getByRole('button', { name: 'mm, N' }).click();
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export drawing' }).click()]);
  const svg = fs.readFileSync(await d.path(), 'utf8');
  expect('drawing sheet exported', svg.includes('Pipes, valves and pumps') && svg.includes('Flow supplied'), `${d.suggestedFilename()} ${svg.length} bytes`);
  await page.evaluate(() => { window.print = () => { window.__printed = [...document.querySelectorAll('.print-root h2')].map((h) => h.textContent).join(', '); }; });
  await page.getByRole('button', { name: 'Report' }).click();
  log('report sections', await page.evaluate(() => window.__printed));

  // one-way valve against the flow
  await pick('V1');
  await page.getByLabel('Kind', { exact: true }).selectOption('check');
  await settled();
  const fwd = await kv('Flow');
  await page.getByRole('button', { name: 'Reverse direction' }).click();
  await settled();
  const state = await kv('State');
  expect('check valve passes forward, holds shut when reversed', num(fwd) > 0 && state.includes('held shut'), `${fwd} forward; reversed: ${state}`);
  await page.keyboard.press('Control+z');

  // delete, and persistence across a reload
  await pick('V1'); await page.keyboard.press('Delete');
  await settled();
  expect('deleting the valve breaks the line', (await page.locator('.tree.model li', { hasText: /^V1/ }).count()) === 0, (await page.locator('.status').innerText()).replace(/\s+/g, ' '));
  await page.keyboard.press('Control+z');
  await settled();
  const kept = (await page.locator('.tree.model li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join(' | ');
  await page.waitForTimeout(500);
  await page.reload();
  await settled();
  const back = (await page.locator('.tree.model li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join(' | ');
  expect('reload keeps the network and solves it again', back === kept, back);
  await page.screenshot({ path: 'shots/pipes-built.png' });

  console.log(errors.length ? 'CONSOLE ERRORS:\n' + errors.join('\n') : 'no console errors');
  console.log(failed ? `${failed} CHECK(S) FAILED` : 'all checks passed');
  await browser.close();
  process.exit(failed || errors.length ? 1 : 0);
})().catch((e) => { console.error(String(e).slice(0, 1500)); process.exit(1); });
