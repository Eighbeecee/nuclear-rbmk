/**
 * Theme-agnostic screen descriptions. A screen is a grid of panels; a panel
 * holds widgets bound to tags (indications) or inputs (controls). Labels, units
 * and ranges default to the tag/input metadata, so descriptions stay short.
 * The modern renderer (M5) and the retro renderer (M8) both read these.
 */

export interface Pen {
  tag: string;
  /** Override the legend label. */
  label?: string;
  /** Plot value × scale (e.g. MWe ÷ 10 to share a % axis). */
  scale?: number;
}

export type Widget =
  /** Numeric/text readout. `warn`/`alarm` ranges colour the value when outside [lo, hi]. */
  | { kind: 'value'; tag: string; label?: string; warn?: [number, number]; alarm?: [number, number]; big?: boolean }
  /** Horizontal bar against the tag range, with optional reference marks. */
  | { kind: 'bar'; tag: string; label?: string; min?: number; max?: number; marks?: { tag?: string; input?: string; value?: number; label: string }[]; log?: boolean }
  /** Boolean lamp. `bad` lamps light amber/red when on (e.g. "PORV open"). */
  | { kind: 'lamp'; tag: string; label?: string; on?: string; off?: string; bad?: boolean; invert?: boolean }
  | { kind: 'switch'; input: string; label?: string }
  | { kind: 'select'; input: string; label?: string }
  | { kind: 'slider'; input: string; label?: string; readback?: string }
  /** Push button. Momentary inputs are held while pressed. */
  | { kind: 'button'; input: string; label?: string; style?: 'danger' | 'primary' | 'normal' }
  | { kind: 'trend'; title: string; pens: Pen[]; unit?: string; min?: number; max?: number; log?: boolean; height?: number }
  /** Composite widgets with bespoke rendering. */
  | { kind: 'rodMap' }
  | { kind: 'selectedRods' }
  | { kind: 'axialShape' }
  | { kind: 'zoneMap' }
  /** Every rod's position on a small dial, in its lattice place. */
  | { kind: 'rodDials' }
  | { kind: 'mimic' }
  | { kind: 'scenario' }
  | { kind: 'scenarioList' }
  | { kind: 'faults' }
  | { kind: 'gridSession' }
  | { kind: 'gridForecast' }
  | { kind: 'gridScore' }
  | { kind: 'tutorials' }
  | { kind: 'note'; text: string };

export interface Panel {
  title: string;
  widgets: Widget[];
  /** Grid column span (1–3) on wide screens. */
  span?: number;
}

export interface Screen {
  id: string;
  title: string;
  /** Keyboard shortcut (shown in the tab). */
  key?: string;
  panels: Panel[];
}
