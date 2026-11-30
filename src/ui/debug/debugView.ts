/**
 * Developer-facing control panel used until the real HMI arrives in M5:
 * time controls, initial conditions, save/load, auto-generated operator inputs,
 * a live tag table, a quick trend and the event log.
 */
import type { SimClient } from '../../engine/client';
import { TIME_SCALES } from '../../engine/engine';
import type { Frame, ModelMeta } from '../../engine/protocol';
import {
  INITIAL_CONDITIONS,
  INITIAL_CONDITION_LABELS,
  type InitialCondition,
  type InputDef,
  type Snapshot,
  type TagDef,
} from '../../engine/types';
import { formatSimTime, formatValue } from '../format';
import { drawTrend, formatSpan, TREND_COLORS } from './trendPlot';

const QUICKSAVE_KEY = 'unit2.quicksave';
const TREND_SPANS = [300, 1800, 3600 * 4, 3600 * 48];
const MAX_TRENDS = TREND_COLORS.length;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

export function mountDebugView(
  root: HTMLElement,
  client: SimClient,
  meta: ModelMeta,
  options: { embedded?: boolean } = {},
): () => void {
  root.replaceChildren();
  const tagDefs = new Map<string, TagDef>(meta.tags.map((t) => [t.id, t]));
  tagDefs.set('SIM.TIME', { id: 'SIM.TIME', label: 'Simulated time', group: 'Simulation', unit: 's', precision: 1 });
  const preferred = ['NI.SR.CPS', 'NI.PR.PCT', 'NI.SUR.DPM'].filter((id) => tagDefs.has(id));
  const trended: string[] = preferred.length
    ? preferred
    : meta.tags.filter((t) => t.min !== undefined).slice(0, 2).map((t) => t.id);
  let trendSpan = TREND_SPANS[0]!;

  // ---------- Top bar ----------
  const clock = el('span', { className: 'dbg-clock' }, formatSimTime(0));
  const rate = el('span', { className: 'dbg-rate' });
  const pauseBtn = el('button', { title: 'Pause / resume (Space)' }, 'Pause');
  const stepBtn = el('button', { title: 'Single step while paused (.)' }, 'Step');
  const scaleBtns = TIME_SCALES.map((s, i) =>
    el('button', { title: `${s}x (${i + 1})`, onclick: () => client.setTimeScale(s) }, `${s}x`),
  );
  pauseBtn.onclick = () => client.setPaused(!client.lastFrame?.paused);
  stepBtn.onclick = () => client.step();

  const icSelect = el('select', { title: 'Initial condition' });
  for (const ic of INITIAL_CONDITIONS) icSelect.append(el('option', { value: ic }, INITIAL_CONDITION_LABELS[ic]));
  const resetBtn = el('button', {
    onclick: () => {
      if (confirm(`Reset plant to "${INITIAL_CONDITION_LABELS[icSelect.value as InitialCondition]}"?`)) {
        client.reset(icSelect.value as InitialCondition);
        log('message', `Reset to ${INITIAL_CONDITION_LABELS[icSelect.value as InitialCondition]}`, 0);
        refreshTrend();
      }
    },
  }, 'Reset');

  const fileInput = el('input', { type: 'file', accept: '.json,application/json' });
  fileInput.style.display = 'none';
  const saveGroup = el(
    'span',
    { className: 'dbg-group' },
    el('button', { onclick: quickSave, title: 'Quick save to this browser' }, 'Quick save'),
    el('button', { onclick: quickLoad, title: 'Load quick save' }, 'Quick load'),
    el('button', { onclick: exportSave, title: 'Download save file' }, 'Export'),
    el('button', { onclick: () => fileInput.click(), title: 'Load save file' }, 'Import'),
    fileInput,
  );
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      await loadSnapshot(JSON.parse(await file.text()) as Snapshot, `Loaded ${file.name}`);
    } catch (err) {
      log('error', `Import failed: ${errMsg(err)}`);
    }
  };

  const bar = el(
    'header',
    { className: 'dbg-bar' },
    el('span', { className: 'dbg-title' }, 'UNIT 1', el('small', {}, meta.modelName)),
    clock,
    el('span', { className: 'dbg-group' }, pauseBtn, stepBtn, ...scaleBtns),
    rate,
    el('span', { className: 'dbg-group' }, icSelect, resetBtn),
    saveGroup,
  );

  // ---------- Inputs ----------
  const inputsPanel = el('section', { className: 'dbg-panel' }, el('h2', {}, 'Operator inputs'));
  const inputUpdaters: ((f: Frame) => void)[] = [];
  let lastGroup = '';
  for (const def of meta.inputs) {
    if (def.group !== lastGroup) {
      inputsPanel.append(el('h3', { className: 'ctl-group' }, def.group));
      lastGroup = def.group;
    }
    const { node, update } = buildInput(def, client);
    inputsPanel.append(node);
    inputUpdaters.push(update);
  }

  // ---------- Tag table ----------
  const filter = el('input', { className: 'tag-filter', placeholder: 'Filter tags…', type: 'search' });
  const tbody = el('tbody');
  const table = el(
    'table',
    { className: 'tags' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Tag'), el('th', {}, 'Description'), el('th', {}, 'Value'), el('th', {}, 'Unit'))),
    tbody,
  );
  const valueCells = new Map<string, HTMLTableCellElement>();
  const rows = new Map<string, HTMLTableRowElement>();
  const groups = new Map<string, TagDef[]>();
  for (const def of tagDefs.values()) {
    if (!groups.has(def.group)) groups.set(def.group, []);
    groups.get(def.group)!.push(def);
  }
  for (const [group, defs] of groups) {
    tbody.append(el('tr', { className: 'group' }, el('td', { colSpan: 4 }, group)));
    for (const def of defs) {
      const val = el('td', { className: 'val' }, '—');
      const row = el(
        'tr',
        { className: 'tag', title: 'Click to add/remove from trend' },
        el('td', { className: 'id' }, def.id),
        el('td', {}, def.label),
        val,
        el('td', {}, def.unit ?? ''),
      );
      row.dataset.search = `${def.id} ${def.label} ${group}`.toLowerCase();
      row.onclick = () => toggleTrend(def.id);
      valueCells.set(def.id, val);
      rows.set(def.id, row);
      tbody.append(row);
    }
  }
  filter.oninput = () => {
    const q = filter.value.trim().toLowerCase();
    for (const row of rows.values()) row.style.display = !q || row.dataset.search!.includes(q) ? '' : 'none';
  };
  const tagsPanel = el('section', { className: 'dbg-panel' }, el('h2', {}, 'Indications'), filter, table);

  // ---------- Trend + events ----------
  const canvas = el('canvas', { className: 'trend-canvas' });
  const legend = el('div', { className: 'trend-legend' });
  const spanSelect = el('select', { title: 'Trend span' });
  for (const s of TREND_SPANS) spanSelect.append(el('option', { value: String(s) }, formatSpan(s)));
  spanSelect.onchange = () => {
    trendSpan = Number(spanSelect.value);
    refreshTrend();
  };
  const trendPanel = el(
    'section',
    { className: 'dbg-panel' },
    el('div', { className: 'trend-head' }, el('h2', {}, 'Trend'), spanSelect),
    canvas,
    legend,
    el('p', { className: 'hint' }, `Click indications to trend (up to ${MAX_TRENDS}). Each line is scaled to its own range.`),
  );
  const events = el('ul', { className: 'events' });
  const eventsPanel = el('section', { className: 'dbg-panel' }, el('h2', {}, 'Event log'), events);

  const main = el(
    'main',
    { className: 'dbg-main' },
    inputsPanel,
    tagsPanel,
    el('div', { className: 'dbg-side' }, trendPanel, eventsPanel),
  );
  root.append(el('div', { className: options.embedded ? 'dbg embedded' : 'dbg' }, bar, main));

  // ---------- Behaviour ----------
  function log(kind: 'message' | 'slowdown' | 'error', text: string, simTime?: number): void {
    const t = simTime ?? client.lastFrame?.simTime ?? 0;
    events.prepend(el('li', { className: kind }, el('time', {}, formatSimTime(t)), text));
    while (events.children.length > 200) events.lastElementChild?.remove();
  }

  function toggleTrend(id: string): void {
    const i = trended.indexOf(id);
    if (i >= 0) trended.splice(i, 1);
    else if (trended.length < MAX_TRENDS) trended.push(id);
    else return log('error', `Trend is limited to ${MAX_TRENDS} lines`);
    refreshTrend();
  }

  let trendBusy = false;
  async function refreshTrend(): Promise<void> {
    if (trendBusy) return;
    trendBusy = true;
    try {
      const defs = trended.map((id) => tagDefs.get(id)!).filter(Boolean);
      legend.replaceChildren(
        ...defs.map((d, i) => {
          const sw = el('i');
          sw.style.background = TREND_COLORS[i]!;
          return el('span', {}, sw, `${d.label}${d.unit ? ` (${d.unit})` : ''}`);
        }),
      );
      for (const [id, row] of rows) {
        const idx = trended.indexOf(id);
        row.classList.toggle('trended', idx >= 0);
        if (idx >= 0) row.style.setProperty('--trend-color', TREND_COLORS[idx]!);
      }
      const series = await client.history(trended, trendSpan);
      drawTrend(canvas, series, defs, trendSpan);
    } catch (err) {
      log('error', `Trend failed: ${errMsg(err)}`);
    } finally {
      trendBusy = false;
    }
  }

  async function quickSave(): Promise<void> {
    try {
      localStorage.setItem(QUICKSAVE_KEY, JSON.stringify(await client.save()));
      log('message', 'Quick saved');
    } catch (err) {
      log('error', `Quick save failed: ${errMsg(err)}`);
    }
  }

  async function quickLoad(): Promise<void> {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(QUICKSAVE_KEY);
    } catch {
      /* storage blocked */
    }
    if (!raw) return log('error', 'No quick save found');
    try {
      await loadSnapshot(JSON.parse(raw) as Snapshot, 'Quick loaded');
    } catch (err) {
      log('error', `Quick load failed: ${errMsg(err)}`);
    }
  }

  async function exportSave(): Promise<void> {
    const snap = await client.save();
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const a = el('a', {
      href: URL.createObjectURL(blob),
      download: `unit2-${formatSimTime(client.lastFrame?.simTime ?? 0).replace(/[^0-9a-z]+/gi, '-')}.json`,
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function loadSnapshot(snap: Snapshot, message: string): Promise<void> {
    await client.load(snap);
    icSelect.value = snap.initialCondition;
    log('message', message, snap.stepCount * meta.dt);
    refreshTrend();
  }

  function render(f: Frame): void {
    clock.textContent = formatSimTime(f.simTime);
    pauseBtn.textContent = f.paused ? 'Resume' : 'Pause';
    pauseBtn.classList.toggle('active', f.paused);
    stepBtn.disabled = !f.paused;
    scaleBtns.forEach((b, i) => b.classList.toggle('active', TIME_SCALES[i] === f.timeScale));
    rate.textContent = f.paused ? 'paused' : `actual ${f.actualRate.toFixed(1)}x${f.lagging ? ' (lagging)' : ''}`;
    rate.classList.toggle('lag', f.lagging);
    for (const [id, cell] of valueCells) cell.textContent = formatValue(f.tags[id], tagDefs.get(id));
    for (const update of inputUpdaters) update(f);
    for (const e of f.events) log(e.kind, e.kind === 'message' ? e.text : `Slowed to 1x: ${e.reason}`, f.simTime);
  }

  const offFrame = client.onFrame(render);
  const offError = client.onError((m) => log('error', m));
  if (client.lastFrame) render(client.lastFrame);
  icSelect.value = client.lastFrame?.initialCondition ?? 'hot-standby';
  const timer = setInterval(refreshTrend, 1000);
  const onResize = () => void refreshTrend();
  window.addEventListener('resize', onResize);
  refreshTrend();

  if (!options.embedded) window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLButtonElement) return;
    if (e.key === ' ') {
      e.preventDefault();
      client.setPaused(!client.lastFrame?.paused);
    } else if (e.key === '.') {
      client.step();
    } else if (/^[1-9]$/.test(e.key)) {
      const s = TIME_SCALES[Number(e.key) - 1];
      if (s !== undefined) client.setTimeScale(s);
    }
  });
  return () => {
    offFrame();
    offError();
    clearInterval(timer);
    window.removeEventListener('resize', onResize);
  };
}

