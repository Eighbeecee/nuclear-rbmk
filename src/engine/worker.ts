/// <reference lib="webworker" />
/** Dedicated Web Worker entry (single window): runs the simulation off the UI thread. */
import { SimHub } from './hub';
import type { ToSim } from './protocol';
import { createPlantModel } from '../sim/plant';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const hub = new SimHub(createPlantModel(), 'hot-standby');
const port = { postMessage: (m: unknown) => scope.postMessage(m) };

scope.onmessage = (e: MessageEvent<ToSim>) => hub.handle(port, e.data);
hub.connect(port);
setInterval(() => hub.tick(performance.now()), 16);
