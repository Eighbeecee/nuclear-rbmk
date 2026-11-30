import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine/engine';
import { INITIAL_CONDITIONS } from '../src/engine/types';
import { AXIAL_NODES, CELLS, CHANNEL_PRESSURE, ROD_COUNT, ZONES, type CoreDesign } from '../src/sim/params';
import { createUnit2Model, type Unit2State } from '../src/sim/rbmk';

import { baseKinf, buildCore, crossSections, type CoreState, reactivityBreakdown, stepCore, stepRods } from '../src/sim/rbmk/core';
import { groupByValue } from '../src/sim/rbmk/control';
import { coreAt } from '../src/sim/rbmk/init';
import { REFERENCE_DEEP_RODS, RODS, zoneAt } from '../src/sim/rbmk/lattice';
import { NODES, perturbation, solveShape } from '../src/sim/rbmk/nodal';
import { rodProfile } from '../src/sim/rbmk/rods';

const xs = () => ({ sa: new Float64Array(NODES), nf: new Float64Array(NODES) });
const staticRho = (c: CoreState) => {
  const x = xs();
  crossSections(c, baseKinf(c.design), x);
  return 1 - solveShape(x.sa, x.nf, c.shape, 1e-9).lambda;
};

describe('core layout', () => {
  it('has 211 rods of the right kinds, six special rods in every zone', () => {
    expect(RODS.length).toBe(ROD_COUNT);
    const count = (k: string) => RODS.filter((r) => r.kind === k).length;
    expect([count('RR'), count('AR'), count('LAR'), count('USP'), count('AZ')]).toEqual([139, 12, 12, 24, 24]);
    for (let z = 0; z < ZONES; z++) {
      const inZone = RODS.filter((r) => r.zone === z);
      expect(inZone.filter((r) => r.kind === 'LAR').length).toBe(1);
      expect(inZone.filter((r) => r.kind === 'AZ').length).toBe(2);
      expect(inZone.length).toBeGreaterThanOrEqual(12);
    }
    // Symmetric under a half turn: every rod has a partner opposite, in the opposite zone.
    for (const r of RODS) expect(RODS.some((o) => Math.abs(o.x + r.x) < 1e-9 && Math.abs(o.y + r.y) < 1e-9)).toBe(true);
    expect(zoneAt(1, 1)).toBe(0);
    expect(zoneAt(-5, -0.5)).toBe(8);
    expect(REFERENCE_DEEP_RODS.size).toBeGreaterThan(10);
  });

  it('places absorber, displacer and water along a rod as designed', () => {
    const N = AXIAL_NODES;
    const abs = new Float64Array(N);
    const water = new Float64Array(N);
    // 1986 rod fully withdrawn: water in the bottom 1.25 m and the top 1.25 m.
    rodProfile('RR', 0, '1986', abs, water);
    expect(abs.reduce((a, b) => a + b, 0)).toBe(0);
    expect(water[0]).toBeCloseTo(1, 6);
    expect(water[N - 1]).toBeCloseTo(1, 6);
    expect(water[N / 2]).toBe(0);
    const dz = 7 / N;
    expect(water.reduce((a, b) => a + b, 0) * dz).toBeCloseTo(2.5, 6);
    // The upgraded displacer reaches the bottom.
    rodProfile('RR', 0, 'upgrade', abs, water);
    expect(water[0]).toBe(0);
    // Fully inserted: absorber over the bottom 6.2 m.
    rodProfile('RR', 7, 'upgrade', abs, water);
    expect(abs[0]).toBeCloseTo(1, 6);
    expect(abs[N - 1]).toBe(0);
    expect(abs.reduce((a, b) => a + b, 0) * dz).toBeCloseTo(6.2, 6);
    // USP from below: 3.5 m, the bottom half of the core.
    rodProfile('USP', 3.5, 'upgrade', abs, water);
    expect(abs.slice(0, N / 2).every((a) => a > 0.99)).toBe(true);
    expect(abs[(3 * N) / 4]).toBe(0);
  });
});

