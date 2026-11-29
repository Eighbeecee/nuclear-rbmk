/**
 * Point reactor kinetics with six delayed-neutron groups and an external source:
 *
 *   dn/dt  = (ρ − β)/Λ · n + Σ λᵢCᵢ + S
 *   dCᵢ/dt = βᵢ/Λ · n − λᵢCᵢ
 *
 * The system is stiff (β/Λ ≈ 325 /s), so each sub-step uses implicit Euler,
 * which can be solved in closed form for constant ρ over the sub-step.
 */
import { BETA_EFF, BETA_I, DELAYED_LAMBDA, LAMBDA_PROMPT } from '../params';

export interface KineticsState {
  /** Neutron population, 1 = 100 % rated fission power. */
  n: number;
  /** Delayed-neutron precursor concentrations (same normalisation). */
  c: number[];
}

export interface KineticsParams {
  beta: number;
  betaI: readonly number[];
  lambdaI: readonly number[];
  /** Prompt generation time, s. */
  genTime: number;
}

export const DEFAULT_KINETICS: KineticsParams = {
  beta: BETA_EFF,
  betaI: BETA_I,
  lambdaI: DELAYED_LAMBDA,
  genTime: LAMBDA_PROMPT,
};

/**
 * Steady state at a population `n`, with reactivity ρ = −SΛ/n (exactly
 * critical when the source is zero).
 */
export function kineticsEquilibrium(n: number, p: KineticsParams = DEFAULT_KINETICS): KineticsState {
  return { n, c: p.betaI.map((b, i) => (b * n) / (p.genTime * p.lambdaI[i]!)) };
}

/** Reactivity (Δk/k) at which a source `s` holds a steady population `n`. */
export function sourceEquilibriumReactivity(n: number, s: number, p: KineticsParams = DEFAULT_KINETICS): number {
  return n > 0 ? (-s * p.genTime) / n : 0;
}

/**
 * Advance kinetics by `dt`, using `substep`-sized implicit Euler sub-steps.
 * `rho` is in Δk/k and `source` in n/s.
 */
export function stepKinetics(
  st: KineticsState,
  rho: number,
  source: number,
  dt: number,
  substep: number,
  p: KineticsParams = DEFAULT_KINETICS,
): void {
  const steps = Math.max(1, Math.ceil(dt / substep - 1e-9));
  const h = dt / steps;
  const L = p.genTime;
  const groups = p.betaI.length;
  // Coefficients that don't change across sub-steps.
  let promptFeed = 0; // Σ h λᵢ βᵢ / (Λ(1 + hλᵢ))
  const denomI: number[] = new Array(groups);
  for (let i = 0; i < groups; i++) {
    const lam = p.lambdaI[i]!;
    denomI[i] = 1 + h * lam;
    promptFeed += (h * lam * p.betaI[i]!) / (L * denomI[i]!);
  }
  const diag = 1 - (h * (rho - p.beta)) / L - h * promptFeed;

  for (let k = 0; k < steps; k++) {
    let delayed = 0;
    for (let i = 0; i < groups; i++) delayed += (p.lambdaI[i]! * st.c[i]!) / denomI[i]!;
    const nNew = (st.n + h * delayed + h * source) / diag;
    for (let i = 0; i < groups; i++) {
      st.c[i] = (st.c[i]! + (h * p.betaI[i]! * nNew) / L) / denomI[i]!;
    }
    st.n = Math.max(nNew, 0);
  }
}

/**
 * Inhour equation: the stable inverse period ω (1/s) for a constant reactivity
 * ρ (Δk/k), found by bisection. Used by tests and the period display.
 */
export function inhourOmega(rho: number, p: KineticsParams = DEFAULT_KINETICS): number {
  const f = (w: number) => {
    let s = w * p.genTime;
    for (let i = 0; i < p.betaI.length; i++) s += (p.betaI[i]! * w) / (w + p.lambdaI[i]!);
    return s - rho;
  };
  if (rho === 0) return 0;
  // f is increasing in ω for ω > −λ_min. Bracket the root on the relevant branch.
  let lo: number;
  let hi: number;
  if (rho > 0) {
    lo = 0;
    hi = 1;
    while (f(hi) < 0) hi *= 2;
  } else {
    hi = 0;
    lo = -Math.min(...p.lambdaI) * (1 - 1e-12);
  }
  for (let k = 0; k < 200; k++) {
    const mid = 0.5 * (lo + hi);
    if (f(mid) > 0) hi = mid;
    else lo = mid;
  }
  return 0.5 * (lo + hi);
}
