import { create } from 'zustand';
import { createDocStore, newId } from '../../state/docStore';
import type { Verdict } from '../../design/ui';

// ---- document ------------------------------------------------------------------
// SI throughout: m, m³/s, Pa (gauge), kg/m³, Pa·s. Heads are metres of the fluid.

export const G = 9.80665;
export const ATMOSPHERE = 101325;

export type NodeType = 'junction' | 'tank' | 'boundary';
export interface PNode {
  id: string; name: string; type: NodeType;
  /** Position on the drawing, m. y grows downward; in a side view y = −elevation. */
  x: number; y: number;
  elevation: number;
  /** Junction: flow drawn off, m³/s */
  demand: number;
  /** Tank: liquid depth above the node, m */
  level: number;
  /** Pressure boundary: gauge pressure held here, Pa (0 is an open outlet) */
  pressure: number;
}

export const FITTINGS = {
  elbow90: { label: '90° elbows', k: 0.75 },
  elbow45: { label: '45° elbows', k: 0.35 },
  teeRun: { label: 'Tees, straight through', k: 0.4 },
  teeBranch: { label: 'Tees, through the branch', k: 1.0 },
  entrance: { label: 'Sharp entrances', k: 0.5 },
  exit: { label: 'Exits into a tank', k: 1.0 },
} as const;
export type FittingId = keyof typeof FITTINGS;

export const VALVES = {
  gate: { label: 'Gate valve', k: 0.17 },
  ball: { label: 'Ball valve', k: 0.05 },
  butterfly: { label: 'Butterfly valve', k: 0.45 },
  globe: { label: 'Globe valve', k: 6 },
  check: { label: 'Check valve, swing', k: 2 },
  orifice: { label: 'Orifice or other restriction', k: 2.5 },
} as const;
export type ValveType = keyof typeof VALVES;

interface LinkBase { id: string; name: string; from: string; to: string; open: boolean }
export interface PPipe extends LinkBase {
  type: 'pipe';
  /** Used when autoLength is off */
  length: number;
  /** Take the length from the drawing */
  autoLength: boolean;
  /** Inside diameter */
  diameter: number;
  roughness: number;
  fittings: Partial<Record<FittingId, number>>;
  /** Any other loss coefficient */
  kExtra: number;
}
export interface PValve extends LinkBase { type: 'valve'; valveType: ValveType; diameter: number; k: number }
export interface PPump extends LinkBase {
  type: 'pump';
  shutoffHead: number; designFlow: number; designHead: number;
  /** Fraction of rated speed */
  speed: number;
  efficiency: number;
  /** Net positive suction head the pump needs, m */
  npshRequired: number;
}
export type PLink = PPipe | PValve | PPump;

export interface PipesDoc {
  kind: 'pipes';
  name: string;
  /** side: height on the drawing is elevation. plan: seen from above, elevations typed. */
  layout: 'side' | 'plan';
  fluidId: string;
  density: number; viscosity: number;
  /** Absolute vapour pressure, Pa */
  vapourPressure: number;
  nodes: PNode[];
  links: PLink[];
  /** Limits the results are checked against */
  maxVelocity: number; minPressure: number;
}

export const FLUIDS = [
  { id: 'water10', name: 'Water, 10 °C', density: 999.7, viscosity: 1.307e-3, vapourPressure: 1228 },
  { id: 'water20', name: 'Water, 20 °C', density: 998.2, viscosity: 1.002e-3, vapourPressure: 2339 },
  { id: 'water40', name: 'Water, 40 °C', density: 992.2, viscosity: 0.653e-3, vapourPressure: 7384 },
  { id: 'water60', name: 'Water, 60 °C', density: 983.2, viscosity: 0.467e-3, vapourPressure: 19946 },
  { id: 'water80', name: 'Water, 80 °C', density: 971.8, viscosity: 0.355e-3, vapourPressure: 47414 },
  { id: 'seawater', name: 'Sea water, 15 °C', density: 1026, viscosity: 1.22e-3, vapourPressure: 1670 },
  { id: 'glycol30', name: 'Ethylene glycol 30 %, 20 °C', density: 1038, viscosity: 2.2e-3, vapourPressure: 1900 },
  { id: 'diesel', name: 'Diesel fuel, 20 °C', density: 835, viscosity: 3.0e-3, vapourPressure: 300 },
  { id: 'vg46', name: 'Hydraulic oil ISO VG 46, 40 °C', density: 870, viscosity: 0.04, vapourPressure: 1 },
] as const;

