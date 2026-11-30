/**
 * Shared sessions: who may do what. The host enforces this on every message a
 * joiner sends; a joiner's window checks it too, so refused controls answer at
 * once instead of after a round trip.
 *
 * The host is the shift supervisor: time, restarts, saves, scenarios, faults,
 * grid sessions and tutorials. Operators hold control areas; an area's
 * controls are live only for whoever holds it, and every screen is visible
 * to everyone. Observers watch.
 */
import type { ToSim } from '../protocol';
import type { InputDef } from '../types';
import type { Access, SessionRules } from './wire';

export interface AreaDef {
  id: string;
  label: string;
  /** Input groups (InputDef.group) whose controls belong to this area. */
  groups: string[];
  /** Model commands (by name prefix) that belong to this area, e.g. rod selection. */
  commands?: string[];
}

/** A plant's session layout. */
export interface SessionConfig {
  /** Identifies the simulator, so a joiner cannot connect to the other plant's host. */
  app: string;
  areas: AreaDef[];
  /** Controls any operator may use whatever they hold (alarm acknowledge, the manual trip). */
  openInputs: string[];
}

/** The area an input belongs to, if any. */
export function inputArea(cfg: SessionConfig, def: InputDef): AreaDef | undefined {
  return cfg.areas.find((a) => a.groups.includes(def.group));
}

/** The area a model command belongs to; undefined means it is the supervisor's. */
export function commandArea(cfg: SessionConfig, name: string): AreaDef | undefined {
  return cfg.areas.find((a) => a.commands?.some((p) => name.startsWith(p)));
}

/** May this person operate this input? */
export function mayOperate(cfg: SessionConfig, access: Access, rules: SessionRules, def: InputDef): boolean {
  if (access.role !== 'operator') return false;
  if (rules.freeForAll || cfg.openInputs.includes(def.id)) return true;
  const area = inputArea(cfg, def);
  return area !== undefined && access.areas.includes(area.id);
}

/**
 * Check one message from a joiner. Returns null if it may go through, or the
 * reason it is refused.
 */
export function refusal(
  cfg: SessionConfig,
  access: Access,
  rules: SessionRules,
  inputs: ReadonlyMap<string, InputDef>,
  msg: ToSim,
): string | null {
  switch (msg.type) {
    case 'getHistory':
    case 'save':
    case 'bye':
      return null;
    case 'identify':
      return 'Names are set when you join';
    case 'setTimeScale':
    case 'setPaused':
    case 'step':
      return 'Only the supervisor (the host) controls time';
    case 'reset':
    case 'load':
      return 'Only the supervisor (the host) can restart or load the plant';
    case 'setInput': {
      const def = inputs.get(msg.id);
      if (!def) return `Unknown control ${msg.id}`;
      // Letting go of a button is always allowed: it only ends this person's own hold.
      if (def.kind === 'button' && !msg.value) return null;
      if (mayOperate(cfg, access, rules, def)) return null;
      if (access.role === 'observer') return 'Observers cannot operate controls';
      const area = inputArea(cfg, def);
      return area ? `${def.label}: the ${area.label} area is not yours` : `${def.label}: only the supervisor can use this`;
    }
    case 'command': {
      const area = commandArea(cfg, msg.name);
      if (!area) return 'Scenarios, faults, grid sessions and tutorials are for the supervisor (the host)';
      if (access.role !== 'operator') return 'Observers cannot operate controls';
      if (rules.freeForAll || access.areas.includes(area.id)) return null;
      return `The ${area.label} area is not yours`;
    }
  }
}

/** Give `areas` to one person and take them from everyone else (an area has one holder). */
export function assignAreas(holders: Map<string, Access>, id: string, areas: string[]): void {
  for (const [other, acc] of holders) {
    if (other !== id) acc.areas = acc.areas.filter((a) => !areas.includes(a));
  }
  const mine = holders.get(id);
  if (mine) mine.areas = [...areas];
}
