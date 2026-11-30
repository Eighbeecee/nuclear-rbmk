/** Ties the game layer together for a plant model: step, tags, commands and UI metadata. */
import type { CommandResult, InputDef, InputValues, StepContext, TagDef, TagValues } from '../../engine/types';
import { newAdvisor, stepAdvisor } from './advisor';
import { costLines, gridSummary, gridTags, newGridRun, stepGrid } from './grid';
import { newScenarioRun, scenarioSummary, stepScenario } from './scenario';
import { newTutorialRun, stepTutorial, tutorialNavigate, tutorialSummary } from './tutorial';
import type { GameDefs, GameState } from './types';

export const newGameState = (): GameState => ({ scenario: null, tutorial: null, grid: null, advisor: newAdvisor(), faults: {} });

/** Call once per plant step, after the physics. */
export function stepGame<S>(defs: GameDefs<S>, s: S, inputs: Readonly<InputValues>, dt: number, ctx: StepContext): void {
  stepScenario(defs, s, dt, ctx);
  stepGrid(defs, s, inputs, dt, ctx);
  stepTutorial(defs, s, dt, ctx);
  stepAdvisor(defs, s, dt);
}

/** Tags every game-enabled plant publishes. */
export function gameTagDefs<S>(defs: GameDefs<S>): TagDef[] {
  const g = defs.grid;
  return [
    { id: 'SCN.STATE', label: 'Scenario progress (JSON)', group: 'Scenario' },
    { id: 'GRID.STATE', label: 'Grid session (JSON)', group: 'Grid' },
    { id: 'TUT.STATE', label: 'Tutorial progress (JSON)', group: 'Tutorial' },
    { id: 'ADVISOR.HINTS', label: 'Advisor hints (JSON)', group: 'Tutorial' },
    { id: 'GRID.TARGET', label: 'Dispatch target', group: 'Grid', unit: 'MWe', precision: 0, min: 0, max: g.ratedMWe * 1.05 },
    { id: 'GRID.PRICE', label: 'Electricity price', group: 'Grid', unit: '$/MWh', precision: 0, min: 0, max: 200 },
    { id: 'GRID.DEVIATION', label: 'Deviation from dispatch', group: 'Grid', unit: 'MWe', precision: 0, min: -300, max: 300 },
    { id: 'GRID.NEXT.TARGET', label: 'Next dispatch target', group: 'Grid', unit: 'MWe', precision: 0, min: 0, max: g.ratedMWe * 1.05 },
    { id: 'GRID.NEXT.IN', label: 'Next dispatch change in', group: 'Grid', unit: 's', precision: 0 },
    { id: 'GRID.PROFIT', label: 'Profit so far', group: 'Grid', unit: '$', precision: 0 },
    { id: 'GRID.SCORE', label: 'Score so far', group: 'Grid', unit: '$', precision: 0 },
    { id: 'GRID.MULTIPLIER', label: 'Difficulty multiplier', group: 'Grid', precision: 2 },
    ...defs.faults.map((f) => ({ id: `FAULT.${f.id}`, label: `Fault: ${f.label}`, group: 'Faults' })),
  ];
}

/** Inputs every game-enabled plant offers. */
export const GAME_INPUTS: InputDef[] = [{ id: 'GRID.AUTO_DISPATCH', label: 'Follow grid dispatch automatically', group: 'Grid', kind: 'switch', default: false }];

export function readGame<S>(defs: GameDefs<S>, s: S, out: TagValues): void {
  const g = defs.game(s);
  out['SCN.STATE'] = scenarioSummary(defs, s);
  out['GRID.STATE'] = gridSummary(defs, s);
  out['TUT.STATE'] = tutorialSummary(defs, s);
  out['ADVISOR.HINTS'] = JSON.stringify(g.advisor.active);
  gridTags(defs, s, out);
  for (const f of defs.faults) out[`FAULT.${f.id}`] = Boolean(g.faults[f.id]);
}

