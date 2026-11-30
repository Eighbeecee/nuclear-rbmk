/**
 * Emergency protection (AZ-5), power reductions and the emergency core
 * cooling system (ECCS). AZ-5 is latched: it resets only when no trip signal
 * remains. The 1986 design let operators block some trips; the blocks are
 * switches here (the both-turbines trip, and the drum level and pressure trips).
 */
import type { InputValues, StepContext } from '../../engine/types';
import {
  AZ5_DRUM_LEVEL_HIGH,
  AZ5_DRUM_LEVEL_LOW,
  AZ5_DRUM_PRESSURE,
  AZ5_PERIOD,
  AZ5_POWER,
  ECCS_LEVEL,
  ECCS_PRESSURE,
  MCP_PER_HALF,
  STEPBACK_PUMP,
  STEPBACK_TURBINE,
} from '../params';
import { startStepback } from './control';
import type { Unit2State } from './state';

export interface ProtectionState {
  /** Trip signals present now. */
  signals: string[];
  eccs: boolean;
  /** Turbines and pumps on line last step (to detect losses for power reductions). */
  prevOnline: boolean[];
  prevPumps: number[];
}

export const newProtection = (s: Pick<Unit2State, 'steam' | 'circ'>): ProtectionState => ({
  signals: [],
  eccs: false,
  prevOnline: s.steam.turbines.map((t) => t.breaker),
  prevPumps: [0, 1].map((h) => s.circ.pumps.slice(h * MCP_PER_HALF, (h + 1) * MCP_PER_HALF).filter((p) => p.speed > 0.9).length),
});

/** Trip signals from the present plant state. */
export function tripSignals(s: Unit2State, inputs: Readonly<InputValues>): string[] {
  const c = s.core;
  const n = c.kinetics.n;
  const out: string[] = [];
  if (n > AZ5_POWER) out.push('Excess power');
  if (c.period > 0 && c.period < AZ5_PERIOD && n > 1e-6) out.push('Short period');
  if (!inputs['BLOCK.DRUM']) {
    if (s.circ.loops.some((l) => l.level < AZ5_DRUM_LEVEL_LOW)) out.push('Drum level low');
    if (s.circ.loops.some((l) => l.level > AZ5_DRUM_LEVEL_HIGH)) out.push('Drum level high');
    if (s.circ.loops.some((l) => l.p > AZ5_DRUM_PRESSURE)) out.push('Drum pressure high');
  }
  if (n > 0.05) {
    const running = [0, 1].map((h) => s.circ.pumps.slice(h * MCP_PER_HALF, (h + 1) * MCP_PER_HALF).filter((p) => p.speed > 0.7).length);
    if (running.some((k) => k < 2)) out.push('Circulation pumps lost');
  }
  if (!inputs['BLOCK.TG'] && n > 0.1 && s.steam.turbines.every((t) => !t.latched && t.tripCause !== '')) out.push('Both turbines tripped');
  if (s.protection.eccs) out.push('ECCS actuated');
  if ((s.damage.ruptured ?? 0) > 0) out.push('Reactor space pressure high');
  return out;
}

export function stepProtection(s: Unit2State, inputs: Readonly<InputValues>, ctx: StepContext): void {
  const pr = s.protection;
  const say = (text: string) => ctx.emit({ kind: 'message', text });

  // ECCS: low drum level with falling pressure (a break), or by hand; blockable.
  if (!pr.eccs && !inputs['ECCS.BLOCK'] && (inputs['ECCS.MANUAL'] || s.circ.loops.some((l) => l.level < ECCS_LEVEL && l.p < ECCS_PRESSURE))) {
    pr.eccs = true;
    say('ECCS ACTUATED: emergency core cooling injecting');
    ctx.emit({ kind: 'slowdown', reason: 'ECCS' });
  }
  if (pr.eccs && inputs['ECCS.RESET']) {
    pr.eccs = false;
    say('ECCS reset');
  }

  // AZ-5.
  pr.signals = tripSignals(s, inputs);
  if (inputs['AZ5.MANUAL'] && !pr.signals.includes('Manual')) pr.signals.unshift('Manual');
  if (pr.signals.length && !s.az5.active) {
    s.az5 = { active: true, cause: pr.signals[0]! };
    say(`AZ-5: ${pr.signals[0]}`);
    ctx.emit({ kind: 'slowdown', reason: 'AZ-5' });
  }
  if (inputs['AZ5.RESET'] && s.az5.active) {
    const remaining = pr.signals.filter((x) => x !== 'Manual');
    if (remaining.length) {
      if (!s.notices['az5reset']) say(`AZ-5 reset refused: ${remaining.join(', ')}`);
      s.notices['az5reset'] = true;
    } else {
      s.az5 = { active: false, cause: '' };
      say('AZ-5 reset: cock the emergency rods before withdrawing any rod');
    }
  } else s.notices['az5reset'] = false;

  // Power reductions on losing a turbine or a pump at high power.
  const online = s.steam.turbines.map((t) => t.breaker);
  const pumps = [0, 1].map((h) => s.circ.pumps.slice(h * MCP_PER_HALF, (h + 1) * MCP_PER_HALF).filter((p) => p.speed > 0.9).length);
  const n = s.core.kinetics.n;
  if (!s.az5.active) {
    online.forEach((on, k) => {
      if (pr.prevOnline[k] && !on && online.some(Boolean) && n > STEPBACK_TURBINE) startStepback(s.ctl, STEPBACK_TURBINE, `turbine ${k + 1} lost`, say);
    });
    pumps.forEach((k, h) => {
      if (k < pr.prevPumps[h]! && k < 3 && n > STEPBACK_PUMP) startStepback(s.ctl, STEPBACK_PUMP, `circulation pump lost on loop ${h + 1}`, say);
    });
  }
  pr.prevOnline = online;
  pr.prevPumps = pumps;
}
