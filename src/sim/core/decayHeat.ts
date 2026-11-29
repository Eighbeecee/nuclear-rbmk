/**
 * Decay heat as a set of exponential groups fed by fission power:
 *   dDₖ/dt = λₖ (aₖ·P_fission − Dₖ)
 * At equilibrium Σ Dₖ = Σ aₖ · P_fission (about 6 %). After shutdown it decays along
 * the Way–Wigner fit.
 */
import { DECAY_HEAT_AMPLITUDE, DECAY_HEAT_LAMBDA } from '../params';

export type DecayHeatState = number[];

export function equilibriumDecayHeat(fissionPower: number): DecayHeatState {
  return DECAY_HEAT_AMPLITUDE.map((a) => a * fissionPower);
}

/** Decay heat `seconds` after shutdown from long operation at `fissionPower`. */
export function decayHeatAfterShutdown(fissionPower: number, seconds: number): DecayHeatState {
  return DECAY_HEAT_AMPLITUDE.map((a, k) => a * fissionPower * Math.exp(-DECAY_HEAT_LAMBDA[k]! * seconds));
}

export function stepDecayHeat(d: DecayHeatState, fissionPower: number, dt: number): void {
  for (let k = 0; k < d.length; k++) {
    const target = DECAY_HEAT_AMPLITUDE[k]! * fissionPower;
    d[k] = target + (d[k]! - target) * Math.exp(-DECAY_HEAT_LAMBDA[k]! * dt);
  }
}

export function totalDecayHeat(d: DecayHeatState): number {
  let s = 0;
  for (const v of d) s += v;
  return s;
}
