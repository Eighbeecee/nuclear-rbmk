/**
 * RBMK widgets: the rod selection map (every rod in its place in the core,
 * over the 12-zone power map), the axial power shape, the zone power map,
 * the list of selected rods, and the plant overview diagram.
 */
import type { UiContext } from '../context';
import { h, svg } from '../dom';
import { formatValue } from '../format';
import type { Rendered } from './widgets';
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

const CORE_R = 5.9;
const INNER_R = CORE_R / Math.sqrt(3);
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
const zoneTags = Array.from({ length: 12 }, (_, z) => `CORE.ZONE.${z + 1}`);

/** SVG path of zone z in core coordinates (y up), scaled by `s` and centred at (c, c). */
function zonePath(z: number, s: number, c: number): string {
  const pt = (r: number, a: number) => `${c + r * Math.cos(a) * s} ${c - r * Math.sin(a) * s}`;
  if (z < 4) {
    const a0 = (z * Math.PI) / 2;
    const a1 = a0 + Math.PI / 2;
    return `M${c} ${c} L${pt(INNER_R, a0)} A${INNER_R * s} ${INNER_R * s} 0 0 0 ${pt(INNER_R, a1)} Z`;
  }
  const a0 = ((z - 4) * Math.PI) / 4;
  const a1 = a0 + Math.PI / 4;
  return `M${pt(INNER_R, a0)} L${pt(CORE_R, a0)} A${CORE_R * s} ${CORE_R * s} 0 0 0 ${pt(CORE_R, a1)} L${pt(INNER_R, a1)} A${INNER_R * s} ${INNER_R * s} 0 0 1 ${pt(INNER_R, a0)} Z`;
}

/** Colour for a relative zone power (1 = core average): blue low, green average, red high. */
function heat(rel: number): string {
  const t = Math.max(-1, Math.min(1, (rel - 1) / 0.5));
  const hue = 120 - t * 120;
  return `hsla(${hue}, 70%, 45%, 0.35)`;
}

// ---------------------------------------------------------------- Rod selection map

export function rodMapWidget(ctx: UiContext): Rendered {
  const rods = rodsOf(ctx);
  const S = 40; // px per m
  // Size the map to the rod lattice (a few positions sit just outside the fuelled radius).
  const extent = Math.max(CORE_R, ...rods.map((r) => Math.hypot(r.x, r.y) + 0.35));
  const C = extent * S + 4;
  const root = svg('svg', { viewBox: `0 0 ${2 * C} ${2 * C}`, class: 'rodmap', role: 'group', 'aria-label': 'Rod selection map' });
  const zones = Array.from({ length: 12 }, (_, z) => {
    const p = svg('path', { d: zonePath(z, S, C), class: 'rodmap-zone' });
    root.append(p);
    return p;
  });
  root.append(svg('circle', { cx: C, cy: C, r: CORE_R * S, class: 'rodmap-edge' }));
  const R = 0.3 * S;
  const circ = 2 * Math.PI * (R - 3);
  const items = rods.map((r) => {
    const g = svg('g', { class: `rod rod-${r.kind.toLowerCase()}`, transform: `translate(${C + r.x * S} ${C - r.y * S})`, tabindex: '0', role: 'button' });
    const body = svg('circle', { r: R, class: 'rod-body' });
    // Insertion shown as a filled arc around the rod (full circle = fully inserted).
    const ins = svg('circle', { r: R - 3, class: 'rod-ins', 'stroke-dasharray': `0 ${circ}`, transform: 'rotate(-90)' });
    const title = svg('title', {});
    g.append(body, ins, title);
    const toggle = () => void ctx.client.command('rods.toggle', { i: r.i });
    g.addEventListener('click', toggle);
    g.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter' || (e as KeyboardEvent).key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
    // Regulator rods: right-click takes them to manual or back.
    g.addEventListener('contextmenu', (e) => {
      if (r.kind !== 'AR' && r.kind !== 'LAR') return;
      e.preventDefault();
      const manual = json<number[]>(ctx, 'ROD.MANUAL_REGS', []).includes(r.i);
      void ctx.client.command('rods.manual', { i: r.i, manual: !manual });
    });
    root.append(g);
    return { r, g, ins, title, last: '' };
  });
  const legend = h(
    'div',
    { className: 'rodmap-legend' },
    ...[
      ['rr', 'Manual (RR)'],
      ['ar', 'Global regulator (AR)'],
      ['lar', 'Local regulator (LAR)'],
      ['usp', 'Short absorber (USP)'],
      ['az', 'Emergency (AZ)'],
    ].map(([k, l]) => h('span', {}, h('i', { className: `rod-swatch rod-${k}` }), l)),
  );
  const note = h('p', { className: 'w-note' }, 'Click a rod to select it (up to four); rods in the chosen group are ringed too. The arc shows how far each rod is inserted. Right-click a regulator rod to take it to manual. Zones are tinted by power: blue below average, red above.');
  const el = h('div', { className: 'w-rodmap' }, root, legend, note);
  return {
    el,
    update() {
      const pos = json<number[]>(ctx, 'ROD.POS', []);
      const motion = json<number[]>(ctx, 'ROD.MOTION', []);
      const selected = new Set(json<number[]>(ctx, 'ROD.SELECTED', []));
      const driven = new Set(json<number[]>(ctx, 'ROD.DRIVEN', []));
      const manual = new Set(json<number[]>(ctx, 'ROD.MANUAL_REGS', []));
      const regMode = Number(ctx.input('REG.MODE'));
      const n = ctx.num('NI.POWER.PCT') || 1;
      zones.forEach((p, z) => p.setAttribute('fill', heat(ctx.num(zoneTags[z]!) / n)));
      for (const it of items) {
        const d = pos[it.r.i] ?? 0;
        const travel = it.r.kind === 'USP' ? 3.5 : 7;
        const auto = ((regMode === 1 && it.r.kind === 'AR') || (regMode === 2 && it.r.kind === 'LAR')) && !manual.has(it.r.i);
        const key = `${d}|${motion[it.r.i]}|${selected.has(it.r.i)}|${driven.has(it.r.i)}|${auto}`;
        if (key === it.last) continue;
        it.last = key;
        it.ins.setAttribute('stroke-dasharray', `${(d / travel) * circ} ${circ}`);
        it.g.classList.toggle('selected', selected.has(it.r.i));
        it.g.classList.toggle('driven', driven.has(it.r.i) && !selected.has(it.r.i));
        it.g.classList.toggle('moving', (motion[it.r.i] ?? 0) !== 0);
        it.g.classList.toggle('auto', auto);
        it.title.textContent = `${it.r.kind} ${it.r.label}${it.r.group ? ` (group ${it.r.group})` : ''}: ${d.toFixed(2)} m inserted${auto ? ', automatic' : ''}`;
      }
    },
  };
}

