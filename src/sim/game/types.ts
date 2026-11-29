/**
 * Model-agnostic game layer: scenarios, faults, tutorials, the advisor and
 * grid mode. A plant model supplies its content and a few hooks (GameDefs);
 * the runners here know nothing about the plant's physics.
 */
import type { InitialCondition, InputValues, TagValues } from '../../engine/types';
import type { AdvisorRule, AdvisorState } from './advisor';
import type { GridConfig, GridRun } from './grid';
import type { ScenarioDef, ScenarioRun } from './scenario';
import type { TutorialDef, TutorialRun } from './tutorial';

/** A condition over the plant's tag values (read once a second) and its state. */
export type Cond<S> = (t: TagValues, s: S) => boolean;

export interface FaultDef {
  id: string;
  label: string;
  group: string;
  description: string;
  /** Acts once when injected (e.g. a spurious trip) rather than persisting. */
  oneShot?: boolean;
}

/** The game section of a plant's state (saved with the game). */
export interface GameState {
  scenario: ScenarioRun | null;
  tutorial: TutorialRun | null;
  grid: GridRun | null;
  advisor: AdvisorState;
  /** Active faults by id. */
  faults: Record<string, boolean>;
}

export interface GameDefs<S> {
  /** The game section of a state. */
  game(s: S): GameState;
  /** Fill `out` with the plant's tag values. */
  read(s: S, out: TagValues): void;
  /** A fresh plant state and inputs at a starting condition. */
  init(ic: InitialCondition): { state: S; inputs: InputValues };
  /** Whether the reactor is tripped (ends tutorials and scores in grid mode). */
  tripped(s: S): boolean;
  /** Act on a one-shot fault (e.g. a spurious turbine trip). */
  oneShotFault?(s: S, id: string, emit: (text: string) => void): void;

  scenarios: ScenarioDef<S>[];
  tutorials: TutorialDef<S>[];
  /** Tutorials in which a reactor trip is part of the lesson rather than a failure. */
  tripAllowedIn?: string[];
  advisor: AdvisorRule<S>[];
  faults: FaultDef[];
  grid: GridConfig<S>;
}
