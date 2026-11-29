/**
 * PLACEHOLDER for M0: a toy heated loop that exercises the engine, the worker,
 * time scaling, inputs, events and history. Milestone M1 replaces it with the
 * real reactor model behind the same `PlantModel` interface.
 */
import type { InitialCondition, InputDef, PlantModel, TagDef } from '../../src/engine/types';

export interface DemoState {
  /** Loop temperature, °C. */
  temp: number;
  /** Delivered heater power, MW (lags demand). */
  power: number;
  /** Pump flow, fraction of rated (lags pump command). */
  flow: number;
  tripped: boolean;
  prevTripButton: boolean;
  prevResetButton: boolean;
}

const T_AMBIENT = 40; // °C
const MAX_POWER = 10; // MW
const UA_RATED = 0.05; // MW/K at rated flow
const NATURAL_FLOW = 0.1; // effective heat-removal fraction with pump off
const HEAT_CAPACITY = 30; // MJ/K -> ~10 min thermal time constant at rated flow
const HEATER_TAU = 5; // s
const PUMP_TAU = 10; // s
const TRIP_TEMP = 280; // °C

const IC_DEMAND: Record<InitialCondition, number> = {
  'cold-shutdown': 0,
  'hot-standby': 5,
  'low-power': 10,
  'power-50': 50,
  'power-100': 100,
};

const TAGS: TagDef[] = [
  { id: 'DEMO.TEMP', label: 'Loop temperature', group: 'Demo', unit: '°C', precision: 1, min: 0, max: 320 },
  { id: 'DEMO.POWER', label: 'Heater power', group: 'Demo', unit: 'MW', precision: 2, min: 0, max: MAX_POWER },
  { id: 'DEMO.FLOW', label: 'Pump flow', group: 'Demo', unit: '%', precision: 1, min: 0, max: 100 },
  { id: 'DEMO.TRIPPED', label: 'Heater tripped', group: 'Demo' },
];

const INPUTS: InputDef[] = [
  {
    id: 'DEMO.HEATER.DEMAND',
    label: 'Heater demand',
    group: 'Demo',
    unit: '%',
    kind: 'analog',
    min: 0,
    max: 100,
    step: 1,
    default: 0,
  },
  { id: 'DEMO.PUMP.RUN', label: 'Pump run', group: 'Demo', kind: 'switch', default: false },
  { id: 'DEMO.TRIP', label: 'Manual trip', group: 'Demo', kind: 'button', default: false },
  { id: 'DEMO.RESET', label: 'Trip reset', group: 'Demo', kind: 'button', default: false },
];

function steadyTemp(power: number, flow: number): number {
  const ua = UA_RATED * Math.max(flow, NATURAL_FLOW);
  return T_AMBIENT + power / ua;
}

export function createDemoModel(): PlantModel<DemoState> {
  return {
    id: 'demo-heated-loop',
    name: 'Demo heated loop (placeholder)',
    dt: 0.05,
    tags: TAGS,
    inputs: INPUTS,

    initInputs(ic) {
      return { 'DEMO.HEATER.DEMAND': IC_DEMAND[ic], 'DEMO.PUMP.RUN': ic !== 'cold-shutdown' };
    },

    init(ic) {
      const power = (IC_DEMAND[ic] / 100) * MAX_POWER;
      const flow = ic === 'cold-shutdown' ? 0 : 1;
      return {
        temp: steadyTemp(power, flow),
        power,
        flow,
        tripped: false,
        prevTripButton: false,
        prevResetButton: false,
      };
    },

    step(s, inputs, dt, ctx) {
      const tripBtn = Boolean(inputs['DEMO.TRIP']);
      const resetBtn = Boolean(inputs['DEMO.RESET']);
      if (tripBtn && !s.prevTripButton && !s.tripped) {
        s.tripped = true;
        ctx.emit({ kind: 'message', text: 'Manual heater trip' });
      }
      if (resetBtn && !s.prevResetButton && s.tripped && s.temp < TRIP_TEMP) {
        s.tripped = false;
        ctx.emit({ kind: 'message', text: 'Heater trip reset' });
      }
      s.prevTripButton = tripBtn;
      s.prevResetButton = resetBtn;

      const demand = s.tripped ? 0 : (Number(inputs['DEMO.HEATER.DEMAND']) / 100) * MAX_POWER;
      s.power += ((demand - s.power) * dt) / HEATER_TAU;
      const flowCmd = inputs['DEMO.PUMP.RUN'] ? 1 : 0;
      s.flow += ((flowCmd - s.flow) * dt) / PUMP_TAU;

      const removed = UA_RATED * Math.max(s.flow, NATURAL_FLOW) * (s.temp - T_AMBIENT);
      s.temp += ((s.power - removed) * dt) / HEAT_CAPACITY;

      if (!s.tripped && s.temp >= TRIP_TEMP) {
        s.tripped = true;
        ctx.emit({ kind: 'message', text: `Automatic trip: loop temperature ≥ ${TRIP_TEMP} °C` });
        ctx.emit({ kind: 'slowdown', reason: 'Automatic trip' });
      }
    },

    read(s, out) {
      out['DEMO.TEMP'] = s.temp;
      out['DEMO.POWER'] = s.power;
      out['DEMO.FLOW'] = s.flow * 100;
      out['DEMO.TRIPPED'] = s.tripped;
    },
  };
}
