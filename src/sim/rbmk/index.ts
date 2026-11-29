/**
 * Unit 2: an RBMK-1000 plant model. R1: the core (point kinetics with a coarse
 * nodal shape, 211 rods, feedback, poisons) over a fixed-flow coolant boundary,
 * AZ-5 on power and period, alarms and the game layer.
 */
import type { CommandResult, InputValues, PlantModel, StepContext } from '../../engine/types';
import { gameCommand, gameExtras } from '../game/game';
import { GAME } from './game';
import { plantInit } from './init';
import { INPUTS } from './inputs';
import { RODS } from './lattice';
import { readPlant } from './read';
import type { Unit2State } from './state';
import { stepPlant } from './step';
import { TAGS } from './tags';
import { plantCommand } from './commands';

export type { Unit2State } from './state';

export function createUnit2Model(): PlantModel<Unit2State> {
  return {
    id: 'unit2-rbmk',
    name: 'Unit 2 RBMK',
    dt: 0.05,
    tags: TAGS,
    inputs: INPUTS,
    init: (ic) => structuredClone(plantInit(ic).state),
    initInputs: (ic) => ({ ...plantInit(ic).inputs }),
    step: stepPlant,
    read: readPlant,
    command: (s: Unit2State, _inputs: InputValues, name: string, args: unknown, ctx: StepContext): CommandResult<Unit2State> | void => {
      if (plantCommand(s, name, args, ctx)) return;
      const r = gameCommand(GAME, s, name, args, ctx);
      if (!r.handled) throw new Error(`Unknown command: ${name}`);
      return r.result;
    },
    extras: () => ({ ...gameExtras(GAME), rods: RODS.map(({ i, x, y, zone, kind, group, label }) => ({ i, x, y, zone, kind, group, label })) }),
  };
}
