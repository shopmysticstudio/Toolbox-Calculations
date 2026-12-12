import { formatNumber, fromSI } from '@tbx/core';
import { frontalHeight, localRing, place, shapeRing, type FlowDoc, type Shape } from './model';
import type { FlowStats } from './runner';

export interface FlowUnits { length: string; small: string; speed: string; force: string; pressure: string }
export interface Camera { x: number; y: number; k: number }
export interface FlowLayout { k: number; sx: (x: number) => number; sy: (y: number) => number; xAt: (px: number) => number; yAt: (py: number) => number }

/** Tunnel coordinates (y up) to screen coordinates (y down). The camera holds where the tunnel's bottom-left corner is. */
export const flowLayout = (c: Camera): FlowLayout => ({ k: c.k, sx: (x) => c.x + x * c.k, sy: (y) => c.y - y * c.k, xAt: (px) => (px - c.x) / c.k, yAt: (py) => (c.y - py) / c.k });

export function fitFlow(doc: FlowDoc, w: number, h: number, pad = { l: 56, r: 40, t: 64, b: 56 }): Camera {
  const k = Math.max(1e-6, Math.min((w - pad.l - pad.r) / doc.length, (h - pad.t - pad.b) / doc.height));
  return { k, x: pad.l + (w - pad.l - pad.r - doc.length * k) / 2, y: pad.t + (h - pad.t - pad.b + doc.height * k) / 2 };
}

const path = (pts: [number, number][], lay: FlowLayout) => `M${pts.map(([x, y]) => `${lay.sx(x).toFixed(1)} ${lay.sy(y).toFixed(1)}`).join('L')}Z`;

function Arrow({ x, y, dx, dy, cls, label, side }: { x: number; y: number; dx: number; dy: number; cls: string; label: string; side: 'end' | 'above' }) {
  const len = Math.hypot(dx, dy);
  if (len < 7) return null;
  const ux = dx / len, uy = dy / len, hx = x + dx, hy = y + dy, a = 7, b = 3.2;
  return (
    <g className={`f-force ${cls}`}>
      <line x1={x} y1={y} x2={hx - ux * a} y2={hy - uy * a} />
      <path d={`M${hx} ${hy}L${hx - ux * a - uy * b} ${hy - uy * a + ux * b}L${hx - ux * a + uy * b} ${hy - uy * a - ux * b}Z`} />
      {side === 'end'
        ? <text x={hx + ux * 6} y={hy + 3.5} textAnchor={ux >= 0 ? 'start' : 'end'}>{label}</text>
        : <text x={hx + 6} y={hy + (uy < 0 ? -4 : 12)}>{label}</text>}
    </g>
  );
}

interface Props {
  doc: FlowDoc; lay: FlowLayout; units: FlowUnits; stats: FlowStats | null;
  selection?: string | null; interactive?: boolean;
  /** Show each shape's name beside it */
  names?: boolean;
}

