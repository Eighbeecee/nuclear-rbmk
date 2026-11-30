import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine/engine';
import { HALF_RATED_FLOW } from '../src/sim/params';
import { createUnit2Model, type Unit2State } from '../src/sim/rbmk';
import { stepCore } from '../src/sim/rbmk/core';
import { CLAD_FAILURE_ENTHALPY, FRAGMENTATION_ENTHALPY, fuelEnthalpy, REACTOR_SPACE_CAPACITY, stepDamage } from '../src/sim/rbmk/damage';
import { plantInit } from '../src/sim/rbmk/init';

const ctx = () => {
  const messages: string[] = [];
  return { messages, c: { simTime: 0, emit: (e: { kind: string; text?: string }) => e.kind === 'message' && messages.push(e.text!) } };
};

describe('damage model', () => {
  it('fuel enthalpy rises with temperature, through melting', () => {
    expect(fuelEnthalpy(25)).toBeCloseTo(0, 1);
    expect(fuelEnthalpy(1000)).toBeGreaterThan(200);
    expect(fuelEnthalpy(1000)).toBeLessThan(350);
    expect(fuelEnthalpy(2000)).toBeGreaterThan(fuelEnthalpy(1000));
    // Failure thresholds sit between 2000 °C and melting, fragmentation in the melt.
    expect(fuelEnthalpy(2000)).toBeLessThan(CLAD_FAILURE_ENTHALPY);
    expect(fuelEnthalpy(2846)).toBeLessThan(FRAGMENTATION_ENTHALPY);
    expect(fuelEnthalpy(3000)).toBeGreaterThan(FRAGMENTATION_ENTHALPY);
  });

  it('leaves a normal full-power core undamaged, with margin to dryout', () => {
    const e = new SimEngine(createUnit2Model(), 'power-100');
    for (let i = 0; i < 20 * 60; i++) e.stepOnce();
    const t = e.readTags();
    expect(t['CORE.DAMAGE']).toBe('—');
    expect(Number(t['CORE.DRYOUT'])).toBe(0);
    expect(Number(t['CORE.CLAD.MAX'])).toBeLessThan(350);
    expect(Number(t['CORE.ENTHALPY'])).toBeLessThan(CLAD_FAILURE_ENTHALPY);
  });

  it('full power on a fifth of the flow dries out, fails cladding, then ruptures channels until the reactor space gives way', () => {
    const s = plantInit('power-100').state as Unit2State;
    const { c, messages } = ctx();
    const stages: string[] = [];
    for (let k = 0; k < 20 * 300 && !s.damage.destroyed; k++) {
      s.core.bc = { ...s.core.bc, flow: [0.2 * HALF_RATED_FLOW, 0.2 * HALF_RATED_FLOW] };
      stepCore(s.core, 0.05);
      stepDamage(s, 0.05, c);
      s.time += 0.05;
      if (s.damage.dryout.some(Boolean) && !stages.includes('dryout')) stages.push('dryout');
      if (s.damage.cladFailed.some(Boolean) && !stages.includes('clad')) stages.push('clad');
      if (s.damage.ruptured > 0 && !stages.includes('rupture')) stages.push('rupture');
    }
    expect(stages).toEqual(['dryout', 'clad', 'rupture']);
    expect(s.damage.destroyed).toBe(true);
    expect(s.damage.ruptured).toBeGreaterThan(REACTOR_SPACE_CAPACITY);
    expect(s.damage.fragmented.some(Boolean)).toBe(false); // slow overheating: tubes fail, the fuel does not fragment
    expect(messages.some((m) => /CLADDING FAILED/.test(m))).toBe(true);
    expect(messages.some((m) => /CORE DESTROYED/.test(m))).toBe(true);
  });

  it('trips AZ-5 on reactor-space pressure when a channel ruptures', () => {
    const e = new SimEngine(createUnit2Model(), 'power-100');
    (e.state as Unit2State).damage.ruptured = 1;
    e.stepOnce();
    expect((e.state as Unit2State).az5.cause).toBe('Reactor space pressure high');
    expect(e.readTags()['CORE.DAMAGE']).toBe('1 channel ruptured');
    expect(e.readTags()['ALM.CHANNEL_RUPTURE']).not.toBe(0);
  });

  it('brings a damage section from an older save up to date', () => {
    const e = new SimEngine(createUnit2Model(), 'power-100');
    const saved = JSON.parse(JSON.stringify(e.snapshot()));
    saved.state.damage = { destroyed: false, cause: '', time: 0, peakPower: 1 };
    const f = new SimEngine(createUnit2Model(), 'power-100');
    f.restore(saved);
    for (let i = 0; i < 20; i++) f.stepOnce();
    expect((f.state as Unit2State).damage.clad.length).toBeGreaterThan(0);
    expect(f.readTags()['CORE.DAMAGE']).toBe('—');
  });
});
