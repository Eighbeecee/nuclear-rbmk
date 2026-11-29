/** One fixed step of the Unit 2 plant. */
import { stepAnnunciator } from '../../control/annunciator';
import type { InputValues, StepContext } from '../../engine/types';
import { stepGame } from '../game/game';
import { activeAlarms, ALARMS } from './alarms';
import { stepCore, stepRods } from './core';
import { GAME } from './game';
import { groupByValue } from './groups';
import type { Unit2State } from './state';

/** Emergency protection set points (R1: power and period; the full set arrives in R4). */
export const AZ5_POWER = 1.1;
export const AZ5_PERIOD = 10;

function trip(s: Unit2State, cause: string, ctx: StepContext): void {
  if (s.az5.active) return;
  s.az5 = { active: true, cause };
  ctx.emit({ kind: 'message', text: `AZ-5: ${cause}` });
  ctx.emit({ kind: 'slowdown', reason: 'AZ-5' });
}

export function stepPlant(s: Unit2State, inputs: Readonly<InputValues>, dt: number, ctx: StepContext): void {
  const c = s.core;
  if (inputs['AZ5.MANUAL']) trip(s, 'Manual', ctx);
  if (c.kinetics.n > AZ5_POWER) trip(s, 'Excess power', ctx);
  if (c.period > 0 && c.period < AZ5_PERIOD && c.kinetics.n > 1e-6) trip(s, 'Short period', ctx);
  if (inputs['AZ5.RESET'] && s.az5.active) {
    s.az5 = { active: false, cause: '' };
    ctx.emit({ kind: 'message', text: 'AZ-5 reset' });
  }

  const dir = (inputs['ROD.IN'] ? 1 : 0) - (inputs['ROD.OUT'] ? 1 : 0);
  const group = groupByValue(Number(inputs['ROD.GROUP']));
  // Emergency rods are only moved out (cocked) after a reset; they never insert by hand.
  const allowed = group.value === 13 ? (dir < 0 && !s.az5.active ? dir : 0) : dir;
  stepRods(c, { drive: [{ rods: group.rods, dir: allowed }], scram: s.az5.active }, dt);
  stepCore(c, dt);

  s.time += dt;
  stepAnnunciator(s.ann, ALARMS, activeAlarms(s), Boolean(inputs['ALARM.ACK']), ctx.emit);
  stepGame(GAME, s, inputs, dt, ctx);
}
