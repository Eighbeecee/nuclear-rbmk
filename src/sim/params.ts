/**
 * Unit 2 (RBMK-1000) plant constants. All tuning lives here.
 *
 * Conventions:
 * - Reactivity in pcm (1 pcm = 1e-5 Δk/k) at module boundaries; kinetics uses Δk/k.
 * - Temperatures in °C (Doppler converts to K internally).
 * - Neutron population `n` is normalised so n = 1 is 100 % rated fission power.
 * - Rod positions are insertion depths in metres: 0 = fully withdrawn (absorber tip
 *   at the top of the core), 7 = fully inserted. USP rods enter from below, so their
 *   depth is measured from the bottom.
 * - Node powers are relative: the core-average node is 1 at any power level.
 */

export const RATED_THERMAL_MW = 3200;

// ---------------------------------------------------------------- Kinetics
/** Delayed-neutron data, scaled to an equilibrium-burnup RBMK core (U-235 plus bred Pu-239). */
export const BETA_EFF = 0.0048;
export const DELAYED_FRACTIONS = [0.033, 0.219, 0.196, 0.395, 0.115, 0.042] as const;
export const DELAYED_LAMBDA = [0.0124, 0.0305, 0.111, 0.301, 1.14, 3.01] as const; // 1/s
export const BETA_I = DELAYED_FRACTIONS.map((f) => f * BETA_EFF);
/** Prompt neutron generation time, s (long in a graphite-moderated core). */
export const LAMBDA_PROMPT = 8e-4;
/** Startup source, n per second: a shutdown core at about −5 % reads about 1e-8 of rated power. */
export const NEUTRON_SOURCE = 6e-7;
/** Kinetics sub-step, s (implicit Euler; stable, accurate for periods ≫ this). */
export const KINETICS_SUBSTEP = 0.005;

// ---------------------------------------------------------------- Core geometry
/** Active core radius and height, m (graphite stack 11.8 m across, 7 m tall). */
export const CORE_RADIUS = 5.9;
export const CORE_HEIGHT = 7;
/** Axial nodes (bottom to top) and radial zones (inner ring of 4, outer ring of 8, equal areas). */
export const AXIAL_NODES = 24;
/** Control zones (the local regulators' zones, the displays and the zone tags). */
export const ZONES = 12;
/** Radial cells of the nodal mesh per axial level: each control zone split into an inner and an outer half of equal area. */
export const CELLS = 2 * ZONES;
/** Axial levels shown on the displays (pairs of nodes averaged; the CORE.AXIAL tag). */
export const AXIAL_DISPLAY = AXIAL_NODES / 2;
/** Fuel channels and control rods. */
export const FUEL_CHANNELS = 1661;
export const ROD_COUNT = 211;

// ---------------------------------------------------------------- Diffusion model (one group)
/** Migration area M² = L² + τ for the RBMK lattice, m². */
export const MIGRATION_AREA = 0.05;
/** Extrapolation distance at the core boundary including reflector savings, m. */
export const EXTRAPOLATION_RADIAL = 0.6;
export const EXTRAPOLATION_AXIAL = 0.4;

// ---------------------------------------------------------------- Reactivity effects
/**
 * Feedback is expressed as fractional changes of νΣf (Δk∞/k∞) per node, and
 * absorbers (rods, water columns, xenon, samarium) as additions to Σa in units
 * of the reference node absorption (Σa₀ = 1).
 */
/** Doppler: Δk∞ = DOPPLER_COEFF × (√T_fuel[K] − √T_ref[K]); about −1.1 pcm/K at 700 °C. */
export const DOPPLER_COEFF = -6.5e-4;
export const T_REF_FUEL = 270; // °C
/** Graphite temperature: positive and slow, Δk∞ per K above the reference. */
export const GRAPHITE_COEFF = 1.5e-5;
export const T_REF_GRAPHITE = 270; // °C
/** Coolant (liquid) temperature: warmer water absorbs less, Δk∞ per K. */
export const COOLANT_TEMP_COEFF = 0.5e-5;
export const T_REF_COOLANT = 270; // °C

