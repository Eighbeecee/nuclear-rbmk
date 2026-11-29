/**
 * Water and steam properties from IAPWS-97 tables (see scripts/gen_water_tables.py).
 * Units: MPa, °C, kg/m³, m³/kg, kJ/kg, kJ/(kg·K).
 */
import {
  LIQ_CP,
  LIQ_H,
  LIQ_RHO,
  LIQ_T,
  SAT_HF,
  SAT_HG,
  SAT_P,
  SAT_T,
  SAT_UF,
  SAT_UG,
  SAT_VF,
  SAT_VG,
} from './tables';

// ---------------------------------------------------------------- Saturation (by pressure)
const LN_P0 = Math.log(SAT_P[0]!);
const LN_P1 = Math.log(SAT_P[SAT_P.length - 1]!);
const SAT_N = SAT_P.length;
export const P_MIN = SAT_P[0]!;
export const P_MAX = SAT_P[SAT_N - 1]!;

export interface Saturation {
  p: number;
  t: number;
  vf: number;
  vg: number;
  uf: number;
  ug: number;
  hf: number;
  hg: number;
}

/** Saturation properties at pressure `p` (clamped to the table range). */
export function satP(p: number, out: Saturation = {} as Saturation): Saturation {
  const pc = Math.min(P_MAX, Math.max(P_MIN, p));
  const pos = ((Math.log(pc) - LN_P0) / (LN_P1 - LN_P0)) * (SAT_N - 1);
  const i = Math.min(SAT_N - 2, Math.max(0, Math.floor(pos)));
  const f = pos - i;
  const lerp = (a: number[]) => a[i]! + (a[i + 1]! - a[i]!) * f;
  out.p = pc;
  out.t = lerp(SAT_T);
  out.vf = lerp(SAT_VF);
  // vg varies roughly as 1/p; interpolate in log space for accuracy at low pressure.
  out.vg = Math.exp(Math.log(SAT_VG[i]!) + (Math.log(SAT_VG[i + 1]!) - Math.log(SAT_VG[i]!)) * f);
  out.uf = lerp(SAT_UF);
  out.ug = lerp(SAT_UG);
  out.hf = lerp(SAT_HF);
  out.hg = lerp(SAT_HG);
  return out;
}

export const tsat = (p: number) => satP(p).t;

/** Saturation pressure at temperature `t` °C. */
export function psat(t: number): number {
  if (t <= SAT_T[0]!) return SAT_P[0]!;
  if (t >= SAT_T[SAT_N - 1]!) return SAT_P[SAT_N - 1]!;
  let lo = 0;
  let hi = SAT_N - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (SAT_T[mid]! <= t) lo = mid;
    else hi = mid;
  }
  const f = (t - SAT_T[lo]!) / (SAT_T[hi]! - SAT_T[lo]!);
  return Math.exp(Math.log(SAT_P[lo]!) + (Math.log(SAT_P[hi]!) - Math.log(SAT_P[lo]!)) * f);
}

// ---------------------------------------------------------------- Compressed liquid (RCS)
const LIQ_T0 = LIQ_T[0]!;
const LIQ_DT = LIQ_T[1]! - LIQ_T[0]!;
const LIQ_N = LIQ_T.length;

function liqIndex(t: number): [number, number] {
  const pos = (t - LIQ_T0) / LIQ_DT;
  const i = Math.min(LIQ_N - 2, Math.max(0, Math.floor(pos)));
  return [i, pos - i];
}

/** Liquid density at RCS pressure, kg/m³. Extrapolates linearly beyond the table. */
export function rhoL(t: number): number {
  const [i, f] = liqIndex(t);
  return LIQ_RHO[i]! + (LIQ_RHO[i + 1]! - LIQ_RHO[i]!) * f;
}

/** Liquid specific enthalpy at RCS pressure, kJ/kg. */
export function hL(t: number): number {
  const [i, f] = liqIndex(t);
  return LIQ_H[i]! + (LIQ_H[i + 1]! - LIQ_H[i]!) * f;
}

/** Liquid specific heat at RCS pressure, kJ/(kg·K). Consistent with the slope of `hL`. */
export function cpL(t: number): number {
  const [i] = liqIndex(t);
  return (LIQ_H[i + 1]! - LIQ_H[i]!) / LIQ_DT;
}

/** Temperature from liquid enthalpy (inverse of `hL`). */
export function tFromHL(h: number): number {
  let lo = 0;
  let hi = LIQ_N - 1;
  if (h <= LIQ_H[0]!) return LIQ_T0 + (h - LIQ_H[0]!) / cpL(LIQ_T0);
  if (h >= LIQ_H[hi]!) return LIQ_T[hi]! + (h - LIQ_H[hi]!) / cpL(LIQ_T[hi]!);
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (LIQ_H[mid]! <= h) lo = mid;
    else hi = mid;
  }
  return LIQ_T[lo]! + ((h - LIQ_H[lo]!) / (LIQ_H[hi]! - LIQ_H[lo]!)) * LIQ_DT;
}