// ---------------------------------------------------------------- Selected rods

export function selectedRodsWidget(ctx: UiContext): Rendered {
  const rods = rodsOf(ctx);
  const list = h('ul', { className: 'rodsel-list' });
  const clear = h('button', { type: 'button', className: 'w-btn' }, 'Clear selection');
  clear.onclick = () => void ctx.client.command('rods.clear');
  let last = '';
  return {
    el: h('div', { className: 'w-rodsel' }, list, clear),
    update() {
      const sel = json<number[]>(ctx, 'ROD.SELECTED', []);
      const pos = json<number[]>(ctx, 'ROD.POS', []);
      const key = sel.map((i) => `${i}:${pos[i]}`).join(',');
      if (key === last) return;
      last = key;
      list.replaceChildren(
        ...(sel.length
          ? sel.map((i) => h('li', {}, h('b', {}, `${rods[i]?.kind ?? ''} ${rods[i]?.label ?? i}`), ` ${formatValue(pos[i] ?? 0, { precision: 2 })} m`))
          : [h('li', { className: 'w-note' }, 'No rods selected: click rods on the map.')]),
      );
      clear.disabled = !sel.length;
    },
  };
}

// ---------------------------------------------------------------- Axial shape

export function axialShapeWidget(ctx: UiContext): Rendered {
  const W = 260;
  const H = 230;
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'axial', role: 'img', 'aria-label': 'Axial power shape' });
  const rowH = 200 / AXIAL_DISPLAY;
  const bars = Array.from({ length: AXIAL_DISPLAY }, (_, k) => {
    const y = H - 20 - (k + 1) * rowH;
    const b = svg('rect', { x: 40, y: y + 1, height: rowH - 2, width: 0, class: 'axial-bar' });
    root.append(b);
    return b;
  });
  root.append(
    svg('line', { x1: 40 + 100, x2: 40 + 100, y1: 0, y2: H - 20, class: 'axial-avg' }),
    svg('text', { x: 4, y: 12, class: 'axial-label' }, 'Top'),
    svg('text', { x: 4, y: H - 24, class: 'axial-label' }, 'Bottom'),
    svg('text', { x: 140, y: H - 4, class: 'axial-label', 'text-anchor': 'middle' }, 'average'),
  );
  const ao = h('div', { className: 'w-value' }, h('span', { className: 'w-label' }, 'Axial offset'), h('span', { className: 'w-readout' }, h('span', { className: 'w-val' })));
  return {
    el: h('div', { className: 'w-axial' }, root, ao),
    update() {
      const shape = json<number[]>(ctx, 'CORE.AXIAL', []);
      bars.forEach((b, k) => {
        const v = shape[k] ?? 0;
        b.setAttribute('width', String(Math.max(0, Math.min(210, v * 100))));
        b.classList.toggle('high', v > 1.6);
      });
      (ao.querySelector('.w-val') as HTMLElement).textContent = `${formatValue(ctx.value('CORE.AO'), { precision: 1 })} %`;
    },
  };
}

