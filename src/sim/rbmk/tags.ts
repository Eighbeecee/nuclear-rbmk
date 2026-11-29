/** Unit 2 tag database: every indication the UI and tests can read. */
import type { TagDef } from '../../engine/types';
import { gameTagDefs } from '../game/game';
import { RATED_THERMAL_MW, ZONES } from '../params';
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
  { id: 'AZ5.ACTIVE', label: 'AZ-5 active', group: 'Protection' },
  { id: 'AZ5.CAUSE', label: 'AZ-5 cause', group: 'Protection' },
  { id: 'ALARM.UNACKED', label: 'Unacknowledged alarms', group: 'Alarms', precision: 0 },
  { id: 'ALARM.LIST', label: 'Alarms present', group: 'Alarms' },
  ...ALARMS.map((a) => ({ id: `ALM.${a.id}`, label: a.label, group: `Annunciator: ${a.group}`, precision: 0 })),
  ...gameTagDefs(GAME),
];
