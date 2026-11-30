/**
 * Core contracts shared by the simulation engine, plant models, worker and UI.
 *
 * Everything here is DOM-free so it can run in a Web Worker and under Vitest.
 */

export type TagValue = number | boolean | string;
export type TagValues = Record<string, TagValue>;

/** Metadata for a readable value (an "indication"). Tag ids look like `RCS.PZR.PRESS`. */
export interface TagDef {
  id: string;
  label: string;
  /** Display group, e.g. "Reactor", "Primary", "Secondary". */
  group: string;
  unit?: string;
  /** Decimal places for display. */
  precision?: number;
  /** Nominal display range (used by gauges, bars and trend scaling). */
  min?: number;
  max?: number;
  /** Spans decades: display in exponential notation and trend on a log scale. */
  log?: boolean;
}

export type InputKind = 'analog' | 'switch' | 'button' | 'select';
export type InputValue = number | boolean;
export type InputValues = Record<string, InputValue>;

/** Metadata for an operator control. */
export interface InputDef extends TagDef {
  kind: InputKind;
  default: InputValue;
  /** Slider step for analog inputs. */
  step?: number;
  /** Choices for `select` inputs; the input value is the option's numeric value. */
  /** Select positions. `short` is an engraved legend for panel keys (e.g. "3" for "Manual group 3"). */
  options?: { value: number; label: string; short?: string }[];
}

/** Plant starting states available from the sandbox. */
export const INITIAL_CONDITIONS = [
  'cold-shutdown',
  'hot-standby',
  'low-power',
  'power-50',
  'power-100',
] as const;
export type InitialCondition = (typeof INITIAL_CONDITIONS)[number];

export const INITIAL_CONDITION_LABELS: Record<InitialCondition, string> = {
  'cold-shutdown': 'Cold shutdown',
  'hot-standby': 'Hot standby',
  'low-power': 'Low power (about 5 %)',
  'power-50': '50% power',
  'power-100': '100% power',
};

/** Events a model can raise during a step. */
export type SimEvent =
  /** Ask the engine to drop to 1x (e.g. on a reactor trip) so the operator can react. */
  | { kind: 'slowdown'; reason: string }
  /** Informational message for the event log. */
  | { kind: 'message'; text: string };

export interface StepContext {
  /** Simulation time at the start of this step, seconds. */
  readonly simTime: number;
  emit(event: SimEvent): void;
}

/**
 * A plant model. State is a plain JSON-serialisable object owned by the engine.
 * `step` mutates it in place for performance (thousands of steps per second at
 * high time acceleration) but must be deterministic and free of side effects
 * other than `ctx.emit`.
 */
export interface PlantModel<S> {
  readonly id: string;
  readonly name: string;
  /** Fixed integration step, seconds. */
  readonly dt: number;
  readonly tags: readonly TagDef[];
  readonly inputs: readonly InputDef[];
  init(ic: InitialCondition): S;
  /** Optional: input values appropriate to an initial condition (e.g. pumps running at power). */
  initInputs?(ic: InitialCondition): Partial<InputValues>;
  step(state: S, inputs: Readonly<InputValues>, dt: number, ctx: StepContext): void;
  /** Write current indications into `out`. */
  read(state: S, out: TagValues): void;
  /**
   * Optional model-specific command (e.g. start a scenario, inject a fault).
   * May mutate `state` and `inputs`, or return a full restart.
   */
  command?(state: S, inputs: InputValues, name: string, args: unknown, ctx: StepContext): CommandResult<S> | void;
  /** Optional model-specific catalogue passed to the UI (e.g. scenario and fault lists). */
  extras?(): unknown;
}

export interface CommandResult<S> {
  /** Replace the whole plant and restart the clock (e.g. a scenario start). */
  restart?: { state: S; inputs: InputValues; initialCondition: InitialCondition };
}

/** Serialised engine state, used for save/load. */
export interface Snapshot<S = unknown> {
  format: 'unit1-sim';
  version: 1;
  modelId: string;
  stepCount: number;
  initialCondition: InitialCondition;
  inputs: InputValues;
  state: S;
}
