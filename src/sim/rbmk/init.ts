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
import { buildCore, type Conditions, type CoreState } from './core';
import { EFW_AUTO_MODE, EFW_OFF, FW_AUTO, FW_MANUAL, type FeedState } from './feed';
import { INPUTS } from './inputs';
import { RODS } from './lattice';
import type { Unit2State } from './state';
import { PRESS_BRUK, PRESS_TURBINE, type SteamState } from './steam';
import { newControl, REG_LAR, REG_OFF } from './control';
import { newProtection } from './protection';
import { loadedTurbine, trippedTurbine } from './turbine';

/** The sandbox, grid mode and tutorials use the upgraded core; scenarios choose. */
export const DEFAULT_DESIGN: CoreDesign = 'upgrade';

const allIn = () => RODS.map((r) => (r.kind === 'AZ' ? 0 : r.kind === 'USP' ? 3.5 : 7));

interface Spec {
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
}

const SPECS: Record<InitialCondition, Spec> = {
  'power-100': { power: 1, poisons: 'equilibrium', pumps: 3, pressure: CHANNEL_PRESSURE, cooldown: false, turbines: true, rho: 0 },
  'power-50': { power: 0.5, poisons: 'equilibrium', pumps: 3, pressure: CHANNEL_PRESSURE, cooldown: false, turbines: true, rho: 0 },
  'low-power': { power: 0.05, poisons: 'equilibrium', pumps: 3, pressure: CHANNEL_PRESSURE, cooldown: false, turbines: false, rho: 0 },
  // Heated to 270 °C on pump heat, held by BRU-K, subcritical by about 2 %, xenon decayed.
  'hot-standby': { power: 0, poisons: 'shutdown', pumps: 3, pressure: psat(270), cooldown: false, turbines: false, rho: -0.02 },
  // One pump per loop, the cooldown circuit removing pump and decay heat.
  'cold-shutdown': { power: 0, poisons: 'shutdown', pumps: 1, cooldown: true, turbines: false, rho: 0 },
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

function build(ic: InitialCondition, design: CoreDesign): Built {
  const sp = SPECS[ic];
  const pumpHalfMW = sp.pumps * MCP_POWER_MW;
  // Cold: the loop settles where the cooldown circuit removes the pump and decay heat.
  const pressure = sp.pressure ?? psat(COOLDOWN_BASE_TEMP + (DECAY_SHUTDOWN_MW + 2 * pumpHalfMW) / COOLDOWN_GAIN);
  const extraMW = sp.cooldown ? -DECAY_SHUTDOWN_MW / 2 : pumpHalfMW;
  const flow = sp.power > 0 || sp.pressure !== undefined ? (sp.pumps === 3 ? HALF_RATED_FLOW : pumpedFlow(sp.pumps, ZRK_NORMAL, pressure, 0, 0)) : pumpedFlow(sp.pumps, ZRK_NORMAL, pressure, 0, 0);
  const cond: Conditions = { power: sp.power, pressure, poisons: sp.poisons, flow, extraMW };
  const core =
    ic === 'cold-shutdown' ? buildCore(design, cond, 0, allIn, 7) : buildCore(design, cond, sp.rho);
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

function built(ic: InitialCondition, design: CoreDesign): Built {
  const key = `${design}/${ic}`;
  let b = cache.get(key);
  if (!b) {
    b = build(ic, design);
    cache.set(key, b);
  }
  return structuredClone(b);
}

/** The core alone at a starting condition (for tests and scenario setups). */
export const coreAt = (ic: InitialCondition, design: CoreDesign = DEFAULT_DESIGN): CoreState => built(ic, design).core;

export function plantInit(ic: InitialCondition, design: CoreDesign = DEFAULT_DESIGN): { state: Unit2State; inputs: InputValues } {
  const b = built(ic, design);
  const sp = SPECS[ic];
  // The plant runs on the local regulators at power; startups and shutdowns are on manual rods.
  const regMode = sp.power >= 0.3 ? REG_LAR : REG_OFF;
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
    az5: { active: false, cause: '' },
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
  return { state, inputs };
}
