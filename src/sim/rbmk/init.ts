/** Starting states for Unit 2: the core, both circulation loops, the steam side and feedwater, all steady. */
import { initAnnunciator } from '../../control/annunciator';
import type { InitialCondition, InputValues } from '../../engine/types';
import { decayHeatAfterShutdown, totalDecayHeat } from '../core/decayHeat';
import { newGameState } from '../game/game';
import {
  CHANNEL_PRESSURE,
  COOLDOWN_BASE_TEMP,
  COOLDOWN_GAIN,
  type CoreDesign,
  HALF_RATED_FLOW,
  MCP_PER_HALF,
  MCP_POWER_MW,
  RATED_THERMAL_MW,
  STEAM_LINE_K,
  TG_COUNT,
  TG_REF_PRESSURE,
  BRUK_CAPACITY,
  FW_VALVE_CAPACITY,
  ZRK_NORMAL,
} from '../params';
import { psat, satP } from '../water/water';
import { activeAlarms, ALARMS } from './alarms';
import { H_FEED } from './channels';
import { type CirculationState, pumpedFlow, riserVoid, steadyLoop, valveForFlow } from './circulation';
import { buildCore, type Conditions, type CoreState, referencePattern, type RodPattern } from './core';
import { EFW_AUTO_MODE, EFW_OFF, FW_AUTO, FW_MANUAL, type FeedState } from './feed';
import { INPUTS } from './inputs';
import { RODS } from './lattice';
import type { Unit2State } from './state';
import { PRESS_BRUK, PRESS_TURBINE, type SteamState } from './steam';
import { newControl, REG_LAR, REG_OFF } from './control';
import { newProtection } from './protection';
import { newDamage } from './damage';
import { PANEL } from './panel';
import { loadedTurbine, trippedTurbine } from './turbine';

/** The sandbox, grid mode and tutorials use the upgraded core; scenarios choose. */
export const DEFAULT_DESIGN: CoreDesign = 'upgrade';

const allIn = () => RODS.map((r) => (r.kind === 'AZ' ? 0 : r.kind === 'USP' ? 3.5 : 7));

export interface PlantSpec {
  power: number;
  poisons: Conditions['poisons'];
  /** Running pumps per loop. */
  pumps: number;
  /** Drum pressure (MPa), or undefined to settle where cooldown balances the heat. */
  pressure?: number;
  cooldown: boolean;
  turbines: boolean;
  /** Target reactivity (Δk/k): 0 for critical. */
  rho: number;
  /** Rod pattern for the rod search (default: the reference pattern), or a fixed pattern with `fixedRR`. */
  pattern?: RodPattern;
  fixedRR?: number;
  /** Power regulator mode (default: LAR at 30 % power and above, otherwise off). */
  reg?: number;
}

const SPECS: Record<InitialCondition, PlantSpec> = {
  'power-100': { power: 1, poisons: 'equilibrium', pumps: 3, pressure: CHANNEL_PRESSURE, cooldown: false, turbines: true, rho: 0 },
  'power-50': { power: 0.5, poisons: 'equilibrium', pumps: 3, pressure: CHANNEL_PRESSURE, cooldown: false, turbines: true, rho: 0 },
  'low-power': { power: 0.05, poisons: 'equilibrium', pumps: 3, pressure: CHANNEL_PRESSURE, cooldown: false, turbines: false, rho: 0 },
  // Heated to 270 °C on pump heat, held by BRU-K, subcritical by about 2 %, xenon decayed.
  'hot-standby': { power: 0, poisons: 'shutdown', pumps: 3, pressure: psat(270), cooldown: false, turbines: false, rho: -0.02 },
  // One pump per loop, the cooldown circuit removing pump and decay heat.
  'cold-shutdown': { power: 0, poisons: 'shutdown', pumps: 1, cooldown: true, turbines: false, rho: 0, pattern: allIn, fixedRR: 7 },
};

