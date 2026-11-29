import type { Series } from '../../engine/history';
import type { TagDef } from '../../engine/types';

export const TREND_COLORS = ['#f5b301', '#4fa3ff', '#3fbf6f', '#ff6b9a', '#b48cff', '#ff8a3d'];

/**
 * Minimal canvas trend for the debug view. Each series is scaled to its own
 * tag range (min/max metadata, or its data extent), so mixed units share a plot.
 * Log tags are drawn on a log scale.
 * M5 replaces this with the full trend widget.
 */
export function drawTrend(canvas: HTMLCanvasElement, series: Series, defs: TagDef[], span: number): void {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const pad = { l: 6, r: 6, t: 8, b: 18 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  // Grid
  ctx.strokeStyle = '#2b343e';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = Math.round(pad.t + (ph * i) / 4) + 0.5;
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(pad.l + pw, y);
    ctx.stroke();
  }

  const times = series.time;
  if (times.length < 2) return;
  const tEnd = times[times.length - 1]!;
  const tStart = tEnd - span;
  const x = (t: number) => pad.l + ((t - tStart) / span) * pw;

  // Time axis labels (minutes/hours ago)
  ctx.fillStyle = '#8592a0';
  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText(`-${formatSpan(span)}`, pad.l, h - 4);
  ctx.textAlign = 'right';
  ctx.fillText('now', pad.l + pw, h - 4);

  defs.forEach((def, i) => {
    const raw = series.values[def.id];
    if (!raw) return;
    // Log tags are plotted as log10 over their decade range.
    const tf = def.log ? (v: number) => (v > 0 ? Math.log10(v) : NaN) : (v: number) => v;
    const vals = raw.map(tf);
    let lo = def.min !== undefined ? tf(def.min) : undefined;
    let hi = def.max !== undefined ? tf(def.max) : undefined;
    if (lo === undefined || hi === undefined || !Number.isFinite(lo) || !Number.isFinite(hi)) {
      const finite = vals.filter(Number.isFinite);
      if (!finite.length) return;
      lo = Math.min(...finite);
      hi = Math.max(...finite);
    }
    if (!(hi > lo)) {
      hi = lo + 1;
      lo = lo - 1;
    }
    const yLo = lo;
    const ySpan = hi - lo;
    const y = (v: number) => pad.t + ph - Math.min(1.02, Math.max(-0.02, (v - yLo) / ySpan)) * ph;

    ctx.strokeStyle = TREND_COLORS[i % TREND_COLORS.length]!;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let pen = false;
    for (let k = 0; k < vals.length; k++) {
      const v = vals[k]!;
      const t = times[k]!;
      if (!Number.isFinite(v) || t < tStart) {
        pen = false;
        continue;
      }
      if (pen) ctx.lineTo(x(t), y(v));
      else ctx.moveTo(x(t), y(v));
      pen = true;
    }
    ctx.stroke();
  });
}

export function formatSpan(seconds: number): string {
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${Math.round(seconds / 3600)} h`;
}
