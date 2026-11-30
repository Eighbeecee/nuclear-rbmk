# RBMK Simulator — Design Plan

A browser-based simulator of an RBMK-1000, the Soviet graphite-moderated, water-cooled channel reactor, that one person can run. It is built on the framework of the Unit 1 PWR simulator ([Eighbeecee/nuclear-pwr](https://github.com/Eighbeecee/nuclear-pwr)): the same engine, multi-window support, modern and retro themes, scenarios, grid mode, tutorials, advisor and sounds. Only the plant model, its controls and its screens change.

The aim is the same fidelity as the PWR: simplified where realism would only add busywork, but detailed enough that the behaviours that make an RBMK different from a PWR appear naturally from the physics rather than being scripted:
- the positive void coefficient;
- a power coefficient that turns positive at low power;
- xenon "pits" after power reductions and axial xenon tilts;
- the operational reactivity margin (ORM);
- the positive scram effect of the original rod design.

**Progress:** R0 to R12 are complete (section 7 notes what they changed in this plan). The open questions are settled (section 9); a few smaller defaults are listed there too.

**Controls are deliberately different from the PWR.** There is no boron: reactivity is controlled only by rods (and xenon). The operator selects and drives individual control rods from a rod selection panel that shows every rod as a lamp in its place in the core lattice, watches a radial power map as well as an axial one, and gets the operational reactivity margin from a plant computer with a delay. Section 3.1 has the details.

## Decisions

| Topic | Decision |
|---|---|
| Reactor | "Unit 2", a generic RBMK-1000: about 3200 MWt, two turbine-generators of 500 MWe each, 1661 fuel channels, 211 control rods |
| Design variant | Both cores, chosen by the scenario: the **1986 design** (large void coefficient, positive scram effect, low ORM limit) for the historical scenario and the scenarios that teach those hazards, and the **post-1986 upgrade** (extra absorbers, 2.4 % enrichment with erbium, faster scram, no positive scram effect) everywhere else, including the sandbox, grid mode and tutorials |
| Core | Fixed core state (no burnup or refuelling), as in the PWR |
| Start states | Cold shutdown, hot standby (heated, subcritical), low power (about 5 %), 50 % and 100 %, same as the PWR |
| Platform | Browser: TypeScript, Vite, Canvas/SVG. Same toolchain, CI and GitHub Pages deployment as the PWR |
| Physics | Point kinetics for the power amplitude plus a coarse 3D nodal shape model: 12 radial zones × 16 axial nodes (section 2.1), xenon/iodine per node, decay heat, Doppler, void, graphite and coolant temperature feedback, boiling-channel thermal-hydraulics with IAPWS-97 water properties |
| Usage | Sandbox, scenarios with faults, grid demand with scoring, guided tutorials, advisor, as in the PWR |
| Automation | Routine plumbing is automatic. Operator work centres on rod selection and driving, the automatic power regulators (global and 12 local zones), drum level and pressure control. No boron |
| Time | Pause, 1×, 5×, 20×, 100× |
| UI | Modern HMI and Retro analog themes, per window, sharing one layout model. The retro theme gets a control desk with the classic rod light panel (a lamp and selection key for every rod) and the 211-dial rod position panel. Labels in English |
| Testing | Vitest: physics, control, protection, scenarios, layouts, as in the PWR |

---

## 1. Architecture and reuse

The PWR codebase already separates a model-agnostic engine and UI from the plant model. The RBMK keeps that split:

```
src/
  engine/       REUSED AS IS: fixed-step engine, history, hosts, workers, multi-window hub, client
  sim/
    water/      REUSED: IAPWS-97 tables and two-phase helpers (extended to 7 MPa boiling channels)
    core/       ADAPTED: point kinetics, decay heat, poisons and fuel are reused; rods and feedback are new;
                NEW nodal.ts: 12-zone × 16-node shape model (section 2.1); NEW rodLattice.ts: the 211 individual rods
    circulation/ NEW: fuel channels, main circulation pumps, headers, drum separators, downcomers
    steam/      ADAPTED from secondary/: steam lines, BRU-K / BRU-A relief, two turbines (from turbine.ts),
                condenser, deaerator, feed pumps
    rbmk/       NEW plant model (state, inputs, tags, init, step, read, protection, alarms, faults,
                scenarios, tutorials, advisor rules, grid hooks): same shape as sim/unit1/
  control/      NEW controllers: automatic power regulator (AR/LAR), drum level, pressure; protection (AZ-5 etc.)
                REUSED: annunciator logic
  ui/
    layout/     NEW screens for the RBMK (same widget kinds); new widgets for the rod selection panel, axial shape and zone power map
    modern/, retro/, sounds/, debug/   REUSED; new widgets added where the RBMK needs them
tests/          REUSED harness; new physics and protection tests
```

**Repository approach (decided):** start the RBMK repository from a copy of the PWR code at a tagged commit, delete the PWR plant (`sim/unit1`, `sim/primary`, PWR-specific controls and screens), and build the RBMK plant in its place. Generic modules (engine, UI renderers, sounds, scenario, tutorial and grid runners) stay byte-for-byte identical where possible, so fixes can be copied between repositories.

Generic pieces that today live inside `sim/unit1` (the scenario runner, tutorial runner, advisor framework and grid session logic) are lifted into a model-agnostic `sim/game/` folder in R0. Each plant then supplies only its content: scenarios, tutorial steps, advisor rules and grid profiles.

---

## 2. Physics model

### 2.1 Neutronics: point kinetics plus a coarse nodal shape

The RBMK core is large (about 11.8 m across and 7 m tall) and loosely coupled. A single-point model cannot show its most important behaviours:
- the positive scram effect, which is a local reactivity insertion at the bottom of the core;
- axial and radial xenon tilts;
- bottom-peaked power at low power;
- the effect of where individual rods are, which is what makes granular rod control matter.

Full 3D neutronics would be far beyond "manageable", so the proposal is an **improved quasi-static method**:
- **Amplitude:** the PWR's point kinetics (6 delayed groups, implicit Euler, 5 ms substeps, external source), unchanged.
- **Shape:** one-group coarse-mesh diffusion on **12 radial zones × 16 axial nodes** (192 nodes, about 44 cm tall each), solved every 0.5 s of simulated time, or sooner when reactivity has moved by 100 pcm. Nodes are numbered axial-major, so the matrix is banded and the shifted (Wielandt) eigenvalue problem is solved directly with a banded Cholesky factorisation: about 0.5 ms per solve.
  - **Radial zones (as built):** an inner ring of 4 quadrants (radius R/√3) and an outer ring of 8 sectors, all of equal area. They match the 12 local automatic regulator (LAR) zones, and the left and right halves map onto the two circulation loops. (The plan's 4 × 4 grid with the corners removed would have left zones partly outside the core circle.)
  - **Coupling** between neighbouring zones and nodes is D × interface area ÷ centroid distance, with M² = 0.05 m². The first azimuthal harmonic sits only a few tenths of a percent below the fundamental, so the core is loosely coupled: small differences between zones grow into tilts, which is why the RBMK needs local regulators.
  - **Between solves**, reactivity follows first-order perturbation theory using the last flux (the operator is symmetric, so the flux is its own adjoint).
  - Each node's cross sections depend on:
  - **rod insertion in that node:** absorber, graphite displacer, water column or empty channel;
  - **void fraction**, **fuel temperature** and **graphite temperature** in that node;
  - **xenon and samarium** in that node.
- **Coupling:** the reactivity seen by point kinetics is the change in the shape eigenvalue, so reactivity and power distribution stay consistent. Node power = amplitude × shape.
- **Rods in the model:** each of the 211 rods has a lattice position and belongs to one zone. A node's absorber density is the sum, over the rods in its zone, of how much of each rod's absorber, displacer and water column lies in that node, each rod covering its zone's area divided by the zone's rod count. Moving one rod therefore changes the power in its own zone most and its neighbours less, and an unbalanced rod pattern produces a radial tilt. The lattice is symmetric under a half turn; the one rod at the centre is shared by the four inner zones.
- **Hot channel:** each zone has an average channel and a hot channel (peaking from the zone's power shape) for thermal limits.

### 2.2 Reactivity effects and their sizes (1986 design / upgrade)

| Effect | Behaviour | Notes |
|---|---|---|
| Void | Strongly positive: up to about +5.6 β for full voiding in the 1986 core, about +1 β after the upgrade, where no rod absorber is present; absorber in a node weakens it (so a low ORM makes the 1986 void effect largest) | Dominant at low flow and near-saturated inlet. The plant-specific number the game is tuned around |
| Doppler | Negative, ∝ √T fuel | Fast; the main stabilising effect |
| Graphite temperature | Positive and slow (about +1.5 pcm/K, time constant about 1.3 h) | Graphite runs at about 550 °C on average at power. A larger coefficient made the equilibrium core statically unstable in this coarse model |
| Coolant temperature | Small | Below saturation only |
| Power coefficient | Fast (Doppler, void, coolant): 1986 core positive from about 8 % to 80 % power (peak about +4 pcm per % power) and negative at full power; upgraded core negative everywhere (−4 to −10 pcm per %) | Emerges from the model and is tested. The channel inlet is drum water mixed with feedwater, so inlet subcooling grows with power (about 14 K at 100 %, under 1 K at 5 %): at low power the channels boil almost from the bottom, which is what makes the 1986 low-power coefficient positive |
| Xenon | Per axial node; the xenon pit after a reduction lasts about a day | Restarts and power increases can be impossible without enough ORM |
| Samarium | As in the PWR | |

### 2.3 Control rods

All 211 rods are modelled individually: each has its own position (0–7 m insertion), drive state and lattice coordinates. They fall into four kinds:

| Kind | Count | Driven by | Role |
|---|---|---|---|
| Manual rods (RR) | 139 | Operator: individually or by group | Bulk power and radial shape control |
| Automatic regulators | 24: 12 global (AR) + 12 local (LAR, one per zone) | The power regulator; the operator can take any of them to manual | Hold power at the setpoint; LAR also hold each zone's power |
| Short absorbers (USP) | 24, inserted from below | Operator | Axial shape control (bottom of the core) |
| Emergency rods (AZ) | 24 | Held fully withdrawn; inserted by AZ-5 | Fast shutdown. Every rod inserts on AZ-5 |

The lattice layout (which rod is where) is generated once: rods sit on a regular sub-grid of the channel lattice inside the core circle, with the kinds spread evenly so that every zone has manual rods, one LAR rod, AR, USP and AZ rods.

Each rod is modelled axially:
- **1986 design:** an absorber section above a graphite displacer, which hangs above a water column. When a fully withdrawn rod starts to insert, the displacer pushes water out of the bottom of the channel, which adds reactivity at the bottom for the first seconds. That is the positive scram effect, and it emerges from the axial model rather than being scripted.
- **Upgrade:** longer displacers and a faster scram (about 12 s instead of 18–21 s).
- **Speeds:** about 0.4 m/s on AZ-5 for the 1986 design; manual drive is slower.

**ORM (operational reactivity margin):** the reactivity worth of the inserted rods, expressed as an equivalent number of fully inserted rods. It is the RBMK's key safety parameter:
- The operating rules required at least 15 rods in 1986; the upgrade raised this to 30 or more.
- **Display lag:** the real plant computed ORM periodically on its SKALA computer, so the operator saw a value several minutes old. The game reproduces that, with an option to show it live as an aid.

### 2.4 Decay heat, fuel and graphite

- **Decay heat:** the PWR model (8-group Way–Wigner) is reused.
- **Fuel and cladding:** the PWR fuel and cladding nodes, re-parameterised for RBMK assemblies (2 × 18 rods in a 7 m channel).
- **Graphite:** a new lumped heat-capacity node per axial zone, cooled through the channel walls. It is slow, which is what makes the graphite temperature coefficient matter on the timescale of hours.

### 2.5 Circulation circuit (replaces the RCS, pressurizer and steam generators)

The RBMK is a direct cycle: water boils in the fuel channels and the steam goes straight to the turbines.

- **Two halves of the core (loops):** each half has:
  - 4 main circulation pumps (MCPs), normally 3 running and 1 standby;
  - a pressure header and group distribution headers feeding the channels;
  - 2 drum separators;
  - downcomers back to the pump suction.
- **Fuel channels:** one average and one hot channel per half, with axial nodes matching the neutronics. Along the channel, water is heated, starts boiling as subcooled boiling, then boils in bulk. The void fraction uses a drift-flux correlation, and the axial void profile feeds back into each node's reactivity.
- **Channel flow:**
  - set by pump head minus the losses in the channels, risers and downcomers;
  - natural circulation when the pumps are stopped;
  - the flow drops as void rises, so the void–flow feedback is captured.
- **MCP cavitation margin:** a simplified check of subcooling at the pump suction, which depends on feedwater flow and drum pressure. It matters at low power with high flow, a known RBMK hazard.
- **Drum separators:**
  - water and steam inventory, saturated at about 7 MPa;
  - level shrink and swell, reusing the riser-void approach from the PWR steam generator;
  - level is the most demanding variable for the operator.
- **Pressure:** set by the steam balance between the drums and the turbines plus relief. Relief is through the BRU-K (steam dump to the condenser), the BRU-A (dump to atmosphere) and the main safety valves.

### 2.6 Steam and feedwater (adapted from the PWR secondary)

- **Turbines:** two turbine-generators of 500 MWe each, 3000 rpm at 50 Hz. Each reuses the PWR turbine and EHC model: latch, roll, synchronise, load, trip.
- **Steam lines:** steam goes to the turbines through stop valves, with the BRU-K steam dumps as the bypass.
- **Condenser and deaerator:** the deaerator is lumped. Feed comes from main feed pumps plus emergency feed pumps.
- **Feedwater:** 3-element control of drum level (steam flow, feed flow, level), reused from the PWR feedwater controller.
- **Rundown:** when a turbine trips, its coasting generator can keep powering two MCPs for a while. This is the "rundown" scenario, so the electrical bus that feeds each MCP is modelled simply.

### 2.7 Supporting systems (simplified, as in the PWR)

- **ECCS (SAOR):**
  - hydro-accumulators;
  - pumped injection into the group distribution headers;
  - operator-blockable, as it was in 1986.
- **Accident localisation system:** reduced to a containment-pressure indication and a leak destination for faults.
- **Purification and cooldown circuits:** these replace the PWR's RHR for heat-up and cooldown.
- **Not modelled:** cooling of the control and protection system channels, gas circuit of the graphite stack, and on-load refuelling (the core is fixed, as in the PWR).

### 2.8 Instrumentation

- **Power measurement:**
  - **out-of-core:** ionisation chambers (wide range, with a period meter);
  - **in-core:** axial detectors give the measured axial power shape, which the operator watches;
  - **startup range:** source-range counts with a startup source, reusing the PWR's 1/M tools.
- **Hydraulic readings:** drum level, pressure, channel and MCP flows, feedwater flow and temperature, and steam quality.
- **SKALA-style values:** ORM, axial offset and hot-channel margins, updated periodically.

### 2.9 Deliberately left out

The plan leaves out:
- 3D neutronics;
- individual channel flows (1661 channels): there is one average and one hot channel per half;
- graphite oxidation and fire;
- severe accident progression beyond fuel failure: the simulator stops at "core damage". For a very large power excursion it reports fuel fragmentation and channel rupture, then ends the run;
- operator crew procedures.

---

## 3. Control and protection

### 3.1 Operator controls

The RBMK's controls are deliberately different from the PWR's. There is no boron, no Tavg programme and no single "rods in/out" pair: the operator works with individual rods, zone powers and a delayed reactivity margin.

**Rod control (the centre of the game)**
- **Rod selection panel:** every rod appears in its lattice position. Click a rod (or press its selection key on the retro desk) to select it; click again to deselect.
  - **Individual mode:** up to 4 manual or USP rods selected at once.
  - **Group mode:** select a predefined group instead: 8 manual groups by core sector, the USP group, or "all manual rods in zone N".
  - AZ rods cannot be selected. Automatic regulator rods can be selected only after taking them out of automatic.
- **Drive:** hold **Withdraw** or **Insert** to move every selected rod at the drive speed (about 0.4 m/s, so 7 m takes about 18 s); release to stop. Rods stop at their upper and lower limit switches.
- **Rod position:** each rod reports its insertion depth (0 = fully withdrawn, 7 m = fully inserted). Selected and moving rods are highlighted.
- **Automatic power regulation:**
  - mode: **Off**, **AR** (global: holds total power) or **LAR** (local: holds each of the 12 zone powers at the same setpoint, which also keeps the radial shape flat);
  - power setpoint (MW thermal) and ramp rate;
  - any regulator rod can be taken to manual and back.
- **ORM (SKALA):** the plant computer recalculates ORM every 5 minutes of simulated time, and on request (**Request ORM**, ready about 2 minutes later). The display shows the value and its age. An option in the Plant menu shows it live as an aid.
- **AZ-5 reset and AZ rod cocking:** after a reset, the AZ rods must be withdrawn to their upper limit (a single **Cock AZ rods** action that takes about a minute) before the reactor can be started.

**Other controls**

| Area | Controls |
|---|---|
| Protection | AZ-5 button (guarded), AZ-5 reset, stepback reset, trip blocks (the 1986 ones, scenario-dependent), ECCS block |
| Circulation | MCP 1–8 start/stop and each pump's flow control valve (0–100 %), purification/cooldown on/off |
| Drums and feed | Per half: feedwater regulator Manual/Auto and level setpoint; main feed pumps on/off; emergency feed |
| Steam and turbines | Turbine 1 and 2: latch, synchronise, load setpoint, trip; pressure control mode (turbine regulator or BRU-K); BRU-K mode; BRU-A |
| General | Acknowledge alarms, plus the shared UI functions (time, screens, theme, save/load) |

As in the PWR, routine valves and auxiliaries are automatic.

**Keyboard:** `W` / `S` (hold) drive the selected rods, `G` steps through rod groups, `Esc` clears the selection, `R` requests an ORM calculation; the shared keys (time, screens, alarms, theme, help) stay as in the PWR.

### 3.2 Protection and safety systems

- **AZ-5:** full scram. Every rod drives in. Triggered by:
  - excessive power;
  - short period (less than about 20 s);
  - low or high drum level;
  - high drum pressure;
  - loss of MCPs below a minimum;
  - loss of both turbines (with a power-dependent permissive);
  - high reactor-space pressure;
  - manual.
- **Power-reduction (stepback) signals:** fast partial insertions that bring power down to a fixed level, for example on the loss of one turbine or one MCP. Simplified to two levels.
- **ECCS actuation:** on low drum level combined with high reactor-space pressure, or on a header pressure difference (a pipe break).
- **Interlocks:**
  - the minimum ORM is an alarm and an advisor warning, not an automatic trip (as it was in 1986);
  - in the upgrade design, the minimum ORM can optionally trip the reactor.
- **Blockable trips:** the 1986 design let the operator block some trips, for example on the loss of both turbines during the test. The game models these blocks as switches on the Protection screen and records them in the debrief.

### 3.3 Alarms

About 40 annunciator windows, reusing the PWR annunciator logic and sounds. Groups:
- reactor (power, period, ORM, axial offset, radial tilt, zone power high, AR/LAR at end of travel, rod drive fault);
- circulation (MCP trip, low flow, cavitation margin, drum level, drum pressure);
- steam and turbines;
- feedwater;
- safety systems.

---

## 4. Game layer (reused framework, new content)

- **Sandbox, scenarios, faults, grid mode, tutorials and advisor:** the PWR runners are reused. Only the content is new.
- **Scenarios (draft list):**
  1. Startup to minimum controllable power (1/M approach, period control, ORM).
  2. Power ascension to 50 % with one turbine on line.
  3. Load following and the xenon pit: reduce to 50 % overnight and return.
  4. Restart in a xenon pit: possible or not, depending on ORM.
  5. MCP trip and standby pump start.
  6. Turbine trip with power reduction.
  7. Drum level channel failure and manual level control.
  8. BRU-K failure and pressure control at low power.
  9. Axial xenon tilt correction with the USP rods.
  10. **Historical: April 1986 turbine rundown test.** The 1986 core, starting from the documented pre-test state: low power, a deep xenon pit, low ORM, extra MCPs running and some protection blocked.
     - **Following the 1986 procedure** reproduces the excursion: the void feedback rises, then pressing AZ-5 makes it worse through the positive scram effect.
     - **Learning goal:** the debrief explains what happened and which decisions led to it.
     - **Safe path:** the scenario can be passed by refusing to run the test and shutting down safely.
- **Grid mode:**
  - 50 Hz, two units of 500 MWe each, with the same scoring idea as the PWR;
  - a higher multiplier for running with the power regulator off (all rod control by hand) or the drums in manual level control;
  - penalties for violating the ORM.
- **Tutorials:** the same four arcs, rewritten for the RBMK:
  1. Heat-up and circulation.
  2. Approach to criticality and minimum controllable power.
  3. Raising power and putting a turbine on line.
  4. Shutting down.

  A fifth tutorial covers ORM and xenon.
- **Advisor rules:** RBMK-specific hints:
  - low ORM;
  - running at low power with a positive power coefficient;
  - MCP cavitation margin;
  - drum level;
  - axial offset and radial tilt (with which zone and which rods to move);
  - AR at the end of its travel;
  - the xenon pit.

---

## 5. User interface

The same shell is used: header, tabs, sidebar with the advisor, alarms and event log, the Plant menu, keyboard shortcuts, multi-window and sounds. The screens are new:

| Screen | Content |
|---|---|
| Overview (`1`) | Mimic: core and channels, 4 drum separators, 8 MCPs, both turbines and generators, condenser, deaerator, feed pumps, BRU-K/BRU-A |
| Reactor (`2`) | Power (wide-range and in-core), period, ORM (with its SKALA age and Request button), power regulator, **axial power shape** chart and **12-zone radial power map** (new widgets), reactivity breakdown, xenon |
| Rods (`3`) | **New widgets.** The rod selection panel (every rod in its lattice place, clickable, colour or lamp coded), drive buttons, group selector, positions of the selected rods, and the 211-rod position display |
| Circulation (`4`) | MCPs (per half), flows, headers, channel steam quality and void, drum levels and pressures, cavitation margin |
| Turbines & feed (`5`) | Two turbine-generators, steam and BRU valves, feedwater and deaerator |
| Protection (`6`) | AZ-5 and stepback status, first-out, blockable trips, ECCS |
| Trends (`7`), Learn & scenarios (`8`), Grid (`9`), Debug (`0`) | As in the PWR |

**Modern theme:** the rod selection panel is a canvas map: each rod is a circle coloured by kind, with a fill bar for its position, a ring when selected, and a pulse while moving. Zone powers are shown as a heat map behind it.

**Retro theme:** in the style of a 1970s–80s control desk, with English labels:
- **Rod light panel:** a mosaic of lamps, one per rod in its lattice position, each with a small selection key. Lamp colours follow the classic scheme:

  | Lamp | Meaning |
  |---|---|
  | White | Selected |
  | Green | At the upper limit (fully withdrawn) |
  | Red | At the lower limit (fully inserted) |
  | Amber, flashing | Moving |
  | Off | Somewhere in between |
  | Blue ring around the lamp | Automatic regulator rod in automatic |

  The AZ rods have their own lamp colour on the mosaic and light red all together on AZ-5.
- **211-dial rod position panel:** a small round dial per rod in the same lattice layout, each needle showing insertion depth.
- **Zone power panel:** 12 edgewise meters laid out like the zones.
- AZ-5 as a guarded red button; recorder strip charts for power and drum level; the existing analog widgets in grey-green.

---

## 6. Testing strategy

Vitest, as in the PWR, plus RBMK-specific tests:
- **Kinetics and the nodal shape:**
  - the shape converges; a symmetric rod pattern gives a symmetric radial shape;
  - moving one rod changes its own zone's power most;
  - the reactivity from a uniform perturbation matches point kinetics;
  - rod worth curves.
- **Void coefficient:** the reactivity from voiding the core matches the target for each design variant.
- **Power coefficient:** negative at 100 %, near zero or positive at low power (1986 core).
- **Positive scram effect:**
  - 1986 core: inserting fully withdrawn rods from the top gives a transient positive reactivity at the bottom of the core;
  - upgrade: none.
- **Xenon:** depth and timing of the xenon pit after a reduction from 100 % to 50 %; axial and radial oscillations develop without USP or LAR control, and LAR damps the radial one.
- **Rod control:** selection limits, group selection, drive speeds and limit switches, AZ cocking, SKALA timing.
- **Thermal-hydraulics:**
  - channel void profile;
  - natural circulation;
  - drum level shrink and swell on a turbine trip;
  - MCP coastdown.
- **Protection:** every trip and stepback, ECCS actuation, and the blocks.
- **Steady states:** every initial condition holds steady for 1 h, as in the PWR.
- **Scenarios and tutorials:** each one is completed by a scripted bot. The 1986 test scenario reproduces the qualitative sequence:
  - power falls into the xenon pit;
  - the operators withdraw rods to recover power;
  - the void feedback rises as the pumps coast down;
  - AZ-5 inserts positive reactivity first.
- **UI layout tests:** reused.

---

## 7. Milestones

| # | Milestone | Deliverable |
|---|---|---|
| R0 | Fork and generalise | PWR code copied in; PWR plant removed; scenario, tutorial, advisor and grid runners lifted into `sim/game/`; RBMK skeleton model with a debug screen; CI and Pages deploy |
| R1 | Neutronics | Point kinetics plus the 12-zone × 16-node shape model, the 211-rod lattice with individual rods (absorbers, displacers, water columns), Doppler and graphite feedback, xenon per node, decay heat; tests |
| R2 | Circulation | Fuel channels with boiling and void, MCPs, headers, drum separators, natural circulation; void feedback coupled to the neutronics; tests |
| R3 | Steam and feed | Two turbines, BRU-K/BRU-A, condenser, deaerator, feed pumps, drum level control; full-power steady state; tests |
| R4 | Control and protection | Rod selection and drive logic, AR/LAR power regulator, pressure control, AZ-5 and stepbacks, ECCS, interlocks and blocks, ORM with SKALA lag, alarms; tests |
| R5 | Screens | All screens in the modern theme; rod selection panel, axial shape and zone power widgets |
| R6 | Retro desk | Rod light panel with selection keys, 211-dial rod position panel, zone power panel, desk styling |
| R7 | Scenarios and faults | Scenario list (section 4) including the 1986 test, fault library, save/load |
| R8 | Grid and tutorials | Grid profiles at 50 Hz, five tutorials, advisor rules |
| R9 | Balance and polish | Tuning both design variants, performance, documentation and operator guide |
| R10 | Finer core | 24 axial levels (0.29 m) × 24 radial cells (each of the 12 control zones split into an inner and an outer half): 576 nodes; rods in the cells they stand in; the shape re-solved every step while the period is short; the positive scram effect and local criticality re-checked against the geometry, with the R7 tuning factors reduced where the finer mesh makes them unnecessary |
| R11 | Damage model | Graded damage instead of one fuel-temperature threshold: dryout and cladding temperature per node, cladding failure, fuel enthalpy and fragmentation, pressure-tube rupture, reactor-space overpressure (the run ends only there); AZ-5 on reactor-space pressure; damage tags, alarms and scenario failures |
| R12 | Shared sessions | Several people on different networks run one reactor together (section 10) |

Each milestone ends with something runnable, as with the PWR.

**What R1 changed in this plan:**
- The radial zones are an inner ring of 4 and an outer ring of 8 (section 2.1), and the shape solver is a direct banded solve rather than power iteration.
- Until R2, the coolant is an algebraic boundary model: a heat balance along each zone's channel at fixed full flow, with drum-mixing inlet subcooling and a 1 s lag on void.
- Rod drive in R1 is by group (8 manual sectors, all manual rods, USP, AR, LAR, AZ for re-cocking) with hold-to-move buttons; the rod selection panel arrives in R4/R5.
- AZ-5 already trips on excess power (110 %) and short period (10 s); R4 adds the rest.
- Starting states are built in the balanced state the local regulators would hold (the solver averages each node with its opposite), with extra manual rods fully inserted in mirror pairs rather than every rod pushed a little deeper, which keeps the axial shape balanced at any power.

**What R2 and R3 changed in this plan:**
- Each loop's drums, risers, channels and downcomers are lumped into one saturated volume (mass and energy balances, two-phase equilibrium for pressure). Drum level is what is left in the drums after the risers' void, which gives shrink and swell.
- Channels boil at drum pressure plus a 0.15 MPa static head, so a cold loop at low pressure does not boil.
- Natural circulation flows forward through the stopped pumps; there is no separate bypass.
- Heat reaches the coolant from the fuel temperature, so fuel heat storage delays it in fast transients.
- The drum pressure regulator's output is a steam demand, split-range over the synchronised turbines and then BRU-K, so it hands over without a bump after a turbine trip.
- Feedwater temperature is fixed at 165 °C (the deaerator is not modelled).
- The MCPs are always powered from offsite; the turbine-generator rundown supply for the 1986 test arrives with that scenario (R7).
- Starting states carry a few pcm of constant calibration bias (what the rod search leaves over), so each starts exactly critical or exactly at its subcritical margin.

**What R4 and R5 changed in this plan:**
- The ORM is the worth of all inserted absorbers from an extra shape solve with the absorbers removed, divided by the average worth of one manual rod moved from 0 to 7 m. A first-order importance-weighted sum fell as rods went in (more inserted rods flattened the flux) and was dropped. The reference rod pattern now holds 10 % of the manual rods fully in, giving about 50 rods (upgraded core) and 40 (1986 core) at full power.
- SKALA recalculates the ORM every 300 s, or 120 s after a request; a switch shows the live value for training.
- Rod selection: up to four rods, or a group (8 sectors, all manual rods, USP). Regulator rods can be taken to manual one at a time.
- The power regulator has three modes: Off, AR (global, 4 AR rods) and LAR (12 local rods, error half local zone power and half global). Its rate term comes from the smoothed reactor period, because raw power differences jump at each shape solve.
- Stepbacks: a lost turbine sets 50 %, a lost pump 60 %. They drive the regulator rods and sectors 2 and 6, stop at 1.08 × target, and pause the regulator; it then resumes from a capped reference.
- AZ-5 now also trips on drum level and pressure, loss of pumps on a loop, both turbines lost, and ECCS start. The turbine and drum trips can be blocked (as in the 1986 test). Reset is refused while any signal is present. Rod withdrawal is blocked during AZ-5, with AZ rods not cocked, or with a period under 30 s.
- ECCS injects 150 kg/s per loop at 40 °C on low drum level with low pressure, or by hand.
- The screens use five new widgets: the rod selection map, selected rods, axial shape, zone power map and the plant mimic. Keys: 1–8 for screens, G cycles the rod group, Esc clears the selection, R requests a SKALA run.

**What R6 and R7 changed in this plan:**
- The retro theme renders the rod map as the rod light panel and the zone map as twelve edgewise meters; the 211-dial position panel is a widget of its own and appears in both themes. Emergency buttons (AZ-5, ECCS, turbine trips) sit under covers that must be lifted first in the retro theme. Trends become strip-chart recorders.
- Scenario 7 (loss of feedwater) became a drum level channel failure: with the emergency feed at a tenth of the main feed, a total loss of feed at full power can only end in AZ-5. Scenario 8 (BRU-K failure) is set at 5 % power, where BRU-K alone holds pressure.
- Starting states can carry a power history: poisons and decay heat follow it, then the rods are searched to the target. The 1986 pre-test state uses the documented history from 25–26 April with the xenon weighted towards the upper core and scaled so the margin matches the documented 6–8 rods.
- To reproduce the 1986 excursion three effects were added. The 1986 core's control rod channels were filled with water, which absorbs three times as much as the upgrade's film-cooled channels; this is what makes the displacer's push on the lower water column worth about +500 pcm from the pre-test state. Subcooled boiling makes the void respond to heat flux before the water saturates, and 3 % of the heat goes straight into the coolant, so the void follows a power surge without waiting for the fuel. None changes the upgraded core's calibration.
- AZ-5 from the pre-test state destroys the core whether or not the test has started; the rundown adds little. This matches the view that the state itself was the danger.
- A core is destroyed when the hottest fuel centreline passes 2800 °C: the run ends there.
- Pumps can be fed from a turbine-generator's own bus; when its stop valves close they slow with its shaft, which carries their load.
- One-shot faults can be scenario events. Scenarios can carry a debrief, shown when they end.
- Saves, sounds and preferences use a `unit2` prefix in browser storage so Unit 1 and Unit 2 on the same site do not share them.

**What R8 and R9 changed in this plan:**
- Drum blowdown (letdown to the purification circuit, 0–50 kg/s per loop) was added: heating the loops from cold expands the water past the AZ-5 drum level limit, and the plant needs a way to let it down. Heat-up targets 5.5 MPa (270 °C), where the pump suction stays subcooled with feedwater flowing; at 6.9 MPa and no power the pumps are close to cavitating.
- The approach to criticality is taught in two stages: all manual rods together in short pulls while far from critical, then up to four selected rods once power has risen about tenfold. The coarse, loosely coupled core makes a whole group worth far too much per pull near criticality.
- Grid auto-dispatch drives the reactor power setpoint (the turbines follow the reactor on pressure control), with an integral trim for the turbines' part-load efficiency. The Grid screen is key 9.
- Tutorial checks and grid terms read control positions through PANEL.* tags, copied from the inputs each step.
- The 1986 core runs hotter at full power than the upgraded one (peak node 2.6× average, hottest fuel about 2250 °C). Changing the reference rod pattern did not flatten it, and only the 1986 test uses that core, at low power, so it was left as is.

**What R10 and R11 changed in this plan:**
- The mesh is 24 axial levels × 24 radial cells (576 nodes). 32 levels made a step about 0.7 ms, too slow for 100×; 24 levels and two economies bring it to about 0.32 ms: while the period is longer than 60 s, the node feedback and thermal-hydraulics advance every other step (0.1 s) and the shape is re-solved every second; the operational margin (a second solve) is refreshed every 2 s. While the period is under 10 s, the shape is solved every step.
- The finer mesh did not let the R7 tuning factors come down: it changes the positive scram effect's shape (smaller in the first half-metre, positive for longer) more than its size. The 1986 rod-channel water stays at three times its absorption; the pre-test xenon is weighted from a twentieth of the average at the bottom to nearly twice it at the top, scaled to a margin of about 7 rods.
- The approach to criticality now changes from all manual rods to a few selected rods once power has risen about fourfold (not tenfold): near criticality one pull of all manual rods is worth about 400 pcm.
- The 1986 excursion from the pre-test state peaks near seven times rated power, fragments the fuel in a few nodes and ruptures a few hundred channels. A weaker excursion (for example from a margin of 10 rods) fails cladding without destroying the core.
- Every scenario except the 1986 test fails on failed cladding. Grid mode charges dryout as a violation.

---

## 8. Key numbers (initial targets, to be refined)

| Parameter | Target |
|---|---|
| Thermal power | 3200 MWt |
| Electrical | 2 × 500 MWe, 3000 rpm, 50 Hz |
| Fuel channels | 1661, 7 m active height |
| Fuel | UO₂, 2.0 % (1986) or 2.4–2.8 % with erbium (upgrade), about 190 t U |
| Drum separator pressure | about 6.9 MPa (saturation about 284 °C) |
| Channel inlet temperature | about 270 °C |
| Mean outlet steam quality | about 14 % |
| Coolant flow | about 37 000–48 000 t/h (about 10 000–13 000 kg/s) |
| Steam flow | about 5 600 t/h (about 1 560 kg/s) |
| MCPs | 8 (6 running, 2 standby) |
| Drum separators | 4 |
| Control rods | 211 |
| Full scram time | about 18–21 s (1986), about 12 s (upgrade) |
| ORM limit | 15 rods (1986 rules), 30 or more after the upgrade |
| Graphite temperature at power | about 500–700 °C |

---

## 9. Decisions on the open questions

| Question | Decision |
|---|---|
| Repository | Copy the PWR code into this repository and evolve it separately |
| Design variant | Both cores, chosen by the scenario (section "Decisions") |
| Retro labels | English |
| Radial detail | A coarse radial model as well: 12 radial zones (section 2.1) |
| 1986 test scenario | Included, with a debrief and a safe path |
| Refuelling | None: fixed core |
| Plant name | Unit 2 |

**Smaller defaults** (I'll use these unless you say otherwise):
- up to 4 rods selected at once in individual mode;
- 8 manual rod groups by core sector;
- SKALA recalculates ORM every 5 minutes, and a requested calculation takes about 2 minutes;
- rod drive speed about 0.4 m/s for every rod kind (AZ-5 insertion about 18–21 s for the 1986 core, about 12 s for the upgrade).

## 10. Fidelity upgrades and shared sessions (R10–R12)

### Finer core (R10)

The R1 mesh (16 axial levels × 12 zones) is coarse enough that two effects had to be tuned rather than computed: the positive scram effect (the 1986 rod channels' water was given three times its absorption, and the 1986 pre-test xenon was weighted towards the upper core) and the worth of a rod group near criticality (a whole group was worth far too much per pull, because the zones are large and loosely coupled).

- **Axial**: 24 levels of 0.29 m (32 were tried; 24 keeps a step fast enough for 100×). The 1.25 m water columns and the displacer ends then span four nodes instead of about three.
- **Radial**: each control zone split into an inner and an outer half of equal area (24 cells per level), built as a general polar mesh (rings × sectors) so the couplings come from the geometry. The 12 control zones stay as they are for the regulators (LAR), the displays and the tags: a zone's value is the sum of its cells.
- **Rods** act on the cell they stand in (the centre rod on the four innermost cells).
- **Shape updates**: every 0.5 s as now, and every step while the period is under 10 s, so a fast local excursion is followed by the shape and not only by the perturbation estimate.
- **Cost**: 576 nodes with a half-bandwidth of 24 is about 10 times the R1 solve (about 0.6 ms).
- **Recalibration**: k∞ and the reference states recalibrate themselves; the 1986 pre-test state, the R7 tuning factors and the tutorials are re-checked by their tests, and the factors are reduced where the geometry now does the work.

### Damage model (R11)

R7 ends the run when the hottest fuel centreline passes 2800 °C. R11 grades the damage, as an RBMK's design did:

| Stage | Criterion (per node, with a hot-channel factor) | Consequence |
|---|---|---|
| Dryout | Local steam quality above a critical quality that falls with mass flux | Heat transfer from the cladding collapses; cladding heats |
| Cladding failure | Cladding above 1200 °C | Fuel failure alarm, activity release; irreversible; the run continues |
| Fuel fragmentation | Radially averaged fuel enthalpy above about 960 J/g (230 cal/g) | Every channel in that node's cell ruptures |
| Pressure-tube rupture | Dryout with failed cladding lasting long enough to overheat the tube | Channels rupture one by one |
| Reactor-space overpressure | More ruptured channels than the reactor space can vent (three) | The upper plate lifts: core destroyed, the run ends |

AZ-5 trips on reactor-space pressure (any ruptured channel). Damage is reported per stage (tags, alarms, the Protection screen) and scenarios can fail on any stage.

### Shared sessions (R12): several people on different networks, one reactor

**Feasible, and the architecture already points that way.** The engine runs in a host (a shared or dedicated Web Worker) that talks to every window through one JSON message protocol: windows send inputs, commands and time controls; the host sends frames, history and replies (`engine/protocol.ts`, `engine/hub.ts`). A network connection can be one more port on that hub. Nothing in the physics or the UI needs to change.

**Design: the host's browser is authoritative.**
- One person *hosts*: their browser runs the engine as today. Others *join* and receive the same frames as a second local window would. There is one simulation, so there is nothing to keep in step and no desynchronisation.
- **Transport: WebRTC data channels**, peer to peer, so the site can stay static on GitHub Pages. A data channel carries the existing messages unchanged (frames are a few kilobytes; ten a second is well within a home connection).
- **Signalling**: peers need to exchange a connection offer once. A small signalling relay (a free-tier serverless function or a WebSocket worker, a few dozen lines) lets the host share a short room code. A no-server fallback copies the offer and answer as text (for example by chat).
- **NAT traversal**: public STUN servers connect most home and mobile networks directly. Strict corporate or carrier NATs need a TURN relay, which costs money to run; offer it as optional configuration rather than a default.
- **Alternative for always-on sessions**: the engine already runs in Node (the tests do), so a small Node server could host a session over WebSockets. This is the option for a persistent shared plant; it needs hosting, so it is a later step.

**Control and roles.**
- Roles mirror a real crew: shift supervisor (the host: time speed, pause, restart, save/load, scenarios, grid sessions, roles), and operators assigned to areas (for example reactor and rods; circulation and feed; turbines and electrical). An area's controls are live only for whoever holds it; everyone sees every screen. A *free-for-all* setting lets anyone operate anything.
- Each input is tagged with who sent it; the event log shows names ("Anna: AZ-5"). Momentary buttons are held per person, so two people cannot leave a rod drive stuck on.
- Time control stays with the host. At speeds above 1× everyone sees the same accelerated plant; the host can lock the speed to 1× for crew training.

**Robustness.**
- A joiner who drops reconnects and gets a fresh frame (the hub already sends one to a new port). If the host drops, the session pauses for the others; the host can hand over by saving and letting another person load and re-host.
- Joining never sends the host anything but inputs and commands: a joiner cannot read files or run code on the host's machine. Room codes are short-lived and the host approves each joiner.

**Steps.**
1. A transport-neutral port in the hub; a WebRTC transport; the manual (copy-paste) signalling path; a two-browser test using the existing protocol tests.
2. A signalling relay with room codes, a lobby panel (host, join, people, roles), names on inputs and in the log.
3. Roles and control areas; host hand-over; optional TURN configuration.
4. Optional: a Node session server for persistent sessions.

**What R12 built** (steps 1–3; step 4, a Node session server, is left for later). The session layer is shared with the PWR and identical in both:
- `engine/hub.ts`: buttons held per port (pressed while anyone holds them, released when a holder disconnects); `identify` names a port, and its actions go to the event log with the name (analog changes once they settle); `attach` adds a MessagePort from the window as one more port.
- `engine/session/`: `wire.ts` (the two message channels, chunking for long messages, the `Link` interface), `policy.ts` (supervisor, operators by area, observers, open controls), `hostSession.ts` (admission, checking every message, frames at 10 a second with events merged, reconnects by token, hand-over), `joinSession.ts` (the joiner's client port and local gate), `rtc.ts` (data channels; invitation and reply codes, compressed), `relay.ts` (room codes through the relay).
- `server/relay.mjs`: the signalling relay, plain Node.
- UI: the **👥 Crew** panel (`ui/session/lobby.ts`), the join screen (`ui/session/joinScreen.ts`), locked controls and supervisor-only header items for joiners.
- Areas for this plant (`sim/sessionAreas.ts`): reactor and protection (with rod selection), circulation and feed, turbines and steam; alarm acknowledge and AZ-5 are open to every operator. Tests: `tests/session.test.ts`, `tests/relay.test.ts`, and the two-browser check `scripts/e2e-session.mjs`.
