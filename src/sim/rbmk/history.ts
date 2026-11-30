/**
 * Starting states with a past: the April 1986 pre-test state and states in a
 * xenon pit, built from a power history (poisons and decay heat follow it)
 * with the rods searched to the target reactivity.
 */
import type { InputValues } from '../../engine/types';
import { AXIAL_NODES, CHANNEL_PRESSURE, type CoreDesign, RATED_THERMAL_MW } from '../params';
import { REG_AR } from './control';
import type { PowerHistory, RodPattern } from './core';
import { plantFromSpec, specOf } from './init';
import { INSERTION_PAIRS, RODS } from './lattice';
import { rodTravel } from './rods';
import { newProtection } from './protection';
import type { Unit2State } from './state';
import { trippedTurbine } from './turbine';

/**
 * Power history before the 1986 test (fractions of 3200 MW, hours): full power, the
 * reduction to half power over about three hours on 25 April, half power held
 * for most of the day at the grid controller's request, the reduction towards
 * the test power, the near-shutdown at 00:28 on 26 April, and recovery to about
 * 200 MW (6 %).
 */
/**
 * During the day at half power the upper core ran hotter in xenon than the lower (the
 * regulators sat high and the upper channels boiled), so xenon is weighted from a twentieth
 * of the average at the bottom to nearly twice it at the top, and scaled so the margin
 * matches the documented 6–8 rods.
 */
const XENON_SCALE = 1.2;
export const HISTORY_1986: PowerHistory = {
  axial: Array.from({ length: AXIAL_NODES }, (_, k) => XENON_SCALE * (0.05 + (1.9 * k) / (AXIAL_NODES - 1))),
  history: [
    [1, 100],
    [0.85, 0.9],
    [0.65, 0.9],
    [0.52, 0.9],
    [0.5, 19.4],
    [0.35, 0.6],
    [0.24, 0.7],
    [0.02, 0.5],
    [0.0625, 0.4],
  ],
};

/**
 * A rod pattern for a core deep in a xenon pit: every manual rod withdrawn
 * except `x` mirror pairs (searched), regulators and USP rods mostly out.
 */
const pitPattern =
  (regulators: number, usp: number): RodPattern =>
  (x) => {
    const pos = RODS.map((r) => (r.kind === 'AZ' ? 0 : r.kind === 'USP' ? usp : r.kind === 'AR' || r.kind === 'LAR' ? regulators : 0));
    const full = Math.floor(x);
    INSERTION_PAIRS.forEach(([a, b], k) => {
      const d = k < full ? 7 : k === full ? 7 * (x - full) : null;
      if (d !== null) {
        pos[a] = d;
        pos[b] = d;
      }
    });
    return pos;
  };

/** Pumps 3 and 4 of each loop: fed from turbine-generator 2's own bus during the test. */
export const RUNDOWN_PUMPS = [2, 3, 6, 7];

/**
 * Unit 2 at 01:22 on 26 April 1986, as documented: the 1986 core at about
 * 200 MW (6 %) in a deepening xenon pit, the margin (ORM) about 8 rods, all
 * eight circulation pumps running with the channel inlet close to boiling,
 * turbine 1 off, turbine 2 on line at low load, the AR regulator holding power,
 * and the trips on losing both turbines, on drum level and pressure, and ECCS
 * blocked. Pumps 3, 4, 7 and 8 are fed from turbine 2's own bus for the test.
 */
export function preTest1986(): { state: Unit2State; inputs: InputValues } {
  const { state, inputs } = plantFromSpec(
    { ...specOf('low-power'), power: 0.0625, poisons: HISTORY_1986, pumps: 4, pressure: CHANNEL_PRESSURE, turbines: true, pattern: pitPattern(0.5, 0), reg: REG_AR },
    '1986',
    'pretest-1986',
  );
  state.steam.turbines[0] = trippedTurbine();
  inputs['TG.1.LOAD'] = 0;
  state.protection = newProtection(state);
  state.rundown = { tg: 1, pumps: RUNDOWN_PUMPS };
  inputs['REG.SP'] = 200;
  inputs['REG.RATE'] = 30;
  inputs['BLOCK.TG'] = true;
  inputs['BLOCK.DRUM'] = true;
  inputs['ECCS.BLOCK'] = true;
  return { state, inputs };
}

/**
 * Hot shutdown `hours` after a trip from long full-power operation, xenon
 * building: every rod fully inserted except the emergency rods (AZ-5 has been
 * reset and they are cocked), pressure held by BRU-K.
 */
export function xenonPitShutdown(hours: number, design: CoreDesign = 'upgrade'): { state: Unit2State; inputs: InputValues } {
  const tripped: RodPattern = () => RODS.map((r) => (r.kind === 'AZ' ? 0 : rodTravel(r.kind)));
  const { state, inputs } = plantFromSpec(
    { ...specOf('hot-standby'), poisons: { history: [[1, 100], [0, hours]], uniform: true }, pressure: CHANNEL_PRESSURE, pattern: tripped, fixedRR: 0 },
    design,
    `pit-${hours}-${design}`,
  );
  inputs['PRESS.SP'] = CHANNEL_PRESSURE;
  inputs['REG.SP'] = Math.round(0.05 * RATED_THERMAL_MW);
  return { state, inputs };
}
