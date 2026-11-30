/**
 * The retro RBMK desk: the rod light panel (a lamp and a selection key for
 * every rod, in its lattice place), the 211-dial rod position panel, and the
 * zone power panel (twelve edgewise meters laid out like the zones).
 */
import type { UiContext } from '../context';
import { h, svg } from '../dom';
import { formatValue } from '../format';
import type { Rendered } from '../modern/widgets';
import { AXIAL_DISPLAY } from '../../sim/params';

interface RodInfo {
  i: number;
  x: number;
  y: number;
  zone: number;
  kind: string;
  group: number;
  label: string;
}

const rodsOf = (ctx: UiContext) => ((ctx.meta.extras ?? {}) as { rods?: RodInfo[] }).rods ?? [];
const json = <T,>(ctx: UiContext, tag: string, fallback: T): T => {
  const v = ctx.value(tag);
  if (typeof v !== 'string' || !v) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
};
const travel = (kind: string) => (kind === 'USP' ? 3.5 : 7);
/** Needle sweep of the rod position dials, degrees (a stop separates fully in from fully out). */
const DIAL_SWEEP = 330;
const isRegulator = (r: RodInfo) => r.kind === 'AR' || r.kind === 'LAR';

/** Lattice layout: rod positions on a grid of `pitch` m, as columns and rows from the top left. */
function lattice(rods: RodInfo[]) {
  let pitch = Infinity;
  for (let a = 0; a < rods.length; a++) {
    for (let b = a + 1; b < rods.length; b++) {
      const d = Math.max(Math.abs(rods[a]!.x - rods[b]!.x), Math.abs(rods[a]!.y - rods[b]!.y));
      if (d > 1e-6) pitch = Math.min(pitch, d);
    }
  }
  if (!Number.isFinite(pitch)) pitch = 1;
  const xs = rods.map((r) => Math.round(r.x / pitch));
  const ys = rods.map((r) => Math.round(r.y / pitch));
  const x0 = Math.min(...xs);
  const y1 = Math.max(...ys);
  return {
    cols: Math.max(...xs) - x0 + 1,
    rows: y1 - Math.min(...ys) + 1,
    at: (k: number) => ({ col: xs[k]! - x0, row: y1 - ys[k]! }),
  };
}

/** The present indication for a rod, by the classic lamp scheme. */
function rodLamp(r: RodInfo, d: number, moving: boolean, selected: boolean, az5: boolean): string {
  if (r.kind === 'AZ' && az5) return 'red';
  if (moving) return 'amber';
  if (selected) return 'white';
  if (d <= 0.005) return r.kind === 'AZ' ? 'az' : 'green';
  if (d >= travel(r.kind) - 0.005) return 'red';
  return 'off';
}

// ---------------------------------------------------------------- Rod light panel

