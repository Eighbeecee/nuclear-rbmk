/** Alarm panel: annunciator tiles (all windows), acknowledge, and a trip banner. */
import type { UiContext } from '../context';
import { h } from '../dom';

const STATE_CLASS = ['', 'alert', 'acked', 'ringback'];
/** Flash periods (must match the CSS animation durations) for alert and ringback. */
export const FLASH_PERIOD_MS: Record<number, number> = { 1: 800, 3: 1600 };

export function createAnnunciator(ctx: UiContext): { el: HTMLElement; update(): void } {
  const windows = ctx.meta.tags.filter((t) => t.id.startsWith('ALM.'));
  const groups = new Map<string, { id: string; label: string }[]>();
  for (const t of windows) {
    const g = t.group.replace('Annunciator: ', '');
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push({ id: t.id, label: t.label });
  }
  const tiles: { id: string; el: HTMLElement; state: number }[] = [];
  const body = h('div', { className: 'ann-body' });
  for (const [g, list] of groups) {
    const grid = h('div', { className: 'ann-grid' });
    for (const a of list) {
      const el = h('div', { className: 'ann-tile', title: a.label }, a.label);
      tiles.push({ id: a.id, el, state: -1 });
      grid.append(el);
    }
    body.append(h('div', { className: 'ann-group' }, h('div', { className: 'ann-group-title' }, g), grid));
  }
  const count = h('span', { className: 'ann-count' });
  const ack = h('button', { type: 'button', className: 'w-btn primary', title: 'Acknowledge alarms (A)' }, 'Acknowledge');
  ctx.bindHold(ack, 'ALARM.ACK');
  const el = h('aside', { className: 'annunciator', ariaLabel: 'Alarms' }, h('div', { className: 'ann-head' }, h('h2', {}, 'Alarms'), count, ack), body);
  return {
    el,
    update() {
      for (const t of tiles) {
        const s = ctx.num(t.id) | 0;
        if (s === t.state) continue;
        t.state = s;
        t.el.className = `ann-tile ${STATE_CLASS[s] ?? ''}`;
        // Phase-lock the flash to the wall clock so every window (and tab) on this computer flashes in step.
        const period = FLASH_PERIOD_MS[s];
        t.el.style.animationDelay = period ? `-${Date.now() % period}ms` : '';
      }
      const n = ctx.num('ALARM.UNACKED');
      count.textContent = n > 0 ? `${n} new` : '';
      el.classList.toggle('has-new', n > 0);
    },
  };
}
