/** Unit 2 annunciator windows and the conditions that light them. */
import type { AlarmDef } from '../../control/annunciator';
import { DESIGNS } from '../params';
import type { Unit2State } from './state';

export const ALARMS: AlarmDef[] = [
  { id: 'AZ5', label: 'AZ-5 emergency shutdown', group: 'Reactor', log: true },
  { id: 'POWER_HIGH', label: 'Reactor power high (> 104 %)', group: 'Reactor', log: true },
  { id: 'PERIOD_SHORT', label: 'Reactor period short (< 30 s)', group: 'Reactor', log: true },
  { id: 'ORM_LOW', label: 'Operational reactivity margin low', group: 'Reactor', log: true },
  { id: 'AO_HIGH', label: 'Axial offset outside ±20 %', group: 'Reactor' },
  { id: 'TILT', label: 'Radial tilt above 10 %', group: 'Reactor' },
  { id: 'RODS_MOVING', label: 'Control rods moving', group: 'Reactor' },
];

export function activeAlarms(s: Unit2State): Record<string, boolean> {
  const c = s.core;
  const atPower = c.kinetics.n > 0.05;
  return {
    AZ5: s.az5.active,
    POWER_HIGH: c.kinetics.n > 1.04,
    PERIOD_SHORT: c.period > 0 && c.period < 30 && c.kinetics.n > 1e-6,
    ORM_LOW: !s.az5.active && c.derived.orm < DESIGNS[c.design].ormLimit,
    AO_HIGH: atPower && Math.abs(c.derived.ao) > 20,
    TILT: atPower && c.derived.tilt > 10,
    RODS_MOVING: c.rods.motion.some((m) => m !== 0),
  };
}
