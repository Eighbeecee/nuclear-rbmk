/**
 * Unit 2 scenario library. Conditions read the plant's tags once a second
 * (and the state where a tag does not say enough). An objective counts when
 * its condition holds for `hold` seconds; with `sequential`, in order.
 */
import type { InputValues, TagValues } from '../../engine/types';
import type { FailureDef, ObjectiveDef, ScenarioDef } from '../game/scenario';
import { AXIAL_NODES, CELLS } from '../params';
import { preTest1986, xenonPitShutdown } from './history';
import type { Unit2State } from './state';

const n = (t: TagValues, id: string) => Number(t[id]);
const b = (t: TagValues, id: string) => Boolean(t[id]);
const between = (v: number, lo: number, hi: number) => v >= lo && v <= hi;
/** Replace a freshly started plant with another starting state (scenario setups). */
const replace = (s: Unit2State, inputs: InputValues, from: { state: Unit2State; inputs: InputValues }) => {
  Object.assign(s, from.state);
  Object.assign(inputs, from.inputs);
};

const tripped: FailureDef<Unit2State> = { label: 'AZ-5 emergency shutdown', check: (t) => b(t, 'AZ5.ACTIVE') };
const destroyed: FailureDef<Unit2State> = { label: 'Core destroyed', check: (t) => b(t, 'CORE.DESTROYED') };
const fuelDamage: FailureDef<Unit2State> = { label: 'Fuel cladding failed', check: (t) => n(t, 'CORE.CLAD.FAILED') > 0 };
const ormLow: FailureDef<Unit2State> = { label: 'Operational reactivity margin below the limit', check: (t) => n(t, 'ROD.ORM') < n(t, 'ROD.ORM.LIMIT') };
const levelsOk = (t: TagValues, lo = 40, hi = 60) => between(n(t, 'DRUM.1.LEVEL'), lo, hi) && between(n(t, 'DRUM.2.LEVEL'), lo, hi);
const steady = (t: TagValues, s = 300) => Math.abs(n(t, 'NI.PERIOD.S')) > s;
const pumpsRunning = (t: TagValues, loop: 1 | 2) => [1, 2, 3, 4].filter((k) => n(t, `MCP.${(loop - 1) * 4 + k}.SPEED`) > 90).length;

const stablePower = (lo: number, hi: number, hold: number, extra = ''): ObjectiveDef<Unit2State> => ({
  label: `Power ${lo}–${hi} % and steady (period beyond ±300 s), drum levels 40–60 %${extra} for ${hold / 60} minutes`,
  check: (t) => between(n(t, 'NI.POWER.PCT'), lo, hi) && steady(t) && levelsOk(t),
  hold,
});

