/** Fill the tag values from the plant state. */
import { unacknowledgedCount } from '../../control/annunciator';
import type { TagValues } from '../../engine/types';
import { totalDecayHeat } from '../core/decayHeat';
import { equilibriumXenon } from '../core/poisons';
import { readGame } from '../game/game';
import { DESIGNS, RATED_THERMAL_MW } from '../params';
import { ALARMS } from './alarms';
import { leftRightTilt, maxFuelCentreline, maxNodePower, reactivityBreakdown, thermalPower } from './core';
import { GAME } from './game';
import { zoneHalf } from './lattice';
import type { Unit2State } from './state';

const XE_EQ_100 = equilibriumXenon(1);
const mean = (a: readonly number[]) => a.reduce((x, y) => x + y, 0) / a.length;

export function readPlant(s: Unit2State, out: TagValues): void {
  const c = s.core;
  out['NI.POWER.PCT'] = c.kinetics.n * 100;
  out['NI.POWER.WR'] = c.kinetics.n * 100;
  out['NI.POWER.MW'] = thermalPower(c) * RATED_THERMAL_MW;
  out['NI.PERIOD.S'] = Number.isFinite(c.period) && Math.abs(c.period) < 1e5 ? c.period : Infinity;
  out['CORE.DECAY_HEAT.MW'] = totalDecayHeat(c.decay) * RATED_THERMAL_MW;
  out['CORE.KEFF'] = 1 / (1 - c.rho);
  out['CORE.DESIGN'] = DESIGNS[c.design].label;
  out['RX.RHO.TOTAL'] = c.rho * 1e5;
  const b = reactivityBreakdown(c);
  out['RX.RHO.RODS'] = b.rods;
  out['RX.RHO.XENON'] = b.xenon;
  out['RX.RHO.SAMARIUM'] = b.samarium;
  out['RX.RHO.DOPPLER'] = b.doppler;
  out['RX.RHO.VOID'] = b.void;
  out['RX.RHO.GRAPHITE'] = b.graphite;
  out['RX.RHO.COOLANT'] = b.coolant;
  out['RX.XENON.REL'] = (mean(c.poisons.map((p) => p.xenon)) / XE_EQ_100) * 100;

  out['ROD.ORM'] = c.derived.orm;
  out['ROD.ORM.LIMIT'] = DESIGNS[c.design].ormLimit;
  out['ROD.POS'] = JSON.stringify(c.rods.pos.map((p) => Math.round(p * 100) / 100));
  out['ROD.MOVING'] = c.rods.motion.filter((m) => m !== 0).length;

  out['CORE.AO'] = c.derived.ao;
  out['CORE.AXIAL'] = JSON.stringify(c.derived.axial.map((v) => Math.round(v * 1000) / 1000));
  c.derived.zones.forEach((p, z) => (out[`CORE.ZONE.${z + 1}`] = p * c.kinetics.n * 100));
  out['CORE.TILT'] = c.derived.tilt;
  out['CORE.TILT.LR'] = leftRightTilt(c, zoneHalf);
  out['CORE.PEAK'] = maxNodePower(c);
  out['CORE.FUEL.AVG'] = mean(c.fuel);
  out['CORE.FUEL.MAX'] = maxFuelCentreline(c);
  out['CORE.GRAPHITE.AVG'] = mean(c.graphite);
  out['CORE.GRAPHITE.MAX'] = Math.max(...c.graphite);
  out['CORE.VOID.AVG'] = mean(c.void) * 100;
  out['CORE.COOLANT.AVG'] = mean(c.coolant);

  out['AZ5.ACTIVE'] = s.az5.active;
  out['AZ5.CAUSE'] = s.az5.cause || '—';
  for (const a of ALARMS) out[`ALM.${a.id}`] = s.ann.windows[a.id] ?? 0;
  out['ALARM.UNACKED'] = unacknowledgedCount(s.ann);
  const present = ALARMS.filter((a) => (s.ann.windows[a.id] ?? 0) !== 0).map((a) => a.label);
  out['ALARM.LIST'] = present.length ? present.join('; ') : '—';
  readGame(GAME, s, out);
}
