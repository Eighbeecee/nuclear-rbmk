/**
 * Coarse-mesh one-group diffusion on 24 radial cells × 32 axial nodes:
 *
 *   −∇·D∇φ + Σa φ = λ νΣf φ,   λ = 1/k_eff.
 *
 * Finite volumes: every node has the same volume (equal-area cells, equal
 * heights). The cells are annular sectors (each control zone split into an
 * inner and an outer half, lattice.ts); neighbours couple through
 * D × interface area / centroid distance, and boundary nodes leak through an
 * extrapolated boundary. Nodes are numbered axial-major (i = k·24 + c), so
 * the matrix is banded with half-bandwidth 24 and the shifted (Wielandt)
 * eigenvalue problem is solved directly with a banded Cholesky factorisation:
 * a full solve costs about a millisecond.
 *
 * Between solves, reactivity follows first-order perturbation theory using
 * the last flux (the operator is symmetric, so the flux is its own adjoint).
 */
import { AXIAL_NODES, CELLS, CORE_HEIGHT, CORE_RADIUS, EXTRAPOLATION_AXIAL, EXTRAPOLATION_RADIAL, MIGRATION_AREA } from '../params';
import { CELL_AREA, CELL_GEOMETRY } from './lattice';

export const NODES = CELLS * AXIAL_NODES;
const BAND = CELLS; // half-bandwidth
const DZ = CORE_HEIGHT / AXIAL_NODES;
/** Diffusion coefficient for Σa₀ = 1 (m). */
const D = MIGRATION_AREA;

export const nodeIndex = (k: number, c: number) => k * CELLS + c;

// ---------------------------------------------------------------- Geometry (couplings per node face)

interface Coupling {
  a: number;
  b: number;
  c: number;
}

const TWO_PI = 2 * Math.PI;
const EPS = 1e-9;
/** Overlap of two angular intervals (radians, possibly wrapping), as a length in radians. */
function angularOverlap(a0: number, a1: number, b0: number, b1: number): number {
  let best = 0;
  for (const shift of [-TWO_PI, 0, TWO_PI]) best = Math.max(best, Math.min(a1, b1 + shift) - Math.max(a0, b0 + shift));
  return best;
}
const sameAngle = (x: number, y: number) => Math.abs(((x - y) % TWO_PI + TWO_PI) % TWO_PI) < EPS || Math.abs(((x - y) % TWO_PI + TWO_PI) % TWO_PI - TWO_PI) < EPS;

/** Radial interfaces between cells of one level: [cell 1, cell 2, interface length]. */
export function cellInterfaces(): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let p = 0; p < CELLS; p++) {
    for (let q = p + 1; q < CELLS; q++) {
      const a = CELL_GEOMETRY[p]!;
      const b = CELL_GEOMETRY[q]!;
      // Side by side in one ring: they share a radial edge.
      if (Math.abs(a.r0 - b.r0) < EPS && Math.abs(a.r1 - b.r1) < EPS && (sameAngle(a.a1, b.a0) || sameAngle(b.a1, a.a0))) out.push([p, q, a.r1 - a.r0]);
      // One ring inside the other: they share an arc.
      const rb = Math.abs(a.r1 - b.r0) < EPS ? a.r1 : Math.abs(b.r1 - a.r0) < EPS ? b.r1 : NaN;
      if (Number.isFinite(rb)) {
        const ov = angularOverlap(a.a0, a.a1, b.a0, b.a1);
        if (ov > EPS) out.push([p, q, rb * ov]);
      }
    }
  }
  return out;
}

function buildCouplings(): { couplings: Coupling[]; leak: Float64Array } {
  const dist = (p: number, q: number) => Math.hypot(CELL_GEOMETRY[p]!.x - CELL_GEOMETRY[q]!.x, CELL_GEOMETRY[p]!.y - CELL_GEOMETRY[q]!.y);
  const radial = cellInterfaces();
  const couplings: Coupling[] = [];
  const leak = new Float64Array(NODES);
  for (let k = 0; k < AXIAL_NODES; k++) {
    for (const [p, q, len] of radial) couplings.push({ a: nodeIndex(k, p), b: nodeIndex(k, q), c: (D * len * DZ) / dist(p, q) });
    for (let c = 0; c < CELLS; c++) {
      const i = nodeIndex(k, c);
      if (k + 1 < AXIAL_NODES) couplings.push({ a: i, b: nodeIndex(k + 1, c), c: (D * CELL_AREA) / DZ });
      // Top and bottom of the core.
      if (k === 0 || k === AXIAL_NODES - 1) leak[i]! += (D * CELL_AREA) / (DZ / 2 + EXTRAPOLATION_AXIAL);
      // Outer edge of the core.
      const g = CELL_GEOMETRY[c]!;
      if (Math.abs(g.r1 - CORE_RADIUS) < EPS) {
        const rc = Math.hypot(g.x, g.y);
        leak[i]! += (D * CORE_RADIUS * (g.a1 - g.a0) * DZ) / (CORE_RADIUS - rc + EXTRAPOLATION_RADIAL);
      }
    }
  }
  return { couplings, leak };
}

const GEOM = buildCouplings();
/** Node volume, m³ (all equal). */
export const NODE_VOLUME = CELL_AREA * DZ;

// ---------------------------------------------------------------- Banded symmetric matrices

/** Lower band storage: m[i·(BAND+1) + (BAND − (i − j))] holds M[i][j] for j ∈ [i − BAND, i]. */
const W = BAND + 1;
const at = (i: number, j: number) => i * W + (BAND - (i - j));

