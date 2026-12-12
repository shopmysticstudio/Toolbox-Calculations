import { formatNumber, fromSI, materialById, shaftLength, type UnitSystemId } from '@tbx/core';
import { draftingSheet, sheetArea } from '../../export/sheet';
import { HATCH_DEFS } from '../../drawing/theme';
import { unitFor } from '../../state/settings';
import { EndView, endLayout, endScene } from './endview';
import { fitLayout, GearboxDrawing, type GbUnits } from './GearboxDrawing';
import { analyse, bearingOf, type GearboxAnalysis, type GearboxDoc } from './model';

export const gearboxUnits = (system: UnitSystemId): GbUnits => ({ length: unitFor(system, 'length'), torque: unitFor(system, 'moment'), power: unitFor(system, 'power') });

const PX_PER_M = 3779.5; // 96 dpi
const SCALES: [string, number][] = [['5 : 1', 5], ['2 : 1', 2], ['1 : 1', 1], ['1 : 2', 0.5], ['1 : 2.5', 0.4], ['1 : 5', 0.2], ['1 : 10', 0.1], ['1 : 20', 0.05], ['1 : 50', 0.02]];

function titleCells(doc: GearboxDoc, analysis: GearboxAnalysis, units: GbUnits, view: string, scale: string) {
  const r = analysis.result;
  return [
    { k: 'Project', v: doc.name, flex: 1.8 },
    { k: 'View', v: view, flex: 1 },
    { k: 'Ratio', v: r.ratio !== undefined ? `${formatNumber(r.ratio, 4)} : 1` : '–', flex: 0.9 },
    { k: 'Input', v: `${formatNumber(fromSI(doc.power, units.power), 3)} ${units.power}, ${formatNumber(doc.speed * 60 / (2 * Math.PI), 4)} rpm`, flex: 1.5 },
    { k: 'Output torque', v: r.outputTorque !== undefined ? `${formatNumber(fromSI(r.outputTorque, units.torque), 3)} ${units.torque}` : '–', flex: 1.1 },
    { k: 'Scale', v: scale, flex: 0.7 },
    { k: 'Date', v: new Date().toISOString().slice(0, 10), flex: 0.9 },
  ];
}

/** Drafting sheet of the section view at a standard drawing scale. */
export function gearboxFigure(doc: GearboxDoc, units: GbUnits, analysis: GearboxAnalysis = analyse(doc)): string {
  const a = sheetArea();
  const free = fitLayout(doc, a.w, a.h);
  const [name, factor] = SCALES.find(([, f]) => f * PX_PER_M <= free.k) ?? SCALES[SCALES.length - 1];
  const lay = fitLayout(doc, a.w, a.h, undefined, factor * PX_PER_M);
  return draftingSheet(<><defs dangerouslySetInnerHTML={{ __html: HATCH_DEFS }} /><GearboxDrawing doc={doc} analysis={analysis} lay={lay} units={units} /></>, titleCells(doc, analysis, units, 'Section', name));
}

/** Drafting sheet of the end view with true tooth outlines. */
export function gearboxEndFigure(doc: GearboxDoc, units: GbUnits, analysis: GearboxAnalysis = analyse(doc)): string {
  const a = sheetArea();
  const scene = endScene(doc, analysis);
  const free = endLayout(scene, a.w, a.h, 30);
  const [name, factor] = SCALES.find(([, f]) => f * PX_PER_M <= free.k) ?? SCALES[SCALES.length - 1];
  const k = factor * PX_PER_M;
  const lay = { k, ox: a.w / 2 - ((scene.x0 + scene.x1) / 2) * k, oy: a.h / 2 };
  return draftingSheet(<EndView scene={scene} lay={lay} />, titleCells(doc, analysis, units, 'End view', name));
}

/** Parts list rows: item, description, material or size, quantity. */
export function partsList(doc: GearboxDoc, units: GbUnits): string[][] {
  const u = units.length, f = (si: number) => formatNumber(fromSI(si, u), 4);
  const rows: string[][] = [];
  doc.shafts.forEach((s) => rows.push([s.name, `Stepped shaft, ${f(shaftLength(s))} ${u} long, ${s.segs.map((q) => `⌀${f(q.d)}×${f(q.len)}`).join(' / ')}`, materialById(s.materialId).name, '1']));
  doc.gears.forEach((g) => rows.push([`Gear z${g.z}`, `${g.beta ? `Helical ${+(Math.abs(g.beta) * 180 / Math.PI).toFixed(1)}° ${g.beta > 0 ? 'right' : 'left'} hand` : 'Spur'}, module ${+(g.mn * 1000).toFixed(3)} mm, face ${f(g.b)} ${u}, on ${doc.shafts.find((s) => s.id === g.shaftId)?.name ?? '?'}`, materialById(g.materialId).name, '1']));
  const count = new Map<string, number>();
  doc.bearings.forEach((b) => count.set(b.designation, (count.get(b.designation) ?? 0) + 1));
  for (const [d, n] of count) { const c = bearingOf({ id: '', shaftId: '', x: 0, designation: d }); rows.push([`Bearing ${d}`, `${c.type} bearing ${c.d * 1000} × ${c.D * 1000} × ${c.B * 1000} mm`, `C ${(c.C / 1000).toFixed(1)} kN`, String(n)]); }
  return rows;
}
