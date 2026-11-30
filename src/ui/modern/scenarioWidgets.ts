/** Scenario and fault widgets: current scenario progress, the scenario library, fault injection. */
import { INITIAL_CONDITION_LABELS, type InitialCondition } from '../../engine/types';
import type { UiContext } from '../context';
import { h } from '../dom';
import { formatSimTime } from '../format';
import type { Rendered } from './widgets';

interface ScenarioInfo {
  id: string;
  title: string;
  category: string;
  difficulty: number;
  ic: InitialCondition;
  summary: string;
  briefing: string[];
  objectives: string[];
  timeLimit: number | null;
  debrief?: string[];
}
interface FaultInfo {
  id: string;
  label: string;
  group: string;
  description: string;
}
interface Catalog {
  scenarios: ScenarioInfo[];
  faults: FaultInfo[];
}
interface ScenarioState {
  id: string;
  title: string;
  status: 'running' | 'passed' | 'failed';
  message: string;
  timeLimit: number | null;
  sequential: boolean;
  objectives: { label: string; done: boolean; held: number; hold: number }[];
  faults: string[];
}

export function catalog(ctx: UiContext): Catalog {
  return (ctx.meta.extras as Catalog | undefined) ?? { scenarios: [], faults: [] };
}

export function scenarioState(ctx: UiContext): ScenarioState | null {
  const raw = ctx.value('SCN.STATE');
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return JSON.parse(raw) as ScenarioState;
  } catch {
    return null;
  }
}

const stars = (n: number) => '●'.repeat(n) + '○'.repeat(3 - n);

export function startScenario(ctx: UiContext, s: ScenarioInfo): void {
  if (confirm(`Start "${s.title}"? The plant restarts at ${INITIAL_CONDITION_LABELS[s.ic].toLowerCase()} and the current session is lost.`)) {
    ctx.client.command('scenario.start', { id: s.id });
    ctx.show('scenarios');
  }
}

// ---------------------------------------------------------------- Current scenario

export function scenarioWidget(ctx: UiContext): Rendered {
  const empty = h('p', { className: 'w-note' }, 'No scenario running: this is the sandbox. Pick one from the library, or inject faults yourself.');
  const title = h('div', { className: 'scn-title' });
  const badge = h('span', { className: 'scn-badge' });
  const clock = h('div', { className: 'scn-clock' });
  const list = h('ol', { className: 'scn-objectives' });
  const result = h('div', { className: 'scn-result' });
  const briefing = h('details', { className: 'scn-briefing' }, h('summary', {}, 'Briefing'));
  const briefBody = h('div');
  briefing.append(briefBody);
  const restart = h('button', { type: 'button', className: 'w-btn primary' }, 'Restart scenario');
  const abandon = h('button', { type: 'button', className: 'w-btn' }, 'Leave scenario');
  abandon.onclick = () => ctx.client.command('scenario.stop');
  const active = h('div', { className: 'scn-active' }, h('div', { className: 'scn-head' }, title, badge), clock, briefing, list, result, h('div', { className: 'scn-actions' }, restart, abandon));
  const el = h('div', { className: 'w-scenario' }, empty, active);
  let shownId = '';
  let resultKey = '';
  return {
    el,
    update() {
      const st = scenarioState(ctx);
      empty.hidden = Boolean(st);
      active.hidden = !st;
      if (!st) return;
      const info = catalog(ctx).scenarios.find((s) => s.id === st.id);
      if (st.id !== shownId && info) {
        shownId = st.id;
        briefBody.replaceChildren(...info.briefing.map((p) => h('p', {}, p)));
        restart.onclick = () => startScenario(ctx, info);
      }
      title.textContent = st.title;
      badge.textContent = st.status === 'running' ? 'In progress' : st.status === 'passed' ? 'Passed' : 'Failed';
      badge.className = `scn-badge ${st.status}`;
      const t = ctx.frame().simTime;
      clock.textContent = st.timeLimit ? `Elapsed ${formatSimTime(t)} · limit ${formatSimTime(st.timeLimit)}` : `Elapsed ${formatSimTime(t)}`;
      let blocked = false;
      list.replaceChildren(
        ...st.objectives.map((o) => {
          const waiting = st.sequential && blocked;
          if (!o.done) blocked = true;
          const progress = !o.done && o.hold > 0 && o.held > 0 ? ` (${Math.min(o.held, o.hold)} / ${o.hold} s)` : '';
          return h('li', { className: o.done ? 'done' : waiting ? 'waiting' : '' }, h('span', { className: 'scn-check' }, o.done ? '✓' : waiting ? '·' : '○'), `${o.label}${progress}`);
        }),
      );
      result.hidden = st.status === 'running';
      const key = `${st.id}|${st.status}|${st.message}`;
      if (st.status !== 'running' && key !== resultKey) {
        resultKey = key;
        result.className = `scn-result ${st.status}`;
        const debrief = info?.debrief ?? [];
        result.replaceChildren(
          h('strong', {}, st.status === 'passed' ? 'Scenario complete.' : `Failed: ${st.message}`),
          st.faults.length ? h('div', {}, `What happened: ${st.faults.join('; ')}.`) : '',
          debrief.length ? h('details', { className: 'scn-debrief', open: true }, h('summary', {}, 'Debrief'), ...debrief.map((p) => h('p', {}, p))) : '',
        );
      }
    },
  };
}

