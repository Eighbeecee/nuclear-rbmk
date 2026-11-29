import { describe, expect, it } from 'vitest';
import { History } from '../src/engine/history';

describe('History', () => {
  const tiers = [
    { name: 'fine', interval: 1, capacity: 10 },
    { name: 'coarse', interval: 5, capacity: 10 },
  ];

  it('samples each tier at its interval', () => {
    const h = new History(['A'], tiers);
    for (let t = 0; t <= 20.001; t += 0.25) h.record(t, () => t * 2);
    const fine = h.query(['A'], 5, 'fine');
    expect(fine.time.map(Math.round)).toEqual([15, 16, 17, 18, 19, 20]);
    expect(fine.values['A']!.map(Math.round)).toEqual([30, 32, 34, 36, 38, 40]);
    const coarse = h.query(['A'], 1000, 'coarse');
    expect(coarse.time.map(Math.round)).toEqual([0, 5, 10, 15, 20]);
  });

  it('wraps the ring buffer keeping the newest samples', () => {
    const h = new History(['A'], tiers);
    for (let t = 0; t < 25; t++) h.record(t, () => t);
    const s = h.query(['A'], 100, 'fine');
    expect(s.time).toEqual([15, 16, 17, 18, 19, 20, 21, 22, 23, 24]);
  });

  it('picks the finest tier covering the span', () => {
    const h = new History(['A'], tiers);
    h.record(0, () => 1);
    expect(h.query(['A'], 8).tier).toBe('fine');
    expect(h.query(['A'], 40).tier).toBe('coarse');
    expect(h.query(['A'], 1e6).tier).toBe('coarse');
  });

  it('stores NaN for missing values, omits unknown channels, and clears', () => {
    const h = new History(['A'], tiers);
    h.record(0, () => undefined);
    const s = h.query(['A', 'B'], 10, 'fine');
    expect(Number.isNaN(s.values['A']![0])).toBe(true);
    expect(s.values['B']).toBeUndefined();
    h.clear();
    expect(h.query(['A'], 10).time).toEqual([]);
  });
});
