/** Rod groups the operator can drive (R1: by group; individual selection arrives with the rod panel in R4/R5). */
import { RODS, RR_GROUPS } from './lattice';

export interface RodGroup {
  value: number;
  label: string;
  rods: number[];
}

const ids = (f: (r: (typeof RODS)[number]) => boolean) => RODS.filter(f).map((r) => r.i);

export const ROD_GROUPS: RodGroup[] = [
  ...Array.from({ length: RR_GROUPS }, (_, g) => ({ value: g + 1, label: `Manual group ${g + 1}`, rods: ids((r) => r.kind === 'RR' && r.group === g + 1) })),
  { value: 9, label: 'All manual rods', rods: ids((r) => r.kind === 'RR') },
  { value: 10, label: 'Short absorbers (USP)', rods: ids((r) => r.kind === 'USP') },
  { value: 11, label: 'Global regulators (AR)', rods: ids((r) => r.kind === 'AR') },
  { value: 12, label: 'Local regulators (LAR)', rods: ids((r) => r.kind === 'LAR') },
  { value: 13, label: 'Emergency rods (AZ)', rods: ids((r) => r.kind === 'AZ') },
];

export const groupByValue = (v: number) => ROD_GROUPS.find((g) => g.value === v) ?? ROD_GROUPS[0]!;
