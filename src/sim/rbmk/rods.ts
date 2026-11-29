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
import { ABSORBER_LENGTH, AXIAL_NODES, CORE_HEIGHT, type CoreDesign, DESIGNS, ROD_ABSORBER_SIGMA, ROD_WATER_SIGMA, USP_ABSORBER_SIGMA, USP_LENGTH, ZONES } from '../params';
import { RODS, RODS_PER_ZONE, rodZones } from './lattice';

/** Full travel, m. */
export const rodTravel = (kind: string) => (kind === 'USP' ? USP_LENGTH : CORE_HEIGHT);

const DZ = CORE_HEIGHT / AXIAL_NODES;
/**
 * A rod's absorption is shared over its zone: each rod covers its zone's area
 * divided by the zone's rod count, so a zone with every rod in absorbs the
 * same whatever its rod count, and a rod in a sparser zone is worth more.
 */
const share = (zone: number) => 1 / RODS_PER_ZONE[zone]!;

/** Overlap length of [a, b] with [c, d]. */
const overlap = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(b, d) - Math.max(a, c));

/**
 * Absorber and water lengths of one rod in each axial node (index 0 = bottom).
 * Coordinates below are depths from the top of the core.
 */
export function rodProfile(kind: string, depth: number, design: CoreDesign, abs: Float64Array, water: Float64Array): void {
  const H = CORE_HEIGHT;
  abs.fill(0);
  water.fill(0);
  const segAbs: [number, number][] = [];
  const segWater: [number, number][] = [];
  if (kind === 'USP') {
    const u = Math.max(0, Math.min(USP_LENGTH, depth));
    segAbs.push([H - u, H]);
    segWater.push([0, H - u]);
  } else {
    const d = Math.max(0, Math.min(H, depth));
    const p = DESIGNS[design];
    const absTop = d - ABSORBER_LENGTH;
    segAbs.push([Math.max(0, absTop), d]);
    if (absTop > 0) segWater.push([0, absTop]);
    const dispTop = d + p.displacerGap;
    const dispBot = dispTop + p.displacerLength;
    segWater.push([d, dispTop]);
    segWater.push([dispBot, H]);
  }
  for (let k = 0; k < AXIAL_NODES; k++) {
    // Node k spans depths [H − (k+1)·dz, H − k·dz].
    const top = H - (k + 1) * DZ;
    const bot = H - k * DZ;
    let a = 0;
    let w = 0;
    for (const [s, e] of segAbs) a += overlap(s, e, top, bot);
    for (const [s, e] of segWater) w += overlap(s, e, top, bot);
    abs[k] = a / DZ;
    water[k] = w / DZ;
  }
}

const absScratch = new Float64Array(AXIAL_NODES);
const waterScratch = new Float64Array(AXIAL_NODES);

/**
 * Σa added by all rods in every node (index k·ZONES + z), and the absorber
 * fraction of each rod in each node for the ORM.
 */
export function rodAbsorption(pos: readonly number[], design: CoreDesign, out: Float64Array): void {
  out.fill(0);
  for (const r of RODS) {
    rodProfile(r.kind, pos[r.i]!, design, absScratch, waterScratch);
    for (const [zone, w] of rodZones(r.i)) {
      const sAbs = (r.kind === 'USP' ? USP_ABSORBER_SIGMA : ROD_ABSORBER_SIGMA) * share(zone) * w;
      const sWater = ROD_WATER_SIGMA * share(zone) * w;
      for (let k = 0; k < AXIAL_NODES; k++) out[k * ZONES + zone]! += absScratch[k]! * sAbs + waterScratch[k]! * sWater;
    }
  }
}

/**
 * Operational reactivity margin: the inserted absorber expressed as an
 * equivalent number of fully inserted manual rods, weighted by the neutron
 * importance (φ²) where each absorber sits. `phi` is the node flux.
 */
export function operationalMargin(pos: readonly number[], design: CoreDesign, phi: Float64Array): number {
  // Importance of each node, and the average importance of a fully inserted rod.
  const imp = new Float64Array(phi.length);
  for (let i = 0; i < phi.length; i++) imp[i] = phi[i]! * phi[i]!;
  const zoneImp = new Float64Array(ZONES);
  for (let k = 0; k < AXIAL_NODES; k++) for (let z = 0; z < ZONES; z++) zoneImp[z]! += imp[k * ZONES + z]!;
  const rodImp = (i: number, k?: number) => rodZones(i).reduce((a, [z, w]) => a + w * (k === undefined ? zoneImp[z]! : imp[k * ZONES + z]!), 0);
  let avg = 0;
  for (const r of RODS) avg += rodImp(r.i);
  avg /= RODS.length;
  if (!(avg > 0)) return 0;
  let orm = 0;
  for (const r of RODS) {
    rodProfile(r.kind, pos[r.i]!, design, absScratch, waterScratch);
    let w = 0;
    for (let k = 0; k < AXIAL_NODES; k++) w += absScratch[k]! * rodImp(r.i, k);
    const strength = r.kind === 'USP' ? USP_ABSORBER_SIGMA / ROD_ABSORBER_SIGMA : 1;
    orm += (w / avg) * strength;
  }
  return orm;
}
