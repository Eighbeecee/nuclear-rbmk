/**
 * Turbine-generator (one of two, 500 MWe, 3000 rpm) with a simplified
 * electro-hydraulic control system, adapted from the Unit 1 PWR model.
 * When synchronised it either follows its load setpoint or, when the plant's
 * pressure regulator is in turbine mode, takes its governor valve position
 * from that regulator (`gvOverride`).
 *
 * States: TRIPPED (stop valves shut) → LATCHED, rolling under speed control
 * toward a speed target → SYNCHRONISED (breaker closed, speed locked to the
 * grid) under load control, which ramps a load reference toward the load setpoint.
 *
 * Mechanical power = steam flow × effective enthalpy drop. Unsynchronised
 * speed follows the swing equation with windage and friction losses.
 */
import type { SimEvent } from '../../engine/types';
import {
  TG_ACCEL_RPM_PER_MIN as TURBINE_ACCEL_RPM_PER_MIN,
  TG_DH_EFF as TURBINE_DH_EFF,
  TG_INERTIA_H as TURBINE_INERTIA_H,
  TG_LOSS_MW as TURBINE_LOSS_MW,
  TG_MVA as GENERATOR_MVA,
  TG_OVERSPEED_RPM as TURBINE_OVERSPEED_RPM,
  TG_RATED_RPM as TURBINE_RATED_RPM,
  TG_REF_PRESSURE as TURBINE_REF_PRESSURE,
  TG_SYNC_MIN_LOAD as SYNC_MIN_LOAD,
  TG_SYNC_WINDOW_RPM as SYNC_WINDOW_RPM,
  TG_VALVE_CAPACITY as TURBINE_VALVE_CAPACITY,
} from '../params';

export interface TurbineState {
  latched: boolean;
  breaker: boolean;
  /** Shaft speed, rpm. */
  speed: number;
  /** Governor valve position, 0–1. */
  gv: number;
  /** Ramped speed reference (rolling) or load reference (synchronised). */
  speedRef: number;
  loadRef: number;
  integral: number;
  /** Mechanical power and generator output, MW. */
  mech: number;
  mwe: number;
  tripCause: string;
  prevLatch: boolean;
  prevSync: boolean;
}

export interface TurbineInputs {
  latch: boolean;
  trip: boolean;
  speedTarget: number;
  sync: boolean;
  loadSetpoint: number;
  loadRate: number; // MWe/min
  /** Governor valve position from the pressure regulator (turbine pressure mode); undefined = load control. */
  gvOverride?: number;
}

/** Effective enthalpy drop (to electrical output) at throttle pressure `ph`, kJ/kg. */
/** Steam flow through the valves at position `gv` and throttle pressure `ph`, kg/s. */
export const turbineFlowAt = (gv: number, ph: number) => (gv * TURBINE_VALVE_CAPACITY * Math.max(0, ph)) / TURBINE_REF_PRESSURE;

export const turbineDh = (ph: number) => TURBINE_DH_EFF * Math.pow(Math.max(ph, 0.05) / TURBINE_REF_PRESSURE, 0.2);
const loss = (speed: number) => TURBINE_LOSS_MW * (speed / TURBINE_RATED_RPM) ** 2;

export function trippedTurbine(): TurbineState {
  return {
    latched: false,
    breaker: false,
    speed: 0,
    gv: 0,
    speedRef: 0,
    loadRef: 0,
    integral: 0,
    mech: 0,
    mwe: 0,
    tripCause: '',
    prevLatch: false,
    prevSync: false,
  };
}

/** A synchronised turbine carrying steam flow `w` at header pressure `ph` in steady state. */
export function loadedTurbine(w: number, ph: number): TurbineState {
  const s = trippedTurbine();
  s.latched = true;
  s.breaker = true;
  s.speed = TURBINE_RATED_RPM;
  s.speedRef = TURBINE_RATED_RPM;
  s.gv = (w * TURBINE_REF_PRESSURE) / (TURBINE_VALVE_CAPACITY * ph);
  s.mech = (w * turbineDh(ph)) / 1000;
  s.mwe = s.mech - loss(TURBINE_RATED_RPM);
  s.loadRef = s.mwe;
  s.integral = s.gv - feedForward(s.loadRef, ph);
  return s;
}

/** Governor valve position expected to produce `mwe` at header pressure `ph`. */
function feedForward(mwe: number, ph: number): number {
  const perGv = (TURBINE_VALVE_CAPACITY * (ph / TURBINE_REF_PRESSURE) * turbineDh(ph)) / 1000;
  return perGv > 0 ? (mwe + loss(TURBINE_RATED_RPM)) / perGv : 0;
}

export function tripTurbine(s: TurbineState, cause: string, emit: (e: SimEvent) => void): void {
  if (!s.latched) return;
  s.latched = false;
  s.breaker = false;
  s.gv = 0;
  s.loadRef = 0;
  s.integral = 0;
  s.tripCause = cause;
  emit({ kind: 'message', text: `TURBINE TRIP: ${cause}` });
}