function buildInput(def: InputDef, client: SimClient): { node: HTMLElement; update: (f: Frame) => void } {
  const readout = el('span', {}, '');
  const head = el('div', { className: 'ctl-head' }, el('span', {}, def.label), readout);
  const node = el('div', { className: 'ctl' }, head);

  if (def.kind === 'analog') {
    const slider = el('input', {
      type: 'range',
      min: String(def.min ?? 0),
      max: String(def.max ?? 100),
      step: String(def.step ?? 'any'),
    });
    let dragging = false;
    slider.onpointerdown = () => (dragging = true);
    slider.onpointerup = () => (dragging = false);
    slider.oninput = () => client.setInput(def.id, Number(slider.value));
    node.append(slider, el('div', { className: 'ctl-id' }, def.id));
    return {
      node,
      update: (f) => {
        const v = Number(f.inputs[def.id]);
        readout.textContent = `${formatValue(v, def)}${def.unit ? ` ${def.unit}` : ''}`;
        if (!dragging && document.activeElement !== slider) slider.value = String(v);
      },
    };
  }

  if (def.kind === 'select') {
    const select = el('select');
    for (const o of def.options ?? []) select.append(el('option', { value: String(o.value) }, o.label));
    select.onchange = () => client.setInput(def.id, Number(select.value));
    node.append(select, el('div', { className: 'ctl-id' }, def.id));
    return {
      node,
      update: (f) => {
        if (document.activeElement !== select) select.value = String(f.inputs[def.id]);
      },
    };
  }

  if (def.kind === 'switch') {
    const btn = el('button', { onclick: () => client.setInput(def.id, !client.lastFrame?.inputs[def.id]) });
    node.append(btn, el('div', { className: 'ctl-id' }, def.id));
    return {
      node,
      update: (f) => {
        const on = Boolean(f.inputs[def.id]);
        btn.textContent = on ? 'ON' : 'OFF';
        btn.classList.toggle('active', on);
        readout.textContent = '';
      },
    };
  }

  // Momentary button: held while pressed.
  const btn = el('button', { className: /trip/i.test(def.id) ? 'danger' : '' }, def.label);
  const release = () => client.setInput(def.id, false);
  btn.onpointerdown = () => client.setInput(def.id, true);
  btn.onpointerup = release;
  btn.onpointerleave = release;
  btn.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') client.setInput(def.id, true);
  };
  btn.onkeyup = release;
  head.replaceChildren(el('span', {}, ''));
  node.append(btn, el('div', { className: 'ctl-id' }, def.id));
  return { node, update: () => {} };
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
