/** Modern HMI renderers for the theme-agnostic widget descriptions. */
import type { InputDef, TagDef } from '../../engine/types';
import type { UiContext } from '../context';
import { h } from '../dom';
import { formatValue } from '../format';
import type { Widget } from '../layout/types';
import { gridForecastWidget, gridScoreWidget, gridSessionWidget } from './gridWidgets';
import { rodDialPanel } from '../retro/rbmkDesk';
import { retroWidget } from '../retro/widgets';
import { tutorialsWidget } from './tutorialWidgets';
import { axialShapeWidget, rbmkMimic, rodMapWidget, selectedRodsWidget, zoneMapWidget } from './rbmkWidgets';
import { faultsWidget, scenarioListWidget, scenarioWidget } from './scenarioWidgets';
import { TrendChart, type TrendRegistry } from './trend';

export interface Rendered {
  el: HTMLElement;
  update(): void;
}

const NOOP = () => {};

function tagDef(ctx: UiContext, id: string): TagDef {
  return ctx.tags.get(id) ?? { id, label: id, group: '' };
}
function inputDef(ctx: UiContext, id: string): InputDef {
  const d = ctx.inputs.get(id);
  if (!d) throw new Error(`Unknown input in layout: ${id}`);
  return d;
}

/** Decimal places implied by a control's step (e.g. 0.01 → 2, 5 → 0). */
function stepDecimals(step: number | undefined): number {
  if (!step) return 2;
  return Math.max(0, Math.min(4, Math.ceil(-Math.log10(step) - 1e-9)));
}

function fmt(ctx: UiContext, id: string): string {
  return formatValue(ctx.value(id), tagDef(ctx, id));
}

/** Tag/input ids a widget shows, used to find it for tutorial highlighting ("show me"). */
export function widgetRefs(w: Widget): string[] {
  switch (w.kind) {
    case 'value':
    case 'lamp':
      return [w.tag];
    case 'bar':
      return [w.tag];
    case 'switch':
    case 'select':
    case 'button':
      return [w.input];
    case 'slider':
      return [w.input, ...(w.readback ? [w.readback] : [])];
    case 'trend':
      return w.pens.map((p) => p.tag);
    case 'rodMap':
      return ['rodMap', 'ROD.POS', 'ROD.SELECTED'];
    case 'selectedRods':
      return ['ROD.SELECTED'];
    case 'axialShape':
      return ['CORE.AXIAL', 'CORE.AO'];
    case 'rodDials':
      return ['rodDials', 'ROD.POS'];
    case 'zoneMap':
      return ['zoneMap', ...Array.from({ length: 12 }, (_, z) => `CORE.ZONE.${z + 1}`), 'CORE.TILT'];
    default:
      return [w.kind];
  }
}

export function renderWidget(w: Widget, ctx: UiContext, trends: TrendRegistry, theme: 'modern' | 'retro' = 'modern'): Rendered {
  let r: Rendered | undefined;
  if (theme === 'retro') {
    r = retroWidget(w, ctx);
    if (!r) {
      // No analog equivalent: the modern widget, restyled by the retro theme, spans the panel.
      r = renderWidgetInner(w, ctx, trends);
      (r.el as HTMLElement | SVGElement).classList.add('rw-wide');
      // Trends become strip-chart recorders.
      if (w.kind === 'trend') r.el.classList.add('rw-recorder');
    }
  } else r = renderWidgetInner(w, ctx, trends);
  (r.el as HTMLElement | SVGElement).dataset.ref = widgetRefs(w).join(' ');
  return r;
}

function renderWidgetInner(w: Widget, ctx: UiContext, trends: TrendRegistry): Rendered {
  switch (w.kind) {
    case 'value':
      return valueWidget(w, ctx);
    case 'bar':
      return barWidget(w, ctx);
    case 'lamp':
      return lampWidget(w, ctx);
    case 'switch':
      return switchWidget(w, ctx);
    case 'select':
      return selectWidget(w, ctx);
    case 'slider':
      return sliderWidget(w, ctx);
    case 'button':
      return buttonWidget(w, ctx);
    case 'trend':
      return trendWidget(w, ctx, trends);
    case 'rodMap':
      return rodMapWidget(ctx);
    case 'selectedRods':
      return selectedRodsWidget(ctx);
    case 'axialShape':
      return axialShapeWidget(ctx);
    case 'zoneMap':
      return zoneMapWidget(ctx);
    case 'rodDials':
      return rodDialPanel(ctx);
    case 'mimic':
      return rbmkMimic(ctx);
    case 'scenario':
      return scenarioWidget(ctx);
    case 'scenarioList':
      return scenarioListWidget(ctx);
    case 'faults':
      return faultsWidget(ctx);
    case 'gridSession':
      return gridSessionWidget(ctx);
    case 'gridForecast':
      return gridForecastWidget(ctx);
    case 'gridScore':
      return gridScoreWidget(ctx);
    case 'tutorials':
      return tutorialsWidget(ctx);
    case 'note':
      return { el: h('p', { className: 'w-note' }, w.text), update: NOOP };
  }
}