/** Steel pipe to ASME B36.10 schedule 40: nominal size and inside diameter, m. */
export const PIPE_SIZES = [
  ['DN15 (½ in)', 0.0158], ['DN20 (¾ in)', 0.02093], ['DN25 (1 in)', 0.02664], ['DN32 (1¼ in)', 0.03505], ['DN40 (1½ in)', 0.04089],
  ['DN50 (2 in)', 0.0525], ['DN65 (2½ in)', 0.06271], ['DN80 (3 in)', 0.07793], ['DN100 (4 in)', 0.10226], ['DN125 (5 in)', 0.12819],
  ['DN150 (6 in)', 0.15405], ['DN200 (8 in)', 0.20272], ['DN250 (10 in)', 0.25451], ['DN300 (12 in)', 0.30323],
] as const;

export const ROUGHNESS = [
  ['Drawn tube, copper, plastic', 1.5e-6], ['Stainless steel', 1.5e-5], ['Commercial steel', 4.5e-5], ['Galvanised steel', 1.5e-4],
  ['Cast iron', 2.6e-4], ['Concrete', 1e-3],
] as const;

const node = (id: string, name: string, type: NodeType, x: number, elevation: number, extra: Partial<PNode> = {}): PNode =>
  ({ id, name, type, x, y: -elevation, elevation, demand: 0, level: 0, pressure: 0, ...extra });
const pipe = (id: string, name: string, from: string, to: string, diameter: number, fittings: PPipe['fittings'] = {}): PPipe =>
  ({ id, name, type: 'pipe', from, to, open: true, length: 1, autoLength: true, diameter, roughness: 4.5e-5, fittings, kExtra: 0 });

/** Worked example: a pump lifts water to a header tank and feeds a wash-down outlet through a throttled valve. */
export const defaultPipes = (): PipesDoc => ({
  kind: 'pipes', name: 'Header tank supply', layout: 'side',
  fluidId: 'water20', density: 998.2, viscosity: 1.002e-3, vapourPressure: 2339,
  maxVelocity: 3, minPressure: 0,
  nodes: [
    node('t1', 'Supply tank', 'tank', 0, 0, { level: 2 }),
    node('j1', 'J1', 'junction', 4, 0),
    node('j2', 'J2', 'junction', 5.5, 0),
    node('j3', 'J3', 'junction', 5.5, 6),
    node('j4', 'J4', 'junction', 11, 6),
    node('t2', 'Header tank', 'tank', 11, 9, { level: 1 }),
    node('j5', 'Take-off', 'junction', 15, 6, { demand: 0.0005 }),
    node('j6', 'J6', 'junction', 16.5, 6),
    node('b1', 'Wash-down outlet', 'boundary', 20, 6),
  ],
  links: [
    pipe('p1', 'P1', 't1', 'j1', 0.06271, { entrance: 1 }),
    { id: 'pu1', name: 'PU1', type: 'pump', from: 'j1', to: 'j2', open: true, shutoffHead: 16, designFlow: 0.0045, designHead: 11, speed: 1, efficiency: 0.62, npshRequired: 3 },
    pipe('p2', 'P2', 'j2', 'j3', 0.0525, { elbow90: 1 }),
    pipe('p3', 'P3', 'j3', 'j4', 0.0525, { elbow90: 1 }),
    pipe('p4', 'P4', 'j4', 't2', 0.04089, { teeBranch: 1, exit: 1 }),
    pipe('p5', 'P5', 'j4', 'j5', 0.04089, { teeRun: 1 }),
    { id: 'v1', name: 'V1', type: 'valve', from: 'j5', to: 'j6', open: true, valveType: 'globe', diameter: 0.04089, k: 30 },
    pipe('p6', 'P6', 'j6', 'b1', 0.04089),
  ],
});

export const blankPipes = (): PipesDoc => ({ ...defaultPipes(), name: 'New pipe network', nodes: [], links: [] });

export const usePipes = createDocStore<PipesDoc>(defaultPipes);

// ---- interface state -----------------------------------------------------------

