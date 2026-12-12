// Units. Every value inside the core is SI (m, N, Pa, N·m, kg, s, rad, W).
// This module converts at the edges: parsing what a person types and formatting what they read.

export type Dimension =
  | 'length' | 'area' | 'secondMoment' | 'sectionModulus'
  | 'force' | 'moment' | 'lineLoad' | 'stress' | 'stiffness'
  | 'angle' | 'speed' | 'power' | 'mass' | 'density' | 'time' | 'ratio'
  | 'flow' | 'velocity' | 'viscosity';

interface UnitDef { dim: Dimension; factor: number; aliases?: string[] }

const IN = 0.0254, FT = 0.3048, LBF = 4.4482216152605, LB = 0.45359237;

/** Symbol -> SI factor. The key is the canonical symbol used for display. */
export const UNITS: Record<string, UnitDef> = {
  m: { dim: 'length', factor: 1 },
  mm: { dim: 'length', factor: 1e-3 },
  cm: { dim: 'length', factor: 1e-2 },
  'µm': { dim: 'length', factor: 1e-6, aliases: ['um', 'micron'] },
  in: { dim: 'length', factor: IN, aliases: ['inch', '"'] },
  ft: { dim: 'length', factor: FT, aliases: ['foot', 'feet', "'"] },

  'm²': { dim: 'area', factor: 1, aliases: ['m2', 'm^2'] },
  'mm²': { dim: 'area', factor: 1e-6, aliases: ['mm2', 'mm^2'] },
  'cm²': { dim: 'area', factor: 1e-4, aliases: ['cm2', 'cm^2'] },
  'in²': { dim: 'area', factor: IN ** 2, aliases: ['in2', 'in^2'] },

  'm⁴': { dim: 'secondMoment', factor: 1, aliases: ['m4', 'm^4'] },
  'mm⁴': { dim: 'secondMoment', factor: 1e-12, aliases: ['mm4', 'mm^4'] },
  'cm⁴': { dim: 'secondMoment', factor: 1e-8, aliases: ['cm4', 'cm^4'] },
  'in⁴': { dim: 'secondMoment', factor: IN ** 4, aliases: ['in4', 'in^4'] },

  'm³': { dim: 'sectionModulus', factor: 1, aliases: ['m3', 'm^3'] },
  'mm³': { dim: 'sectionModulus', factor: 1e-9, aliases: ['mm3', 'mm^3'] },
  'cm³': { dim: 'sectionModulus', factor: 1e-6, aliases: ['cm3', 'cm^3'] },
  'in³': { dim: 'sectionModulus', factor: IN ** 3, aliases: ['in3', 'in^3'] },

  N: { dim: 'force', factor: 1 },
  kN: { dim: 'force', factor: 1e3 },
  lbf: { dim: 'force', factor: LBF, aliases: ['lb-f'] },
  kip: { dim: 'force', factor: 1e3 * LBF },

  'N·m': { dim: 'moment', factor: 1, aliases: ['Nm', 'N.m', 'N*m'] },
  'kN·m': { dim: 'moment', factor: 1e3, aliases: ['kNm', 'kN.m', 'kN*m'] },
  'N·mm': { dim: 'moment', factor: 1e-3, aliases: ['Nmm', 'N.mm', 'N*mm'] },
  'lbf·ft': { dim: 'moment', factor: LBF * FT, aliases: ['lbf.ft', 'lbf*ft', 'ft·lbf', 'ft.lbf', 'ftlbf', 'lbfft'] },
  'lbf·in': { dim: 'moment', factor: LBF * IN, aliases: ['lbf.in', 'lbf*in', 'in·lbf', 'in.lbf', 'inlbf', 'lbfin'] },

  'N/m': { dim: 'lineLoad', factor: 1 },
  'kN/m': { dim: 'lineLoad', factor: 1e3 },
  'N/mm': { dim: 'lineLoad', factor: 1e3 },
  'lbf/ft': { dim: 'lineLoad', factor: LBF / FT },
  'lbf/in': { dim: 'lineLoad', factor: LBF / IN },

  Pa: { dim: 'stress', factor: 1 },
  kPa: { dim: 'stress', factor: 1e3 },
  MPa: { dim: 'stress', factor: 1e6, aliases: ['N/mm²', 'N/mm2'] },
  GPa: { dim: 'stress', factor: 1e9 },
  bar: { dim: 'stress', factor: 1e5 },
  psi: { dim: 'stress', factor: LBF / IN ** 2 },
  ksi: { dim: 'stress', factor: (1e3 * LBF) / IN ** 2 },

  rad: { dim: 'angle', factor: 1 },
  mrad: { dim: 'angle', factor: 1e-3 },
  '°': { dim: 'angle', factor: Math.PI / 180, aliases: ['deg', 'degree', 'degrees'] },

  'rad/s': { dim: 'speed', factor: 1 },
  rpm: { dim: 'speed', factor: (2 * Math.PI) / 60, aliases: ['r/min', '1/min', 'min⁻¹'] },
  Hz: { dim: 'speed', factor: 2 * Math.PI },

  W: { dim: 'power', factor: 1 },
  kW: { dim: 'power', factor: 1e3 },
  hp: { dim: 'power', factor: 745.69987158227 },

  kg: { dim: 'mass', factor: 1 },
  g: { dim: 'mass', factor: 1e-3 },
  lb: { dim: 'mass', factor: LB, aliases: ['lbm'] },

  'kg/m³': { dim: 'density', factor: 1, aliases: ['kg/m3', 'kg/m^3'] },
  'g/cm³': { dim: 'density', factor: 1e3, aliases: ['g/cm3', 'g/cc'] },
  'lb/in³': { dim: 'density', factor: LB / IN ** 3, aliases: ['lb/in3'] },

  s: { dim: 'time', factor: 1 },
  min: { dim: 'time', factor: 60 },
  h: { dim: 'time', factor: 3600, aliases: ['hr', 'hours'] },

  'm³/s': { dim: 'flow', factor: 1, aliases: ['m3/s', 'm^3/s'] },
  'm³/h': { dim: 'flow', factor: 1 / 3600, aliases: ['m3/h', 'm^3/h', 'm³/hr', 'm3/hr'] },
  'L/s': { dim: 'flow', factor: 1e-3, aliases: ['l/s'] },
  'L/min': { dim: 'flow', factor: 1e-3 / 60, aliases: ['l/min', 'lpm'] },
  gpm: { dim: 'flow', factor: 6.30901964e-5, aliases: ['gal/min', 'usgpm'] },
  'ft³/s': { dim: 'flow', factor: FT ** 3, aliases: ['ft3/s', 'cfs'] },

  'm/s': { dim: 'velocity', factor: 1 },
  'ft/s': { dim: 'velocity', factor: FT, aliases: ['fps'] },
  'km/h': { dim: 'velocity', factor: 1 / 3.6, aliases: ['kph', 'kmh'] },
  mph: { dim: 'velocity', factor: 0.44704, aliases: ['mi/h'] },
  kn: { dim: 'velocity', factor: 1852 / 3600, aliases: ['kt', 'knot', 'knots'] },

  'Pa·s': { dim: 'viscosity', factor: 1, aliases: ['Pa.s', 'Pas', 'Pa*s'] },
  'mPa·s': { dim: 'viscosity', factor: 1e-3, aliases: ['mPa.s', 'mPas', 'cP', 'cp'] },
};
// Stiffness shares symbols with line load, so it is looked up by dimension, not by symbol alone.
const STIFFNESS: Record<string, number> = { 'N/m': 1, 'N/mm': 1e3, 'kN/mm': 1e6, 'kN/m': 1e3, 'lbf/in': LBF / IN };

