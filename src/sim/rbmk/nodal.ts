/**
 * Coarse-mesh one-group diffusion on 12 radial zones × 16 axial nodes:
 *
 *   −∇·D∇φ + Σa φ = λ νΣf φ,   λ = 1/k_eff.
 *
 * Finite volumes: every node has the same volume (equal-area zones, equal
 * heights), neighbours couple through D × interface area / centroid distance,
 * and boundary nodes leak through an extrapolated boundary. Nodes are numbered
 * axial-major (i = k·12 + z), so the matrix is banded with half-bandwidth 12
 * and the shifted (Wielandt) eigenvalue problem is solved directly with a
 * banded Cholesky factorisation: a full solve costs a fraction of a millisecond.
 *
 * Between solves, reactivity follows first-order perturbation theory using
 * the last flux (the operator is symmetric, so the flux is its own adjoint).
 */
import { AXIAL_NODES, CORE_HEIGHT, CORE_RADIUS, EXTRAPOLATION_AXIAL, EXTRAPOLATION_RADIAL, MIGRATION_AREA, ZONES } from '../params';
import { INNER_RADIUS, ZONE_AREA, ZONE_CENTROIDS } from './lattice';

export const NODES = ZONES * AXIAL_NODES;
const BAND = ZONES; // half-bandwidth
const DZ = CORE_HEIGHT / AXIAL_NODES;
/** Diffusion coefficient for Σa₀ = 1 (m). */
const D = MIGRATION_AREA;

export const nodeIndex = (k: number, z: number) => k * ZONES + z;

// ---------------------------------------------------------------- Geometry (couplings per node face)

interface Coupling {
  a: number;
  b: number;
  c: number;
}

function buildCouplings(): { couplings: Coupling[]; leak: Float64Array } {
  const dist = (z1: number, z2: number) => Math.hypot(ZONE_CENTROIDS[z1]!.x - ZONE_CENTROIDS[z2]!.x, ZONE_CENTROIDS[z1]!.y - ZONE_CENTROIDS[z2]!.y);
  // Radial interfaces within one axial level: [z1, z2, interface length].
  const radial: [number, number, number][] = [];
  for (let q = 0; q < 4; q++) {
    radial.push([q, (q + 1) % 4, INNER_RADIUS]);
    radial.push([q, 4 + 2 * q, (INNER_RADIUS * Math.PI) / 4]);
    radial.push([q, 5 + 2 * q, (INNER_RADIUS * Math.PI) / 4]);
  }
  for (let s = 0; s < 8; s++) radial.push([4 + s, 4 + ((s + 1) % 8), CORE_RADIUS - INNER_RADIUS]);
  const couplings: Coupling[] = [];
  const leak = new Float64Array(NODES);
  for (let k = 0; k < AXIAL_NODES; k++) {
    for (const [z1, z2, len] of radial) couplings.push({ a: nodeIndex(k, z1), b: nodeIndex(k, z2), c: (D * len * DZ) / dist(z1, z2) });
    for (let z = 0; z < ZONES; z++) {
      const i = nodeIndex(k, z);
      if (k + 1 < AXIAL_NODES) couplings.push({ a: i, b: nodeIndex(k + 1, z), c: (D * ZONE_AREA) / DZ });
      // Top and bottom of the core.
      if (k === 0 || k === AXIAL_NODES - 1) leak[i]! += (D * ZONE_AREA) / (DZ / 2 + EXTRAPOLATION_AXIAL);
      // Outer edge of the core.
      if (z >= 4) {
        const rc = Math.hypot(ZONE_CENTROIDS[z]!.x, ZONE_CENTROIDS[z]!.y);
        leak[i]! += (D * ((CORE_RADIUS * Math.PI) / 4) * DZ) / (CORE_RADIUS - rc + EXTRAPOLATION_RADIAL);
      }
    }
  }
  return { couplings, leak };
}

const GEOM = buildCouplings();
/** Node volume, m³ (all equal). */
export const NODE_VOLUME = ZONE_AREA * DZ;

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
