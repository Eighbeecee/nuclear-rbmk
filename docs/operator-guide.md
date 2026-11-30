# Unit 2 operator guide

Unit 2 is an RBMK-1000: a graphite-moderated, boiling-water channel reactor of 3200 MW thermal driving two 500 MWe turbine-generators on a 50 Hz grid. This guide covers the plant, its protection and the normal procedures, and how to respond to the faults in the simulator. The tutorials (Learn & scenarios, key 8) walk through the same procedures with the plant running.

The sandbox, grid mode and tutorials use the **upgraded core** (post-1986). The scenarios choose; the 26 April 1986 test uses the **1986 core**.

## The plant in one paragraph

Water enters 1661 fuel channels at the bottom of the core and boils on the way up. Each half of the core has its own loop: the steam–water mixture rises to two drum separators, the steam goes to a common header and the turbines, and the water returns down the downcomers to four main circulation pumps (three running, one standby) and back to the channels. Feedwater replaces the steam. 211 control rods enter from the top (manual RR, automatic AR and LAR, emergency AZ) or from below (short absorbers, USP). There are no steam generators and no boron: rods, xenon, and the coolant's own void are the reactivity.

## Key numbers (full power, upgraded core)

| Quantity | Value |
|---|---|
| Thermal power | 3200 MW |
| Generator output | about 970 MWe (two turbines, 3000 rpm) |
| Drum pressure | 6.9 MPa (saturation 284 °C) |
| Channel inlet | about 270 °C (drum water mixed with 165 °C feedwater) |
| Mean outlet steam quality | about 14 % |
| Loop flow | 5350 kg/s per loop (three pumps, valves 80 % open) |
| Steam flow | about 780 kg/s per loop |
| Graphite temperature | about 540 °C average |
| Hottest fuel centreline | about 1770 °C |
| Operational reactivity margin (ORM) | about 50 rods (limit 30; 15 in the 1986 core) |
| Void reactivity, full voiding | about +0.6 β (upgraded core), about +3 β (1986 core, at 40 rods of margin; more as the margin falls) |
| Fast power coefficient | −5 to −9 pcm per % power (upgraded); +1 to +2 from 5 to 60 %, −2 at full power (1986 core) |
| Rod drive speed | 0.4 m/s (7 m travel) |
| AZ-5 full insertion | about 12 s (upgraded), about 18 s (1986 core) |

## Screens and keys

| Key | Screen | What is on it |
|---|---|---|
| 1 | Overview | Plant diagram, status, regulator, AZ-5, power trend |
| 2 | Reactor | Nuclear instruments, power regulator, ORM (SKALA), axial shape, zone powers, reactivity, temperatures |
| 3 | Rods | Rod map (click to select up to four), rod drive, emergency rods, every rod's position |
| 4 | Circulation | Each loop's drums, flows and pumps; cooldown circuit and blowdown |
| 5 | Turbines & feed | Drum pressure control, BRU-K and BRU-A, both turbine-generators, feedwater |
| 6 | Protection | AZ-5, trip blocks, power reductions, ECCS |
| 7 | Trends | Power, reactivity, ORM, shape, drums, levels, flows, output |
| 8 | Learn & scenarios | Tutorials, scenarios, fault injection |
| 9 | Grid | Grid sessions |
| 0 | Debug | Every tag and input |

Other keys: **W** / **S** (hold) withdraw / insert the chosen rods; **G** steps through the rod groups; **Esc** clears the rod selection; **R** requests an ORM calculation; **Shift + X** presses AZ-5. The **?** key lists them all.

## The operational reactivity margin

The ORM is the reactivity held in all inserted rods, counted as the number of fully inserted manual rods it equals. It is the most important number on an RBMK:

- it is what shuts the reactor down quickly, and
- rod absorber in the core weakens the void effect: the lower the margin, the more the reactor reacts to boiling.

The plant computer, **SKALA**, recalculates the margin every 5 minutes, or about 2 minutes after a request (R). The displayed value is that calculation, not the present one; the *Show ORM live* switch is a training aid that shows it at once.

Below the limit (30 rods; 15 under the 1986 rules) the reactor must be shut down. Xenon is what drives the margin down in practice: after a power reduction xenon builds for several hours, the regulators withdraw rods to hold power, and the margin falls. Returning to full power in a deep xenon pit may not be possible within the limit, and after a trip a restart may be impossible for about a day.

## Protection

**AZ-5** (emergency protection) inserts every rod at the scram speed. It trips on:

| Signal | Setpoint | Blockable |
|---|---|---|
| Excess power | 110 % | No |
| Short period | under 20 s | No |
| Drum level | under 20 % or over 80 % | Yes (drum trips block) |
| Drum pressure | over 7.7 MPa | Yes (drum trips block) |
| Circulation pumps lost | fewer than two running on a loop, above 5 % power | No |
| Both turbines tripped | above 10 % power | Yes (turbine trip block) |
| ECCS actuated | | No |
| Manual | AZ-5 button or Shift + X | |

