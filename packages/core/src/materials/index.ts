// Material library. Values are typical room-temperature figures for common supply
// conditions; they are starting points and every entry is editable in the app.
// All values SI: Pa, kg/m³.

export type MaterialGroup = 'Steel' | 'Stainless steel' | 'Aluminium' | 'Cast iron' | 'Copper alloy' | 'Titanium' | 'Plastic';

export interface Material {
  id: string;
  name: string;
  group: MaterialGroup;
  /** Young's modulus */
  E: number;
  /** Shear modulus */
  G: number;
  /** Poisson's ratio */
  nu: number;
  /** Density */
  rho: number;
  /** Yield (or 0.2 % proof) strength */
  Sy: number;
  /** Ultimate tensile strength */
  Su: number;
  /** Unmodified rotating-beam endurance limit, if known. Otherwise estimated. */
  Se?: number;
  note?: string;
  /**
   * Gear endurance limits: allowable contact stress number and nominal bending stress number
   * (ISO 6336-5, quality MQ, typical hardness for the condition). Only on materials suited to gears.
   */
  gear?: { sigmaHlim: number; sigmaFlim: number };
}

const GPa = 1e9, MPa = 1e6;
const m = (id: string, name: string, group: MaterialGroup, E: number, G: number, nu: number, rho: number, Sy: number, Su: number, extra: Partial<Material> = {}): Material =>
  ({ id, name, group, E: E * GPa, G: G * GPa, nu, rho, Sy: Sy * MPa, Su: Su * MPa, ...extra });

export const MATERIALS: Material[] = [
  m('s235', 'S235JR structural steel', 'Steel', 210, 81, 0.3, 7850, 235, 360),
  m('s355', 'S355JR structural steel', 'Steel', 210, 81, 0.3, 7850, 355, 490),
  m('c45-n', 'C45 (1045) normalised', 'Steel', 210, 81, 0.3, 7850, 340, 620, { gear: { sigmaHlim: 536e6, sigmaFlim: 209e6 } }),
  m('c45-qt', 'C45 (1045) quenched and tempered', 'Steel', 210, 81, 0.3, 7850, 490, 750, { gear: { sigmaHlim: 573e6, sigmaFlim: 218e6 } }),
  m('42crmo4', '42CrMo4 (4140) quenched and tempered', 'Steel', 210, 81, 0.3, 7850, 750, 1000, { gear: { sigmaHlim: 767e6, sigmaFlim: 315e6 } }),
  m('18crnimo7-6', '18CrNiMo7-6 case hardened', 'Steel', 206, 80, 0.3, 7850, 785, 1100, { note: 'Core properties. Surface hardness about 60 HRC.', gear: { sigmaHlim: 1500e6, sigmaFlim: 500e6 } }),
  m('16mncr5', '16MnCr5 case hardened', 'Steel', 206, 80, 0.3, 7850, 590, 880, { note: 'Core properties. Surface hardness about 60 HRC.', gear: { sigmaHlim: 1500e6, sigmaFlim: 430e6 } }),
  m('304', 'AISI 304 stainless (1.4301)', 'Stainless steel', 193, 77, 0.29, 8000, 215, 505),
  m('316', 'AISI 316 stainless (1.4401)', 'Stainless steel', 193, 77, 0.29, 8000, 205, 515),
  m('6061-t6', '6061-T6 aluminium', 'Aluminium', 68.9, 26, 0.33, 2700, 276, 310, { Se: 96.5 * MPa, note: 'Endurance figure is fatigue strength at 5e8 cycles.' }),
  m('6082-t6', '6082-T6 aluminium', 'Aluminium', 70, 26.4, 0.33, 2700, 260, 310, { Se: 95 * MPa, note: 'Endurance figure is fatigue strength at 5e8 cycles.' }),
  m('7075-t6', '7075-T6 aluminium', 'Aluminium', 71.7, 26.9, 0.33, 2810, 503, 572, { Se: 159 * MPa, note: 'Endurance figure is fatigue strength at 5e8 cycles.' }),
  m('gjl-250', 'EN-GJL-250 grey cast iron', 'Cast iron', 110, 44, 0.26, 7200, 165, 250, { note: 'Brittle: no true yield, 0.1 % proof shown.' }),
  m('gjs-500', 'EN-GJS-500-7 ductile iron', 'Cast iron', 169, 66, 0.275, 7100, 320, 500, { gear: { sigmaHlim: 469e6, sigmaFlim: 182e6 } }),
  m('cusn12', 'CuSn12 tin bronze', 'Copper alloy', 110, 41, 0.34, 8700, 140, 260),
  m('ti64', 'Ti-6Al-4V annealed', 'Titanium', 113.8, 44, 0.342, 4430, 880, 950),
  m('pom-c', 'POM-C acetal', 'Plastic', 2.8, 1.0, 0.35, 1410, 65, 67),
  m('pa66', 'PA66 nylon, dry', 'Plastic', 3.2, 1.15, 0.39, 1140, 85, 85),
];

export function materialById(id: string): Material {
  const found = MATERIALS.find((x) => x.id === id);
  if (!found) throw new Error(`No material with id "${id}"`);
  return found;
}

/**
 * Rotating-beam endurance limit before modifying factors.
 * Steels and irons: 0.5 Su capped at 700 MPa (Shigley). Others: the stored figure, else 0.35 Su.
 */
export function baseEnduranceLimit(mat: Material): number {
  if (mat.Se !== undefined) return mat.Se;
  if (mat.group === 'Steel' || mat.group === 'Stainless steel') return Math.min(0.5 * mat.Su, 700e6);
  if (mat.group === 'Cast iron') return 0.4 * mat.Su;
  return 0.35 * mat.Su;
}

/** Materials that carry gear rating data. */
export const GEAR_MATERIALS = MATERIALS.filter((x) => x.gear !== undefined);
