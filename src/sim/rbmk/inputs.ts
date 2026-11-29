/** Unit 2 operator inputs. */
import type { InputDef } from '../../engine/types';
import { ROD_GROUPS } from './groups';

export const INPUTS: InputDef[] = [
  { id: 'ROD.GROUP', label: 'Rod group', group: 'Reactor', kind: 'select', options: ROD_GROUPS.map(({ value, label }) => ({ value, label })), default: 9 },
  { id: 'ROD.OUT', label: 'Withdraw', group: 'Reactor', kind: 'button', default: false },
  { id: 'ROD.IN', label: 'Insert', group: 'Reactor', kind: 'button', default: false },
  { id: 'AZ5.MANUAL', label: 'AZ-5 (emergency shutdown)', group: 'Protection', kind: 'button', default: false },
  { id: 'AZ5.RESET', label: 'AZ-5 reset', group: 'Protection', kind: 'button', default: false },
  { id: 'ALARM.ACK', label: 'Acknowledge alarms', group: 'Protection', kind: 'button', default: false },
];
