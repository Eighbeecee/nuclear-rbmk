import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine/engine';
import type { InitialCondition, SimEvent } from '../src/engine/types';
import { SKALA_PERIOD, SKALA_REQUEST_TIME } from '../src/sim/params';
import { createUnit2Model, type Unit2State } from '../src/sim/rbmk';
import { GROUP_SELECTED, REG_AR, REG_LAR } from '../src/sim/rbmk/control';
import { plantInit } from '../src/sim/rbmk/init';
import { RODS } from '../src/sim/rbmk/lattice';

function plant(ic: InitialCondition, state?: Unit2State) {
  const e = new SimEngine(createUnit2Model(), ic);
  if (state) (e as unknown as { state: Unit2State }).state = state;
  const s = () => e.state as Unit2State;
  const tags = () => e.readTags();
  const tag = (id: string) => Number(tags()[id]);
  const events: SimEvent[] = [];
  const run = (seconds: number, each?: () => void) => {
    for (let i = 0; i < seconds * 20; i++) {
      events.push(...e.stepOnce());
      if (each && i % 20 === 0) each();
    }
  };
  const press = (id: string) => {
    e.setInput(id, true);
    e.stepOnce();
    e.setInput(id, false);
  };
  const said = (re: RegExp) => events.some((ev) => ev.kind === 'message' && re.test(ev.text));
  return { e, s, tags, tag, run, press, events, said };
}

const rr = RODS.filter((r) => r.kind === 'RR').map((r) => r.i);
const lar = RODS.filter((r) => r.kind === 'LAR').map((r) => r.i);
const az = RODS.filter((r) => r.kind === 'AZ').map((r) => r.i);

describe('rod selection', () => {
  it('publishes the rods the drive will move: the selection, or the chosen group', () => {
    const p = plant('power-100');
    const driven = () => JSON.parse(String(p.tags()['ROD.DRIVEN'])) as number[];
    p.e.setInput('ROD.GROUP', 3);
    p.run(0.1);
    expect(driven()).toEqual(RODS.filter((r) => r.kind === 'RR' && r.group === 3).map((r) => r.i));
    p.e.setInput('ROD.GROUP', GROUP_SELECTED);
    p.e.command('rods.toggle', { i: rr[5]! });
    p.run(0.1);
    expect(driven()).toEqual([rr[5]]);
  });

  it('drives the operator’s rods at the chosen speed', () => {
    const shallow = RODS.find((r) => r.kind === 'RR' && plantInit('power-100').state.core.rods.pos[r.i]! < 1)!.i;
    const moved = (speed: number) => {
      const p = plant('power-100');
      p.e.setInput('REG.MODE', 0);
      p.e.setInput('ROD.GROUP', GROUP_SELECTED);
      p.e.setInput('ROD.SPEED', speed);
      p.e.command('rods.toggle', { i: shallow });
      const d0 = p.s().core.rods.pos[shallow]!;
      for (let i = 0; i < 40; i++) {
        p.e.setInput('ROD.IN', true);
        p.e.stepOnce();
      }
      return p.s().core.rods.pos[shallow]! - d0;
    };
    expect(moved(0.4)).toBeCloseTo(0.8, 2);
    expect(moved(0.1)).toBeCloseTo(0.2, 2);
  });

  it('selects up to four rods, refuses emergency rods and regulator rods in automatic', () => {
    const p = plant('power-100');
    const toggle = (i: number) => p.e.command('rods.toggle', { i });
    rr.slice(0, 5).forEach(toggle);
    expect(JSON.parse(String(p.tags()['ROD.SELECTED']))).toEqual(rr.slice(0, 4));
    toggle(az[0]!);
    toggle(lar[0]!);
    expect(JSON.parse(String(p.tags()['ROD.SELECTED']))).toHaveLength(4);
    toggle(rr[0]!); // deselect
    p.e.command('rods.manual', { i: lar[0], manual: true });
    toggle(lar[0]!);
    expect(JSON.parse(String(p.tags()['ROD.SELECTED']))).toContain(lar[0]);
  });

  it('drives only the selected rods', () => {
    const p = plant('power-100');
    p.e.setInput('REG.MODE', 0);
    const picks = rr.filter((i) => p.s().core.rods.pos[i]! < 6).slice(0, 3);
    picks.forEach((i) => p.e.command('rods.toggle', { i }));
    const before = p.s().core.rods.pos.slice();
    p.e.setInput('ROD.GROUP', GROUP_SELECTED);
    p.e.setInput('ROD.IN', true);
    p.run(1);
    p.e.setInput('ROD.IN', false);
    p.s().core.rods.pos.forEach((x, i) => {
      if (picks.includes(i)) expect(x).toBeGreaterThan(before[i]! + 0.3);
      else if (!lar.includes(i)) expect(x).toBe(before[i]);
    });
  });
});

