/** One fixed step of the Unit 2 plant. */
import { stepAnnunciator } from '../../control/annunciator';
import type { InputValues, StepContext } from '../../engine/types';
import { stepGame } from '../game/game';
import { autoDispatchSetpoint } from '../game/grid';
import { setpointForMWe } from './grid';
import { DAMAGE_FUEL_TEMP, ECCS_FLOW, ECCS_TEMP, MCP_PER_HALF, MCP_POWER_MW, TG_COUNT, TG_RATED_RPM } from '../params';
import { hL } from '../water/water';
import { activeAlarms, ALARMS } from './alarms';
import { H_FEED, mixedInlet } from './channels';
import { stepLoop } from './circulation';
import { maxFuelCentreline, stepCore, stepRods } from './core';
import { EFW_OFF, FW_MANUAL, stepFeed } from './feed';
import { fault, LEVEL_FAULT_BIAS } from './faults';
import { RODS } from './lattice';
import { GAME } from './game';
import { stepControl } from './control';
import { stepProtection } from './protection';
import type { Unit2State } from './state';
import { BRUA_OPEN, BRUK_OFF, generatorOutput, stepSteam } from './steam';
import { PANEL } from './panel';

const num = (v: unknown) => Number(v);
const H_ECCS = hL(ECCS_TEMP);

/** Integral time of the auto-dispatch trim, s. */
const DISPATCH_TRIM_TIME = 120;

const REGULATOR_ROD = RODS.map((r) => r.kind === 'AR' || r.kind === 'LAR');