export function rodLightPanel(ctx: UiContext): Rendered {
  const rods = rodsOf(ctx);
  const lat = lattice(rods);
  const P = 26; // px per lattice position
  const W = lat.cols * P + 16;
  const H = lat.rows * P + 16;
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'rw-mosaic', role: 'group', 'aria-label': 'Rod light panel' });
  root.append(svg('rect', { x: 1, y: 1, width: W - 2, height: H - 2, rx: 6, class: 'rw-mosaic-bg' }));
  const items = rods.map((r, k) => {
    const { col, row } = lat.at(k);
    const cx = 8 + col * P + P / 2;
    const cy = 8 + row * P + P / 2;
    const g = svg('g', { class: `rw-cell kind-${r.kind.toLowerCase()}`, transform: `translate(${cx} ${cy})`, tabindex: '0', role: 'button' });
    // A square tile, as on the classic mosaic: a bezel, a square lens and the selection key below it.
    const ring = svg('rect', { x: -11.5, y: -11.5, width: 23, height: 23, rx: 1.5, class: 'rw-cell-ring' });
    const lens = svg('rect', { x: -8.5, y: -9, width: 17, height: 13.5, rx: 1, class: 'rw-cell-lens' });
    const key = svg('rect', { x: -7, y: 6.5, width: 14, height: 3.2, rx: 0.8, class: 'rw-cell-key' });
    const title = svg('title', {});
    g.append(ring, lens, key, title);
    const toggle = () => void ctx.client.command('rods.toggle', { i: r.i });
    g.addEventListener('click', toggle);
    g.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter' || (e as KeyboardEvent).key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
    g.addEventListener('contextmenu', (e) => {
      if (!isRegulator(r)) return;
      e.preventDefault();
      const manual = json<number[]>(ctx, 'ROD.MANUAL_REGS', []).includes(r.i);
      void ctx.client.command('rods.manual', { i: r.i, manual: !manual });
    });
    root.append(g);
    return { r, g, lens, title, last: '' };
  });
  const legend = h(
    'div',
    { className: 'rw-mosaic-legend' },
    ...[
      ['white', 'Selected, or in the chosen group'],
      ['green', 'Upper limit (withdrawn)'],
      ['red', 'Lower limit (inserted)'],
      ['amber', 'Moving'],
      ['off', 'In between'],
      ['az', 'Emergency rod cocked'],
    ].map(([c, l]) => h('span', {}, h('i', { className: `rw-swatch ${c}` }), l)),
    h('span', {}, h('i', { className: 'rw-swatch off auto' }), 'Regulator rod in automatic'),
  );
  const note = h('p', { className: 'w-note' }, 'Press a rod’s key (click the lamp) to select it, up to four. The lamps of the rods the drive will move light white: the selection, or the whole group chosen on the selector. Right-click a regulator rod to take it to manual. Emergency rods all light red on AZ-5.');
  const el = h('div', { className: 'rw-desk rw-wide' }, root, legend, note);
  return {
    el,
    update() {
      const pos = json<number[]>(ctx, 'ROD.POS', []);
      const motion = json<number[]>(ctx, 'ROD.MOTION', []);
      // The rods the drive buttons will move: the selection, or every rod of the chosen group.
      const selected = new Set(json<number[]>(ctx, 'ROD.DRIVEN', []));
      const manual = new Set(json<number[]>(ctx, 'ROD.MANUAL_REGS', []));
      const regMode = Number(ctx.input('REG.MODE'));
      const az5 = Boolean(ctx.value('AZ5.ACTIVE'));
      for (const it of items) {
        const d = pos[it.r.i] ?? 0;
        const auto = ((regMode === 1 && it.r.kind === 'AR') || (regMode === 2 && it.r.kind === 'LAR')) && !manual.has(it.r.i);
        const lampCls = rodLamp(it.r, d, (motion[it.r.i] ?? 0) !== 0, selected.has(it.r.i), az5);
        const key = `${lampCls}|${auto}|${d.toFixed(2)}`;
        if (key === it.last) continue;
        it.last = key;
        it.lens.setAttribute('class', `rw-cell-lens ${lampCls}`);
        it.g.classList.toggle('auto', auto);
        it.title.textContent = `${it.r.kind} ${it.r.label}${it.r.group ? ` (group ${it.r.group})` : ''}: ${d.toFixed(2)} m${auto ? ', automatic' : ''}`;
      }
    },
  };
}

// ---------------------------------------------------------------- 211-dial rod position panel

export function rodDialPanel(ctx: UiContext): Rendered {
  const rods = rodsOf(ctx);
  const lat = lattice(rods);
  const P = 26;
  const W = lat.cols * P + 16;
  const H = lat.rows * P + 16;
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'rw-dials', role: 'img', 'aria-label': 'Rod position dials' });
  root.append(svg('rect', { x: 1, y: 1, width: W - 2, height: H - 2, rx: 6, class: 'rw-dials-bg' }));
  const items = rods.map((r, k) => {
    const { col, row } = lat.at(k);
    const g = svg('g', { class: `rw-pdial kind-${r.kind.toLowerCase()}`, transform: `translate(${8 + col * P + P / 2} ${8 + row * P + P / 2})` });
    const [sx, sy] = [Math.sin((DIAL_SWEEP * Math.PI) / 180), -Math.cos((DIAL_SWEEP * Math.PI) / 180)];
    g.append(svg('circle', { r: 11.5, class: 'rw-pdial-face' }), svg('line', { x1: 0, y1: -11.5, x2: 0, y2: -8.5, class: 'rw-pdial-zero' }), svg('line', { x1: sx * 11.5, y1: sy * 11.5, x2: sx * 8.5, y2: sy * 8.5, class: 'rw-pdial-stop' }));
    const needle = svg('line', { x1: 0, y1: 2, x2: 0, y2: -10, class: 'rw-pdial-needle' });
    const title = svg('title', {});
    g.append(needle, svg('circle', { r: 1.6, class: 'rw-pdial-hub' }), title);
    root.append(g);
    return { r, needle, title, last: NaN };
  });
  const note = h(
    'p',
    { className: 'w-note' },
    'One dial per rod, in its place in the core. The needle turns clockwise from the red mark at the top as the rod goes in, to the black stop when fully inserted (7 m; 3.5 m for the short absorbers, which enter from below).',
  );
  const el = h('div', { className: 'w-roddials rw-wide' }, root, note);
  return {
    el,
    update() {
      const pos = json<number[]>(ctx, 'ROD.POS', []);
      for (const it of items) {
        const d = pos[it.r.i] ?? 0;
        if (d === it.last) continue;
        it.last = d;
        it.needle.setAttribute('transform', `rotate(${(Math.min(1, d / travel(it.r.kind)) * DIAL_SWEEP).toFixed(1)})`);
        it.title.textContent = `${it.r.kind} ${it.r.label}: ${d.toFixed(2)} m`;
      }
    },
  };
}

