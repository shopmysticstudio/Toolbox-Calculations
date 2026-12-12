import type { UnitSystemId } from '@tbx/core';
import type { DocStore } from '../state/docStore';
import type { Item, ItemKind } from '../state/workspace';
import { beamFigure, beamUnits } from './beam/figure';
import { defaultBeam, useBeam, type BeamDoc } from './beam/model';
import { gearboxFigure, gearboxUnits } from './gearbox/figure';
import { rodFigure, rodUnits } from './rod/figure';
import { blankRod, defaultRod, useRod, type RodDoc } from './rod/model';
import { blankGearbox, defaultGearbox, useGearbox, type GearboxDoc } from './gearbox/model';
import { blankPipes, defaultPipes, usePipes, type PipesDoc } from './pipes/model';
import { blankFlow, defaultFlow, useFlow, type FlowDoc } from './flow/model';
import { blankSection, defaultSection, useSection, type SectionDoc } from './section/model';

export interface KindDef {
  label: string;
  icon: string;
  /** A blank document for "New …" and the worked example */
  blank: () => object;
  example: () => object;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  store: DocStore<any>;
  /** Drafting-sheet SVG for export */
  figure?: (doc: unknown, system: UnitSystemId) => string | Promise<string>;
}

export const KINDS: Partial<Record<ItemKind, KindDef>> = {
  beam: {
    label: 'Beam', icon: 'beam',
    blank: () => ({ ...defaultBeam(), name: 'New beam', supports: [], loads: [] }),
    example: defaultBeam,
    store: useBeam,
    figure: (doc, system) => beamFigure(doc as BeamDoc, beamUnits(system)),
  },
  rod: {
    label: 'Rod or column', icon: 'rod',
    blank: blankRod,
    example: defaultRod,
    store: useRod,
    figure: (doc, system) => rodFigure(doc as RodDoc, rodUnits(system)),
  },
  gearbox: {
    label: 'Gearbox', icon: 'gear',
    blank: blankGearbox,
    example: defaultGearbox,
    store: useGearbox,
    figure: (doc, system) => gearboxFigure(doc as GearboxDoc, gearboxUnits(system)),
  },
  pipes: {
    label: 'Pipe network', icon: 'pipes',
    blank: blankPipes,
    example: defaultPipes,
    store: usePipes,
    // the tool's drawing code and the solver are fetched only when a pipe network is exported or opened
    figure: async (doc, system) => (await import('./pipes/figure')).pipesFigureOf(doc as PipesDoc, system),
  },
  flow: {
    label: '2D flow', icon: 'flow',
    blank: blankFlow,
    example: defaultFlow,
    store: useFlow,
    // runs a short, coarse simulation for the sheet
    figure: async (doc, system) => (await import('./flow/figure')).flowFigureOf(doc as FlowDoc, system),
  },
  section: {
    label: 'CAD section', icon: 'section',
    blank: blankSection,
    example: defaultSection,
    store: useSection,
    // drawn from the outlines as they were last cut, so the model itself is not needed
    figure: async (doc, system) => (await import('./section/figure')).sectionFigureOf(doc as SectionDoc, system),
  },
};

export const kindDef = (k: ItemKind): KindDef => {
  const def = KINDS[k];
  if (!def) throw new Error(`No tool for "${k}" yet`);
  return def;
};

export const itemFigure = (item: Item, system: UnitSystemId): string | Promise<string> | null => KINDS[item.kind]?.figure?.(item.doc, system) ?? null;
