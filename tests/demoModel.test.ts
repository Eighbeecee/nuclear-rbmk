import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine/engine';
import { INITIAL_CONDITIONS } from '../src/engine/types';
import { createDemoModel } from './fixtures/demoModel';

describe('demo model (M0 placeholder)', () => {
  it.each(INITIAL_CONDITIONS)('starts in steady state from %s', (ic) => {
    const e = new SimEngine(createDemoModel(), ic);
    const before = e.readTags();
    for (let i = 0; i < 2400; i++) e.stepOnce(); // 2 minutes
    expect(e.readTags()['DEMO.TEMP']).toBeCloseTo(before['DEMO.TEMP'] as number, 3);
  });

  it('trips and requests slowdown when the pump is lost at power', () => {
    const e = new SimEngine(createDemoModel(), 'power-100');
    e.setTimeScale(100);
    e.setInput('DEMO.PUMP.RUN', false);
    let tripped = false;
    for (let i = 0; i < 1000 && !tripped; i++) {
      const r = e.advance(0.1);
      tripped = r.events.some((ev) => ev.kind === 'slowdown');
    }
    expect(tripped).toBe(true);
    expect(e.timeScale).toBe(1);
    expect(e.readTags()['DEMO.TRIPPED']).toBe(true);
  });
});
