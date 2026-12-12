import { formatNumber, fromSI, limitRing, materialById, ringArea, type CutSection, type UnitSystemId } from '@tbx/core';
import { solve } from '../../solver';
import { draftingSheet, sheetArea } from '../../export/sheet';
import type { MeshSummary } from './engine';
import { fitSection, SectionDrawing } from './SectionDrawing';
import { cutLabel, sectionOf, UNIT_SCALE, type SectionDoc, type TorsionResult } from './model';

export interface SectionUnits { length: string; area: string; second: string; modulus: string; volume: string; surface: string; mass: string; massPerLength: string; stiffness: string; inertia: string }
export const sectionUnits = (system: UnitSystemId): SectionUnits => (system === 'metric'
  ? { length: 'mm', area: 'mm²', second: 'mm⁴', modulus: 'mm³', volume: 'cm³', surface: 'cm²', mass: 'kg', massPerLength: 'kg/m', stiffness: 'N·m²', inertia: 'kg·m²' }
  : { length: 'in', area: 'in²', second: 'in⁴', modulus: 'in³', volume: 'in³', surface: 'in²', mass: 'lb', massPerLength: 'lb/ft', stiffness: 'lbf·in²', inertia: 'lb·in²' });

const LB = 0.45359237, IN = 0.0254, FT = 0.3048, LBF = 4.4482216152605;
/** Units the core's table does not carry, from SI. */
const OWN: Record<string, number> = { 'kg/m': 1, 'lb/ft': LB / FT, 'N·m²': 1, 'lbf·in²': LBF * IN * IN, 'kg·m²': 1, 'lb·in²': LB * IN * IN };
const conv = (si: number, unit: string) => (unit in OWN ? si / OWN[unit] : fromSI(si, unit));
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** A number to so many figures; large ones as 15.58 ×10⁶, the way section tables print them. */
export function fig(v: number, sig = 4): string {
  if (!Number.isFinite(v)) return '–';
  const abs = Math.abs(v);
  if (abs < 1e-3 || abs >= 1e15) return formatNumber(v, sig);
  if (abs < 1e6) return String(Number(v.toPrecision(sig)));
  const e = 3 * Math.floor(Math.log10(abs) / 3);
  return `${Number((v / 10 ** e).toPrecision(sig))} ×10${String(e).split('').map((d) => SUP[+d]).join('')}`;
}
/** Rounding dust, next to the size of the thing it belongs to, is nothing. */
const dust = (v: number, next: number) => (Math.abs(v) < 1e-7 * Math.abs(next) ? 0 : v);
const q = (si: number, unit: string, sig = 4) => fig(conv(si, unit), sig);

// ---- torsion ----------------------------------------------------------------------------------

const cache = new Map<string, TorsionResult>();
/** Tells one set of outlines from another without keeping them. */
export function torsionKey(section: CutSection): string {
  let h = 0, n = 0;
  for (const r of section.regions) for (const ring of [r.outer, ...r.holes]) for (const [x, y] of ring) { h = (h * 1.0000003 + x * 12345.678 + y * 54321.987) % 1e9; n++; }
  return `${n}:${h}`;
}

/**
 * Torsion constant and shear centre of the section, from the Rust solver. Each separate piece
 * is solved on its own and the constants added, which is right for pieces that twist together
 * without being joined along their length; a shear centre is given only for a single piece.
 */
export async function torsionOf(section: CutSection): Promise<TorsionResult> {
  const key = torsionKey(section), hit = cache.get(key);
  if (hit) return hit;
  let J = 0, shear: [number, number] | null = null, error: string | undefined;
  const pieces = section.regions.filter((r) => ringArea(r.outer) > 1e-6 * section.props.area);
  try {
    for (const region of pieces) {
      const rings = [region.outer, ...region.holes];
      if (rings.length > 40) throw new Error('This section has too many holes for its torsion constant to be worked out here.');
      // the solver's work grows with the cube of the corners it is given
      const share = Math.max(14, Math.floor(420 / rings.length));
      const [outer, ...holes] = rings.map((r) => limitRing(r, share));
      const { result } = await solve<{ j: number; shearCentre: [number, number] }>('torsion', { outer, holes, elements: 600 });
      J += result.j;
      if (pieces.length === 1) shear = result.shearCentre;
    }
  } catch (e) { error = (e as Error).message; }
  const out: TorsionResult = { key, J: error ? NaN : J, shear: error ? null : shear, pieces: pieces.length, error };
  if (cache.size > 60) cache.clear();
  cache.set(key, out);
  return out;
}

