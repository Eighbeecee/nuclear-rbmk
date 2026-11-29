/**
 * The RBMK core: point kinetics for the power amplitude with a coarse nodal
 * shape (nodal.ts), 211 individual rods (rods.ts), per-node feedback (fuel,
 * graphite, coolant temperature, void) and per-node xenon and samarium.
 *
 * Each step: rods move, cross sections are rebuilt, the reactivity seen by
 * the kinetics is the last eigenvalue plus a first-order perturbation for
 * what changed since, the power amplitude advances, and node temperatures,
 * void and poisons follow the node powers. The shape is re-solved every
 * SHAPE_INTERVAL of simulated time, or sooner when reactivity has moved.
 */
import { decayHeatAfterShutdown, equilibriumDecayHeat, stepDecayHeat, totalDecayHeat, type DecayHeatState } from '../core/decayHeat';
import { kineticsEquilibrium, stepKinetics, type KineticsState } from '../core/kinetics';
import { equilibriumPoisons, equilibriumXenon, shutdownPoisons, stepPoisons, type PoisonState } from '../core/poisons';
import {
  AXIAL_NODES,
  type CoreDesign,
  COOLANT_TEMP_COEFF,
  DECAY_HEAT_FRACTION,
  DESIGNS,
  DOPPLER_COEFF,
  FUEL_CENTRELINE_FACTOR,
  FUEL_DT_RATED,
  FUEL_TAU,
  GAMMA_PM,
  GRAPHITE_COEFF,
  GRAPHITE_DT_RATED,
  GRAPHITE_TAU,
  KINETICS_SUBSTEP,
  LAMBDA_PROMPT,
  NEUTRON_SOURCE,
  RATED_THERMAL_MW,
  ROD_DRIVE_SPEED,
  SAMARIUM_SIGMA_EQ,
  SM_BURNOUT_100,
  T_REF_COOLANT,
  T_REF_FUEL,
  T_REF_GRAPHITE,
  VOID_ABSORBER_DAMPING,
  XENON_SIGMA_EQ100,
  ZONES,
} from '../params';
import { channelBalance, inletEnthalpy, NODE_RATED_MW, relaxCoolant, SATURATION_TEMP } from './channels';
import { INSERTION_PAIRS, oppositeZone, REFERENCE_DEEP_RODS, RODS } from './lattice';
import { NODES, perturbation, solveShape, type ShapeSolution } from './nodal';
import { operationalMargin, rodAbsorption, rodTravel } from './rods';

/** Re-solve the shape at least this often (simulated seconds), or when reactivity moves this far (Δk/k). */
const SHAPE_INTERVAL = 0.5;
const SHAPE_RHO_TRIGGER = 1e-3;
/** Poisons are advanced in steps of this length. */
const POISON_INTERVAL = 1;

const XE_EQ_100 = equilibriumXenon(1);
const SM_EQ = GAMMA_PM / SM_BURNOUT_100;
const K_REF_FUEL = Math.sqrt(T_REF_FUEL + 273.15);

export interface CoreState {
  design: CoreDesign;
  kinetics: KineticsState;
  decay: DecayHeatState;
  rods: {
    /** Insertion depth, m. */
    pos: number[];
    /** −1 withdrawing, 0 still, +1 inserting (for indication). */
    motion: number[];
  };
  /** Per node (index k·12 + z): fuel, graphite and coolant temperatures (°C) and void fraction. */
  fuel: number[];
  graphite: number[];
  coolant: number[];
  void: number[];
  poisons: PoisonState[];
  shape: ShapeSolution;
  shapeClock: number;
  poisonClock: number;
  /** Reactivity seen by the kinetics, Δk/k. */
  rho: number;
  /** Smoothed reactor period, s (positive = rising; Infinity when steady). */
  period: number;
  /** Coolant boundary (R1): loop (drum) water temperature, °C, and flow fraction. */
  loopTemp: number;
  flowFrac: number;
  /** Summaries refreshed with each shape solve. */
  derived: Derived;
}

export interface Derived {
  /** Operational reactivity margin, equivalent rods. */
  orm: number;
  axial: number[];
  /** Axial offset, %. */
  ao: number;
  zones: number[];
  /** Radial tilt (zone vs opposite zone), %. */
  tilt: number;
}