const lookup = new Map<string, string>();
for (const [sym, def] of Object.entries(UNITS)) {
  lookup.set(sym.toLowerCase(), sym);
  for (const a of def.aliases ?? []) lookup.set(a.toLowerCase(), sym);
}

function factorFor(unit: string, dim?: Dimension): { factor: number; dim: Dimension } {
  if (dim === 'stiffness' && unit in STIFFNESS) return { factor: STIFFNESS[unit], dim };
  if (unit === '' && dim === 'ratio') return { factor: 1, dim };
  const exact = UNITS[unit];
  const sym = exact ? unit : lookup.get(unit.trim().toLowerCase());
  const def = sym ? UNITS[sym] : undefined;
  if (!def) throw new Error(`Unknown unit "${unit}"`);
  if (dim && def.dim !== dim) throw new Error(`"${unit}" is a unit of ${def.dim}, not ${dim}`);
  return { factor: def.factor, dim: def.dim };
}

/** Convert a value in `unit` to SI. */
export function toSI(value: number, unit: string, dim?: Dimension): number {
  return value * factorFor(unit, dim).factor;
}

/** Convert an SI value to `unit`. */
export function fromSI(value: number, unit: string, dim?: Dimension): number {
  return value / factorFor(unit, dim).factor;
}

/** Canonical symbol for whatever the person typed ("Nm" -> "N·m"). */
export function canonicalUnit(unit: string): string {
  if (UNITS[unit]) return unit;
  const sym = lookup.get(unit.trim().toLowerCase());
  if (!sym) throw new Error(`Unknown unit "${unit}"`);
  return sym;
}

