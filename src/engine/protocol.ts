/** Messages exchanged between the UI thread and the simulation worker. */
import type { Series } from './history';
import type {
  InitialCondition,
  InputDef,
  InputValue,
  InputValues,
  SimEvent,
  Snapshot,
  TagDef,
  TagValues,
} from './types';

export type ToSim =
  | { type: 'setInput'; id: string; value: InputValue }
  | { type: 'setTimeScale'; scale: number }
  | { type: 'setPaused'; paused: boolean }
  | { type: 'step' }
  | { type: 'reset'; ic: InitialCondition }
  | { type: 'getHistory'; reqId: number; channels: string[]; span: number; tier?: string }
  | { type: 'save'; reqId: number }
  | { type: 'load'; reqId: number; snapshot: Snapshot }
  /** Model-specific command (scenarios, faults). */
  | { type: 'command'; name: string; args?: unknown }
  /** A window is closing (multi-window sessions). */
  | { type: 'bye' };

export interface ModelMeta {
  modelId: string;
  modelName: string;
  dt: number;
  tags: TagDef[];
  inputs: InputDef[];
  historyChannels: string[];
  /** Model-specific catalogue (e.g. scenarios and faults). */
  extras?: unknown;
}

export interface Frame {
  simTime: number;
  timeScale: number;
  paused: boolean;
  /** True if the host could not keep up with the requested time scale. */
  lagging: boolean;
  /** Measured simulated seconds per wall second over the last ~second. */
  actualRate: number;
  initialCondition: InitialCondition;
  tags: TagValues;
  inputs: InputValues;
  /** Events raised since the previous frame. */
  events: SimEvent[];
}

export type FromSim =
  | { type: 'ready'; meta: ModelMeta }
  | { type: 'frame'; frame: Frame }
  | { type: 'history'; reqId: number; series: Series }
  | { type: 'saved'; reqId: number; snapshot: Snapshot }
  | { type: 'loaded'; reqId: number }
  | { type: 'error'; reqId?: number; message: string };
