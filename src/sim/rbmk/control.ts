/**
 * Reactor control: rod selection and drive, the automatic power regulator
 * (global AR or local LAR), power reductions (stepbacks), re-cocking the
 * emergency rods, withdrawal interlocks and the SKALA computer's delayed
 * operational reactivity margin.
 */
import type { InputValues, StepContext } from '../../engine/types';
import {
  MAX_SELECTED_RODS,
  RATED_THERMAL_MW,
  REG_DEADBAND,
  REG_FULL_SPEED_ERROR,
  REG_RATE_TIME,
  ROD_DRIVE_SPEED,
  SKALA_PERIOD,
  SKALA_REQUEST_TIME,
  WITHDRAW_BLOCK_PERIOD,
} from '../params';
import { type CoreState, orm, type RodCommand } from './core';
import { RODS, RR_GROUPS } from './lattice';

// ---------------------------------------------------------------- Groups and modes

export const REG_OFF = 0;
export const REG_AR = 1;
export const REG_LAR = 2;
export const REG_MODE_OPTIONS = [
  { value: REG_OFF, label: 'Off' },
  { value: REG_AR, label: 'AR (global)' },
  { value: REG_LAR, label: 'LAR (local)' },
];

/** ROD.GROUP values: 0 drives the individually selected rods. */
export const GROUP_SELECTED = 0;
export const GROUP_ALL_MANUAL = 9;
export const GROUP_USP = 10;

const ids = (f: (r: (typeof RODS)[number]) => boolean) => RODS.filter(f).map((r) => r.i);
export const ROD_GROUPS: { value: number; label: string; short: string; rods: number[] }[] = [
  { value: GROUP_SELECTED, label: 'Selected rods', short: 'SEL', rods: [] },
  ...Array.from({ length: RR_GROUPS }, (_, g) => ({ value: g + 1, label: `Manual group ${g + 1}`, short: String(g + 1), rods: ids((r) => r.kind === 'RR' && r.group === g + 1) })),
  { value: GROUP_ALL_MANUAL, label: 'All manual rods', short: 'ALL', rods: ids((r) => r.kind === 'RR') },
  { value: GROUP_USP, label: 'Short absorbers (USP)', short: 'USP', rods: ids((r) => r.kind === 'USP') },
];
export const groupByValue = (v: number) => ROD_GROUPS.find((g) => g.value === v) ?? ROD_GROUPS[0]!;

const AR_RODS = ids((r) => r.kind === 'AR');
const LAR_RODS = ids((r) => r.kind === 'LAR');
const AZ_RODS = ids((r) => r.kind === 'AZ');
/** Rods inserted by a power reduction: the global regulators and two opposite manual groups. */
const STEPBACK_RODS = ids((r) => r.kind === 'AR' || (r.kind === 'RR' && (r.group === 2 || r.group === 6)));

// ---------------------------------------------------------------- State

export interface ControlState {
  /** Individually selected rods (indices). */
  selected: number[];
  /** Regulator rods taken out of automatic. */
  manualRegs: number[];
  reg: {
    mode: number;
    /** Ramped power reference, MW (fission). */
    ref: number;
    /** Zone power shares captured when LAR engaged (average 1). */
    shares: number[];
    prevN: number;
    /** Power cap left by a power reduction (MW), until the operator changes the setpoint. */
    cap: number;
    lastSp: number;
  };
  stepback: { active: boolean; target: number; cause: string };
  /** Emergency rods being withdrawn after an AZ-5 reset. */
  cocking: boolean;
  /** SKALA: last computed ORM, its age (s), seconds until a requested result (−1: none), and time since the last periodic run. */
  skala: { orm: number; age: number; pending: number; clock: number };
  /** Rod withdrawal is blocked (cause), '' when free. */
  withdrawBlock: string;
}

export function newControl(c: CoreState, regMode: number): ControlState {
  return {
    selected: [],
    manualRegs: [],
    reg: { mode: regMode, ref: c.kinetics.n * RATED_THERMAL_MW, shares: [...c.derived.zones], prevN: c.kinetics.n, cap: Infinity, lastSp: NaN },
    stepback: { active: false, target: 1, cause: '' },
    cocking: false,
    skala: { orm: c.derived.orm, age: 0, pending: -1, clock: 0 },
    withdrawBlock: '',
  };
}

/** Rods the regulator in `mode` drives automatically. */
export const regulatorRods = (mode: number) => (mode === REG_AR ? AR_RODS : mode === REG_LAR ? LAR_RODS : []);

