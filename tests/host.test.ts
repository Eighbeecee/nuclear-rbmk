import { describe, expect, it } from 'vitest';
import { SimHost } from '../src/engine/host';
import type { FromSim } from '../src/engine/protocol';
import { createDemoModel } from './fixtures/demoModel';

function makeHost() {
  const msgs: FromSim[] = [];
  const host = new SimHost(createDemoModel(), 'hot-standby', (m) => msgs.push(m), { frameIntervalMs: 50 });
  return { host, msgs };
}

describe('SimHost', () => {
  it('announces model metadata on start', () => {
    const { msgs } = makeHost();
    expect(msgs[0]?.type).toBe('ready');
    if (msgs[0]?.type === 'ready') {
      expect(msgs[0].meta.tags.some((t) => t.id === 'DEMO.TEMP')).toBe(true);
      expect(msgs[0].meta.historyChannels).toContain('SIM.TIME');
    }
  });

  it('advances on ticks and emits frames at the frame interval', () => {
    const { host, msgs } = makeHost();
    host.handle({ type: 'setTimeScale', scale: 20 });
    msgs.length = 0;
    for (let ms = 0; ms <= 1000; ms += 10) host.tick(ms);
    const frames = msgs.filter((m) => m.type === 'frame');
    expect(frames.length).toBeGreaterThanOrEqual(19);
    expect(frames.length).toBeLessThanOrEqual(22);
    expect(host.engine.simTime).toBeCloseTo(20, 0);
  });

  it('serves history and save/load with request ids', () => {
    const { host, msgs } = makeHost();
    host.handle({ type: 'setTimeScale', scale: 100 });
    for (let ms = 0; ms <= 2000; ms += 16) host.tick(ms);
    host.handle({ type: 'getHistory', reqId: 7, channels: ['DEMO.TEMP'], span: 300 });
    const hist = msgs.find((m) => m.type === 'history');
    expect(hist?.type === 'history' && hist.reqId === 7 && hist.series.time.length > 100).toBe(true);

    host.handle({ type: 'save', reqId: 8 });
    const saved = msgs.find((m) => m.type === 'saved');
    if (saved?.type !== 'saved') throw new Error('no save');
    const t = host.engine.simTime;
    host.handle({ type: 'reset', ic: 'cold-shutdown' });
    expect(host.engine.simTime).toBe(0);
    host.handle({ type: 'load', reqId: 9, snapshot: saved.snapshot });
    expect(host.engine.simTime).toBeCloseTo(t, 6);
    expect(msgs.some((m) => m.type === 'loaded' && m.reqId === 9)).toBe(true);
  });

  it('reports errors with the request id', () => {
    const { host, msgs } = makeHost();
    host.handle({ type: 'setInput', id: 'BOGUS', value: 1 });
    host.handle({ type: 'load', reqId: 3, snapshot: { format: 'nope' } as never });
    const errors = msgs.filter((m) => m.type === 'error');
    expect(errors).toHaveLength(2);
    expect(errors[1]?.type === 'error' && errors[1].reqId).toBe(3);
  });
});