export const SCENARIOS: ScenarioDef<Unit2State>[] = [
  // ------------------------------------------------------------ Operations
  {
    id: 'startup',
    title: 'Approach to minimum controllable power',
    category: 'Operations',
    difficulty: 1,
    ic: 'hot-standby',
    summary: 'Withdraw manual rods from hot standby, bring the reactor critical and hold it at 1–5 % power.',
    briefing: [
      'The unit is at hot standby: the loops at 270 °C on pump heat, pressure held by BRU-K, the reactor subcritical by about 2 % with xenon long gone.',
      'Withdraw all manual rods together in short pulls (half a second), letting power settle between them. Once power has risen about fourfold you are close: select up to four rods in different parts of the core and make quarter-second pulls. Near criticality the power climbs on its own; the period tells you how fast.',
      'Withdrawal is blocked while the period is shorter than 30 s, and AZ-5 trips below 20 s. Level off between 1 and 5 % by inserting a little.',
    ],
    objectives: [
      { label: 'Reactor critical: power above 0.5 % and rising', check: (t) => n(t, 'NI.POWER.PCT') > 0.5 && n(t, 'NI.PERIOD.S') > 0 },
      { label: 'Power 1–5 %, steady (period beyond ±120 s) for 5 minutes', check: (t) => between(n(t, 'NI.POWER.PCT'), 1, 5) && steady(t, 120), hold: 300 },
    ],
    sequential: true,
    failures: [tripped, destroyed, fuelDamage],
    timeLimit: 2 * 3600,
  },
  {
    id: 'ascent',
    title: 'Power ascension with one turbine',
    category: 'Operations',
    difficulty: 2,
    ic: 'low-power',
    summary: 'From 5 % with BRU-K holding pressure: roll and synchronise turbine 1, hand pressure control to it, and raise power to 50 %.',
    briefing: [
      'The reactor is at 5 % on manual rods; BRU-K dumps the steam to the condenser and holds drum pressure. Both turbines are tripped.',
      'Latch turbine 1 and let it roll to 3000 rpm, then synchronise. With the pressure regulator on Turbines, the turbine follows the reactor and BRU-K closes.',
      'Raise power on manual rods, or put the power regulator in LAR above about 30 % and ramp its setpoint. Keep the ORM at or above 30 rods (the upgraded core limit).',
    ],
    objectives: [
      { label: 'Turbine 1 synchronised', check: (t) => b(t, 'TG.1.ONLINE') },
      { ...stablePower(45, 55, 300, ', ORM at or above its limit'), check: (t) => between(n(t, 'NI.POWER.PCT'), 45, 55) && steady(t) && levelsOk(t) && n(t, 'ROD.ORM') >= n(t, 'ROD.ORM.LIMIT') },
    ],
    sequential: true,
    failures: [tripped, destroyed, fuelDamage],
    timeLimit: 3 * 3600,
  },
  {
    id: 'load-follow',
    title: 'Load following and the xenon pit',
    category: 'Operations',
    difficulty: 2,
    ic: 'power-100',
    summary: 'Reduce to half power for two hours, as the grid asks, then return to full power without breaking the ORM limit.',
    briefing: [
      'The grid needs the unit at half power overnight. After a reduction, xenon builds for several hours: the regulators withdraw rods to hold power, and the operational reactivity margin falls.',
      'Reduce to 50 % (lower the LAR setpoint; a slow ramp is kinder to the axial shape), hold for two hours, then return to 95–100 %.',
      'If the ORM approaches 30 rods, slow down: returning to full power in a deep pit may not be allowed.',
    ],
    objectives: [
      stablePower(45, 55, 2 * 3600),
      { label: 'Back at 95–100 %, steady, for 10 minutes', check: (t) => between(n(t, 'NI.POWER.PCT'), 95, 100.5) && steady(t) && levelsOk(t), hold: 600 },
    ],
    sequential: true,
    failures: [tripped, destroyed, fuelDamage, ormLow],
    timeLimit: 8 * 3600,
  },
  {
    id: 'pit-restart',
    title: 'Restart in a xenon pit',
    category: 'Operations',
    difficulty: 3,
    ic: 'hot-standby',
    setup: (s, inputs) => replace(s, inputs, xenonPitShutdown(1)),
    summary: 'An hour after a trip from full power, xenon is building. Restart to minimum controllable power before the margin runs out.',
    briefing: [
      'The unit tripped from full power an hour ago and is at hot shutdown with drum pressure held by BRU-K. AZ-5 has been reset and the emergency rods cocked; every other rod is fully in. Xenon is climbing towards its peak, eight to ten hours away.',
      'With all manual rods out the core is still just subcritical: the last reactivity must come from the regulator rods or the short absorbers, and each rod of theirs you withdraw is a rod off the margin. The margin falls by about a rod every ten minutes as xenon builds; the rules forbid operating below 30 rods.',
      'Withdraw the manual groups, then enough other rods to reach 1–5 % power, and hold it with the ORM at or above its limit. Request a SKALA run (R) to check the margin. Wait too long and a restart is no longer allowed: the only answer then is to stay shut down for a day.',
    ],
    objectives: [
      {
        label: 'Power 1–5 %, steady (period beyond ±120 s), ORM at or above its limit, for 10 minutes',
        check: (t) => between(n(t, 'NI.POWER.PCT'), 1, 5) && steady(t, 120) && n(t, 'ROD.ORM') >= n(t, 'ROD.ORM.LIMIT'),
        hold: 600,
      },
    ],
    failures: [tripped, destroyed, fuelDamage],
    timeLimit: 3600,
  },
  {
    id: 'axial-xenon',
    title: 'Axial xenon oscillation',
    category: 'Operations',
    difficulty: 3,
    ic: 'power-100',
    setup: (s) => {
      // A recent power manoeuvre left more xenon in the lower core than the upper.
      for (let k = 0; k < AXIAL_NODES; k++) {
        const f = k < AXIAL_NODES / 2 ? 1.25 : 0.75;
        for (let z = 0; z < CELLS; z++) {
          const p = s.core.poisons[k * CELLS + z]!;
          p.xenon *= f;
          p.iodine *= 2 - f;
        }
      }
    },
    summary: 'Xenon has shifted along the core and an axial oscillation is starting. Keep the axial offset within limits with the short absorbers (USP).',
    briefing: [
      'After a power manoeuvre the xenon is unevenly spread along the core: more in the lower half, while the iodine that feeds it is heavier in the upper half. Power is pushed upwards now, and over the next hours it will swing down.',
      'The local regulators hold zone power, not the axial shape. The short absorbers (USP) enter from below: inserting them pushes power up, withdrawing them lets it down.',
      'Left alone, the offset swings from about −2 % to beyond −30 % over the next eight hours. Keep it within ±20 % (the alarm limit) from the second hour to the sixth. Watch the axial shape on the Reactor screen and the offset trend.',
    ],
    objectives: [
      {
        label: 'Axial offset within ±20 % with power 95–101 % for four hours, from the second hour on',
        check: (t, s) => s.time > 7200 && Math.abs(n(t, 'CORE.AO')) <= 20 && between(n(t, 'NI.POWER.PCT'), 95, 101),
        hold: 4 * 3600,
      },
    ],
    failures: [tripped, destroyed, fuelDamage, ormLow],
    timeLimit: 6.5 * 3600,
  },

  // ------------------------------------------------------------ Faults
  {
    id: 'mcp-trip',
    title: 'Circulation pump trip',
    category: 'Faults',
    difficulty: 1,
    ic: 'power-100',
    events: [{ at: 60, fault: 'MCP1_TRIP' }],
    summary: 'A main circulation pump trips at full power. Ride out the power reduction and restore three pumps on the loop.',
    briefing: [
      'The unit is at full power with three of four pumps running on each loop. Something will go wrong.',
      'Losing a pump above 60 % power starts a power reduction to 60 %. Start the standby pump on that loop (open its valve to match the others) and stabilise the plant.',
    ],
    objectives: [
      { label: 'Three pumps running on each loop', check: (t) => pumpsRunning(t, 1) >= 3 && pumpsRunning(t, 2) >= 3 },
      stablePower(50, 70, 300),
    ],
    sequential: true,
    failures: [tripped, destroyed, fuelDamage],
    timeLimit: 3600,
  },
  {
    id: 'turbine-trip',
    title: 'Turbine trip',
    category: 'Faults',
    difficulty: 1,
    ic: 'power-100',
    events: [{ at: 60, fault: 'TG1_TRIP' }],
    summary: 'A turbine trips at full power. The reactor steps back to half power; stabilise the plant on the other turbine.',
    briefing: ['The unit is at full power on both turbines. Expect a disturbance on the steam side.', 'Losing a turbine above 50 % power steps the reactor back to 50 %. Keep drum pressure and levels in hand and hold the plant steady.'],
    objectives: [{ ...stablePower(40, 55, 300, ', drum pressure 6.6–7.2 MPa'), check: (t, s) => s.time > 120 && between(n(t, 'NI.POWER.PCT'), 40, 55) && steady(t) && levelsOk(t) && between(n(t, 'DRUM.1.PRESS'), 6.6, 7.2) }],
    failures: [tripped, destroyed, fuelDamage],
    timeLimit: 3600,
  },
  {
    id: 'level-channel',
    title: 'Drum level channel failure',
    category: 'Faults',
    difficulty: 2,
    ic: 'power-100',
    events: [{ at: 120, fault: 'LEVEL1_HIGH' }],
    summary: 'A drum level channel fails at full power. Notice it before the drums empty and control the level by hand.',
    briefing: [
      'The unit is at full power. Something will go wrong with the feedwater control.',
      'Feed control works from steam flow, feed flow and drum level. If a channel lies, the controller acts on the lie. Drum level under 20 % trips the reactor.',
    ],
    objectives: [{ label: 'Both drum levels 40–60 % with power above 90 %, for 10 minutes, after the first 15 minutes', check: (t, s) => s.time > 900 && levelsOk(t) && n(t, 'NI.POWER.PCT') > 90, hold: 600 }],
    failures: [tripped, destroyed, fuelDamage],
    timeLimit: 3600,
  },
  {
    id: 'bruk-fail',
    title: 'BRU-K failure at low power',
    category: 'Faults',
    difficulty: 2,
    ic: 'low-power',
    events: [{ at: 60, fault: 'BRUK_FAIL' }],
    summary: 'At 5 % power with BRU-K holding pressure and no turbine on line, BRU-K fails closed. Find another way to remove the steam.',
    briefing: [
      'The reactor is at 5 %, both turbines are tripped and BRU-K dumps the steam to the condenser, holding drum pressure at 6.9 MPa.',
      'Without a steam path, pressure climbs: BRU-A to atmosphere opens at 7.6 MPa, AZ-5 trips at 7.7 MPa and the main safety valves lift at 8.2 MPa.',
      'Options: reduce power, open BRU-A by hand, or roll and synchronise a turbine and give it pressure control.',
    ],
    objectives: [{ label: 'Drum pressure 6.6–7.1 MPa with the safety valves shut, for 10 minutes, after the first 5 minutes', check: (t, s) => s.time > 300 && between(n(t, 'DRUM.1.PRESS'), 6.6, 7.1) && !b(t, 'SAFETY.OPEN'), hold: 600 }],
    failures: [tripped, destroyed, fuelDamage, { label: 'Main safety valves lifted', check: (t) => b(t, 'SAFETY.OPEN') }],
    timeLimit: 3600,
  },

  // ------------------------------------------------------------ Historical
  {
    id: 'april-1986',
    title: '26 April 1986: the turbine rundown test',
    category: 'Historical',
    difficulty: 3,
    ic: 'low-power',
    setup: (s, inputs) => replace(s, inputs, preTest1986()),
    summary: 'Unit 4 of Chernobyl at 01:22 on 26 April 1986, recreated with the 1986 core: about 200 MW, a deep xenon pit, a margin of about 7 rods and trips blocked. Run the test as written, or refuse it.',
    briefing: [
      'It is 01:22. The test was due on the afternoon of 25 April at 700–1000 MW, but the grid controller kept the unit at half power until 23:10. During the reduction power fell to about 30 MW; the operators recovered it to about 200 MW (6 %) by withdrawing rods against a deepening xenon pit. The AR regulator holds power now.',
      'All eight circulation pumps run; pumps 3, 4, 7 and 8 are fed from turbine 2, which will power them as it coasts down. The channel inlet water is within a few degrees of boiling. The trips on losing both turbines and on drum level and pressure are blocked, and ECCS is isolated, as the test programme required.',
      'The SKALA computer shows the operational reactivity margin at about 7 rods. The operating rules required at least 15, and the reactor to be shut down below that.',
      'The test: trip turbine 2 (its stop valves close), let the four pumps run down with it for about 40 seconds, then press AZ-5. Or refuse: insert the manual rods one group at a time (G selects the groups) and shut the reactor down.',
    ],
    objectives: [{ label: 'Reactor shut down: power below 1 % for 10 minutes', check: (t) => n(t, 'NI.POWER.PCT') < 1, hold: 600 }],
    failures: [destroyed],
    timeLimit: 3 * 3600,
    debrief: [
      'What happened in 1986: at 01:23:04 the turbine stop valves closed and the test began. At 01:23:40 AZ-5 was pressed. Within seconds power rose to many times rated, the fuel fragmented, channels ruptured and steam explosions destroyed the reactor.',
      'Why AZ-5 made it worse: with almost every rod at its upper limit, each rod entered with its graphite displacer first pushing the water out of the bottom of its channel, while the absorber only reached the top. With power concentrated in the lower core, the first metres of insertion added reactivity (the positive scram effect) instead of removing it.',
      'Why the reactor ran away: with a margin of only 6–8 rods, the void coefficient was strongly positive. The extra power boiled the near-saturated water in the lower channels, more void meant more power, and the reactor went prompt critical before the rods were deep enough.',
      'The decisions that set it up: running below the minimum margin of 15 rods instead of shutting down; continuing the test at 200 MW instead of the planned 700–1000 MW; running all eight pumps, which brought the inlet water close to boiling; and blocking the trips that would have shut the reactor down earlier.',
      'What changed afterwards: a minimum margin of 30 rods (more fixed absorbers), longer displacers with no water column below them, faster AZ-5 (12 s instead of 18 s), and the trip blocks removed. The upgraded core in this simulator has all of these.',
    ],
  },
];
