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
  CELLS,
  type CoreDesign,
  COOLANT_TEMP_COEFF,
  DECAY_HEAT_FRACTION,
  DESIGNS,
  DOPPLER_COEFF,
  FUEL_CENTRELINE_FACTOR,
  FUEL_DT_RATED,
  DIRECT_COOLANT_HEAT,
  FUEL_TAU,
  GAMMA_PM,
  GRAPHITE_COEFF,
  GRAPHITE_DT_RATED,
  GRAPHITE_TAU,
  KINETICS_SUBSTEP,
  LAMBDA_PROMPT,
  NEUTRON_SOURCE,
  CHANNEL_PRESSURE,
  HALF_RATED_FLOW,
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
import { type ChannelBC, channelBalance, NODE_RATED_MW, relaxCoolant, steadyInlet } from './channels';
import { zoneHalf } from './lattice';
import { satP } from '../water/water';
import { cellZone, INSERTION_PAIRS, oppositeCell, oppositeZone, REFERENCE_DEEP_RODS, RODS } from './lattice';
import { NODES, perturbation, solveShape, type ShapeSolution } from './nodal';
import { operationalMargin, rodAbsorberOnly, rodAbsorption, rodTravel } from './rods';

/** Re-solve the shape at least this often (simulated seconds), or when reactivity moves this far (Δk/k). */
const SHAPE_INTERVAL = 0.5;
const SHAPE_RHO_TRIGGER = 1e-3;
/** Poisons are advanced in steps of this length. */
const POISON_INTERVAL = 1;
/** Below this period (s), the shape is re-solved every step. */
const FAST_PERIOD = 10;
/** The operational margin (a second shape solve) is refreshed this often, s. */
const ORM_INTERVAL = 2;
/** Quiet when the period is longer than this (s): node updates every NODE_SUBCYCLE steps. */
const QUIET_PERIOD = 60;
const NODE_SUBCYCLE = 2;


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
  /** Seconds since the margin was last computed, and since the nodes were last advanced. */
  ormClock: number;
  nodeClock: number;
  /** Perturbation reactivity since the last shape solve, Δk/k. */
  drho: number;
  /** Reactivity seen by the kinetics, Δk/k. */
  rho: number;
  /**
   * Constant calibration bias (Δk/k) that makes a starting state exactly
   * critical (or exactly at its subcritical margin): the few pcm a starting
   * state's rod-search leaves over.
   */
  rhoBias: number;
  /** Smoothed reactor period, s (positive = rising; Infinity when steady). */
  period: number;
  /** Coolant boundary from the two circulation loops (set by the plant before each step). */
  bc: ChannelBC;
  /** Per half (loop 1, loop 2), from the last step: heat to the coolant (MW), outlet steam quality and mean channel void. */
  out: { heat: [number, number]; quality: [number, number]; void: [number, number] };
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
const NODE_KINF_FACTOR = Array.from({ length: CELLS }, (_, cell) => ZONE_KINF_FACTOR[cellZone(cell)]!);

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
  const voidCoeff = DESIGNS[c.design].voidCoeff;
  for (let i = 0; i < NODES; i++) {
    const p = c.poisons[i]!;
    out.sa[i] = 1 + saRod[i]! + (XENON_SIGMA_EQ100 * p.xenon) / XE_EQ_100 + (SAMARIUM_SIGMA_EQ * p.samarium) / SM_EQ;
    // The terms of feedback(), inline: this runs for every node every step.
    const fb =
      DOPPLER_COEFF * (Math.sqrt(c.fuel[i]! + 273.15) - K_REF_FUEL) +
      voidCoeff * Math.max(0.3, 1 - VOID_ABSORBER_DAMPING * saRod[i]!) * c.void[i]! +
      GRAPHITE_COEFF * (c.graphite[i]! - T_REF_GRAPHITE) +
      COOLANT_TEMP_COEFF * (c.coolant[i]! - T_REF_COOLANT);
    out.nf[i] = kinf * NODE_KINF_FACTOR[i % CELLS]! * (1 + fb);
  }
}

const xs: CrossSections = { sa: new Float64Array(NODES), nf: new Float64Array(NODES) };

// ---------------------------------------------------------------- Stepping

const tEq = new Float64Array(NODES);
const vEq = new Float64Array(NODES);
const heat = new Float64Array(NODES);
/** Per node, from the last core step: heat to the coolant (MW) and local equilibrium steam quality (for the damage model). */
export const nodeHeatMW: Readonly<Float64Array> = heat;
export const nodeQuality = new Float64Array(NODES);

