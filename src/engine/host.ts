import { SimEngine } from './engine';
import { History } from './history';
import type { Frame, FromSim, ModelMeta, ToSim } from './protocol';
import type { InitialCondition, PlantModel, SimEvent, TagValues } from './types';

export interface HostOptions {
  /** Wall-clock interval between frames sent to the UI, ms. */
  frameIntervalMs?: number;
  maxStepsPerAdvance?: number;
}

/**
 * Runs a SimEngine on behalf of a remote UI. Transport-agnostic: the worker
 * wires `post` to `postMessage` and calls `tick` on a timer. Tests drive it directly.
 */
export class SimHost<S> {
  readonly engine: SimEngine<S>;
  readonly history: History;
  private readonly post: (msg: FromSim) => void;
  private readonly frameIntervalMs: number;
  private readonly scratch: TagValues = {};

  private lastTickMs: number | undefined;
  private lastFrameMs = -Infinity;
  private pendingEvents: SimEvent[] = [];
  private lagging = false;
  private rateWindow: { wallMs: number; simTime: number }[] = [];

  constructor(model: PlantModel<S>, ic: InitialCondition, post: (msg: FromSim) => void, options: HostOptions = {}) {
    this.post = post;
    this.frameIntervalMs = options.frameIntervalMs ?? 50;
    const channels = model.tags.map((t) => t.id);
    this.history = new History(['SIM.TIME', ...channels]);
    this.engine = new SimEngine(model, ic, {
      maxStepsPerAdvance: options.maxStepsPerAdvance,
      onStep: (t) => this.sample(t),
    });
    this.sample(0);
    this.post({ type: 'ready', meta: this.meta() });
  }

  meta(): ModelMeta {
    const m = this.engine.model;
    return {
      modelId: m.id,
      modelName: m.name,
      dt: m.dt,
      tags: [...m.tags],
      inputs: [...m.inputs],
      historyChannels: [...this.history.channelIds],
      extras: m.extras?.(),
    };
  }

  handle(msg: ToSim): void {
    try {
      switch (msg.type) {
        case 'setInput':
          this.engine.setInput(msg.id, msg.value);
          break;
        case 'setTimeScale':
          this.engine.setTimeScale(msg.scale);
          break;
        case 'setPaused':
          this.engine.paused = msg.paused;
          break;
        case 'step':
          this.pendingEvents.push(...this.engine.stepOnce());
          break;
        case 'reset':
          this.engine.reset(msg.ic);
          this.resetDerived();
          break;
        case 'getHistory':
          this.post({
            type: 'history',
            reqId: msg.reqId,
            series: this.history.query(msg.channels, msg.span, msg.tier),
          });
          return;
        case 'save':
          this.post({ type: 'saved', reqId: msg.reqId, snapshot: this.engine.snapshot() });
          return;
        case 'load':
          this.engine.restore(msg.snapshot);
          this.resetDerived();
          this.post({ type: 'loaded', reqId: msg.reqId });
          break;
        case 'command': {
          const r = this.engine.command(msg.name, msg.args);
          this.pendingEvents.push(...r.events);
          if (r.restarted) this.resetDerived();
          break;
        }
        case 'bye':
        case 'identify':
          return;
      }
      // State changed: push a fresh frame immediately so the UI feels responsive.
      this.sendFrame();
    } catch (err) {
      const reqId = 'reqId' in msg ? msg.reqId : undefined;
      this.post({ type: 'error', reqId, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /** Add a line to the event log (sent with the next frame). */
  note(text: string): void {
    this.pendingEvents.push({ kind: 'message', text });
  }

  /** Called periodically by the transport with a monotonic wall clock in ms. */
  tick(nowMs: number): void {
    if (this.lastTickMs !== undefined) {
      const result = this.engine.advance((nowMs - this.lastTickMs) / 1000);
      this.lagging = result.lagging;
      if (result.events.length) this.pendingEvents.push(...result.events);
    }
    this.lastTickMs = nowMs;

    this.rateWindow.push({ wallMs: nowMs, simTime: this.engine.simTime });
    while (this.rateWindow.length > 2 && nowMs - this.rateWindow[0]!.wallMs > 1000) this.rateWindow.shift();

    if (nowMs - this.lastFrameMs >= this.frameIntervalMs || this.pendingEvents.length) {
      this.lastFrameMs = nowMs;
      this.sendFrame();
    }
  }

  private actualRate(): number {
    const first = this.rateWindow[0];
    const last = this.rateWindow[this.rateWindow.length - 1];
    if (!first || !last || last.wallMs <= first.wallMs) return 0;
    return ((last.simTime - first.simTime) * 1000) / (last.wallMs - first.wallMs);
  }

  /** Push a frame now (also used when a new window connects). */
  sendFrame(): void {
    const e = this.engine;
    const frame: Frame = {
      simTime: e.simTime,
      timeScale: e.timeScale,
      paused: e.paused,
      lagging: this.lagging,
      actualRate: this.actualRate(),
      initialCondition: e.initialCondition,
      tags: e.readTags({}),
      inputs: { ...e.inputs },
      events: this.pendingEvents,
    };
    this.pendingEvents = [];
    this.post({ type: 'frame', frame });
  }

  private sample(simTime: number): void {
    // Only build the tag map when a history tier is actually due.
    let tags: TagValues | undefined;
    this.history.record(simTime, (id) => {
      tags ??= this.engine.readTags(this.scratch);
      const v = tags[id];
      return typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : undefined;
    });
  }

  private resetDerived(): void {
    this.history.clear();
    this.sample(this.engine.simTime);
    this.rateWindow = [];
    this.lagging = false;
  }
}
