/**
 * Graded core damage (R11). Each node's hottest channel (a hot-channel factor
 * above the node average) is followed through the stages an RBMK's design
 * considered:
 *
 * - **Dryout**: local steam quality above a critical quality that falls as
 *   the mass flux rises. Heat transfer from the cladding collapses.
 * - **Cladding failure**: cladding above 1200 °C, or the fuel's enthalpy above
 *   the failure threshold in a fast excursion. Irreversible; activity release.
 * - **Fuel fragmentation**: radially averaged fuel enthalpy above about
 *   960 J/g (230 cal/g). Every channel in the node's cell ruptures.
 * - **Pressure-tube rupture**: failed cladding in dryout for long enough to
 *   overheat the tube ruptures channels one at a time.
 * - **Reactor-space overpressure**: more ruptured channels than the reactor
 *   space can vent lifts the upper plate. The core is destroyed and the run ends.
 */
import type { StepContext } from '../../engine/types';
import { CELLS, FUEL_CHANNELS, HALF_RATED_FLOW } from '../params';
import { NODE_RATED_MW } from './channels';
import { nodeHeatMW, nodeQuality, type CoreState } from './core';
import { cellZone, zoneHalf } from './lattice';
import { NODES } from './nodal';
import type { Unit2State } from './state';

/** Hottest channel in a node relative to the node average (heat and excess temperatures). */
export const HOT_CHANNEL_FACTOR = 1.3;
/** Critical (dryout) quality at rated mass flux; it rises as the flux falls (× (G/G₀)^−0.4), within limits. */
export const CRITICAL_QUALITY = 0.45;
/** Cladding film ΔT at rated node heat: nucleate boiling, and film boiling after dryout, K. */
const FILM_DT_WET = 8;
const FILM_DT_DRY = 450;
const CLAD_TAU = 2; // s
export const CLAD_FAILURE_TEMP = 1200; // °C
/** Fuel enthalpy (radially averaged, above 25 °C) at cladding failure and at fragmentation, J/g. */
export const CLAD_FAILURE_ENTHALPY = 600;
export const FRAGMENTATION_ENTHALPY = 960;
/** Failed cladding in dryout this long ruptures the hot channel's pressure tube, s. */
const TUBE_RUPTURE_TIME = 20;
/** Ruptured channels the reactor-space relief can vent. */
export const REACTOR_SPACE_CAPACITY = 3;
export const CHANNELS_PER_CELL = Math.round(FUEL_CHANNELS / CELLS);
/** Below this hot-channel fuel temperature the enthalpy is far below any threshold, °C. */
const ENTHALPY_CHECK_TEMP = 1800;
const CELL_HALF = Array.from({ length: CELLS }, (_, cell) => zoneHalf(cellZone(cell)));

export interface DamageState {
  destroyed: boolean;
  cause: string;
  time: number;
  peakPower: number;
  /** Per node: hot-channel cladding temperature (°C), dryout and failed seconds, failed cladding, fragmented fuel. */
  clad: number[];
  dryout: boolean[];
  tubeTimer: number[];
  cladFailed: boolean[];
  fragmented: boolean[];
  /** Ruptured channels. */
  ruptured: number;
  /** Highest hot-channel fuel enthalpy so far, J/g. */
  peakEnthalpy: number;
}

export function newDamage(c: Pick<CoreState, 'coolant'>): DamageState {
  return {
    destroyed: false,
    cause: '',
    time: 0,
    peakPower: 0,
    clad: [...c.coolant],
    dryout: new Array<boolean>(NODES).fill(false),
    tubeTimer: new Array<number>(NODES).fill(0),
    cladFailed: new Array<boolean>(NODES).fill(false),
    fragmented: new Array<boolean>(NODES).fill(false),
    ruptured: 0,
    peakEnthalpy: 0,
  };
}

/** Bring a damage section from an older save (or an older shape) up to date. */
export function ensureDamage(s: Unit2State): DamageState {
  const d = s.damage as Partial<DamageState> & { destroyed: boolean };
  if (!Array.isArray(d.clad) || d.clad.length !== NODES) s.damage = { ...newDamage(s.core), destroyed: d.destroyed, cause: d.cause ?? '', time: d.time ?? 0, peakPower: d.peakPower ?? 0 };
  return s.damage;
}

/** UO₂ enthalpy above 25 °C, J/g, with the heat of fusion spread over 3120–3220 K. */
export function fuelEnthalpy(tC: number): number {
  const T = tC + 273.15;
  const sens = (t: number) => 0.24 * (t - 298) + 0.000015 * (t * t - 298 * 298);
  if (T <= 3120) return sens(Math.max(298, T));
  return sens(3120) + 277 * Math.min(1, (T - 3120) / 100) + 0.5 * Math.max(0, T - 3220);
}

