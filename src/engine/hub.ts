/**
 * Connects one simulation host to any number of UI ports (browser windows).
 * Frames go to every port; request replies (history, save, load, errors) go
 * only to the port that asked. Used by both the shared worker (multi-window)
 * and the dedicated worker (single window).
 */
import { SimHost, type HostOptions } from './host';
import type { FromSim, ToSim } from './protocol';
import type { InitialCondition, PlantModel } from './types';

export interface HubPort {
  postMessage(msg: FromSim): void;
}

export class SimHub<S> {
  readonly host: SimHost<S>;
  private readonly ports = new Set<HubPort>();
  private current: HubPort | undefined;

  constructor(model: PlantModel<S>, ic: InitialCondition, options?: HostOptions) {
    this.host = new SimHost(model, ic, (msg) => this.route(msg), options);
  }

  get portCount(): number {
    return this.ports.size;
  }

  connect(port: HubPort): void {
    this.ports.add(port);
    port.postMessage({ type: 'ready', meta: this.host.meta() });
    this.current = port;
    this.host.sendFrame(); // a fresh frame for everyone, including the newcomer
    this.current = undefined;
  }

  disconnect(port: HubPort): void {
    this.ports.delete(port);
  }

  handle(port: HubPort, msg: ToSim): void {
    if (msg.type === 'bye') return this.disconnect(port);
    this.current = port;
    try {
      this.host.handle(msg);
    } finally {
      this.current = undefined;
    }
  }

  tick(nowMs: number): void {
    this.host.tick(nowMs);
  }

  private route(msg: FromSim): void {
    // The host announces itself on construction, before any port exists; `connect` re-sends it.
    if (msg.type === 'ready') return;
    const isReply = 'reqId' in msg && msg.reqId !== undefined;
    if ((isReply || msg.type === 'error') && this.current) {
      this.current.postMessage(msg);
      return;
    }
    for (const p of this.ports) p.postMessage(msg);
  }
}
