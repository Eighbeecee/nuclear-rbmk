# RBMK Simulator

"Unit 2": a browser-based simulator of an RBMK-1000 graphite-moderated channel reactor that one person can run. It is built on the framework of the [Unit 1 PWR simulator](https://github.com/Eighbeecee/nuclear-pwr): the same engine, multi-window support, modern and retro themes, scenarios, grid mode, tutorials, advisor and alarm sounds, with a new plant model.

**Status:** all milestones, R0 to R9, are complete. See [PLAN.md](PLAN.md) for the design and milestones.

- **R0:** the PWR code is copied in with its plant removed; the game layer (scenarios, faults, tutorials, advisor, grid mode) is plant-agnostic in `src/sim/game/`.
- **R1:** the RBMK core. Point kinetics for the power amplitude with a coarse nodal shape (12 radial zones × 16 axial nodes); all 211 rods modelled individually along their height (absorber, graphite displacer, water columns; USP from below); per-node Doppler, void, graphite and coolant temperature feedback and xenon/samarium; both the 1986 and the upgraded core. The 1986 core shows the positive scram effect and a positive power coefficient at low power; the upgraded one does not. Rods are driven by group with hold-to-move buttons. AZ-5 trips on excess power and short period.
- **R2:** the circulation circuit, one loop per half of the core. Four main circulation pumps per loop (head curves, flow control valves, spin-up and coastdown, pump heat), loop flow from the pump/loop balance with two-phase friction and natural circulation, drum separators as a saturated volume with mass and energy balances (pressure from the two-phase equilibrium, level with shrink and swell), channel inlet subcooling from feedwater mixing, pump cavitation margin, and a cooldown circuit for shutdown and heat-up.
- **R3:** the steam side and feedwater. Both loops feed one steam header; two 500 MWe turbine-generators (latch, roll, synchronise, load), BRU-K steam dumps to the condenser, BRU-A to atmosphere and main safety valves. One drum pressure regulator works split-range over the synchronised turbines and then BRU-K, or holds pressure on BRU-K while the turbines follow their load setpoints. Main and emergency feed pumps with three-element level control per loop.
- **R4:** control and protection. Rod selection (up to four rods, or a group) with withdrawal interlocks; the AR/LAR power regulator; stepbacks on a lost turbine or pump; AZ-5 on power, period, drum level and pressure, lost pumps, lost turbines and ECCS, with the turbine and drum trips blockable; AZ rod cocking; ECCS; the ORM from a shape solve, shown through the SKALA computer's lag; new alarms.
- **R5:** screens in the modern theme: overview mimic, reactor, rods (clickable rod map, rod drive, emergency rods), circulation, turbines and feed, protection, trends, learn and debug. Keys: 1–8 screens, G rod group, Esc clear selection, R SKALA request.
- **R6:** the retro desk. The rod light panel (a lamp and selection key per rod in its lattice place: white selected, green at the upper limit, red at the lower limit, flashing amber moving, a blue ring for regulator rods in automatic, emergency rods red together on AZ-5), the 211-dial rod position panel, twelve edgewise zone power meters laid out like the zones, emergency buttons under hinged covers, and strip-chart recorders for the trends.
- **R7:** scenarios and faults. Ten scenarios: startup to minimum controllable power, power ascension on one turbine, load following through the xenon pit, a restart in a xenon pit, an axial xenon oscillation, a pump trip, a turbine trip, a drum level channel failure, BRU-K failing at low power, and **26 April 1986**: the 1986 core at 200 MW in a deep xenon pit with a margin of about 7 rods, eight pumps running with four of them on turbine 2's rundown, and trips blocked. Following the test procedure, AZ-5 destroys the core within seconds through the positive scram effect and the void feedback; inserting the manual groups one at a time shuts it down safely. A debrief explains what happened. Eleven faults (pump trip, loss of offsite power, feed pumps, emergency feed, stuck feed valve, a lying level channel, BRU-K and BRU-A failures, regulator drive failure, spurious turbine trip and AZ-5) can be injected in the sandbox. Saves export, import and quick-save as before.

- **R8:** tutorials, advisor and grid mode. Five tutorials (heat-up and circulation, the approach to criticality, raising power with a turbine on line, shutting down, the reactivity margin and xenon), each with a playthrough test. Fourteen advisor rules for the RBMK: the margin, the 1986 core's positive power coefficient, pump cavitation, drum levels, axial offset, radial tilt by zone, regulator limits, AZ rod cocking, blocked trips and more. Grid mode on a 50 Hz grid: four profiles, three starts, a higher multiplier for running the rods or drum levels by hand, penalties for the margin, axial offset and fuel temperature limits, random faults, and auto-dispatch through the reactor setpoint. Drum blowdown, so a heat-up can hold drum level.
- **R9:** balance and polish. A balance test pins the plan's key numbers for both cores; the [operator guide](docs/operator-guide.md) covers the plant, protection, procedures and transients. A plant step takes about 0.2 ms, so 100× uses well under half a core.
### Core model at a glance

| Quantity | Upgraded core | 1986 core |
|---|---|---|
| ORM at full power (reference rod pattern) | about 50 rods | about 40 rods |
| Fast power coefficient | −5 to −9 pcm per % power | +1 to +2 from 5 to 60 % power, −2 at full power |
| Void reactivity at full power | about +150 pcm | about +900 pcm |
| Xenon at full-power equilibrium | about −2900 pcm | about −2900 pcm |
| Graphite temperature effect at full power | about +550 pcm | about +700 pcm |
| Full voiding | about +0.6 β | about +3 β (more as the margin falls) |
| Peak node power, hottest fuel at full power | 1.9×, about 1770 °C | 2.6×, about 2250 °C |
| Scram speed | 0.58 m/s (12 s) | 0.4 m/s (18 s) |

The sandbox uses the upgraded core; scenarios choose (the 1986 test uses the 1986 core).

## Development

```bash
npm ci
npm run dev        # http://localhost:5173
npm run check      # lint + typecheck + tests
npm run build
```

## Layout

| Path | Contents |
|---|---|
| `src/engine/` | Model-agnostic runtime: fixed-step engine, history, Web Worker hosts, multi-window hub, client |
| `src/sim/game/` | Plant-agnostic game layer: scenarios, faults, tutorials, advisor, grid mode (`game.ts` wires them into a model) |
| `src/sim/core/` | Reusable core physics: point kinetics, decay heat, poisons, fuel |
| `src/sim/water/` | IAPWS-97 water and steam tables |
| `docs/` | The operator guide |
| `src/sim/rbmk/` | The Unit 2 plant model: lattice (`lattice.ts`), rods along their height (`rods.ts`), nodal shape solver (`nodal.ts`), core (`core.ts`), fuel channels (`channels.ts`), circulation loops and drums (`circulation.ts`), steam header and pressure regulator (`steam.ts`), turbines (`turbine.ts`), feedwater (`feed.ts`), faults (`faults.ts`), scenarios (`scenarios.ts`), tutorials (`tutorials.ts`), advisor rules (`advisor.ts`), grid mode (`grid.ts`) and starting states with a power history (`history.ts`), rod selection and regulator (`control.ts`), AZ-5, stepbacks and ECCS (`protection.ts`), starting states (`init.ts`) |
| `src/control/` | Controllers and protection logic (annunciator) |
| `src/ui/layout/` | Screens as data (`screens.ts`) and the plant-specific shell settings (`plant.ts`: header readings, trip status, keys) |
| `src/ui/modern/`, `src/ui/retro/` | The two renderers |
| `src/ui/sounds/` | Alarm sounds |
| `tests/` | Vitest |

## Deployment

Pushes to `main` deploy to GitHub Pages through `.github/workflows/pages.yml` once Pages is enabled (**Settings → Pages → Source: GitHub Actions**).