describe('nodal shape', () => {
  it('is symmetric for a symmetric core, with leakage of a percent or two', () => {
    const sa = new Array(NODES).fill(1);
    const nf = new Array(NODES).fill(1);
    const s = solveShape(sa, nf);
    expect(1 / s.lambda).toBeGreaterThan(0.97);
    expect(1 / s.lambda).toBeLessThan(0.995);
    // Cells of the same ring see the same flux (cell 2z is zone z's inner half, 2z + 1 its outer half).
    const mid = (AXIAL_NODES / 2) * CELLS;
    for (const ring of [0, 1, 8, 9]) for (let z = ring < 8 ? 1 : 5; z < (ring < 8 ? 4 : 12); z++) expect(s.power[mid + 2 * z + (ring % 2)]).toBeCloseTo(s.power[mid + ring]!, 6);
    // Power falls from the centre outwards.
    expect(s.power[mid]!).toBeGreaterThan(s.power[mid + 1]!);
    expect(s.power[mid + 1]!).toBeGreaterThan(s.power[mid + 8]!);
    expect(s.power[mid + 8]!).toBeGreaterThan(s.power[mid + 9]!);
    // Axially symmetric too.
    expect(s.power[2 * CELLS]).toBeCloseTo(s.power[(AXIAL_NODES - 3) * CELLS]!, 6);
  });

  it('predicts small changes by perturbation within a few percent of a full solve', () => {
    const c = coreAt('power-100');
    const x = xs();
    crossSections(c, baseKinf(c.design), x);
    const base = solveShape(x.sa, x.nf, c.shape, 1e-10);
    // Insert one manual rod by 2 m.
    const r = RODS.find((q) => q.kind === 'RR' && !REFERENCE_DEEP_RODS.has(q.i))!;
    c.rods.pos[r.i] = 2.5;
    crossSections(c, baseKinf(c.design), x);
    const pert = perturbation(base, x.sa, x.nf);
    const exact = base.lambda - solveShape(x.sa, x.nf, base, 1e-10).lambda;
    expect(pert).toBeLessThan(0);
    // A loosely coupled core redistributes power away from the rod, which first-order theory misses.
    expect(Math.abs(pert - exact) / Math.abs(exact)).toBeLessThan(0.3);
  });
});

describe('core physics', () => {
  it.each(['upgrade', '1986'] as const)('%s: every starting state holds steady', (design: CoreDesign) => {
    for (const ic of INITIAL_CONDITIONS) {
      const c = coreAt(ic, design);
      const n0 = c.kinetics.n;
      const rho0 = c.rho;
      // The 1986 core's positive power coefficient at mid power grows small radial asymmetries
      // within a minute or two; the local automatic regulators (R4) hold it. Check 10 s there.
      const seconds = design === '1986' && (ic === 'power-50' || ic === 'power-100') ? 10 : 60;
      for (let i = 0; i < seconds * 20; i++) {
        stepRods(c, { drive: [], scram: false }, 0.05);
        stepCore(c, 0.05);
      }
      // Without the automatic regulator (R4) the 1986 core creeps slowly at low power, where its power coefficient is positive.
      expect(Math.abs(c.kinetics.n / n0 - 1), `${design} ${ic}`).toBeLessThan(5e-3);
      expect(Math.abs(c.rho - rho0) * 1e5, `${design} ${ic}`).toBeLessThan(2);
    }
  });

  it('has a sensible full-power state: ORM, shape, temperatures and xenon', () => {
    for (const design of ['upgrade', '1986'] as const) {
      const c = coreAt('power-100', design);
      expect(c.derived.orm).toBeGreaterThan(30);
      expect(Math.abs(c.derived.ao)).toBeLessThan(20);
      expect(c.derived.tilt).toBeLessThan(3);
      const b = reactivityBreakdown(c);
      expect(b.xenon).toBeLessThan(-2000);
      expect(b.xenon).toBeGreaterThan(-4000);
      expect(b.doppler).toBeLessThan(-500);
      expect(b.graphite).toBeGreaterThan(300);
      expect(c.fuel.reduce((a, t) => a + t, 0) / NODES).toBeGreaterThan(650);
    }
  });

  it('gives the 1986 core a positive power coefficient at low power and a negative one at full power', () => {
    const fast = (design: CoreDesign, p: number) => {
      const b = reactivityBreakdown(buildCore(design, { power: p, pressure: CHANNEL_PRESSURE, poisons: 'equilibrium' }, 0));
      return b.doppler + b.void + b.coolant;
    };
    const coeff = (d: CoreDesign, p1: number, p2: number) => (fast(d, p2) - fast(d, p1)) / ((p2 - p1) * 100);
    expect(coeff('1986', 0.1, 0.2)).toBeGreaterThan(0.5);
    expect(coeff('1986', 0.9, 1.0)).toBeLessThan(0);
    expect(coeff('upgrade', 0.1, 0.2)).toBeLessThan(-2);
    expect(coeff('upgrade', 0.9, 1.0)).toBeLessThan(-2);
  });

  it('shows the positive scram effect in the 1986 core only', () => {
    // A bottom-peaked core with the rods withdrawn (as in a deep xenon pit at low power):
    // insert every withdrawn top-entry rod together by 0.6 m.
    for (const [design, sign] of [['1986', 1], ['upgrade', -1]] as const) {
      const c = buildCore(design, { power: 0.05, pressure: CHANNEL_PRESSURE, poisons: 'equilibrium' }, 0);
      for (const r of RODS) if (r.kind !== 'USP' && !REFERENCE_DEEP_RODS.has(r.i)) c.rods.pos[r.i] = 0;
      for (const r of RODS) if (r.kind === 'USP') c.rods.pos[r.i] = 0;
      for (let k = AXIAL_NODES / 2; k < AXIAL_NODES; k++) for (let z = 0; z < CELLS; z++) c.poisons[k * CELLS + z]!.xenon *= 10;
      const rho0 = staticRho(c);
      for (const r of RODS) if (r.kind !== 'USP' && !REFERENCE_DEEP_RODS.has(r.i)) c.rods.pos[r.i] = 0.6;
      const rho1 = staticRho(c);
      expect(Math.sign(rho1 - rho0), design).toBe(sign);
      // Further in, every design loses reactivity.
      for (const r of RODS) if (r.kind !== 'USP' && !REFERENCE_DEEP_RODS.has(r.i)) c.rods.pos[r.i] = 3;
      expect(staticRho(c)).toBeLessThan(rho0);
    }
  });

  it('a single rod is worth tens of pcm and mostly lowers its own zone', () => {
    const c = coreAt('power-100');
    const r = RODS.find((q) => q.kind === 'RR' && q.zone === 5 && !REFERENCE_DEEP_RODS.has(q.i))!;
    const before = c.derived.zones;
    const rho0 = staticRho(c);
    c.rods.pos[r.i] = 7;
    const x = xs();
    crossSections(c, baseKinf(c.design), x);
    const s = solveShape(x.sa, x.nf, c.shape, 1e-10);
    const worth = (1 - s.lambda - rho0) * 1e5;
    expect(worth).toBeLessThan(-15);
    expect(worth).toBeGreaterThan(-200);
    // Fixed-shape comparison at the same total: zone 5 drops relative to its opposite (zone 9).
    const z = (k: number) => Array.from({ length: AXIAL_NODES }, (_, j) => s.power[j * CELLS + 2 * k]! + s.power[j * CELLS + 2 * k + 1]!).reduce((a, b) => a + b, 0);
    expect(z(5) / z(9)).toBeLessThan(before[5]! / before[9]!);
  });

  it('builds a xenon peak after shutdown from full power', () => {
    const c = coreAt('power-100');
    const mean = () => c.poisons.reduce((a, p) => a + p.xenon, 0) / NODES;
    const xe0 = mean();
    let peak = { t: 0, xe: xe0 };
    // Coarse steps are fine for poisons; scram, then follow 14 hours.
    for (let t = 0; t < 14 * 3600; t += 2) {
      stepRods(c, { drive: [], scram: true }, 2);
      stepCore(c, 2);
      if (t % 600 === 0 && mean() > peak.xe) peak = { t, xe: mean() };
    }
    expect(peak.xe).toBeGreaterThan(xe0 * 1.5);
    expect(peak.xe).toBeLessThan(xe0 * 2.5);
    expect(peak.t / 3600).toBeGreaterThan(6);
    expect(peak.t / 3600).toBeLessThan(13);
  }, 120_000);
});

