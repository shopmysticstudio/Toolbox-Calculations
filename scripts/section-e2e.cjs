// End-to-end check of the CAD section tool: cut the worked example, bring in models of every
// kind the tool reads (made here, with sections whose properties are known by hand), hide
// parts, hand a section to a beam, export, and carry a model through a reload and a project file.
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { zipSync, strToU8 } = require('../app/node_modules/fflate');

// ---- models, written here independently of the app ----

/** Flat-sided bar: the outline (anticlockwise, in the first two axes) drawn out along the third. Holes are clockwise. */
function prism(outline, holes, length, axes = [0, 1, 2]) {
  const tris = [];
  const at = (p, z) => { const v = [0, 0, 0]; v[axes[0]] = p[0]; v[axes[1]] = p[1]; v[axes[2]] = z; return v; };
  for (const ring of [outline, ...holes]) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    tris.push([at(a, 0), at(b, 0), at(b, length)], [at(a, 0), at(b, length), at(a, length)]);
  }
  // ends: fans are enough for the convex outlines used here, with one hole at most cut as a ring of quads
  const cap = (z, flip) => {
    const put = (a, b, c) => tris.push(flip ? [at(a, z), at(c, z), at(b, z)] : [at(a, z), at(b, z), at(c, z)]);
    if (!holes.length) { for (let i = 1; i + 1 < outline.length; i++) put(outline[0], outline[i], outline[i + 1]); return; }
    const hole = holes[0].slice().reverse(), n = outline.length;
    if (hole.length !== n) throw new Error('outline and hole need the same number of corners');
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; put(outline[i], outline[j], hole[j]); put(outline[i], hole[j], hole[i]); }
  };
  cap(0, true); cap(length, false);
  return tris;
}
const normal = ([a, b, c]) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...n) || 1; return n.map((x) => x / l); };
function stlBinary(tris) {
  const buf = Buffer.alloc(84 + 50 * tris.length);
  buf.write('made for a test', 0);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => { [normal(t), ...t].forEach((v, k) => v.forEach((x, c) => buf.writeFloatLE(x, 84 + 50 * i + 12 * k + 4 * c))); });
  return buf;
}
const stlAscii = (tris, name) => `solid ${name}\n${tris.map((t) => `facet normal ${normal(t).join(' ')}\n outer loop\n${t.map((v) => `  vertex ${v.join(' ')}`).join('\n')}\n endloop\nendfacet`).join('\n')}\nendsolid ${name}\n`;
function obj(parts) {
  let out = '# made for a test\n', base = 1;
  for (const [name, tris] of parts) {
    out += `o ${name}\n${tris.flat().map((v) => `v ${v.join(' ')}`).join('\n')}\n${tris.map((_, i) => `f ${base + 3 * i} ${base + 3 * i + 1} ${base + 3 * i + 2}`).join('\n')}\n`;
    base += 3 * tris.length;
  }
  return out;
}
function threeMf(tris, unit) {
  const verts = tris.flat();
  const model = `<?xml version="1.0" encoding="UTF-8"?><model unit="${unit}" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model" name="Block"><mesh><vertices>${verts.map((v) => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join('')}</vertices><triangles>${tris.map((_, i) => `<triangle v1="${3 * i}" v2="${3 * i + 1}" v3="${3 * i + 2}"/>`).join('')}</triangles></mesh></object></resources><build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 5 0 0"/></build></model>`;
  return Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'), '3D/3dmodel.model': strToU8(model) }));
}
/** A STEP file (AP214) of a straight bar: the outline, anticlockwise in x and y, drawn out along z. */
function stepPrism(outline, length, name, metres) {
  const k = metres ? 0.001 : 1, n = outline.length, lines = [];
  let id = 0;
  const add = (text) => { lines.push(`#${++id}=${text};`); return `#${id}`; };
  const real = (v) => { const s = String(Number(v.toPrecision(12))); return s.includes('e') ? s.replace(/(\.\d+)?e/, (m, d) => `${d || '.'}E`) : s.includes('.') ? s : `${s}.`; };
  const f = (v) => real(v * k);
  const point = (p) => add(`CARTESIAN_POINT('',(${f(p[0])},${f(p[1])},${f(p[2])}))`);
  const dir = (d) => add(`DIRECTION('',(${d.map(real).join(',')}))`);
  const lengthUnit = add(metres ? '(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT($,.METRE.))' : '(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
  const angleUnit = add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
  const solidUnit = add('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
  const accuracy = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(${f(1e-4)}),${lengthUnit},'distance_accuracy_value','')`);
  const context = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${accuracy}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${lengthUnit},${angleUnit},${solidUnit}))REPRESENTATION_CONTEXT('',''))`);
  const app = add("APPLICATION_CONTEXT('automotive design')");
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${app})`);
  const product = add(`PRODUCT('${name}','${name}','',(${add(`PRODUCT_CONTEXT('',${app},'mechanical')`)}))`);
  const formation = add(`PRODUCT_DEFINITION_FORMATION('','',${product})`);
  const definition = add(`PRODUCT_DEFINITION('design','',${formation},${add(`PRODUCT_DEFINITION_CONTEXT('part definition',${app},'design')`)})`);
  const shape = add(`PRODUCT_DEFINITION_SHAPE('','',${definition})`);
  const frame = (o, z, x) => add(`AXIS2_PLACEMENT_3D('',${point(o)},${dir(z)},${dir(x)})`);
  const low = outline.map(([x, y]) => [x, y, 0]), high = outline.map(([x, y]) => [x, y, length]);
  const vertex = (p) => add(`VERTEX_POINT('',${point(p)})`);
  const vLow = low.map(vertex), vHigh = high.map(vertex);
  const edge = (a, b, va, vb) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = Math.hypot(...d);
    return add(`EDGE_CURVE('',${va},${vb},${add(`LINE('',${point(a)},${add(`VECTOR('',${dir(d.map((v) => v / len))},${f(len)})`)})`)},.T.)`);
  };
  const next = (i) => (i + 1) % n;
  const eLow = low.map((p, i) => edge(p, low[next(i)], vLow[i], vLow[next(i)]));
  const eHigh = high.map((p, i) => edge(p, high[next(i)], vHigh[i], vHigh[next(i)]));
  const eUp = low.map((p, i) => edge(p, high[i], vLow[i], vHigh[i]));
  const face = (edges, origin, n3, across) => {
    const loop = add(`EDGE_LOOP('',(${edges.map(([e, same]) => add(`ORIENTED_EDGE('',*,*,${e},${same ? '.T.' : '.F.'})`)).join(',')}))`);
    return add(`ADVANCED_FACE('',(${add(`FACE_OUTER_BOUND('',${loop},.T.)`)}),${add(`PLANE('',${frame(origin, n3, across)})`)},.T.)`);
  };
  const faces = [
    face(eLow.map((e) => [e, false]).reverse(), low[0], [0, 0, -1], [1, 0, 0]),
    face(eHigh.map((e) => [e, true]), high[0], [0, 0, 1], [1, 0, 0]),
    ...low.map((p, i) => {
      const q = low[next(i)], dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
      return face([[eLow[i], true], [eUp[next(i)], true], [eHigh[i], false], [eUp[i], false]], p, [dy / len, -dx / len, 0], [dx / len, dy / len, 0]);
    }),
  ];
  const solid = add(`MANIFOLD_SOLID_BREP('${name}',${add(`CLOSED_SHELL('',(${faces.join(',')}))`)})`);
  const rep = add(`ADVANCED_BREP_SHAPE_REPRESENTATION('${name}',(${frame([0, 0, 0], [0, 0, 1], [1, 0, 0])},${solid}),${context})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(${shape},${rep})`);
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nFILE_NAME('${name}.step','2026-01-01T00:00:00',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
}

/** Area, centroid and second moments of an outline about its centroid, by the textbook sums. */
function polygonFacts(ring) {
  let A = 0, sx = 0, sy = 0, ixx = 0, iyy = 0, ixy = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], a = p[0] * q[1] - q[0] * p[1];
    A += a / 2; sx += (p[0] + q[0]) * a / 6; sy += (p[1] + q[1]) * a / 6;
    ixx += (p[1] ** 2 + p[1] * q[1] + q[1] ** 2) * a / 12; iyy += (p[0] ** 2 + p[0] * q[0] + q[0] ** 2) * a / 12;
    ixy += (p[0] * q[1] + 2 * p[0] * p[1] + 2 * q[0] * q[1] + q[0] * p[1]) * a / 24;
  });
  const cx = sx / A, cy = sy / A;
  return { A, cx, cy, Ix: ixx - A * cy * cy, Iy: iyy - A * cx * cx, Ixy: ixy - A * cx * cy };
}

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const ANGLE = [[0, 0], [60, 0], [60, 6], [6, 6], [6, 40], [0, 40]];

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-section-'));
  const file = (name, data) => { const f = path.join(tmp, name); fs.writeFileSync(f, data); return f; };
  const circle = (r, n, cx = 0, cy = 0) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]);
  const files = {
    // a box tube 100 wide, 60 tall, wall 5, 300 long along x: section in y and z
    tube: file('box-tube.stl', stlBinary(prism(rect(-50, -30, 50, 30), [rect(-45, -25, 45, 25).reverse()], 300, [1, 2, 0]))),
    // a round bar of 40 across, 100 long along z, in a text STL
    bar: file('round-bar.stl', stlAscii(prism(circle(20, 96), [], 100), 'bar')),
    // a block with a square rod beside it, as two objects
    pair: file('block-and-rod.obj', obj([['Block', prism(rect(0, 0, 40, 40), [], 100)], ['Rod', prism(rect(50, 0, 60, 10), [], 100)]])),
    // a block 20 by 30 by 40, in inches, moved 5 along x by the file's own placement
    block: file('block.3mf', threeMf(prism(rect(0, 0, 20, 30), [], 40), 'inch')),
    angle: file('angle.step', stepPrism(ANGLE, 100, 'angle', false)),
    angleMetres: file('angle-metres.stp', stepPrism(ANGLE, 100, 'angle', true)),
    plate: file('plate.dxf', ['0', 'SECTION', '2', 'ENTITIES',
      '0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1', '10', '0', '20', '0', '10', '100', '20', '0', '10', '100', '20', '60', '10', '0', '20', '60',
      '0', 'CIRCLE', '8', '0', '10', '50', '20', '30', '40', '10', '0', 'ENDSEC', '0', 'EOF'].join('\n')),
    tee: file('tee.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0H80V10H45V70H35V10H0Z"/></svg>'),
    broken: file('broken.stl', 'solid nothing\nthis is not a model\n'),
    other: file('notes.txt', 'not a model either\n'),
  };

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  const url = process.env.TBX_URL || 'http://localhost:5173/';
  await page.goto(url);
  await page.waitForSelector('.tree.project');
  const log = (k, v) => console.log(k.padEnd(58), v);
  let failed = 0;
  const expect = (what, ok, detail = '') => { if (!ok) failed++; log(`${ok ? 'ok  ' : 'FAIL'} ${what}`, detail); };
  const near = (what, got, want, rel = 1e-3) => expect(what, Math.abs(got - want) <= rel * Math.max(Math.abs(want), 1e-9), `${got} (expected ${Number(want.toPrecision(6))})`);
  /** A value from the properties panel, as a number: "15.58 ×10⁶ mm⁴" reads as 15580000. */
  const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
  const num = (text) => { const m = text.replace('−', '-').match(/^(-?[\d.]+(?:e-?\d+)?)(?: ×10([⁰¹²³⁴⁵⁶⁷⁸⁹]+))?/); return m ? parseFloat(m[1]) * 10 ** (m[2] ? +[...m[2]].map((c) => SUP.indexOf(c)).join('') : 0) : NaN; };
  const prop = async (label) => page.locator('.kv span', { hasText: new RegExp(`^${label}$`) }).first().locator('xpath=following-sibling::span[1]').innerText();
  const value = async (label) => num(await prop(label));
  const setField = async (label, v) => { const el = page.getByLabel(label, { exact: true }); await el.fill(String(v)); await el.press('Enter'); await page.waitForTimeout(120); };
  const tool = (name) => page.locator('.ribbon').getByRole('button', { name, exact: true }).click();
  const status = async () => (await page.locator('.status').innerText()).replace(/\s+/g, ' ');
  const tree = async () => (await page.locator('.tree.model li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  const toast = async () => (await page.locator('.notice').last().innerText().catch(() => '')).replace(/\s+/g, ' ');
  const messages = async () => (await page.locator('.side.right .msg, .inspector .msg, .msg').allInnerTexts()).join(' / ').replace(/\s+/g, ' ');
  const menu = async (item) => { await page.locator('.titlebar').getByRole('button', { name: 'File' }).click(); await page.getByRole('menuitem', { name: item }).click(); };
  const grab = async (act) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), act()]); return { name: d.suggestedFilename(), path: await d.path() }; };
  /** Open a file and wait until the section has been cut and its torsion worked out. */
  const bring = async (f, settle = true) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tool('Open file')]);
    await chooser.setFiles(f);
    if (settle) await settled();
  };
  const settled = async (timeout = 90000) => {
    await page.waitForFunction(() => !document.querySelector('.canvas-msg.info') && [...document.querySelectorAll('.kv span')].some((s) => s.textContent === 'Torsion constant' && /\d/.test(s.nextElementSibling.textContent)), null, { timeout });
    await page.waitForTimeout(150);
  };
  const fresh = async () => {
    await page.getByRole('button', { name: 'Add to project' }).click();
    await page.getByRole('menuitem', { name: 'New CAD section' }).click();
    await page.waitForSelector('.canvas.split');
  };

  // ---- the worked example ----
  await page.locator('.tree.project li', { hasText: 'Tapered arm' }).click();
  await settled();
  expect('example opens with its model', /276 faces/.test(await status()), await status());
  // 120 wide; 220 tall at the root tapering to 110 over 1200; wall 6, a web of 6, corners rounded 12 outside
  const tall = (x) => 220 - (110 * x) / 1200;
  const armArea = (h) => 120 * h - (4 - Math.PI) * 144 - 2 * (108 * (h / 2 - 9) - (4 - Math.PI) * 36);
  near('area at 400', await value('Area'), armArea(tall(400)), 2e-3);
  near('height at 400', await value('Height'), tall(400));
  near('centroid is on the middle', await value('Centroid from the bottom'), tall(400) / 2);
  near('volume of the arm', await value('Volume'), (armArea(220) + armArea(110)) / 2 * 1200 / 1000, 4e-3);
  expect('the example is a closed solid', !/not closed|one side only/.test(await messages()), '');
  const jExample = await value('Torsion constant');
  // Bredt for the outer wall alone (the web between two equal cells carries no shear flow)
  const bredt = (4 * (114 * (tall(400) - 6)) ** 2 * 6) / (2 * (114 + tall(400) - 6));
  near('torsion constant, against thin-wall theory', jExample, bredt, 0.08);

  await setField('Position', 1000);
  await settled();
  near('height at 1000', await value('Height'), tall(1000));
  expect('status names the plane', /X = 1000 mm/.test(await status()), await status());
  await page.keyboard.press('Escape');
  await page.locator('.pane.cut').click();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(200);
  near('arrow key steps the plane back', num(await page.getByLabel('Position', { exact: true }).inputValue()), 1000 - 1200 * (1 - 2e-4) / 200, 1e-3);
  await tool('Undo'); await tool('Undo');
  await page.waitForTimeout(200);
  near('two undos return to 400', num(await page.getByLabel('Position', { exact: true }).inputValue()), 400);

  // drag the plane by its arrow, found in a picture of the front view as the topmost amber thing
  await page.getByRole('button', { name: 'Front', exact: true }).click();
  await page.waitForTimeout(400);
  const pane = await page.locator('.pane.model').boundingBox();
  const shot = (await page.screenshot({ clip: pane })).toString('base64');
  const tip = await page.evaluate(async (b64) => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    for (let y = 44; y < c.height; y++) { const xs = []; for (let x = 0; x < c.width; x++) { const i = 4 * (y * c.width + x); if (Math.abs(d[i] - 240) < 12 && Math.abs(d[i + 1] - 166) < 12 && Math.abs(d[i + 2] - 58) < 14) xs.push(x); } if (xs.length >= 3) return { x: xs[Math.floor(xs.length / 2)], y: y + 3 }; }
    return null;
  }, shot);
  expect('the arrow on the plane is drawn', !!tip, JSON.stringify(tip));
  if (tip) {
    await page.mouse.move(pane.x + tip.x, pane.y + tip.y);
    await page.mouse.down();
    await page.mouse.move(pane.x + tip.x + 60, pane.y + tip.y + 5, { steps: 6 });
    await page.mouse.move(pane.x + tip.x + 120, pane.y + tip.y, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const moved = num(await page.getByLabel('Position', { exact: true }).inputValue());
    expect('dragging the arrow moves the plane along x', moved > 480 && moved < 1190, String(moved));
    near('and the section follows', await value('Height'), tall(moved), 2e-3);
    await tool('Undo');
    await page.waitForTimeout(200);
    near('one undo takes the whole drag back', num(await page.getByLabel('Position', { exact: true }).inputValue()), 400);
  }

  await setField('Tilt about y', 30);
  await settled();
  near('a plane swung 30° cuts the arm wider', await value('Width'), 120 / Math.cos(Math.PI / 6), 1e-3);
  await page.getByRole('button', { name: 'Square up' }).click();
  await settled();
  near('squared up again', await value('Width'), 120);
  const ixBefore = await value('Second moment, x axis'), iyBefore = await value('Second moment, y axis');
  await tool('Turn');
  await settled();
  near('turned a quarter: width is the old height', await value('Width'), tall(400));
  near('and the second moments swap', await value('Second moment, x axis'), iyBefore, 1e-3);
  near('', await value('Second moment, y axis'), ixBefore, 1e-3);
  await tool('Undo');
  await page.locator('.canvas-bar.right').getByRole('button', { name: 'Section', exact: true }).click();
  expect('section-only view hides the model', !(await page.locator('.pane.model').isVisible()) && await page.locator('.pane.cut').isVisible());
  await page.locator('.canvas-bar.right').getByRole('button', { name: 'Both', exact: true }).click();
  await page.screenshot({ path: path.join(tmp, 'example.png') });

  // ---- a binary STL: box tube ----
  await fresh();
  expect('a new section starts empty', /Open a model/.test(await page.locator('.canvas-empty').innerText()), '');
  await bring(files.tube);
  expect('STL read; plane across the longest side', /X = 150 mm/.test(await status()), await status());
  near('tube area', await value('Area'), 100 * 60 - 90 * 50);
  near('tube Ix', await value('Second moment, x axis'), (100 * 60 ** 3 - 90 * 50 ** 3) / 12);
  near('tube Iy', await value('Second moment, y axis'), (60 * 100 ** 3 - 50 * 90 ** 3) / 12);
  near('tube Zx', await value('Section modulus x, top'), (100 * 60 ** 3 - 90 * 50 ** 3) / 12 / 30);
  near('tube plastic modulus', await value('Plastic modulus, x axis'), (100 * 60 ** 2 - 90 * 50 ** 2) / 4);
  near('tube J, against Bredt', await value('Torsion constant'), (4 * (95 * 55) ** 2 * 5) / (2 * (95 + 55)), 0.06);
  near('tube volume', await value('Volume'), 1500 * 300 / 1000);
  near('tube mass in 6061', await value('Mass'), 1500e-6 * 0.3 * 2700, 2e-3);
  near('mass per length', await value('Mass per length'), 1500e-6 * 2700, 2e-3);
  expect('named after the file', (await tree())[0] === 'box-tube', (await tree()).join(' | '));
  await page.getByLabel('File units', { exact: true }).selectOption('in');
  await settled();
  near('as inches, the area is in square inches', await value('Area'), 1500 * 25.4 ** 2, 1e-3);
  await tool('Undo');
  await settled();

  // ---- a text STL: round bar, cut across z ----
  await bring(files.bar);
  expect('plane across z for an upright bar', /Z = 50 mm/.test(await status()), await status());
  const poly = (Math.sin((2 * Math.PI) / 96) / ((2 * Math.PI) / 96));
  near('bar area (96 flats)', await value('Area'), Math.PI * 400 * poly, 1e-3);
  near('bar Ix', await value('Second moment, x axis'), (Math.PI * 20 ** 4) / 4, 4e-3);
  near('bar J is the polar moment', await value('Torsion constant'), (Math.PI * 20 ** 4) / 2, 6e-3);

  // ---- OBJ with two parts ----
  await bring(files.pair);
  expect('two parts listed', (await tree()).filter((t) => /^(Block|Rod)/.test(t)).length === 2, (await tree()).join(' | '));
  near('both parts cut', await value('Area'), 1700);
  expect('two pieces noted', /2 separate pieces/.test(await messages()), '');
  await page.locator('.tree.model li', { hasText: /^Rod/ }).click();
  await settled();
  near('rod hidden: the block alone', await value('Area'), 1600);
  near('volume follows the parts showing', await value('Volume'), 160);
  near('block J (square bar)', await value('Torsion constant'), 0.1406 * 40 ** 4, 4e-3);
  await page.locator('.tree.model li', { hasText: 'Show all' }).click();
  await settled();
  near('shown again', await value('Area'), 1700);

  // ---- 3MF, in inches, with a placement ----
  await bring(files.block);
  expect('3MF units come from the file', /inches, from the file/.test(await toast()), await toast());
  expect('3MF placed 5 in along x; cut across z', /Z = 508 mm/.test(await status()), await status());
  near('3MF block area', await value('Area'), 20 * 30 * 25.4 ** 2, 1e-3);
  await page.locator('.titlebar').getByRole('button', { name: 'in, lbf' }).click();
  near('in inch units', await value('Area'), 600, 1e-3);
  await page.locator('.titlebar').getByRole('button', { name: 'mm, N' }).click();

  // ---- STEP ----
  const facts = polygonFacts(ANGLE);
  for (const [f, label] of [[files.angle, 'STEP in millimetres'], [files.angleMetres, 'STEP in metres']]) {
    const t0 = Date.now();
    await bring(f);
    log(`     ${label} read in`, `${Date.now() - t0} ms`);
    expect(`${label}: cut across z`, /Z = 50 mm/.test(await status()), await status());
    near(`${label}: area`, await value('Area'), facts.A);
    near(`${label}: Ix`, await value('Second moment, x axis'), facts.Ix);
    near(`${label}: product of inertia`, await value('Product of inertia'), facts.Ixy, 2e-3);
    near(`${label}: centroid`, await value('Centroid from the left'), facts.cx);
  }
  const theta = (0.5 * Math.atan2(-2 * facts.Ixy, facts.Ix - facts.Iy) * 180) / Math.PI;
  near('angle: principal axis', await value('Axis 1 from x'), theta, 2e-3);
  expect('principal axes drawn', await page.locator('.pane.cut .x-principal').count() === 1);
  // the shear centre of an angle is where the middle lines of its legs meet
  const sx = await value('Shear centre, x from centroid') + facts.cx, sy = await value('Shear centre, y from centroid') + facts.cy;
  expect('angle: shear centre at the heel', Math.hypot(sx - 3, sy - 3) < 1.6, `${sx.toFixed(2)}, ${sy.toFixed(2)}`);
  near('angle: J of two thin legs', await value('Torsion constant'), ((60 + 40 - 6) * 6 ** 3) / 3, 0.08);
  await page.screenshot({ path: path.join(tmp, 'angle.png') });

  // ---- hand it to a beam ----
  const ixAngle = await value('Second moment, x axis');
  await page.getByRole('button', { name: 'Use in a new beam' }).click();
  await page.waitForSelector('.tree.project li.on:has-text("as a beam")');
  expect('a beam opens with the section', /From CAD: angle/.test(await page.getByLabel('Section', { exact: true }).locator('option:checked').innerText()), '');
  near('the beam has the same second moment', num(await page.locator('.props .lbl', { hasText: 'Second moment' }).locator('xpath=following-sibling::*[1]').innerText()), ixAngle, 2e-3);
  await page.locator('.tree.project li', { hasText: /^angle/ }).first().click();
  await settled();

  // ---- drawings ----
  await bring(files.plate);
  near('DXF plate with a hole: area', await value('Area'), 6000 - Math.PI * 100, 2e-3);
  near('DXF plate: Ix', await value('Second moment, x axis'), (100 * 60 ** 3) / 12 - (Math.PI * 10 ** 4) / 4, 2e-3);
  expect('a drawing shows no model pane', !(await page.locator('.pane.model').count()), '');
  await bring(files.tee);
  near('SVG tee: area', await value('Area'), 80 * 10 + 10 * 60);
  near('SVG tee: centroid from the bottom', await value('Centroid from the bottom'), 70 - (800 * 5 + 600 * 40) / 1400);

  // ---- files that cannot be read ----
  await bring(files.other, false);
  await page.waitForTimeout(300);
  expect('an unknown kind of file is refused in words', /cannot be read here/.test(await toast()), await toast());
  await bring(files.broken, false);
  await page.waitForTimeout(500);
  expect('a broken STL is refused in words', (await toast()).length > 10 && !/tee/.test(await toast()), await toast());
  near('and the section in hand is untouched', await value('Area'), 1400);

  // ---- exports ----
  await tool('Undo'); await tool('Undo');   // back to the angle from the STEP file
  await settled();
  near('undo returns to the STEP model', await value('Area'), facts.A);
  const sheet = await grab(() => menu('Export drawing sheet (SVG)'));
  const svg = fs.readFileSync(sheet.path, 'utf8');
  expect('sheet shows the cut, its properties and the model', svg.includes('x-cut') && svg.includes('Torsion constant') && svg.includes('Where the section is taken') && /Scale \d+ : 1|Scale 1 : \d+/.test(svg), sheet.name);
  const png = await grab(() => menu('Export drawing sheet (PNG)'));
  expect('sheet as a picture', fs.statSync(png.path).size > 30000, `${png.name} ${fs.statSync(png.path).size} bytes`);
  const dxf = fs.readFileSync((await grab(() => menu('Export section outline (DXF)'))).path, 'utf8');
  expect('outline as DXF', (dxf.match(/POLYLINE/g) || []).length === 1 && (dxf.match(/VERTEX/g) || []).length === 6, '');
  const outline = fs.readFileSync((await grab(() => menu('Export section outline (SVG)'))).path, 'utf8');
  expect('outline as SVG, in millimetres', /width="60\.0000mm" height="40\.0000mm"/.test(outline), outline.slice(60, 150));
  const csvFile = fs.readFileSync((await grab(() => menu('Export properties (CSV)'))).path, 'utf8');
  const csvArea = csvFile.split(/\r?\n/).find((l) => l.includes('"Area"'));
  expect('properties as CSV, in plain numbers', !!csvArea && Math.abs(parseFloat(csvArea.split(',')[2].replace(/"/g, '')) - facts.A) < 0.01 && csvFile.includes('Whole model'), csvArea);
  const pic = await grab(() => menu('Export picture of the model (PNG)'));
  expect('picture of the model', fs.statSync(pic.path).size > 3000, `${fs.statSync(pic.path).size} bytes`);
  await page.evaluate(() => { window.print = () => { window.__printed = document.querySelector('.print-root')?.innerText ?? ''; }; });
  await tool('Report');
  const printed = await page.evaluate(() => window.__printed || '');
  expect('report', /Where the section is taken/.test(printed) && /angle-metres\.stp/.test(printed) && /Torsion constant/.test(printed), `${printed.length} characters`);

  // ---- kept across a reload, and carried in a project file ----
  await page.waitForTimeout(900);
  await page.reload();
  await page.waitForSelector('.tree.project');
  await page.locator('.tree.project li', { hasText: /^angle/ }).first().click();
  await settled();
  expect('after a reload the model is still there', /faces/.test(await status()) && Math.abs(await value('Area') - facts.A) < 0.5, await status());

  const proj = await grab(async () => { await page.locator('.titlebar').getByRole('button', { name: 'Project', exact: true }).click(); await page.getByRole('menuitem', { name: /Save project file/ }).click(); });
  const saved = JSON.parse(fs.readFileSync(proj.path, 'utf8'));
  expect('project file carries its models', saved.models && Object.keys(saved.models).length >= 1, `${Object.keys(saved.models || {}).length} models, ${(fs.statSync(proj.path).size / 1024).toFixed(0)} kB`);
  const projPath = path.join(tmp, 'carried.tbxproj');
  fs.copyFileSync(proj.path, projPath);

  const other = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page2 = await other.newPage();
  page2.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page2.on('pageerror', (e) => errors.push(String(e)));
  await page2.goto(url);
  await page2.waitForSelector('.tree.project');
  const [chooser] = await Promise.all([page2.waitForEvent('filechooser'), (async () => { await page2.locator('.titlebar').getByRole('button', { name: 'Project', exact: true }).click(); await page2.getByRole('menuitem', { name: /Open project/ }).click(); })()]);
  await chooser.setFiles(projPath);
  await page2.locator('.tree.project li', { hasText: /^angle/ }).first().click();
  await page2.waitForFunction(() => /faces/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined);
  const status2 = (await page2.locator('.status').innerText()).replace(/\s+/g, ' ');
  expect('on another computer the project opens with its model', /faces/.test(status2), status2);
  await page2.getByLabel('Position', { exact: true }).fill('20');
  await page2.getByLabel('Position', { exact: true }).press('Enter');
  await page2.waitForTimeout(600);
  expect('and it can be cut there', /Z = 20 mm/.test((await page2.locator('.status').innerText()).replace(/\s+/g, ' ')), '');
  await other.close();

  log('console errors', errors.length ? errors.join('\n') : 'none');
  log('screenshots and files', tmp);
  await browser.close();
  if (failed || errors.length) { console.log(`\n${failed} failed`); process.exit(1); }
  console.log('\nall section checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
