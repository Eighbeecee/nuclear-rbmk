/** One fixed step of the Unit 2 plant. */
import { stepAnnunciator } from '../../control/annunciator';
import type { InputValues, StepContext } from '../../engine/types';
import { stepGame } from '../game/game';
import { ECCS_FLOW, ECCS_TEMP, MCP_PER_HALF, TG_COUNT } from '../params';
import { hL } from '../water/water';
import { activeAlarms, ALARMS } from './alarms';
import { H_FEED, mixedInlet } from './channels';
import { stepLoop } from './circulation';
import { stepCore, stepRods } from './core';
import { stepFeed } from './feed';
import { GAME } from './game';
import { stepControl } from './control';
import { stepProtection } from './protection';
import type { Unit2State } from './state';
import { stepSteam } from './steam';

const num = (v: unknown) => Number(v);
const H_ECCS = hL(ECCS_TEMP);

export function stepPlant(s: Unit2State, inputs: Readonly<InputValues>, dt: number, ctx: StepContext): void {
  const c = s.core;
  s.ormLive = Boolean(inputs['ORM.LIVE']);
  s.blocks = Boolean(inputs['BLOCK.TG'] || inputs['BLOCK.DRUM'] || inputs['ECCS.BLOCK']);
  stepProtection(s, inputs, ctx);

  // Rods: operator, regulator, power reductions, cocking; AZ-5 inserts everything.
  // Refusals are reported once while they persist.
  const said = new Set<string>();
  const say = (text: string) => {
    said.add(text);
    if (!s.notices[`say:${text}`]) ctx.emit({ kind: 'message', text });
    s.notices[`say:${text}`] = true;
  };
  stepRods(c, stepControl(s.ctl, c, inputs, { az5: s.az5.active, say }, dt, ctx), dt);
  for (const k of Object.keys(s.notices)) if (k.startsWith('say:') && !said.has(k.slice(4))) delete s.notices[k];

  // Core, with the coolant boundary from each loop.
  const loops = s.circ.loops;
  c.bc = {
    p: [loops[0].p, loops[1].p],
    flow: [loops[0].flow, loops[1].flow],
    hIn: [mixedInlet(loops[0].p, loops[0].feed, loops[0].flow), mixedInlet(loops[1].p, loops[1].feed, loops[1].flow)],
  };
  stepCore(c, dt);

  // Steam side and feedwater (using this step's drum pressures and levels).
  const steamOut = stepSteam(
    s.steam,
    [loops[0].p, loops[1].p],
    {
      mode: num(inputs['PRESS.MODE']),
      setpoint: num(inputs['PRESS.SP']),
      brukMode: num(inputs['BRUK.MODE']),
      brukManual: num(inputs['BRUK.MAN']) / 100,
      bruaMode: num(inputs['BRUA.MODE']),
      turbines: Array.from({ length: TG_COUNT }, (_, k) => ({
        latch: Boolean(inputs[`TG.${k + 1}.LATCH`]),
        sync: Boolean(inputs[`TG.${k + 1}.SYNC`]),
        trip: Boolean(inputs[`TG.${k + 1}.TRIP`]),
        load: num(inputs[`TG.${k + 1}.LOAD`]),
      })),
      loadRate: num(inputs['TG.LOAD.RATE']),
    },
    dt,
    ctx.emit,
  );
  const feed = stepFeed(
    s.feed,
    {
      mfp: Boolean(inputs['MFP.RUN']),
      efwMode: num(inputs['EFW.MODE']),
      loops: [0, 1].map((h) => ({
        mode: num(inputs[`FW.${h + 1}.MODE`]),
        setpoint: num(inputs[`FW.${h + 1}.SP`]),
        manual: num(inputs[`FW.${h + 1}.MAN`]) / 100,
        level: loops[h]!.level,
        steam: steamOut[h]!,
      })),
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
          return { run: Boolean(inputs[`MCP.${n}.RUN`]), valve: num(inputs[`MCP.${n}.VALVE`]) / 100 };
        }),
        // ECCS injects cold water alongside the feedwater.
        feed: feed[h] + (s.protection.eccs ? ECCS_FLOW : 0),
        hFeed: s.protection.eccs ? (feed[h] * H_FEED + ECCS_FLOW * H_ECCS) / (feed[h] + ECCS_FLOW) : H_FEED,
        steam: steamOut[h],
        cooldown: Boolean(inputs['COOLDOWN.RUN']),
      },
      dt,
    );
  }

  s.time += dt;
  stepAnnunciator(s.ann, ALARMS, activeAlarms(s), Boolean(inputs['ALARM.ACK']), ctx.emit);
  stepGame(GAME, s, inputs, dt, ctx);
}
