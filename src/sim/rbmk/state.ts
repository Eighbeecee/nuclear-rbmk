/** Unit 2 plant state: plain JSON, saved and restored as a whole. */
import type { AnnunciatorState } from '../../control/annunciator';
import type { GameState } from '../game/types';
import type { CoreState } from './core';

export interface Unit2State {
  /** Simulated seconds since the start. */
  time: number;
  core: CoreState;
  az5: {
    active: boolean;
    cause: string;
  };
  ann: AnnunciatorState;
  /** Latches so interlock messages are not repeated every step. */
  notices: Record<string, boolean>;
  game: GameState;
}
