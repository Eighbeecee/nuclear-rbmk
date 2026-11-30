/**
 * Main circulation circuit, one loop per half of the core.
 *
 * Pumps: four per loop, each with a head curve H = H₀·s² − A·w², its own flow
 * control valve (ZRK), spin-up and coastdown. Loop flow balances the pump head
 * against the loop resistance (which grows with the outlet steam quality)
 * less the natural-circulation head of the two-phase risers; it lags that
 * balance by LOOP_FLOW_TAU. With every pump stopped, natural circulation
 * still flows forward through the idle pumps.
 *
 * Drums: each loop's drum separators, risers, channels and downcomers are one
 * saturated volume with mass and energy balances (heat from the core and the
 * pumps, feedwater in, steam out, cooldown). Its pressure comes from the
 * two-phase equilibrium. Drum level is the liquid left in the drum after the
 * risers and downcomers are filled, so it swells when the channel void rises.
 */
import {
  COOLDOWN_BASE_TEMP,
  COOLDOWN_GAIN,
  COOLDOWN_MAX_MW,
  DOWNCOMER_VOLUME,
  DRUM_LEVEL_NORMAL,
  DRUM_VOLUME,
  HALF_RATED_FLOW,
  LOOP_FLOW_TAU,
  MCP_COASTDOWN_TAU,
  MCP_NPSH_SUBCOOLING,
  MCP_PER_HALF,
  MCP_POWER_MW,
  MCP_RATED_FLOW,
  MCP_RATED_HEAD,
  MCP_SHUTOFF_HEAD,
  MCP_SPINUP_TAU,
  RISER_HEIGHT,
  RISER_VOLUME,
  SUCTION_HEAD,
  TWO_PHASE_MULTIPLIER,
  ZRK_DROP_OPEN,
  ZRK_NORMAL,
} from '../params';
import { satP, solveTwoPhase, tFromHL } from '../water/water';

const PUMP_A = (MCP_SHUTOFF_HEAD - MCP_RATED_HEAD) / MCP_RATED_FLOW ** 2;
const ZRK_K = ZRK_DROP_OPEN / MCP_RATED_FLOW ** 2;
const TOTAL_VOLUME = DRUM_VOLUME + RISER_VOLUME + DOWNCOMER_VOLUME;
const G = 9.81;

export interface PumpState {
  /** Speed, fraction of rated. */
  speed: number;
  /** Flow, kg/s. */
  flow: number;
  /** Suction subcooling margin over the requirement, K (negative: cavitating). */
  margin: number;
}

export interface LoopState {
  /** Circuit water and steam mass (kg) and internal energy (kJ). */
  m: number;
  u: number;
  /** Drum pressure (MPa), saturation temperature (°C) and level (%). */
  p: number;
  t: number;
  level: number;
  /** Flow through the half's channels, kg/s. */
  flow: number;
  /** Feedwater in and steam out over the last step, kg/s. */
  feed: number;
  steam: number;
  /** Pump heat and cooldown heat removal over the last step, MW. */
  pumpMW: number;
  cooldownMW: number;
  /** Lowest pump suction margin among running pumps, K. */
  margin: number;
}

export interface CirculationState {
  loops: [LoopState, LoopState];
  /** Pumps 1–4 on loop 1 (left half), 5–8 on loop 2. */
  pumps: PumpState[];
}

/** Loop resistance coefficient at rated conditions (rated head less the valve drop plus natural head). */
function ratedResistance(): number {
  const valve = ZRK_K * MCP_RATED_FLOW ** 2 / ZRK_NORMAL ** 2;
  return (MCP_RATED_HEAD - valve + naturalHeadAt(7, 0.62)) / HALF_RATED_FLOW ** 2;
}

/** Natural-circulation head of risers with void `alpha` at drum pressure `p`, MPa. */
function naturalHeadAt(p: number, alpha: number): number {
  const s = satP(p);
  const rl = 1 / s.vf;
  const rg = 1 / s.vg;
  return (G * RISER_HEIGHT * alpha * (rl - rg)) / 1e6;
}