// ---------------------------------------------------------------- Indications

function valueWidget(w: Extract<Widget, { kind: 'value' }>, ctx: UiContext): Rendered {
  const def = tagDef(ctx, w.tag);
  const val = h('span', { className: 'w-val' });
  const el = h(
    'div',
    { className: `w-value${w.big ? ' big' : ''}`, title: w.tag },
    h('span', { className: 'w-label' }, w.label ?? def.label),
    h('span', { className: 'w-readout' }, val, def.unit ? h('span', { className: 'w-unit' }, def.unit) : null),
  );
  return {
    el,
    update() {
      val.textContent = fmt(ctx, w.tag);
      const v = ctx.num(w.tag);
      const out = (r?: [number, number]) => r !== undefined && Number.isFinite(v) && (v < r[0] || v > r[1]);
      el.classList.toggle('alarm', out(w.alarm));
      el.classList.toggle('warn', !out(w.alarm) && out(w.warn));
    },
  };
}

function barWidget(w: Extract<Widget, { kind: 'bar' }>, ctx: UiContext): Rendered {
  const def = tagDef(ctx, w.tag);
  const log = w.log ?? def.log ?? false;
  const min = w.min ?? def.min ?? 0;
  const max = w.max ?? def.max ?? 100;
  const tf = (v: number) => (log ? Math.log10(Math.max(v, 1e-30)) : v);
  const frac = (v: number) => Math.min(1, Math.max(0, (tf(v) - tf(min)) / (tf(max) - tf(min))));
  const fill = h('div', { className: 'w-bar-fill' });
  const val = h('span', { className: 'w-val' });
  const track = h('div', { className: 'w-bar-track' }, fill);
  const marks = (w.marks ?? []).map((m) => {
    const mk = h('div', { className: 'w-bar-mark', title: m.label });
    track.append(mk);
    return { m, mk };
  });
  const el = h(
    'div',
    { className: 'w-bar', title: w.tag },
    h(
      'div',
      { className: 'w-bar-head' },
      h('span', { className: 'w-label' }, w.label ?? def.label),
      h('span', { className: 'w-readout' }, val, def.unit ? h('span', { className: 'w-unit' }, def.unit) : null),
    ),
    track,
  );
  return {
    el,
    update() {
      const v = ctx.num(w.tag);
      val.textContent = fmt(ctx, w.tag);
      fill.style.width = `${(Number.isFinite(v) ? frac(v) : 0) * 100}%`;
      for (const { m, mk } of marks) {
        const mv = m.value ?? (m.tag ? ctx.num(m.tag) : m.input ? Number(ctx.input(m.input)) : NaN);
        mk.style.display = Number.isFinite(mv) ? '' : 'none';
        mk.style.left = `${frac(mv) * 100}%`;
      }
    },
  };
}

function lampWidget(w: Extract<Widget, { kind: 'lamp' }>, ctx: UiContext): Rendered {
  const text = h('span');
  const el = h('div', { className: 'w-lamp', title: w.tag }, h('span', { className: 'w-dot' }), text);
  return {
    el,
    update() {
      const on = Boolean(ctx.value(w.tag)) !== Boolean(w.invert);
      el.classList.toggle('on', on);
      el.classList.toggle('bad', on && Boolean(w.bad));
      text.textContent = on ? (w.on ?? w.label ?? tagDef(ctx, w.tag).label) : (w.off ?? w.label ?? tagDef(ctx, w.tag).label);
    },
  };
}

// ---------------------------------------------------------------- Controls

