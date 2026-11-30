/**
 * Steam side: both loops' drums feed one steam header through their steam
 * lines; the header supplies the two turbine-generators, the BRU-K steam
 * dumps to the condenser and the BRU-A dump to atmosphere. The main safety
 * valves (GPK) relieve each drum directly.
 *
 * Drum pressure is held by one regulator whose output is a steam demand
 * (kg/s), so it hands over without a bump between its actuators:
 * - Turbine mode: the synchronised turbines' governor valves (the turbines
 *   follow the reactor); with no turbine on line it falls back to BRU-K.
 * - BRU-K mode: BRU-K holds pressure while the turbines follow their load setpoints.
 * In turbine mode BRU-K also opens as a backup above the setpoint plus a margin.
 */
import type { SimEvent } from '../../engine/types';
import {
  BRUA_BAND,
  BRUA_CAPACITY,
  BRUA_SETPOINT,
  BRUK_BACKUP_MARGIN,
  BRUK_CAPACITY,
  SAFETY_VALVE_CAPACITY,
  SAFETY_VALVE_RESEAT,
  SAFETY_VALVE_SETPOINT,
  STEAM_LINE_K,
  TG_RATED_RPM,
  TG_REF_PRESSURE,
  TG_VALVE_CAPACITY,
} from '../params';
import { satP } from '../water/water';
import { controlTurbine, stepTurbineShaft, turbineFlowAt, type TurbineState } from './turbine';

export const PRESS_TURBINE = 0;
export const PRESS_BRUK = 1;
export const PRESS_MODE_OPTIONS = [
  { value: PRESS_TURBINE, label: 'Turbines' },
  { value: PRESS_BRUK, label: 'BRU-K' },
];
export const BRUK_OFF = 0;
export const BRUK_AUTO = 1;
export const BRUK_MANUAL = 2;
export const BRUK_MODE_OPTIONS = [
  { value: BRUK_OFF, label: 'Off' },
  { value: BRUK_AUTO, label: 'Auto' },
  { value: BRUK_MANUAL, label: 'Manual' },
];
export const BRUA_CLOSED = 0;
export const BRUA_AUTO = 1;
export const BRUA_OPEN = 2;
export const BRUA_MODE_OPTIONS = [
  { value: BRUA_CLOSED, label: 'Closed' },
  { value: BRUA_AUTO, label: 'Auto' },
  { value: BRUA_OPEN, label: 'Open' },
];

/** Pressure regulator gains: steam demand per MPa of error (kg/s), integral time (s). */
const REG_KP = 3000;
const REG_TI = 30;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export interface SteamState {
  /** Steam header pressure, MPa. */
  header: number;
  /** Pressure regulator integral (kg/s of steam) and its present demand. */
  integral: number;
  demand: number;
  /** Which actuator the regulator drives: 'turbines', 'bruk' or 'none'. */
  actuator: string;
  bruk: number;
  brua: number;
  /** Main safety valves open, per drum half. */
  safety: [boolean, boolean];
  turbines: [TurbineState, TurbineState];
  /** Flows over the last step, kg/s. */
  flows: { lines: [number, number]; safety: [number, number]; turbines: [number, number]; bruk: number; brua: number };
}

export interface SteamInputs {
  mode: number;
  setpoint: number;
  brukMode: number;
  brukManual: number;
  bruaMode: number;
  turbines: { latch: boolean; sync: boolean; trip: boolean; load: number }[];
  loadRate: number;
  /** Turbine trip signals from the plant (e.g. AZ-5 interlocks in R4). */
  tripSignals?: (string | undefined)[];
  /** Load on each generator's own bus while it is off the grid (pumps on a rundown supply), MW. */
  busLoads?: [number, number];
}

/** Steam line flow from a drum at `pd` (steam specific volume `vg`) into the header at `ph`, kg/s. */
export const lineFlow = (pd: number, ph: number, vg = satP(pd).vg) => (pd > ph ? STEAM_LINE_K * Math.sqrt((pd - ph) / vg) : 0);

