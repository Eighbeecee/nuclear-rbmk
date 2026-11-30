/**
 * Shared sessions, host side. The host's browser runs the plant as usual; each
 * person who joins gets their own port on the host's simulation hub, so they
 * receive the same frames as a second local window would. There is one
 * simulation, so nothing needs keeping in step.
 *
 * This class sits between the network links and those ports: it admits people,
 * checks every message against their role, sends frames at a rate a home
 * connection carries comfortably, and hands the session over to someone else.
 * It knows nothing about WebRTC or the DOM (tests drive it with in-memory links).
 */
import type { Frame, FromSim, ToSim } from '../protocol';
import type { InputDef, SimEvent, Snapshot } from '../types';
import { assignAreas, refusal, type SessionConfig } from './policy';
import {
  DEFAULT_RULES,
  SESSION_PROTOCOL,
  WireDecoder,
  sendWire,
  type Access,
  type HandoverPerson,
  type Link,
  type RosterEntry,
  type SessionMsg,
  type SessionRules,
  type Wire,
} from './wire';

/** One port on the host's simulation. */
export interface SimPort {
  post(msg: ToSim): void;
  listen(fn: (msg: FromSim) => void): void;
  close(): void;
}

export interface HostSessionOptions {
  config: SessionConfig;
  inputs: readonly InputDef[];
  hostName: string;
  /** Open a new port on the host's simulation for one person. */
  openSim: () => SimPort;
  /** The roster, rules or a request changed (refresh the lobby). */
  onChange?: () => void;
  /** Something for the host's event log (join requests, departures). */
  onNotice?: (text: string) => void;
  /** The person given the plant is hosting; the old host can follow them. */
  onHandoverReady?: (next: { room: string | null; relay: string | null; token: string; to: string }) => void;
  /** Frames to each joiner at most this often, ms. */
  frameIntervalMs?: number;
  /** Drop a joiner not heard from for this long, ms. */
  peerTimeoutMs?: number;
  rules?: SessionRules;
  /** People to let straight in (after a hand-over). */
  known?: HandoverPerson[];
  now?: () => number;
}

export interface PeerView {
  id: string;
  name: string;
  access: Access;
  status: 'waiting' | 'connected' | 'away';
}

interface Peer {
  id: string;
  name: string;
  token: string;
  access: Access;
  status: 'connecting' | 'waiting' | 'connected' | 'away';
  link: Link | undefined;
  decoder: WireDecoder;
  sim: SimPort | undefined;
  lastHeard: number;
  /** Latest frame not yet sent, with the events of any frames it replaced. */
  frame: Frame | undefined;
  events: SimEvent[];
  lastSent: number;
}

const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

export class HostSession {
  rules: SessionRules;
  private readonly opts: HostSessionOptions;
  private readonly inputs: Map<string, InputDef>;
  private readonly peers = new Map<string, Peer>();
  /** Tokens of people let straight back in, with the access they had. */
  private readonly known = new Map<string, HandoverPerson>();
  private readonly now: () => number;
  private nextId = 1;
  private handingTo: { id: string; token: string } | undefined;
  private ended = false;

  constructor(opts: HostSessionOptions) {
    this.opts = opts;
    this.inputs = new Map(opts.inputs.map((d) => [d.id, d]));
    this.rules = { ...(opts.rules ?? DEFAULT_RULES) };
    this.now = opts.now ?? (() => performance.now());
    for (const p of opts.known ?? []) this.known.set(p.token, p);
  }

  get hostName(): string {
    return this.opts.hostName;
  }

  /** Everyone who has asked to join, is connected, or dropped out and may come back. */
  people(): PeerView[] {
    return [...this.peers.values()]
      .filter((p) => p.status !== 'connecting')
      .map((p) => ({ id: p.id, name: p.name, access: { ...p.access, areas: [...p.access.areas] }, status: p.status as PeerView['status'] }));
  }

  roster(): RosterEntry[] {
    return [
      { id: 'host', name: this.opts.hostName, role: 'supervisor', areas: [], status: 'connected' },
      ...this.people().map((p) => ({ id: p.id, name: p.name, role: p.access.role, areas: p.access.areas, status: p.status })),
    ];
  }

  /** A new connection; the person introduces themselves before anything else. */
  addLink(link: Link): void {
    if (this.ended) return link.close();
    const peer: Peer = {
      id: `p${this.nextId++}`,
      name: '',
      token: '',
      access: { role: 'observer', areas: [] },
      status: 'connecting',
      link,
      decoder: new WireDecoder(),
      sim: undefined,
      lastHeard: this.now(),
      frame: undefined,
      events: [],
      lastSent: -Infinity,
    };
    this.peers.set(peer.id, peer);
    this.bindLink(peer, link);
  }

