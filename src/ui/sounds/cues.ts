/**
 * Which sounds to play, decided from plant state alone (no audio here, so it
 * can be unit-tested). The player in player.ts turns cues into sound.
 *
 * - alert:     new or still-unacknowledged alarm windows: a two-tone chime
 *              that repeats until acknowledged.
 * - ringback:  an acknowledged alarm has cleared and waits for reset: a soft
 *              single tone, repeating slowly, only while nothing is alerting.
 * - trip:      the reactor has just tripped: a klaxon, once.
 * - si:        safety injection has just actuated: a rising whoop, once.
 * - warning:   the advisor raised an urgent hint: two short pips, once per hint.
 */
export type Cue = 'alert' | 'ringback' | 'trip' | 'si' | 'warning';

export interface SoundInputs {
  /** Annunciator windows flashing (state 1: alert). */
  alerts: number;
  /** Windows in ringback (state 3). */
  ringbacks: number;
  tripped: boolean;
  si: boolean;
  /** Ids of the advisor's urgent ('warn') hints showing now. */
  warnings: string[];
}

export const ALERT_REPEAT_S = 2.5;
export const RINGBACK_REPEAT_S = 6;

export class CueLogic {
  private prev: SoundInputs | undefined;
  private nextAlert = 0;
  private nextRingback = 0;

  /** Cues to play at wall-clock time `now` (seconds). The first call only records the state. */
  update(cur: SoundInputs, now: number): Cue[] {
    const prev = this.prev;
    this.prev = { ...cur, warnings: [...cur.warnings] };
    if (!prev) {
      // Opening a window (or switching theme) onto existing alarms keeps reminding, but
      // events that already happened do not replay.
      this.nextAlert = cur.alerts > 0 ? now : 0;
      this.nextRingback = now + RINGBACK_REPEAT_S;
      return cur.alerts > 0 ? this.alert(now) : [];
    }
    const cues: Cue[] = [];
    if (cur.tripped && !prev.tripped) cues.push('trip');
    if (cur.si && !prev.si) cues.push('si');
    if (cur.warnings.some((id) => !prev.warnings.includes(id))) cues.push('warning');
    if (cur.alerts > 0) {
      // A new window restarts the chime at once; otherwise it repeats.
      if (cur.alerts > prev.alerts || now >= this.nextAlert) cues.push(...this.alert(now));
    } else if (cur.ringbacks > 0) {
      if (cur.ringbacks > prev.ringbacks || now >= this.nextRingback) {
        cues.push('ringback');
        this.nextRingback = now + RINGBACK_REPEAT_S;
      }
    }
    return cues;
  }

  private alert(now: number): Cue[] {
    this.nextAlert = now + ALERT_REPEAT_S;
    return ['alert'];
  }
}