/** M = A − μF for absorption `sa` and production `nf` (per node, per unit volume). */
function assemble(sa: ArrayLike<number>, nf: ArrayLike<number>, mu: number, m: Float64Array): void {
  m.fill(0);
  for (let i = 0; i < NODES; i++) m[at(i, i)] = (sa[i]! - mu * nf[i]!) * NODE_VOLUME + GEOM.leak[i]!;
  for (const { a, b, c } of GEOM.couplings) {
    const [i, j] = a > b ? [a, b] : [b, a];
    m[at(i, i)]! += c;
    m[at(j, j)]! += c;
    m[at(i, j)]! -= c;
  }
}

/** In-place banded Cholesky (L stored in the same layout). Returns false if not positive definite. */
function cholesky(m: Float64Array): boolean {
  for (let i = 0; i < NODES; i++) {
    const j0 = Math.max(0, i - BAND);
    for (let j = j0; j <= i; j++) {
      let s = m[at(i, j)]!;
      const k0 = Math.max(j0, j - BAND);
      for (let k = k0; k < j; k++) s -= m[at(i, k)]! * m[at(j, k)]!;
      if (i === j) {
        if (!(s > 0)) return false;
        m[at(i, i)] = Math.sqrt(s);
      } else m[at(i, j)] = s / m[at(j, j)]!;
    }
  }
  return true;
}

/** Solve L·Lᵀ·x = b in place (b becomes x). */
function cholSolve(l: Float64Array, b: Float64Array): void {
  for (let i = 0; i < NODES; i++) {
    let s = b[i]!;
    for (let k = Math.max(0, i - BAND); k < i; k++) s -= l[at(i, k)]! * b[k]!;
    b[i] = s / l[at(i, i)]!;
  }
  for (let i = NODES - 1; i >= 0; i--) {
    let s = b[i]!;
    for (let k = i + 1; k <= Math.min(NODES - 1, i + BAND); k++) s -= l[at(k, i)]! * b[k]!;
    b[i] = s / l[at(i, i)]!;
  }
}

// ---------------------------------------------------------------- Eigenvalue solve

export interface ShapeSolution {
  /** Flux, normalised so the volume-average fission density is 1. */
  phi: number[];
  /** Relative node fission power (core average 1). */
  power: number[];
  /** λ = 1/k_eff. */
  lambda: number;
  /** Cross sections the solution was computed for. */
  sa: number[];
  nf: number[];
}

const mat = new Float64Array(NODES * W);
const vx = new Float64Array(NODES);
const vy = new Float64Array(NODES);

/**
 * Solve for the fundamental mode, warm-started from `prev` (flux and λ).
 * Returns the solution; iterations stop at a relative change of `tol`.
 */
export function solveShape(sa: ArrayLike<number>, nf: ArrayLike<number>, prev?: { phi: ArrayLike<number>; lambda: number }, tol = 1e-7, maxIter = 200): ShapeSolution {
  let lambda = prev?.lambda ?? 1;
  if (prev) for (let i = 0; i < NODES; i++) vx[i] = prev.phi[i]!;
  else vx.fill(1);
  // Wielandt shift below the expected λ; widen it until the shifted matrix is positive definite.
  let shift = 2e-3;
  let mu = lambda - shift;
  for (;;) {
    assemble(sa, nf, mu, mat);
    if (cholesky(mat)) break;
    shift *= 4;
    mu = lambda - shift;
    if (shift > 10) throw new Error('Nodal solver: cannot bracket the fundamental mode');
  }
  for (let it = 0; it < maxIter; it++) {
    // y = (A − μF)⁻¹ F x;   y ≈ x / (λ − μ).
    for (let i = 0; i < NODES; i++) vy[i] = nf[i]! * NODE_VOLUME * vx[i]!;
    let fx = 0;
    for (let i = 0; i < NODES; i++) fx += vy[i]!;
    cholSolve(mat, vy);
    let fy = 0;
    for (let i = 0; i < NODES; i++) fy += nf[i]! * NODE_VOLUME * vy[i]!;
    const gamma = fy / fx;
    const newLambda = mu + 1 / gamma;
    // Normalise y to unit average fission density and measure the change.
    const scale = NODES / fy;
    let change = 0;
    for (let i = 0; i < NODES; i++) {
      const v = vy[i]! * scale;
      change = Math.max(change, Math.abs(v - vx[i]!) / Math.max(1e-12, Math.abs(v)));
      vx[i] = v;
    }
    const dl = Math.abs(newLambda - lambda);
    lambda = newLambda;
    if (it > 0 && dl < tol * 1e-2 && change < tol) break;
  }
  const phi = Array.from(vx);
  const power = phi.map((p, i) => p * nf[i]!);
  const mean = power.reduce((a, b) => a + b, 0) / NODES;
  for (let i = 0; i < NODES; i++) power[i] = power[i]! / mean;
  return { phi, power, lambda, sa: Array.from(sa), nf: Array.from(nf) };
}

/**
 * First-order reactivity change from the solution's cross sections to `sa`, `nf`:
 *   δρ = Σ φ² (λ δνΣf − δΣa) / Σ φ² νΣf.
 */
export function perturbation(sol: ShapeSolution, sa: ArrayLike<number>, nf: ArrayLike<number>): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < NODES; i++) {
    const p2 = sol.phi[i]! * sol.phi[i]!;
    num += p2 * (sol.lambda * (nf[i]! - sol.nf[i]!) - (sa[i]! - sol.sa[i]!));
    den += p2 * sol.nf[i]!;
  }
  return num / den;
}

/** Static reactivity (Δk/k) of the solution itself: ρ = 1 − λ. */
export const solutionReactivity = (sol: ShapeSolution) => 1 - sol.lambda;
