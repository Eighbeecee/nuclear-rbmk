/**
 * Fuel channels: a heat balance along each zone's average channel. Water
 * enters subcooled at the bottom (drum water mixed with feedwater), heats,
 * boils, and the void fraction follows from the steam quality with a fixed
 * slip ratio. Each half of the core is fed by its own loop (pressure, flow,
 * inlet enthalpy). Void and coolant temperature lag the balance by VOID_TAU.
 */
import { AXIAL_NODES, CHANNEL_HEAD, SUBCOOLED_BOILING, FEED_TEMP, HALF_RATED_FLOW, RATED_THERMAL_MW, VOID_SLIP, VOID_TAU, CELLS } from '../params';
import { hL, satP, type Saturation, tFromHL } from '../water/water';
import { cellZone, zoneHalf } from './lattice';

export const H_FEED = hL(FEED_TEMP);
export const NODE_RATED_MW = RATED_THERMAL_MW / (CELLS * AXIAL_NODES);
/** Mesh cells per half of the core. */
export const CELLS_PER_HALF = CELLS / 2;

/** Boundary conditions from each loop (index 0 = left half / loop 1, 1 = right half / loop 2). */
export interface ChannelBC {
  /** Drum pressure, MPa. */
  p: [number, number];
  /** Channel inlet enthalpy, kJ/kg. */
  hIn: [number, number];
  /** Flow through the half's channels, kg/s. */
  flow: [number, number];
}

/** Saturation where the channels boil: drum pressure plus the static and friction head. */
export const channelSat = (pDrum: number, out?: Saturation) => satP(pDrum + CHANNEL_HEAD, out);

/** Void fraction from steam quality at a saturation state (slip model). */
export function voidFraction(x: number, sat: Saturation): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x / (x + (1 - x) * (sat.vf / sat.vg) * VOID_SLIP);
}

/** Inlet enthalpy: drum water mixed with `feed` kg/s of feedwater in a loop flow `flow`. */
export function mixedInlet(pDrum: number, feed: number, flow: number): number {
  const hf = satP(pDrum).hf;
  const w = Math.max(1, flow);
  return hf - (Math.min(Math.max(0, feed), w) / w) * (hf - H_FEED);
}

/**
 * Inlet enthalpy at steady state: feedwater replaces the steam made by
 * `heatMW` (core plus pump heat, less cooldown) in a half's loop.
 */
export function steadyInlet(pDrum: number, heatMW: number, flow: number): number {
  const s = satP(pDrum);
  return mixedInlet(pDrum, (Math.max(0, heatMW) * 1000) / (s.hg - H_FEED), flow);
}

const sats: [Saturation, Saturation] = [{} as Saturation, {} as Saturation];

/**
 * Steady coolant state for the node heat (MW per node, index k·CELLS + c).
 * Fills node coolant temperature (°C) and void, and per-half outlet quality.
 */
export function channelBalance(heatMW: ArrayLike<number>, bc: ChannelBC, tOut: Float64Array, voidOut: Float64Array, quality?: [number, number], xOut?: Float64Array): void {
  channelSat(bc.p[0], sats[0]);
  channelSat(bc.p[1], sats[1]);
  if (quality) quality.fill(0);
  for (let z = 0; z < CELLS; z++) {
    const half = zoneHalf(cellZone(z));
    const sat = sats[half];
    const hfg = sat.hg - sat.hf;
    const flow = Math.max(HALF_RATED_FLOW * 0.005, bc.flow[half]) / CELLS_PER_HALF; // kg/s per cell
    let h = bc.hIn[half];
    for (let k = 0; k < AXIAL_NODES; k++) {
      const i = k * CELLS + z;
      const q = (heatMW[i]! * 1000) / flow; // kJ/kg across the node
      const hMid = h + q / 2;
      h += q;
      const x = (hMid - sat.hf) / hfg;
      if (xOut) xOut[i] = x;
      // Subcooled boiling: bubbles form on the fuel before the bulk water saturates, from a
      // departure quality that deepens with the heat flux (a Levy-type profile fit).
      const xd = -SUBCOOLED_BOILING * Math.max(0, heatMW[i]!) / NODE_RATED_MW;
      const xFlow = xd < -1e-9 ? (x > xd ? x - xd * Math.exp(x / xd - 1) : 0) : Math.max(0, x);
      tOut[i] = x <= 0 ? Math.min(sat.t, tFromHL(hMid)) : sat.t;
      voidOut[i] = xFlow > 0 ? voidFraction(xFlow, sat) : 0;
    }
    if (quality) quality[half] += (h - sat.hf) / hfg / CELLS_PER_HALF;
  }
}

/** Relax node coolant temperature and void towards the balance. */
export function relaxCoolant(t: number[], v: number[], tEq: Float64Array, vEq: Float64Array, dt: number): void {
  const f = 1 - Math.exp(-dt / VOID_TAU);
  for (let i = 0; i < t.length; i++) {
    t[i] = t[i]! + (tEq[i]! - t[i]!) * f;
    v[i] = v[i]! + (vEq[i]! - v[i]!) * f;
  }
}
