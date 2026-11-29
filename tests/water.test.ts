import { describe, expect, it } from 'vitest';
import { cpL, hL, psat, rhoL, satP, saturatedContents, solveTwoPhase, tFromHL, tsat } from '../src/sim/water/water';

describe('water properties', () => {
  it('matches IAPWS-97 reference points', () => {
    expect(tsat(15.51)).toBeCloseTo(344.84, 1);
    expect(tsat(7.6)).toBeCloseTo(291.45, 1);
    expect(tsat(0.101325)).toBeCloseTo(100, 0);
    expect(1 / satP(15.51).vf).toBeCloseTo(594.2, 0);
    expect(1 / satP(15.51).vg).toBeCloseTo(102.0, 0);
    expect(rhoL(300)).toBeCloseTo(726.5, 0);
    expect(cpL(300)).toBeGreaterThan(5.3);
    expect(cpL(300)).toBeLessThan(5.6);
  });

  it('psat inverts tsat and tFromHL inverts hL', () => {
    for (const p of [0.02, 0.5, 2.8, 7.6, 15.5, 17]) expect(psat(tsat(p)) / p).toBeCloseTo(1, 3);
    for (const t of [20, 60, 150, 291.7, 307, 330]) expect(tFromHL(hL(t))).toBeCloseTo(t, 6);
  });

  it.each([
    [15.51, 0.55],
    [15.51, 0.25],
    [2.8, 0.25],
    [7.0, 0.9],
    [0.5, 0.1],
  ])('two-phase solve recovers %f MPa at liquid fraction %f', (p, lf) => {
    const { m, u } = saturatedContents(p, lf, 45);
    const s = solveTwoPhase(m, u, 45, 10);
    expect(s.p / p).toBeCloseTo(1, 4);
    expect(s.liquidFrac).toBeCloseTo(lf, 4);
  });

  it('compression (insurge of saturated water) raises pressure; adding heat raises pressure', () => {
    const vol = 45;
    const base = saturatedContents(15.51, 0.5, vol);
    const s = satP(15.51);
    const insurge = solveTwoPhase(base.m + 500, base.u + 500 * s.uf, vol, 15.5);
    expect(insurge.p).toBeGreaterThan(15.51);
    expect(insurge.liquidFrac).toBeGreaterThan(0.5);
    const heated = solveTwoPhase(base.m, base.u + 50_000, vol, 15.5); // 50 MJ
    expect(heated.p).toBeGreaterThan(15.51);
    // Cold spray: mass at low enthalpy lowers pressure.
    const spray = solveTwoPhase(base.m + 200, base.u + 200 * 1290, vol, 15.5);
    expect(spray.p).toBeLessThan(15.51);
  });

  it('a water-solid volume reports high pressure instead of failing', () => {
    const s = satP(15.51);
    const m = (45 / s.vf) * 1.002;
    const r = solveTwoPhase(m, m * s.uf, 45, 15.5);
    expect(r.liquidFrac).toBe(1);
    expect(r.p).toBeGreaterThan(17);
  });
});