/** Hottest channel fuel temperature in a node, °C. */
const hotFuel = (c: CoreState, i: number) => c.coolant[i]! + (c.fuel[i]! - c.coolant[i]!) * HOT_CHANNEL_FACTOR;

export const nodeEnthalpy = (c: CoreState, i: number) => fuelEnthalpy(hotFuel(c, i));

/** Advance the damage state after a core step. A ruptured channel trips AZ-5 (protection.ts). */
export function stepDamage(s: Unit2State, dt: number, ctx: StepContext): void {
  const d = ensureDamage(s);
  const c = s.core;
  const say = (text: string) => ctx.emit({ kind: 'message', text });
  const fClad = 1 - Math.exp(-dt / CLAD_TAU);
  let newlyFailed = 0;
  let newlyFragmented = 0;
  let ruptures = 0;
  // Critical quality per half (each half's loop flow is shared by its cells), rising as the mass flux falls.
  const xCrit = [0, 1].map((h) => Math.min(0.9, Math.max(0.2, CRITICAL_QUALITY * Math.max(0.02, c.bc.flow[h]! / HALF_RATED_FLOW) ** -0.4)));
  let hottest = -Infinity;
  for (let i = 0; i < NODES; i++) {
    const qHot = (Math.max(0, nodeHeatMW[i]!) / NODE_RATED_MW) * HOT_CHANNEL_FACTOR;
    const xHot = nodeQuality[i]! * HOT_CHANNEL_FACTOR;
    d.dryout[i] = qHot > 0.05 && xHot > xCrit[CELL_HALF[i % CELLS]!]!;
    const target = c.coolant[i]! + (d.dryout[i] ? FILM_DT_DRY : FILM_DT_WET) * qHot;
    d.clad[i] = d.clad[i]! + (target - d.clad[i]!) * fClad;

    // Enthalpy is monotonic in temperature: only nodes hot enough to matter are converted.
    const tHot = hotFuel(c, i);
    if (tHot > hottest) hottest = tHot;
    const h = tHot > ENTHALPY_CHECK_TEMP ? fuelEnthalpy(tHot) : 0;
    if (!d.cladFailed[i] && (d.clad[i]! > CLAD_FAILURE_TEMP || h > CLAD_FAILURE_ENTHALPY)) {
      d.cladFailed[i] = true;
      newlyFailed++;
    }
    if (!d.fragmented[i] && h > FRAGMENTATION_ENTHALPY) {
      d.fragmented[i] = true;
      newlyFragmented++;
      ruptures += CHANNELS_PER_CELL;
    }
    // Failed cladding in dryout overheats the pressure tube of the hot channel.
    if (d.cladFailed[i] && d.dryout[i]) {
      d.tubeTimer[i]! += dt;
      if (d.tubeTimer[i]! >= TUBE_RUPTURE_TIME) {
        d.tubeTimer[i] = 0;
        ruptures++;
      }
    }
  }
  d.peakEnthalpy = Math.max(d.peakEnthalpy, fuelEnthalpy(hottest));
  if (newlyFailed) say(`FUEL CLADDING FAILED in ${newlyFailed} node${newlyFailed > 1 ? 's' : ''}: activity release to the circuit`);
  if (newlyFragmented) say(`FUEL FRAGMENTED in ${newlyFragmented} node${newlyFragmented > 1 ? 's' : ''}`);
  if (ruptures) {
    d.ruptured += ruptures;
    say(`PRESSURE-TUBE RUPTURE: ${d.ruptured} channel${d.ruptured > 1 ? 's' : ''} ruptured`);
  }
  if (!d.destroyed && d.ruptured > REACTOR_SPACE_CAPACITY) {
    d.destroyed = true;
    d.time = s.time;
    d.cause = `${d.ruptured} fuel channels ruptured (more than the reactor space can vent): the upper plate lifted. Peak power about ${Math.round(d.peakPower * 100)} % of rated, hottest fuel ${Math.round(d.peakEnthalpy)} J/g`;
    say(`CORE DESTROYED: ${d.cause}`);
    ctx.emit({ kind: 'slowdown', reason: 'Core destroyed' });
  }
}

/** Summary counts for the tags. */
export function damageSummary(d: DamageState) {
  const count = (a: boolean[]) => a.reduce((n, v) => n + (v ? 1 : 0), 0);
  return {
    dryout: count(d.dryout),
    cladFailed: count(d.cladFailed),
    fragmented: count(d.fragmented),
    cladMax: d.clad.reduce((m, v) => Math.max(m, v), -Infinity),
  };
}