function switchWidget(w: Extract<Widget, { kind: 'switch' }>, ctx: UiContext): Rendered {
  const def = inputDef(ctx, w.input);
  const btn = h('button', { className: 'w-toggle', type: 'button', role: 'switch' });
  btn.onclick = () => ctx.set(w.input, !ctx.input(w.input));
  const el = h('div', { className: 'w-control', title: w.input }, h('span', { className: 'w-label' }, w.label ?? def.label), btn);
  return {
    el,
    update() {
      const on = Boolean(ctx.input(w.input));
      btn.setAttribute('aria-checked', String(on));
      btn.textContent = on ? 'ON' : 'OFF';
      btn.classList.toggle('on', on);
    },
  };
}

function selectWidget(w: Extract<Widget, { kind: 'select' }>, ctx: UiContext): Rendered {
  const def = inputDef(ctx, w.input);
  // Long lists read better as a dropdown than as a row of segments.
  if ((def.options ?? []).length > 6) {
    const sel = h('select', { className: 'hdr-select w-dropdown' }, ...(def.options ?? []).map((o) => h('option', { value: String(o.value) }, o.label)));
    sel.onchange = () => ctx.set(w.input, Number(sel.value));
    const el = h('label', { className: 'w-control stacked', title: w.input }, h('span', { className: 'w-label' }, w.label ?? def.label), sel);
    return {
      el,
      update() {
        const v = String(ctx.input(w.input));
        if (document.activeElement !== sel && sel.value !== v) sel.value = v;
      },
    };
  }
  const group = h('div', { className: 'w-seg', role: 'radiogroup' });
  const buttons = (def.options ?? []).map((o) => {
    const b = h('button', { type: 'button', role: 'radio' }, o.label);
    b.onclick = () => ctx.set(w.input, o.value);
    group.append(b);
    return { o, b };
  });
  const el = h('div', { className: 'w-control stacked', title: w.input }, h('span', { className: 'w-label' }, w.label ?? def.label), group);
  return {
    el,
    update() {
      const v = Number(ctx.input(w.input));
      for (const { o, b } of buttons) {
        b.classList.toggle('on', o.value === v);
        b.setAttribute('aria-checked', String(o.value === v));
      }
    },
  };
}

function sliderWidget(w: Extract<Widget, { kind: 'slider' }>, ctx: UiContext): Rendered {
  const def = inputDef(ctx, w.input);
  const range = h('input', {
    type: 'range',
    min: String(def.min ?? 0),
    max: String(def.max ?? 100),
    step: String(def.step ?? 'any'),
  });
  const num = h('input', { type: 'number', className: 'w-num', step: String(def.step ?? 'any') });
  const readback = w.readback ? h('span', { className: 'w-readback' }) : null;
  let editing = false;
  range.addEventListener('pointerdown', () => (editing = true));
  range.addEventListener('pointerup', () => (editing = false));
  range.oninput = () => ctx.set(w.input, Number(range.value));
  num.onfocus = () => (editing = true);
  num.onblur = () => (editing = false);
  num.onchange = () => {
    const v = Number(num.value);
    if (Number.isFinite(v)) ctx.set(w.input, v);
  };
  num.onkeydown = (e) => {
    if (e.key === 'Enter') num.blur();
  };
  const el = h(
    'div',
    { className: 'w-control stacked', title: w.input },
    h('div', { className: 'w-slider-head' }, h('span', { className: 'w-label' }, w.label ?? def.label), h('span', {}, num, def.unit ? h('span', { className: 'w-unit' }, def.unit) : null)),
    range,
    readback,
  );
  return {
    el,
    update() {
      const v = Number(ctx.input(w.input));
      if (!editing) {
        range.value = String(v);
        if (document.activeElement !== num) num.value = formatValue(v, { precision: stepDecimals(def.step) });
      }
      if (readback && w.readback) readback.textContent = `Actual ${fmt(ctx, w.readback)} ${tagDef(ctx, w.readback).unit ?? ''}`;
    },
  };
}

function buttonWidget(w: Extract<Widget, { kind: 'button' }>, ctx: UiContext): Rendered {
  const def = inputDef(ctx, w.input);
  const btn = h('button', { type: 'button', className: `w-btn ${w.style ?? 'normal'}`, title: w.input }, w.label ?? def.label);
  if (def.kind === 'button') ctx.bindHold(btn, w.input);
  else btn.onclick = () => ctx.set(w.input, !ctx.input(w.input));
  return { el: btn, update: NOOP };
}

function trendWidget(w: Extract<Widget, { kind: 'trend' }>, ctx: UiContext, trends: TrendRegistry): Rendered {
  const chart = new TrendChart(ctx, w);
  trends.add(chart);
  return { el: chart.el, update: () => chart.updateLegend() };
}

// ---------------------------------------------------------------- Composite widgets

