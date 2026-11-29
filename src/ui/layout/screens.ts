/**
 * Unit 2 screens, described as data (panels of widgets bound to tags and
 * inputs) so both themes and every window share them. R1 screens: the core
 * and its rods; the full set (including the rod selection panel and the
 * axial and zone power maps) arrives in R5.
 */
import type { Screen, Widget } from './types';

const zone = (z: number): Widget => ({ kind: 'value', tag: `CORE.ZONE.${z}` });

export const SCREENS: Screen[] = [
  {
    id: 'reactor',
    title: 'Reactor',
    key: '1',
    panels: [
      {
        title: 'Nuclear instruments',
        widgets: [
          { kind: 'value', tag: 'NI.POWER.PCT', big: true, warn: [0, 100], alarm: [0, 104] },
          { kind: 'value', tag: 'NI.POWER.WR' },
          { kind: 'value', tag: 'NI.POWER.MW' },
          { kind: 'value', tag: 'NI.PERIOD.S' },
          { kind: 'value', tag: 'CORE.KEFF' },
          { kind: 'value', tag: 'CORE.DESIGN' },
        ],
      },
      {
        title: 'Rod control',
        widgets: [
          { kind: 'value', tag: 'ROD.ORM', big: true, warn: [30, 200], alarm: [15, 200] },
          { kind: 'value', tag: 'ROD.ORM.LIMIT' },
          { kind: 'select', input: 'ROD.GROUP' },
          { kind: 'button', input: 'ROD.OUT', label: '▲ Withdraw' },
          { kind: 'button', input: 'ROD.IN', label: '▼ Insert' },
          { kind: 'value', tag: 'ROD.MOVING' },
        ],
      },
      {
        title: 'Reactivity',
        widgets: [
          { kind: 'value', tag: 'RX.RHO.TOTAL', big: true },
          { kind: 'value', tag: 'RX.RHO.RODS' },
          { kind: 'value', tag: 'RX.RHO.XENON' },
          { kind: 'value', tag: 'RX.RHO.SAMARIUM' },
          { kind: 'value', tag: 'RX.RHO.DOPPLER' },
          { kind: 'value', tag: 'RX.RHO.VOID' },
          { kind: 'value', tag: 'RX.RHO.GRAPHITE' },
          { kind: 'value', tag: 'RX.RHO.COOLANT' },
          { kind: 'value', tag: 'RX.XENON.REL' },
        ],
      },
      {
        title: 'Power shape',
        widgets: [
          { kind: 'value', tag: 'CORE.AO', warn: [-20, 20] },
          { kind: 'value', tag: 'CORE.TILT', warn: [0, 10] },
          { kind: 'value', tag: 'CORE.TILT.LR' },
          { kind: 'value', tag: 'CORE.PEAK' },
          { kind: 'note', text: 'Zone powers, % of rated (inner ring 1–4, outer ring 5–12, counter-clockwise from the east).' },
          ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(zone),
        ],
      },
      {
        title: 'Core temperatures',
        widgets: [
          { kind: 'value', tag: 'CORE.FUEL.AVG' },
          { kind: 'value', tag: 'CORE.FUEL.MAX', warn: [0, 2000], alarm: [0, 2400] },
          { kind: 'value', tag: 'CORE.GRAPHITE.AVG' },
          { kind: 'value', tag: 'CORE.GRAPHITE.MAX', warn: [0, 850] },
          { kind: 'value', tag: 'CORE.COOLANT.AVG' },
          { kind: 'value', tag: 'CORE.VOID.AVG' },
          { kind: 'value', tag: 'CORE.DECAY_HEAT.MW' },
        ],
      },
    ],
  },
  {
    id: 'protection',
    title: 'Protection',
    key: '2',
    panels: [
      {
        title: 'Emergency protection',
        widgets: [
          { kind: 'lamp', tag: 'AZ5.ACTIVE', on: 'AZ-5 ACTIVE', off: 'AZ-5 clear', bad: true },
          { kind: 'value', tag: 'AZ5.CAUSE' },
          { kind: 'button', input: 'AZ5.MANUAL', label: 'AZ-5', style: 'danger' },
          { kind: 'button', input: 'AZ5.RESET', label: 'AZ-5 reset', style: 'primary' },
          { kind: 'note', text: 'AZ-5 inserts every rod. After a reset, withdraw the emergency (AZ) rods with the rod group selector before restarting.' },
        ],
      },
    ],
  },
  {
    id: 'trends',
    title: 'Trends',
    key: '3',
    panels: [
      { title: 'Power', widgets: [{ kind: 'trend', title: 'Power', unit: '%', log: true, min: 1e-8, max: 200, pens: [{ tag: 'NI.POWER.WR' }] }] },
      {
        title: 'Reactivity',
        widgets: [{ kind: 'trend', title: 'Reactivity', unit: 'pcm', pens: [{ tag: 'RX.RHO.XENON' }, { tag: 'RX.RHO.VOID' }, { tag: 'RX.RHO.DOPPLER' }, { tag: 'RX.RHO.GRAPHITE' }] }],
      },
      { title: 'Margin', widgets: [{ kind: 'trend', title: 'ORM', unit: 'rods', min: 0, pens: [{ tag: 'ROD.ORM' }, { tag: 'ROD.ORM.LIMIT' }] }] },
      { title: 'Shape', widgets: [{ kind: 'trend', title: 'Axial offset and tilt', unit: '%', pens: [{ tag: 'CORE.AO' }, { tag: 'CORE.TILT.LR' }] }] },
    ],
  },
  {
    id: 'scenarios',
    title: 'Learn & scenarios',
    key: '4',
    panels: [
      { title: 'Tutorials', widgets: [{ kind: 'tutorials' }] },
      { title: 'Current scenario', widgets: [{ kind: 'scenario' }] },
      { title: 'Scenario library', span: 2, widgets: [{ kind: 'scenarioList' }] },
      { title: 'Fault injection (sandbox)', widgets: [{ kind: 'faults' }] },
    ],
  },
];