// ---- tables -----------------------------------------------------------------------------------

export interface PropRow { name: string; value: string; unit: string; title?: string;
  /** The value as a plain number in `unit`, for files a spreadsheet will read */
  plain?: string }
export interface PropGroup { title: string; rows: PropRow[] }

/** Everything worked out for the section, in the groups the panel, the sheet, the report and the CSV all show. */
export function sectionGroups(doc: SectionDoc, section: CutSection, torsion: TorsionResult | null, u: SectionUnits): PropGroup[] {
  const p = section.props, mat = materialById(doc.materialId);
  const row = (name: string, si: number, unit: string, title?: string, sig = 4): PropRow => ({ name, value: Number.isFinite(si) ? q(si, unit, sig) : '–', unit, title, plain: Number.isFinite(si) ? String(Number(conv(si, unit).toPrecision(6))) : '' });
  const span = Math.max(section.width, section.height), deg = (p.theta * 180) / Math.PI;
  // an axis is the same line whichever way along it one looks: keep the angle in (−90°, 90°]
  const theta = Math.abs(deg) < 1e-4 ? 0 : deg <= -90 + 1e-4 ? deg + 180 : deg;
  const J = torsion && !torsion.error ? torsion.J : NaN;
  const groups: PropGroup[] = [
    { title: 'Size', rows: [
      row('Area', p.area, u.area),
      row('Edge length', section.perimeter, u.length, 'Length of every edge of the cut, holes included'),
      row('Width', section.width, u.length), row('Height', section.height, u.length),
      row('Centroid from the left', p.xLeft, u.length), row('Centroid from the bottom', p.yBot, u.length),
    ] },
    { title: 'Bending', rows: [
      row('Second moment, x axis', p.Ix, u.second, 'For bending that curves the section up or down'),
      row('Second moment, y axis', p.Iy, u.second, 'For bending that curves the section sideways'),
      row('Product of inertia', dust(p.Ixy, p.Ix + p.Iy), u.second, 'Zero when x and y are the principal axes'),
      row('Section modulus x, top', section.ZxTop, u.modulus), row('Section modulus x, bottom', section.ZxBot, u.modulus),
      row('Section modulus y, left', section.ZyLeft, u.modulus), row('Section modulus y, right', section.ZyRight, u.modulus),
      row('Plastic modulus, x axis', section.Zpx, u.modulus, 'About the level line that halves the area'),
      row('Plastic modulus, y axis', section.Zpy, u.modulus, 'About the upright line that halves the area'),
      row('Radius of gyration, x axis', p.rx, u.length), row('Radius of gyration, y axis', p.ry, u.length),
    ] },
    { title: 'Principal axes', rows: [
      row('Largest second moment', p.I1, u.second), row('Smallest second moment', p.I2, u.second),
      // where the two second moments are equal (a round bar, a square) every axis is a principal axis
      (p.I1 - p.I2) / p.I1 < 1e-3 ? { name: 'Axis 1 from x', value: '–', plain: '', unit: '', title: 'The second moments are the same about every axis, so no direction stands out' } : { name: 'Axis 1 from x', value: fig(theta, 4), plain: String(Number(theta.toPrecision(6))), unit: '°', title: 'Anticlockwise from the x axis to the axis of the largest second moment' },
    ] },
    { title: 'Torsion', rows: [
      row('Torsion constant', J, u.second, 'Saint-Venant torsion constant, by boundary elements'),
      ...(torsion?.shear ? [row('Shear centre, x from centroid', dust(torsion.shear[0] - p.cx, span * 1e3), u.length, undefined, 3), row('Shear centre, y from centroid', dust(torsion.shear[1] - p.cy, span * 1e3), u.length, undefined, 3)] : []),
    ] },
    { title: mat.name, rows: [
      row('Mass per length', p.area * mat.rho, u.massPerLength),
      row('Bending stiffness, x axis', mat.E * p.Ix, u.stiffness, 'Young’s modulus times the second moment about x'),
      row('Bending stiffness, y axis', mat.E * p.Iy, u.stiffness),
      row('Twisting stiffness', mat.G * J, u.stiffness, 'Shear modulus times the torsion constant'),
    ] },
  ];
  return groups;
}