export type PipesToolId = 'select' | NodeType | 'pipe' | 'pump' | 'valve';
export type ColourBy = 'velocity' | 'pressure' | 'none';
interface PipesUi {
  selection: string | null;
  tool: PipesToolId;
  /** Start node of the link being drawn */
  pending: string | null;
  camera: { x: number; y: number; k: number } | null;
  colourBy: ColourBy;
  playing: boolean;
  select: (id: string | null) => void;
  setTool: (t: PipesToolId) => void;
  set: (p: Partial<Pick<PipesUi, 'camera' | 'colourBy' | 'playing' | 'pending'>>) => void;
}
export const usePipesUi = create<PipesUi>((set) => ({
  selection: null, tool: 'select', pending: null, camera: null, colourBy: 'velocity', playing: true,
  select: (selection) => set({ selection }),
  setTool: (tool) => set({ tool, pending: null }),
  set: (p) => set(p),
}));

// ---- geometry and editing ------------------------------------------------------

export const nodeById = (doc: PipesDoc, id: string | null | undefined) => (id ? doc.nodes.find((n) => n.id === id) : undefined);
export const linkById = (doc: PipesDoc, id: string | null | undefined) => (id ? doc.links.find((l) => l.id === id) : undefined);

/** Length the solver uses for a pipe. */
export function pipeLength(doc: PipesDoc, p: PPipe): number {
  if (!p.autoLength) return p.length;
  const a = nodeById(doc, p.from), b = nodeById(doc, p.to);
  if (!a || !b) return p.length;
  // a side view already shows the rise; a plan needs the difference in elevation added
  return doc.layout === 'side' ? Math.hypot(b.x - a.x, b.y - a.y) : Math.hypot(b.x - a.x, b.y - a.y, b.elevation - a.elevation);
}
export const pipeK = (p: PPipe) => p.kExtra + (Object.keys(FITTINGS) as FittingId[]).reduce((s, f) => s + (p.fittings[f] ?? 0) * FITTINGS[f].k, 0);

/** Total head held at a tank or pressure boundary. */
export const fixedHead = (doc: PipesDoc, n: PNode) => (n.type === 'tank' ? n.elevation + n.level : n.elevation + n.pressure / (doc.density * G));

const PREFIX = { junction: 'J', tank: 'T', boundary: 'B', pipe: 'P', valve: 'V', pump: 'PU' } as const;
function nextName(doc: PipesDoc, kind: keyof typeof PREFIX): string {
  const taken = new Set([...doc.nodes, ...doc.links].map((p) => p.name));
  for (let n = 1; ; n++) if (!taken.has(`${PREFIX[kind]}${n}`)) return `${PREFIX[kind]}${n}`;
}

export function addNode(doc: PipesDoc, type: NodeType, x: number, y: number, elevation?: number): { doc: PipesDoc; id: string } {
  const id = newId('n');
  const n: PNode = { id, name: nextName(doc, type), type, x, y, elevation: doc.layout === 'side' ? -y : elevation ?? 0, demand: 0, level: type === 'tank' ? 1 : 0, pressure: 0 };
  return { doc: { ...doc, nodes: [...doc.nodes, n] }, id };
}

export function addLink(doc: PipesDoc, type: PLink['type'], from: string, to: string): { doc: PipesDoc; id: string } | null {
  if (from === to || !nodeById(doc, from) || !nodeById(doc, to)) return null;
  const id = newId('l'), name = nextName(doc, type);
  // new parts take the size of the line they join
  const near = [...doc.links].reverse().find((l): l is PPipe => l.type === 'pipe' && (l.from === from || l.to === from || l.from === to || l.to === to))
    ?? [...doc.links].reverse().find((l): l is PPipe => l.type === 'pipe');
  const diameter = near?.diameter ?? 0.0525, roughness = near?.roughness ?? 4.5e-5;
  const link: PLink = type === 'pipe' ? { id, name, type, from, to, open: true, length: 1, autoLength: true, diameter, roughness, fittings: {}, kExtra: 0 }
    : type === 'valve' ? { id, name, type, from, to, open: true, valveType: 'gate', diameter, k: VALVES.gate.k }
    : { id, name, type, from, to, open: true, shutoffHead: 25, designFlow: 0.003, designHead: 18, speed: 1, efficiency: 0.6, npshRequired: 3 };
  return { doc: { ...doc, links: [...doc.links, link] }, id };
}