/** Core designs: the 1986 core and the post-1986 upgrade. */
export type CoreDesign = '1986' | 'upgrade';
export interface DesignParams {
  label: string;
  /**
   * Δk∞ for full voiding of the fuel channel coolant (void fraction 0 → 1) where
   * no rod absorber is present; absorber in a node weakens it (VOID_ABSORBER_DAMPING),
   * which is why a low ORM made the 1986 core's void effect so large.
   */
  voidCoeff: number;
  /** Graphite displacer length, m, and the water gap above it when the rod is withdrawn, m. */
  displacerLength: number;
  displacerGap: number;
  /** Rod speed on AZ-5, m/s. */
  scramSpeed: number;
  /**
   * Absorption of the water in a control rod channel (where neither absorber
   * nor displacer is), relative to ROD_WATER_SIGMA. The 1986 channels were
   * filled with cooling water; the upgrade cools them with a water film.
   */
  rodWater: number;
  /** Minimum ORM allowed by the operating rules, equivalent rods. */
  ormLimit: number;
}
export const DESIGNS: Record<CoreDesign, DesignParams> = {
  // 1.25 m of water above and below a 4.5 m displacer when withdrawn: inserting a
  // fully withdrawn rod first pushes the bottom water column out (the positive scram effect).
  '1986': { label: '1986 core', voidCoeff: 0.027, displacerLength: 4.5, displacerGap: 1.25, scramSpeed: 0.4, rodWater: 3, ormLimit: 15 },
  // Longer displacers with a short link fill the channel to the bottom (no lower water column), lower void
  // coefficient from extra absorbers and higher enrichment, faster scram.
  upgrade: { label: 'Upgraded core', voidCoeff: 0.005, displacerLength: 6.5, displacerGap: 0.5, scramSpeed: 0.58, rodWater: 1, ormLimit: 30 },
};

/** Fractional reduction of the void coefficient per unit of rod absorption (Σa) in a node. */
export const VOID_ABSORBER_DAMPING = 4;
/** Absorption added to its zone-node by one fully inserted absorber, divided by the zone's channels per rod. */
export const ROD_ABSORBER_SIGMA = 0.14;
/** USP (short absorber) rods are somewhat weaker. */
export const USP_ABSORBER_SIGMA = 0.11;
/** Absorption added by a water column in a rod channel (relative to graphite), same scaling. */
export const ROD_WATER_SIGMA = 0.05;
/** Absorber length, m (RR, AR, LAR, AZ) and USP absorber length, m. */
export const ABSORBER_LENGTH = 6.2;
export const USP_LENGTH = 3.5;
/** Manual and regulator rod drive speed, m/s. */
export const ROD_DRIVE_SPEED = 0.4;

/** Equilibrium xenon at 100 % power, as Σa added at the average node. */
export const XENON_SIGMA_EQ100 = 0.03;
/** Equilibrium samarium during operation, as Σa. */
export const SAMARIUM_SIGMA_EQ = 0.0065;

// ---------------------------------------------------------------- Fission products
export const GAMMA_I = 0.0639;
export const GAMMA_XE = 0.00237;
export const LAMBDA_I = 2.87e-5; // 1/s (6.7 h)
export const LAMBDA_XE = 2.09e-5; // 1/s (9.2 h)
/** Xe-135 burnout rate at 100 % average flux: σ_a φ, 1/s (a thermal-spectrum graphite core). */
export const XE_BURNOUT_100 = 7.0e-5;
export const GAMMA_PM = 0.0113;
export const LAMBDA_PM = 3.63e-6; // 1/s (53 h)
/** Sm-149 burnout rate at 100 % flux, 1/s. */
export const SM_BURNOUT_100 = 1.1e-6;
/** Used by the shared poisons module's point-reactivity helpers (the nodal model applies worths per node). */
export const XENON_EQ100_PCM = 2800;
export const SAMARIUM_EQ_PCM = 650;

// ---------------------------------------------------------------- Decay heat
/**
 * Exponential fit to Way–Wigner decay heat after about 1 year of operation
 * (within ±3 % from 1 s to 30 days). Amplitudes are fractions of the
 * pre-shutdown fission power.
 */
export const DECAY_HEAT_AMPLITUDE = [
  0.01095, 0.01814, 0.01218, 0.007911, 0.004835, 0.003278, 0.001738, 0.001533,
] as const;
export const DECAY_HEAT_LAMBDA = [1.0, 0.1, 0.01, 1e-3, 1e-4, 1e-5, 1e-6, 1e-7] as const;
/** Share of fission energy released later as decay heat (about 6 %). */
export const DECAY_HEAT_FRACTION = DECAY_HEAT_AMPLITUDE.reduce((a, b) => a + b, 0);