export interface ModelFacts { size: [number, number, number]; volume: number; surface: number; mass: number; centre: [number, number, number]; inertia: [number, number, number]; open: number; tangled: number; triangles: number }

/** Volume, mass and the like of the parts that are showing. Lengths in metres, about the file's own origin. */
export function modelFacts(doc: SectionDoc, summary: MeshSummary): ModelFacts | null {
  const s = UNIT_SCALE[doc.units], rho = materialById(doc.materialId).rho;
  const parts = summary.parts.filter((_, i) => !doc.model?.parts[i]?.hidden);
  if (!parts.length) return null;
  let volume = 0, surface = 0, open = 0, tangled = 0, triangles = 0;
  const m = [0, 0, 0], sec = [0, 0, 0, 0, 0, 0], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    // a part whose faces point inwards still holds the same volume
    const sign = p.volume < 0 ? -1 : 1;
    volume += sign * p.volume; surface += p.area; open += p.openEdges; tangled += p.tangledEdges; triangles += p.count;
    for (let i = 0; i < 3; i++) { m[i] += sign * p.moment[i]; lo[i] = Math.min(lo[i], p.min[i]); hi[i] = Math.max(hi[i], p.max[i]); }
    for (let i = 0; i < 6; i++) sec[i] += sign * p.second[i];
  }
  const c = volume > 0 ? m.map((v) => v / volume) : [0, 0, 0];
  // second moments about the centre of volume, then mass moments of inertia about axes through it
  const xx = sec[0] - volume * c[0] * c[0], yy = sec[1] - volume * c[1] * c[1], zz = sec[2] - volume * c[2] * c[2];
  const k = rho * s ** 5;
  return {
    size: [(hi[0] - lo[0]) * s, (hi[1] - lo[1]) * s, (hi[2] - lo[2]) * s], volume: volume * s ** 3, surface: surface * s * s, mass: rho * volume * s ** 3,
    centre: [0, 1, 2].map((i) => dust((summary.reference[i] + c[i]) * s, Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * s * 10)) as [number, number, number],
    inertia: [(yy + zz) * k, (xx + zz) * k, (xx + yy) * k], open, tangled, triangles,
  };
}

export function modelGroup(doc: SectionDoc, f: ModelFacts, u: SectionUnits): PropGroup {
  const three = (v: number[], unit: string) => v.map((x) => q(x, unit, 4)).join(' × ');
  return { title: 'Whole model', rows: [
    { name: 'Size, x × y × z', value: three(f.size, u.length), unit: u.length },
    { name: 'Volume', value: q(f.volume, u.volume), unit: u.volume },
    { name: 'Surface area', value: q(f.surface, u.surface), unit: u.surface },
    { name: 'Mass', value: q(f.mass, u.mass), unit: u.mass, title: `As solid ${materialById(doc.materialId).name}` },
    { name: 'Centre of mass, x, y, z', value: f.centre.map((x) => q(x, u.length, 4)).join(', '), unit: u.length, title: 'In the file’s own coordinates' },
    { name: 'Inertia about x, y, z', value: f.inertia.map((x) => q(x, u.inertia, 3)).join(', '), unit: u.inertia, title: 'Mass moments of inertia about axes through the centre of mass' },
  ] };
}

// ---- the sheet --------------------------------------------------------------------------------

