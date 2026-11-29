/** Unit 2 plant state: plain JSON, saved and restored as a whole. */
import type { AnnunciatorState } from '../../control/annunciator';
import type { GameState } from '../game/types';
import type { CirculationState } from './circulation';
import type { CoreState } from './core';
import type { ControlState } from './control';
import type { FeedState } from './feed';
import type { ProtectionState } from './protection';
import type { SteamState } from './steam';

export interface Unit2State {
  /** Simulated seconds since the start. */
  time: number;
  core: CoreState;
  circ: CirculationState;
  steam: SteamState;
  feed: FeedState;
  ctl: ControlState;
  protection: ProtectionState;
  /** Display options and trip blocks copied from the inputs each step (for the read-out and alarms). */
  ormLive: boolean;
  blocks: boolean;
  az5: {
    active: boolean;
    cause: string;
  };
  ann: AnnunciatorState;
  /** Latches so interlock messages are not repeated every step. */
  notices: Record<string, boolean>;
  game: GameState;
}