/** Header pressure where the drums' steam lines supply what the consumers take. */
export function solveHeader(drums: [number, number], gv: [number, number], bruk: number, brua: number): number {
  const vg0 = satP(drums[0]).vg;
  const vg1 = satP(drums[1]).vg;
  const out = (ph: number) => (turbineFlowAt(gv[0], ph) + turbineFlowAt(gv[1], ph) + ((bruk * BRUK_CAPACITY + brua * BRUA_CAPACITY) * ph) / TG_REF_PRESSURE);
  const inflow = (ph: number) => lineFlow(drums[0], ph, vg0) + lineFlow(drums[1], ph, vg1);
  let lo = 0.001;
  let hi = Math.max(drums[0], drums[1]);
  if (out(hi) <= 0) return hi;
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (inflow(mid) > out(mid)) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Advance the steam side. `drums` are the drum pressures. Returns steam
 * leaving each drum (lines plus safety valves), kg/s.
 */
export function stepSteam(s: SteamState, drums: [number, number], inp: SteamInputs, dt: number, emit: (e: SimEvent) => void): [number, number] {
  const p = (drums[0] + drums[1]) / 2;
  const ph = s.header;
  const synced = s.turbines.filter((t) => t.latched && t.breaker).length;

  // Pressure regulator: a steam demand (kg/s), split-range over its actuators: the
  // synchronised turbines first (turbine mode), then BRU-K for anything beyond them.
  const turbineMode = inp.mode === PRESS_TURBINE && synced > 0;
  const brukAvailable = inp.brukMode === BRUK_AUTO;
  s.actuator = turbineMode ? 'turbines' : brukAvailable ? 'bruk' : 'none';
  const tgCapacity = turbineMode ? (synced * TG_VALVE_CAPACITY * ph) / TG_REF_PRESSURE : 0;
  const brukCapacity = brukAvailable ? (BRUK_CAPACITY * ph) / TG_REF_PRESSURE : 0;
  const capacity = tgCapacity + brukCapacity;
  const err = p - inp.setpoint;
  const raw = REG_KP * err + s.integral;
  if (s.actuator !== 'none' && ((raw > 0 && raw < capacity) || (raw <= 0 && err > 0) || (raw >= capacity && err < 0))) s.integral += ((REG_KP * err) / REG_TI) * dt;
  s.integral = Math.max(0, Math.min(Math.max(capacity, 1), s.integral));
  s.demand = Math.max(0, Math.min(capacity, raw));

  // Turbines.
  const gvPressure = turbineMode ? clamp01(s.demand / Math.max(1, tgCapacity)) : undefined;
  const brukDemand = Math.max(0, s.demand - tgCapacity);
  s.turbines.forEach((t, i) => {
    const c = inp.turbines[i]!;
    controlTurbine(
      t,
      { latch: c.latch, trip: c.trip, speedTarget: TG_RATED_RPM, sync: c.sync, loadSetpoint: c.load, loadRate: inp.loadRate, gvOverride: gvPressure },
      ph,
      inp.tripSignals?.[i],
      dt,
      emit,
    );
  });

  // Dumps.
  if (inp.brukMode === BRUK_MANUAL) s.bruk = clamp01(inp.brukManual);
  else if (inp.brukMode === BRUK_OFF) s.bruk = 0;
  else s.bruk = Math.max(clamp01(brukDemand / Math.max(1, brukCapacity)), clamp01((p - inp.setpoint - BRUK_BACKUP_MARGIN) / 0.3));
  const pMax = Math.max(drums[0], drums[1]);
  s.brua = inp.bruaMode === BRUA_OPEN ? 1 : inp.bruaMode === BRUA_AUTO ? clamp01((pMax - BRUA_SETPOINT) / BRUA_BAND) : 0;

  // Header and flows.
  const gv: [number, number] = [s.turbines[0].latched ? s.turbines[0].gv : 0, s.turbines[1].latched ? s.turbines[1].gv : 0];
  s.header = solveHeader(drums, gv, s.bruk, s.brua);
  s.flows.lines = [lineFlow(drums[0], s.header), lineFlow(drums[1], s.header)];
  s.flows.turbines = [turbineFlowAt(gv[0], s.header), turbineFlowAt(gv[1], s.header)];
  s.flows.bruk = (s.bruk * BRUK_CAPACITY * s.header) / TG_REF_PRESSURE;
  s.flows.brua = (s.brua * BRUA_CAPACITY * s.header) / TG_REF_PRESSURE;
  s.turbines.forEach((t, i) => stepTurbineShaft(t, s.flows.turbines[i]!, s.header, dt, emit, inp.busLoads?.[i] ?? 0));

  // Main safety valves, per drum, with hysteresis.
  drums.forEach((pd, i) => {
    if (pd > SAFETY_VALVE_SETPOINT && !s.safety[i]) {
      s.safety[i] = true;
      emit({ kind: 'message', text: `Main safety valves open on drum separators, loop ${i + 1}` });
    } else if (pd < SAFETY_VALVE_RESEAT && s.safety[i]) s.safety[i] = false;
    s.flows.safety[i] = s.safety[i] ? ((SAFETY_VALVE_CAPACITY / 2) * pd) / SAFETY_VALVE_SETPOINT : 0;
  });
  return [s.flows.lines[0] + s.flows.safety[0], s.flows.lines[1] + s.flows.safety[1]];
}

export const generatorOutput = (s: SteamState) => s.turbines.reduce((a, t) => a + Math.max(0, t.breaker ? t.mwe : 0), 0);

export function turbineStateLabel(t: TurbineState): string {
  if (!t.latched) return t.speed > 1 ? 'Tripped (coasting)' : 'Tripped';
  if (t.breaker) return 'On line';
  return `Rolling → ${Math.round(t.speedRef)} rpm`;
}