const TABLE_W = 330, ROW = 14;
/** Pixels to a metre at full size on the printed sheet (96 to the inch). */
const FULL = 96 / 0.0254;
const SCALES = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];
/** Which side the section is looked at from, for each axis the plane can be square to. */
export const SEEN = { x: 'from the +X side', y: 'from the −Y side (the front)', z: 'from the +Z side (above)' };
const scaleName = (s: number) => (s >= 1 ? `${s} : 1` : `1 : ${Math.round(1 / s)}`);

/** Drafting-sheet SVG: the section to a standard scale, a table of its properties, and a picture of where it was cut. */
export function sectionFigure(doc: SectionDoc, units: SectionUnits, section: CutSection | null, torsion: TorsionResult | null, picture: string | null): string {
  const a = sheetArea(), u = units;
  const drawW = a.w - TABLE_W - 30, tx = a.w - TABLE_W - 14;
  const where = cutLabel(doc, (m) => `${q(m, u.length, 5)} ${u.length}`);
  const source = doc.model?.fileName ?? doc.drawing ?? '–';
  const cells = [
    { k: 'Project', v: doc.name, flex: 2 }, { k: 'From', v: source, flex: 1.5 }, { k: 'Section', v: where, flex: 1.2 },
    { k: 'Material', v: materialById(doc.materialId).name, flex: 1.3 }, { k: 'Date', v: new Date().toISOString().slice(0, 10), flex: 0.8 },
  ];
  if (!section) return draftingSheet(<text className="p-th" x={30} y={40}>No section has been cut yet.</text>, cells);
  let scale = 1;
  const lay = fitSection(section, drawW, a.h, { l: 96, r: 96, t: 84, b: 96 }, { x: 0, y: 0 }, (k) => { scale = [...SCALES].reverse().find((s) => s * FULL <= k) ?? SCALES[0]; return scale * FULL; });
  const groups = sectionGroups(doc, section, torsion, u);
  let y = 24;
  const tables = groups.map((g) => {
    const top = y;
    y += 30 + g.rows.length * ROW;
    return (
      <g key={g.title} transform={`translate(${tx} ${top})`}>
        <text className="p-tt" x={0} y={0}>{g.title}</text>
        <line className="p-rule" x1={0} y1={6} x2={TABLE_W} y2={6} />
        {g.rows.map((r, i) => <g key={r.name}>
          <text className="p-th" x={0} y={19 + i * ROW} style={{ fontSize: 10.5 }}>{r.name}</text>
          <text className="p-td" x={TABLE_W - 44} y={19 + i * ROW} textAnchor="end">{r.value}</text>
          <text className="p-th" x={TABLE_W - 38} y={19 + i * ROW} style={{ fontSize: 10.5 }}>{r.unit}</text>
        </g>)}
      </g>
    );
  });
  const room = a.h - y - 30, pw = TABLE_W, ph = Math.min(190, room);
  return draftingSheet(
    <>
      <SectionDrawing section={section} lay={lay} unit={u.length} shear={torsion?.shear} theme="draft" />
      <text className="p-th" x={16} y={a.h - 14}>Scale {scaleName(scale)} on A4. Seen {doc.model ? SEEN[doc.plane.axis] : 'as drawn'}{doc.turn ? `, turned ${doc.turn * 90}°` : ''}{doc.mirror ? ', mirrored' : ''}.</text>
      <line className="p-rule" x1={tx - 16} y1={0} x2={tx - 16} y2={a.h} />
      {tables}
      {picture && ph > 90 && <g transform={`translate(${tx} ${y + 4})`}>
        <text className="p-tt" x={0} y={0}>Where the section is taken</text>
        <rect className="x-inset" x={0} y={8} width={pw} height={ph} />
        <image href={picture} x={2} y={10} width={pw - 4} height={ph - 4} preserveAspectRatio="xMidYMid meet" />
      </g>}
    </>,
    cells,
  );
}

/** The sheet for a section that is not open in the tool: its outlines as last cut are enough. */
export async function sectionFigureOf(doc: SectionDoc, system: UnitSystemId): Promise<string> {
  const { section } = sectionOf(doc);
  return sectionFigure(doc, sectionUnits(system), section, section ? await torsionOf(section) : null, null);
}
