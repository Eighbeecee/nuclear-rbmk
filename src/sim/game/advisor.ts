/**
 * Advisor: contextual hints outside the tutorials. Once a second the plant's
 * rules are checked against its tag values; a hint is shown when its condition
 * has held for `delay` seconds (so brief transients stay quiet) and disappears
 * as soon as it clears. Hints are suppressed while a tutorial runs.
 */
import type { TagValues } from '../../engine/types';
import type { GameDefs } from './types';

export interface Hint {
  id: string;
  /** 'info' for advice, 'warn' when something will trip or damage the plant soon. */
  severity: 'info' | 'warn';
  text: string;
  /** Screen that holds the relevant controls. */
  screen: string;
}

export interface AdvisorRule<S> {
  id: string;
  severity: Hint['severity'];
  screen: string;
  /** Seconds the condition must hold before the hint shows. */
  delay: number;
  /** Returns the hint text when the condition holds, otherwise a falsy value. */
  check(t: TagValues, s: S): string | false | undefined | null;
}

export interface AdvisorState {
  /** Seconds of simulated time the advisor has run. */
  t: number;
  clock: number;
  /** Advisor time at which each rule's condition became true. */
  since: Record<string, number>;
  active: Hint[];
}

export const newAdvisor = (): AdvisorState => ({ t: 0, clock: 0, since: {}, active: [] });

const scratch: TagValues = {};

/** Re-evaluate the hints once a second of simulated time. */
export function stepAdvisor<S>(defs: GameDefs<S>, s: S, dt: number): void {
  const g = defs.game(s);
  const a = g.advisor;
  a.t += dt;
  a.clock += dt;
  if (a.clock < 1 - 1e-9) return;
  a.clock = 0;
  if (g.tutorial?.status === 'running') {
    a.since = {};
    a.active = [];
    return;
  }
  defs.read(s, scratch);
  const active: Hint[] = [];
  for (const r of defs.advisor) {
    const text = r.check(scratch, s);
    if (!text) {
      delete a.since[r.id];
      continue;
    }
    a.since[r.id] ??= a.t;
    if (a.t - a.since[r.id]! >= r.delay) active.push({ id: r.id, severity: r.severity, text, screen: r.screen });
  }
  a.active = active;
}
