import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine/engine';
import type { PlantModel } from '../src/engine/types';
import { createDemoModel } from './fixtures/demoModel';

/** Tiny counting model for engine mechanics. */
interface CountState {
  n: number;
  lastButton: boolean[];
}
function countModel(opts: { slowdownAt?: number } = {}): PlantModel<CountState> {
  return {
    id: 'count',
    name: 'count',
    dt: 0.1,
    tags: [{ id: 'N', label: 'n', group: 'T' }],
    inputs: [
      { id: 'GAIN', label: 'gain', group: 'T', kind: 'analog', min: 0, max: 10, default: 1 },
      { id: 'BTN', label: 'btn', group: 'T', kind: 'button', default: false },
    ],
    init: () => ({ n: 0, lastButton: [] }),
    step(s, inputs, _dt, ctx) {
      s.n += 1;
      s.lastButton.push(Boolean(inputs['BTN']));
      if (s.n === opts.slowdownAt) ctx.emit({ kind: 'slowdown', reason: 'test' });
    },
    read(s, out) {
      out['N'] = s.n;
    },
  };
}

describe('SimEngine', () => {
  it('runs fixed steps proportional to wall time and scale', () => {
    const e = new SimEngine(countModel(), 'hot-standby');
    e.advance(0.25);
    expect(e.state.n).toBe(2); // 0.25 s / 0.1 s, remainder carried
    e.advance(0.05);
    expect(e.state.n).toBe(3);
    e.setTimeScale(20);
    e.advance(0.1); // 2 sim seconds
    expect(e.state.n).toBe(23);
    expect(e.simTime).toBeCloseTo(2.3, 10);
  });

  it('does not advance while paused, but single-steps', () => {
    const e = new SimEngine(countModel(), 'hot-standby');
    e.paused = true;
    expect(e.advance(1).steps).toBe(0);
    e.stepOnce();
    expect(e.state.n).toBe(1);
  });

  it('caps steps per advance and reports lagging', () => {
    const e = new SimEngine(countModel(), 'hot-standby', { maxStepsPerAdvance: 10 });
    e.setTimeScale(100);
    const r = e.advance(0.2); // wants 200 steps
    expect(r.steps).toBe(10);
    expect(r.lagging).toBe(true);
    // backlog dropped rather than snowballing
    expect(e.advance(0.001).steps).toBe(1);
  });

  it('clamps a large wall-clock gap', () => {
    const e = new SimEngine(countModel(), 'hot-standby', { maxWallDt: 0.25 });
    e.advance(30); // backgrounded tab
    expect(e.state.n).toBe(2);
  });

  it('drops to 1x on a slowdown event', () => {
    const e = new SimEngine(countModel({ slowdownAt: 5 }), 'hot-standby');
    e.setTimeScale(100);
    const r = e.advance(0.1); // wants 100 steps
    expect(r.steps).toBe(5);
    expect(e.timeScale).toBe(1);
    expect(r.events).toEqual([{ kind: 'slowdown', reason: 'test' }]);
  });

  it('validates and clamps inputs', () => {
    const e = new SimEngine(countModel(), 'hot-standby');
    e.setInput('GAIN', 50);
    expect(e.inputs['GAIN']).toBe(10);
    expect(() => e.setInput('NOPE', 1)).toThrow(/Unknown input/);
    expect(() => e.setInput('GAIN', NaN)).toThrow();
  });

  it('keeps a button press visible for at least one step', () => {
    const e = new SimEngine(countModel(), 'hot-standby');
    e.setInput('BTN', true);
    e.setInput('BTN', false); // released before any step ran
    expect(e.inputs['BTN']).toBe(true);
    e.stepOnce();
    expect(e.state.lastButton).toEqual([true]);
    expect(e.inputs['BTN']).toBe(false);
    e.stepOnce();
    expect(e.state.lastButton).toEqual([true, false]);
  });

  it('round-trips snapshots, independent of later mutation', () => {
    const e = new SimEngine(countModel(), 'power-50');
    e.setTimeScale(5);
    e.advance(0.2);
    e.setInput('GAIN', 3);
    const snap = JSON.parse(JSON.stringify(e.snapshot()));
    e.advance(0.2);
    e.reset('cold-shutdown');
    e.restore(snap);
    expect(e.state.n).toBe(10);
    expect(e.simTime).toBeCloseTo(1.0, 10);
    expect(e.inputs['GAIN']).toBe(3);
    expect(e.initialCondition).toBe('power-50');
    expect(() => e.restore({ ...snap, modelId: 'other' })).toThrow(/model/);
    expect(() => e.restore({ ...snap, format: 'x' })).toThrow(/format/);
  });

  it('is deterministic', () => {
    const run = () => {
      const e = new SimEngine(createDemoModel(), 'cold-shutdown');
      e.setInput('DEMO.PUMP.RUN', true);
      e.setInput('DEMO.HEATER.DEMAND', 73);
      for (let i = 0; i < 2000; i++) e.stepOnce();
      return e.readTags();
    };
    expect(run()).toEqual(run());
  });
});