/** Closest point on a pipe's drawn line, as a fraction of the way along it. */
export function alongPipe(doc: PipesDoc, p: PLink, x: number, y: number): { t: number; dist: number } | null {
  const a = nodeById(doc, p.from), b = nodeById(doc, p.to);
  if (!a || !b) return null;
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
  return { t, dist: Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)) };
}

/**
 * Cut a pipe at fraction `t` and put a junction, valve or pump there.
 * Returns the id of the part that was put in.
 */
export function splitPipe(doc: PipesDoc, pipeId: string, t: number, insert: 'junction' | 'valve' | 'pump', gap = 0.5): { doc: PipesDoc; id: string } | null {
  const p = linkById(doc, pipeId);
  const a = nodeById(doc, p?.from), b = nodeById(doc, p?.to);
  if (!p || p.type !== 'pipe' || !a || !b) return null;
  const drawn = Math.hypot(b.x - a.x, b.y - a.y);
  const half = insert === 'junction' ? 0 : Math.min(gap / 2, drawn * 0.2) / Math.max(drawn, 1e-9);
  const tc = Math.max(half + 0.05, Math.min(1 - half - 0.05, t));
  const at = (f: number) => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, elevation: a.elevation + (b.elevation - a.elevation) * f });
  let d = doc;
  const place = (f: number) => { const q = at(f); const r = addNode(d, 'junction', q.x, q.y, q.elevation); d = r.doc; return r.id; };
  const n1 = place(tc - half), n2 = insert === 'junction' ? n1 : place(tc + half);
  const second: PPipe = { ...p, id: newId('l'), name: nextName(d, 'pipe'), from: n2, to: p.to, length: p.length * (1 - tc - half), fittings: {}, kExtra: 0 };
  d = { ...d, links: d.links.flatMap((l) => (l.id === p.id ? [{ ...p, to: n1, length: p.length * (tc - half) }, second] : [l])) };
  if (insert === 'junction') return { doc: d, id: n1 };
  const made = addLink(d, insert, n1, n2);
  return made && { doc: made.doc, id: made.id };
}

export function removePart(doc: PipesDoc, id: string): PipesDoc {
  if (doc.nodes.some((n) => n.id === id)) return { ...doc, nodes: doc.nodes.filter((n) => n.id !== id), links: doc.links.filter((l) => l.from !== id && l.to !== id) };
  return { ...doc, links: doc.links.filter((l) => l.id !== id) };
}

export function moveNode(doc: PipesDoc, id: string, x: number, y: number): PipesDoc {
  return { ...doc, nodes: doc.nodes.map((n) => (n.id === id ? { ...n, x, y, elevation: doc.layout === 'side' ? -y : n.elevation } : n)) };
}

export const patchNode = (doc: PipesDoc, id: string, p: Partial<PNode>): PipesDoc =>
  ({ ...doc, nodes: doc.nodes.map((n) => (n.id === id ? { ...n, ...p, ...(doc.layout === 'side' && p.elevation !== undefined ? { y: -p.elevation } : {}) } : n)) });
export const patchLink = <T extends PLink>(doc: PipesDoc, id: string, p: Partial<T>): PipesDoc =>
  ({ ...doc, links: doc.links.map((l) => (l.id === id ? ({ ...l, ...p } as PLink) : l)) });

export function setLayout(doc: PipesDoc, layout: PipesDoc['layout']): PipesDoc {
  if (layout === doc.layout) return doc;
  // going to a side view, every node moves to the height of its elevation
  return { ...doc, layout, nodes: layout === 'side' ? doc.nodes.map((n) => ({ ...n, y: -n.elevation })) : doc.nodes };
}

export function reverseLink(doc: PipesDoc, id: string): PipesDoc {
  return { ...doc, links: doc.links.map((l) => (l.id === id ? { ...l, from: l.to, to: l.from } : l)) };
}

// ---- solving -------------------------------------------------------------------

export interface NodeResult { id: string; supplied: boolean; head: number | null; pressure: number | null; inflow: number }
export interface LinkResult { id: string; state: 'open' | 'closed' | 'blocked'; flow: number; velocity: number; reynolds: number; frictionFactor: number; headLoss: number; regime: 'still' | 'laminar' | 'transitional' | 'turbulent'; maxFlow?: number }
export interface PipeSolution { converged: boolean; iterations: number; imbalance: number; nodes: NodeResult[]; links: LinkResult[] }

