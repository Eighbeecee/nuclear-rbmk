import { describe, expect, it } from 'vitest';
import {
  inhourOmega,
  kineticsEquilibrium,
  sourceEquilibriumReactivity,
  stepKinetics,
} from '../src/sim/core/kinetics';
import { BETA_EFF, KINETICS_SUBSTEP, LAMBDA_PROMPT } from '../src/sim/params';

function run(rhoPcm: number, seconds: number, source = 0, n0 = 1) {
  const st = kineticsEquilibrium(n0);
  const samples: { t: number; n: number }[] = [];
  const dt = 0.05;
  for (let k = 1; k <= Math.round(seconds / dt); k++) {
    stepKinetics(st, rhoPcm * 1e-5, source, dt, KINETICS_SUBSTEP);
    samples.push({ t: k * dt, n: st.n });
  }
  return { st, at: (t: number) => samples[Math.round(t / dt) - 1]!.n };
}

describe('point kinetics', () => {
  it('holds an exactly critical equilibrium', () => {
    expect(run(0, 100).st.n).toBeCloseTo(1, 9);
  });

  it('shows the prompt jump for a step insertion', () => {
    const rho = 100e-5;
    const r = run(100, 0.6);
    // Prompt jump approximation n+/n- = β/(β−ρ), complete after a few Λ/(β−ρ) (about 0.2 s
    // in a graphite core); delayed growth by then is a few percent.
    expect(r.at(0.6)).toBeCloseTo(BETA_EFF / (BETA_EFF - rho), 1);
  });

  it.each([50, 100, 300])('matches the inhour stable period for +%i pcm', (pcm) => {
    const r = run(pcm, 300);
    const omega = Math.log(r.at(300) / r.at(200)) / 100;
    expect(omega / inhourOmega(pcm * 1e-5)).toBeGreaterThan(0.99);
    expect(omega / inhourOmega(pcm * 1e-5)).toBeLessThan(1.01);
  });

  it('approaches the −80 s limiting period after a large negative insertion', () => {
    const r = run(-5000, 400);
    const period = 100 / Math.log(r.at(400) / r.at(300));
    expect(period).toBeLessThan(-75);
    expect(period).toBeGreaterThan(-95);
    expect(period / (1 / inhourOmega(-5000e-5))).toBeCloseTo(1, 1);
  });

  it('settles at the source-multiplied level when subcritical', () => {
    const S = 2.5e-6;
    const rho = -1000e-5;
    const nEq = (S * LAMBDA_PROMPT) / -rho;
    const r = run(-1000, 2000, S, nEq * 3);
    expect(r.st.n / nEq).toBeCloseTo(1, 3);
    expect(sourceEquilibriumReactivity(nEq, S)).toBeCloseTo(rho, 12);
  });

  it('stays stable and non-negative for prompt-critical and deep negative steps', () => {
    expect(run(-20000, 10).st.n).toBeGreaterThanOrEqual(0);
    const fast = run(800, 0.5).st.n; // above prompt critical (β = 650 pcm)
    expect(Number.isFinite(fast)).toBe(true);
    expect(fast).toBeGreaterThan(10);
  });
});
