/// <reference lib="webworker" />
/**
 * Shared Worker entry (multi-window): one simulation shared by every window of
 * the same session, so screens can be spread across several monitors.
 */
import { SimHub, attachFromMessage } from './hub';
import type { FromSim, ToSim } from './protocol';
import { createPlantModel } from '../sim/plant';

interface ConnectEvent extends MessageEvent {
  ports: readonly MessagePort[];
}
const scope = self as unknown as { onconnect: ((e: ConnectEvent) => void) | null };
const hub = new SimHub(createPlantModel(), 'hot-standby');

scope.onconnect = (e) => {
  const mp = e.ports[0]!;
  const port = { postMessage: (m: FromSim) => mp.postMessage(m) };
  mp.onmessage = (ev: MessageEvent<ToSim>) => {
    if (!attachFromMessage(hub, ev)) hub.handle(port, ev.data);
  };
  mp.start();
  hub.connect(port);
};
setInterval(() => hub.tick(performance.now()), 16);
