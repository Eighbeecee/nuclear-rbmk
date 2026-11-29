/** Trend charts: canvas line plots of the history buffer, with axes, legend and hover readout. */
import type { Series } from '../../engine/history';
import type { UiContext } from '../context';
import { h } from '../dom';
import { formatValue } from '../format';
import type { Widget } from '../layout/types';

export const PEN_COLORS = ['#4fa3ff', '#f5b301', '#3fbf6f', '#ff6b9a', '#b48cff', '#ff8a3d'];
export const TREND_SPANS = [
  { s: 300, label: '5 min' },
  { s: 1800, label: '30 min' },
  { s: 3600 * 4, label: '4 h' },
  { s: 3600 * 24, label: '24 h' },
  { s: 3600 * 48, label: '48 h' },
];

type TrendDef = Extract<Widget, { kind: 'trend' }>;

/** Nice tick values covering [lo, hi]. */
function ticks(lo: number, hi: number, count = 4): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

function timeLabel(secondsAgo: number): string {
  if (secondsAgo <= 0) return 'now';
  if (secondsAgo < 3600) return `−${Math.round(secondsAgo / 60)} min`;
  return `−${+(secondsAgo / 3600).toFixed(1)} h`;
}

export class TrendChart {
  readonly el: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly legendItems: { tag: string; val: HTMLElement }[];
  private series: Series | undefined;
  private span = 1800;
  private hoverX: number | undefined;

  constructor(
    private readonly ctx: UiContext,
    readonly def: TrendDef,
  ) {
    this.canvas = h('canvas', { className: 'trend-canvas' });
    this.canvas.style.height = `${def.height ?? 170}px`;
    const legend = h('div', { className: 'trend-legend' });
    this.legendItems = def.pens.map((p, i) => {
      const td = ctx.tags.get(p.tag);
      const val = h('span', { className: 'trend-val' });
      const sw = h('i');
      // Themes can override pen colours with --pen-1 … --pen-6.
      sw.style.background = `var(--pen-${(i % PEN_COLORS.length) + 1}, ${PEN_COLORS[i % PEN_COLORS.length]})`;
      legend.append(h('span', { className: 'trend-pen' }, sw, p.label ?? td?.label ?? p.tag, ' ', val));
      return { tag: p.tag, val };
    });
    this.el = h('div', { className: 'w-trend' }, h('div', { className: 'trend-title' }, def.title, def.unit ? h('span', { className: 'w-unit' }, def.unit) : null), this.canvas, legend);
    this.canvas.addEventListener('pointermove', (e) => {
      this.hoverX = e.offsetX;
      this.draw();
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.hoverX = undefined;
      this.draw();
    });
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }

  get channels(): string[] {
    return this.def.pens.map((p) => p.tag);
  }

  setData(series: Series, span: number): void {
    this.series = series;
    this.span = span;
    this.draw();
  }

  updateLegend(): void {
    for (const it of this.legendItems) it.val.textContent = formatValue(this.ctx.value(it.tag), this.ctx.tags.get(it.tag));
  }