// ---------------------------------------------------------------- Zone power panel

/** Grid cell (row, column) of each zone on a 4 × 4 panel: the inner four in the middle, the outer eight around them. */
const ZONE_CELLS: [number, number][] = [
  [1, 2],
  [1, 1],
  [2, 1],
  [2, 2],
  [1, 3],
  [0, 2],
  [0, 1],
  [1, 0],
  [2, 0],
  [3, 1],
  [3, 2],
  [2, 3],
];

export function zonePowerPanel(ctx: UiContext): Rendered {
  const MAX = 150;
  const meters = ZONE_CELLS.map(([row, col], z) => {
    const tag = `CORE.ZONE.${z + 1}`;
    const face = svg('svg', { viewBox: '0 0 40 104', class: 'rw-zmeter-svg', role: 'img', 'aria-label': `Zone ${z + 1} power` });
    face.append(svg('rect', { x: 1, y: 1, width: 38, height: 102, rx: 3, class: 'rw-face' }));
    const y = (v: number) => 96 - (Math.min(MAX, Math.max(0, v)) / MAX) * 88;
    for (let v = 0; v <= MAX; v += 10) {
      const major = v % 50 === 0;
      face.append(svg('line', { x1: 4, x2: major ? 15 : 10, y1: y(v), y2: y(v), class: major ? 'rw-tick major' : 'rw-tick' }));
      if (major) face.append(svg('text', { x: 18, y: y(v) + 3, class: 'rw-tick-label' }, String(v)));
    }
    face.append(svg('rect', { x: 4, y: y(MAX), width: 4, height: y(110) - y(MAX), class: 'rw-zone alarm-band' }));
    const pointer = svg('path', { d: 'M36 0 L28 -4 L28 4 Z', class: 'rw-pointer' });
    face.append(pointer);
    const readout = h('div', { className: 'rw-window small' });
    const el = h('div', { className: 'rw-zmeter', title: tag }, h('div', { className: 'rw-zmeter-plate' }, `Z${z + 1}`), face, readout);
    el.style.gridRow = String(row + 1);
    el.style.gridColumn = String(col + 1);
    return { tag, pointer, readout, el, y };
  });
  const tilt = h('div', { className: 'rw-window' });
  const panel = h('div', { className: 'rw-zpanel' }, ...meters.map((m) => m.el));
  const el = h(
    'div',
    { className: 'w-zonepanel rw-wide' },
    panel,
    h('div', { className: 'rw-zpanel-foot' }, h('div', { className: 'rw-plate' }, 'Radial tilt'), tilt),
    h('p', { className: 'w-note' }, 'Zone power, % of rated, laid out as the zones sit in the core: the inner four in the middle, the outer eight around them (north at the top).'),
  );
  return {
    el,
    update() {
      for (const m of meters) {
        const v = ctx.num(m.tag);
        m.pointer.setAttribute('transform', `translate(0 ${m.y(Number.isFinite(v) ? v : 0)})`);
        m.readout.textContent = formatValue(ctx.value(m.tag), ctx.tags.get(m.tag));
      }
      tilt.textContent = `${formatValue(ctx.value('CORE.TILT'), ctx.tags.get('CORE.TILT'))} %`;
    },
  };
}

/** Engraved black label plate. */
const plate = (text: string) => h('div', { className: 'rw-plate' }, text);

// ---------------------------------------------------------------- Selected rods

