/**
 * Grid demand mode: the grid dispatches a generator target in 15-minute blocks
 * and pays the current price for every MWh. Imbalance, trips, emergency
 * actuations and safety-limit violations cost money (plants can add their own
 * costs). A difficulty multiplier rewards running more of the plant by hand
 * and coping with random equipment faults.
 *
 * Everything is deterministic from the session seed and saved with the game.
 */
import type { InitialCondition, InputValues, StepContext, TagValues } from '../../engine/types';
import type { GameDefs } from './types';

export interface GridProfile {
  id: string;
  title: string;
  summary: string;
  /** Session length, s. */
  duration: number;
  /** Random dispatch noise per block, MWe (± this). */
  noise: number;
  /** Hourly target (fraction of rated output) and price ($/MWh) points for one day. */
  day: [hour: number, load: number, price: number][];
  /** Per-day load and price scaling (index = day number from 0). */
  dayScale?: { load: number; price: number }[];
}

/** How a plant plugs into grid mode. */
export interface GridConfig<S> {
  profiles: GridProfile[];
  ratedMWe: number;
  maxTarget: number;
  /** Where a session can start; `grace` ramps the target up from zero over that many seconds. */
  starts: { ic: InitialCondition; label: string; grace: number }[];
  score: {
    /** Imbalance tolerance, MWe: no charge within ± this. */
    tolerance: number;
    /** Imbalance is charged at this multiple of the current price. */
    imbalanceFactor: number;
    tripCost: number;
    emergencyCost: number;
    /** Per second while any safety limit is violated. */
    violationCostPerSecond: number;
    randomFaults: number;
    autoDispatch: number;
  };
  /** Plant-specific multiplier terms (e.g. rods in manual), time-weighted. */
  multipliers: { id: string; label: string; value: number; active(s: S, inputs: Readonly<InputValues>): boolean }[];
  /** Name of the emergency system charged as `emergencyCost` (e.g. "Safety injection"). */
  emergencyLabel: string;
  /** Extra per-step costs, $ (e.g. boron processing); keys are labelled by `extraCostLabels`. */
  extraCosts?(s: S, dt: number): Record<string, number>;
  extraCostLabels?: Record<string, string>;
  randomFaults: { id: string; weight: number; repairMin: [number, number] }[];
  /** Mean time between random faults, s. */
  faultMeanInterval: number;
  plant: {
    mwe(s: S): number;
    emergency(s: S): boolean;
    /** Safety limits currently violated (for penalties). */
    violations(s: S): string[];
  };
}

export const BLOCK_SECONDS = 15 * 60;

export interface GridRun {
  profile: string;
  start: InitialCondition;
  randomFaults: boolean;
  seed: number;
  /** RNG state for random faults (mulberry32). */
  rng: number;
  status: 'running' | 'complete';
  elapsed: number;
  /** Money by category: revenue, imbalance, trips, emergency, violations, plus plant extras. */
  money: Record<string, number>;
  tripCount: number;
  emergencyCount: number;
  violationSeconds: number;
  /** Energy delivered and requested, MWh. */
  energy: number;
  requested: number;
  /** Time-weighted multiplier integral (Σ m·dt). */
  multiplierIntegral: number;
  wasTripped: boolean;
  wasEmergency: boolean;
  nextFaultAt: number;
  activeFaults: { id: string; until: number }[];
  /** Notable events for the shift log (newest last), with times. */
  log: { t: number; text: string }[];
}