// ---------------------------------------------------------------- Fuel and graphite (per node)
/** Fuel average temperature rise over the coolant at relative node power 1 and 100 % power, K. */
export const FUEL_DT_RATED = 480;
/** Fuel thermal time constant, s. */
export const FUEL_TAU = 8;
/** Share of thermal power deposited straight into the coolant (gamma rays, neutron slowing-down): it follows power at once. */
export const DIRECT_COOLANT_HEAT = 0.03;
/** Peak-to-average ratio for an estimated fuel centreline temperature. */
export const FUEL_CENTRELINE_FACTOR = 1.6;
/** Graphite temperature rise over the coolant at relative node power 1 and 100 % power, K. */
export const GRAPHITE_DT_RATED = 260;
/** Graphite stack thermal time constant, s (about 1.3 h). */
export const GRAPHITE_TAU = 4700;

// ---------------------------------------------------------------- Channels
/** Nominal drum separator pressure, MPa (saturation about 285 °C). */
export const CHANNEL_PRESSURE = 6.9;
/** Boiling in the channels happens at drum pressure plus this static and friction head, MPa. */
export const CHANNEL_HEAD = 0.15;
/**
 * Feedwater temperature, °C. Channel inlet water is drum water (saturated at
 * power) mixed with feedwater in proportion to the steam flow, so the inlet
 * subcooling grows with power: about 14 K at full power, under 1 K at 5 %.
 */
export const FEED_TEMP = 165;
/** Total coolant flow at rated conditions, kg/s (about 38 500 t/h), half through each loop. */
export const RATED_FLOW = 10700;
export const HALF_RATED_FLOW = RATED_FLOW / 2;
/** Steam/liquid velocity ratio for the void fraction. */
export const VOID_SLIP = 1.5;
/**
 * Subcooled boiling: the departure quality (where bubbles start to survive in
 * subcooled water) is −SUBCOOLED_BOILING × node heat / rated node heat.
 */
export const SUBCOOLED_BOILING = 0.02;
/** Void and coolant temperature follow the channel heat balance with this lag, s. */
export const VOID_TAU = 1.0;

// ---------------------------------------------------------------- Circulation (per half of the core)
/** Main circulation pumps per half (normally three running, one standby). */
export const MCP_PER_HALF = 4;
/** Rated flow per pump, kg/s (three pumps carry a half's rated flow). */
export const MCP_RATED_FLOW = HALF_RATED_FLOW / 3;
/** Pump head at zero flow and at rated flow, full speed, MPa. */
export const MCP_SHUTOFF_HEAD = 2.6;
export const MCP_RATED_HEAD = 2.0;
/** Flow control valve (ZRK) pressure drop at rated pump flow, fully open, MPa; normal opening. */
export const ZRK_DROP_OPEN = 0.05;
export const ZRK_NORMAL = 0.8;
/** Electrical power per pump at rated speed and flow, MW (ends up as heat in the coolant). */
export const MCP_POWER_MW = 5.5;
/** Pump spin-up and coastdown time constants, s. */
export const MCP_SPINUP_TAU = 5;
export const MCP_COASTDOWN_TAU = 30;
/** Loop flow follows the pump/loop balance with this lag, s (fluid inertia). */
export const LOOP_FLOW_TAU = 2;
/** Two-phase friction: loop resistance grows by this factor per unit outlet quality. */
export const TWO_PHASE_MULTIPLIER = 8;
/** Height of the two-phase riser column driving natural circulation, m. */
export const RISER_HEIGHT = 25;
/** Resistance of the natural-circulation path through stopped pumps, × the loop resistance. */
export const STOPPED_PATH_FACTOR = 3;
/** Pump suction: required subcooling at rated pump flow (grows with flow²), K. */
export const MCP_NPSH_SUBCOOLING = 2;
/** Static head at the pump suction above drum pressure, MPa. */
export const SUCTION_HEAD = 0.3;

/** Drum separators (two per half, lumped), two-phase risers and channels, and liquid-filled downcomers/headers, m³ per half. */
export const DRUM_VOLUME = 250;
export const RISER_VOLUME = 40;
export const DOWNCOMER_VOLUME = 150;
/** Normal drum level, % of the drum volume. */
export const DRUM_LEVEL_NORMAL = 50;