/** Whether the operator may select rod `i` for individual drive. */
export function selectable(ctl: ControlState, i: number): string | true {
  const r = RODS[i];
  if (!r) return 'No such rod';
  if (r.kind === 'AZ') return 'Emergency (AZ) rods cannot be selected';
  if ((r.kind === 'AR' || r.kind === 'LAR') && regulatorRods(ctl.reg.mode).includes(i) && !ctl.manualRegs.includes(i))
    return `${r.kind} rod ${r.label} is in automatic: take it to manual first`;
  return true;
}

/** Toggle rod `i` in the selection. Returns a message when refused. */
export function toggleSelection(ctl: ControlState, i: number): string | undefined {
  if (ctl.selected.includes(i)) {
    ctl.selected = ctl.selected.filter((x) => x !== i);
    return;
  }
  const ok = selectable(ctl, i);
  if (ok !== true) return ok;
  if (ctl.selected.length >= MAX_SELECTED_RODS) return `At most ${MAX_SELECTED_RODS} rods can be selected at once`;
  ctl.selected.push(i);
}

// ---------------------------------------------------------------- Step

const sign = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);

/** Regulator drive for an error (fraction of rated, positive = too much power) and a rate term. */
function regDrive(err: number, rate: number): { dir: number; speed: number } {
  const u = err + rate;
  if (Math.abs(err) < REG_DEADBAND && Math.abs(rate) < REG_DEADBAND) return { dir: 0, speed: 0 };
  return { dir: sign(u), speed: Math.min(1, Math.abs(u) / REG_FULL_SPEED_ERROR) };
}

export interface ControlSignals {
  az5: boolean;
  /** Messages for refused actions. */
  say: (text: string) => void;
}

