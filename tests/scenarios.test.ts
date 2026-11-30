import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine/engine';
import { createUnit2Model, type Unit2State } from '../src/sim/rbmk';
import { FAULTS } from '../src/sim/rbmk/faults';
import { RUNDOWN_PUMPS } from '../src/sim/rbmk/history';
import { RODS } from '../src/sim/rbmk/lattice';
import { SCENARIOS } from '../src/sim/rbmk/scenarios';

function plant(scenario?: string) {
  const e = new SimEngine(createUnit2Model(), 'power-100');
  if (scenario) e.command('scenario.start', { id: scenario });
  const s = () => e.state as Unit2State;
  const tag = (id: string) => Number(e.readTags()[id]);
  const flag = (id: string) => Boolean(e.readTags()[id]);
  const scn = () => JSON.parse(String(e.readTags()['SCN.STATE'])) as { status: string; message: string };
  /** Run `seconds`, holding `held` momentary inputs down the whole time. */
  const run = (seconds: number, held: Record<string, boolean> = {}) => {
    for (let i = 0; i < seconds * 20; i++) {
      for (const [id, v] of Object.entries(held)) e.setInput(id, v);
      e.stepOnce();
    }
  };
  const press = (id: string) => run(0.5, { [id]: true });
  const fault = (id: string, active = true) => e.command('fault.set', { id, active });
  return { e, s, tag, flag, scn, run, press, fault };
}

describe('scenarios', () => {
  it.each(SCENARIOS.map((d) => d.id))('%s starts and runs its first minute without a trip', (id) => {
    const p = plant(id);
    p.run(50);
    expect(p.s().az5.active, p.s().az5.cause).toBe(false);
    expect(p.scn().status).toBe('running');
  });

  it('fires one-shot faults from scenario events', () => {
    const p = plant('turbine-trip');
    p.run(59);
    expect(p.flag('TG.1.ONLINE')).toBe(true);
    p.run(10);
    expect(p.flag('TG.1.ONLINE')).toBe(false);
    expect(p.tag('NI.POWER.PCT')).toBeLessThan(70); // the stepback to 50 %
  });

  it('restarts in a xenon pit only by withdrawing more than the manual rods', () => {
    const p = plant('pit-restart');
    expect(p.tag('NI.POWER.PCT')).toBeLessThan(0.01);
    p.e.setInput('ROD.GROUP', 9);
    p.run(25, { 'ROD.OUT': true });
    expect(RODS.filter((r) => r.kind === 'RR').every((r) => p.s().core.rods.pos[r.i] === 0)).toBe(true);
    p.run(30);
    // Every manual rod out and still subcritical: the margin must be spent on other rods.
    expect(p.s().core.rho).toBeLessThan(0);
  });
});

describe('the April 1986 test', () => {
  it('starts from the documented state', () => {
    const p = plant('april-1986');
    expect(p.e.readTags()['CORE.DESIGN']).toMatch(/1986/);
    expect(p.tag('NI.POWER.PCT')).toBeCloseTo(6.25, 1);
    expect(p.tag('ROD.ORM')).toBeGreaterThan(5);
    expect(p.tag('ROD.ORM')).toBeLessThan(10);
    expect([1, 2, 3, 4, 5, 6, 7, 8].every((k) => p.tag(`MCP.${k}.SPEED`) > 99)).toBe(true);
    expect(p.e.inputs['BLOCK.TG'] && p.e.inputs['BLOCK.DRUM'] && p.e.inputs['ECCS.BLOCK']).toBe(true);
    expect(p.flag('TG.2.ONLINE')).toBe(true);
    expect(p.flag('TG.1.ONLINE')).toBe(false);
    // Holds for a minute on the AR regulator (xenon pulls power down slowly).
    p.run(60);
    expect(p.tag('NI.POWER.PCT')).toBeGreaterThan(5);
    expect(p.s().az5.active).toBe(false);
  });

  it('runs the pumps on turbine 2 down with it when its stop valves close', () => {
    const p = plant('april-1986');
    p.run(10);
    p.press('TG.2.TRIP');
    p.run(35);
    expect(p.flag('RUNDOWN.ACTIVE')).toBe(true);
    expect(p.tag('RUNDOWN.FREQ')).toBeLessThan(45);
    for (const k of RUNDOWN_PUMPS) expect(p.tag(`MCP.${k + 1}.SPEED`)).toBeLessThan(90);
    expect(p.tag('MCP.1.SPEED')).toBeGreaterThan(99);
    expect(p.s().az5.active).toBe(false); // the trip on losing both turbines is blocked
  });

  it('following the procedure, AZ-5 destroys the core through the positive scram effect', () => {
    const p = plant('april-1986');
    p.run(10);
    p.press('TG.2.TRIP');
    p.run(36);
    const t0 = p.s().time;
    p.press('AZ5.MANUAL');
    p.run(15);
    expect(p.flag('CORE.DESTROYED')).toBe(true);
    expect(p.s().damage.time - t0).toBeLessThan(10);
    expect(p.tag('CORE.PEAK_POWER')).toBeGreaterThan(300);
    expect(p.scn()).toMatchObject({ status: 'failed', message: 'Core destroyed' });
    // The run has ended: nothing moves any more.
    const pos = [...p.s().core.rods.pos];
    p.run(5);
    expect(p.s().core.rods.pos).toEqual(pos);
  });

  it('refusing the test and inserting the manual groups one at a time shuts the reactor down safely', () => {
    const p = plant('april-1986');
    p.e.setInput('REG.MODE', 0);
    for (let g = 1; g <= 8; g++) {
      p.e.setInput('ROD.GROUP', g);
      p.run(30, { 'ROD.IN': true });
    }
    p.run(620);
    expect(p.flag('CORE.DESTROYED')).toBe(false);
    expect(p.tag('NI.POWER.PCT')).toBeLessThan(1);
    expect(p.scn().status).toBe('passed');
  });
});