/** Loop resistance at outlet quality x (rated quality ≈ 0.145). */
const R0 = ratedResistance() / (1 + TWO_PHASE_MULTIPLIER * 0.145);
const loopResistance = (x: number) => R0 * (1 + TWO_PHASE_MULTIPLIER * Math.max(0, x));

export interface PumpCommand {
  run: boolean;
  /** Flow control valve opening, 0–1. */
  valve: number;
  /** Supply frequency as a fraction of rated (default 1): below 1 when fed from a coasting generator. */
  supply?: number;
}

/**
 * Quasi-steady loop flow and pump flows for pump speeds `speeds`, valves,
 * resistance `R` and natural head `N` (MPa). Returns total flow and per-pump flows.
 */
export function loopBalance(speeds: number[], valves: number[], heads: number[], R: number, N: number): { flow: number; pumps: number[] } {
  const r = valves.map((x) => PUMP_A + ZRK_K / Math.max(0.05, x) ** 2);
  const pumpFlows = (dp: number) => speeds.map((s, i) => Math.sqrt(Math.max(0, heads[i]! * s * s - dp) / r[i]!));
  const loopFlow = (dp: number) => Math.sqrt(Math.max(0, dp + N) / R);
  // Σ pumps(Δp) falls and loop(Δp) rises with the header Δp: bisect.
  let lo = -N;
  let hi = Math.max(0, ...speeds.map((s, i) => heads[i]! * s * s)) + 1e-6;
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (pumpFlows(mid).reduce((a, b) => a + b, 0) > loopFlow(mid)) lo = mid;
    else hi = mid;
  }
  const dp = (lo + hi) / 2;
  return { flow: loopFlow(dp), pumps: pumpFlows(dp) };
}

/** Drum pressure, temperature and level from the loop's mass and energy and the riser void. */
export function solveDrum(l: LoopState, riserVoid: number): void {
  const st = solveTwoPhase(l.m, l.u, TOTAL_VOLUME, l.p || 7);
  const s = satP(st.p);
  l.p = st.p;
  l.t = s.t;
  if (st.x < 0) {
    l.level = 100;
    return;
  }
  const vapour = st.x * l.m;
  const riserVapour = (riserVoid * RISER_VOLUME) / s.vg;
  const drumVapourVolume = Math.max(0, vapour - riserVapour) * s.vg;
  l.level = ((DRUM_VOLUME - drumVapourVolume) / DRUM_VOLUME) * 100;
}

/** Mass and energy of a saturated loop at pressure `p`, drum level `level` %, riser void `alpha`. */
export function loopContents(p: number, level: number, alpha: number): { m: number; u: number } {
  const s = satP(p);
  const liquid = DOWNCOMER_VOLUME + RISER_VOLUME * (1 - alpha) + (DRUM_VOLUME * level) / 100;
  const vapour = RISER_VOLUME * alpha + DRUM_VOLUME * (1 - level / 100);
  return { m: liquid / s.vf + vapour / s.vg, u: (liquid * s.uf) / s.vf + (vapour * s.ug) / s.vg };
}

export interface LoopInputs {
  /** Core heat to this half's coolant (MW), outlet quality and mean channel void. */
  coreMW: number;
  quality: number;
  void: number;
  /** Channel inlet enthalpy, kJ/kg (for the pump suction). */
  hIn: number;
  pumps: PumpCommand[];
  /** Feedwater in (kg/s, at enthalpy hFeed) and steam out (kg/s, saturated). */
  feed: number;
  hFeed: number;
  steam: number;
  cooldown: boolean;
  /** Drum water let down to the purification circuit (blowdown), kg/s. */
  blowdown?: number;
}

/** Riser void: mean channel void weighted towards the channel exit. */
export const riserVoid = (channelVoid: number, quality: number, p: number) => {
  const s = satP(p);
  const exit = quality > 0 ? quality / (quality + (1 - quality) * (s.vf / s.vg) * 1.5) : 0;
  return 0.5 * channelVoid + 0.5 * exit;
};

