import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine/engine';
import { createUnit2Model, type Unit2State } from '../src/sim/rbmk';
import { GRID_PROFILES, gridViolations } from '../src/sim/rbmk/grid';

function session(start = 'power-100', profile = 'day', randomFaults = false, seed = 7) {
  const e = new SimEngine(createUnit2Model(), 'power-100');
  e.command('grid.start', { profile, start, randomFaults, seed });
  const tag = (id: string) => Number(e.readTags()[id]);
  const state = () => JSON.parse(String(e.readTags()['GRID.STATE'])) as Record<string, unknown>;
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 20; i++) e.stepOnce();
  };
  return { e, tag, state, run, s: () => e.state as Unit2State };
}

describe('grid mode', () => {
  it('offers several 50 Hz profiles at 1000 MWe', () => {
    expect(GRID_PROFILES.map((p) => p.id)).toEqual(['day', 'base', 'week', 'volatile']);
    for (const p of GRID_PROFILES) for (const [, load] of p.day) expect(load).toBeLessThanOrEqual(0.97);
  });

  it('auto-dispatch follows the target through the regulator, within the tolerance and without violations', () => {
    const g = session();
    g.e.setInput('GRID.AUTO_DISPATCH', true);
    g.run(2 * 3600);
    const st = g.state() as { energy: number; requested: number };
    expect(st.energy / st.requested).toBeGreaterThan(0.98);
    expect(st.energy / st.requested).toBeLessThan(1.02);
    expect(g.tag('GRID.PROFIT')).toBeGreaterThan(0);
    expect(gridViolations(g.s())).toEqual([]);
    expect(g.s().az5.active).toBe(false);
  }, 120_000);

  it('rewards running the rods by hand, and penalises running below the margin limit', () => {
    const g = session();
    g.e.setInput('REG.MODE', 0);
    g.run(60);
    expect(g.tag('GRID.MULTIPLIER')).toBeCloseTo(1.4, 2);
    const s = g.s();
    s.core.derived.orm = 10;
    expect(gridViolations(s)).toContain('ORM below limit');
  });

  it('starts at low power with time to come on line, and draws the same random faults for the same seed', () => {
    const a = session('low-power', 'day', true, 42);
    expect(a.tag('NI.POWER.PCT')).toBeCloseTo(5, 0);
    expect(a.tag('GRID.TARGET')).toBeLessThan(200); // ramping in over the grace period
    const b = session('low-power', 'day', true, 42);
    a.run(1800);
    b.run(1800);
    expect(a.state()).toEqual(b.state());
  }, 120_000);
});
