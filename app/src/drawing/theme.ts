// Drawing themes. The same SVG markup is shown in the app (CAD theme) and exported as a
// drafting sheet (drafting theme). Values are literal so exported files need no CSS variables.

export type DrawingThemeId = 'cad' | 'drafting';

interface Theme {
  paper: string; ink: string; part: string; partEdge: string; muted: string; text: string;
  load: string; loadText: string; dim: string; sel: string; react: string;
  shear: string; moment: string; defl: string; axis: string; grid: string;
  font: string; numFont: string; ok: string; warn: string; bad: string;
  steel: string; steelDark: string; brass: string; brassDark: string; housing: string;
}

export const THEMES: Record<DrawingThemeId, Theme> = {
  cad: {
    paper: '#1b2026', ink: '#dfe6ec', part: '#aab6c1', partEdge: '#dfe6ec', muted: '#8894a0', text: '#d6dce2',
    load: '#f0705f', loadText: '#ffb0a5', dim: '#6cc7e0', sel: '#f0a63a', react: '#5cc48a',
    shear: '#6cc7e0', moment: '#f0a63a', defl: '#b79cf0', axis: '#5a6673', grid: '#252c34',
    font: '"IBM Plex Sans", system-ui, sans-serif', numFont: '"IBM Plex Mono", ui-monospace, monospace',
    ok: '#5cc48a', warn: '#f0c04a', bad: '#f0705f',
    steel: '#8fa3b6', steelDark: '#5d7186', brass: '#c29a5b', brassDark: '#6f5a37', housing: '#333c46',
  },
  drafting: {
    paper: '#f2f5f1', ink: '#17232e', part: '#f2f5f1', partEdge: '#17232e', muted: '#5d6973', text: '#17232e',
    load: '#b3261e', loadText: '#b3261e', dim: '#1d4e9e', sel: '#1d4e9e', react: '#2c6a41',
    shear: '#1d4e9e', moment: '#1d4e9e', defl: '#1d4e9e', axis: '#17232e', grid: '#dfe5e1',
    font: '"Barlow Semi Condensed", "Arial Narrow", sans-serif', numFont: '"Barlow Semi Condensed", "Arial Narrow", sans-serif',
    ok: '#2c6a41', warn: '#8f6200', bad: '#b3261e',
    steel: '#f2f5f1', steelDark: '#f2f5f1', brass: '#f2f5f1', brassDark: '#f2f5f1', housing: '#f2f5f1',
  },
};