AZ-5 is latched: it resets only when no signal remains. After a reset, **cock the emergency rods** (withdraw them) before withdrawing any other rod.

**Rod withdrawal is blocked** while AZ-5 is active, while the emergency rods are not cocked, and while the period is under 30 s.

**Power reductions (stepbacks)** drive the regulator rods and manual groups 2 and 6 in: to 50 % when a turbine is lost above 50 % power, to 60 % when a pump is lost above 60 %. The regulator then holds the reduced power until its setpoint is changed.

**ECCS** injects 150 kg/s of 40 °C water into each loop on low drum level (under 10 %) with low pressure (under 6 MPa), or by hand. It can be blocked, and it trips the reactor.

**Pressure relief**: BRU-K dumps steam to the condenser (1000 kg/s); BRU-A to atmosphere opens above 7.6 MPa; the main safety valves lift at 8.2 MPa and reseat at 7.8.

## Procedures

### 1. Cold shutdown to hot standby

Starting point: one pump per loop, about 50 °C, the cooldown circuit in service, every rod in.

1. Start the second and third pumps on each loop (MCP 2, 3, 6 and 7).
2. Start the main feed pumps and put both loops' feed control in **Auto**. Set the **drum blowdown** to about 20 kg/s per loop. The water expands as it heats; blowdown lets it down to the purification circuit, the feed controller tops the drums up with cold feedwater, and that feedwater keeps the pump suction subcooled.
3. Set the drum pressure setpoint to **5.5 MPa** (hot standby). Normal operating pressure is 6.9 MPa, but at full pressure with no power the pumps are close to cavitating.
4. Switch the cooldown circuit off. Pump heat (about 33 MW) heats the loops at about 60 K an hour; at 100× this takes a few minutes.
5. At 270 °C the drums reach 5.5 MPa and BRU-K opens to hold them. This is hot standby.

### 2. Approach to criticality

Starting point: hot standby, subcritical by about 2 %, xenon gone, emergency rods cocked.

1. Choose **All manual rods** and withdraw in **short pulls** (half a second), waiting 15 s or so between them. Power (wide range) rises a little after each pull and settles.
2. When power has risen about **fourfold**, you are close. Switch to **Selected rods**, click up to four manual rods in different parts of the core, and continue with quarter-second pulls, pulling only when the period is negative or longer than about 200 s. The core is large and loosely coupled: near criticality the whole manual set is worth far too much per pull.
3. Past criticality power climbs on its own. Keep the period above 60 s: withdrawal blocks below 30 s and AZ-5 trips below 20 s.
4. Level off between 1 and 5 % (minimum controllable power) by inserting a little as you approach the band.

### 3. Raising power and putting a turbine on line

Starting point: 5 %, both turbines tripped, BRU-K holding pressure at 6.9 MPa.