/** Cooldown (purification and shutdown cooling) circuit: heat removed per K above 40 °C, MW/K, and capacity, MW. */
export const COOLDOWN_GAIN = 2.4;
export const COOLDOWN_MAX_MW = 60;
export const COOLDOWN_BASE_TEMP = 40;

// ---------------------------------------------------------------- Steam
/** Steam line coefficient: flow per drum half = K·√(ρg·Δp), kg/s per √(kg/m³·MPa). */
export const STEAM_LINE_K = 245;
/** Turbine-generators: rated steam flow and output each, throttle reference pressure. */
export const TG_COUNT = 2;
export const TG_RATED_FLOW = 805;
export const TG_RATED_MWE = 500;
export const TG_VALVE_CAPACITY = 1.1 * TG_RATED_FLOW;
export const TG_REF_PRESSURE = 6.6; // MPa at the turbine stop valves
/** Effective enthalpy drop to electrical output at the reference pressure, kJ/kg (so 805 kg/s → about 500 MWe). */
export const TG_DH_EFF = 627;
export const TG_RATED_RPM = 3000;
export const TG_OVERSPEED_RPM = 3300;
export const TG_INERTIA_H = 4;
export const TG_MVA = 588;
export const TG_LOSS_MW = 5;
export const TG_ACCEL_RPM_PER_MIN = 500;
export const TG_SYNC_WINDOW_RPM = 6;
export const TG_SYNC_MIN_LOAD = 20;
/** BRU-K (steam dump to the condenser) and BRU-A (to atmosphere) capacities at the reference pressure, kg/s. */
export const BRUK_CAPACITY = 1000;
export const BRUA_CAPACITY = 160;
/** BRU-A opens above this drum pressure, over this band, MPa. */
export const BRUA_SETPOINT = 7.6;
export const BRUA_BAND = 0.3;
/** Main safety valves (GPK): open above this drum pressure; capacity at that pressure, kg/s. */
export const SAFETY_VALVE_SETPOINT = 8.2;
export const SAFETY_VALVE_RESEAT = 7.8;
export const SAFETY_VALVE_CAPACITY = 1600;
/** BRU-K backs up the turbines above this margin over the pressure setpoint, MPa. */
export const BRUK_BACKUP_MARGIN = 0.25;

// ---------------------------------------------------------------- Feedwater
/** Feedwater regulating valve capacity per half with the main feed pumps, kg/s. */
export const FW_VALVE_CAPACITY = 1100;
/** Emergency feed pumps: capacity per half, kg/s. */
export const EFW_CAPACITY = 100;
/** Feedwater level control gains: kg/s per % level error, integral time, s. */
export const FW_KP = 25;
export const FW_TI = 120;
/** Emergency feed starts automatically below this drum level, %. */
export const EFW_AUTO_LEVEL = 30;

// ---------------------------------------------------------------- Control and protection (R4)
/** Individually selected rods driven together at most. */
export const MAX_SELECTED_RODS = 4;
/** Power regulator: error (fraction of rated) for full rod speed, deadband, rate (derivative) time, s. */
export const REG_FULL_SPEED_ERROR = 0.04;
export const REG_DEADBAND = 0.002;
export const REG_RATE_TIME = 30;
/** AZ-5 set points. */
export const AZ5_POWER = 1.1;
export const AZ5_PERIOD = 20;
export const AZ5_DRUM_LEVEL_LOW = 20;
export const AZ5_DRUM_LEVEL_HIGH = 80;
export const AZ5_DRUM_PRESSURE = 7.7;
/** Rod withdrawal is blocked while the period is shorter than this, s. */
export const WITHDRAW_BLOCK_PERIOD = 30;
/** Power reduction (stepback) targets: one turbine lost, one circulation pump lost (fraction of rated). */
export const STEPBACK_TURBINE = 0.5;
export const STEPBACK_PUMP = 0.6;
/** SKALA recalculates ORM this often, and a requested calculation takes this long, s. */
export const SKALA_PERIOD = 300;
export const SKALA_REQUEST_TIME = 120;
/** ECCS: injection per loop (kg/s) at this temperature (°C); actuates below this drum level (%) and pressure (MPa). */
export const ECCS_FLOW = 150;
export const ECCS_TEMP = 40;
export const ECCS_LEVEL = 10;
export const ECCS_PRESSURE = 6;