// ---------------------------------------------------------------- Cross sections

/** Fuel burnup is higher in the centre of a fixed equilibrium core, flattening the radial power. */
const ZONE_KINF_FACTOR = Array.from({ length: ZONES }, (_, z) => (z < 4 ? 0.9935 : 1));

/** Base k∞ (no feedback, no absorbers) for each design, calibrated so the reference 100 % state is critical. */
const kinfCache: Partial<Record<CoreDesign, number>> = {};

const saRod = new Float64Array(NODES);
/** Rod absorption is rebuilt only when a rod has moved (or the design differs). */
const rodCache = { pos: [] as number[], design: '' as string };

function updateRodAbsorption(c: CoreState): void {
  const p = c.rods.pos;
  let same = rodCache.design === c.design && rodCache.pos.length === p.length;
  for (let i = 0; same && i < p.length; i++) if (p[i] !== rodCache.pos[i]) same = false;
  if (same) return;
  rodAbsorption(p, c.design, saRod);
  rodCache.pos = [...p];
  rodCache.design = c.design;
}

export interface CrossSections {
  sa: Float64Array;
  nf: Float64Array;
}

/** Feedback terms per node (Δk∞/k∞). Uses the rod absorption in `saRod` (call updateRodAbsorption first). */
function feedback(c: CoreState, i: number) {
  return {
    doppler: DOPPLER_COEFF * (Math.sqrt(c.fuel[i]! + 273.15) - K_REF_FUEL),
    void: DESIGNS[c.design].voidCoeff * Math.max(0.3, 1 - VOID_ABSORBER_DAMPING * saRod[i]!) * c.void[i]!,
    graphite: GRAPHITE_COEFF * (c.graphite[i]! - T_REF_GRAPHITE),
    coolant: COOLANT_TEMP_COEFF * (c.coolant[i]! - T_REF_COOLANT),
  };
}

export function crossSections(c: CoreState, kinf: number, out: CrossSections): void {
  updateRodAbsorption(c);
  for (let i = 0; i < NODES; i++) {
    const p = c.poisons[i]!;
    out.sa[i] = 1 + saRod[i]! + (XENON_SIGMA_EQ100 * p.xenon) / XE_EQ_100 + (SAMARIUM_SIGMA_EQ * p.samarium) / SM_EQ;
    const f = feedback(c, i);
    out.nf[i] = kinf * ZONE_KINF_FACTOR[i % ZONES]! * (1 + f.doppler + f.void + f.graphite + f.coolant);
  }
}

const xs: CrossSections = { sa: new Float64Array(NODES), nf: new Float64Array(NODES) };

// ---------------------------------------------------------------- Stepping

const tEq = new Float64Array(NODES);
const vEq = new Float64Array(NODES);
const heat = new Float64Array(NODES);

/** Node heat to the coolant, MW (fission minus the delayed share, plus decay heat, by the current shape). */
function nodeHeat(c: CoreState, out: Float64Array): void {
  const thermal = c.kinetics.n * (1 - DECAY_HEAT_FRACTION) + totalDecayHeat(c.decay);
  for (let i = 0; i < NODES; i++) out[i] = thermal * c.shape.power[i]! * NODE_RATED_MW;
}

/** Thermal power as a fraction of rated (fission less the delayed share, plus decay heat). */
export const thermalPower = (c: CoreState) => c.kinetics.n * (1 - DECAY_HEAT_FRACTION) + totalDecayHeat(c.decay);

export interface RodCommand {
  /** Rods driven by the operator or regulator, and the direction (+1 in, −1 out). */
  drive: { rods: readonly number[]; dir: number }[];
  /** AZ-5: every rod inserts at the scram speed. */
  scram: boolean;
}