/** Four rod-selection registers (rod number and position windows) and a pushbutton to clear them. */
export function selectedRodsPanel(ctx: UiContext): Rendered {
  const rods = rodsOf(ctx);
  const slots = [0, 1, 2, 3].map((k) => {
    const name = h('div', { className: 'rw-window rw-sel-name' });
    const pos = h('div', { className: 'rw-window rw-sel-pos' });
    const lamp = h('div', { className: 'rw-lamp-lens mini amber-lens' });
    const el = h('div', { className: 'rw-sel-slot' }, h('div', { className: 'rw-sel-num' }, String(k + 1)), lamp, name, pos);
    return { name, pos, lamp, el };
  });
  const cap = h('span', { className: 'rw-cap' });
  const clear = h('button', { type: 'button', className: 'rw-push normal', ariaLabel: 'Clear selection' }, cap);
  clear.onclick = () => void ctx.client.command('rods.clear');
  const el = h(
    'div',
    { className: 'rw-selrods rw-wide' },
    plate('Selected rods'),
    h('div', { className: 'rw-sel-grid' }, ...slots.map((s) => s.el)),
    h('div', { className: 'rw-button rw-sel-clear' }, plate('Clear selection'), clear),
  );
  let last = '';
  return {
    el,
    update() {
      const sel = json<number[]>(ctx, 'ROD.SELECTED', []);
      const pos = json<number[]>(ctx, 'ROD.POS', []);
      const key = sel.map((i) => `${i}:${(pos[i] ?? 0).toFixed(2)}`).join(',');
      if (key === last) return;
      last = key;
      slots.forEach((s, k) => {
        const i = sel[k];
        const r = i === undefined ? undefined : rods[i];
        s.name.textContent = r ? `${r.kind} ${r.label}` : '- - -';
        s.pos.textContent = i === undefined ? '-.--' : `${(pos[i] ?? 0).toFixed(2)}`;
        s.lamp.classList.toggle('on', i !== undefined);
      });
      el.classList.toggle('empty', !sel.length);
    },
  };
}

// ---------------------------------------------------------------- Axial power meters

/** Sixteen horizontal edgewise meters, one per axial level, on one face: the axial power shape. */
export function axialMeters(ctx: UiContext): Rendered {
  const N = AXIAL_DISPLAY;
  const W = 300;
  const ROW = 208 / N;
  const top = 26;
  const H = top + N * ROW + 8;
  const x0 = 46;
  const x1 = W - 14;
  const MAX = 2;
  const x = (v: number) => x0 + (Math.max(0, Math.min(MAX, v)) / MAX) * (x1 - x0);
  const face = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'rw-axial-svg', role: 'img', 'aria-label': 'Axial power shape' });
  face.append(svg('rect', { x: 2, y: 2, width: W - 4, height: H - 4, rx: 4, class: 'rw-face' }));
  for (let v = 0; v <= MAX + 1e-9; v += 0.25) {
    const major = Math.abs(v * 2 - Math.round(v * 2)) < 1e-9;
    face.append(svg('line', { x1: x(v), x2: x(v), y1: top - (major ? 10 : 6), y2: top - 2, class: major ? 'rw-tick major' : 'rw-tick' }));
    if (major) face.append(svg('text', { x: x(v), y: top - 13, class: 'rw-tick-label', 'text-anchor': 'middle' }, v.toFixed(1)));
  }
  face.append(svg('line', { x1: x(1), x2: x(1), y1: top, y2: top + N * ROW, class: 'rw-axial-avg' }));
  face.append(svg('rect', { x: x(1.6), y: top, width: x(MAX) - x(1.6), height: N * ROW, class: 'rw-zone alarm-band faint' }));
  const pointers = Array.from({ length: N }, (_, k) => {
    // Level k counts from the bottom; the top of the core is at the top of the face.
    const y = top + (N - 1 - k) * ROW + ROW / 2;
    face.append(svg('line', { x1: x0, x2: x1, y1: y, y2: y, class: 'rw-axial-track' }));
    face.append(svg('text', { x: x0 - 6, y: y + 3, class: 'rw-tick-label', 'text-anchor': 'end' }, String(k + 1)));
    const p = svg('rect', { x: -1.5, y: y - 5.5, width: 3, height: 11, class: 'rw-pointer' });
    face.append(p);
    return p;
  });
  face.append(svg('text', { x: 8, y: top + 8, class: 'rw-axial-end' }, 'TOP'), svg('text', { x: 8, y: top + N * ROW - 2, class: 'rw-axial-end' }, 'BTM'));
  const ao = h('div', { className: 'rw-window' });
  const el = h(
    'div',
    { className: 'rw-axial rw-wide' },
    plate('Axial power (relative to average)'),
    face,
    h('div', { className: 'rw-axial-foot' }, plate('Axial offset'), ao),
  );
  return {
    el,
    update() {
      const shape = json<number[]>(ctx, 'CORE.AXIAL', []);
      pointers.forEach((p, k) => p.setAttribute('transform', `translate(${x(shape[k] ?? 0)} 0)`));
      ao.textContent = `${formatValue(ctx.value('CORE.AO'), { precision: 1 })} %`;
    },
  };
}