const DECAY_SHUTDOWN_MW = totalDecayHeat(decayHeatAfterShutdown(1, 3 * 86400)) * RATED_THERMAL_MW;

/** Everything about a starting state except the inputs (cached: building one takes a few hundred shape solves). */
interface Built {
  core: CoreState;
  circ: CirculationState;
  steam: SteamState;
  feed: FeedState;
  valve: number;
  pressure: number;
  loads: number[];
}
const cache = new Map<string, Built>();

function build(sp: PlantSpec, design: CoreDesign): Built {
  const pumpHalfMW = sp.pumps * MCP_POWER_MW;
  // Cold: the loop settles where the cooldown circuit removes the pump and decay heat.
  const pressure = sp.pressure ?? psat(COOLDOWN_BASE_TEMP + (DECAY_SHUTDOWN_MW + 2 * pumpHalfMW) / COOLDOWN_GAIN);
  const extraMW = sp.cooldown ? -DECAY_SHUTDOWN_MW / 2 : pumpHalfMW;
  const flow = sp.pumps === 3 && (sp.power > 0 || sp.pressure !== undefined) ? HALF_RATED_FLOW : pumpedFlow(sp.pumps, ZRK_NORMAL, pressure, 0, 0);
  const cond: Conditions = { power: sp.power, pressure, poisons: sp.poisons, flow, extraMW };
  const core = buildCore(design, cond, sp.rho, sp.pattern ?? referencePattern(design), sp.fixedRR);
  const alpha: [number, number] = [0, 1].map((h) => riserVoid(core.out.void[h]!, core.out.quality[h]!, pressure)) as [number, number];
  const valve = sp.pumps === 3 ? valveForFlow(3, flow, pressure, (core.out.quality[0] + core.out.quality[1]) / 2, (alpha[0] + alpha[1]) / 2) : ZRK_NORMAL;

  // Steam made in each loop at steady state = feedwater.
  const sat = satP(pressure);
  const steamHalf = core.out.heat.map((q) => (Math.max(0, q + extraMW) * 1000) / (sat.hg - H_FEED)) as [number, number];
  const loops = [0, 1].map((h) => {
    const l = steadyLoop(pressure, flow, alpha[h]!);
    l.feed = steamHalf[h]!;
    l.steam = steamHalf[h]!;
    l.pumpMW = pumpHalfMW;
    l.cooldownMW = sp.cooldown ? pumpHalfMW + DECAY_SHUTDOWN_MW / 2 : 0;
    return l;
  }) as CirculationState['loops'];
  const circ: CirculationState = {
    loops,
    pumps: Array.from({ length: 2 * MCP_PER_HALF }, (_, k) => {
      const run = k % MCP_PER_HALF < sp.pumps;
      return { speed: run ? 1 : 0, flow: run ? flow / sp.pumps : 0, margin: 10 };
    }),
  };

  // Steam side: header below the drums by the steam line drop.
  const total = steamHalf[0] + steamHalf[1];
  const header = pressure - sat.vg * (steamHalf[0] / STEAM_LINE_K) ** 2;
  const turbines = sp.turbines
    ? (Array.from({ length: TG_COUNT }, () => loadedTurbine(total / TG_COUNT, header)) as SteamState['turbines'])
    : ([trippedTurbine(), trippedTurbine()] as SteamState['turbines']);
  const bruk = sp.turbines ? 0 : Math.min(1, total / ((BRUK_CAPACITY * header) / TG_REF_PRESSURE));
  const steam: SteamState = {
    header,
    integral: total,
    demand: total,
    actuator: sp.turbines ? 'turbines' : 'bruk',
    bruk,
    brua: 0,
    safety: [false, false],
    turbines,
    flows: { lines: steamHalf, safety: [0, 0], turbines: sp.turbines ? [total / 2, total / 2] : [0, 0], bruk: sp.turbines ? 0 : total, brua: 0 },
  };
  const feed: FeedState = {
    valve: steamHalf.map((w) => w / FW_VALVE_CAPACITY) as [number, number],
    integral: [0, 0],
    flow: [...steamHalf],
    efw: false,
  };
  // The core's coolant boundary from the loops.
  core.bc = { p: [pressure, pressure], flow: [flow, flow], hIn: core.bc.hIn };
  return { core, circ, steam, feed, valve, pressure, loads: turbines.map((t) => t.mwe) };
}