export function stepRods(c: CoreState, cmd: RodCommand, dt: number): void {
  c.rods.motion.fill(0);
  const speed = DESIGNS[c.design].scramSpeed;
  if (cmd.scram) {
    for (const r of RODS) {
      const max = rodTravel(r.kind);
      if (c.rods.pos[r.i]! < max) {
        c.rods.pos[r.i] = Math.min(max, c.rods.pos[r.i]! + (r.kind === 'USP' ? ROD_DRIVE_SPEED : speed) * dt);
        c.rods.motion[r.i] = 1;
      }
    }
    return;
  }
  for (const d of cmd.drive) {
    if (!d.dir) continue;
    for (const i of d.rods) {
      const r = RODS[i]!;
      const max = rodTravel(r.kind);
      const next = Math.min(max, Math.max(0, c.rods.pos[i]! + d.dir * ROD_DRIVE_SPEED * dt));
      if (next !== c.rods.pos[i]) {
        c.rods.pos[i] = next;
        c.rods.motion[i] = d.dir;
      }
    }
  }
}

export function stepCore(c: CoreState, dt: number): void {
  const kinf = baseKinf(c.design);
  crossSections(c, kinf, xs);
  let drho = perturbation(c.shape, xs.sa, xs.nf);
  c.shapeClock += dt;
  if (c.shapeClock >= SHAPE_INTERVAL - 1e-9 || Math.abs(drho) > SHAPE_RHO_TRIGGER) {
    c.shape = solveShape(xs.sa, xs.nf, c.shape);
    c.shapeClock = 0;
    drho = 0;
    c.derived = derive(c);
  }
  c.rho = 1 - c.shape.lambda + drho;

  // Power amplitude and period.
  const n0 = c.kinetics.n;
  stepKinetics(c.kinetics, c.rho, NEUTRON_SOURCE, dt, KINETICS_SUBSTEP);
  stepDecayHeat(c.decay, c.kinetics.n, dt);
  const omega = Math.log(Math.max(c.kinetics.n, 1e-30) / Math.max(n0, 1e-30)) / dt;
  const prev = Number.isFinite(c.period) ? 1 / c.period : 0;
  const w = prev + (omega - prev) * Math.min(1, dt / 2);
  c.period = Math.abs(w) < 1e-5 ? Infinity : 1 / w;

  // Node temperatures and void.
  nodeHeat(c, heat);
  const fF = 1 - Math.exp(-dt / FUEL_TAU);
  const fG = 1 - Math.exp(-dt / GRAPHITE_TAU);
  const rel = thermalPower(c);
  for (let i = 0; i < NODES; i++) {
    const q = rel * c.shape.power[i]!;
    c.fuel[i] = c.fuel[i]! + (c.coolant[i]! + q * FUEL_DT_RATED - c.fuel[i]!) * fF;
    c.graphite[i] = c.graphite[i]! + (c.coolant[i]! + q * GRAPHITE_DT_RATED - c.graphite[i]!) * fG;
  }
  channelBalance(heat, inletEnthalpy(rel * RATED_THERMAL_MW, c.loopTemp, c.flowFrac), c.flowFrac, tEq, vEq);
  relaxCoolant(c.coolant, c.void, tEq, vEq, dt);

  // Poisons (per node, local fission rate).
  c.poisonClock += dt;
  if (c.poisonClock >= POISON_INTERVAL - 1e-9) {
    for (let i = 0; i < NODES; i++) stepPoisons(c.poisons[i]!, c.kinetics.n * c.shape.power[i]!, c.poisonClock);
    c.poisonClock = 0;
  }
}

// ---------------------------------------------------------------- Readouts

export interface ReactivityBreakdown {
  rods: number;
  xenon: number;
  samarium: number;
  doppler: number;
  void: number;
  graphite: number;
  coolant: number;
}

/** Contributions (pcm) relative to a clean, cold-reference core with all rods out, from first-order perturbation. */
export function reactivityBreakdown(c: CoreState): ReactivityBreakdown {
  const sol = c.shape;
  const kinf = baseKinf(c.design);
  updateRodAbsorption(c);
  const out: ReactivityBreakdown = { rods: 0, xenon: 0, samarium: 0, doppler: 0, void: 0, graphite: 0, coolant: 0 };
  let den = 0;
  for (let i = 0; i < NODES; i++) {
    const p2 = sol.phi[i]! * sol.phi[i]!;
    den += p2 * sol.nf[i]!;
    const base = kinf * ZONE_KINF_FACTOR[i % ZONES]!;
    const f = feedback(c, i);
    const p = c.poisons[i]!;
    out.rods -= p2 * saRod[i]!;
    out.xenon -= (p2 * XENON_SIGMA_EQ100 * p.xenon) / XE_EQ_100;
    out.samarium -= (p2 * SAMARIUM_SIGMA_EQ * p.samarium) / SM_EQ;
    out.doppler += p2 * sol.lambda * base * f.doppler;
    out.void += p2 * sol.lambda * base * f.void;
    out.graphite += p2 * sol.lambda * base * f.graphite;
    out.coolant += p2 * sol.lambda * base * f.coolant;
  }
  for (const k of Object.keys(out) as (keyof ReactivityBreakdown)[]) out[k] = (out[k] / den) * 1e5;
  return out;
}

