/**
 * Shared sessions, joiner side. The joiner's window has no simulation of its
 * own: its SimClient talks through this class, over the network, to a port on
 * the host's simulation. The class also keeps the joiner's role and the
 * roster, and refuses locally whatever the host would refuse.
 */
import type { ClientPort } from '../client';
import type { FromSim, ToSim } from '../protocol';
import type { InputDef } from '../types';
import { refusal, type SessionConfig } from './policy';
import {
  DEFAULT_RULES,
  SESSION_PROTOCOL,
  WireDecoder,
  sendWire,
  type Access,
  type Link,
  type RosterEntry,
  type SessionMsg,
  type SessionRules,
} from './wire';

export type JoinState = 'connecting' | 'waiting' | 'admitted' | 'lost' | 'ended';

export type JoinEvent =
  | { kind: 'state' }
  | { kind: 'roster' }
  | { kind: 'denied'; reason: string }
  | { kind: 'ended'; reason: string; next?: { room: string; relay: string; token: string } }
  | { kind: 'handover'; msg: Extract<SessionMsg, { t: 'handover' }> };

export interface JoinSessionOptions {
  config: SessionConfig;
  name: string;
  /** Token from an earlier connection (reconnect, or carried over on a hand-over). */
  token?: string;
  onEvent?: (e: JoinEvent) => void;
  /** Consider the host gone after this long without a message, ms. */
  lostAfterMs?: number;
  now?: () => number;
}

export class JoinSession {
  state: JoinState = 'connecting';
  access: Access = { role: 'observer', areas: [] };
  rules: SessionRules = { ...DEFAULT_RULES };
  roster: RosterEntry[] = [];
  host = '';
  id = '';
  token: string | undefined;
  /** For the SimClient: messages go to the host's plant. */
  readonly port: ClientPort;
  private readonly opts: JoinSessionOptions;
  private readonly now: () => number;
  private link: Link | undefined;
  private decoder = new WireDecoder();
  private simListener: ((msg: FromSim) => void) | undefined;
  private inputs = new Map<string, InputDef>();
  private lastHeard = 0;
  private lastPing = 0;

  constructor(opts: JoinSessionOptions) {
    this.opts = opts;
    this.token = opts.token;
    this.now = opts.now ?? (() => performance.now());
    this.port = {
      postMessage: (msg: ToSim) => {
        if (this.link && this.state === 'admitted') sendWire(this.link, { c: 'sim', m: msg });
      },
      listen: (fn) => {
        this.simListener = fn;
      },
    };
  }

  get name(): string {
    return this.opts.name;
  }

  /** Use this connection to the host (first connection, or a reconnect). */
  attach(link: Link): void {
    const old = this.link;
    this.link = link;
    old?.close();
    this.decoder = new WireDecoder();
    this.lastHeard = this.lastPing = this.now();
    this.setState('connecting');
    link.onMessage = (text) => {
      if (this.link !== link) return;
      this.lastHeard = this.now();
      const w = this.decoder.feed(text);
      if (!w) return;
      if (w.c === 'ses') this.session(w.m);
      else if (this.state === 'admitted') this.fromSim(w.m as FromSim);
    };
    link.onClose = () => {
      if (this.link === link) this.dropped();
    };
    sendWire(link, { c: 'ses', m: { t: 'hello', v: SESSION_PROTOCOL, app: this.opts.config.app, name: this.opts.name, token: this.token } });
  }

  /** Session messages for the host (hand-over replies). */
  send(m: SessionMsg): void {
    if (this.link) sendWire(this.link, { c: 'ses', m });
  }

  /** The SimClient gate: refuse locally what the host would refuse. */
  gate = (msg: ToSim): string | null => {
    if (msg.type === 'bye') return null;
    if (this.state !== 'admitted') return this.state === 'waiting' ? 'Waiting for the host to let you in' : 'Not connected to the host';
    return refusal(this.opts.config, this.access, this.rules, this.inputs, msg);
  };

  /** May this person operate this input now? (for greying out controls) */
  canOperate(id: string): boolean {
    const def = this.inputs.get(id);
    if (!def || this.state !== 'admitted') return false;
    return refusal(this.opts.config, this.access, this.rules, this.inputs, { type: 'setInput', id, value: def.kind === 'analog' ? 0 : true }) === null;
  }

  /** Call regularly: keeps the connection alive and notices a silent host. */
  tick(): void {
    if (!this.link || this.state === 'ended' || this.state === 'lost') return;
    const now = this.now();
    if (now - this.lastPing > 2000) {
      this.lastPing = now;
      this.send({ t: 'ping' });
    }
    if (now - this.lastHeard > (this.opts.lostAfterMs ?? 8000)) {
      const link = this.link;
      this.link = undefined;
      link.close();
      this.dropped();
    }
  }

  leave(): void {
    if (this.link && this.state === 'admitted') sendWire(this.link, { c: 'sim', m: { type: 'bye' } });
    const link = this.link;
    this.link = undefined;
    link?.close();
    this.setState('ended');
  }

  private fromSim(msg: FromSim): void {
    if (msg.type === 'ready') this.inputs = new Map(msg.meta.inputs.map((d) => [d.id, d]));
    this.simListener?.(msg);
  }

  private session(m: SessionMsg): void {
    switch (m.t) {
      case 'welcome':
        this.id = m.id;
        this.token = m.token;
        this.host = m.host;
        this.access = m.access;
        this.rules = m.rules;
        this.roster = m.roster;
        this.setState('admitted');
        this.opts.onEvent?.({ kind: 'roster' });
        return;
      case 'roster':
        this.roster = m.roster;
        this.rules = m.rules;
        this.opts.onEvent?.({ kind: 'roster' });
        return;
      case 'access':
        this.access = m.access;
        this.opts.onEvent?.({ kind: 'roster' });
        return;
      case 'denied':
        this.opts.onEvent?.({ kind: 'denied', reason: m.reason });
        return;
      case 'handover':
        this.opts.onEvent?.({ kind: 'handover', msg: m });
        return;
      case 'ended': {
        const link = this.link;
        this.link = undefined;
        link?.close();
        this.setState('ended');
        this.opts.onEvent?.({ kind: 'ended', reason: m.reason, next: m.next });
        return;
      }
      case 'waiting':
        if (this.state === 'connecting') this.setState('waiting');
        return;
      default:
        return;
    }
  }

  private dropped(): void {
    this.link = undefined;
    if (this.state !== 'ended') this.setState('lost');
  }

  private setState(s: JoinState): void {
    if (this.state === s) return;
    this.state = s;
    this.opts.onEvent?.({ kind: 'state' });
  }
}
