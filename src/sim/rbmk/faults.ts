/**
 * Plant faults. Each is a flag in the game state (saved with the game); the
 * plant step reads the flags. One-shot faults act once and do not stay set.
 */
import type { FaultDef } from '../game/types';
import type { Unit2State } from './state';
import { tripTurbine } from './turbine';

export const FAULTS = [
  { id: 'MCP1_TRIP', label: 'MCP 1 trip', group: 'Circulation', description: 'Main circulation pump 1 (loop 1) trips and cannot be restarted until the fault clears.' },
  { id: 'LOOP', label: 'Loss of offsite power', group: 'Electrical', description: 'Offsite power is lost: every main circulation pump and the main feed pumps stop, both turbines trip and the condenser (BRU-K) is lost. The emergency feed pumps run on the diesels.' },
  { id: 'MFP_LOSS', label: 'Loss of main feedwater', group: 'Feedwater', description: 'The main feed pumps trip.' },
  { id: 'EFW_FAIL', label: 'Emergency feed pumps fail', group: 'Feedwater', description: 'The emergency feed pumps will not run.' },
  { id: 'FW1_STUCK', label: 'Loop 1 feed valve stuck', group: 'Feedwater', description: 'The loop 1 feed regulating valve sticks where it is, in automatic or manual.' },
  { id: 'LEVEL1_HIGH', label: 'Loop 1 level channel fails high', group: 'Instruments', description: 'The drum level channel that loop 1 feed control uses reads 15 % high, so automatic control under-feeds. The indicated level stays true.' },
  { id: 'BRUK_FAIL', label: 'BRU-K fails closed', group: 'Steam', description: 'The steam dumps to the condenser will not open.' },
  { id: 'BRUA_OPEN', label: 'BRU-A stuck open', group: 'Steam', description: 'The steam dump to atmosphere sticks fully open.' },
  { id: 'REG_FAIL', label: 'Regulator rod drives fail', group: 'Reactor', description: 'The AR and LAR rods stop moving, in automatic or by hand. AZ-5 still inserts them.' },
  { id: 'TG1_TRIP', label: 'Spurious turbine 1 trip', group: 'Steam', description: 'Turbine-generator 1 trips once.', oneShot: true },
  { id: 'SPURIOUS_AZ5', label: 'Spurious AZ-5', group: 'Reactor', description: 'A spurious protection signal trips the reactor once.', oneShot: true },
] as const satisfies readonly FaultDef[];

export type FaultId = (typeof FAULTS)[number]['id'];

export const fault = (s: Unit2State, id: FaultId) => Boolean(s.game.faults[id]);

/** Loop 1 level channel error with LEVEL1_HIGH, %. */
export const LEVEL_FAULT_BIAS = 15;

export function oneShotFault(s: Unit2State, id: string, say: (text: string) => void): void {
  if (id === 'TG1_TRIP') {
    tripTurbine(s.steam.turbines[0], 'Spurious trip', (e) => e.kind === 'message' && say(e.text));
  } else if (id === 'SPURIOUS_AZ5' && !s.az5.active) {
    s.az5 = { active: true, cause: 'Spurious signal' };
    say('AZ-5: Spurious signal');
  }
}
