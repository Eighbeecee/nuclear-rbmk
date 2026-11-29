/** Grid mode widgets: session setup and report, dispatch forecast chart, score breakdown and shift log. */
import type { UiContext } from '../context';
import { h } from '../dom';
import { formatSimTime } from '../format';
import type { Rendered } from './widgets';

interface ProfileInfo {
  id: string;
  title: string;
  summary: string;
  duration: number;
}
interface Scoring {
  /** Plain-language description of the multiplier terms. */
  text: string;
  costs: { key: string; label: string }[];
  emergencyLabel: string;
}
interface GridState {
  profile: string;
  title: string;
  start: string;
  randomFaults: boolean;
  status: 'running' | 'complete';
  elapsed: number;
  duration: number;
  costs: { key: string; label: string; sign: 1 | -1; value: number }[];
  profit: number;
  multiplier: number;
  score: number;
  trips: number;
  emergencies: number;
  violationSeconds: number;
  energy: number;
  requested: number;
  log: { t: number; text: string }[];
  forecast: { t: number; target: number; price: number }[];
}

export function gridState(ctx: UiContext): GridState | null {
  const raw = ctx.value('GRID.STATE');
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return JSON.parse(raw) as GridState;
  } catch {
    return null;
  }
}

const extras = (ctx: UiContext) =>
  (ctx.meta.extras ?? {}) as { gridProfiles?: ProfileInfo[]; gridScoring?: Scoring; gridStarts?: { ic: string; label: string }[] };
