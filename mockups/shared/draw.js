// Shared drawing content for the three style drafts.
// Emits unstyled SVG markup with class names; each draft's CSS decides how it looks.
(function () {
  const f = (n) => (Math.round(n * 100) / 100).toString();

  // ---- gearbox model (mm) -------------------------------------------------
  const shafts = [
    { id: 'in', y: 0, segs: [[-45, -6, 18], [-6, 16, 20], [16, 62, 25], [62, 138, 22], [138, 156, 20]] },
    { id: 'mid', y: 72, segs: [[-2, 17, 25], [17, 62, 30], [62, 82, 36], [82, 137, 30], [137, 156, 25]] },
    { id: 'out', y: 177, segs: [[-2, 19, 40], [19, 80, 46], [80, 86, 54], [86, 137, 45], [137, 157, 40], [157, 215, 35]] },
  ];
  const gears = [
    { id: 'g1', y: 0, x0: 30, x1: 58, z: 18, m: 2, bore: 25 },
    { id: 'g2', y: 72, x0: 31, x1: 57, z: 54, m: 2, bore: 30 },
    { id: 'g3', y: 72, x0: 85, x1: 125, z: 20, m: 2.5, bore: 30, sel: true },
    { id: 'g4', y: 177, x0: 87, x1: 123, z: 64, m: 2.5, bore: 45 },
  ];
  const bearings = [
    { y: 0, x0: 0, x1: 14, bore: 20, od: 47, name: '6204' },
    { y: 0, x0: 140, x1: 154, bore: 20, od: 47, name: '6204' },
    { y: 72, x0: 0, x1: 15, bore: 25, od: 52, name: '6205' },
    { y: 72, x0: 139, x1: 154, bore: 25, od: 52, name: '6205' },
    { y: 177, x0: 0, x1: 18, bore: 40, od: 80, name: '6208' },
    { y: 177, x0: 138, x1: 156, bore: 40, od: 80, name: '6208' },
  ];

  function shaftPath(s) {
    let top = '', bot = '';
    s.segs.forEach(([x0, x1, d], i) => {
      top += `${i ? 'L' : 'M'}${f(x0)} ${f(s.y - d / 2)} L${f(x1)} ${f(s.y - d / 2)} `;
    });
    [...s.segs].reverse().forEach(([x0, x1, d]) => {
      bot += `L${f(x1)} ${f(s.y + d / 2)} L${f(x0)} ${f(s.y + d / 2)} `;
    });
    let steps = '';
    s.segs.slice(1).forEach(([x0]) => {
      const dmax = Math.max(...s.segs.map((g) => g[2]));
      steps += `M${f(x0)} ${f(s.y - dmax / 2)} `; // placeholder move, real step lines below
    });
    let shoulders = '';
    for (let i = 1; i < s.segs.length; i++) {
      const d = Math.min(s.segs[i][2], s.segs[i - 1][2]);
      const x = s.segs[i][0];
      shoulders += `<line class="shaft-step" x1="${f(x)}" y1="${f(s.y - d / 2)}" x2="${f(x)}" y2="${f(s.y + d / 2)}"/>`;
    }
    const xa = s.segs[0][0] - 9, xb = s.segs[s.segs.length - 1][1] + 9;
    return `<path class="shaft" d="${top}${bot}Z"/>${shoulders}` +
      `<line class="cl" x1="${f(xa)}" y1="${s.y}" x2="${f(xb)}" y2="${s.y}"/>`;
  }

  function gearSection(g) {
    const r = (g.z * g.m) / 2, tip = r + g.m, root = r - 1.25 * g.m, w = g.x1 - g.x0;
    const half = (sgn) => {
      const yb0 = g.y + sgn * (g.bore / 2), yb1 = g.y + sgn * root, yt = g.y + sgn * tip, yp = g.y + sgn * r;
      const R = (a, b, cls) => `<rect class="${cls}" x="${g.x0}" y="${f(Math.min(a, b))}" width="${w}" height="${f(Math.abs(b - a))}"/>`;
      return R(yb0, yb1, 'gear-body') + R(yb1, yt, 'gear-teeth') +
        `<line class="pitch" x1="${g.x0 - 4}" y1="${f(yp)}" x2="${g.x1 + 4}" y2="${f(yp)}"/>`;
    };
    return `<g class="gear${g.sel ? ' sel' : ''}" data-id="${g.id}">${half(-1)}${half(1)}</g>`;
  }

  function bearingSection(b) {
    const w = b.x1 - b.x0, t = (b.od - b.bore) / 2, ring = t * 0.3, cx = b.x0 + w / 2;
    const half = (sgn) => {
      const yi = b.y + sgn * (b.bore / 2), yo = b.y + sgn * (b.od / 2), ym = (yi + yo) / 2;
      const y = Math.min(yi, yo);
      return `<rect class="brg" x="${b.x0}" y="${f(y)}" width="${w}" height="${f(t)}"/>` +
        `<line class="brg-ring" x1="${b.x0}" y1="${f(yi + sgn * ring)}" x2="${b.x1}" y2="${f(yi + sgn * ring)}"/>` +
        `<line class="brg-ring" x1="${b.x0}" y1="${f(yo - sgn * ring)}" x2="${b.x1}" y2="${f(yo - sgn * ring)}"/>` +
        `<circle class="brg-ball" cx="${f(cx)}" cy="${f(ym)}" r="${f(t * 0.3)}"/>`;
    };
    return `<g class="bearing">${half(-1)}${half(1)}</g>`;
  }

  function housing() {
    const top = -52, bot = 268;
    const wall = (x0, x1) => {
      // wall pieces between bearing bores
      const cuts = bearings.filter((b) => b.x0 >= x0 - 6 && b.x1 <= x1 + 6).map((b) => [b.y - b.od / 2, b.y + b.od / 2]).sort((a, b) => a[0] - b[0]);
      let y = top, out = '';
      cuts.forEach(([a, b]) => { out += `<rect class="housing" x="${x0}" y="${f(y)}" width="${x1 - x0}" height="${f(a - y)}"/>`; y = b; });
      out += `<rect class="housing" x="${x0}" y="${f(y)}" width="${x1 - x0}" height="${f(bot - y)}"/>`;
      return out;
    };
    return wall(-4, 19) + wall(136, 159) +
      `<rect class="housing" x="19" y="${top}" width="117" height="7"/>` +
      `<rect class="housing" x="19" y="${bot - 7}" width="117" height="7"/>`;
  }

  function dimV(x, y0, y1, label) {
    return `<g class="dim"><line x1="${x}" y1="${y0}" x2="${x}" y2="${y1}"/>` +
      `<line x1="${x - 5}" y1="${y0}" x2="${x + 12}" y2="${y0}"/><line x1="${x - 5}" y1="${y1}" x2="${x + 12}" y2="${y1}"/>` +
      `<path class="arrow" d="M${x} ${y0} l-1.6 5.5 h3.2z M${x} ${y1} l-1.6 -5.5 h3.2z"/>` +
      `<text x="${x - 4}" y="${(y0 + y1) / 2}" text-anchor="middle" transform="rotate(-90 ${x - 4} ${(y0 + y1) / 2})">${label}</text></g>`;
  }
  function dimH(y, x0, x1, label) {
    return `<g class="dim"><line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}"/>` +
      `<line x1="${x0}" y1="${y - 12}" x2="${x0}" y2="${y + 5}"/><line x1="${x1}" y1="${y - 12}" x2="${x1}" y2="${y + 5}"/>` +
      `<path class="arrow" d="M${x0} ${y} l5.5 -1.6 v3.2z M${x1} ${y} l-5.5 -1.6 v3.2z"/>` +
      `<text x="${(x0 + x1) / 2}" y="${y - 3}" text-anchor="middle">${label}</text></g>`;
  }
  function callout(x, y, tx, ty, text, cls = '') {
    const anchor = tx < x ? 'end' : 'start';
    const ex = tx < x ? tx + 2 : tx - 2;
    return `<g class="callout ${cls}"><path d="M${x} ${y} L${ex} ${ty}"/><circle cx="${x}" cy="${y}" r="1.1"/>` +
      `<text x="${tx}" y="${ty + 2}" text-anchor="${anchor}">${text}</text></g>`;
  }

  function toothedPath(cx, cy, z, m, phase) {
    const r = (z * m) / 2, rt = r + m, rr = r - 1.25 * m, p = (2 * Math.PI) / z;
    let d = '';
    for (let i = 0; i < z; i++) {
      const a = phase + i * p;
      const pts = [[-0.5, rr], [-0.3, rr], [-0.13, rt], [0.13, rt], [0.3, rr], [0.5, rr]];
      pts.forEach(([k, rad], j) => {
        const t = a + k * p;
        d += `${i === 0 && j === 0 ? 'M' : 'L'}${f(cx + rad * Math.cos(t))} ${f(cy + rad * Math.sin(t))} `;
      });
    }
    return d + 'Z';
  }

  function endView(cx) {
    let out = '';
    const down = Math.PI / 2;
    const draw = (g, phase, extra = '') => {
      const r = (g.z * g.m) / 2;
      out += `<g class="gear end${g.sel ? ' sel' : ''}${extra}"><path class="gear-face" d="${toothedPath(cx, g.y, g.z, g.m, phase)}"/>` +
        `<circle class="pitch" cx="${cx}" cy="${g.y}" r="${r}"/>` +
        `<circle class="bore" cx="${cx}" cy="${g.y}" r="${g.bore / 2}"/></g>`;
    };
    draw(gears[3], -down + Math.PI / gears[3].z);
    draw(gears[1], -down + Math.PI / gears[1].z);
    draw(gears[2], down, ' front');
    draw(gears[0], down);
    out += `<line class="cl" x1="${cx}" y1="-32" x2="${cx}" y2="270"/>`;
    [0, 72, 177].forEach((y, i) => {
      const half = [30, 68, 95][i];
      out += `<line class="cl" x1="${cx - half}" y1="${y}" x2="${cx + half}" y2="${y}"/>`;
    });
    return out;
  }

  function gearbox() {
    const defs = `<defs>
      <pattern id="hatchA" width="3.2" height="3.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="hatch-line" x1="0" y1="0" x2="0" y2="3.2"/></pattern>
      <pattern id="hatchB" width="3.2" height="3.2" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><line class="hatch-line" x1="0" y1="0" x2="0" y2="3.2"/></pattern>
      <pattern id="hatchC" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="hatch-line" x1="0" y1="0" x2="0" y2="5"/></pattern>
    </defs>`;
    const cx = 335;
    const body = `<g class="section">${housing()}${shafts.map(shaftPath).join('')}${gears.map(gearSection).join('')}${bearings.map(bearingSection).join('')}</g>` +
      `<g class="endview">${endView(cx)}</g>` +
      dimV(-62, 0, 72, '72') + dimV(-62, 72, 177, '105') + dimH(292, -4, 159, '163') +
      callout(44, -20, 70, -40, 'z 18 · m 2') +
      callout(33, 112, -10, 128, 'z 54 · m 2') +
      callout(105, 47, 178, 36, 'z 20 · m 2.5', 'sel') +
      callout(105, 255, 178, 262, 'z 64 · m 2.5') +
      callout(152, -22, 178, -30, '6204') +
      callout(152, 98, 178, 108, '6205') +
      callout(154, 138, 178, 132, '6208') +
      `<text class="view-title" x="77" y="-62" text-anchor="middle">Section A–A</text>` +
      `<text class="view-title" x="${cx}" y="-62" text-anchor="middle">End view</text>` +
      `<g class="flag"><circle cx="105" cy="97" r="6.5"/><text x="105" y="99.2" text-anchor="middle">!</text></g>`;
    return `<svg class="draw" viewBox="-84 -76 512 384" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">${defs}${body}</svg>`;
  }

  // ---- beam model ----------------------------------------------------------
  const L = 2.4, X0 = 22, PX = 316 / L;
  const sx = (x) => X0 + x * PX;
  const V = (x) => (x < 0.8 ? 1.98 : x < 1.2 ? -1.02 : x < 2.0 ? -1.02 - 1.5 * (x - 1.2) : 1.8 - 1.5 * (x - 1.2));
  function samples() {
    const n = 240, xs = [], vs = [], ms = [];
    let M = 0;
    for (let i = 0; i <= n; i++) {
      const x = (L * i) / n;
      if (i) M += V(x - L / n / 2) * (L / n);
      xs.push(x); vs.push(V(Math.min(x, L - 1e-6))); ms.push(M);
    }
    return { xs, vs, ms };
  }

  function beam() {
    const y = 78;
    let udl = '';
    for (let x = 1.2; x <= 2.401; x += 0.15) udl += `<path class="load-udl" d="M${f(sx(x))} ${y - 30} V${y - 7}"/><path class="load-head udl" d="M${f(sx(x))} ${y - 5} l-2.6 -6 h5.2z"/>`;
    return `<svg class="draw beam" viewBox="0 0 360 128" xmlns="http://www.w3.org/2000/svg">
      <rect class="beam-body" x="${sx(0)}" y="${y - 5}" width="${sx(L) - sx(0)}" height="10"/>
      <path class="support" d="M${sx(0)} ${y + 5} l-10 16 h20z"/><path class="ground" d="M${sx(0) - 15} ${y + 22} h30"/>
      <path class="support" d="M${f(sx(2))} ${y + 5} l-10 14 h20z"/><circle class="support" cx="${f(sx(2) - 6)}" cy="${y + 22}" r="2.6"/><circle class="support" cx="${f(sx(2) + 6)}" cy="${y + 22}" r="2.6"/><path class="ground" d="M${f(sx(2) - 15)} ${y + 26} h30"/>
      <path class="load-pt" d="M${f(sx(0.8))} ${y - 52} V${y - 9}"/><path class="load-head" d="M${f(sx(0.8))} ${y - 5} l-4 -9 h8z"/>
      <text class="load-lbl" x="${f(sx(0.8) + 6)}" y="${y - 44}">3.0 kN</text>
      <path class="load-udl top" d="M${f(sx(1.2))} ${y - 30} H${f(sx(2.4))}"/>${udl}
      <text class="load-lbl udl" x="${f(sx(1.8))}" y="${y - 36}" text-anchor="middle">1.5 kN/m</text>
      <g class="dim small"><line x1="${sx(0)}" y1="118" x2="${f(sx(2))}" y2="118"/><line x1="${f(sx(2))}" y1="118" x2="${sx(L)}" y2="118"/>
        <line x1="${sx(0)}" y1="112" x2="${sx(0)}" y2="123"/><line x1="${f(sx(2))}" y1="112" x2="${f(sx(2))}" y2="123"/><line x1="${sx(L)}" y1="112" x2="${sx(L)}" y2="123"/>
        <text x="${f(sx(1))}" y="114" text-anchor="middle">2000</text><text x="${f(sx(2.2))}" y="114" text-anchor="middle">400</text></g>
    </svg>`;
  }

  function chart(kind) {
    const { xs, vs, ms } = samples();
    const data = kind === 'shear' ? vs : ms.map((m) => -m); // moment drawn sagging-down
    const max = Math.max(...data.map(Math.abs)), h = 30, y0 = 40;
    let d = `M${sx(0)} ${y0} `;
    data.forEach((v, i) => { d += `L${f(sx(xs[i]))} ${f(y0 - (v / max) * h)} `; });
    d += `L${sx(L)} ${y0} Z`;
    const peak = kind === 'shear' ? '−2.22 kN' : '1.58 kN·m';
    const px = kind === 'shear' ? sx(2.0) - 4 : sx(0.8);
    const py = kind === 'shear' ? y0 + h + 4 : y0 + h + 10;
    return `<svg class="draw chart ${kind}" viewBox="0 0 360 86" xmlns="http://www.w3.org/2000/svg">
      <path class="chart-area" d="${d}"/><line class="chart-axis" x1="${sx(0)}" y1="${y0}" x2="${sx(L)}" y2="${y0}"/>
      <text class="chart-peak" x="${f(px)}" y="${f(py)}" text-anchor="${kind === 'shear' ? 'end' : 'middle'}">${peak}</text></svg>`;
  }

  // ---- small glyphs --------------------------------------------------------
  const I = (inner) => `<svg class="ico" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  const icons = {
    select: I('<path d="M5 3l9 7-4.2.8L8 15z"/>'),
    shaft: I('<path d="M2 8h4V6h6v2h6v4h-6v2H6v-2H2z"/><path d="M1 10h18" stroke-dasharray="2 1.5" stroke-width=".8"/>'),
    gear: I(`<path d="${toothedPath(10, 10, 9, 1.55, 0)}"/><circle cx="10" cy="10" r="2.2"/>`),
    helical: I(`<path d="${toothedPath(10, 10, 9, 1.55, 0)}"/><path d="M7.5 7.5l5 5M7.5 10.5l2 2M10.5 7.5l2 2" stroke-width="1"/>`),
    ball: I('<circle cx="10" cy="10" r="7.5"/><circle cx="10" cy="10" r="3"/><circle cx="10" cy="4.8" r="1.2"/><circle cx="10" cy="15.2" r="1.2"/><circle cx="4.8" cy="10" r="1.2"/><circle cx="15.2" cy="10" r="1.2"/>'),
    roller: I('<circle cx="10" cy="10" r="7.5"/><circle cx="10" cy="10" r="3"/><rect x="8.8" y="3.6" width="2.4" height="2.6"/><rect x="8.8" y="13.8" width="2.4" height="2.6"/><rect x="3.6" y="8.8" width="2.6" height="2.4"/><rect x="13.8" y="8.8" width="2.6" height="2.4"/>'),
    thrust: I('<path d="M3 5h14M3 15h14"/><circle cx="6" cy="10" r="2.2"/><circle cx="14" cy="10" r="2.2"/><path d="M10 2v16" stroke-dasharray="2 1.5" stroke-width=".8"/>'),
    dim: I('<path d="M3 5v10M17 5v10M3 10h14M6 8l-3 2 3 2M14 8l3 2-3 2"/>'),
    play: I('<path d="M6 4l10 6-10 6z"/>'),
    check: I('<path d="M4 10.5l4 4 8-9"/>'),
    export: I('<path d="M10 13V3M6 7l4-4 4 4M4 12v5h12v-5"/>'),
    beam: I('<path d="M2 8h16v3H2zM4 11l-2 4h4zM16 11l-2 4h4zM10 2v5M8 5l2 2 2-2"/>'),
    rod: I('<path d="M4 16L16 4M3 13l4 4M13 3l4 4"/>'),
    flow: I('<path d="M2 7h7v6h9M2 11h3v6h13"/>'),
    section: I('<path d="M4 3h12v3h-4.5v8H16v3H4v-3h4.5V6H4z"/>'),
    pin: I('<path d="M10 5l-6 10h12z"/>'),
    load: I('<path d="M10 2v13M6 11l4 4 4-4"/>'),
    udl: I('<path d="M3 4h14M4 4v10M10 4v10M16 4v10M2.5 12l1.5 2 1.5-2M8.5 12l1.5 2 1.5-2M14.5 12l1.5 2 1.5-2"/>'),
    moment: I('<path d="M15 13a6 6 0 1 1 1-5"/><path d="M13 7.5l3 .7.6-3"/>'),
    undo: I('<path d="M7 5L3 9l4 4M3 9h9a4 4 0 0 1 0 8h-2"/>'),
    cube: I('<path d="M10 2l7 4v8l-7 4-7-4V6z"/><path d="M3 6l7 4 7-4M10 10v8"/>'),
    menu: I('<path d="M3 5h14M3 10h14M3 15h14"/>'),
    more: I('<circle cx="4" cy="10" r="1"/><circle cx="10" cy="10" r="1"/><circle cx="16" cy="10" r="1"/>'),
  };

  function mount() {
    document.querySelectorAll('[data-draw]').forEach((el) => {
      const k = el.dataset.draw;
      el.innerHTML = k === 'gearbox' ? gearbox() : k === 'beam' ? beam() : chart(k);
    });
    document.querySelectorAll('[data-ico]').forEach((el) => { el.insertAdjacentHTML('afterbegin', icons[el.dataset.ico] || ''); });
    const screen = new URLSearchParams(location.search).get('screen') || 'gearbox';
    document.body.dataset.screen = screen;
  }
  window.TBX = { mount };
  document.addEventListener('DOMContentLoaded', mount);
})();