/** Operator commands and governor valve control. Call before the header solve. */
export function controlTurbine(
  s: TurbineState,
  inp: TurbineInputs,
  ph: number,
  tripSignal: string | undefined,
  dt: number,
  emit: (e: SimEvent) => void,
): void {
  if (inp.trip) tripTurbine(s, 'Manual trip', emit);
  if (tripSignal) tripTurbine(s, tripSignal, emit);

  if (inp.latch && !s.prevLatch && !s.latched) {
    if (tripSignal || inp.trip) emit({ kind: 'message', text: `Turbine latch refused: ${tripSignal ?? 'manual trip held'}` });
    else {
      s.latched = true;
      s.tripCause = '';
      s.speedRef = s.speed;
      s.integral = 0;
      emit({ kind: 'message', text: 'Turbine latched' });
    }
  }
  s.prevLatch = inp.latch;

  if (inp.sync && !s.prevSync && s.latched && !s.breaker) {
    if (Math.abs(s.speed - TURBINE_RATED_RPM) <= SYNC_WINDOW_RPM) {
      s.breaker = true;
      s.speed = TURBINE_RATED_RPM;
      s.loadRef = Math.max(s.mwe, SYNC_MIN_LOAD);
      s.integral = s.gv - feedForward(s.loadRef, ph);
      emit({ kind: 'message', text: 'Generator synchronised to the grid' });
    } else {
      emit({ kind: 'message', text: `Synchronising refused: speed must be within ${SYNC_WINDOW_RPM} rpm of ${TURBINE_RATED_RPM}` });
    }
  }
  s.prevSync = inp.sync;

  if (!s.latched) {
    s.gv = 0;
    return;
  }
  if (s.breaker && inp.gvOverride !== undefined) {
    // Pressure mode: the plant pressure regulator sets the valves; track the output so a switch back is bumpless.
    s.gv = Math.max(0, Math.min(1, inp.gvOverride));
    s.loadRef = Math.max(0, s.mwe);
    s.integral = s.gv - feedForward(s.loadRef, ph);
  } else if (s.breaker) {
    // Load control: ramp the reference, feedforward on expected output plus PI trim.
    const target = Math.max(0, inp.loadSetpoint);
    const maxStep = (Math.max(0.1, inp.loadRate) / 60) * dt;
    s.loadRef += Math.max(-maxStep, Math.min(maxStep, target - s.loadRef));
    const err = (s.loadRef - s.mwe) / 1000;
    s.integral += (err / 20) * dt;
    s.integral = Math.max(-0.5, Math.min(0.5, s.integral));
    s.gv = Math.max(0, Math.min(1, feedForward(s.loadRef, ph) + 0.5 * err + s.integral));
  } else {
    // Speed control: ramp the speed reference at the roll rate.
    const target = Math.max(0, Math.min(TURBINE_RATED_RPM, inp.speedTarget));
    const maxStep = (TURBINE_ACCEL_RPM_PER_MIN / 60) * dt;
    s.speedRef += Math.max(-maxStep, Math.min(maxStep, target - s.speedRef));
    const err = (s.speedRef - s.speed) / TURBINE_RATED_RPM;
    // Feedforward for windage and friction at the reference speed.
    const ff = feedForward(loss(s.speedRef) - loss(TURBINE_RATED_RPM), ph);
    s.integral += (err / 10) * dt;
    s.integral = Math.max(-0.2, Math.min(0.2, s.integral));
    s.gv = Math.max(0, Math.min(1, ff + 5 * err + s.integral));
  }
}

/** Shaft and generator response to the turbine steam flow `w`. Call after the header solve. */
export function stepTurbineShaft(s: TurbineState, w: number, ph: number, dt: number, emit: (e: SimEvent) => void, busLoad = 0): void {
  s.mech = (w * turbineDh(ph)) / 1000;
  if (s.breaker) {
    s.speed = TURBINE_RATED_RPM;
    s.mwe = s.mech - loss(s.speed);
    if (s.mwe < -5) {
      s.breaker = false;
      emit({ kind: 'message', text: 'Generator breaker opened: reverse power' });
    }
    return;
  }
  s.mwe = 0;
  const omega = s.speed / TURBINE_RATED_RPM;
  // Off the grid the generator still carries whatever its own bus feeds (`busLoad`, MW).
  const accel = (s.mech - loss(s.speed) - busLoad) / (2 * TURBINE_INERTIA_H * GENERATOR_MVA * Math.max(omega, 0.05));
  s.speed = Math.max(0, s.speed + accel * TURBINE_RATED_RPM * dt);
  if (s.speed > TURBINE_OVERSPEED_RPM) tripTurbine(s, 'Overspeed', emit);
}
