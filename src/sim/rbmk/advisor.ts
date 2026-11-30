/**
 * Unit 2 advisor rules: contextual hints outside the tutorials, checked once
 * a second against the plant's tags (see game/advisor.ts for the runner).
 */
import type { TagValues } from '../../engine/types';
import type { AdvisorRule } from '../game/advisor';
import { ZONE_NAMES } from './lattice';
import type { Unit2State } from './state';

const n = (t: TagValues, id: string) => Number(t[id]);
const b = (t: TagValues, id: string) => Boolean(t[id]);
const fmt = (v: number, d = 1) => v.toFixed(d);
const running = (t: TagValues) => !b(t, 'AZ5.ACTIVE') && !b(t, 'CORE.DESTROYED');
/** Zone power relative to the core average: the hottest and coldest zone. */
function zoneExtremes(t: TagValues) {
  const avg = n(t, 'NI.POWER.PCT');
  const rel = ZONE_NAMES.map((_, z) => n(t, `CORE.ZONE.${z + 1}`) / Math.max(avg, 1e-9));
  const hi = rel.indexOf(Math.max(...rel));
  const lo = rel.indexOf(Math.min(...rel));
  return { hi, lo, relHi: rel[hi]!, relLo: rel[lo]! };
}

export const ADVISOR_RULES: AdvisorRule<Unit2State>[] = [
  {
    id: 'period',
    severity: 'warn',
    screen: 'rods',
    delay: 2,
    check: (t) =>
      running(t) &&
      n(t, 'NI.PERIOD.S') > 0 &&
      n(t, 'NI.PERIOD.S') < 40 &&
      `The reactor period is ${fmt(n(t, 'NI.PERIOD.S'), 0)} s. Stop withdrawing and let it lengthen; withdrawal blocks below 30 s and AZ-5 trips below 20 s.`,
  },
  {
    id: 'orm-low',
    severity: 'warn',
    screen: 'reactor',
    delay: 10,
    check: (t) =>
      running(t) &&
      n(t, 'NI.POWER.PCT') > 0.5 &&
      n(t, 'ROD.ORM') < n(t, 'ROD.ORM.LIMIT') &&
      `The operational reactivity margin is ${fmt(n(t, 'ROD.ORM'))} rods, below the ${n(t, 'ROD.ORM.LIMIT')}-rod limit. Insert manual rods to restore it, or reduce power; the rules require shutting down if it cannot be restored.`,
  },
  {
    id: 'orm-falling',
    severity: 'info',
    screen: 'reactor',
    delay: 60,
    check: (t) =>
      running(t) &&
      n(t, 'NI.POWER.PCT') > 0.5 &&
      n(t, 'ROD.ORM') >= n(t, 'ROD.ORM.LIMIT') &&
      n(t, 'ROD.ORM') < n(t, 'ROD.ORM.LIMIT') + 8 &&
      n(t, 'RX.XENON.REL') > 105 &&
      `Xenon is ${fmt(n(t, 'RX.XENON.REL'), 0)} % of its full-power level and the margin is down to ${fmt(n(t, 'ROD.ORM'))} rods. The regulators withdraw rods as xenon builds: avoid raising power until the pit passes.`,
  },
  {
    id: 'positive-coefficient',
    severity: 'info',
    screen: 'reactor',
    delay: 30,
    check: (t) =>
      running(t) &&
      String(t['CORE.DESIGN']).includes('1986') &&
      n(t, 'NI.POWER.PCT') > 3 &&
      n(t, 'NI.POWER.PCT') < 40 &&
      'The 1986 core has a positive power coefficient at low power: more power means more void and more reactivity. Hold power steady, keep the regulators in automatic and avoid lingering below 700 MW.',
  },
  {
    id: 'cavitation',
    severity: 'warn',
    screen: 'circulation',
    delay: 10,
    check: (t) => {
      const m = Math.min(n(t, 'LOOP.1.CAV'), n(t, 'LOOP.2.CAV'));
      return (
        m < 1 &&
        `Pump suction margin is ${fmt(m)} K: the main circulation pumps are close to cavitating. Keep feedwater flowing (it subcools the suction), throttle the pump valves, or lower the drum pressure setpoint.`
      );
    },
  },
  {
    id: 'drum-level',
    severity: 'warn',
    screen: 'turbines',
    delay: 30,
    check: (t) => {
      const lv = [1, 2].map((k) => n(t, `DRUM.${k}.LEVEL`));
      const k = lv.findIndex((v) => v < 38 || v > 62);
      if (k < 0) return false;
      const v = lv[k]!;
      return `Loop ${k + 1} drum level is ${fmt(v, 0)} %. AZ-5 trips ${v < 50 ? 'below 20' : 'above 80'} %. ${v < 50 ? 'Open the feed valve (manual if automatic is not coping) or reduce power.' : 'Close in the feed valve, or raise the blowdown.'}`;
    },
  },
  {
    id: 'axial-offset',
    severity: 'info',
    screen: 'reactor',
    delay: 60,
    check: (t) => {
      const ao = n(t, 'CORE.AO');
      if (!running(t) || n(t, 'NI.POWER.PCT') < 20 || Math.abs(ao) < 18) return false;
      return ao > 0
        ? `Axial offset is ${fmt(ao)} %: power is concentrated in the upper core. Withdraw the short absorbers (USP) a little, or insert a few manual rods partly from the top.`
        : `Axial offset is ${fmt(ao)} %: power is concentrated in the lower core. Insert the short absorbers (USP) a little: they enter from below and push power upwards.`;
    },
  },
  {
    id: 'tilt',
    severity: 'info',
    screen: 'rods',
    delay: 60,
    check: (t) => {
      if (!running(t) || n(t, 'NI.POWER.PCT') < 20 || Math.abs(n(t, 'CORE.TILT')) < 8) return false;
      const z = zoneExtremes(t);
      return `Radial tilt is ${fmt(n(t, 'CORE.TILT'))} %: the ${ZONE_NAMES[z.hi]} zone runs ${fmt((z.relHi - 1) * 100, 0)} % above average and ${ZONE_NAMES[z.lo]} ${fmt((1 - z.relLo) * 100, 0)} % below. Insert a manual rod or two in zone ${z.hi + 1}, or withdraw in zone ${z.lo + 1}; with LAR in automatic, check its rods are not at their limits.`;
    },
  },
  {
    id: 'reg-limit',
    severity: 'info',
    screen: 'reactor',
    delay: 20,
    check: (t) =>
      running(t) &&
      b(t, 'REG.LIMIT') &&
      'The regulator rods are at the end of their travel and cannot hold power any further. Move manual rods the same way to give them room (withdraw if they are fully out, insert if fully in).',
  },
  {
    id: 'az-cock',
    severity: 'info',
    screen: 'rods',
    delay: 5,
    check: (t) => !b(t, 'AZ5.ACTIVE') && !b(t, 'AZ.COCKED') && 'AZ-5 has been reset but the emergency rods are still in. Press Cock emergency rods: no other rod can be withdrawn until they are out.',
  },
  {
    id: 'az5-reset',
    severity: 'info',
    screen: 'protection',
    delay: 30,
    check: (t) =>
      b(t, 'AZ5.ACTIVE') &&
      !b(t, 'CORE.DESTROYED') &&
      String(t['TRIP.SIGNALS']) === '—' &&
      n(t, 'NI.POWER.PCT') < 0.1 &&
      'The reactor is shut down and no trip signal remains. Find the cause, then reset AZ-5 and cock the emergency rods before any restart.',
  },
  {
    id: 'stepback',
    severity: 'info',
    screen: 'protection',
    delay: 2,
    check: (t) =>
      b(t, 'STEPBACK.ACTIVE') &&
      `A power reduction to ${fmt(n(t, 'STEPBACK.TARGET'), 0)} % is under way. Let it finish; then stabilise drum levels and pressure before changing anything else.`,
  },
  {
    id: 'brua',
    severity: 'warn',
    screen: 'turbines',
    delay: 20,
    check: (t) => n(t, 'BRUA.POS') > 1 && 'BRU-A is venting steam to atmosphere. Pressure is too high for the turbines and BRU-K: reduce reactor power or give the steam another path.',
  },
  {
    id: 'blocks',
    severity: 'warn',
    screen: 'protection',
    delay: 10,
    check: (t) =>
      running(t) &&
      n(t, 'NI.POWER.PCT') > 1 &&
      n(t, 'ALM.TRIP_BLOCKED') > 0 &&
      'Protection trips are blocked. The reactor is running without some of its automatic protection: restore the blocks unless a procedure requires them.',
  },
];
