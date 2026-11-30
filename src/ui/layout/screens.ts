/**
 * Unit 2 screens, described as data (panels of widgets bound to tags and
 * inputs) so both themes and every window share them.
 */
import type { Screen, Widget } from './types';

/** One circulation loop: drum, flows, then its four pumps (pumps 1–4 on loop 1, 5–8 on loop 2). */
function loopPanels(n: 1 | 2) {
  const first = (n - 1) * 4 + 1;
  return [
    {
      title: `Loop ${n} (${n === 1 ? 'left' : 'right'} half)`,
      widgets: [
        { kind: 'value', tag: `DRUM.${n}.PRESS`, big: true, warn: [0, 7.2], alarm: [0, 7.5] },
        { kind: 'bar', tag: `DRUM.${n}.LEVEL`, min: 0, max: 100, marks: [{ input: `FW.${n}.SP`, label: 'Setpoint' }, { value: 35, label: 'Low' }, { value: 65, label: 'High' }] },
        { kind: 'value', tag: `DRUM.${n}.TEMP` },
        { kind: 'value', tag: `LOOP.${n}.FLOW` },
        { kind: 'value', tag: `LOOP.${n}.HEAT` },
        { kind: 'value', tag: `LOOP.${n}.QUALITY` },
        { kind: 'value', tag: `LOOP.${n}.INLET` },
        { kind: 'value', tag: `LOOP.${n}.CAV`, warn: [1, 100], alarm: [0, 100] },
        { kind: 'value', tag: `STEAM.${n}.FLOW` },
        { kind: 'value', tag: `FW.${n}.FLOW` },
      ],
    },
    {
      title: `Loop ${n} pumps`,
      widgets: [0, 1, 2, 3].flatMap((k) => [
        { kind: 'switch', input: `MCP.${first + k}.RUN` },
        { kind: 'value', tag: `MCP.${first + k}.SPEED` },
        { kind: 'value', tag: `MCP.${first + k}.FLOW` },
        { kind: 'slider', input: `MCP.${first + k}.VALVE` },
      ]),
    },
  ] as Screen['panels'];
}

function turbinePanel(n: 1 | 2): Screen['panels'][number] {
  return {
    title: `Turbine-generator ${n}`,
    widgets: [
      { kind: 'value', tag: `TG.${n}.STATE`, big: true },
      { kind: 'value', tag: `TG.${n}.MWE`, big: true },
      { kind: 'value', tag: `TG.${n}.SPEED` },
      { kind: 'value', tag: `TG.${n}.GV` },
      { kind: 'value', tag: `TG.${n}.STEAM` },
      { kind: 'button', input: `TG.${n}.LATCH`, label: 'Latch / roll', style: 'primary' },
      { kind: 'button', input: `TG.${n}.SYNC`, label: 'Synchronise', style: 'primary' },
      { kind: 'button', input: `TG.${n}.TRIP`, label: 'Trip', style: 'danger' },
      { kind: 'slider', input: `TG.${n}.LOAD`, readback: `TG.${n}.MWE` },
    ],
  };
}