// ---------------------------------------------------------------- Library

export function scenarioListWidget(ctx: UiContext): Rendered {
  const cat = catalog(ctx);
  const groups = new Map<string, ScenarioInfo[]>();
  for (const s of cat.scenarios) {
    if (!groups.has(s.category)) groups.set(s.category, []);
    groups.get(s.category)!.push(s);
  }
  const el = h('div', { className: 'w-scnlist' });
  for (const [g, list] of groups) {
    el.append(h('h3', { className: 'scn-group' }, g));
    const grid = h('div', { className: 'scn-grid' });
    for (const s of list) {
      const start = h('button', { type: 'button', className: 'w-btn primary' }, 'Start');
      start.onclick = () => startScenario(ctx, s);
      grid.append(
        h(
          'article',
          { className: 'scn-card' },
          h('div', { className: 'scn-card-head' }, h('strong', {}, s.title), h('span', { className: 'scn-diff', title: `Difficulty ${s.difficulty} of 3` }, stars(s.difficulty))),
          h('div', { className: 'scn-meta' }, `Starts at ${INITIAL_CONDITION_LABELS[s.ic].toLowerCase()}${s.timeLimit ? ` · ${Math.round(s.timeLimit / 3600)} h limit` : ''}`),
          h('p', {}, s.summary),
          h('details', {}, h('summary', {}, 'Briefing and objectives'), ...s.briefing.map((p) => h('p', {}, p)), h('ul', {}, ...s.objectives.map((o) => h('li', {}, o)))),
          start,
        ),
      );
    }
    el.append(grid);
  }
  return { el, update: () => {} };
}

// ---------------------------------------------------------------- Faults

export function faultsWidget(ctx: UiContext): Rendered {
  const cat = catalog(ctx);
  const rows: { id: string; btn: HTMLButtonElement }[] = [];
  const el = h('div', { className: 'w-faults' });
  const groups = new Map<string, FaultInfo[]>();
  for (const f of cat.faults) {
    if (!groups.has(f.group)) groups.set(f.group, []);
    groups.get(f.group)!.push(f);
  }
  for (const [g, list] of groups) {
    el.append(h('h3', { className: 'scn-group' }, g));
    for (const f of list) {
      const btn = h('button', { type: 'button', className: 'w-toggle', role: 'switch' });
      btn.onclick = () => {
        const on = Boolean(ctx.value(`FAULT.${f.id}`));
        ctx.client.command('fault.set', { id: f.id, active: !on });
      };
      rows.push({ id: f.id, btn });
      el.append(h('div', { className: 'w-control fault-row', title: f.description }, h('span', {}, h('span', { className: 'w-label fault-label' }, f.label), h('small', {}, f.description)), btn));
    }
  }
  const clear = h('button', { type: 'button', className: 'w-btn' }, 'Clear all faults');
  clear.onclick = () => ctx.client.command('fault.clearAll');
  el.append(clear);
  // During a scenario the fault list would give the diagnosis away, so it is hidden.
  const hiddenNote = h('p', { className: 'w-note' }, 'Fault status is hidden while a scenario is running: diagnosing the fault is part of the exercise.');
  const wrap = h('div', {}, hiddenNote, el);
  return {
    el: wrap,
    update() {
      const running = scenarioState(ctx)?.status === 'running';
      hiddenNote.hidden = !running;
      el.hidden = running;
      if (running) return;
      for (const r of rows) {
        const on = Boolean(ctx.value(`FAULT.${r.id}`));
        r.btn.textContent = on ? 'ACTIVE' : 'Inject';
        r.btn.classList.toggle('fault-on', on);
        r.btn.setAttribute('aria-checked', String(on));
      }
    },
  };
}
