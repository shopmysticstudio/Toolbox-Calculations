import { create } from 'zustand';
import { UNIT_SYSTEMS, type Dimension, type UnitSystemId } from '@tbx/core';

export type ModuleId = 'beam' | 'rod' | 'gearbox' | 'pipes' | 'flow' | 'section';

interface Settings {
  system: UnitSystemId;
  module: ModuleId;
  /** Use the graphics card for simulations where there is one */
  gpu: boolean;
  setSystem: (s: UnitSystemId) => void;
  setModule: (m: ModuleId) => void;
  setGpu: (on: boolean) => void;
}

const saved = (() => {
  try { return JSON.parse(localStorage.getItem('tbx.settings') ?? '{}') as Partial<Settings>; } catch { return {}; }
})();

export const useSettings = create<Settings>((set, get) => {
  const persist = () => { const { system, module, gpu } = get(); try { localStorage.setItem('tbx.settings', JSON.stringify({ system, module, gpu })); } catch { /* storage unavailable */ } };
  return {
    system: saved.system === 'imperial' ? 'imperial' : 'metric',
    module: saved.module ?? 'beam',
    gpu: saved.gpu !== false,
    setSystem: (system) => { set({ system }); persist(); },
    setModule: (module) => { set({ module }); persist(); },
    setGpu: (gpu) => { set({ gpu }); persist(); },
  };
});

/** Per-tool preferences on top of the base unit system (beams read better in kN). */
const STRUCTURAL: Record<UnitSystemId, Partial<Record<Dimension, string>>> = {
  metric: { force: 'kN', lineLoad: 'kN/m', moment: 'kN·m' },
  imperial: { force: 'lbf', lineLoad: 'lbf/ft', moment: 'lbf·ft' },
};

export function unitFor(system: UnitSystemId, dim: Dimension, flavour: 'structural' | 'machine' = 'machine'): string {
  return (flavour === 'structural' ? STRUCTURAL[system][dim] : undefined) ?? UNIT_SYSTEMS[system][dim];
}