describe('power regulator', () => {
  it('AR follows a setpoint change', () => {
    const p = plant('power-100');
    p.e.setInput('REG.MODE', REG_AR);
    p.run(2);
    p.e.setInput('REG.RATE', 120);
    p.e.setInput('REG.SP', 2880);
    p.run(480);
    expect(p.tag('NI.POWER.PCT')).toBeGreaterThan(88);
    expect(p.tag('NI.POWER.PCT')).toBeLessThan(92);
  }, 120_000);

  it('LAR keeps the 1986 core steady and its radial shape balanced at full power', () => {
    const { state } = plantInit('power-100', '1986');
    const p = plant('power-100', state);
    expect(Number(p.e.inputs['REG.MODE'])).toBe(REG_LAR);
    p.run(240);
    expect(Math.abs(p.tag('NI.POWER.PCT') - 100)).toBeLessThan(1.5);
    expect(p.tag('CORE.TILT')).toBeLessThan(5);
  }, 120_000);
});

describe('protection', () => {
  it('after AZ-5: withdrawal blocked, reset, cock the emergency rods, then withdraw', () => {
    const p = plant('power-100');
    p.press('AZ5.MANUAL');
    p.run(30);
    p.e.setInput('ROD.GROUP', 1);
    p.e.setInput('ROD.OUT', true);
    p.run(2);
    p.e.setInput('ROD.OUT', false);
    expect(p.said(/withdrawal blocked: AZ-5 active/i)).toBe(true);
    p.press('AZ5.RESET');
    expect(p.tags()['AZ5.ACTIVE']).toBe(false);
    expect(p.tags()['AZ.COCKED']).toBe(false);
    p.press('AZ.COCK');
    p.run(25);
    expect(p.tags()['AZ.COCKED']).toBe(true);
    expect(az.every((i) => p.s().core.rods.pos[i]! < 0.05)).toBe(true);
    const before = p.s().core.rods.pos[RODS.find((r) => r.kind === 'RR' && r.group === 1)!.i]!;
    p.e.setInput('ROD.OUT', true);
    p.run(1);
    p.e.setInput('ROD.OUT', false);
    expect(p.s().core.rods.pos[RODS.find((r) => r.kind === 'RR' && r.group === 1)!.i]).toBeLessThan(before);
  });

  it('trips on low drum level, unless the drum trips are blocked', () => {
    for (const blocked of [false, true]) {
      const p = plant('power-50');
      p.e.setInput('BLOCK.DRUM', blocked);
      p.e.setInput('MFP.RUN', false);
      p.e.setInput('EFW.MODE', 0);
      p.run(240);
      expect(p.tag('DRUM.1.LEVEL')).toBeLessThan(20);
      if (blocked) expect(p.tags()['AZ5.ACTIVE'], 'blocked').toBe(false);
      else expect(p.tags()['AZ5.CAUSE']).toBe('Drum level low');
    }
  }, 120_000);

  it('blocks rod withdrawal on a short period', () => {
    const p = plant('low-power');
    p.e.setInput('ROD.GROUP', 9);
    p.e.setInput('ROD.OUT', true);
    p.run(60);
    expect(p.said(/withdrawal blocked: Short period/)).toBe(true);
  });

  it('ECCS injects when started, trips the reactor and can be reset', () => {
    const p = plant('power-50');
    p.press('ECCS.MANUAL');
    p.run(5);
    expect(p.tags()['ECCS.ACTIVE']).toBe(true);
    expect(p.tag('ECCS.FLOW')).toBeGreaterThan(0);
    expect(p.tags()['AZ5.CAUSE']).toBe('ECCS actuated');
    p.press('ECCS.RESET');
    expect(p.tags()['ECCS.ACTIVE']).toBe(false);
  });
});

describe('SKALA', () => {
  it('updates the displayed ORM only periodically or after a request; the live aid shows it at once', () => {
    const p = plant('power-100');
    p.e.setInput('REG.MODE', 0);
    const orm0 = p.tag('ROD.ORM');
    p.e.setInput('ROD.GROUP', 9);
    p.e.setInput('ROD.IN', true);
    p.run(3);
    p.e.setInput('ROD.IN', false);
    p.run(2.5); // the live margin is recomputed every 2 s
    expect(p.tag('ROD.ORM.LIVE')).toBeGreaterThan(orm0 + 3);
    expect(p.tag('ROD.ORM')).toBe(orm0);
    p.press('ORM.REQUEST');
    p.run(SKALA_REQUEST_TIME - 10);
    expect(p.tag('ROD.ORM')).toBe(orm0);
    p.run(15);
    expect(p.tag('ROD.ORM')).toBeCloseTo(p.tag('ROD.ORM.LIVE'), 0);
    expect(p.tag('ROD.ORM.AGE')).toBeLessThan(0.2);
    p.e.setInput('ORM.LIVE', true);
    p.e.stepOnce();
    expect(p.tag('ROD.ORM')).toBe(p.tag('ROD.ORM.LIVE'));
    expect(SKALA_PERIOD).toBe(300);
  }, 120_000);
});