/** mulberry32: returns [value in 0..1, next state]. */
function rand(state: number): [number, number] {
  let t = (state + 0x6d2b79f5) | 0;
  const next = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

/** Stateless hash noise in [−1, 1] for (seed, block). */
function blockNoise(seed: number, block: number): number {
  return rand((seed ^ Math.imul(block + 1, 0x9e3779b1)) | 0)[0] * 2 - 1;
}

function interpDay(day: GridProfile['day'], hour: number, col: 1 | 2): number {
  for (let i = 0; i < day.length - 1; i++) {
    const a = day[i]!;
    const b = day[i + 1]!;
    if (hour >= a[0] && hour <= b[0]) return a[col] + ((b[col] - a[col]) * (hour - a[0])) / (b[0] - a[0]);
  }
  return day[day.length - 1]![col];
}

/** Dispatch target (MWe) and price ($/MWh) for the 15-minute block containing time t. */
export function dispatchAt<S>(cfg: GridConfig<S>, run: Pick<GridRun, 'profile' | 'seed' | 'start'>, t: number): { target: number; price: number } {
  const p = cfg.profiles.find((x) => x.id === run.profile) ?? cfg.profiles[0]!;
  const block = Math.floor(t / BLOCK_SECONDS);
  const mid = (block + 0.5) * BLOCK_SECONDS;
  const day = Math.floor(mid / 86400);
  const hour = (mid % 86400) / 3600;
  const scale = p.dayScale?.[day % p.dayScale.length] ?? { load: 1, price: 1 };
  let target = interpDay(p.day, hour, 1) * scale.load * cfg.ratedMWe + blockNoise(run.seed, block) * p.noise;
  const grace = cfg.starts.find((x) => x.ic === run.start)?.grace ?? 0;
  if (grace > 0) target *= Math.min(1, mid / grace);
  target = Math.max(0, Math.min(cfg.maxTarget, Math.round(target / 10) * 10));
  const price = Math.round(interpDay(p.day, hour, 2) * scale.price * (1 + 0.08 * blockNoise(run.seed + 7, block)));
  return { target, price };
}

export function newGridRun<S>(cfg: GridConfig<S>, profile: string, start: InitialCondition, randomFaults: boolean, seed: number): GridRun {
  if (!cfg.profiles.some((p) => p.id === profile)) throw new Error(`Unknown grid profile: ${profile}`);
  const run: GridRun = {
    profile,
    start,
    randomFaults,
    seed: seed | 0,
    rng: (seed ^ 0x5bd1e995) | 0,
    status: 'running',
    elapsed: 0,
    money: { revenue: 0, imbalance: 0, trips: 0, emergency: 0, violations: 0 },
    tripCount: 0,
    emergencyCount: 0,
    violationSeconds: 0,
    energy: 0,
    requested: 0,
    multiplierIntegral: 0,
    wasTripped: false,
    wasEmergency: false,
    nextFaultAt: 0,
    activeFaults: [],
    log: [],
  };
  run.nextFaultAt = randomFaults ? drawInterval(cfg, run) : Infinity;
  return run;
}

function drawInterval<S>(cfg: GridConfig<S>, run: GridRun): number {
  const [u, next] = rand(run.rng);
  run.rng = next;
  // Exponential inter-arrival, at least 30 minutes.
  return run.elapsed + Math.max(1800, -Math.log(1 - u) * cfg.faultMeanInterval);
}

export function profit(run: GridRun): number {
  let p = 0;
  for (const [k, v] of Object.entries(run.money)) p += k === 'revenue' ? v : -v;
  return p;
}

export function averageMultiplier(run: GridRun): number {
  return run.elapsed > 0 ? run.multiplierIntegral / run.elapsed : 1;
}

/** Final score: profit scaled by the difficulty multiplier (losses are not scaled). */
export function score(run: GridRun): number {
  const p = profit(run);
  return p > 0 ? p * averageMultiplier(run) : p;
}

/** Load setpoint the turbine(s) should follow when auto-dispatch is on (null otherwise). */
export function autoDispatchSetpoint<S>(defs: GameDefs<S>, s: S, inputs: Readonly<InputValues>): number | null {
  const run = defs.game(s).grid;
  if (!run || run.status !== 'running' || !inputs['GRID.AUTO_DISPATCH']) return null;
  return dispatchAt(defs.grid, run, run.elapsed).target;
}

const money = (v: number) => `$${Math.round(v).toLocaleString('en-US')}`;

export function stepGrid<S>(defs: GameDefs<S>, s: S, inputs: Readonly<InputValues>, dt: number, ctx: StepContext): void {
  const g = defs.game(s);
  const run = g.grid;
  if (!run || run.status !== 'running') return;
  const cfg = defs.grid;
  const p = cfg.profiles.find((x) => x.id === run.profile)!;
  const t = run.elapsed;
  const { target, price } = dispatchAt(cfg, run, t);
  const mwe = Math.max(0, cfg.plant.mwe(s));
  const h = dt / 3600;
  const add = (k: string, v: number) => (run.money[k] = (run.money[k] ?? 0) + v);
  const log = (text: string) => {
    run.log.push({ t, text });
    if (run.log.length > 60) run.log.shift();
  };

  add('revenue', mwe * price * h);
  const dev = Math.abs(mwe - target);
  if (dev > cfg.score.tolerance) add('imbalance', (dev - cfg.score.tolerance) * price * cfg.score.imbalanceFactor * h);
  run.energy += mwe * h;
  run.requested += target * h;
  for (const [k, v] of Object.entries(cfg.extraCosts?.(s, dt) ?? {})) add(k, v);

  const tripped = defs.tripped(s);
  if (tripped && !run.wasTripped) {
    run.tripCount++;
    add('trips', cfg.score.tripCost);
    log(`Reactor trip (−${money(cfg.score.tripCost)})`);
  }
  run.wasTripped = tripped;
  const emergency = cfg.plant.emergency(s);
  if (emergency && !run.wasEmergency) {
    run.emergencyCount++;
    add('emergency', cfg.score.emergencyCost);
    log(`${cfg.emergencyLabel} (−${money(cfg.score.emergencyCost)})`);
  }
  run.wasEmergency = emergency;
  if (cfg.plant.violations(s).length) {
    run.violationSeconds += dt;
    add('violations', cfg.score.violationCostPerSecond * dt);
  }

  // Difficulty multiplier (time-weighted)
  let m = 1;
  for (const term of cfg.multipliers) if (term.active(s, inputs)) m += term.value;
  if (run.randomFaults) m += cfg.score.randomFaults;
  if (inputs['GRID.AUTO_DISPATCH']) m += cfg.score.autoDispatch;
  run.multiplierIntegral += m * dt;

  // Random faults and repairs
  for (const f of [...run.activeFaults]) {
    if (t >= f.until) {
      g.faults[f.id] = false;
      run.activeFaults = run.activeFaults.filter((a) => a !== f);
      const label = defs.faults.find((x) => x.id === f.id)?.label ?? f.id;
      ctx.emit({ kind: 'message', text: `Maintenance: ${label} found and repaired` });
      log(`Maintenance repaired: ${label}`);
    }
  }
  if (run.randomFaults && t >= run.nextFaultAt) {
    const candidates = cfg.randomFaults.filter((f) => !g.faults[f.id]);
    const total = candidates.reduce((a, f) => a + f.weight, 0);
    const draw = rand(run.rng);
    let u = draw[0];
    run.rng = draw[1];
    let pick = candidates[0];
    for (const c of candidates) {
      u -= c.weight / total;
      pick = c;
      if (u <= 0) break;
    }
    if (pick) {
      const def = defs.faults.find((f) => f.id === pick.id);
      if (def?.oneShot) defs.oneShotFault?.(s, pick.id, (text) => ctx.emit({ kind: 'message', text }));
      else {
        const [r, n2] = rand(run.rng);
        run.rng = n2;
        const [lo, hi] = pick.repairMin;
        g.faults[pick.id] = true;
        run.activeFaults.push({ id: pick.id, until: t + (lo + (hi - lo) * r) * 60 });
      }
    }
    run.nextFaultAt = drawInterval(cfg, run);
  }

  run.elapsed += dt;
  if (run.elapsed >= p.duration) {
    run.status = 'complete';
    log('Session complete');
    ctx.emit({ kind: 'message', text: `GRID SESSION COMPLETE: score ${money(score(run))}` });
    ctx.emit({ kind: 'slowdown', reason: 'Grid session complete' });
  }
}

/** Labels for the money breakdown, in display order. */
export function costLines<S>(cfg: GridConfig<S>): { key: string; label: string; sign: 1 | -1 }[] {
  return [
    { key: 'revenue', label: 'Revenue', sign: 1 },
    { key: 'imbalance', label: 'Imbalance charges', sign: -1 },
    { key: 'trips', label: 'Reactor trips', sign: -1 },
    { key: 'emergency', label: `${cfg.emergencyLabel} actuations`, sign: -1 },
    { key: 'violations', label: 'Safety-limit violations', sign: -1 },
    ...Object.entries(cfg.extraCostLabels ?? {}).map(([key, label]) => ({ key, label, sign: -1 as const })),
  ];
}

/** Session summary and forecast for the UI (the GRID.STATE tag). */
export function gridSummary<S>(defs: GameDefs<S>, s: S): string {
  const run = defs.game(s).grid;
  if (!run) return '';
  const cfg = defs.grid;
  const p = cfg.profiles.find((x) => x.id === run.profile)!;
  const forecast: { t: number; target: number; price: number }[] = [];
  const firstBlock = Math.floor(run.elapsed / BLOCK_SECONDS);
  for (let b = firstBlock - 8; b < firstBlock + 24; b++) {
    if (b < 0) continue;
    const t = b * BLOCK_SECONDS;
    if (t >= p.duration) break;
    forecast.push({ t, ...dispatchAt(cfg, run, t) });
  }
  return JSON.stringify({
    profile: run.profile,
    title: p.title,
    start: run.start,
    randomFaults: run.randomFaults,
    status: run.status,
    elapsed: run.elapsed,
    duration: p.duration,
    costs: costLines(cfg).map((c) => ({ ...c, value: run.money[c.key] ?? 0 })),
    profit: profit(run),
    multiplier: averageMultiplier(run),
    score: score(run),
    trips: run.tripCount,
    emergencies: run.emergencyCount,
    violationSeconds: run.violationSeconds,
    energy: run.energy,
    requested: run.requested,
    log: run.log.slice(-25),
    forecast,
  });
}

/** Grid scalar tags (NaN when no session runs). */
export function gridTags<S>(defs: GameDefs<S>, s: S, out: TagValues): void {
  const g = defs.game(s).grid;
  const keys = ['GRID.TARGET', 'GRID.PRICE', 'GRID.DEVIATION', 'GRID.NEXT.TARGET', 'GRID.NEXT.IN', 'GRID.PROFIT', 'GRID.SCORE', 'GRID.MULTIPLIER'];
  if (!g) {
    for (const k of keys) out[k] = NaN;
    return;
  }
  const now = dispatchAt(defs.grid, g, g.elapsed);
  const nextT = (Math.floor(g.elapsed / BLOCK_SECONDS) + 1) * BLOCK_SECONDS;
  out['GRID.TARGET'] = now.target;
  out['GRID.PRICE'] = now.price;
  out['GRID.DEVIATION'] = defs.grid.plant.mwe(s) - now.target;
  out['GRID.NEXT.TARGET'] = dispatchAt(defs.grid, g, nextT).target;
  out['GRID.NEXT.IN'] = nextT - g.elapsed;
  out['GRID.PROFIT'] = profit(g);
  out['GRID.SCORE'] = score(g);
  out['GRID.MULTIPLIER'] = averageMultiplier(g);
}
