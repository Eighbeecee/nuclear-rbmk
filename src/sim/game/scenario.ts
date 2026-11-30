/** Scenarios: a starting state, timed events (faults, messages), objectives and failures. */
import type { InitialCondition, InputValues, StepContext, TagValues } from '../../engine/types';
import type { Cond, GameDefs } from './types';

export interface ObjectiveDef<S> {
  label: string;
  check: Cond<S>;
  /** Seconds the condition must hold continuously. */
  hold?: number;
}
export interface FailureDef<S> {
  label: string;
  check: Cond<S>;
}
export interface ScenarioEvent {
  /** Simulated seconds after the start. */
  at: number;
  fault?: string;
  message?: string;
}
export interface ScenarioDef<S> {
  id: string;
  title: string;
  category: 'Operations' | 'Faults' | 'Historical';
  difficulty: 1 | 2 | 3;
  ic: InitialCondition;
  summary: string;
  briefing: string[];
  /** Adjust the starting state (e.g. choose a core design, preset rods or xenon). */
  setup?: (s: S, inputs: InputValues) => void;
  events?: ScenarioEvent[];
  objectives: ObjectiveDef<S>[];
  /** Objectives must be met in order. */
  sequential?: boolean;
  failures: FailureDef<S>[];
  /** Fails when simulated time exceeds this, seconds. */
  timeLimit?: number;
  /** Shown when the scenario ends: what happened and why. */
  debrief?: string[];
}

export interface ScenarioRun {
  id: string;
  status: 'running' | 'passed' | 'failed';
  message: string;
  objectives: { done: boolean; held: number }[];
  firedEvents: number[];
  /** Faults the scenario injected, with times, for the debrief. */
  faultLog: string[];
  checkClock: number;
  /** Seconds since the scenario started. */
  elapsed: number;
}

const CHECK_INTERVAL = 1; // s
const scratch: TagValues = {};

export function newScenarioRun<S>(defs: GameDefs<S>, id: string): ScenarioRun {
  const def = defs.scenarios.find((d) => d.id === id);
  if (!def) throw new Error(`Unknown scenario: ${id}`);
  return { id, status: 'running', message: '', objectives: def.objectives.map(() => ({ done: false, held: 0 })), firedEvents: [], faultLog: [], checkClock: 0, elapsed: 0 };
}

export function stepScenario<S>(defs: GameDefs<S>, s: S, dt: number, ctx: StepContext): void {
  const g = defs.game(s);
  const run = g.scenario;
  if (!run || run.status !== 'running') return;
  const def = defs.scenarios.find((d) => d.id === run.id);
  if (!def) return;
  run.elapsed += dt;
  const now = run.elapsed;

  // Timed events (fault injections and messages).
  (def.events ?? []).forEach((ev, i) => {
    if (now < ev.at || run.firedEvents.includes(i)) return;
    run.firedEvents.push(i);
    const oneShot = ev.fault && defs.faults.find((f) => f.id === ev.fault)?.oneShot;
    if (ev.fault && oneShot) defs.oneShotFault?.(s, ev.fault, (text) => ctx.emit({ kind: 'message', text }));
    else if (ev.fault) g.faults[ev.fault] = true;
    if (ev.message) ctx.emit({ kind: 'message', text: ev.message });
    else if (ev.fault) {
      // Faults are not announced: the operator must recognise them. Record it for the debrief.
      const label = defs.faults.find((f) => f.id === ev.fault)?.label ?? ev.fault;
      run.faultLog.push(`${label} at ${Math.round(ev.at)} s`);
    }
  });

  run.checkClock += dt;
  if (run.checkClock < CHECK_INTERVAL - 1e-9) return;
  const elapsed = run.checkClock;
  run.checkClock = 0;

  defs.read(s, scratch);
  const end = (status: 'passed' | 'failed', message: string) => {
    run.status = status;
    run.message = message;
    ctx.emit({ kind: 'message', text: status === 'passed' ? `SCENARIO COMPLETE: ${def.title}` : `SCENARIO FAILED: ${message}` });
    ctx.emit({ kind: 'slowdown', reason: status === 'passed' ? 'Scenario complete' : 'Scenario failed' });
  };

  for (const f of def.failures) if (f.check(scratch, s)) return end('failed', f.label);
  if (def.timeLimit !== undefined && now > def.timeLimit) return end('failed', 'Time limit reached');

  for (let i = 0; i < def.objectives.length; i++) {
    const o = def.objectives[i]!;
    const r = run.objectives[i]!;
    if (r.done) continue;
    if (o.check(scratch, s)) {
      r.held += elapsed;
      if (r.held >= (o.hold ?? 0)) {
        r.done = true;
        ctx.emit({ kind: 'message', text: `Objective complete: ${o.label}` });
      }
    } else r.held = 0;
    if (def.sequential && !r.done) break;
  }
  if (run.objectives.every((r) => r.done)) end('passed', 'All objectives complete');
}

/** Scenario progress for the UI (the SCN.STATE tag). */
export function scenarioSummary<S>(defs: GameDefs<S>, s: S): string {
  const run = defs.game(s).scenario;
  if (!run) return '';
  const def = defs.scenarios.find((d) => d.id === run.id);
  if (!def) return '';
  return JSON.stringify({
    id: run.id,
    title: def.title,
    status: run.status,
    message: run.status === 'running' ? '' : run.message,
    timeLimit: def.timeLimit ?? null,
    sequential: Boolean(def.sequential),
    objectives: def.objectives.map((o, i) => ({ label: o.label, done: run.objectives[i]!.done, held: Math.round(run.objectives[i]!.held), hold: o.hold ?? 0 })),
    faults: run.status === 'running' ? [] : run.faultLog,
  });
}
