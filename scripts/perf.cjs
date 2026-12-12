// Load and interaction cost of the production build. Usage: build the app, run `pnpm --filter @tbx/app preview --port 4173`,
// then `node scripts/perf.cjs`. The CPU is slowed 4x so the numbers resemble a modest laptop.
const { chromium } = require('playwright');
const URL = process.argv[2] || 'http://localhost:4173/';
(async () => {
  const browser = await chromium.launch();
  const row = (k, v) => console.log(k.padEnd(46), v);
  const loads = [];
  let bytes = 0, requests = 0;
  for (let i = 0; i < 5; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Performance.enable');
    if (i === 0) page.on('response', async (r) => { try { const b = await r.body(); bytes += b.length; requests++; } catch { /* ignore */ } });
    await page.goto(URL, { waitUntil: 'commit' });
    await page.waitForSelector('.canvas svg.drawing');
    const t = await page.evaluate(() => ({ ready: performance.now(), fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0 }));
    const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
    loads.push({ ready: t.ready, fcp: t.fcp, script: m.ScriptDuration * 1000, heap: m.JSHeapUsedSize / 1e6 });
    await ctx.close();
  }
  const med = (k) => loads.map((l) => l[k]).sort((a, b) => a - b)[2];
  row('first paint (ms, median of 5, CPU 4x slower)', med('fcp').toFixed(0));
  row('first tool ready to use (ms)', med('ready').toFixed(0));
  row('script time during load (ms)', med('script').toFixed(0));
  row('JS heap after load (MB)', med('heap').toFixed(1));
  row('files and bytes loaded at start', `${requests} files, ${(bytes / 1024).toFixed(0)} kB`);

  // interaction: script + layout time per pointer move while dragging
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Performance.enable');
  await page.goto(URL);
  await page.waitForSelector('.canvas svg.drawing');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
  const dragCost = async (sel, dx, dy) => {
    const b = await page.locator(sel).first().boundingBox();
    const x = b.x + b.width * 0.42, y = b.y + b.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 6, y + 6);
    const a = await metrics();
    const N = 120;
    for (let i = 1; i <= N; i++) { await page.mouse.move(x + 6 + (dx * i) / N, y + 6 + (dy * i) / N); await page.evaluate(() => new Promise((r) => requestAnimationFrame(r))); }
    const z = await metrics();
    await page.mouse.up(); await page.keyboard.press('Control+z');
    return ((z.ScriptDuration - a.ScriptDuration + z.LayoutDuration - a.LayoutDuration + z.RecalcStyleDuration - a.RecalcStyleDuration) * 1000) / N;
  };
  row('beam: drag a support, work per move (ms)', (await dragCost('.canvas [data-id="s2"]', -120, 0)).toFixed(2));
  await page.locator('.tree.project li', { hasText: 'Two-stage reducer' }).click();
  await page.waitForSelector('.canvas [data-id="mid"]');
  row('gearbox: drag a shaft, work per move (ms)', (await dragCost('.canvas [data-id="mid"]', 30, 60)).toFixed(2));
  row('gearbox: drag a gear, work per move (ms)', (await dragCost('.canvas [data-id="g3"]', -60, 0)).toFixed(2));
  await page.locator('.tree.project li', { hasText: 'Header tank supply' }).click();
  await page.locator('.status', { hasText: 'Solved in' }).waitFor();
  row('pipes: drag a junction, work per move (ms)', (await dragCost('.canvas [data-id="j4"]', 60, -90)).toFixed(2));
  await browser.close();
})().catch((e) => { console.error(String(e).slice(0, 800)); process.exit(1); });
