import { describe, expect, it } from 'vitest';
import { SCREENS } from '../src/ui/layout/screens';
import type { Widget } from '../src/ui/layout/types';
import { createUnit2Model } from '../src/sim/rbmk';

const model = createUnit2Model();
const tagIds = new Set(model.tags.map((t) => t.id));
const inputIds = new Set(model.inputs.map((i) => i.id));

/** Tags and inputs a widget refers to. */
function refs(w: Widget): { tags: string[]; inputs: string[] } {
  switch (w.kind) {
    case 'value':
    case 'lamp':
      return { tags: [w.tag], inputs: [] };
    case 'bar':
      return {
        tags: [w.tag, ...(w.marks ?? []).flatMap((m) => (m.tag ? [m.tag] : []))],
        inputs: (w.marks ?? []).flatMap((m) => (m.input ? [m.input] : [])),
      };
    case 'switch':
    case 'select':
    case 'button':
      return { tags: [], inputs: [w.input] };
    case 'slider':
      return { tags: w.readback ? [w.readback] : [], inputs: [w.input] };
    case 'trend':
      return { tags: w.pens.map((p) => p.tag), inputs: [] };
    default:
      return { tags: [], inputs: [] };
  }
}

describe('screen layouts', () => {
  it.each(SCREENS.map((s) => [s.id, s] as const))('%s references only real tags and inputs', (_id, screen) => {
    for (const panel of screen.panels) {
      for (const w of panel.widgets) {
        const r = refs(w);
        for (const t of r.tags) expect(tagIds, `${panel.title}: tag ${t}`).toContain(t);
        for (const i of r.inputs) expect(inputIds, `${panel.title}: input ${i}`).toContain(i);
      }
    }
  });

  it('screen ids and keys are unique', () => {
    expect(new Set(SCREENS.map((s) => s.id)).size).toBe(SCREENS.length);
    const keys = SCREENS.flatMap((s) => (s.key ? [s.key] : []));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('every operator input appears on at least one screen', () => {
    const used = new Set(SCREENS.flatMap((s) => s.panels.flatMap((p) => p.widgets.flatMap((w) => refs(w).inputs))));
    // Alarm acknowledge lives in the alarm sidebar rather than a screen.
    const missing = [...inputIds].filter((i) => !used.has(i) && i !== 'ALARM.ACK');
    expect(missing).toEqual([]);
  });
});

describe('tutorial focus targets', () => {
  it('every "show me" id and screen in every tutorial exists in the layouts', async () => {
    const { widgetRefs } = await import('../src/ui/modern/widgets');
    const { GAME } = await import('../src/sim/rbmk/game');
    const TUTORIALS = GAME.tutorials;
    const all = new Set(SCREENS.flatMap((s) => s.panels.flatMap((p) => p.widgets.flatMap((w) => widgetRefs(w)))));
    const screens = new Set(SCREENS.map((s) => s.id));
    for (const t of TUTORIALS) {
      for (const step of t.steps) {
        for (const id of step.focus ?? []) expect(all, `${t.id} / ${step.title}: ${id}`).toContain(id);
        if (step.screen) expect(screens, `${t.id} / ${step.title}`).toContain(step.screen);
      }
    }
  });
});