  /** Let a waiting person in. */
  admit(id: string, access: Access = { role: 'operator', areas: [] }): void {
    const p = this.peers.get(id);
    if (!p || p.status !== 'waiting') return;
    p.token = randomToken();
    this.setAccessQuiet(p, access);
    this.connectPeer(p);
    this.opts.onNotice?.(`${p.name} joined`);
    this.changed();
  }

  /** Turn a waiting person away. */
  refuse(id: string): void {
    const p = this.peers.get(id);
    if (!p || p.status !== 'waiting') return;
    this.drop(p, 'The host did not let you in');
  }

  /** Remove someone from the session (they cannot rejoin without asking again). */
  remove(id: string): void {
    const p = this.peers.get(id);
    if (!p) return;
    this.known.delete(p.token);
    this.drop(p, 'The host removed you from the session');
    this.opts.onNotice?.(`${p.name} was removed from the session`);
  }

  /** Change someone's role and areas. Areas they take are taken from anyone else. */
  setAccess(id: string, access: Access): void {
    const p = this.peers.get(id);
    if (!p) return;
    this.setAccessQuiet(p, access);
    this.changed();
  }

  setRules(rules: Partial<SessionRules>): void {
    this.rules = { ...this.rules, ...rules };
    this.changed();
  }

  /**
   * Give the plant to someone else: they load this snapshot and host; once
   * they are ready everyone (the old host included) moves to them.
   */
  handover(id: string, snapshot: Snapshot): void {
    const p = this.peers.get(id);
    if (!p || p.status !== 'connected' || !p.link) return;
    const token = randomToken();
    this.handingTo = { id, token };
    const people: HandoverPerson[] = [
      ...[...this.peers.values()]
        .filter((q) => q !== p && (q.status === 'connected' || q.status === 'away') && q.token)
        .map((q) => ({ name: q.name, token: q.token, access: q.access })),
      { name: this.opts.hostName, token, access: { role: 'operator', areas: [] } },
    ];
    this.sendSes(p, { t: 'handover', snapshot, rules: this.rules, people, from: this.opts.hostName });
    this.opts.onNotice?.(`Handing the plant to ${p.name}…`);
  }

  /** End the session for everyone. `next` sends them to a new host. */
  end(reason = 'The host ended the session', next?: { room: string; relay: string }): void {
    if (this.ended) return;
    this.ended = true;
    for (const p of this.peers.values()) {
      if (p.link) this.sendSes(p, { t: 'ended', reason, next: next && p.token ? { ...next, token: p.token } : undefined });
      this.closePeer(p);
    }
    this.peers.clear();
    this.changed();
  }

  /** Call regularly (every 50–100 ms): sends pending frames and drops silent peers. */
  tick(): void {
    const now = this.now();
    const timeout = this.opts.peerTimeoutMs ?? 12_000;
    for (const p of this.peers.values()) {
      if (p.link && now - p.lastHeard > timeout) {
        p.link.close();
        this.lost(p);
        continue;
      }
      this.flushFrame(p, now);
    }
  }

  // ---------------------------------------------------------------- internals

  private bindLink(p: Peer, link: Link): void {
    link.onMessage = (text) => {
      if (p.link !== link) return;
      p.lastHeard = this.now();
      const w = p.decoder.feed(text);
      if (w) this.receive(p, w);
    };
    link.onClose = () => {
      if (p.link === link) this.lost(p);
    };
  }

  private receive(p: Peer, w: Wire): void {
    if (w.c === 'ses') return this.receiveSession(p, w.m);
    if (p.status !== 'connected' || !p.sim) return;
    const msg = w.m as ToSim;
    if (msg.type === 'bye') return this.lost(p);
    const reason = refusal(this.opts.config, p.access, this.rules, this.inputs, msg);
    if (reason) {
      this.sendSes(p, { t: 'denied', reason });
      if ('reqId' in msg && msg.reqId !== undefined) this.sendSim(p, { type: 'error', reqId: msg.reqId, message: reason });
      return;
    }
    p.sim.post(msg);
  }

  private receiveSession(p: Peer, m: SessionMsg): void {
    switch (m.t) {
      case 'hello':
        return this.hello(p, m);
      case 'handover-ready':
        if (this.handingTo?.id === p.id) {
          const { token } = this.handingTo;
          const to = p.name;
          this.handingTo = undefined;
          if (m.room && m.relay) this.end(`The plant was handed to ${to}`, { room: m.room, relay: m.relay });
          else this.end(`The plant was handed to ${to}; ask them for an invitation`);
          this.opts.onHandoverReady?.({ room: m.room, relay: m.relay, token, to });
        }
        return;
      case 'handover-declined':
        if (this.handingTo?.id === p.id) {
          this.handingTo = undefined;
          this.opts.onNotice?.(`${p.name} declined to take the plant`);
        }
        return;
      default:
        return; // pings only refresh lastHeard
    }
  }

