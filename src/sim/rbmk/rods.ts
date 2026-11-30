/**
 * Control rods along the core height.
 *
 * Top-entry rods (RR, AR, LAR, AZ) carry, from the tip upwards: the absorber.
 * Hanging below the tip on a telescopic link are a water gap and a graphite
 * displacer, with water below the displacer. With the 1986 design a fully
 * withdrawn rod leaves 1.25 m of water above and below a 4.5 m displacer, so
 * the first metre of insertion pushes water out of the bottom of the channel
 * (less absorption at the bottom: the positive scram effect) while the
 * absorber enters at the top. The upgraded displacer reaches the bottom.
 *
 * USP rods enter from below: absorber at the bottom, water above.
 *
 * Positions are insertion depths in metres (see params.ts).
 */
import { ABSORBER_LENGTH, AXIAL_NODES, CORE_HEIGHT, type CoreDesign, DESIGNS, ROD_ABSORBER_SIGMA, ROD_WATER_SIGMA, USP_ABSORBER_SIGMA, USP_LENGTH, CELLS } from '../params';
import { RODS, RODS_PER_CELL, rodCells } from './lattice';

/** Full travel, m. */
export const rodTravel = (kind: string) => (kind === 'USP' ? USP_LENGTH : CORE_HEIGHT);

const DZ = CORE_HEIGHT / AXIAL_NODES;
/**
 * A rod's absorption is shared over its mesh cell: each rod covers its cell's
 * area divided by the cell's rod count, so a cell with every rod in absorbs
 * the same whatever its rod count, and a rod in a sparser cell is worth more.
 */
const share = (cell: number) => 1 / RODS_PER_CELL[cell]!;

/** Overlap length of [a, b] with [c, d]. */
const overlap = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(b, d) - Math.max(a, c));

/**
 * Absorber and water lengths of one rod in each axial node (index 0 = bottom).
 * Coordinates below are depths from the top of the core.
 */
export function rodProfile(kind: string, depth: number, design: CoreDesign, abs: Float64Array, water: Float64Array): void {
  const H = CORE_HEIGHT;
  // Segments as depths from the top: absorber [a0, a1], water [w0, w1], [w2, w3], [w4, w5].
  let a0: number;
  let a1: number;
  const w0 = 0;
  let w1 = 0;
  let w2 = 0;
  let w3 = 0;
  let w4 = 0;
  let w5 = 0;
  if (kind === 'USP') {
    const u = Math.max(0, Math.min(USP_LENGTH, depth));
    a0 = H - u;
    a1 = H;
    w1 = H - u;
  } else {
    const d = Math.max(0, Math.min(H, depth));
    const p = DESIGNS[design];
    const absTop = d - ABSORBER_LENGTH;
    a0 = Math.max(0, absTop);
    a1 = d;
    if (absTop > 0) w1 = absTop;
    w2 = d;
    w3 = d + p.displacerGap;
    w4 = w3 + p.displacerLength;
    w5 = H;
  }
  for (let k = 0; k < AXIAL_NODES; k++) {
    // Node k spans depths [H − (k+1)·dz, H − k·dz].
    const top = H - (k + 1) * DZ;
    const bot = H - k * DZ;
    abs[k] = overlap(a0, a1, top, bot) / DZ;
    water[k] = (overlap(w0, w1, top, bot) + overlap(w2, w3, top, bot) + overlap(w4, w5, top, bot)) / DZ;
  }
}

const absScratch = new Float64Array(AXIAL_NODES);
const waterScratch = new Float64Array(AXIAL_NODES);