export const orm = (c: CoreState) => operationalMargin(c.rods.pos, c.design, Float64Array.from(c.shape.phi));

/** Axial power shape (16 values, bottom first, average 1) and the axial offset (top − bottom)/(top + bottom), %. */
export function axialShape(c: CoreState): { shape: number[]; offset: number } {
  const shape = Array.from({ length: AXIAL_NODES }, (_, k) => {
    let s = 0;
    for (let z = 0; z < ZONES; z++) s += c.shape.power[k * ZONES + z]!;
    return s / ZONES;
  });
  const half = AXIAL_NODES / 2;
  const bottom = shape.slice(0, half).reduce((a, b) => a + b, 0);
  const top = shape.slice(half).reduce((a, b) => a + b, 0);
  return { shape, offset: ((top - bottom) / (top + bottom)) * 100 };
}

/** Zone powers (12 values, average 1). */
export function zonePowers(c: CoreState): number[] {
  return Array.from({ length: ZONES }, (_, z) => {
    let s = 0;
    for (let k = 0; k < AXIAL_NODES; k++) s += c.shape.power[k * ZONES + z]!;
    return s / AXIAL_NODES;
  });
}

export const opposite = oppositeZone;

/** Radial tilt, %: the largest difference between a zone and its opposite, relative to their mean. */
export function radialTilt(c: CoreState): number {
  const zp = zonePowers(c);
  let t = 0;
  for (let z = 0; z < ZONES; z++) {
    const a = zp[z]!;
    const b = zp[opposite(z)]!;
    t = Math.max(t, (Math.abs(a - b) / Math.max(1e-9, (a + b) / 2)) * 50);
  }
  return t;
}

/** Left (loop 1) minus right (loop 2) half power, % of the mean. */
export function leftRightTilt(c: CoreState, half: (z: number) => 0 | 1): number {
  const zp = zonePowers(c);
  let l = 0;
  let r = 0;
  zp.forEach((p, z) => (half(z) === 0 ? (l += p) : (r += p)));
  return ((l - r) / ((l + r) / 2)) * 100;
}

export const maxNodePower = (c: CoreState) => c.shape.power.reduce((a, b) => Math.max(a, b), 0);
export const maxFuelCentreline = (c: CoreState) =>
  c.fuel.reduce((m, t, i) => Math.max(m, c.coolant[i]! + (t - c.coolant[i]!) * FUEL_CENTRELINE_FACTOR), -Infinity);

export function derive(c: CoreState): Derived {
  const ax = axialShape(c);
  return { orm: orm(c), axial: ax.shape, ao: ax.offset, zones: zonePowers(c), tilt: radialTilt(c) };
}

// ---------------------------------------------------------------- Starting states

export type RodPattern = (rrDepth: number) => number[];

/** USP depth in the reference pattern, m from the bottom (flattens the axial shape). */
const REFERENCE_USP: Record<CoreDesign, number> = { '1986': 2.5, upgrade: 3.5 };

/** Depth of the shallow manual rods in the reference pattern, m. */
const REFERENCE_SHALLOW: Record<CoreDesign, number> = { '1986': 0.3, upgrade: 0.5 };

/**
 * The reference rod pattern: AZ withdrawn, regulators half in, USP partly in,
 * about a fifth of the manual rods fully inserted (spread evenly) and the
 * rest shallow. `x` inserts further manual rods fully, a mirror pair at a
 * time in a spread-out order (the fractional part sets the depth of the last
 * pair), so the axial shape stays balanced at any power.
 */
