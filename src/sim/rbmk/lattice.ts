/**
 * Core layout: the 12 radial zones and the 211 control rods.
 *
 * Zones are an inner ring of 4 quadrants (radius R/√3) and an outer ring of
 * 8 sectors, all of equal area. They are the local automatic regulator (LAR)
 * zones, and the left (x < 0) and right halves of the core map onto the two
 * circulation loops. Zone ids: 0–3 inner quadrants counter-clockwise from +x,
 * 4–11 outer sectors counter-clockwise from +x.
 *
 * Rods sit on a square sub-grid of the channel lattice (0.75 m pitch). The
 * pattern is symmetric under a half turn, so a symmetric rod pattern gives a
 * symmetric power shape. Each zone gets one local regulator (LAR), one global
 * regulator (AR), two emergency rods (AZ) and two short absorbers (USP),
 * spread out within the zone; the rest are manual rods (RR) in 8 groups by
 * core sector.
 */
import { CELLS, CORE_RADIUS, ROD_COUNT, ZONES } from '../params';

export type RodKind = 'RR' | 'AR' | 'LAR' | 'USP' | 'AZ';

export interface RodDef {
  /** Index in the rod arrays. */
  i: number;
  /** Position in the core, m (centre at 0, 0; +x right, +y up on the map). */
  x: number;
  y: number;
  zone: number;
  kind: RodKind;
  /** Manual group (RR rods: sector 1–8), 0 otherwise. */
  group: number;
  /** Panel label: grid coordinates like "26-34", as on a plant cartogram. */
  label: string;
}

export const INNER_RADIUS = CORE_RADIUS / Math.sqrt(3);
export const ZONE_AREA = (Math.PI * CORE_RADIUS * CORE_RADIUS) / ZONES;

const TWO_PI = 2 * Math.PI;
const angleOf = (x: number, y: number) => (Math.atan2(y, x) + TWO_PI) % TWO_PI;

/** Zone containing a point. */
export function zoneAt(x: number, y: number): number {
  const a = angleOf(x, y);
  if (Math.hypot(x, y) < INNER_RADIUS) return Math.min(3, Math.floor(a / (Math.PI / 2)));
  return 4 + Math.min(7, Math.floor(a / (Math.PI / 4)));
}

/** Zone opposite across the core centre (half turn). */
export const oppositeZone = (z: number) => (z < 4 ? (z + 2) % 4 : 4 + ((z - 4 + 4) % 8));

/** Left half of the core (loop 1) or right half (loop 2). */
export const zoneHalf = (z: number): 0 | 1 => (z < 4 ? (z === 1 || z === 2 ? 0 : 1) : z - 4 >= 2 && z - 4 <= 5 ? 0 : 1);

export const ZONE_NAMES = ['Inner NE', 'Inner NW', 'Inner SW', 'Inner SE', 'Outer E-N', 'Outer N-E', 'Outer N-W', 'Outer W-N', 'Outer W-S', 'Outer S-W', 'Outer S-E', 'Outer E-S'];

/** Zone centroids, m. */
export const ZONE_CENTROIDS: { x: number; y: number }[] = Array.from({ length: ZONES }, (_, z) => {
  if (z < 4) {
    const r = (4 * INNER_RADIUS) / (3 * Math.PI);
    const a = Math.PI / 4 + (z * Math.PI) / 2;
    return { x: r * Math.cos(a) * Math.SQRT2, y: r * Math.sin(a) * Math.SQRT2 };
  }
  const th = Math.PI / 4;
  const R = CORE_RADIUS;
  const r1 = INNER_RADIUS;
  const r = ((2 / 3) * (R ** 3 - r1 ** 3)) / (R ** 2 - r1 ** 2) * (Math.sin(th / 2) / (th / 2));
  const a = th / 2 + (z - 4) * th;
  return { x: r * Math.cos(a), y: r * Math.sin(a) };
});

// ---------------------------------------------------------------- Rod lattice

const PITCH = 0.75;