/** Node heat to the coolant, MW (fission minus the delayed share, plus decay heat, by the current shape). */
function nodeHeat(c: CoreState, out: Float64Array): void {
  const thermal = c.kinetics.n * (1 - DECAY_HEAT_FRACTION) + totalDecayHeat(c.decay);
  for (let i = 0; i < NODES; i++) out[i] = thermal * c.shape.power[i]! * NODE_RATED_MW;
}

/**
 * Node heat to the coolant, MW: mostly through the fuel (from the fuel-to-coolant
 * temperature difference, so fuel heat storage delays it), and a small share
 * deposited directly by gamma rays and neutron slowing-down, which follows power at once.
 */
function heatFromFuel(c: CoreState, out: Float64Array): void {
  const f = DIRECT_COOLANT_HEAT;
  const direct = thermalPower(c) * f * NODE_RATED_MW;
  for (let i = 0; i < NODES; i++) out[i] = (1 - f) * Math.max(0, (c.fuel[i]! - c.coolant[i]!) / FUEL_DT_RATED) * NODE_RATED_MW + direct * c.shape.power[i]!;
}

/** Sum node heat and void by half of the core. */
function halves(c: CoreState, heatMW: Float64Array): void {
  c.out.heat = [0, 0];
  c.out.void = [0, 0];
  for (let i = 0; i < NODES; i++) {
    const h = zoneHalf(cellZone(i % CELLS));
    c.out.heat[h] += heatMW[i]!;
    c.out.void[h] += c.void[i]! / (NODES / 2);
  }
}

/** Thermal power as a fraction of rated (fission less the delayed share, plus decay heat). */
export const thermalPower = (c: CoreState) => c.kinetics.n * (1 - DECAY_HEAT_FRACTION) + totalDecayHeat(c.decay);

export interface RodCommand {
  /** Rods driven by the operator or regulator, and the direction (+1 in, −1 out). */
  drive: { rods: readonly number[]; dir: number; /** Fraction of the drive speed (default 1). */ speed?: number }[];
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
      const next = Math.min(max, Math.max(0, c.rods.pos[i]! + d.dir * (d.speed ?? 1) * ROD_DRIVE_SPEED * dt));
      if (next !== c.rods.pos[i]) {
        c.rods.pos[i] = next;
        c.rods.motion[i] = d.dir;
      }
    }
  }
}

