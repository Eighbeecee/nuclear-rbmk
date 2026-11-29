import { describe, expect, it } from 'vitest';
import { ALERT_REPEAT_S, CueLogic, RINGBACK_REPEAT_S, type SoundInputs } from '../src/ui/sounds/cues';

const quiet: SoundInputs = { alerts: 0, ringbacks: 0, tripped: false, si: false, warnings: [] };
const at = (over: Partial<SoundInputs>): SoundInputs => ({ ...quiet, ...over });

describe('alarm sound cues', () => {
  it('chimes on a new alarm and repeats until acknowledged', () => {
    const c = new CueLogic();
    expect(c.update(quiet, 0)).toEqual([]);
    expect(c.update(at({ alerts: 1 }), 1)).toEqual(['alert']);
    expect(c.update(at({ alerts: 1 }), 2)).toEqual([]);
    expect(c.update(at({ alerts: 1 }), 1 + ALERT_REPEAT_S)).toEqual(['alert']);
    // A second window restarts the chime at once.
    expect(c.update(at({ alerts: 2 }), 1.2 + ALERT_REPEAT_S)).toEqual(['alert']);
    // Acknowledged: silence.
    expect(c.update(quiet, 10)).toEqual([]);
    expect(c.update(quiet, 20)).toEqual([]);
  });

  it('sounds ringback softly, and only while nothing is alerting', () => {
    const c = new CueLogic();
    c.update(quiet, 0);
    expect(c.update(at({ ringbacks: 1 }), 1)).toEqual(['ringback']);
    expect(c.update(at({ ringbacks: 1 }), 2)).toEqual([]);
    expect(c.update(at({ ringbacks: 1 }), 1 + RINGBACK_REPEAT_S)).toEqual(['ringback']);
    expect(c.update(at({ ringbacks: 2, alerts: 1 }), 8)).toEqual(['alert']);
  });

  it('plays the trip klaxon and SI whoop once, on the transition', () => {
    const c = new CueLogic();
    c.update(quiet, 0);
    expect(c.update(at({ tripped: true, alerts: 3 }), 1)).toEqual(['trip', 'alert']);
    expect(c.update(at({ tripped: true, alerts: 3 }), 1.5)).toEqual([]);
    expect(c.update(at({ tripped: true, si: true, alerts: 3 }), 2)).toEqual(['si']);
    expect(c.update(at({ tripped: true, si: true }), 3)).toEqual([]);
  });

  it('pips once for each new urgent advisor hint', () => {
    const c = new CueLogic();
    c.update(quiet, 0);
    expect(c.update(at({ warnings: ['sur'] }), 1)).toEqual(['warning']);
    expect(c.update(at({ warnings: ['sur'] }), 5)).toEqual([]);
    expect(c.update(at({ warnings: ['sur', 'sg-level'] }), 6)).toEqual(['warning']);
    expect(c.update(at({ warnings: ['sg-level'] }), 7)).toEqual([]);
  });

  it('does not replay old events when a window opens onto a tripped plant', () => {
    const c = new CueLogic();
    expect(c.update(at({ tripped: true, si: true, warnings: ['sur'] }), 0)).toEqual([]);
    const d = new CueLogic();
    expect(d.update(at({ tripped: true, alerts: 2 }), 0)).toEqual(['alert']);
  });
});