export interface ParsedQuantity { si: number; value: number; unit: string }

/**
 * Parse typed input such as "25 mm", "1.5in", "3 kN", "1e3", "2,5 mm".
 * A bare number takes `defaultUnit`. Simple fractions ("3/8 in") are accepted.
 */
export function parseQuantity(text: string, dim: Dimension, defaultUnit: string): ParsedQuantity {
  const t = text.trim().replace(/−/g, '-');
  const m = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?)(?:\s*\/\s*(\d+(?:[.,]\d*)?))?\s*(.*)$/i.exec(t);
  if (!m) throw new Error(`"${text}" is not a number`);
  let value = Number(m[1].replace(',', '.'));
  if (m[2]) value /= Number(m[2].replace(',', '.'));
  if (!Number.isFinite(value)) throw new Error(`"${text}" is not a number`);
  const rawUnit = m[3].trim();
  const unit = rawUnit === '' ? defaultUnit : dim === 'stiffness' && rawUnit in STIFFNESS ? rawUnit : canonicalUnit(rawUnit);
  return { si: toSI(value, unit, dim), value, unit };
}

/** Round to significant figures without exponent notation for ordinary magnitudes. */
export function formatNumber(value: number, sig = 4): string {
  if (!Number.isFinite(value)) return '–';
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1e7 || abs < 1e-4) return value.toExponential(Math.max(0, sig - 1)).replace('e+', 'e');
  const decimals = Math.max(0, sig - 1 - Math.floor(Math.log10(abs)));
  const fixed = value.toFixed(Math.min(decimals, 12));
  return decimals > 0 ? fixed.replace(/\.?0+$/, '') || '0' : fixed;
}

export function formatQuantity(si: number, unit: string, sig = 4, dim?: Dimension): string {
  const v = fromSI(si, unit, dim);
  return unit ? `${formatNumber(v, sig)} ${unit}` : formatNumber(v, sig);
}

export type UnitSystemId = 'metric' | 'imperial';

/** Preferred display unit per dimension for each system. */
export const UNIT_SYSTEMS: Record<UnitSystemId, Record<Dimension, string>> = {
  metric: {
    length: 'mm', area: 'mm²', secondMoment: 'mm⁴', sectionModulus: 'mm³',
    force: 'N', moment: 'N·m', lineLoad: 'N/mm', stress: 'MPa', stiffness: 'N/mm',
    angle: '°', speed: 'rpm', power: 'kW', mass: 'kg', density: 'kg/m³', time: 's', ratio: '',
    flow: 'L/s', velocity: 'm/s', viscosity: 'mPa·s',
  },
  imperial: {
    length: 'in', area: 'in²', secondMoment: 'in⁴', sectionModulus: 'in³',
    force: 'lbf', moment: 'lbf·ft', lineLoad: 'lbf/in', stress: 'ksi', stiffness: 'lbf/in',
    angle: '°', speed: 'rpm', power: 'hp', mass: 'lb', density: 'lb/in³', time: 's', ratio: '',
    flow: 'gpm', velocity: 'ft/s', viscosity: 'mPa·s',
  },
};

export function unitsFor(dim: Dimension): string[] {
  if (dim === 'stiffness') return Object.keys(STIFFNESS);
  return Object.entries(UNITS).filter(([, d]) => d.dim === dim).map(([s]) => s);
}
