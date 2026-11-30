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
  /** Control positions copied from the inputs each step, for tutorials and the advisor (PANEL.* tags). */
  panel: Record<string, number>;
  /** Grid auto-dispatch trim, MWe: integral correction for the turbines' part-load efficiency. */
  dispatchTrim: number;
  az5: {
    active: boolean;
    cause: string;
  };
  /**
   * Pumps fed from a turbine-generator's own bus (the 1986 rundown test): when
   * that turbine's stop valves are shut, they slow with its shaft.
   */
  rundown: { tg: number; pumps: number[] } | null;
  /** A large power excursion destroys the core and ends the run. */
  damage: { destroyed: boolean; cause: string; time: number; peakPower: number };
  /** Values faults hold (e.g. the position a stuck valve stuck at). */
  faultData: Record<string, number>;
  ann: AnnunciatorState;
  /** Latches so interlock messages are not repeated every step. */
  notices: Record<string, boolean>;
  game: GameState;
}
