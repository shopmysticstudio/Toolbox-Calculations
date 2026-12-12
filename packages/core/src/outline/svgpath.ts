// SVG path data to straight-sided outlines.
import type { Pt } from '../sections';

export interface SubPath { points: Pt[]; closed: boolean }

const CURVE_STEPS = 20;

function arcPoints(x1: number, y1: number, rx: number, ry: number, rotation: number, large: boolean, sweep: boolean, x2: number, y2: number): Pt[] {
  // endpoint form to centre form, as in the SVG specification's implementation notes
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return [[x2, y2]];
  const phi = (rotation * Math.PI) / 180, c = Math.cos(phi), s = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const xp = c * dx + s * dy, yp = -s * dx + c * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = Math.max(0, rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp);
  const k = (large === sweep ? -1 : 1) * Math.sqrt(num / (rx * rx * yp * yp + ry * ry * xp * xp));
  const cxp = (k * rx * yp) / ry, cyp = (-k * ry * xp) / rx;
  const cx = c * cxp - s * cyp + (x1 + x2) / 2, cy = s * cxp + c * cyp + (y1 + y2) / 2;
  const a1 = Math.atan2((yp - cyp) / ry, (xp - cxp) / rx);
  let da = Math.atan2((-yp - cyp) / ry, (-xp - cxp) / rx) - a1;
  if (sweep && da < 0) da += 2 * Math.PI;
  if (!sweep && da > 0) da -= 2 * Math.PI;
  const steps = Math.max(2, Math.ceil((Math.abs(da) / (2 * Math.PI)) * 72));
  const out: Pt[] = [];
  for (let i = 1; i <= steps; i++) {
    const a = a1 + (da * i) / steps;
    out.push([cx + rx * Math.cos(a) * c - ry * Math.sin(a) * s, cy + rx * Math.cos(a) * s + ry * Math.sin(a) * c]);
  }
  out[out.length - 1] = [x2, y2];
  return out;
}

/** Break path data ("M 0 0 L 10 0 C … Z") into its sub-paths, with curves and arcs turned into short straight runs. */
export function flattenSvgPath(d: string): SubPath[] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const subs: SubPath[] = [];
  let cur: SubPath | null = null;
  let x = 0, y = 0, sx = 0, sy = 0, i = 0, cmd = '', px = 0, py = 0, prev = '';
  const more = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  const num = () => { if (!more()) throw new Error('The path data ends in the middle of a command.'); return Number(tokens[i++]); };
  // arc flags may be written without separators: "a1 1 0 01 2 2"
  const flag = () => {
    if (!more()) throw new Error('The path data ends in the middle of a command.');
    const t = tokens[i];
    if (t.length > 1 && /^[01]/.test(t)) { tokens[i] = t.slice(1); return t[0] === '1'; }
    i++;
    return Number(t) !== 0;
  };
  const line = (nx: number, ny: number) => { cur ??= start(); cur.points.push([nx, ny]); x = nx; y = ny; };
  const start = (): SubPath => { const s: SubPath = { points: [[x, y]], closed: false }; subs.push(s); return s; };
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) throw new Error('The path data does not start with a command.');
    const rel = cmd === cmd.toLowerCase(), ox = rel ? x : 0, oy = rel ? y : 0;
    switch (cmd.toUpperCase()) {
      case 'M': x = ox + num(); y = oy + num(); sx = x; sy = y; cur = start(); cmd = rel ? 'l' : 'L'; break;
      case 'L': line(ox + num(), oy + num()); break;
      case 'H': line(ox + num(), y); break;
      case 'V': line(x, oy + num()); break;
      case 'Z': if (cur) cur.closed = true; x = sx; y = sy; cur = null; break;
      case 'C': case 'S': case 'Q': case 'T': {
        const kind = cmd.toUpperCase();
        let c1x: number, c1y: number, c2x: number, c2y: number;
        const smooth = (kinds: string) => (kinds.includes(prev.toUpperCase()) ? [2 * x - px, 2 * y - py] : [x, y]);
        if (kind === 'C') { c1x = ox + num(); c1y = oy + num(); c2x = ox + num(); c2y = oy + num(); }
        else if (kind === 'S') { [c1x, c1y] = smooth('CS'); c2x = ox + num(); c2y = oy + num(); }
        else {
          const [qx, qy] = kind === 'Q' ? [ox + num(), oy + num()] : smooth('QT');
          const ex = ox + Number(tokens[i]), ey = oy + Number(tokens[i + 1]);
          c1x = x + (2 / 3) * (qx - x); c1y = y + (2 / 3) * (qy - y); c2x = ex + (2 / 3) * (qx - ex); c2y = ey + (2 / 3) * (qy - ey);
          px = qx; py = qy;
        }
        const ex = ox + num(), ey = oy + num(), x0 = x, y0 = y;
        if (kind === 'C' || kind === 'S') { px = c2x; py = c2y; }
        for (let k = 1; k <= CURVE_STEPS; k++) {
          const t = k / CURVE_STEPS, m = 1 - t;
          line(m * m * m * x0 + 3 * m * m * t * c1x + 3 * m * t * t * c2x + t * t * t * ex, m * m * m * y0 + 3 * m * m * t * c1y + 3 * m * t * t * c2y + t * t * t * ey);
        }
        break;
      }
      case 'A': {
        const rx = num(), ry = num(), rot = num(), large = flag(), sweep = flag(), ex = ox + num(), ey = oy + num();
        for (const [ax, ay] of arcPoints(x, y, rx, ry, rot, large, sweep, ex, ey)) line(ax, ay);
        break;
      }
      default: throw new Error(`The path data has a command this does not read: "${cmd}".`);
    }
    prev = cmd;
  }
  return subs.filter((s) => s.points.length > 1);
}