function buildLattice(): RodDef[] {
  // Candidate points (i, j) on the sub-grid, grouped into shells of equal radius.
  const pts: { i: number; j: number; r2: number }[] = [];
  const n = Math.ceil(CORE_RADIUS / PITCH);
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) pts.push({ i, j, r2: i * i + j * j });
  pts.sort((a, b) => a.r2 - b.r2 || a.i - b.i || a.j - b.j);
  const chosen: { i: number; j: number }[] = [];
  let k = 0;
  while (k < pts.length) {
    let e = k;
    while (e < pts.length && pts[e]!.r2 === pts[k]!.r2) e++;
    const shell = pts.slice(k, e);
    if (chosen.length + shell.length <= ROD_COUNT) chosen.push(...shell);
    else {
      // Partial shell: take half-turn pairs so the pattern stays symmetric under 180°.
      const pairs = shell.filter((p) => p.i > 0 || (p.i === 0 && p.j > 0));
      for (const p of pairs) {
        if (chosen.length + 2 > ROD_COUNT) break;
        chosen.push({ i: p.i, j: p.j }, { i: -p.i, j: -p.j });
      }
      break;
    }
    k = e;
  }
  if (chosen.length !== ROD_COUNT) throw new Error(`Rod lattice has ${chosen.length} rods`);

  // A rod and its mirror must sit in opposite zones; points on a zone boundary
  // (the 45° diagonals, the inner ring) are assigned from the upper half only.
  const upper = (p: { i: number; j: number }) => p.j > 0 || (p.j === 0 && p.i > 0);
  const rods: RodDef[] = chosen.map((p, idx) => {
    const x = p.i * PITCH;
    const y = p.j * PITCH;
    const zone = upper(p) || (p.i === 0 && p.j === 0) ? zoneAt(x, y) : oppositeZone(zoneAt(-x, -y));
    // Plant-style coordinates: 2-digit column and row on the channel lattice (pitch 0.25 m, 48 at the centre).
    const label = `${String(48 + p.i * 3).padStart(2, '0')}-${String(48 + p.j * 3).padStart(2, '0')}`;
    return { i: idx, x, y, zone, kind: 'RR' as RodKind, group: 0, label };
  });

  // Special rods per zone, spread out by farthest-point sampling (starting at the zone centroid).
  const order: RodKind[] = ['LAR', 'AR', 'AZ', 'AZ', 'USP', 'USP'];
  for (let z = 0; z < ZONES; z++) {
    const inZone = rods.filter((r) => r.zone === z);
    const c = ZONE_CENTROIDS[z]!;
    const picked: RodDef[] = [];
    for (const kind of order) {
      let best: RodDef | undefined;
      let bestScore = -Infinity;
      for (const r of inZone) {
        // The centre rod is shared by the four inner zones (see rodZones), so it stays a manual rod.
        if (r.kind !== 'RR' || (r.x === 0 && r.y === 0)) continue;
        const score = picked.length ? Math.min(...picked.map((p) => Math.hypot(p.x - r.x, p.y - r.y))) : -Math.hypot(r.x - c.x, r.y - c.y);
        // Deterministic tie-break on index.
        if (score > bestScore + 1e-9) {
          bestScore = score;
          best = r;
        }
      }
      if (!best) throw new Error(`Zone ${z} has too few rods`);
      best.kind = kind;
      picked.push(best);
    }
  }
  // Manual groups by core sector (1–8, counter-clockwise from +x).
  for (const r of rods) if (r.kind === 'RR') r.group = 1 + Math.min(7, Math.floor(angleOf(r.x, r.y) / (Math.PI / 4)));
  return rods;
}

export const RODS: readonly RodDef[] = buildLattice();

/** The one rod without a mirror partner, at the centre of the core. */
export const CENTRE_ROD = RODS.find((r) => r.x === 0 && r.y === 0)!.i;

/**
 * The zones a rod's absorber covers, with weights: its own zone, except the
 * centre rod, which sits where the four inner zones meet and covers a quarter
 * of each (so the core stays symmetric under a half turn).
 */
export const rodZones = (i: number): [number, number][] => (i === CENTRE_ROD ? [0, 1, 2, 3].map((z) => [z, 0.25]) : [[RODS[i]!.zone, 1]]);

/** Effective rods per zone (the centre rod counts a quarter in each inner zone). */
export const RODS_PER_ZONE: readonly number[] = Array.from({ length: ZONES }, (_, z) =>
  RODS.reduce((n, r) => n + (rodZones(r.i).find(([q]) => q === z)?.[1] ?? 0), 0),
);

// ---------------------------------------------------------------- Mesh cells

/**
 * The nodal mesh splits each control zone into an inner and an outer half of
 * equal area: cell 2z is zone z's inner half, 2z + 1 its outer half. Every
 * cell is an annular sector (r0–r1, a0–a1).
 */
export const SPLIT_INNER = INNER_RADIUS / Math.SQRT2;
export const SPLIT_OUTER = Math.sqrt((CORE_RADIUS ** 2 + INNER_RADIUS ** 2) / 2);
export const CELL_AREA = ZONE_AREA / 2;
export const cellZone = (c: number) => c >> 1;
export const oppositeCell = (c: number) => 2 * oppositeZone(c >> 1) + (c & 1);
/** Cell of a point in zone `zone`. */
export const cellOf = (zone: number, x: number, y: number) => 2 * zone + (Math.hypot(x, y) >= (zone < 4 ? SPLIT_INNER : SPLIT_OUTER) ? 1 : 0);

