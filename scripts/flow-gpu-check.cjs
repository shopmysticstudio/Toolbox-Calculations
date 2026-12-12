// Checks the graphics-card flow engine against the processor one: the same tunnels marched
// by both must agree, and the card must reproduce the cylinder benchmark the Rust tests use.
// Needs the dev server (pnpm dev). Chromium is started with WebGPU switched on; where there is
// no graphics card it runs on a software stand-in, which is slow but gives the same numbers.
//   BENCH=1 also runs the steady cylinder benchmark (a few minutes on a software adapter).
//   ONLY=tool skips the comparison of the engines and checks just the flow tool on the card.
//   TBX_BROWSER=msedge (or chrome) uses that installed browser instead of Playwright's Chromium.
//     Playwright's own headless Chromium only ever gets the software stand-in, even on a machine
//     with a graphics card; an installed browser gets the real one.
//   TBX_ARGS adds browser switches: on a laptop with two cards Chromium takes the integrated one
//     unless given --force_high_performance_gpu.
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: process.env.TBX_BROWSER || undefined, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', ...(process.env.TBX_ARGS ? process.env.TBX_ARGS.split(' ') : [])] });
  const page = await browser.newPage();
  const errors = [];
  // Chromium on Windows says on every run that it ignores which card a page asks for: not a fault
  // (nor is an installed browser asking for a tab icon, which the app does not have)
  const noise = (m) => m.text().includes('powerPreference option is currently ignored') || m.location().url.endsWith('/favicon.ico');
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !noise(m)) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(process.env.TBX_URL || 'http://localhost:5173/');
  let failed = 0;
  const expect = (what, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`.padEnd(64), detail); };

  const run = (config, steps, tail) => page.evaluate(async ({ config, steps, tail }) => {
    const { FlowEngine } = await import('/src/tools/flow/engine.ts');
    const { GpuFlowEngine } = await import('/src/tools/flow/gpu.ts');
    const gpu = await GpuFlowEngine.create(true);
    if (!gpu) return { none: true };
    const cpu = await FlowEngine.create();
    cpu.start(config);
    gpu.start(config);
    const march = async (count) => {
      let left = count, last = null, sum = null, total = 0;
      while (left > 0) {
        const sent = gpu.launch(Math.min(left, 256));
        if (!sent) throw new Error(`the card took no more steps after ${gpu.steps}: ${gpu.failed ?? (gpu.diverged ? 'the flow blew up' : 'busy')}`);
        left -= sent;
        let r = null;
        while (!(r = gpu.poll())) { if (gpu.failed) throw new Error(gpu.failed); await new Promise((f) => setTimeout(f, 0)); }
        sum ??= new Float64Array(gpu.forces.length / 4 * 2);
        for (let k = 0; k < sum.length / 2; k++) { sum[2 * k] += gpu.forces[4 * k + 2] * r.done; sum[2 * k + 1] += gpu.forces[4 * k + 3] * r.done; }
        total += r.done;
      }
      return Array.from(sum, (v) => v / total);
    };
    const diff = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (!(d <= m)) m = d; } return m; };
    // early on, before the small differences in rounding have had time to grow in the wake
    const early = Math.min(300, steps - tail);
    await march(early);
    cpu.run(early);
    const e = await gpu.fields();
    const first = { ux: diff(e.ux, cpu.ux), uy: diff(e.uy, cpu.uy), rho: diff(e.density, cpu.density) };
    const t0 = performance.now();
    await march(steps - tail - early);
    const gpuForce = await march(tail);
    const gpuMs = performance.now() - t0;
    const t1 = performance.now();
    cpu.run(steps - tail - early);
    cpu.run(tail);
    const cpuMs = performance.now() - t1;
    const cpuForce = Array.from({ length: gpuForce.length }, (_, k) => cpu.forces[4 * (k >> 1) + 2 + (k & 1)]);
    const g = await gpu.fields();
    const out = {
      first,
      label: gpu.label, steps: gpu.steps, cpuSteps: cpu.steps, diverged: [gpu.diverged, cpu.diverged], failed: gpu.failed,
      ux: diff(g.ux, cpu.ux), uy: diff(g.uy, cpu.uy), rho: diff(g.density, cpu.density), solid: diff(g.solid, cpu.solid),
      grid: [gpu.grid, cpu.grid], gpuForce, cpuForce, gpuMs, cpuMs, cells: config.nx * config.ny,
    };
    gpu.stop(); cpu.stop();
    return out;
  }, { config, steps, tail });

  const circle = (cx, cy, r, n = 96) => ({ points: Array.from({ length: n }, (_, k) => [cx + r * Math.cos((2 * Math.PI * k) / n), cy + r * Math.sin((2 * Math.PI * k) / n)]) });
  const wing = { points: [[60, 52], [80, 58], [110, 56], [140, 50], [110, 47], [80, 48]] };
  const cases = [
    ['open stream, entropic, two bodies', { nx: 240, ny: 120, speed: 0.06, viscosity: 0.004, walls: 'slip', rampSteps: 600, collision: 'entropic', bodies: [circle(70, 80, 9.3), wing] }, 1600],
    ['duct, plain scheme, parabolic inlet', { nx: 220, ny: 41, speed: 0.04, viscosity: 0.04 * 10 / 20, walls: 'noSlip', profile: 'parabolic', sponge: false, smagorinsky: 0, rampSteps: 500, collision: 'bgk', bodies: [circle(20, 20, 5)] }, 1600],
    ['open stream, regularised, plate touching the floor', { nx: 200, ny: 90, speed: 0.05, viscosity: 0.001, walls: 'slip', rampSteps: 400, collision: 'regularized', bodies: [{ points: [[60, -2], [64, -2], [64, 30], [60, 30]] }] }, 1200],
    ['duct, entropic, a body against the wall and one at the inlet', { nx: 180, ny: 80, speed: 0.05, viscosity: 0.002, walls: 'noSlip', rampSteps: 400, collision: 'entropic', bodies: [{ points: [[90, 60], [110, 60], [110, 82], [90, 82]] }, circle(1.5, 30, 3.2)] }, 1200],
    ['empty tunnel', { nx: 96, ny: 40, speed: 0.06, viscosity: 0.01, walls: 'slip', rampSteps: 200, collision: 'entropic', bodies: [] }, 600],
  ];
  for (const [name, config, steps] of process.env.ONLY === 'tool' ? [] : cases) {
    const r = await run(config, steps, 200);
    if (r.none) { console.log('No WebGPU adapter here: nothing to check.'); await browser.close(); process.exit(2); }
    const scale = config.speed, worst = Math.max(r.ux, r.uy) / scale, early = Math.max(r.first.ux, r.first.uy) / scale;
    console.log(`\n${name}: ${r.cells} cells, ${steps} steps on ${r.label}: ${(r.gpuMs / 1000).toFixed(1)} s (processor ${(r.cpuMs / 1000).toFixed(1)} s)`);
    const same = (k) => JSON.stringify(r.grid[0][k]) === JSON.stringify(r.grid[1][k]);
    expect('  same grid, same bodies', same('nx') && same('ny') && same('bodyCells') && same('wallLinks') && r.solid === 0);
    expect('  both ran every step and neither blew up', r.steps === steps && r.cpuSteps === steps && !r.diverged[0] && !r.diverged[1] && !r.failed, `${r.steps} ${r.failed ?? ''}`);
    expect('  after 300 steps, velocity agrees to 0.01 % of the stream', early < 1e-4, `largest difference ${early.toExponential(2)} of the stream speed`);
    expect('  after 300 steps, density agrees to 0.001 %', r.first.rho < 1e-5, r.first.rho.toExponential(2));
    expect('  at the end, velocity agrees to 2 % of the stream', worst < 2e-2, `largest difference ${worst.toExponential(2)} of the stream speed`);
    const norm = Math.max(1e-9, ...r.cpuForce.map(Math.abs)), off = Math.max(0, ...r.gpuForce.map((v, k) => Math.abs(v - r.cpuForce[k]))) / norm;
    if (r.cpuForce.length) expect('  forces on the bodies agree to 0.2 %', off < 2e-3, `${off.toExponential(2)}; ${r.gpuForce.map((v) => v.toExponential(4)).join(' ')}`);
  }

  if (process.env.BENCH) {
    // Schäfer and Turek, case 2D-1: drag coefficient 5.5795, lift coefficient 0.0106
    const d = 20, u = 0.04, s = d / 0.1;
    const config = { nx: Math.round(2.2 * s), ny: Math.round(0.41 * s), speed: u, viscosity: (u * d) / 20, smagorinsky: 0, walls: 'noSlip', profile: 'parabolic', rampSteps: 2000, sponge: false, collision: 'entropic', bodies: [circle(0.2 * s, 0.2 * s, 0.05 * s, 240)] };
    const r = await run(config, 40000, 2000);
    const k = 2 / (u * u * d), cd = r.gpuForce[0] * k, cl = r.gpuForce[1] * k;
    console.log(`\nsteady cylinder benchmark on ${r.label}: ${(r.gpuMs / 1000).toFixed(0)} s (processor ${(r.cpuMs / 1000).toFixed(0)} s)`);
    expect('  drag coefficient within 3 % of 5.5795', Math.abs(cd - 5.5795) < 0.03 * 5.5795, `${cd.toFixed(4)} (processor ${(r.cpuForce[0] * k).toFixed(4)})`);
    expect('  lift coefficient within 0.01 of 0.0106', Math.abs(cl - 0.0106) < 0.01, `${cl.toFixed(4)} (processor ${(r.cpuForce[1] * k).toFixed(4)})`);
  }


  // ---- the flow tool itself, running on the card ----
  {
    const fs = require('fs');
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await ctx.addInitScript(() => { try { localStorage.setItem('tbx.gpu', 'software'); } catch { /* no storage */ } });
    const app = await ctx.newPage();
    const expected = [];
    app.on('console', (m) => { if (m.type() === 'error' && !noise(m)) errors.push(m.text()); if (m.type() === 'warning') expected.push(m.text()); });
    app.on('pageerror', (e) => errors.push(String(e)));
    await app.goto(process.env.TBX_URL || 'http://localhost:5173/');
    await app.waitForSelector('.tree.project');
    await app.locator('.tree.project li', { hasText: 'Wing section in a wind tunnel' }).click();
    console.log('\nthe flow tool on the card');
    const status = async () => (await app.locator('.status').innerText()).replace(/\s+/g, ' ');
    const sim = (body) => app.evaluate(`(async () => { const { flowRunner, flowView } = window.tbxFlow; ${body} })()`);
    const bar = (name) => app.locator('.canvas-bar').getByRole('button', { name, exact: true });
    const lit = () => app.evaluate(() => { const c = document.querySelector('canvas.flow-field'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4 * 97) if (d[i] > 0 && d[i - 1] + d[i - 2] + d[i - 3] > 60) n++; return n; });
    const settled = async () => { await app.locator('.status', { hasText: /averaged/ }).waitFor({ timeout: 400000 }); await app.waitForTimeout(8000); return sim('const b = flowRunner.stats().bodies[0]; return { cl: b.cl, cd: b.cd, engine: flowRunner.engine.kind, steps: flowRunner.engine.steps };'); };
    // whatever the card is called: the software stand-in, or the make of a real one
    const onCard = /On the (?!processor)/;
    await app.getByLabel('Detail', { exact: true }).selectOption('draft');
    await app.locator('.status', { hasText: onCard }).waitFor({ timeout: 20000 });
    expect('  the status bar says the card is doing the sums', true, await status());
    await app.waitForTimeout(6000);
    expect('  the field is drawn', (await lit()) > 200, `${await lit()} lit samples`);
    const smoke = await sim('const s = flowView.smoke; return { count: s.count, alive: Array.from(s.x).filter((x) => x >= 0).length, lines: s.lines };');
    expect('  the card carries the smoke along', smoke.count > 2 && smoke.alive >= smoke.lines * 2, JSON.stringify(smoke));
    // held still, a change of view still gets a new picture from the card
    await bar('Pause').click();
    await app.waitForTimeout(600);
    const before = await sim('return flowRunner.engine.pictureVersion;');
    await bar('Pressure').click();
    await app.waitForTimeout(1200);
    const after = await sim('return flowRunner.engine.pictureVersion;');
    expect('  a change of view while paused brings a new picture', after > before && (await lit()) > 200, `${before} to ${after}`);
    await bar('Speed').click();
    await bar('Run').click();
    await bar('Fast').click();
    const card = await settled();
    expect('  lift and drag settle on the card', card.engine === 'gpu' && Number.isFinite(card.cl) && Number.isFinite(card.cd) && card.cl > 0.2 && card.cd > 0, `Cl ${card.cl?.toFixed(3)} Cd ${card.cd?.toFixed(3)} after ${card.steps} steps`);
    // exports draw on what the card hands back
    const grab = async (act) => { const [d] = await Promise.all([app.waitForEvent('download', { timeout: 60000 }), act()]); return { name: d.suggestedFilename(), path: await d.path() }; };
    const menu = async (item) => { await app.locator('.titlebar').getByRole('button', { name: 'File' }).click(); await app.getByRole('menuitem', { name: item }).click(); };
    const png = await grab(() => menu('Export picture of the flow (PNG)'));
    expect('  picture of the flow', fs.statSync(png.path).size > 20000, `${png.name}, ${fs.statSync(png.path).size} bytes`);
    const svg = await grab(() => app.getByRole('button', { name: 'Export drawing' }).click());
    const text = fs.readFileSync(svg.path, 'utf8');
    expect('  drawing with the field and streamlines', text.includes('data:image/png') && text.includes('class="f-stream"') && (text.match(/<path/g) ?? []).length > 10, `${svg.name}, ${text.length} characters`);
    // the same study on the processor gives the same forces
    await app.locator('.status-pick').click();
    await app.locator('.status', { hasText: 'On the processor' }).waitFor({ timeout: 20000 });
    const cpu = await settled();
    expect('  the processor gives the same lift, within 5 %', cpu.engine === 'cpu' && Math.abs(cpu.cl - card.cl) < 0.05 * Math.abs(cpu.cl), `Cl ${cpu.cl.toFixed(3)} against ${card.cl.toFixed(3)}`);
    expect('  and the same drag, within 10 %', Math.abs(cpu.cd - card.cd) < 0.1 * Math.abs(cpu.cd), `Cd ${cpu.cd.toFixed(3)} against ${card.cd.toFixed(3)}`);
    await app.locator('.status-pick').click();
    await app.locator('.status', { hasText: onCard }).waitFor({ timeout: 20000 });
    // if the card is lost part-way, the processor takes over and the next run tries the card again.
    // Paced for watching: flat out, a real card finishes the run and pauses before it can be lost.
    await bar('Fast').click();
    await app.waitForTimeout(1500);
    await sim('flowRunner.engine.gpu.device.destroy();');
    await app.locator('.status', { hasText: 'On the processor' }).waitFor({ timeout: 20000 });
    await app.waitForTimeout(1500);
    const carried = await sim('return { ready: flowRunner.ready, steps: flowRunner.engine.steps, error: flowRunner.error ?? null };');
    expect('  losing the card hands the run to the processor', carried.ready && carried.steps > 0 && !carried.error && expected.some((t) => t.includes('graphics card was dropped')), JSON.stringify(carried));
    await app.getByLabel('Detail', { exact: true }).selectOption('normal');
    await app.locator('.status', { hasText: onCard }).waitFor({ timeout: 20000 });
    expect('  the next run goes back to the card', true);
    // a card lost again later (the machine sleeping, a driver restarting) is not written off for
    // good, so long as it carried a run along in between
    await app.waitForFunction(() => { const e = window.tbxFlow.flowRunner.engine; return e?.kind === 'gpu' && e.steps >= 2500; }, null, { timeout: 120000 });
    await sim('flowRunner.engine.gpu.device.destroy();');
    await app.locator('.status', { hasText: 'On the processor' }).waitFor({ timeout: 20000 });
    await app.getByLabel('Detail', { exact: true }).selectOption('draft');
    await app.locator('.status', { hasText: onCard }).waitFor({ timeout: 20000 });
    expect('  and so does the run after a second loss', true);
    await ctx.close();
  }

  console.log(errors.length ? `\nconsole: ${errors.slice(0, 6).join('\n')}` : '\nno console errors');
  console.log(failed || errors.length ? `${failed} FAILED` : 'graphics-card engine agrees with the processor engine');
  await browser.close();
  process.exit(failed || errors.length ? 1 : 0);
})();
