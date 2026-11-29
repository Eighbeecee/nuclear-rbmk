# RBMK Simulator

"Unit 2": a browser-based simulator of an RBMK-1000 graphite-moderated channel reactor that one person can run. It is built on the framework of the [Unit 1 PWR simulator](https://github.com/Eighbeecee/nuclear-pwr): the same engine, multi-window support, modern and retro themes, scenarios, grid mode, tutorials, advisor and alarm sounds, with a new plant model.

**Status:** R0 (framework) and R1 (neutronics) are complete. See [PLAN.md](PLAN.md) for the design and milestones.

- **R0:** the PWR code is copied in with its plant removed; the game layer (scenarios, faults, tutorials, advisor, grid mode) is plant-agnostic in `src/sim/game/`.
- **R1:** the RBMK core. Point kinetics for the power amplitude with a coarse nodal shape (12 radial zones × 16 axial nodes); all 211 rods modelled individually along their height (absorber, graphite displacer, water columns; USP from below); per-node Doppler, void, graphite and coolant temperature feedback and xenon/samarium; both the 1986 and the upgraded core. The 1986 core shows the positive scram effect and a positive power coefficient at low power; the upgraded one does not. The coolant is still a fixed-flow boundary model (the circulation circuit arrives in R2), and rods are driven by group with hold-to-move buttons. AZ-5 trips on excess power and short period.

### Core model at a glance

| Quantity | Upgraded core | 1986 core |
|---|---|---|
| ORM at full power (reference rod pattern) | about 46 rods | about 41 rods |
| Fast power coefficient | −4 to −10 pcm per % power | about +4 at 15–40 % power, −3 at full power |
| Void reactivity at full power | about +120 pcm | about +950 pcm |
| Xenon at full-power equilibrium | about −2900 pcm | about −2900 pcm |
| Graphite temperature effect at full power | about +560 pcm | about +560 pcm |
| Scram speed | 0.58 m/s (12 s) | 0.4 m/s (18 s) |

The sandbox uses the upgraded core; scenarios will choose.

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
| `src/sim/rbmk/` | The Unit 2 plant model: lattice (`lattice.ts`), rods along their height (`rods.ts`), nodal shape solver (`nodal.ts`), core (`core.ts`), coolant boundary (`channels.ts`), starting states (`init.ts`) |
| `src/control/` | Controllers and protection logic (annunciator) |
| `src/ui/layout/` | Screens as data (`screens.ts`) and the plant-specific shell settings (`plant.ts`: header readings, trip status, keys) |
| `src/ui/modern/`, `src/ui/retro/` | The two renderers |
| `src/ui/sounds/` | Alarm sounds |
| `tests/` | Vitest |

## Deployment

Pushes to `main` deploy to GitHub Pages through `.github/workflows/pages.yml` once Pages is enabled (**Settings → Pages → Source: GitHub Actions**).
