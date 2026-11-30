/**
 * Unit 2 in grid mode: a 50 Hz grid dispatching two 500 MWe turbine-generators.
 * Scoring follows Unit 1 (game/grid.ts); the plant-specific parts are the
 * starts, the difficulty terms (all rods by hand, drum levels by hand) and the
 * safety limits charged as violations: running below the margin limit, a
 * large axial offset, and high fuel temperature.
 */
import type { GridConfig, GridProfile } from '../game/grid';
import { DESIGNS, RATED_THERMAL_MW } from '../params';
import { maxFuelCentreline } from './core';
import { REG_OFF } from './control';
import { FW_MANUAL } from './feed';
import type { Unit2State } from './state';
import { generatorOutput } from './steam';

/** Hourly target (fraction of 1000 MWe) and price ($/MWh). */
const TYPICAL_DAY: GridProfile['day'] = [
  [0, 0.96, 45],
  [1, 0.86, 40],
  [3, 0.7, 30],
  [5, 0.7, 32],
  [7, 0.85, 60],
  [9, 0.94, 80],
  [12, 0.92, 72],
  [14, 0.88, 68],
  [17, 0.96, 95],
  [19, 0.97, 115],
  [21, 0.92, 75],
  [24, 0.96, 45],
];

export const GRID_PROFILES: GridProfile[] = [
  {
    id: 'day',
    title: 'Typical day',
    summary: 'One day of ordinary demand: an overnight dip to 70 %, a morning ramp and an evening peak when prices are highest. The dip sets up a xenon transient for the morning.',
    duration: 24 * 3600,
    noise: 15,
    day: TYPICAL_DAY,
  },
  {
    id: 'base',
    title: 'Base load',
    summary: 'The grid wants the unit flat out for a day, as an RBMK was meant to run. Small, cheap deviations: a gentle start.',
    duration: 24 * 3600,
    noise: 8,
    day: [
      [0, 0.96, 50],
      [12, 0.96, 60],
      [24, 0.96, 50],
    ],
  },
  {
    id: 'week',
    title: 'Working week',
    summary: 'Seven days: weekdays like the typical day, with deep, cheap weekend nights. Plan around the xenon pits and the margin.',
    duration: 7 * 24 * 3600,
    noise: 15,
    day: TYPICAL_DAY,
    dayScale: [
      { load: 1, price: 1 },
      { load: 1, price: 1.05 },
      { load: 1, price: 1 },
      { load: 0.98, price: 1.1 },
      { load: 0.97, price: 1 },
      { load: 0.82, price: 0.8 },
      { load: 0.78, price: 0.75 },
    ],
  },
  {
    id: 'volatile',
    title: 'Volatile market',
    summary: 'One day of large, frequent swings with price spikes. Every reduction costs margin a few hours later.',
    duration: 24 * 3600,
    noise: 100,
    day: [
      [0, 0.92, 50],
      [2, 0.62, 25],
      [4, 0.8, 60],
      [6, 0.6, 20],
      [8, 0.94, 140],
      [10, 0.7, 55],
      [12, 0.96, 120],
      [14, 0.62, 30],
      [16, 0.9, 90],
      [18, 0.97, 180],
      [20, 0.7, 60],
      [22, 0.9, 85],
      [24, 0.92, 50],
    ],
  },
];

/** Generator output at full reactor power, MWe (for mapping dispatch to the reactor setpoint). */
export const FULL_POWER_MWE = 971;
/** Reactor power setpoint (MW thermal) that makes `mwe` with the turbines on pressure control. */
export const setpointForMWe = (mwe: number) => Math.round((Math.max(0, mwe) / FULL_POWER_MWE) * RATED_THERMAL_MW);

export function gridViolations(s: Unit2State): string[] {
  const c = s.core;
  const out: string[] = [];
  if (c.kinetics.n > 0.05 && c.derived.orm < DESIGNS[c.design].ormLimit) out.push('ORM below limit');
  if (c.kinetics.n > 0.2 && Math.abs(c.derived.ao) > 20) out.push('Axial offset beyond ±20 %');
  if (maxFuelCentreline(c) > 2100) out.push('Fuel centreline above 2100 °C');
  if (s.damage.dryout?.some(Boolean)) out.push('Fuel channel dryout');
  return out;
}

export const GRID: GridConfig<Unit2State> = {
  profiles: GRID_PROFILES,
  ratedMWe: 1000,
  maxTarget: 960,
  starts: [
    { ic: 'power-100', label: 'At 100 % power', grace: 0 },
    { ic: 'power-50', label: 'At 50 % power, one shift into a xenon transient', grace: 0 },
    { ic: 'low-power', label: 'At 5 %, turbines off (two hours to come on line)', grace: 2 * 3600 },
  ],
  score: { tolerance: 20, imbalanceFactor: 1.5, tripCost: 300_000, emergencyCost: 1_000_000, violationCostPerSecond: 200, randomFaults: 0.5, autoDispatch: -0.2 },
  multipliers: [
    { id: 'reg-off', label: 'power regulator off (every rod by hand)', value: 0.4, active: (s) => s.panel['REG_MODE'] === REG_OFF },
    { id: 'drums-manual', label: 'drum levels by hand', value: 0.15, active: (s) => s.panel['FW1_MODE'] === FW_MANUAL && s.panel['FW2_MODE'] === FW_MANUAL },
  ],
  emergencyLabel: 'ECCS actuation',
  randomFaults: [
    { id: 'MCP1_TRIP', weight: 2, repairMin: [60, 180] },
    { id: 'TG1_TRIP', weight: 2, repairMin: [0, 0] },
    { id: 'MFP_LOSS', weight: 1, repairMin: [10, 30] },
    { id: 'EFW_FAIL', weight: 2, repairMin: [60, 180] },
    { id: 'FW1_STUCK', weight: 2, repairMin: [20, 60] },
    { id: 'LEVEL1_HIGH', weight: 2, repairMin: [30, 90] },
    { id: 'BRUK_FAIL', weight: 2, repairMin: [30, 120] },
    { id: 'BRUA_OPEN', weight: 1, repairMin: [10, 30] },
    { id: 'REG_FAIL', weight: 3, repairMin: [30, 90] },
  ],
  faultMeanInterval: 6 * 3600,
  plant: {
    mwe: (s) => generatorOutput(s.steam),
    emergency: (s) => s.protection.eccs,
    violations: gridViolations,
  },
};