export interface CellGeometry {
  r0: number;
  r1: number;
  a0: number;
  a1: number;
  /** Centroid, m. */
  x: number;
  y: number;
}
export const CELL_GEOMETRY: readonly CellGeometry[] = Array.from({ length: CELLS }, (_, c) => {
  const z = cellZone(c);
  const outer = (c & 1) === 1;
  const [a0, da] = z < 4 ? [(z * Math.PI) / 2, Math.PI / 2] : [((z - 4) * Math.PI) / 4, Math.PI / 4];
  const [r0, r1] = z < 4 ? (outer ? [SPLIT_INNER, INNER_RADIUS] : [0, SPLIT_INNER]) : outer ? [SPLIT_OUTER, CORE_RADIUS] : [INNER_RADIUS, SPLIT_OUTER];
  // Centroid of an annular sector.
  const rc = ((2 / 3) * (r1 ** 3 - r0 ** 3)) / (r1 ** 2 - r0 ** 2) * (Math.sin(da / 2) / (da / 2));
  const am = a0 + da / 2;
  return { r0, r1, a0, a1: a0 + da, x: rc * Math.cos(am), y: rc * Math.sin(am) };
});

/** The cells a rod's absorber covers, with weights (the centre rod: a quarter of each of the four innermost cells). */
export const rodCells = (i: number): [number, number][] =>
  i === CENTRE_ROD ? [0, 1, 2, 3].map((z) => [2 * z, 0.25]) : [[cellOf(RODS[i]!.zone, RODS[i]!.x, RODS[i]!.y), 1]];

/** Effective rods per cell. */
export const RODS_PER_CELL: readonly number[] = Array.from({ length: CELLS }, (_, c) => RODS.reduce((n, r) => n + (rodCells(r.i).find(([q]) => q === c)?.[1] ?? 0), 0));
if (RODS_PER_CELL.some((n) => !(n > 0))) throw new Error('Every mesh cell needs at least one rod');

export const RR_GROUPS = 8;

/**
 * Manual rods kept fully inserted in the reference operating pattern (about a
 * fifth of each zone's manual rods, spread out within the zone and mirrored
 * into the opposite zone so the pattern stays symmetric under a half turn).
 * They provide most of the operational reactivity margin at power.
 */
function referenceDeepRods(fraction = 0.1): Set<number> {
  const deep = new Set<number>();
  const byPos = new Map(RODS.map((r) => [`${Math.round(r.x * 100)},${Math.round(r.y * 100)}`, r]));
  const mirror = (r: RodDef) => byPos.get(`${Math.round(-r.x * 100)},${Math.round(-r.y * 100)}`)!;
  for (const z of [0, 1, 4, 5, 6, 7]) {
    const rr = RODS.filter((r) => r.zone === z && r.kind === 'RR');
    const want = Math.round(rr.length * fraction);
    const picked: RodDef[] = [];
    const c = ZONE_CENTROIDS[z]!;
    for (let n = 0; n < want; n++) {
      let best: RodDef | undefined;
      let bestScore = -Infinity;
      for (const r of rr) {
        if (picked.includes(r) || mirror(r).kind !== 'RR') continue;
        const score = picked.length ? Math.min(...picked.map((p) => Math.hypot(p.x - r.x, p.y - r.y))) : -Math.hypot(r.x - c.x, r.y - c.y);
        if (score > bestScore + 1e-9) {
          bestScore = score;
          best = r;
        }
      }
      if (!best) break;
      picked.push(best);
      deep.add(best.i);
      deep.add(mirror(best).i);
    }
  }
  return deep;
}

export const REFERENCE_DEEP_RODS: ReadonlySet<number> = referenceDeepRods();

/**
 * The other manual rods as half-turn mirror pairs, in an order that spreads
 * them over the core (farthest-point sampling from the centre). Starting
 * states with less reactivity to spare insert these pairs fully, in order,
 * rather than pushing every rod a little deeper from the top.
 */
function insertionPairs(): [number, number][] {
  const byPos = new Map(RODS.map((r) => [`${Math.round(r.x * 100)},${Math.round(r.y * 100)}`, r]));
  const mirror = (r: RodDef) => byPos.get(`${Math.round(-r.x * 100)},${Math.round(-r.y * 100)}`)!;
  const free = RODS.filter((r) => r.kind === 'RR' && !REFERENCE_DEEP_RODS.has(r.i) && mirror(r).kind === 'RR' && (r.x > 0 || (r.x === 0 && r.y > 0)));
  const order: RodDef[] = [];
  const deep = RODS.filter((r) => REFERENCE_DEEP_RODS.has(r.i));
  while (free.length) {
    let bestK = 0;
    let bestScore = -Infinity;
    free.forEach((r, k) => {
      const placed = [...deep, ...order, ...order.map(mirror)];
      const score = placed.length ? Math.min(...placed.map((p) => Math.hypot(p.x - r.x, p.y - r.y))) : -Math.hypot(r.x, r.y);
      if (score > bestScore + 1e-9) {
        bestScore = score;
        bestK = k;
      }
    });
    order.push(free.splice(bestK, 1)[0]!);
  }
  return order.map((r) => [r.i, mirror(r).i]);
}

export const INSERTION_PAIRS: readonly [number, number][] = insertionPairs();
