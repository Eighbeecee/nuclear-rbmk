import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine/engine';
import { INITIAL_CONDITIONS, type InitialCondition } from '../src/engine/types';
import { CHANNEL_PRESSURE, HALF_RATED_FLOW, SAFETY_VALVE_SETPOINT } from '../src/sim/params';
import { createUnit2Model, type Unit2State } from '../src/sim/rbmk';
import { PRESS_BRUK } from '../src/sim/rbmk/steam';

function plant(ic: InitialCondition) {
  const e = new SimEngine(createUnit2Model(), ic);
  const s = () => e.state as Unit2State;
  const tag = (id: string) => Number(e.readTags()[id]);
  /** Run `seconds`, calling `each` once a second. */
  const run = (seconds: number, each?: () => void) => {
    for (let i = 0; i < seconds * 20; i++) {
      e.stepOnce();
      if (each && i % 20 === 0) each();
    }
  };
  const press = (id: string) => {
    e.setInput(id, true);
    e.stepOnce();
    e.setInput(id, false);
  };
  return { e, s, tag, run, press };
}

describe('circulation, steam and feed', () => {
  it.each(INITIAL_CONDITIONS)('%s: the whole plant holds steady for two minutes', (ic) => {
    const p = plant(ic);
    const before = { n: p.s().core.kinetics.n, p: p.tag('DRUM.1.PRESS'), level: p.tag('DRUM.1.LEVEL'), flow: p.tag('LOOP.1.FLOW'), mwe: p.tag('GEN.MWE') };
    p.run(120);
    expect(Math.abs(p.s().core.kinetics.n / before.n - 1), 'power').toBeLessThan(5e-3);
    expect(Math.abs(p.tag('DRUM.1.PRESS') - before.p), 'pressure').toBeLessThan(0.02);
    expect(Math.abs(p.tag('DRUM.1.LEVEL') - before.level), 'level').toBeLessThan(1);
    expect(Math.abs(p.tag('LOOP.1.FLOW') / before.flow - 1), 'flow').toBeLessThan(0.02);
    expect(Math.abs(p.tag('GEN.MWE') - before.mwe), 'output').toBeLessThan(10);
    expect(p.tag('ALARM.UNACKED'), String(p.e.readTags()['ALARM.LIST'])).toBe(0);
  });

  it('has a plausible full-power plant: flows, quality, pressure and output', () => {
    const p = plant('power-100');
    expect(p.tag('LOOP.1.FLOW')).toBeCloseTo(HALF_RATED_FLOW, -2);
    expect(p.tag('LOOP.1.QUALITY')).toBeGreaterThan(10);
    expect(p.tag('LOOP.1.QUALITY')).toBeLessThan(18);
    expect(p.tag('DRUM.1.PRESS')).toBeCloseTo(CHANNEL_PRESSURE, 2);
    expect(p.tag('GEN.MWE')).toBeGreaterThan(920);
    expect(p.tag('GEN.MWE')).toBeLessThan(1010);
    expect(p.tag('PLANT.EFFICIENCY')).toBeGreaterThan(28);
    expect(p.tag('LOOP.1.CAV')).toBeGreaterThan(3);
  });

  it('coasts a tripped pump down; the loop runs on the other two', () => {
    const p = plant('power-100');
    p.e.setInput('MCP.1.RUN', false);
    p.run(20);
    expect(p.tag('MCP.1.SPEED')).toBeGreaterThan(40); // still coasting after 20 s
    p.run(160);
    expect(p.tag('MCP.1.SPEED')).toBeLessThan(5);
    const f1 = p.tag('LOOP.1.FLOW');
    expect(f1).toBeLessThan(0.95 * HALF_RATED_FLOW);
    expect(f1).toBeGreaterThan(0.6 * HALF_RATED_FLOW);
    expect(p.tag('LOOP.2.FLOW')).toBeGreaterThan(f1);
    // Less flow means more void in the left half: power tilts towards it (positive void coefficient).
    expect(p.tag('LOOP.1.QUALITY')).toBeGreaterThan(p.tag('LOOP.2.QUALITY'));
  });

  it('trips on losing the pumps, then keeps natural circulation on decay heat', () => {
    const p = plant('low-power');
    for (let k = 1; k <= 8; k++) p.e.setInput(`MCP.${k}.RUN`, false);
    p.run(300);
    expect(p.e.readTags()['AZ5.CAUSE']).toBe('Circulation pumps lost');
    expect(p.tag('MCP.1.SPEED')).toBeLessThan(1);
    expect(p.tag('LOOP.1.FLOW')).toBeGreaterThan(0.01 * HALF_RATED_FLOW);
    expect(p.tag('LOOP.1.FLOW')).toBeLessThan(0.3 * HALF_RATED_FLOW);
  });

  it('reduces power to 50 % when a turbine trips, the other turbine and BRU-K holding pressure', () => {
    const p = plant('power-100');
    p.press('TG.1.TRIP');
    let pMax = 0;
    let stepback = false;
    p.run(180, () => {
      pMax = Math.max(pMax, p.tag('DRUM.1.PRESS'));
      stepback ||= Boolean(p.e.readTags()['STEPBACK.ACTIVE']);
    });
    expect(p.e.readTags()['TG.1.STATE']).toMatch(/Tripped/);
    expect(stepback).toBe(true);
    expect(p.e.readTags()['AZ5.ACTIVE']).toBe(false);
    expect(p.tag('NI.POWER.PCT')).toBeLessThan(55);
    expect(p.tag('NI.POWER.PCT')).toBeGreaterThan(35);
    expect(pMax).toBeLessThan(7.5);
    expect(Math.abs(p.tag('DRUM.1.PRESS') - CHANNEL_PRESSURE)).toBeLessThan(0.15);
    expect(p.tag('TG.2.MWE')).toBeGreaterThan(250);
  });

  it('trips the reactor when both turbines trip, unless that trip is blocked; then BRU-K takes the steam', () => {
    const p = plant('power-50');
    p.press('TG.1.TRIP');
    p.press('TG.2.TRIP');
    p.run(30);
    expect(p.e.readTags()['AZ5.CAUSE']).toBe('Both turbines tripped');

    const q = plant('power-50');
    q.e.setInput('BLOCK.TG', true);
    q.press('TG.1.TRIP');
    q.press('TG.2.TRIP');
    q.run(120);
    expect(q.e.readTags()['AZ5.ACTIVE']).toBe(false);
    expect(q.e.readTags()['PRESS.REG']).toBe('BRU-K');
    expect(q.tag('BRUK.POS')).toBeGreaterThan(50);
    expect(Math.abs(q.tag('DRUM.1.PRESS') - CHANNEL_PRESSURE)).toBeLessThan(0.3);
    expect(q.tag('DRUM.1.PRESS')).toBeLessThan(SAFETY_VALVE_SETPOINT);
  });

  it('starts emergency feed when the main feed pumps stop, but levels still fall at power', () => {
    const p = plant('power-100');
    const l0 = p.tag('DRUM.1.LEVEL');
    p.e.setInput('MFP.RUN', false);
    p.run(30);
    expect(p.e.readTags()['EFW.RUNNING']).toBe(true);
    expect(p.tag('DRUM.1.LEVEL')).toBeLessThan(l0 - 3);
  });

  it('shrinks drum level when void collapses after AZ-5, then the feed control recovers it', () => {
    const p = plant('power-100');
    p.press('AZ5.MANUAL');
    let lMin = 100;
    p.run(60, () => (lMin = Math.min(lMin, p.tag('DRUM.1.LEVEL'))));
    expect(lMin).toBeLessThan(45);
    p.run(600);
    expect(Math.abs(p.tag('DRUM.1.LEVEL') - 50)).toBeLessThan(5);
  }, 120_000);

  it('heats up on pump heat when the cooldown circuit is stopped', () => {
    const p = plant('cold-shutdown');
    const t0 = p.tag('DRUM.1.TEMP');
    p.e.setInput('COOLDOWN.RUN', false);
    p.run(1800);
    expect(p.tag('DRUM.1.TEMP')).toBeGreaterThan(t0 + 10);
  }, 120_000);

  it('rolls, synchronises and loads a turbine with BRU-K holding pressure', () => {
    const p = plant('low-power');
    expect(p.s().steam.turbines[0].latched).toBe(false);
    p.press('TG.1.LATCH');
    p.run(420);
    expect(p.tag('TG.1.SPEED')).toBeGreaterThan(2990);
    expect(p.s().steam.turbines[0].breaker).toBe(false);
    p.e.setInput('TG.1.LOAD', 40);
    p.press('TG.1.SYNC');
    p.run(180);
    expect(p.e.readTags()['TG.1.ONLINE']).toBe(true);
    expect(p.tag('TG.1.MWE')).toBeGreaterThan(30);
    expect(Number(p.e.inputs['PRESS.MODE'])).toBe(PRESS_BRUK);
    expect(Math.abs(p.tag('DRUM.1.PRESS') - CHANNEL_PRESSURE)).toBeLessThan(0.1);
  }, 120_000);
});