1. **Latch** turbine 1; it rolls to 3000 rpm at 500 rpm a minute.
2. **Synchronise**: the breaker closes and the turbine picks up a little load.
3. Set the pressure regulator to **Turbines**. The turbine's governor valves now hold drum pressure and BRU-K closes; from here the turbine takes whatever steam the reactor makes.
4. Raise power to about 20 % on manual rods, in short pulls.
5. Set the power regulator setpoint to the present power and switch the regulator to **LAR** (local automatic: 12 rods holding total power and each zone's share). AR (global, 4 rods) is the alternative.
6. Raise the setpoint. The regulator ramps at the ramp rate (60 MW a minute by default). Roll and synchronise turbine 2 before going above 50 %.

Watch the ORM as power rises: the regulators withdraw rods to make up for the growing void, temperature and xenon effects.

### 4. Reducing power and shutting down

1. Lower the regulator setpoint to about 1000 MW (30 %). The turbines unload with the reactor.
2. Set the pressure regulator to **BRU-K**, so pressure is held while the turbines come off.
3. Switch the regulator **Off** and insert manual groups until power is below **10 %**: AZ-5 trips if both turbines are lost above 10 %.
4. Trip both turbines. BRU-K takes all the steam.
5. Insert the remaining rods, or press AZ-5 (in the upgraded core it inserts every rod safely). Power falls below 0.1 % within a minute or two.

**Cool-down**: lower the pressure setpoint in steps (BRU-K holds each one) with feed in automatic, then put the cooldown circuit in service (it removes up to 60 MW) and stop pumps down to one per loop.

## Responding to transients

| Event | What the plant does | What you do |
|---|---|---|
| Pump trip at power | Power reduction to 60 % (if above it); the loop runs on two pumps | Start the standby pump on that loop and open its valve to match; stabilise levels |
| Turbine trip at power | Power reduction to 50 %; the other turbine (or BRU-K) takes the steam | Check drum pressure and levels; relatch the turbine once the cause is cleared |
| Both turbines trip above 10 % | AZ-5 | Reset once no signal remains; cock the emergency rods |
| Loss of main feed | Emergency feed starts (a tenth of main feed); levels fall at power | Reduce power hard; at full power AZ-5 on low level is likely |
| Feed valve stuck | The loop's level drifts as steam flow changes | Hold power steady, or trim the other loop and power to match |
| Level channel fails high | Automatic feed control under-feeds that loop; the indicated level stays true | Put that loop's feed control in Manual and set the valve by hand |
| BRU-K fails at low power | Pressure rises with no turbine on line | Reduce power, open BRU-A by hand, or put a turbine on line with pressure control |
| BRU-A stuck open | Steam lost to atmosphere; pressure and level fall | Reduce power; restore pressure |
| Regulator drives fail | AR/LAR rods stop | Control power on manual rods |
| Loss of offsite power | Every pump and the main feed stop, both turbines trip, AZ-5; natural circulation | Keep emergency feed running; watch drum levels |
| Axial offset beyond ±20 % | Alarm | Short absorbers (USP) enter from below: insert them to push power up, withdraw to let it down |
| Radial tilt above 10 % | Alarm | Insert rods in the hot zone or withdraw in the cold one; check LAR is not at its limits |
| ORM below the limit | Alarm | Insert manual rods; if the margin cannot be restored, shut down |

## Fuel and channel damage

Damage is followed in the hottest channel of each part of the core (Protection screen, *Fuel and channel integrity*):

| Stage | When | What it means |
|---|---|---|
| Dryout | Steam quality above the critical quality, which falls as the flow rises; lost flow at power is the usual cause | The cladding loses its water film and heats |
| Cladding failure | Cladding above 1200 °C, or fuel enthalpy above 600 J/g in a fast excursion | Activity in the circuit; irreversible; every scenario except the 1986 test fails here |
| Fuel fragmentation | Fuel enthalpy above 960 J/g | Every channel in that part of the core ruptures |
| Pressure-tube rupture | Failed cladding left in dryout for 20 s | Channels rupture one at a time; AZ-5 trips on reactor-space pressure |
| Reactor-space overpressure | More than three channels ruptured | The upper plate lifts: the core is destroyed and the run ends |

Keep flow up whenever there is power: losing the pumps without AZ-5, or holding power while flow falls, dries channels out within seconds.

## The 1986 core

The 1986 core differs in four ways that matter:

- **Positive scram effect.** A withdrawn rod's graphite displacer had 1.25 m of water below it. Inserting the rod first pushes that water out of the bottom of the channel, adding reactivity there, while the absorber only reaches the top. With power concentrated low in the core and most rods withdrawn, the first seconds of AZ-5 add reactivity.
- **Large void coefficient.** Little absorber in the core (a low margin) leaves the void effect strong: more boiling, more power.
- **Positive power coefficient at low power**, so the reactor is hard to hold steady below about 700 MW.
- **Slower AZ-5** (about 18 s) and **blockable trips**.

The **26 April 1986** scenario starts from the documented pre-test state: about 200 MW in a deep xenon pit with a margin of about 7 rods, all eight pumps running with the channel inlet near boiling, four pumps on turbine 2's rundown, and trips blocked. Pressing AZ-5 from that state fragments fuel and ruptures channels within seconds; the reactor space cannot vent them and the core is destroyed. Inserting the manual groups one at a time shuts it down safely.

## Grid sessions

Grid mode dispatches a generator target every 15 minutes on a 50 Hz grid and pays the current price for every MWh. Imbalance beyond ±20 MWe, trips, ECCS actuations and safety-limit violations (ORM below the limit, axial offset beyond ±20 %, fuel centreline above 2100 °C) cost money. Running the power regulator off (every rod by hand) or both drum levels by hand raises the difficulty multiplier, as do random faults; auto-dispatch lowers it.

The turbines follow the reactor: change output with the power regulator setpoint (about 3.3 MW thermal per MWe). Auto-dispatch drives the setpoint for you with the regulator in LAR or AR. Reductions build xenon, and xenon spends margin: plan the morning ramp before the night's dip.

## Working as a crew

In a shared session (**👥 Crew** in the header) the host is the shift supervisor and the others operate the areas the host gives them. A real RBMK control room had a senior reactor control engineer (SIUR) at the reactor desk, a senior unit engineer for the circulation and feed, and a turbine operator, under the shift supervisor; the areas follow that split.

- **Reactor and protection:** rod selection and drives, the power regulator, SKALA requests, AZ-5 reset and rod cocking, ECCS.
- **Circulation and feed:** the main circulation pumps, the cooldown circuit, feedwater and drum levels.
- **Turbines and steam:** both turbine-generators, drum pressure control, BRU-K and BRU-A, the grid.
- **Anyone may press AZ-5 or acknowledge alarms**, whatever area they hold. Everything else outside your areas is greyed out.
- **Announce before you act.** The event log names each action, but only afterwards. Use your own voice or chat channel for "withdrawing group 3", "starting MCP 4", and the like. Watch the margin together: the ORM is everybody's business.
- **Keep the plant at 1× while learning** (the supervisor's *Keep the plant at 1×* rule).
- **If the host must leave**, they can hand the plant to someone else; it carries on from the same moment on the new host's computer.