/** What the Rust solver is given. */
export function solverInput(doc: PipesDoc) {
  return {
    fluid: { density: doc.density, viscosity: doc.viscosity },
    gravity: G,
    nodes: doc.nodes.map((n) => ({ id: n.id, elevation: n.elevation, fixedHead: n.type === 'junction' ? null : fixedHead(doc, n), demand: n.type === 'junction' ? n.demand : 0 })),
    links: doc.links.map((l) => {
      const base = { id: l.id, from: l.from, to: l.to, open: l.open };
      if (l.type === 'pipe') return { ...base, kind: 'pipe', length: pipeLength(doc, l), diameter: l.diameter, roughness: l.roughness, kLoss: pipeK(l), check: false };
      if (l.type === 'valve') return { ...base, kind: 'valve', diameter: l.diameter, kLoss: l.k, check: l.valveType === 'check' };
      return { ...base, kind: 'pump', shutoffHead: l.shutoffHead, designFlow: l.designFlow, designHead: l.designHead, speed: l.speed };
    }),
  };
}

export interface PipeCheck { target: string; name: string; value: string; sub?: string; verdict: Verdict; used: number; allowed?: number }
export interface PumpDuty { flow: number; head: number; hydraulicPower: number; shaftPower: number; npshAvailable: number | null; maxFlow: number }
export interface PipesAnalysis {
  solved: boolean;
  error?: string;
  converged: boolean;
  nodeRes: Map<string, NodeResult>;
  linkRes: Map<string, LinkResult>;
  pumps: Map<string, PumpDuty>;
  checks: PipeCheck[];
  verdictOf: Map<string, Verdict>;
  overall: Verdict;
  failing: number;
  /** Flow fed in by tanks and boundaries, m³/s */
  supply: number;
  maxVelocity: number;
  minPressure: number | null;
  maxPressure: number | null;
}

const worse = (a: Verdict | undefined, b: Verdict): Verdict => (a === 'fail' || b === 'fail' ? 'fail' : a === 'low' || b === 'low' ? 'low' : 'pass');

export interface PipeFormat { flow: (si: number) => string; pressure: (si: number) => string; velocity: (si: number) => string; head: (si: number) => string }

