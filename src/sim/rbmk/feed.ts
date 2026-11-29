/**
 * Feedwater: the main feed pumps (lumped) supply each loop's drums through a
 * regulating valve; with them off, the emergency feed pumps supply a tenth
 * as much. Each loop's valve is set by a three-element controller (steam
 * flow, feed flow, drum level) in automatic, or by hand.
 */
import { EFW_AUTO_LEVEL, EFW_CAPACITY, FW_KP, FW_TI, FW_VALVE_CAPACITY } from '../params';

export const FW_MANUAL = 0;
export const FW_AUTO = 1;
export const EFW_OFF = 0;
export const EFW_AUTO_MODE = 1;
export const EFW_ON = 2;
export const EFW_MODE_OPTIONS = [
  { value: EFW_OFF, label: 'Off' },
  { value: EFW_AUTO_MODE, label: 'Auto' },
  { value: EFW_ON, label: 'Run' },
];

/** Feed valve and flow lag, s. */
const FEED_TAU = 2;

export interface FeedState {
  valve: [number, number];
  integral: [number, number];
  flow: [number, number];
  efw: boolean;
}

export interface FeedInputs {
  mfp: boolean;
  efwMode: number;
  loops: { mode: number; setpoint: number; manual: number; level: number; steam: number }[];
}

/** Feed capacity per loop at full valve opening, kg/s. */
export const feedCapacity = (s: FeedState, mfp: boolean) => (mfp ? FW_VALVE_CAPACITY : s.efw ? EFW_CAPACITY : 0);

export function stepFeed(s: FeedState, inp: FeedInputs, dt: number): [number, number] {
  const lowLevel = inp.loops.some((l) => l.level < EFW_AUTO_LEVEL);
  s.efw = inp.efwMode === EFW_ON || (inp.efwMode === EFW_AUTO_MODE && (!inp.mfp || lowLevel));
  const cap = feedCapacity(s, inp.mfp);
  const lag = 1 - Math.exp(-dt / FEED_TAU);
  inp.loops.forEach((l, i) => {
    const err = l.setpoint - l.level;
    if (l.mode === FW_AUTO && cap > 0) {
      const demand = l.steam + FW_KP * err + s.integral[i]!;
      if ((demand > 0 && demand < cap) || (demand <= 0 && err > 0) || (demand >= cap && err < 0)) s.integral[i]! += ((FW_KP * err) / FW_TI) * dt;
      s.valve[i] = Math.min(1, Math.max(0, demand / cap));
    } else {
      s.valve[i] = Math.min(1, Math.max(0, l.manual));
      // Track so a switch to automatic is bumpless.
      s.integral[i] = s.valve[i]! * cap - l.steam - FW_KP * err;
    }
    s.flow[i]! += (s.valve[i]! * cap - s.flow[i]!) * lag;
  });
  return [s.flow[0], s.flow[1]];
}
