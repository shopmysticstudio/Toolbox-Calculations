import { formatNumber, fromSI, SECTION_LABELS, type UnitSystemId } from '@tbx/core';
import { draftingSheet, sheetArea } from '../../export/sheet';
import { unitFor } from '../../state/settings';
import { BeamDrawing, beamLayout, type BeamUnits } from './BeamDrawing';
import { analyse, type BeamAnalysis, type BeamDoc } from './model';

export const beamUnits = (system: UnitSystemId): BeamUnits => ({
  length: unitFor(system, 'length'), force: unitFor(system, 'force', 'structural'),
  lineLoad: unitFor(system, 'lineLoad', 'structural'), moment: unitFor(system, 'moment', 'structural'), deflection: unitFor(system, 'length'),
});

/** Drafting-sheet SVG of a beam and its diagrams. */
export function beamFigure(doc: BeamDoc, units: BeamUnits, analysis: BeamAnalysis = analyse(doc)): string {
  const a = sheetArea();
  const lay = beamLayout(a.w, a.h, doc.length);
  const r = analysis.result;
  const f = (si: number, u: string) => `${formatNumber(fromSI(si, u), 3)} ${u}`;
  return draftingSheet(<BeamDrawing doc={doc} analysis={analysis} lay={lay} units={units} />, [
    { k: 'Project', v: doc.name, flex: 2 },
    { k: 'Section', v: SECTION_LABELS[doc.section.kind], flex: 1.1 },
    { k: 'Material', v: analysis.material.name.split(' ')[0], flex: 1 },
    { k: 'Largest moment', v: r ? f(r.maxMoment.value, units.moment) : '–', flex: 1.2 },
    { k: 'Largest deflection', v: r ? f(r.maxDeflection.value, units.deflection) : '–', flex: 1.2 },
    { k: 'Date', v: new Date().toISOString().slice(0, 10), flex: 0.9 },
  ]);
}
