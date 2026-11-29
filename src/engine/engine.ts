import type {
  InitialCondition,
  InputValue,
  InputValues,
  PlantModel,
  SimEvent,
  Snapshot,
  StepContext,
  TagValues,
} from './types';

export const TIME_SCALES = [1, 5, 20, 100] as const;

export interface EngineOptions {
  /** Cap on fixed steps per `advance` call; protects the UI if the host stalls. */
  maxStepsPerAdvance?: number;
  /** Largest wall-clock gap honoured by `advance`, seconds (e.g. after a backgrounded tab). */
  maxWallDt?: number;
  /** Called after every fixed step (used for history sampling). */
  onStep?: (simTime: number) => void;
}

export interface AdvanceResult {
  steps: number;
  /** True when the step cap was hit and simulated time was dropped. */
  lagging: boolean;
  events: SimEvent[];
}

/**
 * Fixed-step simulation engine. Timer-free: the host calls `advance(wallDt)`
 * and the engine runs however many fixed steps the time scale demands.
 */
export class SimEngine<S> {
  readonly model: PlantModel<S>;
  state: S;
  inputs: InputValues;
  initialCondition: InitialCondition;
  timeScale = 1;
  paused = false;

  private stepCount = 0;
  private accumulator = 0;
  private readonly maxStepsPerAdvance: number;
  private readonly maxWallDt: number;
  private readonly onStep: ((simTime: number) => void) | undefined;
  /** Buttons pressed since the last step; a release is deferred until a step has seen the press. */
  private readonly unseenPresses = new Set<string>();
  private readonly deferredReleases = new Set<string>();

  constructor(model: PlantModel<S>, ic: InitialCondition, options: EngineOptions = {}) {
    this.model = model;
    this.maxStepsPerAdvance = options.maxStepsPerAdvance ?? 5000;
    this.maxWallDt = options.maxWallDt ?? 0.25;
    this.onStep = options.onStep;
    this.initialCondition = ic;
    this.state = model.init(ic);
    this.inputs = this.defaultInputs(ic);
  }

  /** Simulated time in seconds. Derived from an integer step count to avoid drift. */
  get simTime(): number {
    return this.stepCount * this.model.dt;
  }

  reset(ic: InitialCondition): void {
    this.initialCondition = ic;
    this.state = this.model.init(ic);
    this.inputs = this.defaultInputs(ic);
    this.stepCount = 0;
    this.accumulator = 0;
    this.clearButtons();
  }

