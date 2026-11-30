/** Unit 2 game content: scenarios, faults, grid mode, and (from R8) tutorials and advisor rules. */
import type { GameDefs } from '../game/types';
import { plantInit } from './init';
import { readPlant } from './read';
import type { Unit2State } from './state';
import { generatorOutput } from './steam';
import { FAULTS, oneShotFault } from './faults';
import { SCENARIOS } from './scenarios';

const TYPICAL_DAY: [number, number, number][] = [
  [0, 0.98, 45],
  [3, 0.7, 30],
  [7, 0.85, 60],
  [12, 0.92, 72],
  [19, 1.0, 115],
  [24, 0.98, 45],
];

export const GAME: GameDefs<Unit2State> = {
  game: (s) => s.game,
  read: (s, out) => readPlant(s, out),
  init: (ic) => {
    const { state, inputs } = plantInit(ic);
    return { state: structuredClone(state), inputs };
  },
  tripped: (s) => s.az5.active || s.damage.destroyed,
  oneShotFault,
  tripAllowedIn: [],
  scenarios: SCENARIOS,
  tutorials: [],
  advisor: [],
  faults: [...FAULTS],
  grid: {
    profiles: [{ id: 'day', title: 'Typical day', summary: 'One day of ordinary demand.', duration: 24 * 3600, noise: 15, day: TYPICAL_DAY }],
    ratedMWe: 1000,
    maxTarget: 980,
    starts: [{ ic: 'power-100', label: 'At 100 % power', grace: 0 }],
    score: { tolerance: 20, imbalanceFactor: 1.5, tripCost: 250_000, emergencyCost: 1_000_000, violationCostPerSecond: 200, randomFaults: 0.5, autoDispatch: -0.2 },
    multipliers: [],
    emergencyLabel: 'ECCS',
    randomFaults: [],
    faultMeanInterval: 6 * 3600,
    plant: { mwe: (s) => generatorOutput(s.steam), emergency: () => false, violations: () => [] },
  },
};