/** Per-rod profile cache: recomputed only for rods that have moved (or a design change). */
const cache = {
  pos: new Float64Array(RODS.length).fill(NaN),
  design: '' as string,
  abs: new Float64Array(RODS.length * AXIAL_NODES),
  water: new Float64Array(RODS.length * AXIAL_NODES),
};
function profiles(pos: readonly number[], design: CoreDesign): void {
  if (cache.design !== design) {
    cache.pos.fill(NaN);
    cache.design = design;
  }
  for (const r of RODS) {
    const d = pos[r.i]!;
    if (d === cache.pos[r.i]) continue;
    rodProfile(r.kind, d, design, absScratch, waterScratch);
    cache.abs.set(absScratch, r.i * AXIAL_NODES);
    cache.water.set(waterScratch, r.i * AXIAL_NODES);
    cache.pos[r.i] = d;
  }
}
/** Cells each rod covers, flattened: entries [ZS[i], ZS[i+1]) of ZZ (cell) and ZW (weight). */
const ZS = new Int32Array(RODS.length + 1);
const ZZ: number[] = [];
const ZW: number[] = [];
RODS.forEach((r, i) => {
  ZS[i] = ZZ.length;
  for (const [z, w] of rodCells(r.i)) {
    ZZ.push(z);
    ZW.push(w);
  }
});
ZS[RODS.length] = ZZ.length;
/** Absorption per unit absorber and water for each rod-cell entry. */
const ZABS = ZZ.map((z, e) => {
  const r = RODS.find((q) => e >= ZS[q.i]! && e < ZS[q.i + 1]!)!;
  return (r.kind === 'USP' ? USP_ABSORBER_SIGMA : ROD_ABSORBER_SIGMA) * share(z) * ZW[e]!;
});
const ZWAT = ZZ.map((z, e) => ROD_WATER_SIGMA * share(z) * ZW[e]!);

/**
 * Σa added by all rods in every node (index k·CELLS + z), and the absorber
 * fraction of each rod in each node for the ORM.
 */
export function rodAbsorption(pos: readonly number[], design: CoreDesign, out: Float64Array): void {
  out.fill(0);
  profiles(pos, design);
  const n = RODS.length;
  const wf = DESIGNS[design].rodWater;
  for (let i = 0; i < n; i++) {
    const base = i * AXIAL_NODES;
    for (let e = ZS[i]!; e < ZS[i + 1]!; e++) {
      const zone = ZZ[e]!;
      const sAbs = ZABS[e]!;
      const sWater = ZWAT[e]! * wf;
      for (let k = 0; k < AXIAL_NODES; k++) out[k * CELLS + zone]! += cache.abs[base + k]! * sAbs + cache.water[base + k]! * sWater;
    }
  }
}

/** Σa added by the rods' absorbers alone (no water columns), per node. */
export function rodAbsorberOnly(pos: readonly number[], design: CoreDesign, out: Float64Array): void {
  out.fill(0);
  profiles(pos, design);
  const n = RODS.length;
  for (let i = 0; i < n; i++) {
    const base = i * AXIAL_NODES;
    for (let e = ZS[i]!; e < ZS[i + 1]!; e++) {
      const zone = ZZ[e]!;
      const sAbs = ZABS[e]!;
      for (let k = 0; k < AXIAL_NODES; k++) out[k * CELLS + zone]! += cache.abs[base + k]! * sAbs;
    }
  }
}

/**
 * First-order estimate of the operational reactivity margin: the inserted absorber expressed as an
 * equivalent number of fully inserted manual rods, weighted by the neutron
 * importance (φ²) where each absorber sits. `phi` is the node flux.
 */
export function operationalMargin(pos: readonly number[], design: CoreDesign, phi: Float64Array): number {
  // Importance (φ²) of every node, and of each rod position per axial node.
  for (let i = 0; i < phi.length; i++) imp[i] = phi[i]! * phi[i]!;
  let avg = 0;
  const n = RODS.length;
  for (let i = 0; i < n; i++) {
    let total = 0;
    for (let k = 0; k < AXIAL_NODES; k++) {
      let v = 0;
      for (let e = ZS[i]!; e < ZS[i + 1]!; e++) v += ZW[e]! * imp[k * CELLS + ZZ[e]!]!;
      rodImp[i * AXIAL_NODES + k] = v;
      total += v;
    }
    avg += total;
  }
  avg /= RODS.length;
  if (!(avg > 0)) return 0;
  let orm = 0;
  profiles(pos, design);
  for (const r of RODS) {
    let w = 0;
    for (let k = 0; k < AXIAL_NODES; k++) w += cache.abs[r.i * AXIAL_NODES + k]! * rodImp[r.i * AXIAL_NODES + k]!;
    const strength = r.kind === 'USP' ? USP_ABSORBER_SIGMA / ROD_ABSORBER_SIGMA : 1;
    orm += (w / avg) * strength;
  }
  return orm;
}

const imp = new Float64Array(AXIAL_NODES * CELLS);
const rodImp = new Float64Array(RODS.length * AXIAL_NODES);