export function stepPlant(s: Unit2State, inputs: Readonly<InputValues>, dt: number, ctx: StepContext): void {
  const c = s.core;
  // A destroyed core ends the run: nothing more happens.
  if (s.damage.destroyed) {
    s.time += dt;
    stepGame(GAME, s, inputs, dt, ctx);
    return;
  }
  const loop = fault(s, 'LOOP');
  s.ormLive = Boolean(inputs['ORM.LIVE']);
  s.blocks = Boolean(inputs['BLOCK.TG'] || inputs['BLOCK.DRUM'] || inputs['ECCS.BLOCK']);
  for (const [tag, id] of PANEL) s.panel[tag] = num(inputs[id]);
  stepProtection(s, inputs, ctx);

  // Rods: operator, regulator, power reductions, cocking; AZ-5 inserts everything.
  // Refusals are reported once while they persist.
  const said = new Set<string>();
  const say = (text: string) => {
    said.add(text);
    if (!s.notices[`say:${text}`]) ctx.emit({ kind: 'message', text });
    s.notices[`say:${text}`] = true;
  };
  // Grid auto-dispatch drives the reactor setpoint (the turbines follow the reactor).
  const dispatch = autoDispatchSetpoint(GAME, s, inputs);
  if (dispatch === null || s.az5.active) s.dispatchTrim = 0;
  else s.dispatchTrim = Math.max(-150, Math.min(150, s.dispatchTrim + ((dispatch - generatorOutput(s.steam)) * dt) / DISPATCH_TRIM_TIME));
  const ctlInputs = dispatch === null ? inputs : { ...inputs, 'REG.SP': setpointForMWe(dispatch + s.dispatchTrim) };
  const cmd = stepControl(s.ctl, c, ctlInputs, { az5: s.az5.active, say }, dt, ctx);
  if (fault(s, 'REG_FAIL')) {
    // Failed drives: the regulator rods stay put unless AZ-5 drops them.
    cmd.drive = cmd.drive.map((d) => ({ ...d, rods: d.rods.filter((i) => !REGULATOR_ROD[i]) }));
  }
  stepRods(c, cmd, dt);
  for (const k of Object.keys(s.notices)) if (k.startsWith('say:') && !said.has(k.slice(4))) delete s.notices[k];

  // Core, with the coolant boundary from each loop.
  const loops = s.circ.loops;
  c.bc = {
    p: [loops[0].p, loops[1].p],
    flow: [loops[0].flow, loops[1].flow],
    hIn: [mixedInlet(loops[0].p, loops[0].feed, loops[0].flow), mixedInlet(loops[1].p, loops[1].feed, loops[1].flow)],
  };
  stepCore(c, dt);
  s.damage.peakPower = Math.max(s.damage.peakPower, c.kinetics.n);
  if (maxFuelCentreline(c) > DAMAGE_FUEL_TEMP) {
    s.damage = { ...s.damage, destroyed: true, time: s.time, cause: `Power excursion to about ${Math.round(s.damage.peakPower * 100)} % of rated: fuel fragmented and fuel channels ruptured` };
    ctx.emit({ kind: 'message', text: `CORE DESTROYED: ${s.damage.cause}` });
    ctx.emit({ kind: 'slowdown', reason: 'Core destroyed' });
    s.time += dt;
    stepGame(GAME, s, inputs, dt, ctx);
    return;
  }

  // Generators' own buses: pumps on a rundown supply follow a coasting turbine.
  const supply = new Array<number>(2 * MCP_PER_HALF).fill(loop ? 0 : 1);
  const busLoads: [number, number] = [0, 0];
  if (s.rundown) {
    const tg = s.steam.turbines[s.rundown.tg]!;
    if (!tg.breaker) {
      for (const k of s.rundown.pumps) {
        supply[k] = tg.speed / TG_RATED_RPM;
        if (inputs[`MCP.${k + 1}.RUN`]) busLoads[s.rundown.tg as 0 | 1] += MCP_POWER_MW * s.circ.pumps[k]!.speed ** 3;
      }
    }
  }

  // Steam side and feedwater (using this step's drum pressures and levels).
  const steamOut = stepSteam(
    s.steam,
    [loops[0].p, loops[1].p],
    {
      mode: num(inputs['PRESS.MODE']),
      setpoint: num(inputs['PRESS.SP']),
      brukMode: fault(s, 'BRUK_FAIL') || loop ? BRUK_OFF : num(inputs['BRUK.MODE']),
      brukManual: num(inputs['BRUK.MAN']) / 100,
      bruaMode: fault(s, 'BRUA_OPEN') ? BRUA_OPEN : num(inputs['BRUA.MODE']),
      turbines: Array.from({ length: TG_COUNT }, (_, k) => ({
        latch: Boolean(inputs[`TG.${k + 1}.LATCH`]),
        sync: Boolean(inputs[`TG.${k + 1}.SYNC`]),
        trip: Boolean(inputs[`TG.${k + 1}.TRIP`]),
        load: num(inputs[`TG.${k + 1}.LOAD`]),
      })),
      loadRate: num(inputs['TG.LOAD.RATE']),
      tripSignals: loop ? ['Loss of offsite power', 'Loss of offsite power'] : undefined,
      busLoads,
    },
    dt,
    ctx.emit,
  );
  const feed = stepFeed(
    s.feed,
    {
      mfp: Boolean(inputs['MFP.RUN']) && !fault(s, 'MFP_LOSS') && !loop,
      efwMode: fault(s, 'EFW_FAIL') ? EFW_OFF : num(inputs['EFW.MODE']),
      loops: [0, 1].map((h) => {
        // A stuck valve holds the position it stuck at (in manual, so the controller tracks it).
        const stuck = h === 0 && fault(s, 'FW1_STUCK');
        if (stuck && s.faultData['FW1_STUCK'] === undefined) s.faultData['FW1_STUCK'] = s.feed.valve[0];
        if (!stuck) delete s.faultData['FW1_STUCK'];
        return {
          mode: stuck ? FW_MANUAL : num(inputs[`FW.${h + 1}.MODE`]),
          setpoint: num(inputs[`FW.${h + 1}.SP`]),
          manual: stuck ? s.faultData['FW1_STUCK']! : num(inputs[`FW.${h + 1}.MAN`]) / 100,
          level: loops[h]!.level + (h === 0 && fault(s, 'LEVEL1_HIGH') ? LEVEL_FAULT_BIAS : 0),
          steam: steamOut[h]!,
        };
      }),
    },
    dt,
  );

  // Circulation loops: pumps, flow, drum mass and energy.
  for (const h of [0, 1] as const) {
    stepLoop(
      loops[h],
      s.circ.pumps.slice(h * MCP_PER_HALF, (h + 1) * MCP_PER_HALF),
      {
        coreMW: c.out.heat[h],
        quality: c.out.quality[h],
        void: c.out.void[h],
        hIn: c.bc.hIn[h],
        pumps: Array.from({ length: MCP_PER_HALF }, (_, k) => {
          const n = h * MCP_PER_HALF + k + 1;
          const run = Boolean(inputs[`MCP.${n}.RUN`]) && supply[n - 1]! > 0 && !(n === 1 && fault(s, 'MCP1_TRIP'));
          return { run, valve: num(inputs[`MCP.${n}.VALVE`]) / 100, supply: supply[n - 1] };
        }),
        // ECCS injects cold water alongside the feedwater.
        feed: feed[h] + (s.protection.eccs ? ECCS_FLOW : 0),
        hFeed: s.protection.eccs ? (feed[h] * H_FEED + ECCS_FLOW * H_ECCS) / (feed[h] + ECCS_FLOW) : H_FEED,
        steam: steamOut[h],
        cooldown: Boolean(inputs['COOLDOWN.RUN']),
        blowdown: num(inputs['BLOWDOWN']),
      },
      dt,
    );
  }

  s.time += dt;
  stepAnnunciator(s.ann, ALARMS, activeAlarms(s), Boolean(inputs['ALARM.ACK']), ctx.emit);
  stepGame(GAME, s, inputs, dt, ctx);
}
