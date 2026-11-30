/** Advisor panel: contextual hints from the plant (the plant's advisor rules), shown above the alarms. */
import type { Hint } from '../../sim/game/advisor';
import type { UiContext } from '../context';
import { h } from '../dom';
import { SCREENS } from '../layout/screens';

export function advisorHints(ctx: UiContext): Hint[] {
  const raw = ctx.value('ADVISOR.HINTS');
  if (typeof raw !== 'string' || !raw) return [];
  try {
    return JSON.parse(raw) as Hint[];
  } catch {
    return [];
  }
}

export function createAdvisorPanel(ctx: UiContext, opts: { enabled(): boolean; active(): string }): { el: HTMLElement; update(): void } {
  const list = h('ul', { className: 'adv-list' });
  const el = h('section', { className: 'advisor', ariaLabel: 'Advisor', ariaLive: 'polite' }, h('h2', {}, 'Advisor'), list);
  el.hidden = true;
  /** Hints the operator dismissed; a hint comes back if it clears and returns. */
  const dismissed = new Set<string>();
  let shown = '';
  return {
    el,
    update() {
      const hints = advisorHints(ctx);
      for (const id of [...dismissed]) if (!hints.some((x) => x.id === id)) dismissed.delete(id);
      const visible = opts.enabled() ? hints.filter((x) => !dismissed.has(x.id)) : [];
      const key = JSON.stringify(visible) + opts.active();
      if (key === shown) return;
      shown = key;
      el.hidden = !visible.length;
      list.replaceChildren(
        ...visible.map((x) => {
          const screen = SCREENS.find((s) => s.id === x.screen);
          const go = h('button', { type: 'button', className: 'adv-go', title: `Open the ${screen?.title ?? x.screen} screen` }, `${screen?.title ?? x.screen} ›`);
          go.onclick = () => ctx.show(x.screen);
          go.hidden = opts.active() === x.screen;
          const close = h('button', { type: 'button', className: 'adv-close', title: 'Dismiss this hint', ariaLabel: 'Dismiss' }, '×');
          close.onclick = () => {
            dismissed.add(x.id);
            shown = '';
            this.update();
          };
          return h('li', { className: `adv-hint ${x.severity}` }, h('p', {}, x.text), h('div', { className: 'adv-actions' }, go, close));
        }),
      );
    },
  };
}
