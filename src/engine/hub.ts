/**
 * Connects one simulation host to any number of UI ports (browser windows, and
 * shared-session peers bridged in by the host window). Frames go to every
 * port; request replies (history, save, load, errors) go only to the port
 * that asked. Used by both the shared worker (multi-window) and the dedicated
 * worker (single window).
 *
 * Two things matter once several people share a plant:
 * - Momentary buttons are held per port: a button stays pressed while any port
 *   holds it, and a port that disconnects releases what it held. Two people
 *   cannot leave a rod drive stuck on.
 * - A port can be named (`identify`); its actions then go to the event log
 *   under that name ("Anna: Reactor trip").
 */
import { SimHost, type HostOptions } from './host';
import type { AttachPort, FromSim, ToSim } from './protocol';
import type { InitialCondition, InputDef, InputValue, PlantModel } from './types';
import { INITIAL_CONDITION_LABELS } from './types';

export interface HubPort {
  postMessage(msg: FromSim): void;
}

interface PortState {
  name: string;
  /** Buttons this port is holding down. */
  holds: Set<string>;
  /** Analog changes not yet logged: a slider drag is logged once it settles. */
  settling: Map<string, { value: number; at: number }>;
}

/** How long an analog control must be left alone before its change is logged, ms. */
const SETTLE_MS = 1500;

/** Plain-language names for model commands in the event log; unlisted commands are not logged. */
const COMMAND_TEXT: Record<string, string> = {
  'scenario.start': 'started a scenario',
  'scenario.stop': 'stopped the scenario',
  'fault.set': 'changed a fault',
  'fault.clearAll': 'cleared all faults',
  'grid.start': 'started a grid session',
  'grid.stop': 'ended the grid session',
  'tutorial.start': 'started a tutorial',
  'tutorial.stop': 'stopped the tutorial',
};

export class SimHub<S> {
  readonly host: SimHost<S>;
  private readonly ports = new Map<HubPort, PortState>();
  private readonly inputDefs: Map<string, InputDef>;
  private current: HubPort | undefined;
  private nowMs = 0;

  constructor(model: PlantModel<S>, ic: InitialCondition, options?: HostOptions) {
    this.host = new SimHost(model, ic, (msg) => this.route(msg), options);
    this.inputDefs = new Map(model.inputs.map((d) => [d.id, d]));
  }

  get portCount(): number {
    return this.ports.size;
  }

  connect(port: HubPort): void {
    this.ports.set(port, { name: '', holds: new Set(), settling: new Map() });
    port.postMessage({ type: 'ready', meta: this.host.meta() });
    this.current = port;
    this.host.sendFrame(); // a fresh frame for everyone, including the newcomer
    this.current = undefined;
  }

  disconnect(port: HubPort): void {
    const st = this.ports.get(port);
    if (!st) return;
    this.flushSettling(st, Infinity);
    this.ports.delete(port);
    // Release whatever this port was holding, unless someone else still holds it.
    for (const id of st.holds) if (!this.heldByAnyone(id)) this.host.handle({ type: 'setInput', id, value: false });
  }

  handle(port: HubPort, msg: ToSim): void {
    if (msg.type === 'bye') return this.disconnect(port);
    const st = this.ports.get(port);
    if (msg.type === 'identify') {
      if (st) st.name = msg.name.trim().slice(0, 40);
      return;
    }
    if (st?.name) this.attribute(st, msg);
    if (msg.type === 'setInput' && st && this.inputDefs.get(msg.id)?.kind === 'button') {
      if (msg.value) st.holds.add(msg.id);
      else st.holds.delete(msg.id);
      msg = { ...msg, value: this.heldByAnyone(msg.id) };
    }
    this.current = port;
    try {
      this.host.handle(msg);
    } finally {
      this.current = undefined;
    }
  }

  tick(nowMs: number): void {
    this.nowMs = nowMs;
    for (const st of this.ports.values()) if (st.settling.size) this.flushSettling(st, nowMs);
    this.host.tick(nowMs);
  }

  private heldByAnyone(id: string): boolean {
    for (const st of this.ports.values()) if (st.holds.has(id)) return true;
    return false;
  }

  /** Write a named port's action to the event log. */
  private attribute(st: PortState, msg: ToSim): void {
    const who = st.name;
    switch (msg.type) {
      case 'setInput': {
        const def = this.inputDefs.get(msg.id);
        if (!def) return;
        if (def.kind === 'analog') {
          st.settling.set(msg.id, { value: Number(msg.value), at: this.nowMs });
          return;
        }
        const text = describeInput(def, msg.value, !st.holds.has(msg.id));
        if (text) this.host.note(`${who}: ${text}`);
        return;
      }
      case 'setTimeScale':
        return this.host.note(`${who}: speed ${msg.scale}×`);
      case 'setPaused':
        return this.host.note(`${who}: ${msg.paused ? 'paused' : 'resumed'} the simulation`);
      case 'reset':
        return this.host.note(`${who}: restarted the plant at ${INITIAL_CONDITION_LABELS[msg.ic]}`);
      case 'load':
        return this.host.note(`${who}: loaded a saved plant`);
      case 'command': {
        const text = COMMAND_TEXT[msg.name];
        const arg = (msg.args as { id?: unknown } | undefined)?.id;
        if (text) this.host.note(`${who}: ${text}${typeof arg === 'string' ? ` (${arg})` : ''}`);
        return;
      }
      default:
        return;
    }
  }

  private flushSettling(st: PortState, nowMs: number): void {
    for (const [id, s] of st.settling) {
      if (nowMs - s.at < SETTLE_MS) continue;
      st.settling.delete(id);
      const def = this.inputDefs.get(id);
      if (def) this.host.note(`${st.name}: ${def.label} → ${s.value.toFixed(def.precision ?? 0)}${def.unit ? ` ${def.unit}` : ''}`);
    }
  }

  private route(msg: FromSim): void {
    // The host announces itself on construction, before any port exists; `connect` re-sends it.
    if (msg.type === 'ready') return;
    const isReply = 'reqId' in msg && msg.reqId !== undefined;
    if ((isReply || msg.type === 'error') && this.current) {
      this.current.postMessage(msg);
      return;
    }
    for (const p of this.ports.keys()) p.postMessage(msg);
  }
}

/** Event-log text for a non-analog input change, or nothing (button releases). */
function describeInput(def: InputDef, value: InputValue, newPress: boolean): string | undefined {
  switch (def.kind) {
    case 'button':
      return value && newPress ? def.label : undefined;
    case 'switch':
      return `${def.label}: ${value ? 'on' : 'off'}`;
    case 'select': {
      const opt = def.options?.find((o) => o.value === Number(value));
      return `${def.label}: ${opt?.label ?? String(value)}`;
    }
    default:
      return undefined;
  }
}

/**
 * Wire a MessagePort (from an `attach` message) to the hub as one more port.
 * Returns true if the message was an attach request.
 */
export function attachFromMessage<S>(hub: SimHub<S>, e: MessageEvent): boolean {
  const data = e.data as Partial<AttachPort> | undefined;
  if (data?.type !== 'attach' || !e.ports[0]) return false;
  const mp = e.ports[0];
  const port: HubPort = { postMessage: (m) => mp.postMessage(m) };
  mp.onmessage = (ev: MessageEvent<ToSim>) => {
    hub.handle(port, ev.data);
    if (ev.data.type === 'bye') mp.close();
  };
  mp.start();
  hub.connect(port);
  return true;
}
