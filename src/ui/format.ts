import type { TagDef, TagValue } from '../engine/types';

/** Simulated time as "Day N  hh:mm:ss" (Day 1 starts at t = 0). */
export function formatSimTime(seconds: number): string {
  const total = Math.floor(seconds);
  const day = Math.floor(total / 86400) + 1;
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `Day ${day}  ${pad(h)}:${pad(m)}:${pad(s)}`;
}

export function formatValue(value: TagValue | undefined, def?: Pick<TagDef, 'precision' | 'log'>): string {
  if (value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'ON' : 'OFF';
  if (typeof value === 'string') return value;
  if (Number.isNaN(value)) return '—';
  if (!Number.isFinite(value)) return value > 0 ? '∞' : '−∞';
  if (def?.log) return value.toExponential(def.precision ?? 2);
  return value.toFixed(def?.precision ?? 2);
}
