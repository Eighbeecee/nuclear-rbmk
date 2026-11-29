/** Tutorial library, the docked tutorial panel, and the 1/M plot. */
import { INITIAL_CONDITION_LABELS, type InitialCondition } from '../../engine/types';
import type { UiContext } from '../context';
import { h } from '../dom';
import type { Rendered } from './widgets';

interface TutorialInfo {
  id: string;
  title: string;
  summary: string;
  ic: InitialCondition;
  minutes: string;
  steps: number;
}
export interface TutorialState {
  id: string;
  title: string;
  status: 'running' | 'complete' | 'failed';
  message: string;
  index: number;
  total: number;
  steps: string[];
  step: {
    title: string;
    text: string;
    why: string;
    manual: boolean;
    hint: string;
    focus: string[];
    screen: string;
    speed: number;
    held: number;
    hold: number;
  };
  warnings: string[];
}

const DONE_KEY = 'unit1.tutorials.done';
const PAUSE_KEY = 'unit1.tutorials.pause';

export function tutorialState(ctx: UiContext): TutorialState | null {
  const raw = ctx.value('TUT.STATE');
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return JSON.parse(raw) as TutorialState;
  } catch {
    return null;
  }
}

function doneSet(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DONE_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}
function markDone(id: string): void {
  try {
    const s = doneSet();
    s.add(id);
    localStorage.setItem(DONE_KEY, JSON.stringify([...s]));
  } catch {
    /* storage unavailable */
  }
}
function pauseAtSteps(): boolean {
  try {
    return localStorage.getItem(PAUSE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function startTutorial(ctx: UiContext, t: TutorialInfo): void {
  if (confirm(`Start "${t.title}"? The plant restarts at ${INITIAL_CONDITION_LABELS[t.ic].toLowerCase()} and the current session is lost.`)) {
    ctx.client.command('tutorial.start', { id: t.id });
  }
}

// ---------------------------------------------------------------- Library

export function tutorialsWidget(ctx: UiContext): Rendered {
  const list = ((ctx.meta.extras ?? {}) as { tutorials?: TutorialInfo[] }).tutorials ?? [];
  const items = list.map((t) => {
    const tick = h('span', { className: 'tut-tick', title: 'Completed' });
    const start = h('button', { type: 'button', className: 'w-btn primary' }, 'Start');
    start.onclick = () => startTutorial(ctx, t);
    const el = h(
      'article',
      { className: 'scn-card' },
      h('div', { className: 'scn-card-head' }, h('strong', {}, t.title), tick),
      h('div', { className: 'scn-meta' }, `Starts at ${INITIAL_CONDITION_LABELS[t.ic].toLowerCase()} · ${t.steps} steps · ${t.minutes}`),
      h('p', {}, t.summary),
      start,
    );
    return { t, tick, el };
  });
  const guide = h('p', { className: 'w-note' }, 'New to the plant? Play them in order. The written operator guide (docs/operator-guide.md in the repository) covers the same procedures.');
  return {
    el: h('div', { className: 'w-tutorials' }, guide, ...items.map((i) => i.el)),
    update() {
      const done = doneSet();
      for (const i of items) i.tick.textContent = done.has(i.t.id) ? '✓ done' : '';
    },
  };
}

// ---------------------------------------------------------------- Docked panel

export interface TutorialPanelHooks {
  /** Highlight widgets showing these tag/input ids, opening `screen` (or wherever they are). */
  highlight(ids: string[], screen: string): void;
}

export function createTutorialPanel(ctx: UiContext, hooks: TutorialPanelHooks): { el: HTMLElement; update(): void } {
  const title = h('div', { className: 'tut-title' });
  const progress = h('div', { className: 'tut-progress' });
  const stepTitle = h('h3', { className: 'tut-step-title' });
  const text = h('p', { className: 'tut-text' });
  const why = h('details', { className: 'tut-why' }, h('summary', {}, 'Why?'));
  const whyText = h('p');
  why.append(whyText);
  const hint = h('p', { className: 'tut-hint' });
  const warnings = h('div', { className: 'tut-warnings' });
  const holdNote = h('div', { className: 'tut-hold' });
  const result = h('p', { className: 'tut-result' });
  const showMe = h('button', { type: 'button', className: 'w-btn primary' }, 'Show me');
  const speedBtn = h('button', { type: 'button', className: 'w-btn' });
  const back = h('button', { type: 'button', className: 'w-btn' }, '‹ Back');
  const next = h('button', { type: 'button', className: 'w-btn primary' });
  const close = h('button', { type: 'button', className: 'w-btn tut-close', title: 'Close the tutorial' }, '✕');
  const pause = h('input', { type: 'checkbox', checked: pauseAtSteps() });
  pause.onchange = () => {
    try {
      localStorage.setItem(PAUSE_KEY, String(pause.checked));
    } catch {
      /* storage unavailable */
    }
  };
  back.onclick = () => ctx.client.command('tutorial.back');
  next.onclick = () => {
    ctx.client.command('tutorial.next');
    if (ctx.frame().paused) ctx.client.setPaused(false);
  };
  close.onclick = () => {
    if (confirm('Close the tutorial? The plant keeps running.')) ctx.client.command('tutorial.stop');
  };

  let current: TutorialState | null = null;
  showMe.onclick = () => current && hooks.highlight(current.step.focus, current.step.screen);
  speedBtn.onclick = () => {
    if (!current?.step.speed) return;
    ctx.client.setTimeScale(current.step.speed);
    ctx.client.setPaused(false);
  };

  const body = h(
    'div',
    { className: 'tut-body' },
    progress,
    stepTitle,
    text,
    why,
    holdNote,
    hint,
    warnings,
    result,
    h('div', { className: 'tut-actions' }, showMe, speedBtn),
    h('div', { className: 'tut-nav' }, back, next),
    h('label', { className: 'tut-pause' }, pause, ' Pause at each new step'),
  );
  const el = h('section', { className: 'tutorial-panel', ariaLabel: 'Tutorial' }, h('div', { className: 'tut-head' }, title, close), body);
  el.hidden = true;

  let lastKey = '';
  return {
    el,
    update() {
      const st = tutorialState(ctx);
      current = st;
      el.hidden = !st;
      if (!st) {
        lastKey = '';
        return;
      }
      const key = `${st.id}:${st.index}:${st.status}`;
      if (key !== lastKey) {
        // New step: optionally pause so the player can read it, and highlight its focus.
        if (lastKey && st.status === 'running' && pause.checked && !ctx.frame().paused) ctx.client.setPaused(true);
        if (st.status === 'complete') markDone(st.id);
        lastKey = key;
        why.open = false;
      }
      title.textContent = st.title;
      progress.textContent = `Step ${st.index + 1} of ${st.total}`;
      stepTitle.textContent = st.step.title;
      text.textContent = st.step.text;
      why.hidden = !st.step.why;
      whyText.textContent = st.step.why;
      hint.hidden = !st.step.hint;
      hint.textContent = st.step.hint ? `Hint: ${st.step.hint}` : '';
      warnings.replaceChildren(...st.warnings.map((w) => h('p', { className: 'tut-warning' }, w)));
      holdNote.hidden = !(st.step.hold && st.step.held > 0);
      holdNote.textContent = `Holding… ${Math.min(st.step.held, st.step.hold)} / ${st.step.hold} s`;
      showMe.hidden = !st.step.focus.length;
      speedBtn.hidden = !st.step.speed || ctx.frame().timeScale === st.step.speed;
      speedBtn.textContent = `Run at ${st.step.speed}×`;
      const last = st.index === st.total - 1;
      next.textContent = st.status !== 'running' ? 'Done' : last ? 'Finish' : st.step.manual ? 'Next ›' : 'Skip ›';
      next.disabled = st.status !== 'running';
      back.disabled = st.index === 0 || st.status !== 'running';
      result.hidden = st.status === 'running';
      result.textContent = st.status === 'complete' ? 'Tutorial complete. Well done!' : st.message;
      result.className = `tut-result ${st.status}`;
    },
  };
}

// ---------------------------------------------------------------- 1/M plot

