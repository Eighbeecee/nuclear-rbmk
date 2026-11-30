/**
 * Balance: the plan's key numbers (PLAN.md section 8 and the reactivity table
 * in 2.2), for both cores, so tuning elsewhere cannot drift them unnoticed.
 */
import { describe, expect, it } from 'vitest';
import type { TagValues } from '../src/engine/types';
import { AXIAL_NODES, CHANNEL_PRESSURE, type CoreDesign, DESIGNS, ZONES } from '../src/sim/params';
import { baseKinf, buildCore, crossSections, reactivityBreakdown } from '../src/sim/rbmk/core';
import { plantInit } from '../src/sim/rbmk/init';
import { solveShape } from '../src/sim/rbmk/nodal';
import { readPlant } from '../src/sim/rbmk/read';

const BETA = 0.0048;
const tags = (d: CoreDesign) => {
  const t: TagValues = {};
  readPlant(plantInit('power-100', d).state, t);
  return (id: string) => Number(t[id]);
};

describe('key numbers at full power', () => {
  it.each(['upgrade', '1986'] as const)('%s core: heat balance, flows and temperatures', (d) => {
    const t = tags(d);
    expect(t('NI.POWER.MW')).toBeCloseTo(3200, 0);
    expect(t('GEN.MWE')).toBeGreaterThan(940);
    expect(t('GEN.MWE')).toBeLessThan(1000);
    expect(t('DRUM.1.PRESS')).toBeCloseTo(6.9, 1);
    expect(t('LOOP.1.INLET')).toBeGreaterThan(265);
    expect(t('LOOP.1.INLET')).toBeLessThan(275);
    expect(t('LOOP.1.QUALITY')).toBeGreaterThan(12);
    expect(t('LOOP.1.QUALITY')).toBeLessThan(16);
    const flow = t('LOOP.1.FLOW') + t('LOOP.2.FLOW');
    expect(flow).toBeGreaterThan(10_000);
    expect(flow).toBeLessThan(13_000);
    const steam = t('STEAM.1.FLOW') + t('STEAM.2.FLOW');
    expect(steam).toBeGreaterThan(1450);
    expect(steam).toBeLessThan(1650);
    expect(t('CORE.GRAPHITE.AVG')).toBeGreaterThan(500);
    expect(t('CORE.GRAPHITE.AVG')).toBeLessThan(700);
    expect(t('CORE.FUEL.MAX')).toBeLessThan(2400);
  });

  it('margin: about 50 rods (upgrade, limit 30) and 40 (1986, limit 15)', () => {
    expect(tags('upgrade')('ROD.ORM')).toBeGreaterThan(45);
    expect(tags('upgrade')('ROD.ORM')).toBeLessThan(55);
    expect(tags('1986')('ROD.ORM')).toBeGreaterThan(35);
    expect(tags('1986')('ROD.ORM')).toBeLessThan(45);
    expect(DESIGNS.upgrade.ormLimit).toBe(30);
    expect(DESIGNS['1986'].ormLimit).toBe(15);
  });

  it('scram: about 12 s (upgrade) and 18 s (1986) for the full 7 m', () => {
    expect(7 / DESIGNS.upgrade.scramSpeed).toBeCloseTo(12, 0);
    expect(7 / DESIGNS['1986'].scramSpeed).toBeCloseTo(18, -0.5);
  });
});

describe('reactivity effects', () => {
  const fullVoiding = (d: CoreDesign) => {
    const c = plantInit('power-100', d).state.core;
    const xs = { sa: new Float64Array(AXIAL_NODES * ZONES), nf: new Float64Array(AXIAL_NODES * ZONES) };
    const rho = () => {
      crossSections(c, baseKinf(d), xs);
      return 1 - solveShape(xs.sa, xs.nf, c.shape, 1e-10).lambda;
    };
    const r0 = rho();
    c.void.fill(1);
    return (rho() - r0) / BETA;
  };

  it('full voiding: under 1 β in the upgraded core, several β in the 1986 core', () => {
    expect(fullVoiding('upgrade')).toBeGreaterThan(0);
    expect(fullVoiding('upgrade')).toBeLessThan(1);
    expect(fullVoiding('1986')).toBeGreaterThan(2.5);
  });

  it('fast power coefficient: negative everywhere (upgrade); positive at low power, negative at full (1986)', () => {
    const fast = (d: CoreDesign, p: number) => {
      const b = reactivityBreakdown(buildCore(d, { power: p, pressure: CHANNEL_PRESSURE, poisons: 'equilibrium' }, 0));
      return b.doppler + b.void + b.coolant;
    };
    const coeff = (d: CoreDesign, a: number, b: number) => (fast(d, b) - fast(d, a)) / ((b - a) * 100);
    for (const [a, b] of [[0.05, 0.1], [0.2, 0.4], [0.6, 0.8], [0.8, 1]] as const) expect(coeff('upgrade', a, b)).toBeLessThan(-2);
    expect(coeff('1986', 0.05, 0.1)).toBeGreaterThan(0.5);
    expect(coeff('1986', 0.2, 0.4)).toBeGreaterThan(0.5);
    expect(coeff('1986', 0.8, 1)).toBeLessThan(0);
  });
});
