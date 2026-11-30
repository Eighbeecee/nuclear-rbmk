/** Fill the tag values from the plant state. */
import { PANEL } from './panel';
import { AXIAL_DISPLAY } from '../params';
import { damageSummary, ensureDamage, nodeEnthalpy } from './damage';
import { NODES } from './nodal';
import { unacknowledgedCount } from '../../control/annunciator';
import type { TagValues } from '../../engine/types';
import { totalDecayHeat } from '../core/decayHeat';
import { equilibriumXenon } from '../core/poisons';
import { readGame } from '../game/game';
import { DESIGNS, ECCS_FLOW, RATED_THERMAL_MW } from '../params';
import { ALARMS } from './alarms';
import { leftRightTilt, maxFuelCentreline, maxNodePower, reactivityBreakdown, thermalPower } from './core';
import { GAME } from './game';
import { generatorOutput, turbineStateLabel } from './steam';
import { tFromHL } from '../water/water';
import { RODS, zoneHalf } from './lattice';
import { GROUP_SELECTED, groupByValue, regulatorAtLimit } from './control';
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

  const ctl = s.ctl;
  const live = c.derived.orm;
  out['ROD.ORM.LIVE'] = live;
  out['ROD.ORM'] = s.ormLive ? live : ctl.skala.orm;
  out['ROD.ORM.AGE'] = s.ormLive ? 0 : ctl.skala.age / 60;
  out['ROD.ORM.PENDING'] = ctl.skala.pending;
  out['ROD.SELECTED'] = JSON.stringify(ctl.selected);
  const group = groupByValue(s.panel['ROD_GROUP'] ?? GROUP_SELECTED);
  out['ROD.DRIVEN'] = JSON.stringify(group.value === GROUP_SELECTED ? ctl.selected : group.rods);
  out['ROD.MOTION'] = JSON.stringify(c.rods.motion);
  out['ROD.MANUAL_REGS'] = JSON.stringify(ctl.manualRegs);
  out['ROD.WITHDRAW.BLOCK'] = ctl.withdrawBlock || '—';
  out['AZ.COCKED'] = RODS.every((r) => r.kind !== 'AZ' || c.rods.pos[r.i]! < 0.05);
  out['REG.REF'] = ctl.reg.ref;
  out['REG.ERROR'] = ctl.reg.mode ? ((c.kinetics.n * RATED_THERMAL_MW - ctl.reg.ref) / RATED_THERMAL_MW) * 100 : NaN;
  const avg = (kind: string) => mean(RODS.filter((r) => r.kind === kind).map((r) => c.rods.pos[r.i]!));
  out['REG.AR.POS'] = avg('AR');
  out['REG.LAR.POS'] = avg('LAR');
  out['REG.LIMIT'] = regulatorAtLimit(ctl, c);
  out['TRIP.SIGNALS'] = s.protection.signals.length ? s.protection.signals.join(', ') : '—';
  out['STEPBACK.ACTIVE'] = ctl.stepback.active;
  out['STEPBACK.TARGET'] = ctl.stepback.active ? ctl.stepback.target * 100 : NaN;
  out['ECCS.ACTIVE'] = s.protection.eccs;
  out['ECCS.FLOW'] = s.protection.eccs ? 2 * ECCS_FLOW : 0;
  out['ROD.ORM.LIMIT'] = DESIGNS[c.design].ormLimit;
  out['ROD.POS'] = JSON.stringify(c.rods.pos.map((p) => Math.round(p * 100) / 100));
  out['ROD.MOVING'] = c.rods.motion.filter((m) => m !== 0).length;

  out['CORE.AO'] = c.derived.ao;
  // Shown as AXIAL_DISPLAY levels (pairs of nodes averaged).
  const ax = c.derived.axial;
  const step = Math.max(1, Math.round(ax.length / AXIAL_DISPLAY));
  out['CORE.AXIAL'] = JSON.stringify(Array.from({ length: Math.ceil(ax.length / step) }, (_, j) => Math.round((ax.slice(j * step, (j + 1) * step).reduce((a, b) => a + b, 0) / step) * 1000) / 1000));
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

  s.circ.loops.forEach((l, h) => {
    const n = h + 1;
    out[`LOOP.${n}.FLOW`] = l.flow;
    out[`LOOP.${n}.HEAT`] = c.out.heat[h]!;
    out[`LOOP.${n}.QUALITY`] = Math.max(0, c.out.quality[h]!) * 100;
    out[`LOOP.${n}.INLET`] = Math.min(l.t, tFromHL(c.bc.hIn[h]!));
    out[`LOOP.${n}.CAV`] = l.margin;
    out[`DRUM.${n}.PRESS`] = l.p;
    out[`DRUM.${n}.LEVEL`] = l.level;
    out[`DRUM.${n}.TEMP`] = l.t;
    out[`STEAM.${n}.FLOW`] = l.steam;
    out[`FW.${n}.FLOW`] = l.feed;
    out[`FW.${n}.VALVE`] = s.feed.valve[h]! * 100;
  });
  s.circ.pumps.forEach((p, k) => {
    out[`MCP.${k + 1}.SPEED`] = p.speed * 100;
    out[`MCP.${k + 1}.FLOW`] = p.flow;
  });
  out['PUMPS.MW'] = s.circ.loops[0].pumpMW + s.circ.loops[1].pumpMW;
  out['COOLDOWN.MW'] = s.circ.loops[0].cooldownMW + s.circ.loops[1].cooldownMW;
  const st = s.steam;
  out['HDR.PRESS'] = st.header;
  out['PRESS.REG'] = st.actuator === 'turbines' ? 'Turbines' : st.actuator === 'bruk' ? 'BRU-K' : 'None';
  out['BRUK.POS'] = st.bruk * 100;
  out['BRUK.FLOW'] = st.flows.bruk;
  out['BRUA.POS'] = st.brua * 100;
  out['SAFETY.OPEN'] = st.safety[0] || st.safety[1];
  st.turbines.forEach((t, k) => {
    out[`TG.${k + 1}.STATE`] = turbineStateLabel(t);
    out[`TG.${k + 1}.SPEED`] = t.speed;
    out[`TG.${k + 1}.GV`] = (t.latched ? t.gv : 0) * 100;
    out[`TG.${k + 1}.MWE`] = t.breaker ? Math.max(0, t.mwe) : 0;
    out[`TG.${k + 1}.STEAM`] = st.flows.turbines[k]!;
    out[`TG.${k + 1}.ONLINE`] = t.breaker;
  });
  const mwe = generatorOutput(st);
  out['GEN.MWE'] = mwe;
  const mwt = thermalPower(c) * RATED_THERMAL_MW;
  out['PLANT.EFFICIENCY'] = mwt > 50 ? (mwe / mwt) * 100 : 0;
  out['EFW.RUNNING'] = s.feed.efw;

  // A destroyed core shows in the trip status too (the header and sounds read these).
  out['AZ5.ACTIVE'] = s.az5.active || s.damage.destroyed;
  out['AZ5.CAUSE'] = s.damage.destroyed ? 'CORE DESTROYED' : s.az5.cause || '—';
  out['CORE.DESTROYED'] = s.damage.destroyed;
  for (const [k] of PANEL) out[`PANEL.${k}`] = s.panel[k] ?? NaN;
  const dm = damageSummary(ensureDamage(s));
  out['CORE.DAMAGE'] = s.damage.destroyed
    ? s.damage.cause
    : s.damage.ruptured
      ? `${s.damage.ruptured} channel${s.damage.ruptured > 1 ? 's' : ''} ruptured`
      : dm.fragmented
        ? `Fuel fragmented in ${dm.fragmented} nodes`
        : dm.cladFailed
          ? `Cladding failed in ${dm.cladFailed} nodes`
          : dm.dryout
            ? `Dryout in ${dm.dryout} nodes`
            : '—';
  out['CORE.DRYOUT'] = dm.dryout;
  out['CORE.CLAD.MAX'] = dm.cladMax;
  out['CORE.CLAD.FAILED'] = dm.cladFailed;
  out['CORE.FRAGMENTED'] = dm.fragmented;
  out['CORE.ENTHALPY'] = maxEnthalpy(s.core);
  out['CORE.ENTHALPY.PEAK'] = s.damage.peakEnthalpy;
  out['CHANNELS.RUPTURED'] = s.damage.ruptured;
  out['CORE.PEAK_POWER'] = s.damage.peakPower * 100;
  const rd = s.rundown ? s.steam.turbines[s.rundown.tg]! : undefined;
  out['RUNDOWN.ACTIVE'] = Boolean(rd && !rd.breaker);
  out['RUNDOWN.FREQ'] = rd ? (50 * rd.speed) / 3000 : 50;
  for (const a of ALARMS) out[`ALM.${a.id}`] = s.ann.windows[a.id] ?? 0;
  out['ALARM.UNACKED'] = unacknowledgedCount(s.ann);
  const present = ALARMS.filter((a) => (s.ann.windows[a.id] ?? 0) !== 0).map((a) => a.label);
  out['ALARM.LIST'] = present.length ? present.join('; ') : '—';
  readGame(GAME, s, out);
}

function maxEnthalpy(c: Unit2State['core']): number {
  let m = 0;
  for (let i = 0; i < NODES; i++) m = Math.max(m, nodeEnthalpy(c, i));
  return m;
}
