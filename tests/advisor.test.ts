import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine/engine';
import { createUnit2Model, type Unit2State } from '../src/sim/rbmk';

function plant(ic: 'power-100' | 'hot-standby' | 'low-power' = 'power-100') {
  const e = new SimEngine(createUnit2Model(), ic);
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 20; i++) e.stepOnce();
  };
  const hints = () => (JSON.parse(String(e.readTags()['ADVISOR.HINTS'])) as { id: string; text: string }[]).map((h) => h.id);
  return { e, run, hints, s: () => e.state as Unit2State };
}

describe('advisor', () => {
  it('is quiet at full power', () => {
    const p = plant();
    p.run(120);
    expect(p.hints()).toEqual([]);
  });

  it('warns about the margin and the blocked trips in the 1986 pre-test state', () => {
    const p = plant();
    p.e.command('scenario.start', { id: 'april-1986' });
    p.run(40);
    expect(p.hints()).toEqual(expect.arrayContaining(['orm-low', 'blocks', 'positive-coefficient']));
  });

  it('warns about a falling drum level, and says what to do', () => {
    const p = plant();
    p.e.command('fault.set', { id: 'LEVEL1_HIGH', active: true });
    for (let k = 0; k < 60 && !p.hints().includes('drum-level'); k++) p.run(10);
    expect(p.hints()).toContain('drum-level');
    expect(p.s().az5.active).toBe(false);
  });

  it('reminds the operator to cock the emergency rods after a reset', () => {
    const p = plant('hot-standby');
    p.e.setInput('AZ5.MANUAL', true);
    p.run(1);
    p.e.setInput('AZ5.MANUAL', false);
    p.run(40);
    p.e.setInput('AZ5.RESET', true);
    p.run(1);
    p.e.setInput('AZ5.RESET', false);
    p.run(10);
    expect(p.hints()).toContain('az-cock');
  });

  it('stays out of the way during a tutorial', () => {
    const p = plant();
    p.e.command('tutorial.start', { id: 'tut-orm' });
    p.e.command('fault.set', { id: 'LEVEL1_HIGH', active: true });
    p.run(150);
    expect(p.hints()).toEqual([]);
  });
});