/** Turn the solver's numbers into checks against the limits. */
export function analyse(doc: PipesDoc, solution: PipeSolution | null, error: string | undefined, fmt: PipeFormat): PipesAnalysis {
  const nodeRes = new Map((solution?.nodes ?? []).map((n) => [n.id, n]));
  const linkRes = new Map((solution?.links ?? []).map((l) => [l.id, l]));
  const out: PipesAnalysis = { solved: !!solution && !error, error, converged: solution?.converged ?? false, nodeRes, linkRes, pumps: new Map(), checks: [], verdictOf: new Map(), overall: 'pass', failing: 0, supply: 0, maxVelocity: 0, minPressure: null, maxPressure: null };
  if (!solution || error) { out.overall = error ? 'fail' : 'pass'; out.failing = error ? 1 : 0; return out; }
  const mark = (id: string, v: Verdict) => out.verdictOf.set(id, worse(out.verdictOf.get(id), v));

  out.supply = solution.nodes.reduce((s, n) => s + Math.max(0, n.inflow), 0);
  if (!solution.converged) out.checks.push({ target: '', name: 'Solution', value: 'not settled', sub: `The flows were still changing after ${solution.iterations} rounds. Treat the numbers as approximate.`, verdict: 'fail', used: 1 });

  const cut = doc.nodes.filter((n) => nodeRes.get(n.id)?.supplied === false);
  for (const n of cut) mark(n.id, n.type === 'junction' && n.demand > 0 ? 'fail' : 'low');
  const dry = cut.filter((n) => n.demand > 0);
  if (dry.length) out.checks.push({ target: dry[0].id, name: 'Supply', value: `${dry.length} cut off`, sub: `Nothing reaches ${dry.map((n) => n.name).join(', ')}. Open a valve or connect it to a tank.`, verdict: 'fail', used: 1 });

  // highest velocity
  let fastest: { l: PLink; v: number } | undefined;
  for (const l of doc.links) {
    const r = linkRes.get(l.id);
    if (!r || l.type === 'pump') continue;
    const v = Math.abs(r.velocity);
    if (v > doc.maxVelocity) mark(l.id, 'fail'); else if (v > 0.85 * doc.maxVelocity) mark(l.id, 'low');
    if (!fastest || v > fastest.v) fastest = { l, v };
  }
  if (fastest && fastest.v > 0) {
    out.maxVelocity = fastest.v;
    const ratio = fastest.v / doc.maxVelocity;
    out.checks.push({ target: fastest.l.id, name: 'Highest velocity', value: fmt.velocity(fastest.v), sub: `in ${fastest.l.name}, limit ${fmt.velocity(doc.maxVelocity)}`, verdict: ratio > 1 ? 'fail' : ratio > 0.85 ? 'low' : 'pass', used: ratio / 1.25, allowed: 0.8 });
  }

  // lowest pressure at a junction
  let lowest: { n: PNode; p: number } | undefined;
  for (const n of doc.nodes) {
    const p = nodeRes.get(n.id)?.pressure;
    if (p === null || p === undefined) continue;
    out.maxPressure = Math.max(out.maxPressure ?? -Infinity, p);
    if (n.type !== 'junction') continue;
    if (p < doc.minPressure) mark(n.id, 'fail');
    if (!lowest || p < lowest.p) lowest = { n, p };
  }
  if (lowest) {
    out.minPressure = lowest.p;
    const span = Math.max(1, (out.maxPressure ?? lowest.p) - doc.minPressure);
    out.checks.push({ target: lowest.n.id, name: 'Lowest pressure', value: fmt.pressure(lowest.p), sub: `at ${lowest.n.name}, at least ${fmt.pressure(doc.minPressure)} wanted`, verdict: lowest.p < doc.minPressure ? 'fail' : 'pass', used: 1 - Math.max(0, Math.min(1, (lowest.p - doc.minPressure) / span)), allowed: 1 });
  }

  // pumps: where on the curve, and suction head
  for (const l of doc.links) {
    if (l.type !== 'pump') continue;
    const r = linkRes.get(l.id);
    if (!r) continue;
    const head = -r.headLoss, maxFlow = r.maxFlow ?? 0;
    const suction = nodeRes.get(l.from)?.pressure;
    const npsh = suction === null || suction === undefined ? null : (suction + ATMOSPHERE - doc.vapourPressure) / (doc.density * G);
    const hydraulic = doc.density * G * r.flow * Math.max(0, head);
    out.pumps.set(l.id, { flow: r.flow, head, hydraulicPower: hydraulic, shaftPower: hydraulic / Math.max(0.01, l.efficiency), npshAvailable: npsh, maxFlow });
    if (!l.open) continue;
    const frac = r.flow / (l.designFlow * l.speed);
    const v: Verdict = r.flow <= 0 || head <= 0 ? 'fail' : frac < 0.5 || frac > 1.25 ? 'low' : 'pass';
    mark(l.id, v);
    out.checks.push({
      target: l.id, name: `${l.name} duty`, value: r.flow <= 0 ? 'no flow' : head <= 0 ? `${fmt.flow(r.flow)}, adds no head` : `${fmt.flow(r.flow)} at ${fmt.head(head)}`,
      sub: r.flow <= 0 ? 'The pump cannot overcome the head against it.' : head <= 0 ? 'Flow is beyond the end of the pump curve.' : `${Math.round(frac * 100)} % of design flow${frac < 0.5 ? ', far left on the curve' : frac > 1.25 ? ', far right on the curve' : ''}`,
      verdict: v, used: maxFlow > 0 ? Math.min(1, r.flow / maxFlow) : 0, allowed: maxFlow > 0 ? Math.min(1, (l.designFlow * l.speed) / maxFlow) : undefined,
    });
    if (npsh !== null && r.flow > 0) {
      const nv: Verdict = npsh < l.npshRequired ? 'fail' : npsh < l.npshRequired + 0.6 ? 'low' : 'pass';
      mark(l.id, nv);
      out.checks.push({ target: l.id, name: `${l.name} suction head`, value: `${fmt.head(npsh)} available`, sub: `needs ${fmt.head(l.npshRequired)}${nv === 'fail' ? '; the pump would cavitate' : ''}`, verdict: nv, used: Math.min(1, l.npshRequired / Math.max(npsh, 1e-9)), allowed: 1 });
    }
  }

  out.failing = out.checks.filter((c) => c.verdict === 'fail').length;
  out.overall = out.failing ? 'fail' : out.checks.some((c) => c.verdict === 'low') || cut.length ? 'low' : 'pass';
  return out;
}
