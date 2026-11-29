/** Starting states for Unit 2. */
import { initAnnunciator } from '../../control/annunciator';
import type { InitialCondition, InputValues } from '../../engine/types';
import { newGameState } from '../game/game';
import type { CoreDesign } from '../params';
import { SATURATION_TEMP } from './channels';
import { activeAlarms, ALARMS } from './alarms';
import { buildCore, type CoreState } from './core';
import { INPUTS } from './inputs';
import { RODS } from './lattice';
import type { Unit2State } from './state';

/** The sandbox, grid mode and tutorials use the upgraded core; scenarios choose. */
export const DEFAULT_DESIGN: CoreDesign = 'upgrade';

const allIn = () => RODS.map((r) => (r.kind === 'AZ' ? 0 : r.kind === 'USP' ? 3.5 : 7));

/** A core at a starting condition (cached: building one means a few hundred shape solves). */
const cache = new Map<string, CoreState>();
export function coreAt(ic: InitialCondition, design: CoreDesign = DEFAULT_DESIGN): CoreState {
  const key = `${design}/${ic}`;
  let c = cache.get(key);
  if (!c) {
    switch (ic) {
      case 'power-100':
        c = buildCore(design, { power: 1, loopTemp: SATURATION_TEMP, poisons: 'equilibrium' }, 0);
        break;
      case 'power-50':
        c = buildCore(design, { power: 0.5, loopTemp: SATURATION_TEMP, poisons: 'equilibrium' }, 0);
        break;
      case 'low-power':
        c = buildCore(design, { power: 0.05, loopTemp: SATURATION_TEMP, poisons: 'equilibrium' }, 0);
        break;
      case 'hot-standby':
        // Heated to 270 °C and subcritical by about 2 %, xenon decayed.
        c = buildCore(design, { power: 0, loopTemp: 270, poisons: 'shutdown' }, -0.02);
        break;
      case 'cold-shutdown':
        c = buildCore(design, { power: 0, loopTemp: 50, poisons: 'shutdown' }, 0, allIn, 7);
        break;
    }
    cache.set(key, c);
  }
  return structuredClone(c);
}

export function plantInit(ic: InitialCondition, design: CoreDesign = DEFAULT_DESIGN): { state: Unit2State; inputs: InputValues } {
  const state: Unit2State = {
    time: 0,
    core: coreAt(ic, design),
    az5: { active: false, cause: '' },
    ann: { windows: {}, prevAck: false },
    notices: {},
    game: newGameState(),
  };
  state.ann = initAnnunciator(ALARMS, activeAlarms(state));
  const inputs: InputValues = {};
  for (const d of INPUTS) inputs[d.id] = d.default;
  return { state, inputs };
}
