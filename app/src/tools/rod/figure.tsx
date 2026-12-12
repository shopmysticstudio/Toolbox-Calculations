import { SECTION_LABELS, type UnitSystemId } from '@tbx/core';
import { HATCH_DEFS } from '../../drawing/theme';
import { draftingSheet, sheetArea } from '../../export/sheet';
import { unitFor } from '../../state/settings';
import { RodDrawing, type RodUnits } from './RodDrawing';
import { analyse, type RodAnalysis, type RodDoc } from './model';

export const rodUnits = (system: UnitSystemId): RodUnits => ({ length: unitFor(system, 'length'), force: system === 'metric' ? 'kN' : 'lbf', torque: unitFor(system, 'moment'), stress: unitFor(system, 'stress') });

/** Drafting-sheet SVG of the member, its section and the column curve. */
export function rodFigure(doc: RodDoc, units: RodUnits, analysis: RodAnalysis = analyse(doc)): string {
  const a = sheetArea();
  const sf = (v?: number) => (v === undefined ? '–' : v > 99 ? '>99' : v.toFixed(2));
  return draftingSheet(<><defs dangerouslySetInnerHTML={{ __html: HATCH_DEFS }} /><RodDrawing doc={doc} analysis={analysis} W={a.w} H={a.h} units={units} /></>, [
    { k: 'Project', v: doc.name, flex: 2 },
    { k: 'Section', v: SECTION_LABELS[doc.section.kind], flex: 1 },
    { k: 'Material', v: analysis.material.name.split(' ')[0], flex: 1 },
    { k: 'Yield safety', v: sf(isFinite(analysis.yieldSafety) ? analysis.yieldSafety : undefined), flex: 0.9 },
    { k: 'Buckling safety', v: sf(analysis.bucklingSafety), flex: 0.9 },
    { k: 'Date', v: new Date().toISOString().slice(0, 10), flex: 0.9 },
  ]);
}