export const referencePattern =
  (design: CoreDesign): RodPattern =>
  (x) => {
    const pos = RODS.map((r) =>
      r.kind === 'AZ' ? 0 : r.kind === 'USP' ? REFERENCE_USP[design] : r.kind === 'AR' || r.kind === 'LAR' ? 3.5 : REFERENCE_DEEP_RODS.has(r.i) ? 7 : REFERENCE_SHALLOW[design],
    );
    const full = Math.min(INSERTION_PAIRS.length, Math.floor(x));
    INSERTION_PAIRS.forEach(([a, b], k) => {
      const d = k < full ? 7 : k === full ? REFERENCE_SHALLOW[design] + (7 - REFERENCE_SHALLOW[design]) * (x - full) : null;
      if (d !== null) {
        pos[a] = d;
        pos[b] = d;
      }
    });
    return pos;
  };

/** Insertion variable of the reference 100 % state (0: only the reference deep rods are in). */
const CALIBRATION_X: Record<CoreDesign, number> = { '1986': 0, upgrade: 0 };

interface Conditions {
  /** Fission power fraction for temperatures and poisons. */
  power: number;
  /** Loop water temperature, °C (saturated when the plant is at power). */
  loopTemp: number;
  /** Poisons: equilibrium at `power`, or long after shutdown. */
  poisons: 'equilibrium' | 'shutdown';
}

function emptyCore(design: CoreDesign, pos: number[], cond: Conditions): CoreState {
  const fill = (v: number) => new Array<number>(NODES).fill(v);
  return {
    design,
    kinetics: kineticsEquilibrium(Math.max(cond.power, 1e-12)),
    decay: cond.power > 0.001 ? equilibriumDecayHeat(cond.power) : decayHeatAfterShutdown(1, 3 * 86400),
    rods: { pos: [...pos], motion: new Array<number>(RODS.length).fill(0) },
    fuel: fill(cond.loopTemp),
    graphite: fill(cond.loopTemp),
    coolant: fill(cond.loopTemp),
    void: fill(0),
    poisons: Array.from({ length: NODES }, () => (cond.poisons === 'equilibrium' ? equilibriumPoisons(cond.power) : shutdownPoisons())),
    shape: { phi: fill(1), power: fill(1), lambda: 1, sa: fill(1), nf: fill(1) },
    shapeClock: 0,
    poisonClock: 0,
    rho: 0,
    period: Infinity,
    loopTemp: cond.loopTemp,
    flowFrac: 1,
    derived: { orm: 0, axial: [], ao: 0, zones: [], tilt: 0 },
  };
}

/**
 * Average each node's temperatures, void and poisons with the node opposite it
 * across the core. A large, loosely coupled core with positive local feedback
 * is radially unstable at equilibrium (the local regulators hold it in a real
 * plant), so starting states are built in the balanced state the regulators keep.
 */
function symmetrise(c: CoreState): void {
  for (let k = 0; k < AXIAL_NODES; k++) {
    for (let z = 0; z < ZONES; z++) {
      const o = opposite(z);
      if (o < z) continue;
      const i = k * ZONES + z;
      const j = k * ZONES + o;
      for (const arr of [c.fuel, c.graphite, c.coolant, c.void]) arr[i] = arr[j] = (arr[i]! + arr[j]!) / 2;
      const a = c.poisons[i]!;
      const b = c.poisons[j]!;
      for (const key of ['iodine', 'xenon', 'promethium', 'samarium'] as const) a[key] = b[key] = (a[key] + b[key]) / 2;
    }
  }
}

