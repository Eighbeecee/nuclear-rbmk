/**
 * Coolant boundary for the neutronics (R1): an algebraic heat balance along
 * each zone's average channel at fixed flow. Water enters subcooled at the
 * bottom, heats, boils, and the void fraction follows from the steam quality
 * with a fixed slip ratio. Void and coolant temperature lag the balance by
 * VOID_TAU. The full circulation model (pumps, drums, flow) replaces this in R2.
 */
import { AXIAL_NODES, CHANNEL_PRESSURE, FEED_TEMP, RATED_FLOW, RATED_THERMAL_MW, VOID_SLIP, VOID_TAU, ZONES } from '../params';
import { hL, satP, tFromHL } from '../water/water';

const SAT = satP(CHANNEL_PRESSURE);
const RHO_RATIO = SAT.vf / SAT.vg; // ρg/ρl
const HFG = SAT.hg - SAT.hf;
const H_FEED = hL(FEED_TEMP);

/**
 * Channel inlet enthalpy, kJ/kg: loop water at `loopTemp` (saturated at power)
 * mixed with feedwater matching the steam produced by `thermalMW`.
 */
export function inletEnthalpy(thermalMW: number, loopTemp: number, flowFrac: number): number {
  const h = Math.min(SAT.hf, hL(loopTemp));
  const w = RATED_FLOW * Math.max(0.02, flowFrac);
  const feed = Math.max(0, thermalMW * 1000) / (SAT.hg - H_FEED); // kg/s of steam, replaced by feedwater
  return h - (Math.min(feed, w) / w) * (h - H_FEED);
}

/** Void fraction from steam quality (slip model). */
export function voidFraction(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x / (x + (1 - x) * RHO_RATIO * VOID_SLIP);
}

/**
 * Steady coolant state for given node heat (MW per node, index k·ZONES + z),
 * inlet temperature (°C) and flow fraction. Fills `tOut` (°C) and `voidOut`.
 */
export function channelBalance(heatMW: ArrayLike<number>, hIn: number, flowFrac: number, tOut: Float64Array, voidOut: Float64Array): void {
  const flow = (RATED_FLOW / ZONES) * Math.max(0.02, flowFrac); // kg/s per zone
  for (let z = 0; z < ZONES; z++) {
    let h = hIn;
    for (let k = 0; k < AXIAL_NODES; k++) {
      const i = k * ZONES + z;
      const q = (heatMW[i]! * 1000) / flow; // kJ/kg across the node
      const hMid = h + q / 2;
      h += q;
      const x = (hMid - SAT.hf) / HFG;
      if (x <= 0) {
        tOut[i] = tFromHL(hMid);
        voidOut[i] = 0;
      } else {
        tOut[i] = SAT.t;
        voidOut[i] = voidFraction(x);
      }
    }
  }
}

/** Mean channel outlet steam quality for the same balance (for display). */
export function outletQuality(heatMW: ArrayLike<number>, hIn: number, flowFrac: number): number {
  const flow = RATED_FLOW * Math.max(0.02, flowFrac);
  let q = 0;
  for (let i = 0; i < heatMW.length; i++) q += heatMW[i]!;
  return (hIn + (q * 1000) / flow - SAT.hf) / HFG;
}

/** Temperature of liquid at enthalpy h (capped at saturation). */
export const liquidTemp = (h: number) => Math.min(SAT.t, tFromHL(h));

export const SATURATION_TEMP = SAT.t;
export const NODE_RATED_MW = RATED_THERMAL_MW / (ZONES * AXIAL_NODES);

/** Relax node coolant temperature and void towards the balance. */
export function relaxCoolant(t: number[], v: number[], tEq: Float64Array, vEq: Float64Array, dt: number): void {
  const f = 1 - Math.exp(-dt / VOID_TAU);
  for (let i = 0; i < t.length; i++) {
    t[i] = t[i]! + (tEq[i]! - t[i]!) * f;
    v[i] = v[i]! + (vEq[i]! - v[i]!) * f;
  }
}