describe('faults', () => {
  it('lists every fault with a description', () => {
    for (const f of FAULTS) expect(f.description.length).toBeGreaterThan(20);
  });

  it('MCP 1 trip stops the pump and holds it off', () => {
    const p = plant();
    p.fault('MCP1_TRIP');
    p.run(120);
    expect(p.tag('MCP.1.SPEED')).toBeLessThan(5);
    expect(p.e.inputs['MCP.1.RUN']).toBe(true);
    p.fault('MCP1_TRIP', false);
    p.run(60);
    expect(p.tag('MCP.1.SPEED')).toBeGreaterThan(90);
  });

  it('loss of offsite power trips the turbines and pumps, and AZ-5 follows', () => {
    const p = plant();
    p.fault('LOOP');
    p.run(30);
    expect(p.flag('TG.1.ONLINE') || p.flag('TG.2.ONLINE')).toBe(false);
    expect(p.tag('MCP.1.SPEED')).toBeLessThan(70);
    expect(p.s().az5.active).toBe(true);
    expect(p.flag('EFW.RUNNING')).toBe(true);
  });

  it('BRU-K failure keeps the dump shut at low power, and pressure rises', () => {
    const p = plant();
    p.e.command('scenario.start', { id: 'bruk-fail' });
    const p0 = p.tag('DRUM.1.PRESS');
    p.fault('BRUK_FAIL');
    p.run(60);
    expect(p.tag('BRUK.POS')).toBe(0);
    expect(p.tag('DRUM.1.PRESS')).toBeGreaterThan(p0 + 0.1);
  });

  it('regulator drive failure freezes the AR and LAR rods', () => {
    const p = plant();
    const regs = RODS.filter((r) => r.kind === 'AR' || r.kind === 'LAR').map((r) => r.i);
    const before = regs.map((i) => p.s().core.rods.pos[i]);
    p.fault('REG_FAIL');
    p.e.setInput('REG.SP', 2800);
    p.run(60);
    expect(regs.map((i) => p.s().core.rods.pos[i])).toEqual(before);
  });

  it('a stuck feed valve holds its position; a lying level channel under-feeds its loop', () => {
    const p = plant();
    p.fault('FW1_STUCK');
    p.run(1);
    const v = p.tag('FW.1.VALVE');
    p.e.setInput('FW.1.SP', 70);
    p.run(30);
    expect(p.tag('FW.1.VALVE')).toBeCloseTo(v, 3);
    p.fault('FW1_STUCK', false);
    p.e.setInput('FW.1.SP', 50);
    p.fault('LEVEL1_HIGH');
    p.run(120);
    expect(p.tag('DRUM.1.LEVEL')).toBeLessThan(45);
    expect(p.tag('DRUM.2.LEVEL')).toBeGreaterThan(48);
  });

  it('one-shot faults act once: a spurious AZ-5 can be reset', () => {
    const p = plant();
    p.fault('SPURIOUS_AZ5');
    expect(p.s().az5).toMatchObject({ active: true, cause: 'Spurious signal' });
    expect(p.s().game.faults['SPURIOUS_AZ5']).toBeFalsy();
    p.run(30);
    p.press('AZ5.RESET');
    expect(p.s().az5.active).toBe(false);
  });
});

describe('save and load', () => {
  it('a saved game restores exactly and carries on as the original', () => {
    const p = plant('april-1986');
    p.run(20);
    const saved = JSON.parse(JSON.stringify(p.e.snapshot()));
    const q = plant();
    q.e.restore(saved);
    expect(q.e.readTags()).toEqual(p.e.readTags());
    p.run(10);
    q.run(10);
    for (const id of ['NI.POWER.PCT', 'ROD.ORM', 'DRUM.1.LEVEL', 'LOOP.1.FLOW', 'TG.2.SPEED']) expect(q.tag(id), id).toBeCloseTo(p.tag(id), 9);
    expect(q.scn()).toEqual(p.scn());
    expect(q.s().rundown).toEqual(p.s().rundown);
  });

  it('fills sections missing from older saves', () => {
    const p = plant();
    const saved = JSON.parse(JSON.stringify(p.e.snapshot()));
    delete saved.state.rundown;
    delete saved.state.damage;
    delete saved.state.faultData;
    const q = plant();
    q.e.restore(saved);
    q.run(5);
    expect(q.s().damage.destroyed).toBe(false);
  });
});