  setTimeScale(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0) throw new Error(`Invalid time scale: ${scale}`);
    this.timeScale = scale;
  }

  /**
   * Set an operator input. Unknown ids throw; analog values are clamped to the
   * declared range. Buttons are momentary: a press is guaranteed to be visible to
   * at least one step even if the release arrives first.
   */
  setInput(id: string, value: InputValue): void {
    const def = this.model.inputs.find((d) => d.id === id);
    if (!def) throw new Error(`Unknown input: ${id}`);
    if (def.kind === 'analog') {
      let v = Number(value);
      if (!Number.isFinite(v)) throw new Error(`Invalid value for ${id}: ${String(value)}`);
      if (def.min !== undefined) v = Math.max(def.min, v);
      if (def.max !== undefined) v = Math.min(def.max, v);
      this.inputs[id] = v;
    } else if (def.kind === 'select') {
      const v = Number(value);
      if (!def.options?.some((o) => o.value === v)) throw new Error(`Invalid option for ${id}: ${String(value)}`);
      this.inputs[id] = v;
    } else if (def.kind === 'button') {
      if (value) {
        this.inputs[id] = true;
        this.unseenPresses.add(id);
        this.deferredReleases.delete(id);
      } else if (this.unseenPresses.has(id)) {
        this.deferredReleases.add(id);
      } else {
        this.inputs[id] = false;
      }
    } else {
      this.inputs[id] = Boolean(value);
    }
  }

  /** Advance by a wall-clock interval (seconds), scaled by the time scale. */
  advance(wallDt: number): AdvanceResult {
    const events: SimEvent[] = [];
    if (this.paused || wallDt <= 0) return { steps: 0, lagging: false, events };

    const dt = this.model.dt;
    this.accumulator += Math.min(wallDt, this.maxWallDt) * this.timeScale;
    let pending = Math.floor(this.accumulator / dt + 1e-9);
    let lagging = false;
    if (pending > this.maxStepsPerAdvance) {
      pending = this.maxStepsPerAdvance;
      lagging = true;
    }

    let steps = 0;
    while (steps < pending) {
      const slowdown = this.runStep(events);
      steps++;
      this.accumulator -= dt;
      if (slowdown && this.timeScale > 1) {
        // Drop any remaining fast-forward backlog so the operator sees the transient at 1x.
        this.timeScale = 1;
        this.accumulator = 0;
        break;
      }
    }
    if (lagging) this.accumulator = 0;
    else if (this.accumulator < 0) this.accumulator = 0;

    return { steps, lagging, events };
  }

  /**
   * Run a model command. Returns the events it raised and whether the plant was
   * restarted (so the host can clear derived data such as history).
   */
  command(name: string, args: unknown): { events: SimEvent[]; restarted: boolean } {
    const events: SimEvent[] = [];
    if (!this.model.command) throw new Error('This model does not accept commands');
    const ctx: StepContext = { simTime: this.simTime, emit: (e) => events.push(e) };
    const result = this.model.command(this.state, this.inputs, name, args, ctx);
    if (result?.restart) {
      this.state = result.restart.state;
      this.inputs = { ...result.restart.inputs };
      this.initialCondition = result.restart.initialCondition;
      this.stepCount = 0;
      this.accumulator = 0;
      this.clearButtons();
      return { events, restarted: true };
    }
    return { events, restarted: false };
  }

  /** Run exactly one fixed step regardless of pause state (single-step debugging). */
  stepOnce(): SimEvent[] {
    const events: SimEvent[] = [];
    this.runStep(events);
    return events;
  }

  readTags(out: TagValues = {}): TagValues {
    out['SIM.TIME'] = this.simTime;
    this.model.read(this.state, out);
    return out;
  }

  snapshot(): Snapshot<S> {
    return {
      format: 'unit1-sim',
      version: 1,
      modelId: this.model.id,
      stepCount: this.stepCount,
      initialCondition: this.initialCondition,
      inputs: { ...this.inputs },
      state: structuredClone(this.state),
    };
  }

  restore(snapshot: Snapshot): void {
    if (snapshot.format !== 'unit1-sim' || snapshot.version !== 1) {
      throw new Error('Unrecognised save file format');
    }
    if (snapshot.modelId !== this.model.id) {
      throw new Error(`Save is for model "${snapshot.modelId}", not "${this.model.id}"`);
    }
    // Saves from older builds may lack state sections added since: fill them from a fresh start.
    const state = structuredClone(snapshot.state) as S;
    if (state && typeof state === 'object') {
      const fresh = this.model.init(snapshot.initialCondition) as Record<string, unknown>;
      for (const k of Object.keys(fresh)) if (!(k in state)) (state as Record<string, unknown>)[k] = fresh[k];
    }
    this.state = state;
    this.initialCondition = snapshot.initialCondition;
    this.inputs = { ...this.defaultInputs(snapshot.initialCondition), ...snapshot.inputs };
    this.stepCount = snapshot.stepCount;
    this.accumulator = 0;
    this.clearButtons();
  }

  private clearButtons(): void {
    this.unseenPresses.clear();
    this.deferredReleases.clear();
  }

  /** Returns true if the step raised a slowdown event. */
  private runStep(events: SimEvent[]): boolean {
    let slowdown = false;
    const ctx: StepContext = {
      simTime: this.simTime,
      emit: (e) => {
        events.push(e);
        if (e.kind === 'slowdown') slowdown = true;
      },
    };
    this.model.step(this.state, this.inputs, this.model.dt, ctx);
    this.stepCount++;
    this.unseenPresses.clear();
    for (const id of this.deferredReleases) this.inputs[id] = false;
    this.deferredReleases.clear();
    this.onStep?.(this.simTime);
    return slowdown;
  }

  private defaultInputs(ic: InitialCondition): InputValues {
    const inputs: InputValues = {};
    for (const def of this.model.inputs) inputs[def.id] = def.default;
    return { ...inputs, ...(this.model.initInputs?.(ic) ?? {}) } as InputValues;
  }
}
