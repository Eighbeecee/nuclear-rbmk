/**
 * Fission-product poisons, normalised so fission rate F = 1 at 100 % power:
 *
 *   dI/dt  = γ_I F − λ_I I
 *   dXe/dt = γ_Xe F + λ_I I − λ_Xe Xe − σφ₁₀₀ F Xe
 *   dPm/dt = γ_Pm F − λ_Pm Pm
 *   dSm/dt = λ_Pm Pm − σφ₁₀₀ F Sm
 *
 * Reactivity is taken as linear in concentration, scaled to the equilibrium
 * worth at full power.
 */
import {
  GAMMA_I,
  GAMMA_PM,
  GAMMA_XE,
  LAMBDA_I,
  LAMBDA_PM,
  LAMBDA_XE,
  SAMARIUM_EQ_PCM,
  SM_BURNOUT_100,
  XE_BURNOUT_100,
  XENON_EQ100_PCM,
} from '../params';

export interface PoisonState {
  iodine: number;
  xenon: number;
  promethium: number;
  samarium: number;
}

export function equilibriumXenon(power: number): number {
  return ((GAMMA_I + GAMMA_XE) * power) / (LAMBDA_XE + XE_BURNOUT_100 * power);
}
const XE_EQ_100 = equilibriumXenon(1);
/** Samarium equilibrium is independent of power level during operation. */
const SM_EQ = GAMMA_PM / SM_BURNOUT_100;

/** Equilibrium poisons for sustained operation at `power` (fraction of rated). */
export function equilibriumPoisons(power: number): PoisonState {
  if (power <= 0) return shutdownPoisons();
  return {
    iodine: (GAMMA_I * power) / LAMBDA_I,
    xenon: equilibriumXenon(power),
    promethium: (GAMMA_PM * power) / LAMBDA_PM,
    samarium: SM_EQ,
  };
}

/**
 * Poisons long after shutdown from full power: no iodine or xenon, and all
 * promethium decayed into samarium.
 */
export function shutdownPoisons(): PoisonState {
  return { iodine: 0, xenon: 0, promethium: 0, samarium: SM_EQ + GAMMA_PM / LAMBDA_PM };
}

/**
 * Advance poisons by `dt` at fission rate `F`, using exact exponential updates
 * per equation (with F held constant), so large steps stay stable.
 */
export function stepPoisons(p: PoisonState, fission: number, dt: number): void {
  const F = Math.max(0, fission);
  const i0 = p.iodine;
  const iInf = (GAMMA_I * F) / LAMBDA_I;
  p.iodine = iInf + (i0 - iInf) * Math.exp(-LAMBDA_I * dt);
  // Xenon source uses the step-average iodine.
  const iAvg = iInf + ((i0 - iInf) * (1 - Math.exp(-LAMBDA_I * dt))) / (LAMBDA_I * dt);
  const xeRemoval = LAMBDA_XE + XE_BURNOUT_100 * F;
  const xeInf = (GAMMA_XE * F + LAMBDA_I * iAvg) / xeRemoval;
  p.xenon = xeInf + (p.xenon - xeInf) * Math.exp(-xeRemoval * dt);

  const pm0 = p.promethium;
  const pmInf = (GAMMA_PM * F) / LAMBDA_PM;
  p.promethium = pmInf + (pm0 - pmInf) * Math.exp(-LAMBDA_PM * dt);
  const pmAvg = pmInf + ((pm0 - pmInf) * (1 - Math.exp(-LAMBDA_PM * dt))) / (LAMBDA_PM * dt);
  const smRemoval = SM_BURNOUT_100 * F;
  const smSource = LAMBDA_PM * pmAvg;
  p.samarium = smRemoval > 0
    ? smSource / smRemoval + (p.samarium - smSource / smRemoval) * Math.exp(-smRemoval * dt)
    : p.samarium + smSource * dt;
}

export function xenonReactivity(p: PoisonState): number {
  return (-XENON_EQ100_PCM * p.xenon) / XE_EQ_100;
}

export function samariumReactivity(p: PoisonState): number {
  return (-SAMARIUM_EQ_PCM * p.samarium) / SM_EQ;
}