// ---------------------------------------------------------------- Zone power map

export function zoneMapWidget(ctx: UiContext): Rendered {
  const S = 22;
  const C = CORE_R * S + 4;
  const root = svg('svg', { viewBox: `0 0 ${2 * C} ${2 * C}`, class: 'zonemap', role: 'img', 'aria-label': 'Zone power map' });
  const cells = Array.from({ length: 12 }, (_, z) => {
    const p = svg('path', { d: zonePath(z, S, C), class: 'zonemap-zone' });
    const mid = z < 4 ? { r: INNER_R * 0.55, a: Math.PI / 4 + (z * Math.PI) / 2 } : { r: (INNER_R + CORE_R) / 2, a: Math.PI / 8 + ((z - 4) * Math.PI) / 4 };
    const t = svg('text', { x: C + mid.r * Math.cos(mid.a) * S, y: C - mid.r * Math.sin(mid.a) * S + 4, class: 'zonemap-val', 'text-anchor': 'middle' });
    root.append(p, t);
    p.addEventListener('click', () => ctx.show('rods'));
    return { p, t };
  });
  const tilt = h('div', { className: 'w-note' });
  return {
    el: h('div', { className: 'w-zonemap' }, root, tilt),
    update() {
      const n = ctx.num('NI.POWER.PCT') || 1;
      cells.forEach(({ p, t }, z) => {
        const v = ctx.num(zoneTags[z]!);
        p.setAttribute('fill', heat(v / n));
        t.textContent = Number.isFinite(v) ? v.toFixed(0) : '—';
      });
      tilt.textContent = `Zone powers, % of rated. Radial tilt ${formatValue(ctx.value('CORE.TILT'), { precision: 1 })} %, left − right ${formatValue(ctx.value('CORE.TILT.LR'), { precision: 1 })} %.`;
    },
  };
}

// ---------------------------------------------------------------- Plant overview

