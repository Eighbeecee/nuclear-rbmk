/**
 * Alarm annunciator. Each window is in one of four states:
 *   0 NORMAL      condition clear, acknowledged
 *   1 ALERT       condition present, not yet acknowledged (flashing)
 *   2 ACKED       condition present, acknowledged (steady)
 *   3 CLEARED     condition cleared before acknowledgement (ringback)
 * ACK moves 1 → 2 and 3 → 0.
 */
import type { SimEvent } from '../engine/types';

export const ALM_NORMAL = 0;
export const ALM_ALERT = 1;
export const ALM_ACKED = 2;
export const ALM_CLEARED = 3;

export interface AlarmDef {
  id: string;
  label: string;
  group: string;
  /** Important alarms also post a message to the event log. */
  log?: boolean;
}

export interface AnnunciatorState {
  windows: Record<string, number>;
  prevAck: boolean;
}

export function initAnnunciator(defs: readonly AlarmDef[], active: Record<string, boolean>): AnnunciatorState {
  const windows: Record<string, number> = {};
  for (const d of defs) windows[d.id] = active[d.id] ? ALM_ACKED : ALM_NORMAL;
  return { windows, prevAck: false };
}

export function stepAnnunciator(
  s: AnnunciatorState,
  defs: readonly AlarmDef[],
  active: Record<string, boolean>,
  ack: boolean,
  emit: (e: SimEvent) => void,
): void {
  const ackEdge = ack && !s.prevAck;
  s.prevAck = ack;
  for (const d of defs) {
    const on = Boolean(active[d.id]);
    let w = s.windows[d.id] ?? ALM_NORMAL;
    if (on && (w === ALM_NORMAL || w === ALM_CLEARED)) {
      w = ALM_ALERT;
      if (d.log) emit({ kind: 'message', text: `ALARM: ${d.label}` });
    } else if (!on && w === ALM_ACKED) w = ALM_NORMAL;
    else if (!on && w === ALM_ALERT) w = ALM_CLEARED;
    if (ackEdge) {
      if (w === ALM_ALERT) w = ALM_ACKED;
      else if (w === ALM_CLEARED) w = ALM_NORMAL;
    }
    s.windows[d.id] = w;
  }
}

export const unacknowledgedCount = (s: AnnunciatorState) =>
  Object.values(s.windows).filter((w) => w === ALM_ALERT || w === ALM_CLEARED).length;