  private hello(p: Peer, m: Extract<SessionMsg, { t: 'hello' }>): void {
    if (p.status !== 'connecting') return;
    if (m.v !== SESSION_PROTOCOL || m.app !== this.opts.config.app) {
      return this.drop(p, m.app !== this.opts.config.app ? 'That invitation is for a different simulator' : 'Your copy of the simulator is a different version; reload the page');
    }
    p.name = String(m.name || 'Guest').trim().slice(0, 40) || 'Guest';
    // Someone coming back: an earlier connection that dropped, or a person carried over on a hand-over.
    const back = m.token ? [...this.peers.values()].find((q) => q !== p && q.token === m.token) : undefined;
    if (back) {
      this.peers.delete(p.id);
      if (back.link && back.link !== p.link) back.link.close();
      back.sim?.close();
      back.sim = undefined;
      back.link = p.link;
      back.decoder = p.decoder;
      back.lastHeard = this.now();
      back.name = p.name;
      this.bindLink(back, p.link!);
      this.connectPeer(back);
      this.opts.onNotice?.(`${back.name} reconnected`);
      return this.changed();
    }
    const carried = m.token ? this.known.get(m.token) : undefined;
    if (carried) {
      this.known.delete(m.token!);
      p.token = m.token!;
      this.setAccessQuiet(p, carried.access);
      this.connectPeer(p);
      this.opts.onNotice?.(`${p.name} joined`);
      return this.changed();
    }
    p.status = 'waiting';
    this.sendSes(p, { t: 'waiting' });
    this.opts.onNotice?.(`${p.name} asks to join`);
    this.changed();
  }

  private connectPeer(p: Peer): void {
    p.status = 'connected';
    // The welcome goes first: the joiner ignores the plant until it has been let in.
    this.sendSes(p, {
      t: 'welcome',
      id: p.id,
      token: p.token,
      host: this.opts.hostName,
      access: p.access,
      rules: this.rules,
      roster: this.roster(),
    });
    const sim = this.opts.openSim();
    p.sim = sim;
    p.frame = undefined;
    p.events = [];
    p.lastSent = -Infinity;
    sim.listen((msg) => {
      if (p.sim !== sim) return;
      if (msg.type === 'frame') {
        if (p.frame) p.events.push(...p.frame.events);
        p.frame = msg.frame;
        // The first frame after joining goes at once.
        this.flushFrame(p, this.now(), p.lastSent === -Infinity);
      } else this.sendSim(p, msg);
    });
    sim.post({ type: 'identify', name: p.name });
  }

  private flushFrame(p: Peer, now: number, force = false): void {
    if (!p.frame || !p.link) return;
    if (!force && now - p.lastSent < (this.opts.frameIntervalMs ?? 100)) return;
    const frame: Frame = p.events.length ? { ...p.frame, events: [...p.events, ...p.frame.events] } : p.frame;
    p.frame = undefined;
    p.events = [];
    p.lastSent = now;
    this.sendSim(p, { type: 'frame', frame });
  }

  private setAccessQuiet(p: Peer, access: Access): void {
    p.access = { role: access.role, areas: access.role === 'operator' ? [...access.areas] : [] };
    const holders = new Map([...this.peers.values()].map((q) => [q.id, q.access]));
    assignAreas(holders, p.id, p.access.areas);
    for (const q of this.peers.values()) if (q.status === 'connected') this.sendSes(q, { t: 'access', access: q.access });
  }

  /** The connection dropped: keep the person's place so they can come back. */
  private lost(p: Peer): void {
    if (p.status === 'connecting' || p.status === 'waiting') {
      this.peers.delete(p.id);
      p.link = undefined;
      return this.changed();
    }
    if (p.status === 'away') return;
    this.closePeer(p);
    p.status = 'away';
    this.opts.onNotice?.(`${p.name} lost connection`);
    this.changed();
  }

  private drop(p: Peer, reason: string): void {
    if (p.link) this.sendSes(p, { t: 'ended', reason });
    this.closePeer(p);
    this.peers.delete(p.id);
    this.changed();
  }

  private closePeer(p: Peer): void {
    p.sim?.close();
    p.sim = undefined;
    const link = p.link;
    p.link = undefined;
    link?.close();
  }

  private changed(): void {
    if (!this.ended) {
      const msg: SessionMsg = { t: 'roster', roster: this.roster(), rules: this.rules };
      for (const p of this.peers.values()) if (p.status === 'connected') this.sendSes(p, msg);
    }
    this.opts.onChange?.();
  }

  private sendSes(p: Peer, m: SessionMsg): void {
    if (p.link) sendWire(p.link, { c: 'ses', m });
  }

  private sendSim(p: Peer, m: FromSim): void {
    if (p.link) sendWire(p.link, { c: 'sim', m });
  }
}