export function rbmkMimic(ctx: UiContext): Rendered {
  const ups: (() => void)[] = [];
  const root = svg('svg', { viewBox: '0 0 1000 520', class: 'mimic', role: 'img', 'aria-label': 'Plant overview diagram' });
  const layerPipes = svg('g', {});
  const layerParts = svg('g', {});
  const layerText = svg('g', {});
  root.append(layerPipes, layerParts, layerText);
  const num = (t: string) => ctx.num(t);
  const val = (tag: string) => {
    const def = ctx.tags.get(tag);
    return `${formatValue(ctx.value(tag), def)}${def?.unit ? ` ${def.unit}` : ''}`;
  };
  const pipe = (pts: [number, number][], kind: string, flowing: () => boolean, width = 7) => {
    const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
    const flow = svg('path', { d, class: `pipe-flow ${kind}`, 'stroke-width': Math.max(2, width - 3) });
    layerPipes.append(svg('path', { d, class: `pipe ${kind}`, 'stroke-width': width }), flow);
    ups.push(() => flow.classList.toggle('on', flowing()));
  };
  const text = (x: number, y: number, fn: () => string, cls = 'mv', anchor = 'middle') => {
    const t = svg('text', { x, y, class: cls, 'text-anchor': anchor });
    layerText.append(t);
    ups.push(() => (t.textContent = fn()));
  };
  const label = (x: number, y: number, s: string, anchor = 'middle') => layerText.append(svg('text', { x, y, class: 'ml', 'text-anchor': anchor }, s));
  const clickable = (el: SVGElement, screen: string, title: string) => {
    el.classList.add('clickable');
    el.append(svg('title', {}, title));
    el.addEventListener('click', () => ctx.show(screen));
  };

  // Reactor.
  const core = svg('g', {});
  const vessel = svg('rect', { x: 400, y: 300, width: 200, height: 150, rx: 10, class: 'shell' });
  const stack = svg('rect', { x: 415, y: 315, width: 170, height: 120, rx: 4, class: 'core' });
  core.append(vessel, stack);
  for (let k = 0; k < 9; k++) core.append(svg('line', { x1: 430 + k * 18, x2: 430 + k * 18, y1: 320, y2: 430, class: 'rod' }));
  clickable(core, 'reactor', 'Reactor');
  layerParts.append(core);
  label(500, 292, 'Reactor');
  text(500, 474, () => `${val('NI.POWER.PCT')} · ${val('NI.POWER.MW')}`);
  text(500, 494, () => `ORM ${val('ROD.ORM')} · ${String(ctx.value('CORE.DESIGN') ?? '')}`, 'ms');
  ups.push(() => stack.setAttribute('fill', `hsl(${Math.max(0, 30 - num('NI.POWER.PCT') * 0.3)}, 70%, ${25 + Math.min(30, num('NI.POWER.PCT') * 0.3)}%)`));

  for (const side of [0, 1] as const) {
    const n = side + 1;
    const xs = side ? (x: number) => 1000 - x : (x: number) => x;
    const flowing = () => num(`LOOP.${n}.FLOW`) > 50;
    // Drum separator (two per loop, drawn as one) with its water level.
    const dx = side ? 640 : 90;
    const drum = svg('g', {});
    const clipId = `drumclip${n}`;
    const water = svg('rect', { x: dx, y: 70, width: 270, height: 0, class: 'water', 'clip-path': `url(#${clipId})` });
    drum.append(svg('clipPath', { id: clipId }, svg('rect', { x: dx, y: 70, width: 270, height: 60, rx: 30 })), water, svg('rect', { x: dx, y: 70, width: 270, height: 60, rx: 30, class: 'shell' }));
    clickable(drum, 'circulation', `Loop ${n} drum separators`);
    layerParts.append(drum);
    ups.push(() => {
      const f = Math.max(0, Math.min(1, num(`DRUM.${n}.LEVEL`) / 100));
      water.setAttribute('y', String(70 + 60 * (1 - f)));
      water.setAttribute('height', String(60 * f));
    });
    label(xs(200), 60, `Drum separators, loop ${n}`);
    text(xs(225), 105, () => `${val(`DRUM.${n}.PRESS`)} · ${val(`DRUM.${n}.LEVEL`)}`);

    // Risers (core to drum), downcomer, pumps, header back to the core.
    pipe([[side ? 570 : 430, 300], [side ? 570 : 430, 255], [xs(260), 255], [xs(260), 130]], 'hot', flowing);
    pipe([[xs(110), 130], [xs(110), 470], [xs(150), 470]], 'cold', flowing);
    pipe([[xs(150), 470], [xs(370), 470], [xs(370), 430], [side ? 600 : 400, 430]], 'cold', flowing);
    for (let k = 0; k < 4; k++) {
      const p = n === 1 ? k + 1 : k + 5;
      const cx = xs(175 + k * 55);
      const pump = svg('g', {});
      pump.append(svg('circle', { cx, cy: 470, r: 15, class: 'pump' }), svg('path', { d: side ? `M${cx + 7} ${462} L${cx - 9} ${470} L${cx + 7} ${478} Z` : `M${cx - 7} ${462} L${cx + 9} ${470} L${cx - 7} ${478} Z`, class: 'pump-tri' }));
      clickable(pump, 'circulation', `MCP ${p}`);
      layerParts.append(pump);
      ups.push(() => pump.classList.toggle('running', num(`MCP.${p}.SPEED`) > 50));
      label(cx, 502, `MCP ${p}`);
    }
    text(xs(240), 446, () => `${val(`LOOP.${n}.FLOW`)} · x ${val(`LOOP.${n}.QUALITY`)}`, 'ms');
    // Feedwater into the drum.
    pipe([[xs(320), 300], [xs(320), 130]], 'feed', () => num(`FW.${n}.FLOW`) > 5, 5);
    text(xs(320), 318, () => `Feed ${val(`FW.${n}.FLOW`)}`, 'ms');
    // Steam to the header.
    pipe([[xs(345), 75], [xs(345), 40], [side ? 560 : 440, 40]], 'steam', () => num(`STEAM.${n}.FLOW`) > 5);
  }

  // Turbines and BRU-K.
  for (const k of [1, 2] as const) {
    const x = k === 1 ? 405 : 515;
    const tg = svg('path', { d: `M${x} 120 L${x + 80} 105 L${x + 80} 175 L${x} 160 Z`, class: 'turbine' });
    clickable(tg, 'turbines', `Turbine-generator ${k}`);
    layerParts.append(tg);
    ups.push(() => tg.classList.toggle('on', Boolean(ctx.value(`TG.${k}.ONLINE`))));
    pipe([[x + 40, 40], [x + 40, 112]], 'steam', () => num(`TG.${k}.STEAM`) > 5, 5);
    label(x + 40, 195, `TG ${k}`);
    text(x + 40, 213, () => val(`TG.${k}.MWE`));
  }
  pipe([[440, 40], [560, 40]], 'steam', () => num('STEAM.1.FLOW') + num('STEAM.2.FLOW') > 5);
  text(500, 28, () => `Header ${val('HDR.PRESS')}`, 'ms');
  text(500, 236, () => `${val('GEN.MWE')} · BRU-K ${val('BRUK.POS')}`, 'ms');

  return {
    el: h('div', { className: 'w-mimic' }, root),
    update() {
      for (const u of ups) u();
    },
  };
}