export function stepLoop(l: LoopState, pumps: PumpState[], inp: LoopInputs, dt: number): void {
  // Pump speeds.
  const up = 1 - Math.exp(-dt / MCP_SPINUP_TAU);
  const down = Math.exp(-dt / MCP_COASTDOWN_TAU);
  pumps.forEach((p, i) => {
    const c = inp.pumps[i]!;
    // A pump on a slowing supply (a coasting generator) is held to its frequency.
    const supply = c.supply ?? 1;
    if (c.run && p.speed > supply) p.speed = supply;
    else if (c.run) p.speed += (supply - p.speed) * up;
    else p.speed *= down;
    if (p.speed < 1e-4) p.speed = 0;
  });

  // Flow: quasi-steady balance, lagged. Cavitating pumps lose head.
  const alpha = riserVoid(inp.void, inp.quality, l.p);
  const N = naturalHeadAt(l.p, alpha);
  const heads = pumps.map((p) => MCP_SHUTOFF_HEAD * Math.min(1, Math.max(0.5, 1 + 0.1 * Math.min(0, p.margin))));
  const bal = loopBalance(
    pumps.map((p) => p.speed),
    inp.pumps.map((c) => c.valve),
    heads,
    loopResistance(inp.quality),
    N,
  );
  l.flow += (bal.flow - l.flow) * (1 - Math.exp(-dt / LOOP_FLOW_TAU));
  const scale = bal.flow > 0 ? l.flow / bal.flow : 0;

  // Suction subcooling margin.
  const sub = satP(l.p + SUCTION_HEAD).t - Math.min(l.t, tFromHL(inp.hIn));
  l.margin = Infinity;
  pumps.forEach((p, i) => {
    p.flow = bal.pumps[i]! * scale;
    p.margin = sub - MCP_NPSH_SUBCOOLING * (p.flow / MCP_RATED_FLOW) ** 2;
    if (p.speed > 0.5) l.margin = Math.min(l.margin, p.margin);
  });
  if (!Number.isFinite(l.margin)) l.margin = sub;

  // Heat and mass balance of the loop.
  l.pumpMW = pumps.reduce((a, p) => a + MCP_POWER_MW * p.speed ** 3, 0);
  l.cooldownMW = inp.cooldown ? Math.min(COOLDOWN_MAX_MW, Math.max(0, COOLDOWN_GAIN * (l.t - COOLDOWN_BASE_TEMP))) / 2 : 0;
  l.feed = inp.feed;
  l.steam = inp.steam;
  const hg = satP(l.p).hg;
  const bd = Math.max(0, Math.min(inp.blowdown ?? 0, l.m / Math.max(dt, 1e-9)));
  l.m += (inp.feed - inp.steam - bd) * dt;
  l.u += ((inp.coreMW + l.pumpMW - l.cooldownMW) * 1000 + inp.feed * inp.hFeed - inp.steam * hg - bd * satP(l.p).hf) * dt;
  solveDrum(l, alpha);
}

/** Pump valve openings that give each running pump an equal share of `flow` in steady state. */
export function valveForFlow(runningPerHalf: number, flow: number, p: number, quality: number, alpha: number): number {
  const speeds = new Array<number>(runningPerHalf).fill(1);
  const heads = new Array<number>(runningPerHalf).fill(MCP_SHUTOFF_HEAD);
  let lo = 0.05;
  let hi = 1;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    const f = loopBalance(speeds, new Array<number>(runningPerHalf).fill(mid), heads, loopResistance(quality), naturalHeadAt(p, alpha)).flow;
    if (f < flow) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Steady loop flow with `running` pumps at full speed and valve opening `valve`. */
export function pumpedFlow(running: number, valve: number, p: number, quality: number, alpha: number): number {
  return loopBalance(
    new Array<number>(running).fill(1),
    new Array<number>(running).fill(valve),
    new Array<number>(running).fill(MCP_SHUTOFF_HEAD),
    loopResistance(quality),
    naturalHeadAt(p, alpha),
  ).flow;
}

/** A loop in steady state. */
export function steadyLoop(p: number, flow: number, alpha: number, level = DRUM_LEVEL_NORMAL): LoopState {
  const { m, u } = loopContents(p, level, alpha);
  const s = satP(p);
  return { m, u, p, t: s.t, level, flow, feed: 0, steam: 0, pumpMW: 0, cooldownMW: 0, margin: 10 };
}

export { MCP_PER_HALF };
