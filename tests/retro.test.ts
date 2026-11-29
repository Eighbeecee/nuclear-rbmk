import { describe, expect, it } from 'vitest';
import { scaleFor } from '../src/ui/retro/widgets';

describe('retro meter scales', () => {
  it('labels neighbouring major ticks distinctly', () => {
    for (const [lo, hi] of [
      [0.9, 1.01],
      [0, 2500],
      [-5, 5],
      [12, 17],
      [0, 100],
    ] as const) {
      const sc = scaleFor(lo, hi, false, 4);
      const labels = sc.ticks.filter((t) => t.major).map((t) => sc.label(t.v));
      expect(labels.length).toBeGreaterThanOrEqual(2);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it('places values on the scale and clamps out-of-range ones', () => {
    const sc = scaleFor(0, 100, false);
    expect(sc.frac(50)).toBeCloseTo(0.5);
    expect(sc.frac(-10)).toBe(0);
    expect(sc.frac(1e9)).toBe(1);
    expect(sc.frac(NaN)).toBe(0);
  });

  it('uses decades on log scales', () => {
    const sc = scaleFor(1e-11, 1e-3, true);
    expect(sc.ticks.map((t) => sc.label(t.v))).toEqual(['1e-11', '1e-10', '1e-9', '1e-8', '1e-7', '1e-6', '1e-5', '1e-4', '1e-3']);
    expect(sc.frac(1e-7)).toBeCloseTo(0.5);
    // Long ranges label every other decade.
    const wide = scaleFor(1e-8, 1e2, true);
    expect(wide.ticks.filter((t) => t.labelled).map((t) => wide.label(t.v))).toEqual(['1e-8', '1e-6', '1e-4', '1e-2', '1e0', '1e2']);
  });
});
