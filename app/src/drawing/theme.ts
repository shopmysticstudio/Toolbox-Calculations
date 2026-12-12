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
${s} .d-gridline { stroke: ${t.grid}; stroke-width: 1; }
`;
}

/** Shared <defs> used by the CAD theme (cylinder shading). */
export const DRAWING_DEFS = `<linearGradient id="tbx-shaft" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7d8a97"/><stop offset=".35" stop-color="#d3dbe2"/><stop offset=".6" stop-color="#b3bec8"/><stop offset="1" stop-color="#6c7986"/></linearGradient>`;
