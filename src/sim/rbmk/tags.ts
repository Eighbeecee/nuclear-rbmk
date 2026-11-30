/** Unit 2 tag database: every indication the UI and tests can read. */
import { PANEL } from './panel';
import type { TagDef } from '../../engine/types';
import { gameTagDefs } from '../game/game';
import { MCP_PER_HALF, RATED_THERMAL_MW, TG_COUNT, ZONES } from '../params';
import { ALARMS } from './alarms';
import { GAME } from './game';
import { ZONE_NAMES } from './lattice';

const R = 'Reactivity';
const C = 'Core';

export const TAGS: TagDef[] = [
  { id: 'NI.POWER.PCT', label: 'Reactor power (fission)', group: 'Nuclear instruments', unit: '%', precision: 2, min: 0, max: 120 },
  { id: 'NI.POWER.MW', label: 'Thermal power', group: 'Nuclear instruments', unit: 'MW', precision: 0, min: 0, max: RATED_THERMAL_MW * 1.2 },
  { id: 'NI.POWER.WR', label: 'Wide-range power', group: 'Nuclear instruments', unit: '%', precision: 2, min: 1e-8, max: 200, log: true },
  { id: 'NI.PERIOD.S', label: 'Reactor period', group: 'Nuclear instruments', unit: 's', precision: 0 },
  { id: 'CORE.DECAY_HEAT.MW', label: 'Decay heat', group: C, unit: 'MW', precision: 1 },
  { id: 'CORE.KEFF', label: 'k-effective', group: C, precision: 5, min: 0.9, max: 1.01 },
  { id: 'CORE.DESIGN', label: 'Core design', group: C },
  { id: 'RX.RHO.TOTAL', label: 'Total reactivity', group: R, unit: 'pcm', precision: 1, min: -3000, max: 500 },
  { id: 'RX.RHO.RODS', label: 'Control rods', group: R, unit: 'pcm', precision: 0 },
  { id: 'RX.RHO.XENON', label: 'Xenon', group: R, unit: 'pcm', precision: 0 },
  { id: 'RX.RHO.SAMARIUM', label: 'Samarium', group: R, unit: 'pcm', precision: 0 },
  { id: 'RX.RHO.DOPPLER', label: 'Doppler (fuel temp.)', group: R, unit: 'pcm', precision: 0 },
  { id: 'RX.RHO.VOID', label: 'Coolant void', group: R, unit: 'pcm', precision: 0 },
  { id: 'RX.RHO.GRAPHITE', label: 'Graphite temp.', group: R, unit: 'pcm', precision: 0 },
  { id: 'RX.RHO.COOLANT', label: 'Coolant temp.', group: R, unit: 'pcm', precision: 0 },
  { id: 'RX.XENON.REL', label: 'Xenon (rel. to 100 % eq.)', group: R, unit: '%', precision: 1, min: 0, max: 300 },
  { id: 'ROD.ORM', label: 'Operational reactivity margin', group: 'Rods', unit: 'rods', precision: 1, min: 0, max: 120 },
  { id: 'ROD.ORM.LIVE', label: 'ORM (live)', group: 'Rods', unit: 'rods', precision: 1, min: 0, max: 120 },
  { id: 'ROD.ORM.AGE', label: 'ORM age (SKALA)', group: 'Rods', unit: 'min', precision: 1, min: 0, max: 10 },
  { id: 'ROD.ORM.PENDING', label: 'Requested ORM ready in', group: 'Rods', unit: 's', precision: 0 },
  { id: 'ROD.SELECTED', label: 'Selected rods (JSON)', group: 'Rods' },
  { id: 'ROD.DRIVEN', label: 'Rods the drive buttons move: the selection or the chosen group (JSON)', group: 'Rods' },
  { id: 'ROD.MOTION', label: 'Rod motion (JSON: −1 out, 1 in)', group: 'Rods' },
  { id: 'ROD.MANUAL_REGS', label: 'Regulator rods in manual (JSON)', group: 'Rods' },
  { id: 'ROD.WITHDRAW.BLOCK', label: 'Withdrawal blocked', group: 'Rods' },
  { id: 'AZ.COCKED', label: 'Emergency rods cocked', group: 'Protection' },
  { id: 'REG.REF', label: 'Regulator power reference', group: 'Regulator', unit: 'MW', precision: 0, min: 0, max: RATED_THERMAL_MW * 1.1 },
  { id: 'REG.ERROR', label: 'Power error (actual − reference)', group: 'Regulator', unit: '%', precision: 2, min: -5, max: 5 },
  { id: 'REG.AR.POS', label: 'AR rods average insertion', group: 'Regulator', unit: 'm', precision: 2, min: 0, max: 7 },
  { id: 'REG.LAR.POS', label: 'LAR rods average insertion', group: 'Regulator', unit: 'm', precision: 2, min: 0, max: 7 },
  { id: 'REG.LIMIT', label: 'Regulator rods at end of travel', group: 'Regulator' },
  { id: 'TRIP.SIGNALS', label: 'Trip signals present', group: 'Protection' },
  { id: 'STEPBACK.ACTIVE', label: 'Power reduction in progress', group: 'Protection' },
  { id: 'STEPBACK.TARGET', label: 'Power reduction target', group: 'Protection', unit: '%', precision: 0 },
  { id: 'ECCS.ACTIVE', label: 'ECCS injecting', group: 'Protection' },
  { id: 'ECCS.FLOW', label: 'ECCS flow', group: 'Protection', unit: 'kg/s', precision: 0, min: 0, max: 400 },
  { id: 'ROD.ORM.LIMIT', label: 'ORM limit', group: 'Rods', unit: 'rods', precision: 0 },
  { id: 'ROD.POS', label: 'Rod positions (JSON, m inserted)', group: 'Rods' },
  { id: 'ROD.MOVING', label: 'Rods moving', group: 'Rods', precision: 0 },
  { id: 'CORE.AO', label: 'Axial offset (top − bottom)', group: C, unit: '%', precision: 1, min: -50, max: 50 },
  { id: 'CORE.AXIAL', label: 'Axial power shape (JSON)', group: C },
  ...Array.from({ length: ZONES }, (_, z) => ({ id: `CORE.ZONE.${z + 1}`, label: `Zone ${z + 1} power (${ZONE_NAMES[z]})`, group: 'Zones', unit: '%', precision: 1, min: 0, max: 200 })),
  { id: 'CORE.TILT', label: 'Radial tilt', group: C, unit: '%', precision: 1, min: 0, max: 50 },
  { id: 'CORE.TILT.LR', label: 'Left − right power', group: C, unit: '%', precision: 1, min: -50, max: 50 },
  { id: 'CORE.PEAK', label: 'Peak node power (rel.)', group: C, precision: 2, min: 0, max: 4 },
  { id: 'CORE.FUEL.AVG', label: 'Fuel average temperature', group: C, unit: '°C', precision: 0, min: 0, max: 1500 },
  { id: 'CORE.FUEL.MAX', label: 'Fuel centreline (hottest node)', group: C, unit: '°C', precision: 0, min: 0, max: 2800 },
  { id: 'CORE.GRAPHITE.AVG', label: 'Graphite average temperature', group: C, unit: '°C', precision: 0, min: 0, max: 800 },
  { id: 'CORE.GRAPHITE.MAX', label: 'Graphite hottest node', group: C, unit: '°C', precision: 0, min: 0, max: 800 },
  { id: 'CORE.VOID.AVG', label: 'Core average void', group: C, unit: '%', precision: 1, min: 0, max: 100 },
  { id: 'CORE.COOLANT.AVG', label: 'Coolant average temperature', group: C, unit: '°C', precision: 1, min: 0, max: 320 },
  // Circulation (loop 1 = left half, loop 2 = right half).
  ...[1, 2].flatMap((n) => {
    const g = `Loop ${n}`;
    return [
      { id: `LOOP.${n}.FLOW`, label: `Loop ${n} flow`, group: g, unit: 'kg/s', precision: 0, min: 0, max: 8000 },
      { id: `LOOP.${n}.HEAT`, label: `Loop ${n} core heat`, group: g, unit: 'MW', precision: 0, min: 0, max: 2000 },
      { id: `LOOP.${n}.QUALITY`, label: `Loop ${n} outlet steam quality`, group: g, unit: '%', precision: 1, min: 0, max: 30 },
      { id: `LOOP.${n}.INLET`, label: `Loop ${n} channel inlet temperature`, group: g, unit: '°C', precision: 1, min: 0, max: 300 },
      { id: `LOOP.${n}.CAV`, label: `Loop ${n} pump suction margin`, group: g, unit: 'K', precision: 1, min: -5, max: 20 },
      { id: `DRUM.${n}.PRESS`, label: `Loop ${n} drum pressure`, group: g, unit: 'MPa', precision: 2, min: 0, max: 9 },
      { id: `DRUM.${n}.LEVEL`, label: `Loop ${n} drum level`, group: g, unit: '%', precision: 1, min: 0, max: 100 },
      { id: `DRUM.${n}.TEMP`, label: `Loop ${n} drum temperature`, group: g, unit: '°C', precision: 1, min: 0, max: 300 },
      { id: `STEAM.${n}.FLOW`, label: `Loop ${n} steam flow`, group: g, unit: 'kg/s', precision: 0, min: 0, max: 1000 },
      { id: `FW.${n}.FLOW`, label: `Loop ${n} feedwater flow`, group: g, unit: 'kg/s', precision: 0, min: 0, max: 1100 },
      { id: `FW.${n}.VALVE`, label: `Loop ${n} feed valve`, group: g, unit: '%', precision: 0, min: 0, max: 100 },
    ];
  }),
  ...Array.from({ length: 2 * MCP_PER_HALF }, (_, k) => [
    { id: `MCP.${k + 1}.SPEED`, label: `MCP ${k + 1} speed`, group: 'Pumps', unit: '%', precision: 0, min: 0, max: 100 },
    { id: `MCP.${k + 1}.FLOW`, label: `MCP ${k + 1} flow`, group: 'Pumps', unit: 'kg/s', precision: 0, min: 0, max: 3000 },
  ]).flat(),
  { id: 'PUMPS.MW', label: 'Pump heat', group: 'Pumps', unit: 'MW', precision: 1 },
  { id: 'COOLDOWN.MW', label: 'Cooldown heat removal', group: 'Pumps', unit: 'MW', precision: 1, min: 0, max: 60 },
  // Steam and turbines.
  { id: 'HDR.PRESS', label: 'Steam header pressure', group: 'Steam', unit: 'MPa', precision: 2, min: 0, max: 9 },
  { id: 'PRESS.REG', label: 'Pressure regulator drives', group: 'Steam' },
  { id: 'BRUK.POS', label: 'BRU-K position', group: 'Steam', unit: '%', precision: 0, min: 0, max: 100 },
  { id: 'BRUK.FLOW', label: 'BRU-K steam flow', group: 'Steam', unit: 'kg/s', precision: 0, min: 0, max: 1100 },
  { id: 'BRUA.POS', label: 'BRU-A position', group: 'Steam', unit: '%', precision: 0, min: 0, max: 100 },
  { id: 'SAFETY.OPEN', label: 'Main safety valves open', group: 'Steam' },
  ...Array.from({ length: TG_COUNT }, (_, k) => {
    const g = `Turbine ${k + 1}`;
    return [
      { id: `TG.${k + 1}.STATE`, label: `TG ${k + 1} state`, group: g },
      { id: `TG.${k + 1}.SPEED`, label: `TG ${k + 1} speed`, group: g, unit: 'rpm', precision: 0, min: 0, max: 3300 },
      { id: `TG.${k + 1}.GV`, label: `TG ${k + 1} governor valves`, group: g, unit: '%', precision: 0, min: 0, max: 100 },
      { id: `TG.${k + 1}.MWE`, label: `TG ${k + 1} output`, group: g, unit: 'MWe', precision: 0, min: 0, max: 550 },
      { id: `TG.${k + 1}.STEAM`, label: `TG ${k + 1} steam flow`, group: g, unit: 'kg/s', precision: 0, min: 0, max: 900 },
      { id: `TG.${k + 1}.ONLINE`, label: `TG ${k + 1} on line`, group: g },
    ];
  }).flat(),
  { id: 'GEN.MWE', label: 'Electrical output', group: 'Turbines', unit: 'MWe', precision: 0, min: 0, max: 1050 },
  { id: 'PLANT.EFFICIENCY', label: 'Net efficiency', group: 'Turbines', unit: '%', precision: 1, min: 0, max: 40 },
  { id: 'EFW.RUNNING', label: 'Emergency feed pumps running', group: 'Feedwater' },
  { id: 'AZ5.ACTIVE', label: 'AZ-5 active', group: 'Protection' },
  { id: 'AZ5.CAUSE', label: 'AZ-5 cause', group: 'Protection' },
  { id: 'CORE.DESTROYED', label: 'Core destroyed', group: 'Protection' },
  ...PANEL.map(([k, id]) => ({ id: `PANEL.${k}`, label: `Control position: ${id}`, group: 'Panel' })),
  { id: 'CORE.DAMAGE', label: 'Core damage', group: 'Protection' },
  { id: 'CORE.DRYOUT', label: 'Nodes in dryout', group: 'Protection', precision: 0 },
  { id: 'CORE.CLAD.MAX', label: 'Hottest cladding', group: 'Protection', unit: '°C', precision: 0, min: 0, max: 1400 },
  { id: 'CORE.CLAD.FAILED', label: 'Nodes with failed cladding', group: 'Protection', precision: 0 },
  { id: 'CORE.FRAGMENTED', label: 'Nodes with fragmented fuel', group: 'Protection', precision: 0 },
  { id: 'CORE.ENTHALPY', label: 'Hottest fuel enthalpy', group: 'Protection', unit: 'J/g', precision: 0, min: 0, max: 1000 },
  { id: 'CORE.ENTHALPY.PEAK', label: 'Peak fuel enthalpy this run', group: 'Protection', unit: 'J/g', precision: 0 },
  { id: 'CHANNELS.RUPTURED', label: 'Ruptured fuel channels', group: 'Protection', precision: 0 },
  { id: 'CORE.PEAK_POWER', label: 'Peak power this run', group: 'Reactor', unit: '%', precision: 0 },
  { id: 'RUNDOWN.ACTIVE', label: 'Pumps on turbine rundown supply', group: 'Circulation' },
  { id: 'RUNDOWN.FREQ', label: 'Rundown bus frequency', group: 'Circulation', unit: 'Hz', precision: 2, min: 0, max: 52 },
  { id: 'ALARM.UNACKED', label: 'Unacknowledged alarms', group: 'Alarms', precision: 0 },
  { id: 'ALARM.LIST', label: 'Alarms present', group: 'Alarms' },
  ...ALARMS.map((a) => ({ id: `ALM.${a.id}`, label: a.label, group: `Annunciator: ${a.group}`, precision: 0 })),
  ...gameTagDefs(GAME),
];
