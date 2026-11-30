/** Unit 2 game content: scenarios, faults, tutorials, advisor rules and grid mode. */
import type { GameDefs } from '../game/types';
import { plantInit } from './init';
import { readPlant } from './read';
import type { Unit2State } from './state';
import { FAULTS, oneShotFault } from './faults';
import { SCENARIOS } from './scenarios';
import { ADVISOR_RULES } from './advisor';
import { GRID } from './grid';
import { TRIP_ALLOWED_IN, TUTORIALS } from './tutorials';

export const GAME: GameDefs<Unit2State> = {
  game: (s) => s.game,
  read: (s, out) => readPlant(s, out),
  init: (ic) => {
    const { state, inputs } = plantInit(ic);
    return { state: structuredClone(state), inputs };
  },
  tripped: (s) => s.az5.active || s.damage.destroyed,
  oneShotFault,
  tripAllowedIn: TRIP_ALLOWED_IN,
  scenarios: SCENARIOS,
  tutorials: TUTORIALS,
  advisor: ADVISOR_RULES,
  faults: [...FAULTS],
  grid: GRID,
};