/** The tunnel, the shapes in it and the forces on them. The coloured flow field is drawn underneath by the caller. */
export function FlowDrawing({ doc, lay, units, stats, selection, interactive, names = true }: Props) {
  const x0 = lay.sx(0), x1 = lay.sx(doc.length), y0 = lay.sy(doc.height), y1 = lay.sy(0);
  const solid = doc.walls === 'noSlip';
  const hatch = (y: number, dir: 1 | -1) => {
    const out: string[] = [];
    for (let x = x0 + 4; x < x1; x += 9) out.push(`M${x.toFixed(1)} ${y}l5 ${-6 * dir}`);
    return out.join('');
  };
  const arrows = Math.max(3, Math.min(9, Math.round((y1 - y0) / 46)));
  const stat = (id: string) => stats?.bodies.find((b) => b.id === id);
  const f = (si: number, unit: string) => `${formatNumber(fromSI(si, unit), 3)} ${unit}`;
  // arrows stay within reach of the shape however large the coefficients get
  const reach = Math.min(170, 0.42 * (y1 - y0));
  const tag = (id: string, colour: string) => (
    <filter id={id} x="-0.06" y="-0.12" width="1.12" height="1.24">
      <feFlood floodColor={colour} floodOpacity={0.84} result="plate" />
      <feMerge><feMergeNode in="plate" /><feMergeNode in="SourceGraphic" /></feMerge>
    </filter>
  );
  return (
    <g>
      {/* a plate behind each label keeps it readable over the coloured field */}
      <defs>{tag('f-tag-cad', '#12161b')}{tag('f-tag-draft', '#f2f5f1')}</defs>
      <rect className="f-tunnel" x={x0} y={y0} width={x1 - x0} height={y1 - y0} />
      {solid && <><path className="f-wall" d={`M${x0} ${y0}H${x1}M${x0} ${y1}H${x1}`} /><path className="f-hatch" d={hatch(y0, 1) + hatch(y1, -1)} /></>}
      <g className="f-inlet">
        {Array.from({ length: arrows }, (_, i) => { const y = y0 + ((i + 0.5) / arrows) * (y1 - y0); return <path key={i} d={`M${x0 - 34} ${y}H${x0 - 10}m-6 -3.5l6 3.5l-6 3.5`} />; })}
        <text x={x0 - 8} y={y0 - 9} textAnchor="end">{f(doc.speed, units.speed)}</text>
      </g>
      {doc.shapes.map((s) => {
        const ring = shapeRing(s), b = stat(s.id), on = s.id === selection;
        // arrows grow with the force coefficients, so a wing's lift is long and its drag short
        const scale = (b?.ref ?? 0) * lay.k * 0.55;
        return (
          <g key={s.id} className={`f-shape${on ? ' sel' : ''}`} data-id={interactive ? s.id : undefined}>
            <path className="f-body" d={path(ring, lay)} />
            {names && <text className="f-name" x={lay.sx(s.x)} y={lay.sy(s.y - frontalHeight(s) / 2) + 15} textAnchor="middle">{s.name}</text>}
            {b && b.cd !== null && b.cl !== null && b.drag !== null && b.lift !== null && !b.tooSmall && <>
              <Arrow x={lay.sx(s.x)} y={lay.sy(s.y)} dx={Math.max(-reach, Math.min(reach, b.cd * scale))} dy={0} cls="drag" label={`drag ${f(Math.abs(b.drag), units.force)}`} side="end" />
              <Arrow x={lay.sx(s.x)} y={lay.sy(s.y)} dx={0} dy={-Math.max(-reach, Math.min(reach, b.cl * scale))} cls="lift" label={`${b.lift < 0 ? 'downforce' : 'lift'} ${f(Math.abs(b.lift), units.force)}`} side="above" />
            </>}
          </g>
        );
      })}
    </g>
  );
}

/** Handles on the selected shape: one to turn it, and one on each corner of a drawn outline. */
export function ShapeHandles({ shape, lay }: { shape: Shape; lay: FlowLayout }) {
  const local = localRing(shape);
  const reach = Math.max(...local.map((p) => p[0])) + 26 / lay.k;
  const [hx, hy] = place(shape, [reach, 0]), [ex, ey] = place(shape, [Math.max(...local.map((p) => p[0])), 0]);
  const corners = shape.kind === 'outline' && !shape.airfoil && shape.points.length <= 60;
  return (
    <g className="f-handles">
      <line x1={lay.sx(ex)} y1={lay.sy(ey)} x2={lay.sx(hx)} y2={lay.sy(hy)} />
      <circle className="turn" data-handle="turn" cx={lay.sx(hx)} cy={lay.sy(hy)} r={6}><title>Drag to turn</title></circle>
      {corners && shape.points.map((p, i) => { const [x, y] = place(shape, [p[0] * shape.size, p[1] * shape.size]); return <rect key={i} className="corner" data-handle={`corner-${i}`} x={lay.sx(x) - 4} y={lay.sy(y) - 4} width={8} height={8} />; })}
    </g>
  );
}
