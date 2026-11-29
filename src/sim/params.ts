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
export const AXIAL_NODES = 16;
export const ZONES = 12;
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
  /** Minimum ORM allowed by the operating rules, equivalent rods. */
  ormLimit: number;
}
export const DESIGNS: Record<CoreDesign, DesignParams> = {
  // 1.25 m of water above and below a 4.5 m displacer when withdrawn: inserting a
  // fully withdrawn rod first pushes the bottom water column out (the positive scram effect).
  '1986': { label: '1986 core', voidCoeff: 0.027, displacerLength: 4.5, displacerGap: 1.25, scramSpeed: 0.4, ormLimit: 15 },
  // Longer displacers with a short link fill the channel to the bottom (no lower water column), lower void
  // coefficient from extra absorbers and higher enrichment, faster scram.
  upgrade: { label: 'Upgraded core', voidCoeff: 0.005, displacerLength: 6.5, displacerGap: 0.5, scramSpeed: 0.58, ormLimit: 30 },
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
/** Peak-to-average ratio for an estimated fuel centreline temperature. */
export const FUEL_CENTRELINE_FACTOR = 1.6;
/** Graphite temperature rise over the coolant at relative node power 1 and 100 % power, K. */
export const GRAPHITE_DT_RATED = 260;
/** Graphite stack thermal time constant, s (about 1.3 h). */
export const GRAPHITE_TAU = 4700;

// ---------------------------------------------------------------- Coolant (R1 boundary model, replaced in R2)
/** Channel pressure, MPa. */
export const CHANNEL_PRESSURE = 7.0;
/**
 * Feedwater temperature, °C. Channel inlet water is drum water (saturated at
 * power) mixed with feedwater in proportion to the steam flow, so the inlet
 * subcooling grows with power: about 14 K at full power, under 1 K at 5 %.
 */
export const FEED_TEMP = 165;
/** Total coolant flow at rated conditions, kg/s (about 38 500 t/h). */
export const RATED_FLOW = 10700;
/** Steam/liquid velocity ratio for the void fraction. */
export const VOID_SLIP = 1.5;
/** Void and coolant temperature follow the channel heat balance with this lag, s. */
export const VOID_TAU = 1.0;