  draw(): void {
    const c = this.canvas;
    const w = c.clientWidth;
    const hgt = c.clientHeight;
    if (!w || !hgt) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hgt * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(hgt * dpr);
    }
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hgt);
    const css = getComputedStyle(c);
    const grid = css.getPropertyValue('--trend-grid').trim() || '#2b343e';
    const text = css.getPropertyValue('--trend-text').trim() || '#8592a0';
    const penColor = (i: number) =>
      css.getPropertyValue(`--pen-${(i % PEN_COLORS.length) + 1}`).trim() || PEN_COLORS[i % PEN_COLORS.length]!;

    const pad = { l: 48, r: 8, t: 6, b: 18 };
    const pw = w - pad.l - pad.r;
    const ph = hgt - pad.t - pad.b;
    const s = this.series;
    const times = s?.time ?? [];
    const tEnd = times.length ? times[times.length - 1]! : 0;
    const tStart = tEnd - this.span;
    const log = Boolean(this.def.log);
    const tf = (v: number) => (log ? (v > 0 ? Math.log10(v) : NaN) : v);

    // Values per pen, scaled and transformed.
    const pens = this.def.pens.map((p) => (s?.values[p.tag] ?? []).map((v) => tf(v * (p.scale ?? 1))));
    let lo = this.def.min !== undefined ? tf(this.def.min) : Infinity;
    let hi = this.def.max !== undefined ? tf(this.def.max) : -Infinity;
    if (this.def.min === undefined || this.def.max === undefined) {
      let dlo = Infinity;
      let dhi = -Infinity;
      pens.forEach((vals) =>
        vals.forEach((v, k) => {
          if (Number.isFinite(v) && times[k]! >= tStart) {
            dlo = Math.min(dlo, v);
            dhi = Math.max(dhi, v);
          }
        }),
      );
      if (!Number.isFinite(dlo)) {
        dlo = 0;
        dhi = 1;
      }
      const padding = Math.max((dhi - dlo) * 0.1, Math.abs(dhi) * 0.002, 0.05);
      if (this.def.min === undefined) lo = dlo - padding;
      if (this.def.max === undefined) hi = dhi + padding;
    }
    if (!(hi > lo)) hi = lo + 1;
    const x = (t: number) => pad.l + ((t - tStart) / this.span) * pw;
    const y = (v: number) => pad.t + ph - ((v - lo) / (hi - lo)) * ph;

    // Grid and axes
    g.font = '11px system-ui, sans-serif';
    g.lineWidth = 1;
    g.strokeStyle = grid;
    g.fillStyle = text;
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    const yt = log ? Array.from({ length: Math.floor(hi) - Math.ceil(lo) + 1 }, (_, i) => Math.ceil(lo) + i) : ticks(lo, hi);
    for (const v of yt) {
      const yy = Math.round(y(v)) + 0.5;
      g.beginPath();
      g.moveTo(pad.l, yy);
      g.lineTo(pad.l + pw, yy);
      g.stroke();
      g.fillText(log ? `1e${v}` : formatTick(v), pad.l - 6, yy);
    }
    g.textBaseline = 'alphabetic';
    for (let i = 0; i <= 4; i++) {
      const t = tStart + (this.span * i) / 4;
      const xx = Math.round(x(t)) + 0.5;
      g.beginPath();
      g.moveTo(xx, pad.t);
      g.lineTo(xx, pad.t + ph);
      g.stroke();
      g.textAlign = i === 0 ? 'left' : i === 4 ? 'right' : 'center';
      g.fillText(timeLabel(tEnd - t), xx, hgt - 4);
    }

    // Pens
    g.save();
    g.beginPath();
    g.rect(pad.l, pad.t, pw, ph);
    g.clip();
    pens.forEach((vals, i) => {
      g.strokeStyle = penColor(i);
      g.lineWidth = 1.75;
      g.beginPath();
      let pen = false;
      for (let k = 0; k < vals.length; k++) {
        const v = vals[k]!;
        const t = times[k]!;
        if (!Number.isFinite(v) || t < tStart - this.span * 0.01) {
          pen = false;
          continue;
        }
        if (pen) g.lineTo(x(t), y(v));
        else g.moveTo(x(t), y(v));
        pen = true;
      }
      g.stroke();
    });
    g.restore();

    // Hover readout
    if (this.hoverX !== undefined && times.length && this.hoverX >= pad.l) {
      const t = tStart + ((this.hoverX - pad.l) / pw) * this.span;
      let k = 0;
      while (k < times.length - 1 && times[k + 1]! <= t) k++;
      const xx = x(times[k]!);
      g.strokeStyle = text;
      g.setLineDash([3, 3]);
      g.beginPath();
      g.moveTo(xx, pad.t);
      g.lineTo(xx, pad.t + ph);
      g.stroke();
      g.setLineDash([]);
      const lines = this.def.pens.map((p, i) => {
        const raw = s?.values[p.tag]?.[k];
        const td = this.ctx.tags.get(p.tag);
        return { color: penColor(i), text: `${raw === undefined ? '—' : formatValue(raw, td)}` };
      });
      g.textAlign = 'left';
      g.textBaseline = 'top';
      const bx = Math.min(xx + 6, pad.l + pw - 90);
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillRect(bx - 3, pad.t + 2, 92, lines.length * 14 + 18);
      g.fillStyle = '#fff';
      g.fillText(timeLabel(tEnd - times[k]!), bx, pad.t + 4);
      lines.forEach((l, i) => {
        g.fillStyle = l.color;
        g.fillText(l.text, bx, pad.t + 18 + i * 14);
      });
    }
  }
}

function formatTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  if (a >= 10) return +v.toFixed(1) + '';
  return +v.toFixed(2) + '';
}

/** The trend charts on one screen, refreshed together from the history buffer. */
export class TrendRegistry {
  private readonly charts: TrendChart[] = [];
  private busy = false;

  add(chart: TrendChart): void {
    this.charts.push(chart);
  }

  get size(): number {
    return this.charts.length;
  }

  async refresh(ctx: UiContext, span: number): Promise<void> {
    if (this.busy || !this.charts.length) return;
    this.busy = true;
    try {
      const channels = [...new Set(this.charts.flatMap((c) => c.channels))];
      const series = await ctx.client.history(channels, span);
      for (const c of this.charts) c.setData(series, span);
    } finally {
      this.busy = false;
    }
  }
}
