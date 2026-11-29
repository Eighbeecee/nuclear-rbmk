/**
 * Guided tutorials, run inside the simulation so progress is saved with the
 * game. Each step has an instruction, a short "why", a completion check (omit
 * it for steps the player confirms with Next), an optional hint shown after a
 * while, and focus targets the UI can highlight ("show me").
 */
import type { InitialCondition, StepContext, TagValues } from '../../engine/types';
import type { Cond, GameDefs } from './types';

export interface TutorialStep<S> {
  title: string;
  text: string;
  why?: string;
  /** Completion check; absent = the player clicks Next. */
  check?: Cond<S>;
  /** Seconds the check must hold. */
  hold?: number;
  hint?: string;
  /** Simulated seconds on the step before the hint is shown (default 300). */
  hintAfter?: number;
  /** Tag or input ids to highlight, and the screen to open for "show me". */
  focus?: string[];
  screen?: string;
  /** Suggested time speed for this step. */
  speed?: number;
}

export interface TutorialDef<S> {
  id: string;
  title: string;
  summary: string;
  ic: InitialCondition;
  minutes: string;
  steps: TutorialStep<S>[];
  /** Advice shown while a condition holds (never fails the tutorial). */
  warnings: { text: string; check: Cond<S> }[];
  /** Adjust the starting state. */
  setup?: (s: S) => void;
}

export interface TutorialRun {
  id: string;
  step: number;
  /** Simulated seconds on the current step, and seconds the check has held. */
  stepTime: number;
  held: number;
  status: 'running' | 'complete' | 'failed';
  message: string;
  checkClock: number;
  /** Active warning texts, refreshed with each check. */
  warnings: string[];
}

const scratch: TagValues = {};

export function newTutorialRun<S>(defs: GameDefs<S>, id: string): TutorialRun {
  if (!defs.tutorials.some((t) => t.id === id)) throw new Error(`Unknown tutorial: ${id}`);
  return { id, step: 0, stepTime: 0, held: 0, status: 'running', message: '', checkClock: 0, warnings: [] };
}

function enterStep(run: TutorialRun, step: number, total: number): void {
  run.step = Math.max(0, Math.min(total - 1, step));
  run.stepTime = 0;
  run.held = 0;
}

/** Player navigation: Next (or skip) and Back. */
export function tutorialNavigate<S>(defs: GameDefs<S>, s: S, dir: 1 | -1): void {
  const run = defs.game(s).tutorial;
  if (!run || run.status !== 'running') return;
  const def = defs.tutorials.find((t) => t.id === run.id)!;
  if (dir > 0 && run.step === def.steps.length - 1) {
    run.status = 'complete';
    run.message = 'Tutorial complete';
    return;
  }
  enterStep(run, run.step + dir, def.steps.length);
}

export function stepTutorial<S>(defs: GameDefs<S>, s: S, dt: number, ctx: StepContext): void {
  const run = defs.game(s).tutorial;
  if (!run || run.status !== 'running') return;
  const def = defs.tutorials.find((t) => t.id === run.id);
  if (!def) return;
  run.stepTime += dt;
  run.checkClock += dt;
  if (run.checkClock < 1 - 1e-9) return;
  const elapsed = run.checkClock;
  run.checkClock = 0;

  defs.read(s, scratch);
  run.warnings = def.warnings.filter((w) => w.check(scratch, s)).map((w) => w.text);

  // A trip ends a tutorial unless the trip is part of the lesson.
  if (defs.tripped(s) && !(defs.tripAllowedIn ?? []).includes(def.id)) {
    run.status = 'failed';
    run.message = 'The reactor tripped. Restart the tutorial to try again.';
    ctx.emit({ kind: 'message', text: 'Tutorial stopped: reactor trip' });
    return;
  }

  const step = def.steps[run.step]!;
  if (!step.check) return;
  if (step.check(scratch, s)) {
    run.held += elapsed;
    if (run.held >= (step.hold ?? 0)) {
      ctx.emit({ kind: 'message', text: `Tutorial step done: ${step.title}` });
      enterStep(run, run.step + 1, def.steps.length);
    }
  } else run.held = 0;
}

/** Tutorial progress for the UI (the TUT.STATE tag). */
export function tutorialSummary<S>(defs: GameDefs<S>, s: S): string {
  const run = defs.game(s).tutorial;
  if (!run) return '';
  const def = defs.tutorials.find((t) => t.id === run.id);
  if (!def) return '';
  const st = def.steps[run.step]!;
  return JSON.stringify({
    id: def.id,
    title: def.title,
    status: run.status,
    message: run.message,
    index: run.step,
    total: def.steps.length,
    steps: def.steps.map((x) => x.title),
    step: {
      title: st.title,
      text: st.text,
      why: st.why ?? '',
      manual: !st.check,
      hint: st.hint && run.stepTime >= (st.hintAfter ?? 300) ? st.hint : '',
      focus: st.focus ?? [],
      screen: st.screen ?? '',
      speed: st.speed ?? 0,
      held: Math.round(run.held),
      hold: st.hold ?? 0,
    },
    warnings: run.warnings,
  });
}
