/**
 * Shared sessions (R12): this plant's control areas. An operator holds one or
 * more areas; the host (shift supervisor) assigns them.
 */
import type { SessionConfig } from '../engine/session/policy';

export const SESSION_CONFIG: SessionConfig = {
  app: 'unit2-rbmk',
  areas: [
    // Rod selection on the panel goes with the reactor.
    { id: 'reactor', label: 'Reactor and protection', groups: ['Reactor', 'Protection'], commands: ['rods.'] },
    { id: 'circulation', label: 'Circulation and feed', groups: ['Circulation', 'Feedwater'] },
    { id: 'turbines', label: 'Turbines and steam', groups: ['Steam', 'Turbines', 'Grid'] },
  ],
  // Anyone at the desk may acknowledge alarms or press AZ-5.
  openInputs: ['ALARM.ACK', 'AZ5.MANUAL'],
};
