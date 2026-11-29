import { describe, expect, it } from 'vitest';
import { SimHub } from '../src/engine/hub';
import type { FromSim } from '../src/engine/protocol';
import { createDemoModel } from './fixtures/demoModel';

function port() {
  const msgs: FromSim[] = [];
  return { msgs, postMessage: (m: FromSim) => msgs.push(m) };
}

describe('SimHub (multi-window)', () => {
  it('greets each window with metadata and a frame', () => {
    const hub = new SimHub(createDemoModel(), 'hot-standby');
    const a = port();
    hub.connect(a);
    expect(a.msgs.map((m) => m.type)).toEqual(['ready', 'frame']);
  });

  it('broadcasts frames and state changes to every window', () => {
    const hub = new SimHub(createDemoModel(), 'hot-standby');
    const a = port();
    const b = port();
    hub.connect(a);
    hub.connect(b);
    a.msgs.length = 0;
    b.msgs.length = 0;
    hub.handle(a, { type: 'setInput', id: 'DEMO.PUMP.RUN', value: true });
    for (let t = 0; t <= 200; t += 16) hub.tick(t);
    expect(a.msgs.some((m) => m.type === 'frame')).toBe(true);
    const lastB = b.msgs.filter((m) => m.type === 'frame').at(-1);
    expect(lastB?.type === 'frame' && lastB.frame.inputs['DEMO.PUMP.RUN']).toBe(true);
  });

  it('sends replies only to the window that asked, and stops after bye', () => {
    const hub = new SimHub(createDemoModel(), 'hot-standby');
    const a = port();
    const b = port();
    hub.connect(a);
    hub.connect(b);
    a.msgs.length = 0;
    b.msgs.length = 0;
    hub.handle(b, { type: 'save', reqId: 1 });
    hub.handle(a, { type: 'setInput', id: 'NOPE', value: 1 });
    expect(b.msgs.some((m) => m.type === 'saved')).toBe(true);
    expect(a.msgs.some((m) => m.type === 'saved')).toBe(false);
    expect(a.msgs.some((m) => m.type === 'error')).toBe(true);
    expect(b.msgs.some((m) => m.type === 'error')).toBe(false);
    hub.handle(b, { type: 'bye' });
    expect(hub.portCount).toBe(1);
  });
});