/** Build this step's rod command from the operator, the regulator, stepbacks and cocking. */
export function stepControl(ctl: ControlState, c: CoreState, inputs: Readonly<InputValues>, sig: ControlSignals, dt: number, ctx: StepContext): RodCommand {
  const n = c.kinetics.n;
  const drive: RodCommand['drive'] = [];

  // Interlocks on withdrawal.
  const notCocked = AZ_RODS.some((i) => c.rods.pos[i]! > 0.05);
  const shortPeriod = c.period > 0 && c.period < WITHDRAW_BLOCK_PERIOD && n > 1e-6;
  ctl.withdrawBlock = sig.az5 ? 'AZ-5 active' : notCocked && !ctl.cocking ? 'Emergency rods not cocked' : shortPeriod ? 'Short period' : '';

  // Emergency rod cocking after a reset.
  if (inputs['AZ.COCK'] && !ctl.cocking) {
    if (sig.az5) sig.say('Cocking refused: reset AZ-5 first');
    else if (notCocked) {
      ctl.cocking = true;
      sig.say('Emergency rods withdrawing (cocking)');
    }
  }
  if (ctl.cocking) {
    if (sig.az5 || !notCocked) {
      if (!notCocked) sig.say('Emergency rods cocked');
      ctl.cocking = false;
    } else drive.push({ rods: AZ_RODS, dir: -1 });
  }

  // Operator drive.
  const dir = (inputs['ROD.IN'] ? 1 : 0) - (inputs['ROD.OUT'] ? 1 : 0);
  const group = groupByValue(Number(inputs['ROD.GROUP']));
  const rods = group.value === GROUP_SELECTED ? ctl.selected : group.rods;
  if (dir < 0 && ctl.withdrawBlock) {
    if (!ctl.cocking) sig.say(`Rod withdrawal blocked: ${ctl.withdrawBlock}`);
  } else if (dir) {
    // The operator's speed setting (the regulators, power reductions and AZ-5 keep their own).
    const v = Number(inputs['ROD.SPEED']);
    drive.push({ rods, dir, speed: Number.isFinite(v) && v > 0 ? Math.min(1, v / ROD_DRIVE_SPEED) : 1 });
  }

  // Automatic power regulator.
  const mode = Number(inputs['REG.MODE']);
  if (mode !== ctl.reg.mode) {
    // Engage bumplessly at the present power and shape.
    ctl.reg.mode = mode;
    ctl.reg.ref = n * RATED_THERMAL_MW;
    ctl.reg.shares = [...c.derived.zones];
    ctl.manualRegs = [];
    ctl.selected = ctl.selected.filter((i) => selectable(ctl, i) === true);
    ctx.emit({ kind: 'message', text: `Power regulator: ${REG_MODE_OPTIONS.find((o) => o.value === mode)?.label ?? 'Off'}` });
  }
  const rateMax = (Math.max(1, Number(inputs['REG.RATE'])) / 60) * dt;
  const sp = Number(inputs['REG.SP']);
  // A new setpoint from the operator lifts a power reduction's cap.
  if (sp !== ctl.reg.lastSp && Number.isFinite(ctl.reg.lastSp)) ctl.reg.cap = Infinity;
  ctl.reg.lastSp = sp;
  if (ctl.stepback.active) {
    // Follow the power down so the regulator does not fight the reduction.
    ctl.reg.ref = Math.max(ctl.stepback.target * RATED_THERMAL_MW, Math.min(ctl.reg.ref, n * RATED_THERMAL_MW));
  } else ctl.reg.ref += Math.max(-rateMax, Math.min(rateMax, Math.min(sp, ctl.reg.cap) - ctl.reg.ref));
  // Rate term from the smoothed period (dn/dt = n / T): differentiating n directly would amplify
  // the small steps at each shape re-solve.
  const rate = Number.isFinite(c.period) ? (n / c.period) * REG_RATE_TIME : 0;
  ctl.reg.prevN = n;
  // The regulator stands still during a power reduction (it would otherwise fight it).
  if (!sig.az5 && mode !== REG_OFF && !ctl.stepback.active) {
    const ref = ctl.reg.ref / RATED_THERMAL_MW;
    if (mode === REG_AR) {
      const d = regDrive(n - ref, rate);
      if (d.dir < 0 && ctl.withdrawBlock) d.dir = 0;
      drive.push({ rods: AR_RODS.filter((i) => !ctl.manualRegs.includes(i)), ...d });
    } else {
      LAR_RODS.forEach((i) => {
        if (ctl.manualRegs.includes(i)) return;
        const z = RODS[i]!.zone;
        // Zone powers are relative (average 1): hold each zone at its share of the reference,
        // with half the weight on the total so the zones cannot drift together.
        const local = n * (c.derived.zones[z] ?? 1) - ref * (ctl.reg.shares[z] ?? 1);
        const d = regDrive(0.5 * local + 0.5 * (n - ref), rate);
        if (d.dir < 0 && ctl.withdrawBlock) d.dir = 0;
        drive.push({ rods: [i], ...d });
      });
    }
  }

  // Power reduction: drive the stepback rods in until power is below the target.
  if (ctl.stepback.active) {
    // Stop a little above the target: power keeps falling while the fuel cools.
    if (n <= ctl.stepback.target * 1.08 || sig.az5) {
      ctx.emit({ kind: 'message', text: `Power reduction complete (${Math.round(ctl.stepback.target * 100)} %): the regulator holds it until the setpoint is changed` });
      ctl.stepback.active = false;
      ctl.reg.cap = ctl.stepback.target * RATED_THERMAL_MW;
      ctl.reg.ref = ctl.reg.cap;
      // The reduced core has a new shape: the local regulators hold that one.
      ctl.reg.shares = [...c.derived.zones];
    } else drive.push({ rods: STEPBACK_RODS, dir: 1 });
  }

  // SKALA: periodic and requested ORM calculations.
  const sk = ctl.skala;
  sk.age += dt;
  sk.clock += dt;
  if (inputs['ORM.REQUEST'] && sk.pending < 0) {
    sk.pending = SKALA_REQUEST_TIME;
    sig.say(`SKALA: ORM calculation requested (about ${Math.round(SKALA_REQUEST_TIME / 60)} min)`);
  }
  if (sk.pending >= 0) {
    sk.pending -= dt;
    if (sk.pending <= 0) {
      sk.pending = -1;
      sk.orm = orm(c);
      sk.age = 0;
      sig.say(`SKALA: ORM ${sk.orm.toFixed(1)} rods`);
    }
  }
  if (sk.clock >= SKALA_PERIOD) {
    sk.clock = 0;
    sk.orm = orm(c);
    sk.age = 0;
  }

  return { drive, scram: sig.az5 };
}

/** Start a power reduction to `target` (fraction of rated), unless one to a lower target is running. */
export function startStepback(ctl: ControlState, target: number, cause: string, emit: (text: string) => void): void {
  if (ctl.stepback.active && ctl.stepback.target <= target) return;
  ctl.stepback = { active: true, target, cause };
  emit(`POWER REDUCTION to ${Math.round(target * 100)} %: ${cause}`);
}

/** Regulator rods at the end of their travel while in automatic. */
export function regulatorAtLimit(ctl: ControlState, c: CoreState): boolean {
  return regulatorRods(ctl.reg.mode).some((i) => !ctl.manualRegs.includes(i) && (c.rods.pos[i]! < 0.2 || c.rods.pos[i]! > 6.8));
}

