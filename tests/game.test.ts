import { describe, expect, it } from 'vitest';
import type { SimEvent, StepContext, TagValues } from '../src/engine/types';
import { gameCommand, gameExtras, newGameState, readGame, stepGame } from '../src/sim/game/game';
import { dispatchAt, score } from '../src/sim/game/grid';
import type { GameDefs, GameState } from '../src/sim/game/types';

/** A toy plant: one level that rises with a valve, and a trip flag. */
interface Toy {
  level: number;
  mwe: number;
  tripped: boolean;
  game: GameState;
}

const defs: GameDefs<Toy> = {
  game: (s) => s.game,
  read: (s, out) => {
    out['LEVEL'] = s.level;
    out['TRIPPED'] = s.tripped;
  },
  init: () => ({ state: { level: 0, mwe: 500, tripped: false, game: newGameState() }, inputs: {} }),
  tripped: (s) => s.tripped,
  scenarios: [
    {
      id: 'fill',
      title: 'Fill the tank',
      category: 'Operations',
      difficulty: 1,
      ic: 'power-100',
      summary: '',
      briefing: [],
      setup: (s) => (s.level = 10),
      events: [{ at: 5, fault: 'LEAK' }],
      objectives: [{ label: 'Level above 50', check: (t) => Number(t['LEVEL']) > 50, hold: 3 }],
      failures: [{ label: 'Trip', check: (t) => Boolean(t['TRIPPED']) }],
      timeLimit: 120,
    },
  ],
  tutorials: [
    {
      id: 'tut',
      title: 'Tutorial',
      summary: '',
      ic: 'power-100',
      minutes: '1',
      steps: [
        { title: 'Read this', text: '' },
        { title: 'Raise the level', text: '', check: (t) => Number(t['LEVEL']) > 20 },
        { title: 'Done', text: '' },
      ],
      warnings: [{ text: 'Level high', check: (t) => Number(t['LEVEL']) > 80 }],
    },
  ],
  advisor: [{ id: 'high', severity: 'warn', screen: 'x', delay: 10, check: (t) => Number(t['LEVEL']) > 90 && 'Level very high' }],
  faults: [{ id: 'LEAK', label: 'Tank leak', group: 'Tank', description: '' }],
  grid: {
    profiles: [{ id: 'flat', title: 'Flat', summary: '', duration: 3600, noise: 0, day: [[0, 0.5, 100], [24, 0.5, 100]] }],
    ratedMWe: 1000,
    maxTarget: 980,
    starts: [{ ic: 'power-100', label: 'At power', grace: 0 }],
    score: { tolerance: 20, imbalanceFactor: 1.5, tripCost: 1000, emergencyCost: 5000, violationCostPerSecond: 1, randomFaults: 0.5, autoDispatch: -0.2 },
    multipliers: [{ id: 'hard', label: 'hard mode', value: 0.3, active: () => true }],
    emergencyLabel: 'ECCS',
    randomFaults: [],
    faultMeanInterval: 3600,
    plant: { mwe: (s) => s.mwe, emergency: () => false, violations: () => [] },
  },
};

function harness() {
  const events: SimEvent[] = [];
  let s = defs.init('power-100').state;
  let t = 0;
  const ctx = (): StepContext => ({ simTime: t, emit: (e) => events.push(e) });
  const cmd = (name: string, args?: unknown) => {
    const r = gameCommand(defs, s, name, args, ctx());
    if (r.result?.restart) s = r.result.restart.state;
    return r;
  };
  const run = (seconds: number, each?: (s: Toy) => void) => {
    for (let i = 0; i < seconds * 10; i++) {
      each?.(s);
      stepGame(defs, s, {}, 0.1, ctx());
      t += 0.1;
    }
  };
  const tags = () => {
    const out: TagValues = {};
    readGame(defs, s, out);
    return out;
  };
  return { s: () => s, cmd, run, tags, events };
}

describe('game layer', () => {
  it('runs a scenario: setup, unannounced faults, held objectives, pass', () => {
    const h = harness();
    expect(h.cmd('scenario.start', { id: 'fill' }).handled).toBe(true);
    expect(h.s().level).toBe(10);
    h.run(6);
    expect(h.s().game.faults['LEAK']).toBe(true);
    h.run(15, (s) => (s.level += 0.5));
    const st = JSON.parse(String(h.tags()['SCN.STATE']));
    expect(st.status).toBe('passed');
    expect(st.faults).toEqual(['Tank leak at 5 s']);
  });

  it('fails a scenario on its failure condition', () => {
    const h = harness();
    h.cmd('scenario.start', { id: 'fill' });
    h.run(2, (s) => (s.tripped = true));
    expect(JSON.parse(String(h.tags()['SCN.STATE'])).status).toBe('failed');
  });

  it('steps through a tutorial and stops it on a trip', () => {
    const h = harness();
    h.cmd('tutorial.start', { id: 'tut' });
    h.cmd('tutorial.next');
    h.run(3, (s) => (s.level = 30));
    expect(JSON.parse(String(h.tags()['TUT.STATE'])).index).toBe(2);
    h.run(2, (s) => (s.tripped = true));
    expect(JSON.parse(String(h.tags()['TUT.STATE'])).status).toBe('failed');
  });

  it('shows advisor hints only after their delay, and not during tutorials', () => {
    const h = harness();
    h.s().level = 95;
    h.run(5);
    expect(JSON.parse(String(h.tags()['ADVISOR.HINTS']))).toEqual([]);
    h.run(7);
    expect(JSON.parse(String(h.tags()['ADVISOR.HINTS']))[0].id).toBe('high');
    h.cmd('tutorial.start', { id: 'tut' });
    h.s().level = 95;
    h.run(15);
    expect(JSON.parse(String(h.tags()['ADVISOR.HINTS']))).toEqual([]);
  });

  it('scores a grid session: revenue, imbalance, trips and the multiplier', () => {
    const h = harness();
    h.cmd('grid.start', { profile: 'flat', start: 'power-100', seed: 1 });
    expect(dispatchAt(defs.grid, h.s().game.grid!, 0).target).toBe(500);
    h.run(600);
    const g = h.s().game.grid!;
    // Prices carry ±8 % block noise around $100/MWh.
    expect(g.money['revenue']! / (500 * 100 * (600 / 3600))).toBeGreaterThan(0.92);
    expect(g.money['revenue']! / (500 * 100 * (600 / 3600))).toBeLessThan(1.08);
    expect(g.money['imbalance']).toBe(0);
    h.run(60, (s) => (s.tripped = true));
    expect(g.tripCount).toBe(1);
    expect(g.money['trips']).toBe(1000);
    expect(score(g)).toBeCloseTo((g.money['revenue']! - 1000) * 1.3, 0);
    expect(Number(h.tags()['GRID.MULTIPLIER'])).toBeCloseTo(1.3, 5);
  });

  it('publishes UI metadata and handles fault commands', () => {
    const h = harness();
    const ex = gameExtras(defs) as { gridScoring: { text: string; costs: { key: string }[] } };
    expect(ex.gridScoring.text).toContain('+0.3 hard mode');
    expect(ex.gridScoring.costs.map((c) => c.key)).toContain('emergency');
    h.cmd('fault.set', { id: 'LEAK', active: true });
    expect(h.tags()['FAULT.LEAK']).toBe(true);
    h.cmd('fault.clearAll');
    expect(h.tags()['FAULT.LEAK']).toBe(false);
    expect(h.cmd('plant.other').handled).toBe(false);
  });
});