export const SCREENS: Screen[] = [
  {
    id: 'overview',
    title: 'Overview',
    key: '1',
    panels: [
      { title: 'Plant', span: 3, widgets: [{ kind: 'mimic' }] },
      {
        title: 'Plant status',
        widgets: [
          { kind: 'value', tag: 'NI.POWER.PCT', big: true, warn: [0, 100], alarm: [0, 104] },
          { kind: 'value', tag: 'NI.POWER.MW' },
          { kind: 'value', tag: 'GEN.MWE', big: true },
          { kind: 'value', tag: 'ROD.ORM', warn: [30, 300], alarm: [15, 300] },
          { kind: 'value', tag: 'DRUM.1.PRESS' },
          { kind: 'value', tag: 'DRUM.1.LEVEL' },
          { kind: 'value', tag: 'DRUM.2.LEVEL' },
          { kind: 'value', tag: 'AZ5.CAUSE' },
        ],
      },
      {
        title: 'Reactor control',
        widgets: [
          { kind: 'select', input: 'REG.MODE' },
          { kind: 'slider', input: 'REG.SP', readback: 'NI.POWER.MW' },
          { kind: 'button', input: 'AZ5.MANUAL', label: 'AZ-5', style: 'danger' },
        ],
      },
      { title: 'Power', widgets: [{ kind: 'trend', title: 'Power', unit: '%', log: true, min: 1e-8, max: 200, pens: [{ tag: 'NI.POWER.WR' }] }] },
    ],
  },
  {
    id: 'reactor',
    title: 'Reactor',
    key: '2',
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
        title: 'Power regulator',
        widgets: [
          { kind: 'select', input: 'REG.MODE' },
          { kind: 'slider', input: 'REG.SP', readback: 'NI.POWER.MW' },
          { kind: 'slider', input: 'REG.RATE' },
          { kind: 'value', tag: 'REG.REF' },
          { kind: 'value', tag: 'REG.ERROR', warn: [-1, 1] },
          { kind: 'value', tag: 'REG.AR.POS' },
          { kind: 'value', tag: 'REG.LAR.POS' },
          { kind: 'lamp', tag: 'REG.LIMIT', on: 'Regulator rods at end of travel', off: 'Regulator rods within travel', bad: true },
        ],
      },
      {
        title: 'Reactivity margin (SKALA)',
        widgets: [
          { kind: 'value', tag: 'ROD.ORM', big: true, warn: [30, 300], alarm: [15, 300] },
          { kind: 'value', tag: 'ROD.ORM.LIMIT' },
          { kind: 'value', tag: 'ROD.ORM.AGE' },
          { kind: 'value', tag: 'ROD.ORM.PENDING' },
          { kind: 'button', input: 'ORM.REQUEST', label: 'Request ORM', style: 'primary' },
          { kind: 'switch', input: 'ORM.LIVE' },
          { kind: 'note', text: 'SKALA recalculates the margin every 5 minutes, or about 2 minutes after a request. The live aid shows the present value instead.' },
        ],
      },
      { title: 'Axial power shape', widgets: [{ kind: 'axialShape' }] },
      { title: 'Zone powers', widgets: [{ kind: 'zoneMap' }] },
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
        title: 'Core temperatures',
        widgets: [
          { kind: 'value', tag: 'CORE.FUEL.AVG' },
          { kind: 'value', tag: 'CORE.FUEL.MAX', warn: [0, 2000], alarm: [0, 2400] },
          { kind: 'value', tag: 'CORE.GRAPHITE.AVG' },
          { kind: 'value', tag: 'CORE.GRAPHITE.MAX', warn: [0, 850] },
          { kind: 'value', tag: 'CORE.COOLANT.AVG' },
          { kind: 'value', tag: 'CORE.VOID.AVG' },
          { kind: 'value', tag: 'CORE.PEAK' },
          { kind: 'value', tag: 'CORE.DECAY_HEAT.MW' },
        ],
      },
    ],
  },
  {
    id: 'rods',
    title: 'Rods',
    key: '3',
    panels: [
      { title: 'Rod selection map', span: 2, widgets: [{ kind: 'rodMap' }] },
      {
        title: 'Rod drive',
        widgets: [
          { kind: 'select', input: 'ROD.GROUP' },
          { kind: 'selectedRods' },
          { kind: 'slider', input: 'ROD.SPEED' },
          { kind: 'button', input: 'ROD.OUT', label: '▲ Withdraw' },
          { kind: 'button', input: 'ROD.IN', label: '▼ Insert' },
          { kind: 'value', tag: 'ROD.MOVING' },
          { kind: 'value', tag: 'ROD.WITHDRAW.BLOCK' },
          { kind: 'value', tag: 'ROD.ORM' },
          { kind: 'value', tag: 'NI.POWER.PCT' },
          { kind: 'value', tag: 'NI.PERIOD.S' },
        ],
      },
      {
        title: 'Emergency rods',
        widgets: [
          { kind: 'lamp', tag: 'AZ.COCKED', on: 'Emergency rods cocked', off: 'Emergency rods not cocked' },
          { kind: 'button', input: 'AZ.COCK', label: 'Cock emergency rods', style: 'primary' },
        ],
      },
      { title: 'Rod positions', span: 3, widgets: [{ kind: 'rodDials' }] },
    ],
  },
  {
    id: 'circulation',
    title: 'Circulation',
    key: '4',
    panels: [
      ...loopPanels(1),
      ...loopPanels(2),
      {
        title: 'Cooldown',
        widgets: [
          { kind: 'switch', input: 'COOLDOWN.RUN' },
          { kind: 'slider', input: 'BLOWDOWN' },
          { kind: 'value', tag: 'COOLDOWN.MW' },
          { kind: 'value', tag: 'PUMPS.MW' },
          { kind: 'lamp', tag: 'RUNDOWN.ACTIVE', on: 'Pumps 3, 4, 7, 8 on turbine 2 rundown', off: 'All pumps on the station supply' },
          { kind: 'value', tag: 'RUNDOWN.FREQ' },
          { kind: 'note', text: 'The cooldown (purification and shutdown cooling) circuit removes heat in proportion to the loop temperature above 40 °C, up to 60 MW. Main circulation pumps add their own heat, about 5.5 MW each.' },
        ],
      },
    ],
  },
  {
    id: 'turbines',
    title: 'Turbines & feed',
    key: '5',
    panels: [
      {
        title: 'Drum pressure control',
        widgets: [
          { kind: 'select', input: 'PRESS.MODE' },
          { kind: 'value', tag: 'PRESS.REG' },
          { kind: 'slider', input: 'PRESS.SP', readback: 'DRUM.1.PRESS' },
          { kind: 'value', tag: 'HDR.PRESS' },
          { kind: 'select', input: 'BRUK.MODE' },
          { kind: 'slider', input: 'BRUK.MAN' },
          { kind: 'value', tag: 'BRUK.POS' },
          { kind: 'value', tag: 'BRUK.FLOW' },
          { kind: 'select', input: 'BRUA.MODE' },
          { kind: 'value', tag: 'BRUA.POS' },
          { kind: 'lamp', tag: 'SAFETY.OPEN', on: 'Main safety valves OPEN', off: 'Main safety valves shut', bad: true },
        ],
      },
      turbinePanel(1),
      turbinePanel(2),
      {
        title: 'Generation',
        widgets: [
          { kind: 'value', tag: 'GEN.MWE', big: true },
          { kind: 'value', tag: 'PLANT.EFFICIENCY' },
          { kind: 'slider', input: 'TG.LOAD.RATE' },
          { kind: 'note', text: 'With the pressure regulator on Turbines, the turbines hold drum pressure and follow the reactor; their load setpoints apply when BRU-K holds pressure.' },
        ],
      },
      {
        title: 'Feedwater',
        widgets: [
          { kind: 'switch', input: 'MFP.RUN' },
          { kind: 'select', input: 'EFW.MODE' },
          { kind: 'lamp', tag: 'EFW.RUNNING', on: 'Emergency feed running', off: 'Emergency feed stopped' },
          ...([1, 2] as const).flatMap((n) => [
            { kind: 'select', input: `FW.${n}.MODE` },
            { kind: 'slider', input: `FW.${n}.SP`, readback: `DRUM.${n}.LEVEL` },
            { kind: 'slider', input: `FW.${n}.MAN` },
            { kind: 'value', tag: `FW.${n}.VALVE` },
          ] as Widget[]),
        ],
      },
    ],
  },
  {
    id: 'protection',
    title: 'Protection',
    key: '6',
    panels: [
      {
        title: 'Emergency protection (AZ-5)',
        widgets: [
          { kind: 'lamp', tag: 'AZ5.ACTIVE', on: 'AZ-5 ACTIVE', off: 'AZ-5 clear', bad: true },
          { kind: 'value', tag: 'AZ5.CAUSE' },

          { kind: 'value', tag: 'TRIP.SIGNALS' },
          { kind: 'button', input: 'AZ5.MANUAL', label: 'AZ-5', style: 'danger' },
          { kind: 'button', input: 'AZ5.RESET', label: 'AZ-5 reset', style: 'primary' },
          { kind: 'lamp', tag: 'AZ.COCKED', on: 'Emergency rods cocked', off: 'Emergency rods not cocked' },
          { kind: 'button', input: 'AZ.COCK', label: 'Cock emergency rods', style: 'primary' },
          { kind: 'note', text: 'AZ-5 trips on excess power (110 %), a period under 20 s, drum level under 20 % or over 80 %, drum pressure over 7.7 MPa, fewer than two pumps on a loop at power, loss of both turbines above 10 % power, and ECCS. It resets only when no signal remains; then cock the emergency rods before withdrawing any rod.' },
        ],
      },
      {
        title: 'Fuel and channel integrity',
        widgets: [
          { kind: 'value', tag: 'CORE.DAMAGE', big: true },
          { kind: 'value', tag: 'CORE.CLAD.MAX', warn: [0, 600], alarm: [0, 1000] },
          { kind: 'value', tag: 'CORE.ENTHALPY', warn: [0, 450], alarm: [0, 600] },
          { kind: 'value', tag: 'CORE.DRYOUT', warn: [0, 0] },
          { kind: 'value', tag: 'CORE.CLAD.FAILED', alarm: [0, 0] },
          { kind: 'value', tag: 'CHANNELS.RUPTURED', alarm: [0, 0] },
          { kind: 'value', tag: 'CORE.PEAK_POWER' },
          { kind: 'note', text: 'Hottest channel in each node. Dryout (steam quality above the critical quality) lets the cladding heat; cladding fails above 1200 °C or 600 J/g of fuel enthalpy; fuel fragments above 960 J/g and ruptures its channels. A ruptured channel trips AZ-5; more than three overpressure the reactor space and destroy the core.' },
        ],
      },
      {
        title: 'Trip blocks',
        widgets: [
          { kind: 'switch', input: 'BLOCK.TG' },
          { kind: 'switch', input: 'BLOCK.DRUM' },
          { kind: 'note', text: 'The 1986 design let operators block some trips, as they did before the April 1986 test. Blocking them removes protection.' },
        ],
      },
      {
        title: 'Power reduction',
        widgets: [
          { kind: 'lamp', tag: 'STEPBACK.ACTIVE', on: 'Power reduction in progress', off: 'No power reduction' },
          { kind: 'value', tag: 'STEPBACK.TARGET' },
          { kind: 'note', text: 'Losing a turbine above 50 % power, or a circulation pump above 60 %, drives the AR rods and two manual groups in until power is near the target. The regulator then holds the target until its setpoint is changed.' },
        ],
      },
      {
        title: 'Emergency core cooling (ECCS)',
        widgets: [
          { kind: 'lamp', tag: 'ECCS.ACTIVE', on: 'ECCS INJECTING', off: 'ECCS on standby', bad: true },
          { kind: 'value', tag: 'ECCS.FLOW' },
          { kind: 'button', input: 'ECCS.MANUAL', label: 'ECCS start', style: 'danger' },
          { kind: 'button', input: 'ECCS.RESET', label: 'ECCS reset', style: 'primary' },
          { kind: 'switch', input: 'ECCS.BLOCK' },
        ],
      },
    ],
  },
  {
    id: 'trends',
    title: 'Trends',
    key: '7',
    panels: [
      { title: 'Power', widgets: [{ kind: 'trend', title: 'Power', unit: '%', log: true, min: 1e-8, max: 200, pens: [{ tag: 'NI.POWER.WR' }] }] },
      {
        title: 'Reactivity',
        widgets: [{ kind: 'trend', title: 'Reactivity', unit: 'pcm', pens: [{ tag: 'RX.RHO.XENON' }, { tag: 'RX.RHO.VOID' }, { tag: 'RX.RHO.DOPPLER' }, { tag: 'RX.RHO.GRAPHITE' }] }],
      },
      { title: 'Margin', widgets: [{ kind: 'trend', title: 'ORM', unit: 'rods', min: 0, pens: [{ tag: 'ROD.ORM' }, { tag: 'ROD.ORM.LIMIT' }] }] },
      { title: 'Shape', widgets: [{ kind: 'trend', title: 'Axial offset and tilt', unit: '%', pens: [{ tag: 'CORE.AO' }, { tag: 'CORE.TILT.LR' }] }] },
      { title: 'Drums', widgets: [{ kind: 'trend', title: 'Drum pressure', unit: 'MPa', pens: [{ tag: 'DRUM.1.PRESS' }, { tag: 'DRUM.2.PRESS' }, { tag: 'HDR.PRESS' }] }] },
      { title: 'Levels', widgets: [{ kind: 'trend', title: 'Drum level', unit: '%', min: 0, max: 100, pens: [{ tag: 'DRUM.1.LEVEL' }, { tag: 'DRUM.2.LEVEL' }] }] },
      {
        title: 'Flows',
        widgets: [{ kind: 'trend', title: 'Loop flow', unit: 'kg/s', min: 0, pens: [{ tag: 'LOOP.1.FLOW' }, { tag: 'LOOP.2.FLOW' }, { tag: 'FW.1.FLOW', label: 'Feed 1 (×5)', scale: 5 }] }],
      },
      { title: 'Generation', widgets: [{ kind: 'trend', title: 'Output', unit: 'MW', min: 0, pens: [{ tag: 'NI.POWER.MW', label: 'Thermal (÷3)', scale: 1 / 3 }, { tag: 'GEN.MWE' }] }] },
    ],
  },
  {
    id: 'scenarios',
    title: 'Learn & scenarios',
    key: '8',
    panels: [
      { title: 'Tutorials', widgets: [{ kind: 'tutorials' }] },
      { title: 'Current scenario', widgets: [{ kind: 'scenario' }] },
      { title: 'Scenario library', span: 2, widgets: [{ kind: 'scenarioList' }] },
      { title: 'Fault injection (sandbox)', widgets: [{ kind: 'faults' }] },
    ],
  },
  {
    id: 'grid',
    title: 'Grid',
    key: '9',
    panels: [
      { title: 'Grid session', widgets: [{ kind: 'gridSession' }] },
      {
        title: 'Dispatch',
        widgets: [
          { kind: 'value', tag: 'GRID.TARGET', big: true },
          { kind: 'value', tag: 'GEN.MWE', label: 'Generator output', big: true },
          { kind: 'value', tag: 'GRID.DEVIATION', warn: [-20, 20], alarm: [-60, 60] },
          { kind: 'value', tag: 'GRID.NEXT.TARGET' },
          { kind: 'value', tag: 'GRID.NEXT.IN' },
          { kind: 'value', tag: 'GRID.PRICE' },
          { kind: 'switch', input: 'GRID.AUTO_DISPATCH' },
          { kind: 'slider', input: 'REG.SP', readback: 'NI.POWER.MW' },
          { kind: 'value', tag: 'ROD.ORM', warn: [30, 300], alarm: [15, 300] },
          { kind: 'note', text: 'The turbines follow the reactor: change output with the power regulator setpoint (about 3.3 MW thermal per MWe). Auto-dispatch drives that setpoint for you, with the regulator in LAR or AR.' },
        ],
      },
      { title: 'Forecast', span: 2, widgets: [{ kind: 'gridForecast' }] },
      { title: 'Score', widgets: [{ kind: 'gridScore' }] },
      { title: 'Output', span: 2, widgets: [{ kind: 'trend', title: 'Output and dispatch', unit: 'MWe', min: 0, pens: [{ tag: 'GEN.MWE' }, { tag: 'GRID.TARGET' }] }] },
    ],
  },
];