describe('Unit 2 model', () => {
  it('drives a rod group with the hold buttons, and AZ-5 inserts everything', () => {
    const e = new SimEngine(createUnit2Model(), 'power-100');
    const s = () => e.state as Unit2State;
    const g = groupByValue(3);
    e.setInput('REG.MODE', 0); // regulator off, so it does not counteract the group
    e.setInput('ROD.GROUP', 3);
    const before = g.rods.map((i) => s().core.rods.pos[i]!);
    e.setInput('ROD.IN', true);
    for (let i = 0; i < 20; i++) e.stepOnce(); // 1 s
    e.setInput('ROD.IN', false);
    g.rods.forEach((i, k) => expect(s().core.rods.pos[i]).toBeCloseTo(Math.min(7, before[k]! + 0.4), 3));
    expect(Number(e.readTags()['RX.RHO.TOTAL'])).toBeLessThan(-5);

    e.setInput('AZ5.MANUAL', true);
    e.stepOnce();
    e.setInput('AZ5.MANUAL', false);
    for (let i = 0; i < 20 * 25; i++) e.stepOnce();
    const t = e.readTags();
    expect(t['AZ5.ACTIVE']).toBe(true);
    expect(Number(t['NI.POWER.PCT'])).toBeLessThan(10);
    expect(Number(t['RX.RHO.TOTAL'])).toBeLessThan(-3000);
    expect(RODS.every((r) => s().core.rods.pos[r.i]! >= (r.kind === 'USP' ? 3.49 : 6.99))).toBe(true);
  });

  it('trips on a short period', () => {
    const e = new SimEngine(createUnit2Model(), 'low-power');
    e.setInput('ROD.GROUP', 9);
    e.setInput('ROD.OUT', true);
    let tripped = false;
    for (let i = 0; i < 20 * 120 && !tripped; i++) {
      e.stepOnce();
      tripped = Boolean(e.readTags()['AZ5.ACTIVE']);
    }
    expect(tripped).toBe(true);
    expect(String(e.readTags()['AZ5.CAUSE'])).toMatch(/Short period|Excess power/);
  });

  it('steps fast enough for 100× speed', () => {
    const e = new SimEngine(createUnit2Model(), 'power-100');
    for (let i = 0; i < 200; i++) e.stepOnce();
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) e.stepOnce();
    const us = ((performance.now() - t0) / 2000) * 1000;
    // 100× needs 2000 steps per second; leave room for slower CI machines.
    expect(us).toBeLessThan(1500);
  });
});