/** Bring temperatures, void, poisons and the shape to equilibrium for the core's rods (fixed power). */
function equilibrate(c: CoreState, kinf: number, cond: Conditions, iterations = 40, relax = 0.7): void {
  let prev: number[] | undefined;
  for (let it = 0; it < iterations; it++) {
    crossSections(c, kinf, xs);
    c.shape = solveShape(xs.sa, xs.nf, it ? c.shape : undefined, 1e-9);
    // Converged when the shape stops moving.
    if (prev && c.shape.power.every((p, i) => Math.abs(p - prev![i]!) < 1e-6)) break;
    prev = [...c.shape.power];
    nodeHeat(c, heat);
    const rel = thermalPower(c);
    channelBalance(heat, inletEnthalpy(rel * RATED_THERMAL_MW, cond.loopTemp, c.flowFrac), c.flowFrac, tEq, vEq);
    const w = it === 0 ? 1 : relax;
    for (let i = 0; i < NODES; i++) {
      c.coolant[i] = c.coolant[i]! + (tEq[i]! - c.coolant[i]!) * w;
      c.void[i] = c.void[i]! + (vEq[i]! - c.void[i]!) * w;
      const q = rel * c.shape.power[i]!;
      c.fuel[i] = c.fuel[i]! + (c.coolant[i]! + q * FUEL_DT_RATED - c.fuel[i]!) * w;
      c.graphite[i] = c.graphite[i]! + (c.coolant[i]! + q * GRAPHITE_DT_RATED - c.graphite[i]!) * w;
      if (cond.poisons === 'equilibrium') {
        const eq = equilibriumPoisons(cond.power * c.shape.power[i]!);
        const p = c.poisons[i]!;
        p.iodine += (eq.iodine - p.iodine) * w;
        p.xenon += (eq.xenon - p.xenon) * w;
        p.promethium += (eq.promethium - p.promethium) * w;
        p.samarium += (eq.samarium - p.samarium) * w;
      }
    }
    symmetrise(c);
  }
  crossSections(c, kinf, xs);
  c.shape = solveShape(xs.sa, xs.nf, c.shape, 1e-10);
}

/** Bisection on `x` in [lo, hi] for f(x) = 0, with f increasing in x. */
function bisect(f: (x: number) => number, lo: number, hi: number, iters = 40): number {
  let a = lo;
  let b = hi;
  for (let i = 0; i < iters; i++) {
    const m = (a + b) / 2;
    if (f(m) > 0) b = m;
    else a = m;
  }
  return (a + b) / 2;
}

export function baseKinf(design: CoreDesign): number {
  const cached = kinfCache[design];
  if (cached !== undefined) return cached;
  const cond: Conditions = { power: 1, loopTemp: SATURATION_TEMP, poisons: 'equilibrium' };
  const pos = referencePattern(design)(CALIBRATION_X[design]);
  // λ falls as k∞ rises: find k∞ with λ = 1.
  const kinf = bisect(
    (k) => {
      const c = emptyCore(design, pos, cond);
      equilibrate(c, k, cond, 25);
      return 1 - c.shape.lambda;
    },
    1.0,
    1.6,
    32,
  );
  kinfCache[design] = kinf;
  return kinf;
}

/**
 * A core at a starting condition. `targetRho` (Δk/k) is 0 for a critical core
 * at `power`; a negative value gives a subcritical core held by the source.
 * Manual rods are moved together to reach it, unless `pattern` fixes every rod.
 */
export function buildCore(design: CoreDesign, cond: Conditions, targetRho: number, pattern: RodPattern = referencePattern(design), fixedRR?: number): CoreState {
  const kinf = baseKinf(design);
  const make = (rr: number) => {
    const c = emptyCore(design, pattern(rr), cond);
    equilibrate(c, kinf, cond, cond.power > 0.001 ? 40 : 3);
    return c;
  };
  // ρ falls as more manual rods go in: find where ρ − target crosses zero.
  const rr = fixedRR ?? bisect((d) => -(1 - make(d).shape.lambda - targetRho), 0, INSERTION_PAIRS.length, 30);
  const c = make(rr);
  c.rho = 1 - c.shape.lambda;
  if (cond.power > 0.001) c.kinetics = kineticsEquilibrium(cond.power);
  else {
    // Source-driven: n = S·Λ / (−ρ).
    const n = (NEUTRON_SOURCE * LAMBDA_PROMPT) / Math.max(1e-5, -c.rho);
    c.kinetics = kineticsEquilibrium(n);
  }
  if (cond.power > 0.001) {
    // Remove the bisection residual so a critical start is exactly steady.
    c.shape = { ...c.shape, lambda: 1 };
    c.rho = 0;
  }
  c.derived = derive(c);
  return c;
}