/** Tabulated cp, for reference (the model uses the enthalpy-consistent `cpL`). */
export function cpTable(t: number): number {
  const [i, f] = liqIndex(t);
  return LIQ_CP[i]! + (LIQ_CP[i + 1]! - LIQ_CP[i]!) * f;
}

// ---------------------------------------------------------------- Two-phase equilibrium volume

export interface TwoPhaseState {
  /** Pressure, MPa. */
  p: number;
  /** Temperature, °C. */
  t: number;
  /** Steam mass quality (0..1); < 0 means water-solid. */
  x: number;
  /** Liquid volume fraction (0..1). */
  liquidFrac: number;
}

const BULK_MODULUS = 1500; // MPa, for a water-solid volume
const scratch: Saturation = {} as Saturation;

/**
 * Solve a closed volume `vol` (m³) holding mass `m` (kg) with internal energy
 * `u` (kJ) for saturated equilibrium pressure. `pGuess` speeds up the search.
 * Handles the water-solid case with a stiff compressed-liquid approximation.
 */
export function solveTwoPhase(m: number, u: number, vol: number, pGuess = 15): TwoPhaseState {
  const v = vol / m;
  const e = u / m;
  // g(lnP) = x from energy − x from volume; decreasing in P.
  const g = (lnp: number) => {
    const s = satP(Math.exp(lnp), scratch);
    return (e - s.uf) / (s.ug - s.uf) - (v - s.vf) / (s.vg - s.vf);
  };
  const lnMin = Math.log(P_MIN);
  const lnMax = Math.log(P_MAX);
  let lo = Math.log(Math.min(P_MAX, Math.max(P_MIN, pGuess))) - 0.02;
  let hi = lo + 0.04;
  let glo = g(lo);
  let ghi = g(hi);
  // Expand the bracket until the sign changes (g decreasing: glo > 0 > ghi).
  while (glo < 0 && lo > lnMin) {
    hi = lo;
    ghi = glo;
    lo = Math.max(lnMin, lo - 0.3);
    glo = g(lo);
  }
  while (ghi > 0 && hi < lnMax) {
    lo = hi;
    glo = ghi;
    hi = Math.min(lnMax, hi + 0.3);
    ghi = g(hi);
  }
  let lnp: number;
  if (glo >= 0 && ghi <= 0) {
    // Illinois-style regula falsi with bisection safeguard.
    let side = 0;
    lnp = lo;
    for (let k = 0; k < 60; k++) {
      lnp = (lo * ghi - hi * glo) / (ghi - glo);
      if (!(lnp > lo && lnp < hi)) lnp = 0.5 * (lo + hi);
      const gm = g(lnp);
      if (Math.abs(gm) < 1e-12 || hi - lo < 1e-12) break;
      if (gm > 0) {
        lo = lnp;
        glo = gm;
        if (side === 1) ghi /= 2;
        side = 1;
      } else {
        hi = lnp;
        ghi = gm;
        if (side === -1) glo /= 2;
        side = -1;
      }
    }
  } else {
    lnp = glo < 0 ? lnMin : lnMax;
  }
  const s = satP(Math.exp(lnp), scratch);
  const x = (v - s.vf) / (s.vg - s.vf);
  if (x >= 0) {
    const xc = Math.min(1, x);
    return { p: s.p, t: s.t, x: xc, liquidFrac: Math.max(0, ((1 - xc) * m * s.vf) / vol) };
  }
  // Water-solid: temperature from energy (u ≈ u_f(T)), pressure from compression.
  let plo = lnMin;
  let phi = lnMax;
  for (let k = 0; k < 50; k++) {
    const mid = 0.5 * (plo + phi);
    if (satP(Math.exp(mid), scratch).uf < e) plo = mid;
    else phi = mid;
  }
  const sl = satP(Math.exp(plo), scratch);
  const p = Math.min(25, sl.p + (BULK_MODULUS * (sl.vf - v)) / sl.vf);
  return { p, t: sl.t, x: -1, liquidFrac: 1 };
}

/** Mass and internal energy of a saturated volume at pressure `p` with liquid volume fraction `lf`. */
export function saturatedContents(p: number, lf: number, vol: number): { m: number; u: number } {
  const s = satP(p);
  const mf = (lf * vol) / s.vf;
  const mg = ((1 - lf) * vol) / s.vg;
  return { m: mf + mg, u: mf * s.uf + mg * s.ug };
}