/** Static metadata for the UI (model extras). */
export function gameExtras<S>(defs: GameDefs<S>): Record<string, unknown> {
  const g = defs.grid;
  const terms = [...g.multipliers.map((m) => ({ label: m.label, value: m.value })), { label: 'with random faults', value: g.score.randomFaults }, { label: 'with auto-dispatch', value: g.score.autoDispatch }];
  return {
    faults: defs.faults.map(({ id, label, group, description }) => ({ id, label, group, description })),
    gridProfiles: g.profiles.map(({ id, title, summary, duration }) => ({ id, title, summary, duration })),
    gridStarts: g.starts.map(({ ic, label }) => ({ ic, label })),
    gridScoring: {
      text: `Score = profit × difficulty multiplier. Base 1.0; ${terms.map((t) => `${t.value >= 0 ? '+' : ''}${t.value} ${t.label}`).join(', ')}. Manual terms are time-weighted.`,
      costs: costLines(g).map(({ key, label }) => ({ key, label })),
      emergencyLabel: g.emergencyLabel,
    },
    tutorials: defs.tutorials.map((t) => ({ id: t.id, title: t.title, summary: t.summary, ic: t.ic, minutes: t.minutes, steps: t.steps.length })),
    scenarios: defs.scenarios.map((d) => ({
      id: d.id,
      title: d.title,
      category: d.category,
      difficulty: d.difficulty,
      ic: d.ic,
      summary: d.summary,
      briefing: d.briefing,
      objectives: d.objectives.map((o) => o.label),
      timeLimit: d.timeLimit ?? null,
      debrief: d.debrief ?? [],
    })),
  };
}

/**
 * Game commands. Returns `undefined` for names it does not handle, so the plant can handle its own.
 * - `scenario.start` { id } / `scenario.stop`
 * - `fault.set` { id, active } / `fault.clearAll`
 * - `grid.start` { profile, start, randomFaults, seed } / `grid.stop`
 * - `tutorial.start` { id } / `tutorial.next` / `tutorial.back` / `tutorial.stop`
 */
export function gameCommand<S>(defs: GameDefs<S>, s: S, name: string, args: unknown, ctx: StepContext): { handled: boolean; result?: CommandResult<S> } {
  const a = (args ?? {}) as { id?: string; active?: boolean };
  const g = defs.game(s);
  const say = (text: string) => ctx.emit({ kind: 'message', text });
  switch (name) {
    case 'scenario.start': {
      const def = defs.scenarios.find((d) => d.id === a.id);
      if (!def) throw new Error(`Unknown scenario: ${a.id}`);
      const { state, inputs } = defs.init(def.ic);
      def.setup?.(state, inputs);
      defs.game(state).scenario = newScenarioRun(defs, def.id);
      say(`Scenario started: ${def.title}`);
      return { handled: true, result: { restart: { state, inputs, initialCondition: def.ic } } };
    }
    case 'scenario.stop':
      if (g.scenario) say('Scenario abandoned');
      g.scenario = null;
      return { handled: true };
    case 'fault.set': {
      const def = defs.faults.find((f) => f.id === a.id);
      if (!def) throw new Error(`Unknown fault: ${a.id}`);
      if (def.oneShot) {
        defs.oneShotFault?.(s, def.id, say);
        return { handled: true };
      }
      const on = Boolean(a.active);
      if (Boolean(g.faults[def.id]) !== on) {
        g.faults[def.id] = on;
        say(`${on ? 'Fault injected' : 'Fault cleared'}: ${def.label}`);
      }
      return { handled: true };
    }
    case 'fault.clearAll':
      for (const k of Object.keys(g.faults)) g.faults[k] = false;
      say('All faults cleared');
      return { handled: true };
    case 'grid.start': {
      const o = (args ?? {}) as { profile?: string; start?: string; randomFaults?: boolean; seed?: number };
      const start = defs.grid.starts.find((x) => x.ic === o.start)?.ic ?? defs.grid.starts[0]!.ic;
      const { state, inputs } = defs.init(start);
      const run = newGridRun(defs.grid, o.profile ?? defs.grid.profiles[0]!.id, start, Boolean(o.randomFaults), o.seed ?? 12345);
      defs.game(state).grid = run;
      const p = defs.grid.profiles.find((x) => x.id === run.profile)!;
      say(`Grid session started: ${p.title}${o.randomFaults ? ' with random faults' : ''}`);
      return { handled: true, result: { restart: { state, inputs, initialCondition: start } } };
    }
    case 'grid.stop':
      if (g.grid) say('Grid session ended');
      g.grid = null;
      return { handled: true };
    case 'tutorial.start': {
      const def = defs.tutorials.find((t) => t.id === a.id);
      if (!def) throw new Error(`Unknown tutorial: ${a.id}`);
      const { state, inputs } = defs.init(def.ic);
      def.setup?.(state);
      defs.game(state).tutorial = newTutorialRun(defs, def.id);
      say(`Tutorial started: ${def.title}`);
      return { handled: true, result: { restart: { state, inputs, initialCondition: def.ic } } };
    }
    case 'tutorial.next':
      tutorialNavigate(defs, s, 1);
      return { handled: true };
    case 'tutorial.back':
      tutorialNavigate(defs, s, -1);
      return { handled: true };
    case 'tutorial.stop':
      if (g.tutorial) say('Tutorial closed');
      g.tutorial = null;
      return { handled: true };
    default:
      return { handled: false };
  }
}