/** CSS for drawings, scoped to `.drawing.t-<theme>`. */
export function drawingCss(id: DrawingThemeId): string {
  const t = THEMES[id], s = `.drawing.t-${id}`;
  const draft = id === 'drafting';
  return `
${s} text { font-family: ${t.font}; fill: ${t.text}; stroke: none; font-size: 11px; }
${s} .d-num { font-family: ${t.numFont}; }
${s} .d-beam { fill: ${draft ? t.paper : 'url(#tbx-shaft)'}; stroke: ${t.partEdge}; stroke-width: ${draft ? 1.5 : 1}; }
${s} .d-support { fill: ${draft ? t.paper : '#3d4853'}; stroke: ${draft ? t.ink : '#9fb0c0'}; stroke-width: 1.3; stroke-linejoin: round; }
${s} .d-ground { stroke: ${draft ? t.ink : '#9fb0c0'}; stroke-width: 1.3; fill: none; }
${s} .d-hatch { stroke: ${draft ? t.ink : '#6c7986'}; stroke-width: .8; }
${s} .d-load { stroke: ${t.load}; stroke-width: 1.6; fill: none; }
${s} .d-load.thin { stroke-width: 1; }
${s} .d-load-head { fill: ${t.load}; stroke: none; }
${s} .d-load-lbl { fill: ${t.loadText}; font-family: ${t.numFont}; font-size: 11px; ${draft ? 'font-weight: 600;' : ''} }
${s} .d-react { stroke: ${t.react}; stroke-width: 1.6; fill: none; }
${s} .d-react-head { fill: ${t.react}; }
${s} .d-react-lbl { fill: ${t.react}; font-family: ${t.numFont}; font-size: 11px; ${draft ? 'font-weight: 600;' : ''} }
${s} .d-dim line, ${s} .d-dim path { stroke: ${t.dim}; stroke-width: .8; fill: ${t.dim}; }
${s} .d-dim text { fill: ${t.dim}; font-family: ${t.numFont}; font-size: 10.5px; }
${s} .d-axis { stroke: ${t.axis}; stroke-width: 1; }
${s} .d-title { fill: ${t.muted}; font-size: 11px; ${draft ? 'font-weight: 600;' : ''} }
${s} .d-plot { stroke-width: 1.4; stroke-linejoin: round; }
${s} .d-plot.shear { stroke: ${t.shear}; fill: ${t.shear}; fill-opacity: ${draft ? 0.13 : 0.18}; }
${s} .d-plot.moment { stroke: ${t.moment}; fill: ${t.moment}; fill-opacity: ${draft ? 0.13 : 0.18}; }
${s} .d-plot.defl { stroke: ${t.defl}; fill: ${t.defl}; fill-opacity: ${draft ? 0.13 : 0.18}; }
${s} .d-peak { font-family: ${t.numFont}; font-size: 10.5px; ${draft ? 'font-weight: 600;' : ''} }
${s} .d-peak.shear { fill: ${t.shear}; } ${s} .d-peak.moment { fill: ${t.moment}; } ${s} .d-peak.defl { fill: ${t.defl}; }
${s} .d-peak-dot { stroke: ${t.paper}; stroke-width: 1; }
${s} .d-peak-dot.shear { fill: ${t.shear}; } ${s} .d-peak-dot.moment { fill: ${t.moment}; } ${s} .d-peak-dot.defl { fill: ${t.defl}; }
${s} .d-sep { stroke: ${draft ? '#9aa6ab' : '#2c343d'}; stroke-width: 1; }
${s} .d-selected .d-load { stroke: ${t.sel}; }
${s} .d-selected .d-load-head { fill: ${t.sel}; }
${s} .d-selected .d-load-lbl { fill: ${t.sel}; }
${s} .d-selected .d-support, ${s} .d-selected .d-ground { stroke: ${t.sel}; }
${s} .d-sel-ring { fill: none; stroke: ${t.sel}; stroke-width: 1.4; stroke-dasharray: 4 3; }
${s} .d-handle { fill: ${t.paper}; stroke: ${t.sel}; stroke-width: 1.6; cursor: ew-resize; }
${s} .d-hit { fill: transparent; stroke: none; cursor: pointer; }
${s} .d-cursor { stroke: ${t.muted}; stroke-width: 1; stroke-dasharray: 3 3; }
${s} .d-ghost { opacity: .55; pointer-events: none; }
${s} .d-readout { fill: ${t.text}; font-family: ${t.numFont}; font-size: 10.5px; }
${s} .d-readout-bg { fill: ${draft ? '#ffffff' : '#2a3038'}; stroke: ${draft ? t.ink : '#171b20'}; }
${s} .d-frame { fill: none; stroke: ${t.ink}; stroke-width: 1.5; }
${s} .d-sheet { fill: ${t.paper}; }
${s} .d-tb line { stroke: ${t.ink}; stroke-width: 1; }
${s} .d-tb .k { fill: ${t.muted}; font-size: 9.5px; }
${s} .d-tb .v { fill: ${t.ink}; font-size: 14px; font-weight: 600; }
${s} .g-shaft { fill: ${draft ? t.paper : 'url(#tbx-shaft)'}; stroke: ${draft ? t.ink : '#14181c'}; stroke-width: ${draft ? 1.4 : 0.8}; stroke-linejoin: round; }
${s} .g-centre { stroke: ${draft ? t.ink : '#93a1ae'}; stroke-width: .7; stroke-dasharray: 14 3 2 3; }
${s} .g-gear-teeth { fill: ${draft ? t.paper : '#d9b577'}; stroke: ${draft ? t.ink : '#221a0f'}; stroke-width: ${draft ? 1.4 : 0.8}; }
${s} .g-gear-body { fill: ${draft ? 'url(#tbx-hatch)' : '#b48d54'}; stroke: ${draft ? t.ink : '#221a0f'}; stroke-width: ${draft ? 1 : 0.6}; }
${s} .g-idle .g-gear-teeth { fill: ${draft ? t.paper : '#a8a08f'}; } ${s} .g-idle .g-gear-body { fill: ${draft ? 'url(#tbx-hatch)' : '#8a8475'}; }
${s} .g-pitch { stroke: ${draft ? t.ink : '#3a2c15'}; stroke-width: .7; stroke-dasharray: 8 2 1.5 2; }
${s} .g-brg-ring { fill: ${draft ? t.paper : '#7f93a6'}; stroke: ${draft ? t.ink : '#14181c'}; stroke-width: ${draft ? 1.2 : 0.7}; }
${s} .g-brg-ball { fill: ${draft ? t.paper : '#e4eaef'}; stroke: ${draft ? t.ink : '#14181c'}; stroke-width: ${draft ? 1.2 : 0.7}; }
${s} .g-lbl { font-family: ${t.numFont}; font-size: 10.5px; fill: ${t.text}; ${draft ? 'font-weight: 600;' : ''} }
${s} .g-lbl-bg { fill: ${draft ? t.paper : '#20262d'}; ${draft ? '' : 'fill-opacity: .88;'} }
${s} .g-name { fill: ${t.muted}; font-size: 11px; ${draft ? 'font-weight: 600;' : ''} }
${s} .g-flow path { stroke: ${t.react}; stroke-width: 1.5; fill: none; } ${s} .g-flow path.head { fill: ${t.react}; }
${s} .g-flow-lbl { fill: ${t.react}; font-family: ${t.numFont}; font-size: 10.5px; ${draft ? 'font-weight: 600;' : ''} }
${s} .g-flag.low { fill: ${t.warn}; } ${s} .g-flag.fail { fill: ${t.bad}; }
${s} .d-selected .g-shaft, ${s} .d-selected .g-gear-teeth, ${s} .d-selected .g-brg-ring { stroke: ${t.sel}; stroke-width: 1.8; }
${s} .d-selected .g-lbl, ${s} .d-selected .g-name { fill: ${t.sel}; }
${s} .g-end-gear { fill: ${draft ? t.paper : '#c9a566'}; fill-opacity: ${draft ? 0.92 : 0.9}; stroke: ${draft ? t.ink : '#221a0f'}; stroke-width: ${draft ? 1.2 : 0.8}; stroke-linejoin: round; }
${s} .g-end-gear.idle { fill: ${draft ? t.paper : '#9c9482'}; }
${s} .g-end-shaft { fill: ${draft ? t.paper : '#aeb9c4'}; stroke: ${draft ? t.ink : '#14181c'}; stroke-width: ${draft ? 1.2 : 0.8}; }
${s} .g-end-key { stroke: ${draft ? t.ink : '#14181c'}; stroke-width: 1.2; }
${s} .g-end-brg { fill: none; stroke: ${draft ? t.ink : '#6f7f8f'}; stroke-width: .9; stroke-dasharray: 5 3; }
${s} .g-end-pitch { fill: none; stroke: ${draft ? t.ink : '#3a2c15'}; stroke-width: .6; stroke-dasharray: 8 2 1.5 2; }
${s} .g-end-arrow { fill: none; stroke: ${t.react}; stroke-width: 1.4; } ${s} .g-end-arrow.head { fill: ${t.react}; }
${s} .r-curve { fill: none; stroke: ${t.shear}; stroke-width: 1.6; } ${s} .r-curve.johnson { stroke: ${draft ? t.shear : t.moment}; ${draft ? 'stroke-dasharray: 7 3;' : ''} }
${s} .r-buckle { fill: none; stroke: ${t.load}; stroke-width: 1.2; stroke-dasharray: 6 4; }
${s} .r-point { fill: ${t.load}; stroke: ${t.paper}; stroke-width: 1; } ${s} .r-limit { fill: ${t.paper}; stroke: ${t.shear}; stroke-width: 1.5; }
${s} .r-section { fill: ${draft ? 'url(#tbx-hatch)' : '#8fa3b6'}; stroke: ${draft ? t.ink : '#14181c'}; stroke-width: ${draft ? 1.4 : 0.9}; stroke-linejoin: round; }
${s} .d-gridline { stroke: ${t.grid}; stroke-width: 1; }
${s} .p-pipe-case { fill: none; stroke: ${draft ? 'none' : '#14181c'}; stroke-linecap: round; }
${s} .p-pipe { fill: none; stroke: ${draft ? t.ink : '#8fa3b6'}; stroke-linecap: round; }
${s} .p-link.closed .p-pipe { stroke: ${draft ? t.muted : '#59636e'}; stroke-dasharray: 6 5; stroke-linecap: butt; }
${s} .p-link.closed .p-pipe-case { stroke: none; }
${s} .p-arrow { fill: ${draft ? t.ink : '#eef2f5'}; stroke: ${draft ? t.paper : '#14181c'}; stroke-width: .8; stroke-linejoin: round; }
${s} .p-flow { fill: none; stroke: #ffffff; stroke-opacity: .6; stroke-dasharray: 3 13; stroke-linecap: round; animation: tbx-flow 1s linear infinite; pointer-events: none; }
${s} .p-node { fill: ${draft ? t.ink : '#dfe6ec'}; stroke: ${draft ? t.ink : '#14181c'}; stroke-width: 1; }
${s} .p-node.dry { fill: ${t.muted}; }
${s} .p-tank .wall { fill: none; stroke: ${draft ? t.ink : '#c7d1da'}; stroke-width: 1.6; stroke-linejoin: round; }
${s} .p-tank .liquid { fill: ${draft ? '#d5e2ea' : '#2f6f96'}; fill-opacity: ${draft ? 1 : 0.7}; stroke: none; }
${s} .p-tank .surface { fill: none; stroke: ${t.dim}; stroke-width: 1.2; }
${s} .p-tank .mark { fill: ${t.dim}; stroke: none; }
${s} .p-boundary { fill: ${draft ? t.paper : '#20262d'}; stroke: ${t.react}; stroke-width: 1.7; stroke-linejoin: round; }
${s} .p-pump circle { fill: ${draft ? t.paper : '#2a3038'}; stroke: ${draft ? t.ink : '#dfe6ec'}; stroke-width: 1.5; }
${s} .p-pump path { fill: ${draft ? t.ink : '#dfe6ec'}; stroke: none; }
${s} .p-pump.closed circle { stroke: ${t.muted}; stroke-dasharray: 4 3; } ${s} .p-pump.closed path { fill: ${t.muted}; }
${s} .p-valve path { fill: ${draft ? t.paper : '#2a3038'}; stroke: ${draft ? t.ink : '#dfe6ec'}; stroke-width: 1.4; stroke-linejoin: round; }
${s} .p-valve .stem { fill: none; }
${s} .p-valve.check .b, ${s} .p-valve.closed .a, ${s} .p-valve.closed .b { fill: ${draft ? t.ink : '#dfe6ec'}; }
${s} .p-tag { fill: ${t.muted}; font-size: 10.5px; ${draft ? 'font-weight: 600;' : ''} }
${s} .p-val { fill: ${t.text}; font-family: ${t.numFont}; font-size: 10.5px; ${draft ? 'font-weight: 600;' : ''} }
${s} .p-demand path { fill: none; stroke: ${t.load}; stroke-width: 1.5; } ${s} .p-demand .head { fill: ${t.load}; stroke: none; }
${s} .p-demand text { fill: ${t.loadText}; font-size: 10.5px; ${draft ? 'font-weight: 600;' : ''} }
${s} .p-hit { fill: none; stroke: transparent; stroke-width: 14; cursor: pointer; }
${s} .p-ghost { fill: none; stroke: ${t.sel}; stroke-width: 1.4; stroke-dasharray: 5 4; pointer-events: none; }
${s} .p-ghost-node { fill: ${t.paper}; stroke: ${t.sel}; stroke-width: 1.4; pointer-events: none; }
${s} .p-grid { stroke: ${draft ? t.grid : '#222930'}; stroke-width: 1; } ${s} .p-grid.major { stroke: ${draft ? t.grid : '#2b333c'}; }
${s} .p-ruler { fill: ${t.muted}; font-family: ${t.numFont}; font-size: 9.5px; }
${s} .p-th { fill: ${t.muted}; font-size: 9.5px; } ${s} .p-td { fill: ${t.text}; font-family: ${t.numFont}; font-size: 10.5px; } ${s} .p-tt { fill: ${t.text}; font-size: 11.5px; font-weight: 600; }
${s} .p-rule { stroke: ${t.ink}; stroke-width: .6; }
${s} .f-tunnel { fill: none; stroke: ${draft ? t.ink : '#5a6673'}; stroke-width: 1; }
${s} .f-wall { fill: none; stroke: ${draft ? t.ink : '#9fb0c0'}; stroke-width: 2; }
${s} .f-hatch { fill: none; stroke: ${draft ? t.ink : '#6c7986'}; stroke-width: .8; }
${s} .f-inlet path { fill: none; stroke: ${t.muted}; stroke-width: 1.1; }
${s} .f-inlet text { fill: ${t.muted}; font-family: ${t.numFont}; font-size: 10.5px; }
${s} .f-body { fill: ${draft ? t.paper : '#aab6c1'}; stroke: ${draft ? t.ink : '#10151a'}; stroke-width: ${draft ? 1.3 : 1}; stroke-linejoin: round; }
${s} .f-shape[data-id] { cursor: move; }
${s} .f-shape.sel .f-body { stroke: ${t.sel}; stroke-width: 1.8; }
${s} .f-name { fill: ${draft ? t.text : '#d6dce2'}; font-size: 10.5px; filter: url(#f-tag-${draft ? 'draft' : 'cad'}); }
${s} .f-force line { stroke-width: 1.8; fill: none; }
${s} .f-force text { font-family: ${t.numFont}; font-size: 10.5px; ${draft ? 'font-weight: 600;' : ''} filter: url(#f-tag-${draft ? 'draft' : 'cad'}); }
${s} .f-force.lift line { stroke: ${t.react}; } ${s} .f-force.lift path { fill: ${t.react}; } ${s} .f-force.lift text { fill: ${t.react}; }
${s} .f-force.drag line { stroke: ${t.load}; } ${s} .f-force.drag path { fill: ${t.load}; } ${s} .f-force.drag text { fill: ${t.loadText}; }
${s} .f-handles line { stroke: ${t.sel}; stroke-width: 1; stroke-dasharray: 3 3; }
${s} .f-handles .turn { fill: ${t.paper}; stroke: ${t.sel}; stroke-width: 1.8; cursor: grab; }
${s} .f-handles .corner { fill: ${t.sel}; stroke: ${t.paper}; stroke-width: 1; cursor: move; }
${s} .f-sketch { fill: ${t.sel}; fill-opacity: .12; stroke: ${t.sel}; stroke-width: 1.4; stroke-dasharray: 5 4; stroke-linejoin: round; pointer-events: none; }
${s} .f-sketch-close { fill: none; stroke: ${t.sel}; stroke-width: 1.4; pointer-events: none; }
${s} .f-scale path { fill: none; stroke: ${t.muted}; stroke-width: 1; } ${s} .f-scale text { fill: ${t.muted}; font-family: ${t.numFont}; font-size: 10px; }
${s} .f-stream path { fill: none; stroke: ${draft ? t.ink : '#ffffff'}; stroke-width: .6; stroke-opacity: .5; }
${s} .f-ramp { stroke: ${t.ink}; stroke-width: .5; }
${s} .x-cut { fill: url(#x-hatch-${draft ? 'draft' : 'cad'}); stroke: ${draft ? t.ink : '#10151a'}; stroke-width: ${draft ? 1.4 : 1}; stroke-linejoin: round; }
${s} .x-axis { fill: none; stroke: ${draft ? t.ink : '#93a1ae'}; stroke-width: .7; stroke-dasharray: 14 3 2 3; }
${s} .x-axis-lbl { fill: ${t.muted}; font-size: 12px; font-style: italic; }
${s} .x-principal { fill: none; stroke: ${t.defl}; stroke-width: 1; stroke-dasharray: 7 4; }
${s} .x-principal-lbl { fill: ${t.defl}; font-family: ${t.numFont}; font-size: 10.5px; ${draft ? 'font-weight: 600;' : ''} }
${s} .x-centroid circle { fill: ${draft ? t.paper : '#eef2f5'}; stroke: ${draft ? t.ink : '#10151a'}; stroke-width: 1.1; }
${s} .x-centroid path { fill: ${draft ? t.ink : '#10151a'}; stroke: none; }
${s} .x-centroid text, ${s} .x-shear text { font-size: 10.5px; stroke: none; filter: url(#x-tag-${draft ? 'draft' : 'cad'}); }
${s} .x-centroid text { fill: ${t.text}; }
${s} .x-shear { fill: none; stroke: ${t.load}; stroke-width: 1.4; }
${s} .x-shear text { fill: ${t.loadText}; }
${s} .x-inset { stroke: ${t.ink}; stroke-width: .6; fill: none; }
${s} .d-selected .p-pipe-case { stroke: ${t.sel}; }
${s} .d-selected.p-node, ${s} .d-selected.p-boundary, ${s} .d-selected.p-pump circle, ${s} .d-selected.p-valve path, ${s} .d-selected.p-tank .wall { stroke: ${t.sel}; stroke-width: 2.2; }
${s} .d-selected.p-lbl .p-tag { fill: ${t.sel}; }
${draft ? '' : '@keyframes tbx-flow { to { stroke-dashoffset: -16; } }\n@media (prefers-reduced-motion: reduce) { .p-flow { animation: none !important; } }'}
`;
}

/** Shared <defs> used by the CAD theme (cylinder shading). */
/** Section hatching for the drafting theme. */
export const HATCH_DEFS = `<pattern id="tbx-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#f2f5f1"/><line x1="0" y1="0" x2="0" y2="5" stroke="#17232e" stroke-width=".7"/></pattern>`;

export const DRAWING_DEFS = `<linearGradient id="tbx-shaft" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7d8a97"/><stop offset=".35" stop-color="#d3dbe2"/><stop offset=".6" stop-color="#b3bec8"/><stop offset="1" stop-color="#6c7986"/></linearGradient>`;
