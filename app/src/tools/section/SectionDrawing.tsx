import { fromSI, type CutSection, type Ring } from '@tbx/core';

export interface SectionLayout { k: number; sx: (x: number) => number; sy: (y: number) => number }
interface Box { x0: number; y0: number; x1: number; y1: number }

export function sectionBox(section: CutSection): Box {
  const p = section.props;
  return { x0: p.cx - p.xLeft, x1: p.cx + p.xRight, y0: p.cy - p.yBot, y1: p.cy + p.yTop };
}

/** Fit the section into a `w` by `h` window, leaving room round it for the dimensions. */
export function fitSection(section: CutSection, w: number, h: number, pad = { l: 86, r: 86, t: 70, b: 70 }, at = { x: 0, y: 0 }, snap?: (k: number) => number): SectionLayout {
  const b = sectionBox(section);
  const fit = Math.max(1e-9, Math.min((w - pad.l - pad.r) / (b.x1 - b.x0), (h - pad.t - pad.b) / (b.y1 - b.y0)));
  // `snap` may choose a smaller, rounder scale (a drawing sheet's 1 : 2, 1 : 5 and so on)
  const k = snap ? snap(fit) : fit;
  const ox = at.x + pad.l + (w - pad.l - pad.r - (b.x1 - b.x0) * k) / 2, oy = at.y + pad.t + (h - pad.t - pad.b + (b.y1 - b.y0) * k) / 2;
  return { k, sx: (x) => ox + (x - b.x0) * k, sy: (y) => oy - (y - b.y0) * k };
}

const ringPath = (r: Ring, lay: SectionLayout) => `M${r.map(([x, y]) => `${lay.sx(x).toFixed(2)} ${lay.sy(y).toFixed(2)}`).join('L')}Z`;

/** A dimension between two points on a line that is level (`dir` h) or upright (`dir` v), with witness lines from `from`. */
function Dim({ dir, a, b, at, from, text }: { dir: 'h' | 'v'; a: number; b: number; at: number; from: number; text: string }) {
  if (Math.abs(b - a) < 16) return null;
  const lo = Math.min(a, b), hi = Math.max(a, b), s = Math.sign(at - from) || 1, mid = (lo + hi) / 2;
  if (dir === 'h') return (
    <g className="d-dim">
      <path d={`M${lo} ${from + 4 * s}V${at + 4 * s}M${hi} ${from + 4 * s}V${at + 4 * s}`} fill="none" />
      <line x1={lo} y1={at} x2={hi} y2={at} />
      <path d={`M${lo} ${at}l7 -2.6v5.2zM${hi} ${at}l-7 -2.6v5.2z`} />
      <text x={mid} y={at + (s > 0 ? 13 : -5)} textAnchor="middle">{text}</text>
    </g>
  );
  return (
    <g className="d-dim">
      <path d={`M${from + 4 * s} ${lo}H${at + 4 * s}M${from + 4 * s} ${hi}H${at + 4 * s}`} fill="none" />
      <line x1={at} y1={lo} x2={at} y2={hi} />
      <path d={`M${at} ${lo}l-2.6 7h5.2zM${at} ${hi}l-2.6 -7h5.2z`} />
      <text x={at - 5} y={mid} textAnchor="middle" transform={`rotate(-90 ${at - 5} ${mid})`}>{text}</text>
    </g>
  );
}

interface Props {
  section: CutSection; lay: SectionLayout;
  /** Unit the dimensions are written in */
  unit: string;
  /** Shear centre, in the same coordinates as the outlines */
  shear?: [number, number] | null;
  theme: 'cad' | 'draft';
}

