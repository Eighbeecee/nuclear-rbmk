import type { Series } from './history';
import type { AttachPort, Frame, FromSim, ModelMeta, ToSim } from './protocol';
import type { InitialCondition, InputValue, Snapshot } from './types';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

export interface ClientOptions {
  /**
   * Session id. When set and the browser supports SharedWorker, every window
   * with the same session shares one simulation (multi-monitor use).
   */
  session?: string;
  /**
   * Talk to a simulation somewhere else instead of starting a worker: a
   * shared-session joiner reaches the host's plant this way.
   */
  port?: ClientPort;
  /**
   * Checked before each message is sent: return a reason to refuse it (the
   * reason goes to the error listeners). Shared sessions use it to stop a
   * joiner operating controls they do not hold; the host enforces it too.
   */
  gate?: (msg: ToSim) => string | null;
}

/** A simulation reached through something other than a worker. */
export interface ClientPort {
  postMessage(msg: ToSim): void;
  /** Register the handler for messages from the simulation (called once). */
  listen(fn: (msg: FromSim) => void): void;
}

/** UI-side handle to the simulation worker. */
export class SimClient {
  private readonly port: { postMessage(msg: ToSim): void };
  /** The worker or shared-worker port, for attaching extra ports (shared sessions). */
  private readonly raw: Worker | MessagePort | undefined;
  private readonly gate: ((msg: ToSim) => string | null) | undefined;
  /** True when the simulation runs on another computer (a shared-session joiner). */
  readonly remote: boolean;
  private nextReqId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly frameListeners = new Set<(f: Frame) => void>();
  private readonly errorListeners = new Set<(message: string) => void>();
  readonly ready: Promise<ModelMeta>;
  /** True when this window shares its simulation with other windows. */
  readonly shared: boolean;
  meta: ModelMeta | undefined;
  lastFrame: Frame | undefined;

  constructor(options: ClientOptions = {}) {
    let resolveReady!: (m: ModelMeta) => void;
    let rejectReady!: (e: Error) => void;
    this.ready = new Promise((res, rej) => {
      resolveReady = res;
      rejectReady = rej;
    });
    const onMessage = (e: MessageEvent<FromSim>) => {
      if (e.data.type === 'ready') {
        this.meta = e.data.meta;
        resolveReady(e.data.meta);
      }
      this.dispatch(e.data);
    };

    this.gate = options.gate;
    this.remote = Boolean(options.port);
    if (options.port) {
      this.port = options.port;
      this.raw = undefined;
      this.shared = false;
      options.port.listen((data) => onMessage({ data } as MessageEvent<FromSim>));
    } else if (options.session && typeof SharedWorker !== 'undefined') {
      const sw = new SharedWorker(new URL('./sharedWorker.ts', import.meta.url), {
        type: 'module',
        name: `unit1-${options.session}`,
      });
      sw.onerror = () => rejectReady(new Error('Simulation worker failed to start'));
      sw.port.onmessage = onMessage;
      sw.port.start();
      this.port = sw.port;
      this.raw = sw.port;
      this.shared = true;
      addEventListener('pagehide', () => sw.port.postMessage({ type: 'bye' } satisfies ToSim));
    } else {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onerror = (e) => rejectReady(new Error(e.message || 'Simulation worker failed to start'));
      w.onmessage = onMessage;
      this.port = w;
      this.raw = w;
      this.shared = false;
    }
  }

  onFrame(fn: (f: Frame) => void): () => void {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  onError(fn: (message: string) => void): () => void {
    this.errorListeners.add(fn);
    return () => this.errorListeners.delete(fn);
  }

  setInput(id: string, value: InputValue): void {
    this.send({ type: 'setInput', id, value });
  }
  setTimeScale(scale: number): void {
    this.send({ type: 'setTimeScale', scale });
  }
  setPaused(paused: boolean): void {
    this.send({ type: 'setPaused', paused });
  }
  step(): void {
    this.send({ type: 'step' });
  }
  reset(ic: InitialCondition): void {
    this.send({ type: 'reset', ic });
  }

  command(name: string, args?: unknown): void {
    this.send({ type: 'command', name, args });
  }

  history(channels: string[], span: number, tier?: string): Promise<Series> {
    return this.request<Series>((reqId) => ({ type: 'getHistory', reqId, channels, span, tier }));
  }
  save(): Promise<Snapshot> {
    return this.request<Snapshot>((reqId) => ({ type: 'save', reqId }));
  }
  load(snapshot: Snapshot): Promise<void> {
    return this.request<void>((reqId) => ({ type: 'load', reqId, snapshot }));
  }

  /** Name this window's person in the event log (shared sessions); '' stops it. */
  identify(name: string): void {
    this.send({ type: 'identify', name });
  }

  /**
   * Open one more port on this window's simulation (for a shared-session
   * peer). Only for a local simulation.
   */
  attachPort(): MessagePort {
    if (!this.raw) throw new Error('Only a local simulation can take extra ports');
    const ch = new MessageChannel();
    this.raw.postMessage({ type: 'attach' } satisfies AttachPort, [ch.port2]);
    return ch.port1;
  }

  /** Refuse locally anything the gate refuses (the reason goes to the error listeners). */
  refusal(msg: ToSim): string | null {
    return this.gate?.(msg) ?? null;
  }

  private send(msg: ToSim): void {
    const reason = this.refusal(msg);
    if (reason) {
      for (const fn of this.errorListeners) fn(reason);
      return;
    }
    this.port.postMessage(msg);
  }

  private request<T>(build: (reqId: number) => ToSim): Promise<T> {
    const reqId = this.nextReqId++;
    return new Promise<T>((resolve, reject) => {
      const msg = build(reqId);
      const reason = this.refusal(msg);
      if (reason) return reject(new Error(reason));
      this.pending.set(reqId, { resolve: resolve as (v: unknown) => void, reject });
      this.port.postMessage(msg);
    });
  }

  private settle(reqId: number, value: unknown): void {
    this.pending.get(reqId)?.resolve(value);
    this.pending.delete(reqId);
  }

  private dispatch(msg: FromSim): void {
    switch (msg.type) {
      case 'frame':
        this.lastFrame = msg.frame;
        for (const fn of this.frameListeners) fn(msg.frame);
        break;
      case 'history':
        this.settle(msg.reqId, msg.series);
        break;
      case 'saved':
        this.settle(msg.reqId, msg.snapshot);
        break;
      case 'loaded':
        this.settle(msg.reqId, undefined);
        break;
      case 'error':
        if (msg.reqId !== undefined && this.pending.has(msg.reqId)) {
          this.pending.get(msg.reqId)!.reject(new Error(msg.message));
          this.pending.delete(msg.reqId);
        } else {
          for (const fn of this.errorListeners) fn(msg.message);
        }
        break;
      case 'ready':
        break;
    }
  }
}