export function stepCore(c: CoreState, dt: number): void {
  // While the plant is quiet (long period, no rod moving) the node feedback and thermal-hydraulics are
  // advanced every other step (0.1 s, well inside the 1 s void and 8 s fuel time constants); transients get every step.
  // A rod starting to move is seen at most one step late.
  const fast = c.period > 0 && c.period < FAST_PERIOD;
  const quiet = !fast && Math.abs(c.period) > QUIET_PERIOD;
  c.nodeClock = (c.nodeClock ?? 0) + dt;
  const nodes = !quiet || c.nodeClock >= NODE_SUBCYCLE * dt - 1e-9;
  const ndt = c.nodeClock;

  c.shapeClock += dt;
  c.ormClock = (c.ormClock ?? 0) + dt;
  if (nodes) {
    const kinf = baseKinf(c.design);
    crossSections(c, kinf, xs);
    c.drho = perturbation(c.shape, xs.sa, xs.nf);
    // Re-solve on the clock, on a large reactivity change, and every step while the period is short (fast local excursions).
    if (fast || c.shapeClock >= (quiet ? 2 : 1) * SHAPE_INTERVAL - 1e-9 || Math.abs(c.drho) > SHAPE_RHO_TRIGGER) {
      c.shape = solveShape(xs.sa, xs.nf, c.shape);
      c.shapeClock = 0;
      c.drho = 0;
      // The margin needs a second shape solve: refresh it on its own, slower clock.
      const withOrm = c.ormClock >= ORM_INTERVAL - 1e-9;
      c.derived = derive(c, withOrm);
      if (withOrm) c.ormClock = 0;
    }
  }
  c.rho = 1 - c.shape.lambda + (c.drho ?? 0) + c.rhoBias;

  // Power amplitude and period (every step).
  const n0 = c.kinetics.n;
  stepKinetics(c.kinetics, c.rho, NEUTRON_SOURCE, dt, KINETICS_SUBSTEP);
  stepDecayHeat(c.decay, c.kinetics.n, dt);
  const omega = Math.log(Math.max(c.kinetics.n, 1e-30) / Math.max(n0, 1e-30)) / dt;
  const prev = Number.isFinite(c.period) ? 1 / c.period : 0;
  const w = prev + (omega - prev) * Math.min(1, dt / 2);
  c.period = Math.abs(w) < 1e-5 ? Infinity : 1 / w;
  if (!nodes) return;
  c.nodeClock = 0;

  // Node temperatures and void.
  heatFromFuel(c, heat);
  const fF = 1 - Math.exp(-ndt / FUEL_TAU);
  const fG = 1 - Math.exp(-ndt / GRAPHITE_TAU);
  const rel = thermalPower(c);
  for (let i = 0; i < NODES; i++) {
    const q = rel * c.shape.power[i]!;
    c.fuel[i] = c.fuel[i]! + (c.coolant[i]! + q * FUEL_DT_RATED - c.fuel[i]!) * fF;
    c.graphite[i] = c.graphite[i]! + (c.coolant[i]! + q * GRAPHITE_DT_RATED - c.graphite[i]!) * fG;
  }
  channelBalance(heat, c.bc, tEq, vEq, c.out.quality, nodeQuality);
  relaxCoolant(c.coolant, c.void, tEq, vEq, ndt);
  halves(c, heat);

  // Poisons (per node, local fission rate).
  c.poisonClock += ndt;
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
    const base = kinf * ZONE_KINF_FACTOR[cellZone(i % CELLS)]!;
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

const absOnly = new Float64Array(NODES);
const saOut = new Float64Array(NODES);

/** Reactivity worth (Δλ) of every rod absorber in the core: an extra shape solve with the absorbers removed. */
function rodsWorth(c: CoreState, sol: ShapeSolution): number {
  rodAbsorberOnly(c.rods.pos, c.design, absOnly);
  for (let i = 0; i < NODES; i++) saOut[i] = sol.sa[i]! - absOnly[i]!;
  return sol.lambda - solveShape(saOut, sol.nf, sol, 1e-7, 60).lambda;
}

/** Worth of one typical fully inserted manual rod in the reference full-power core (Δλ), per design. */
const unitRodCache: Partial<Record<CoreDesign, number>> = {};
function unitRodWorth(design: CoreDesign): number {
  const cached = unitRodCache[design];
  if (cached !== undefined) return cached;
  const kinf = baseKinf(design);
  const cond: Conditions = { power: 1, pressure: CHANNEL_PRESSURE, poisons: 'equilibrium' };
  const c = emptyCore(design, referencePattern(design)(CALIBRATION_X[design]), cond);
  equilibrate(c, kinf, cond, 25);
  // Average over a few shallow manual rods spread around the core.
  const sample = RODS.filter((r) => r.kind === 'RR' && !REFERENCE_DEEP_RODS.has(r.i)).filter((_, k) => k % 12 === 0);
  let sum = 0;
  for (const r of sample) {
    const d0 = c.rods.pos[r.i]!;
    c.rods.pos[r.i] = 0;
    crossSections(c, kinf, xs);
    const out = solveShape(xs.sa, xs.nf, c.shape, 1e-9).lambda;
    c.rods.pos[r.i] = 7;
    crossSections(c, kinf, xs);
    sum += solveShape(xs.sa, xs.nf, c.shape, 1e-9).lambda - out;
    c.rods.pos[r.i] = d0;
  }
  const w = sum / sample.length;
  unitRodCache[design] = w;
  return w;
}

/**
 * Operational reactivity margin: the worth of all inserted rod absorbers,
 * in units of one typical fully inserted manual rod (equivalent rods).
 * Unlike a first-order estimate it never falls when rods go in.
 */
export const orm = (c: CoreState) => Math.max(0, rodsWorth(c, c.shape) / unitRodWorth(c.design));
/** First-order (importance-weighted) estimate, kept for comparison. */
export const ormFirstOrder = (c: CoreState) => operationalMargin(c.rods.pos, c.design, Float64Array.from(c.shape.phi));

/** Axial power shape (one value per axial level, bottom first, average 1) and the axial offset (top − bottom)/(top + bottom), %. */
export function axialShape(c: CoreState): { shape: number[]; offset: number } {
  const shape = Array.from({ length: AXIAL_NODES }, (_, k) => {
    let s = 0;
    for (let z = 0; z < CELLS; z++) s += c.shape.power[k * CELLS + z]!;
    return s / CELLS;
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
    for (let k = 0; k < AXIAL_NODES; k++) s += c.shape.power[k * CELLS + 2 * z]! + c.shape.power[k * CELLS + 2 * z + 1]!;
    return s / (2 * AXIAL_NODES);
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

export function derive(c: CoreState, withOrm = true): Derived {
  const ax = axialShape(c);
  return { orm: withOrm ? orm(c) : c.derived.orm, axial: ax.shape, ao: ax.offset, zones: zonePowers(c), tilt: radialTilt(c) };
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

/**
 * A power history before the start, oldest first: [fraction of rated, hours]
 * segments, beginning from equilibrium at the first segment's power. Poisons
 * and decay heat follow it (each node scaled by its present relative power).
 */
export interface PowerHistory {
  history: [number, number][];
  /** Relative power of each axial level (bottom first) during the history, if not the present shape. */
  axial?: number[];
  /** The history ran with a flat power shape (e.g. a shutdown core, whose present shape says nothing of it). */
  uniform?: boolean;
}

/** Poisons at the end of a power history, for a node at `factor` times the core average. */
export function historyPoisons(h: PowerHistory, factor = 1): PoisonState {
  const p = equilibriumPoisons(h.history[0]![0] * factor);
  for (const [power, hours] of h.history) stepPoisons(p, power * factor, hours * 3600);
  return p;
}

/** Decay heat at the end of a power history. */
export function historyDecayHeat(h: PowerHistory): DecayHeatState {
  const d = equilibriumDecayHeat(h.history[0]![0]);
  for (const [power, hours] of h.history) stepDecayHeat(d, power, hours * 3600);
  return d;
}

export interface Conditions {
  /** Fission power fraction for temperatures and poisons. */
  power: number;
  /** Drum pressure, MPa (the loops are saturated at the drums). */
  pressure: number;
  /** Poisons: equilibrium at `power`, long after shutdown, or after a power history. */
  poisons: 'equilibrium' | 'shutdown' | PowerHistory;
  /** Loop flow per half, kg/s (default rated). */
  flow?: number;
  /** Other heat into each half's loop, MW (pump heat less cooldown), for the steady feedwater balance. */
  extraMW?: number;
}

/** Steady boundary conditions for a core whose halves each carry `heat` MW. */
function steadyBC(cond: Conditions, heat: [number, number]): ChannelBC {
  const flow = cond.flow ?? HALF_RATED_FLOW;
  return {
    p: [cond.pressure, cond.pressure],
    flow: [flow, flow],
    hIn: [steadyInlet(cond.pressure, heat[0] + (cond.extraMW ?? 0), flow), steadyInlet(cond.pressure, heat[1] + (cond.extraMW ?? 0), flow)],
  };
}

function emptyCore(design: CoreDesign, pos: number[], cond: Conditions): CoreState {
  const fill = (v: number) => new Array<number>(NODES).fill(v);
  const t = satP(cond.pressure).t;
  return {
    design,
    kinetics: kineticsEquilibrium(Math.max(cond.power, 1e-12)),
    decay:
      typeof cond.poisons === 'object' ? historyDecayHeat(cond.poisons) : cond.power > 0.001 ? equilibriumDecayHeat(cond.power) : decayHeatAfterShutdown(1, 3 * 86400),
    rods: { pos: [...pos], motion: new Array<number>(RODS.length).fill(0) },
    fuel: fill(t),
    graphite: fill(t),
    coolant: fill(t),
    void: fill(0),
    poisons: Array.from({ length: NODES }, () =>
      typeof cond.poisons === 'object' ? historyPoisons(cond.poisons) : cond.poisons === 'equilibrium' ? equilibriumPoisons(cond.power) : shutdownPoisons(),
    ),
    shape: { phi: fill(1), power: fill(1), lambda: 1, sa: fill(1), nf: fill(1) },
    shapeClock: 0,
    poisonClock: 0,
    ormClock: 0,
    nodeClock: 0,
    drho: 0,
    rho: 0,
    rhoBias: 0,
    period: Infinity,
    bc: steadyBC(cond, [0, 0]),
    out: { heat: [0, 0], quality: [0, 0], void: [0, 0] },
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
    for (let z = 0; z < CELLS; z++) {
      const o = oppositeCell(z);
      if (o < z) continue;
      const i = k * CELLS + z;
      const j = k * CELLS + o;
      for (const arr of [c.fuel, c.graphite, c.coolant, c.void]) arr[i] = arr[j] = (arr[i]! + arr[j]!) / 2;
      const a = c.poisons[i]!;
      const b = c.poisons[j]!;
      for (const key of ['iodine', 'xenon', 'promethium', 'samarium'] as const) a[key] = b[key] = (a[key] + b[key]) / 2;
    }
  }
}

const HISTORY_PASSES = 6;

/** A node's power relative to the mean of its axial level. */
function radialShare(c: CoreState, i: number): number {
  const k = Math.floor(i / CELLS);
  let sum = 0;
  for (let z = 0; z < CELLS; z++) sum += c.shape.power[k * CELLS + z]!;
  return sum > 0 ? (c.shape.power[i]! * CELLS) / sum : 1;
}

/** Bring temperatures, void, poisons and the shape to equilibrium for the core's rods (fixed power). */
function equilibrate(c: CoreState, kinf: number, cond: Conditions, iterations = 40, relax = 0.7): void {
  let prev: number[] | undefined;
  // Relaxed passes until the shape settles, then a few full passes so temperatures and poisons match it exactly.
  let finals = 0;
  for (let it = 0; it < iterations + 4; it++) {
    const full = it >= iterations || finals > 0;
    crossSections(c, kinf, xs);
    c.shape = solveShape(xs.sa, xs.nf, it ? c.shape : undefined, 1e-9);
    // Converged when the shape stops moving.
    if (prev && c.shape.power.every((p, i) => Math.abs(p - prev![i]!) < 1e-7)) {
      if (finals >= 3) break;
      finals++;
    }
    prev = [...c.shape.power];
    nodeHeat(c, heat);
    const rel = thermalPower(c);
    halves(c, heat);
    c.bc = steadyBC(cond, c.out.heat);
    channelBalance(heat, c.bc, tEq, vEq, c.out.quality);
    const w = it === 0 || full ? 1 : relax;
    for (let i = 0; i < NODES; i++) {
      c.coolant[i] = c.coolant[i]! + (tEq[i]! - c.coolant[i]!) * w;
      c.void[i] = c.void[i]! + (vEq[i]! - c.void[i]!) * w;
      const q = rel * c.shape.power[i]!;
      c.fuel[i] = c.fuel[i]! + (c.coolant[i]! + q * FUEL_DT_RATED - c.fuel[i]!) * w;
      c.graphite[i] = c.graphite[i]! + (c.coolant[i]! + q * GRAPHITE_DT_RATED - c.graphite[i]!) * w;
      // A history's poisons follow the shape for the first few passes only, then stay fixed: they
      // were made by the earlier power distribution, and following the present one oscillates.
      if (cond.poisons === 'equilibrium' || (typeof cond.poisons === 'object' && it < HISTORY_PASSES)) {
        const eq =
          typeof cond.poisons === 'object'
            ? historyPoisons(cond.poisons, cond.poisons.uniform ? 1 : cond.poisons.axial ? cond.poisons.axial[Math.floor(i / CELLS)]! * radialShare(c, i) : c.shape.power[i]!)
            : equilibriumPoisons(cond.power * c.shape.power[i]!);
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
  const cond: Conditions = { power: 1, pressure: CHANNEL_PRESSURE, poisons: 'equilibrium' };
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
  // Absorb what the rod search leaves over, so the start is exactly at its target
  // (a fixed rod pattern has no target: the core is wherever its rods put it).
  c.rhoBias = fixedRR === undefined ? targetRho - (1 - c.shape.lambda) : 0;
  c.rho = 1 - c.shape.lambda + c.rhoBias;
  if (cond.power > 0.001) c.kinetics = kineticsEquilibrium(cond.power);
  else {
    // Source-driven: n = S·Λ / (−ρ).
    const n = (NEUTRON_SOURCE * LAMBDA_PROMPT) / Math.max(1e-5, -c.rho);
    c.kinetics = kineticsEquilibrium(n);
  }
  // Final steady coolant boundary and per-half summaries.
  nodeHeat(c, heat);
  halves(c, heat);
  c.bc = steadyBC(cond, c.out.heat);
  channelBalance(heat, c.bc, tEq, vEq, c.out.quality);
  c.derived = derive(c);
  return c;
}
