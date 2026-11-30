/** Unit 2 operator inputs. */
import { MODE_AUTO_OPTIONS } from './modes';
import type { InputDef } from '../../engine/types';
import { GAME_INPUTS } from '../game/game';
import { CHANNEL_PRESSURE, ROD_DRIVE_SPEED, DRUM_LEVEL_NORMAL, MCP_PER_HALF, RATED_THERMAL_MW, TG_COUNT, TG_RATED_MWE, ZRK_NORMAL } from '../params';
import { EFW_AUTO_MODE, EFW_MODE_OPTIONS, FW_AUTO } from './feed';
import { GROUP_ALL_MANUAL, REG_MODE_OPTIONS, REG_OFF, ROD_GROUPS } from './control';
import { BRUA_AUTO, BRUA_MODE_OPTIONS, BRUK_AUTO, BRUK_MODE_OPTIONS, PRESS_MODE_OPTIONS, PRESS_TURBINE } from './steam';

const MCPS = 2 * MCP_PER_HALF;

export const INPUTS: InputDef[] = [
  { id: 'ROD.GROUP', label: 'Rods to drive', group: 'Reactor', kind: 'select', options: ROD_GROUPS.map(({ value, label, short }) => ({ value, label, short })), default: GROUP_ALL_MANUAL },
  { id: 'ROD.OUT', label: 'Withdraw', group: 'Reactor', kind: 'button', default: false },
  { id: 'ROD.IN', label: 'Insert', group: 'Reactor', kind: 'button', default: false },
  { id: 'ROD.SPEED', label: 'Rod drive speed', group: 'Reactor', unit: 'm/s', kind: 'analog', min: 0.02, max: ROD_DRIVE_SPEED, step: 0.02, default: ROD_DRIVE_SPEED },
  { id: 'REG.MODE', label: 'Power regulator', group: 'Reactor', kind: 'select', options: REG_MODE_OPTIONS, default: REG_OFF },
  { id: 'REG.SP', label: 'Power setpoint', group: 'Reactor', unit: 'MW', kind: 'analog', min: 0, max: RATED_THERMAL_MW * 1.05, step: 10, default: 0 },
  { id: 'REG.RATE', label: 'Power ramp rate', group: 'Reactor', unit: 'MW/min', kind: 'analog', min: 5, max: 300, step: 5, default: 60 },
  { id: 'ORM.REQUEST', label: 'Request ORM (SKALA)', group: 'Reactor', kind: 'button', default: false },
  { id: 'ORM.LIVE', label: 'Show ORM live (aid)', group: 'Reactor', kind: 'switch', default: false },
  { id: 'AZ5.MANUAL', label: 'AZ-5 (emergency shutdown)', group: 'Protection', kind: 'button', default: false },
  { id: 'AZ5.RESET', label: 'AZ-5 reset', group: 'Protection', kind: 'button', default: false },
  { id: 'AZ.COCK', label: 'Cock emergency rods', group: 'Protection', kind: 'button', default: false },
  { id: 'BLOCK.TG', label: 'Block trip on loss of both turbines', group: 'Protection', kind: 'switch', default: false },
  { id: 'BLOCK.DRUM', label: 'Block drum level and pressure trips', group: 'Protection', kind: 'switch', default: false },
  { id: 'ECCS.MANUAL', label: 'ECCS start', group: 'Protection', kind: 'button', default: false },
  { id: 'ECCS.RESET', label: 'ECCS reset', group: 'Protection', kind: 'button', default: false },
  { id: 'ECCS.BLOCK', label: 'Block ECCS', group: 'Protection', kind: 'switch', default: false },
  { id: 'ALARM.ACK', label: 'Acknowledge alarms', group: 'Protection', kind: 'button', default: false },

  // Circulation: pumps 1–4 on loop 1 (left half), 5–8 on loop 2.
  ...Array.from({ length: MCPS }, (_, k) => ({ id: `MCP.${k + 1}.RUN`, label: `MCP ${k + 1}`, group: 'Circulation', kind: 'switch' as const, default: k % MCP_PER_HALF < 3 })),
  ...Array.from({ length: MCPS }, (_, k) => ({
    id: `MCP.${k + 1}.VALVE`,
    label: `MCP ${k + 1} flow valve`,
    group: 'Circulation',
    unit: '%',
    kind: 'analog' as const,
    min: 5,
    max: 100,
    step: 1,
    default: ZRK_NORMAL * 100,
  })),
  { id: 'COOLDOWN.RUN', label: 'Cooldown circuit', group: 'Circulation', kind: 'switch', default: false },
  { id: 'BLOWDOWN', label: 'Drum blowdown (to purification), per loop', group: 'Circulation', unit: 'kg/s', kind: 'analog', min: 0, max: 50, step: 1, default: 0 },

  // Drum pressure and steam.
  { id: 'PRESS.MODE', label: 'Pressure regulator', group: 'Steam', kind: 'select', options: PRESS_MODE_OPTIONS, default: PRESS_TURBINE },
  { id: 'PRESS.SP', label: 'Drum pressure setpoint', group: 'Steam', unit: 'MPa', kind: 'analog', min: 1, max: 7.5, step: 0.01, default: CHANNEL_PRESSURE },
  { id: 'BRUK.MODE', label: 'BRU-K (dump to condenser)', group: 'Steam', kind: 'select', options: BRUK_MODE_OPTIONS, default: BRUK_AUTO },
  { id: 'BRUK.MAN', label: 'BRU-K manual position', group: 'Steam', unit: '%', kind: 'analog', min: 0, max: 100, step: 1, default: 0 },
  { id: 'BRUA.MODE', label: 'BRU-A (dump to atmosphere)', group: 'Steam', kind: 'select', options: BRUA_MODE_OPTIONS, default: BRUA_AUTO },

  // Feedwater.
  { id: 'MFP.RUN', label: 'Main feed pumps', group: 'Feedwater', kind: 'switch', default: true },
  { id: 'EFW.MODE', label: 'Emergency feed pumps', group: 'Feedwater', kind: 'select', options: EFW_MODE_OPTIONS, default: EFW_AUTO_MODE },
  ...[1, 2].flatMap((n) => [
    { id: `FW.${n}.MODE`, label: `Loop ${n} feed control`, group: 'Feedwater', kind: 'select' as const, options: MODE_AUTO_OPTIONS, default: FW_AUTO },
    { id: `FW.${n}.SP`, label: `Loop ${n} drum level setpoint`, group: 'Feedwater', unit: '%', kind: 'analog' as const, min: 20, max: 80, step: 1, default: DRUM_LEVEL_NORMAL },
    { id: `FW.${n}.MAN`, label: `Loop ${n} feed valve (manual)`, group: 'Feedwater', unit: '%', kind: 'analog' as const, min: 0, max: 100, step: 1, default: 0 },
  ]),

  // Turbine-generators.
  ...Array.from({ length: TG_COUNT }, (_, k) => [
    { id: `TG.${k + 1}.LATCH`, label: `TG ${k + 1} latch / roll`, group: 'Turbines', kind: 'button' as const, default: false },
    { id: `TG.${k + 1}.SYNC`, label: `TG ${k + 1} synchronise`, group: 'Turbines', kind: 'button' as const, default: false },
    { id: `TG.${k + 1}.TRIP`, label: `TG ${k + 1} trip`, group: 'Turbines', kind: 'button' as const, default: false },
    { id: `TG.${k + 1}.LOAD`, label: `TG ${k + 1} load setpoint`, group: 'Turbines', unit: 'MWe', kind: 'analog' as const, min: 0, max: TG_RATED_MWE * 1.05, step: 1, default: 0 },
  ]).flat(),
  { id: 'TG.LOAD.RATE', label: 'Turbine load rate', group: 'Turbines', unit: 'MWe/min', kind: 'analog', min: 1, max: 100, step: 1, default: 20 },
  ...GAME_INPUTS,
];