/** Tag holding the plant's electrical output (for the forecast chart). */
export const GRID_OUTPUT_TAG = 'GEN.MWE';
export const money = (v: number) => `${v < 0 ? '−' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
const duration = (s: number) => (s > 86400 ? `${Math.round(s / 86400)} days` : `${Math.round(s / 3600)} h`);

// ---------------------------------------------------------------- Session

export function gridSessionWidget(ctx: UiContext): Rendered {
  const profiles = extras(ctx).gridProfiles ?? [];
  const sc = extras(ctx).gridScoring;

  // Setup form (when no session is running)
  let chosen = profiles[0]?.id ?? 'day';
  const cards = profiles.map((p) => {
    const b = h('button', { type: 'button', className: 'grid-profile', role: 'radio' }, h('strong', {}, p.title), h('span', {}, `${duration(p.duration)} · ${p.summary}`));
    b.onclick = () => {
      chosen = p.id;
      paint();
    };
    return { p, b };
  });
  const paint = () => cards.forEach(({ p, b }) => b.classList.toggle('on', p.id === chosen));
  paint();
  const startSel = h('select', { className: 'hdr-select' }, ...(extras(ctx).gridStarts ?? []).map((st) => h('option', { value: st.ic }, st.label)));
  const faults = h('input', { type: 'checkbox' });
  const startBtn = h('button', { type: 'button', className: 'w-btn primary' }, 'Start grid session');
  startBtn.onclick = () => {
    const p = profiles.find((x) => x.id === chosen);
    if (!p || !confirm(`Start "${p.title}"? The plant restarts and the current session is lost.`)) return;
    ctx.client.command('grid.start', { profile: chosen, start: startSel.value, randomFaults: faults.checked, seed: (Date.now() % 2147483647) | 0 });
  };
  const multNote = sc?.text ?? '';
  const setup = h(
    'div',
    { className: 'grid-setup' },
    h('div', { className: 'grid-profiles', role: 'radiogroup' }, ...cards.map((c) => c.b)),
    h('label', { className: 'w-control' }, h('span', { className: 'w-label' }, 'Start'), startSel),
    h('label', { className: 'w-control' }, h('span', { className: 'w-label' }, 'Random equipment faults (repaired by maintenance after a while)'), faults),
    h('p', { className: 'w-note' }, multNote),
    startBtn,
  );

  // Running / report
  const title = h('div', { className: 'scn-title' });
  const progressFill = h('div', { className: 'w-bar-fill' });
  const progressText = h('div', { className: 'scn-clock' });
  const report = h('div', { className: 'grid-report' });
  const endBtn = h('button', { type: 'button', className: 'w-btn' }, 'End session');
  endBtn.onclick = () => {
    if (gridState(ctx)?.status !== 'running' || confirm('End the grid session now? The score so far is kept in the event log.')) ctx.client.command('grid.stop');
  };
  const active = h('div', { className: 'grid-active' }, title, h('div', { className: 'w-bar-track' }, progressFill), progressText, report, endBtn);

  const el = h('div', { className: 'w-grid-session' }, setup, active);
  return {
    el,
    update() {
      const st = gridState(ctx);
      setup.hidden = Boolean(st);
      active.hidden = !st;
      if (!st) return;
      title.textContent = `${st.title}${st.randomFaults ? ' · random faults' : ''}`;
      progressFill.style.width = `${Math.min(100, (st.elapsed / st.duration) * 100)}%`;
      progressText.textContent = `${formatSimTime(st.elapsed)} of ${duration(st.duration)}`;
      endBtn.textContent = st.status === 'complete' ? 'Close session' : 'End session';
      report.hidden = st.status !== 'complete';
      if (st.status === 'complete') {
        const delivered = st.requested > 0 ? (st.energy / st.requested) * 100 : 0;
        report.replaceChildren(
          h('div', { className: 'grid-final' }, 'Final score ', h('strong', {}, money(st.score))),
          h('div', {}, `Profit ${money(st.profit)} × multiplier ${st.multiplier.toFixed(2)}`),
          h('div', {}, `Delivered ${Math.round(st.energy).toLocaleString('en-US')} of ${Math.round(st.requested).toLocaleString('en-US')} MWh requested (${delivered.toFixed(1)} %)`),
          h('div', {}, `Trips ${st.trips} · ${(sc?.emergencyLabel ?? 'emergency').toLowerCase()} actuations ${st.emergencies} · time outside limits ${Math.round(st.violationSeconds / 60)} min`),
        );
      }
    },
  };
}

// ---------------------------------------------------------------- Forecast chart

export function gridForecastWidget(ctx: UiContext): Rendered {
  const canvas = h('canvas', { className: 'trend-canvas grid-canvas' });
  canvas.style.height = '220px';
  const legend = h(
    'div',
    { className: 'trend-legend' },
    h('span', { className: 'trend-pen' }, swatch('#4fa3ff'), 'Dispatch target (MWe)'),
    h('span', { className: 'trend-pen' }, swatch('#3fbf6f'), 'Generator output (MWe)'),
    h('span', { className: 'trend-pen' }, swatch('#f5b301'), 'Price ($/MWh, right axis)'),
  );
  const empty = h('p', { className: 'w-note' }, 'Start a grid session to see the dispatch forecast.');
  let actual: { t: number[]; v: number[] } = { t: [], v: [] };
  let lastFetch = 0;
  const el = h('div', { className: 'w-trend' }, empty, canvas, legend);
  new ResizeObserver(() => draw()).observe(canvas);

  function draw(): void {
    const st = gridState(ctx);
    empty.hidden = Boolean(st);
    canvas.hidden = !st;
    legend.hidden = !st;
    if (!st || !st.forecast.length) return;
    const w = canvas.clientWidth;
    const hh = canvas.clientHeight;
    if (!w || !hh) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
    if (canvas.height !== Math.round(hh * dpr)) canvas.height = Math.round(hh * dpr);
    const g = canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hh);
    const css = getComputedStyle(canvas);
    const grid = css.getPropertyValue('--trend-grid').trim() || '#2b343e';
    const text = css.getPropertyValue('--trend-text').trim() || '#8794a1';
    const pad = { l: 46, r: 40, t: 8, b: 18 };
    const pw = w - pad.l - pad.r;
    const ph = hh - pad.t - pad.b;
    const t0 = st.elapsed - 2 * 3600;
    const t1 = st.elapsed + 6 * 3600;
    const x = (t: number) => pad.l + ((t - t0) / (t1 - t0)) * pw;
    const yM = (v: number) => pad.t + ph - (v / 1050) * ph;
    const maxPrice = Math.max(100, ...st.forecast.map((f) => f.price)) * 1.1;
    const yP = (v: number) => pad.t + ph - (v / maxPrice) * ph;

    g.font = '11px system-ui, sans-serif';
    g.strokeStyle = grid;
    g.fillStyle = text;
    g.lineWidth = 1;
    g.textBaseline = 'middle';
    for (const v of [0, 250, 500, 750, 1000]) {
      const yy = Math.round(yM(v)) + 0.5;
      g.beginPath();
      g.moveTo(pad.l, yy);
      g.lineTo(pad.l + pw, yy);
      g.stroke();
      g.textAlign = 'right';
      g.fillText(String(v), pad.l - 6, yy);
    }
    g.textAlign = 'left';
    for (const v of [0, maxPrice / 2, maxPrice]) g.fillText(`$${Math.round(v)}`, pad.l + pw + 4, yP(v));
    g.textBaseline = 'alphabetic';
    for (let k = -2; k <= 6; k += 2) {
      const t = st.elapsed + k * 3600;
      const xx = x(t);
      g.textAlign = 'center';
      g.fillText(formatSimTime(Math.max(0, t)).slice(-8, -3), xx, hh - 4);
    }
    // Now line
    g.strokeStyle = text;
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(x(st.elapsed), pad.t);
    g.lineTo(x(st.elapsed), pad.t + ph);
    g.stroke();
    g.setLineDash([]);

    const steps = (key: 'target' | 'price', color: string, y: (v: number) => number) => {
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.beginPath();
      st.forecast.forEach((f, i) => {
        const xa = x(Math.max(t0, f.t));
        const xb = x(Math.min(t1, f.t + 900));
        if (i === 0) g.moveTo(xa, y(f[key]));
        else g.lineTo(xa, y(f[key]));
        g.lineTo(xb, y(f[key]));
      });
      g.stroke();
    };
    steps('price', '#f5b301', yP);
    steps('target', '#4fa3ff', yM);
    // Actual output (history)
    g.strokeStyle = '#3fbf6f';
    g.lineWidth = 2;
    g.beginPath();
    let pen = false;
    actual.t.forEach((t, i) => {
      const v = actual.v[i]!;
      if (t < t0 || !Number.isFinite(v)) return;
      if (pen) g.lineTo(x(t), yM(Math.max(0, v)));
      else g.moveTo(x(t), yM(Math.max(0, v)));
      pen = true;
    });
    g.stroke();
  }

  return {
    el,
    update() {
      const now = performance.now();
      if (now - lastFetch > 2000 && gridState(ctx)) {
        lastFetch = now;
        // History time is simulation time; grid elapsed matches it (sessions start at t = 0).
        void ctx.client.history([GRID_OUTPUT_TAG], 2 * 3600).then((s) => {
          actual = { t: s.time, v: s.values[GRID_OUTPUT_TAG] ?? [] };
        });
      }
      draw();
    },
  };
}

function swatch(color: string): HTMLElement {
  const i = h('i');
  i.style.background = color;
  return i;
}

// ---------------------------------------------------------------- Score

export function gridScoreWidget(ctx: UiContext): Rendered {
  const rows = (extras(ctx).gridScoring?.costs ?? []).map((c) => [c.key, c.label, c.key === 'revenue' ? 1 : -1] as const);
  const cells = rows.map(([k, label, sign]) => {
    const v = h('span', { className: 'w-val' });
    return { k, sign, v, row: h('div', { className: 'w-value' }, h('span', { className: 'w-label' }, label), h('span', { className: 'w-readout' }, v)) };
  });
  const profitV = h('span', { className: 'w-val' });
  const multV = h('span', { className: 'w-val' });
  const scoreV = h('span', { className: 'w-val' });
  const log = h('ol', { className: 'log-list grid-log' });
  const empty = h('p', { className: 'w-note' }, 'No grid session running.');
  const body = h(
    'div',
    { className: 'panel-body' },
    ...cells.map((c) => c.row),
    h('div', { className: 'w-value big' }, h('span', { className: 'w-label' }, 'Profit'), h('span', { className: 'w-readout' }, profitV)),
    h('div', { className: 'w-value' }, h('span', { className: 'w-label' }, 'Difficulty multiplier'), h('span', { className: 'w-readout' }, multV)),
    h('div', { className: 'w-value big' }, h('span', { className: 'w-label' }, 'Score'), h('span', { className: 'w-readout' }, scoreV)),
    h('h3', { className: 'scn-group' }, 'Shift log'),
    log,
  );
  let lastLog = '';
  return {
    el: h('div', {}, empty, body),
    update() {
      const st = gridState(ctx);
      empty.hidden = Boolean(st);
      body.hidden = !st;
      if (!st) return;
      for (const c of cells) {
        const v = st.costs.find((x) => x.key === c.k)?.value ?? 0;
        c.v.textContent = c.sign > 0 ? money(v) : v > 0 ? money(-v) : '$0';
      }
      profitV.textContent = money(st.profit);
      profitV.parentElement!.parentElement!.classList.toggle('alarm', st.profit < 0);
      multV.textContent = `× ${st.multiplier.toFixed(2)}`;
      scoreV.textContent = money(st.score);
      const key = JSON.stringify(st.log);
      if (key !== lastLog) {
        lastLog = key;
        log.replaceChildren(...[...st.log].reverse().map((e) => h('li', {}, h('time', {}, formatSimTime(e.t).replace('Day ', 'D')), e.text)));
        if (!st.log.length) log.append(h('li', {}, 'Nothing notable yet.'));
      }
    },
  };
}