function built(sp: PlantSpec, design: CoreDesign, key: string): Built {
  key = `${design}/${key}`;
  let b = cache.get(key);
  if (!b) {
    b = build(sp, design);
    cache.set(key, b);
  }
  return structuredClone(b);
}

/** The core alone at a starting condition (for tests and scenario setups). */
export const coreAt = (ic: InitialCondition, design: CoreDesign = DEFAULT_DESIGN): CoreState => built(SPECS[ic], design, ic).core;

export const plantInit = (ic: InitialCondition, design: CoreDesign = DEFAULT_DESIGN) => plantFromSpec(SPECS[ic], design, ic);

/** The spec of a standard starting condition (for scenarios that vary one). */
export const specOf = (ic: InitialCondition): PlantSpec => ({ ...SPECS[ic] });

/**
 * A plant built from a spec. `key` names the spec for the cache (building
 * takes a few hundred shape solves), so each distinct spec needs its own key.
 */
export function plantFromSpec(sp: PlantSpec, design: CoreDesign, key: string): { state: Unit2State; inputs: InputValues } {
  const b = built(sp, design, key);
  // The plant runs on the local regulators at power; startups and shutdowns are on manual rods.
  const regMode = sp.reg ?? (sp.power >= 0.3 ? REG_LAR : REG_OFF);
  const state: Unit2State = {
    time: 0,
    core: b.core,
    circ: b.circ,
    steam: b.steam,
    feed: b.feed,
    ctl: newControl(b.core, regMode),
    protection: newProtection(b),
    ormLive: false,
    blocks: false,
    panel: {},
    dispatchTrim: 0,
    az5: { active: false, cause: '' },
    rundown: null,
    damage: newDamage(b.core),
    faultData: {},
    ann: { windows: {}, prevAck: false },
    notices: {},
    game: newGameState(),
  };
  state.ann = initAnnunciator(ALARMS, activeAlarms(state));
  const inputs: InputValues = {};
  for (const d of INPUTS) inputs[d.id] = d.default;
  for (let k = 0; k < 2 * MCP_PER_HALF; k++) {
    inputs[`MCP.${k + 1}.RUN`] = k % MCP_PER_HALF < sp.pumps;
    inputs[`MCP.${k + 1}.VALVE`] = Math.round(b.valve * 1000) / 10;
  }
  inputs['COOLDOWN.RUN'] = sp.cooldown;
  inputs['PRESS.MODE'] = sp.turbines ? PRESS_TURBINE : PRESS_BRUK;
  inputs['PRESS.SP'] = Math.round((sp.pressure ?? CHANNEL_PRESSURE) * 100) / 100;
  inputs['MFP.RUN'] = !sp.cooldown;
  inputs['EFW.MODE'] = sp.cooldown ? EFW_OFF : EFW_AUTO_MODE;
  for (const n of [1, 2]) inputs[`FW.${n}.MODE`] = sp.cooldown ? FW_MANUAL : FW_AUTO;
  b.loads.forEach((mwe, k) => (inputs[`TG.${k + 1}.LOAD`] = Math.round(mwe)));
  inputs['REG.MODE'] = regMode;
  inputs['REG.SP'] = Math.round(b.core.kinetics.n * RATED_THERMAL_MW);
  for (const [tag, id] of PANEL) state.panel[tag] = Number(inputs[id]);
  return { state, inputs };
}