/** The cut face, hatched, with its centroid, its axes and its overall sizes. */
export function SectionDrawing({ section, lay, unit, shear, theme }: Props) {
  const p = section.props, b = sectionBox(section);
  const cx = lay.sx(p.cx), cy = lay.sy(p.cy);
  const L = lay.sx(b.x0), R = lay.sx(b.x1), T = lay.sy(b.y1), B = lay.sy(b.y0);
  const len = (m: number) => String(Number(fromSI(m, unit).toPrecision(4)));
  // principal axes are worth drawing only when they are not the page's own
  const turned = Math.abs(Math.sin(2 * p.theta)) > 0.012 && (p.I1 - p.I2) / p.I1 > 1e-3;
  const reach = 0.5 * Math.hypot(R - L, B - T) + 6;
  const c = Math.cos(p.theta), s = Math.sin(p.theta);
  const dark = theme === 'cad';
  const plate = (id: string, colour: string) => (
    <filter id={id} x="-0.2" y="-0.12" width="1.4" height="1.24">
      <feFlood floodColor={colour} floodOpacity={0.86} result="plate" />
      <feMerge><feMergeNode in="plate" /><feMergeNode in="SourceGraphic" /></feMerge>
    </filter>
  );
  const far = shear && Math.hypot(lay.sx(shear[0]) - cx, lay.sy(shear[1]) - cy) > 3;
  return (
    <g>
      <defs>
        {dark
          ? <pattern id="x-hatch-cad" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#9aabb9" /><line x1="0" y1="0" x2="0" y2="6" stroke="#6d8093" strokeWidth="1.1" /></pattern>
          : <pattern id="x-hatch-draft" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#f2f5f1" /><line x1="0" y1="0" x2="0" y2="5" stroke="#17232e" strokeWidth=".7" /></pattern>}
        {dark ? plate('x-tag-cad', '#1b2026') : plate('x-tag-draft', '#f2f5f1')}
      </defs>
      {section.regions.map((r, i) => <path key={i} className="x-cut" fillRule="evenodd" d={ringPath(r.outer, lay) + r.holes.map((h) => ringPath(h, lay)).join('')} />)}
      <path className="x-axis" d={`M${L - 22} ${cy}H${R + 22}M${cx} ${T - 22}V${B + 22}`} />
      <text className="x-axis-lbl" x={R + 10} y={cy - 6}>x</text>
      <text className="x-axis-lbl" x={cx + 7} y={T - 10}>y</text>
      {turned && <>
        <path className="x-principal" d={`M${cx - reach * c} ${cy + reach * s}L${cx + reach * c} ${cy - reach * s}M${cx + reach * s} ${cy + reach * c}L${cx - reach * s} ${cy - reach * c}`} />
        <text className="x-principal-lbl" x={cx + (reach + 9) * c} y={cy - (reach + 9) * s + 3.5} textAnchor="middle">1</text>
        <text className="x-principal-lbl" x={cx - (reach + 9) * s} y={cy - (reach + 9) * c + 3.5} textAnchor="middle">2</text>
      </>}
      {far && <g className="x-shear" transform={`translate(${lay.sx(shear[0])} ${lay.sy(shear[1])})`}>
        <path d="M-6 0H6M0 -6V6" /><circle r="3.4" />
        <text x={9} y={-6}>shear centre</text>
      </g>}
      <g className="x-centroid" transform={`translate(${cx} ${cy})`}>
        <circle r="5.5" />
        <path d="M0 0V-5.5A5.5 5.5 0 0 1 5.5 0zM0 0V5.5A5.5 5.5 0 0 1 -5.5 0z" />
        <text x={9} y={15}>centroid</text>
      </g>
      <Dim dir="h" a={L} b={R} at={B + 40} from={B} text={`${len(section.width)} ${unit}`} />
      <Dim dir="v" a={T} b={B} at={L - 44} from={L} text={`${len(section.height)} ${unit}`} />
      <Dim dir="v" a={cy} b={B} at={R + 44} from={R} text={`${len(p.yBot)}`} />
      <Dim dir="h" a={L} b={cx} at={T - 44} from={T} text={`${len(p.xLeft)}`} />
    </g>
  );
}
