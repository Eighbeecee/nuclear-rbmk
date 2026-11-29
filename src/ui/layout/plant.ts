/**
 * Plant-specific parts of the app shell: the header readings, the trip and
 * emergency status, and the plant's keyboard shortcuts. Everything else in the
 * shell is plant-agnostic. Inputs or tags a plant does not have are skipped.
 */
export interface PlantUi {
  brand: string;
  subtitle: string;
  /** Header readings. */
  chips: { label: string; tag: string; precision?: number }[];
  /** Reactor tripped (boolean tag), with an optional cause tag. */
  trip: { tag: string; causeTag?: string; label: string };
  /** Emergency system actuated (boolean tag), e.g. ECCS. */
  emergency?: { tag: string; label: string };
  /** Keys held to drive momentary inputs (lower-case key → input id). */
  holdKeys: Record<string, string>;
  /** Keys that nudge an analog input: `down` keys subtract, `up` keys add; Shift uses `big`. */
  nudges: { down: string[]; up: string[]; input: string; step: number; big: number }[];
  /** Shift+X: manual trip input. */
  tripInput?: string;
  /** Input the turbine load follows when grid auto-dispatch is on. */
  loadInput?: string;
  /** Plant shortcuts listed in the help overlay. */
  shortcuts: { group: string; keys: string; action: string }[];
}

export const PLANT_UI: PlantUi = {
  brand: 'UNIT 2',
  subtitle: 'RBMK simulator',
  chips: [
    { label: 'Power', tag: 'NI.POWER.PCT', precision: 1 },
    { label: 'Period', tag: 'NI.PERIOD.S', precision: 0 },
    { label: 'ORM', tag: 'ROD.ORM', precision: 1 },
  ],
  trip: { tag: 'AZ5.ACTIVE', causeTag: 'AZ5.CAUSE', label: 'AZ-5' },
  holdKeys: { w: 'ROD.OUT', s: 'ROD.IN' },
  nudges: [],
  tripInput: 'AZ5.MANUAL',
  shortcuts: [
    { group: 'Reactor', keys: 'W (hold)', action: 'Withdraw the selected rods' },
    { group: 'Reactor', keys: 'S (hold)', action: 'Insert the selected rods' },
    { group: 'Reactor', keys: 'Shift + X', action: 'AZ-5: emergency shutdown' },
  ],
};
