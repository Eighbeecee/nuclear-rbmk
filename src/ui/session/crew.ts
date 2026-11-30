/**
 * Shared sessions in the browser: the crew controller one window holds.
 *
 * - Solo: the plant runs here and nobody else is connected.
 * - Host: the plant runs here and others join (by room code through a relay,
 *   or by invitation code by hand). The host is the shift supervisor.
 * - Join: the plant runs on someone else's computer; this window shows it and
 *   operates whatever areas the host has given this person.
 */
import type { SimClient } from '../../engine/client';
import type { ModelMeta } from '../../engine/protocol';
import { HostSession, type SimPort } from '../../engine/session/hostSession';
import type { JoinSession } from '../../engine/session/joinSession';
import type { SessionConfig } from '../../engine/session/policy';
import { hostRoom, relayUrl, type HostedRoom } from '../../engine/session/relay';
import { DEFAULT_ICE, createInvite, type PendingInvite } from '../../engine/session/rtc';
import { DEFAULT_RULES, type Access, type HandoverPerson, type SessionRules } from '../../engine/session/wire';

export interface CrewPrefs {
  name: string;
  /** Session relay address (room codes); empty for invitation codes only. */
  relay: string;
  /** Extra ICE servers (TURN), as JSON. Empty for the default public STUN server. */
  ice: string;
}

const prefsKey = (app: string) => `${app}.crew`;
export const tokenKey = (app: string, room: string) => `${app}.crew.token.${room}`;

/** The relay a build was configured with (VITE_SESSION_RELAY), if any. */
const BUILT_IN_RELAY = (import.meta.env.VITE_SESSION_RELAY as string | undefined) ?? '';

export function loadCrewPrefs(app: string): CrewPrefs {
  let saved: Partial<CrewPrefs> = {};
  try {
    saved = JSON.parse(localStorage.getItem(prefsKey(app)) ?? '{}') as Partial<CrewPrefs>;
  } catch {
    /* storage unavailable */
  }
  return { name: saved.name ?? '', relay: saved.relay ?? BUILT_IN_RELAY, ice: saved.ice ?? '' };
}

export function saveCrewPrefs(app: string, prefs: CrewPrefs): void {
  try {
    localStorage.setItem(prefsKey(app), JSON.stringify(prefs));
  } catch {
    /* storage unavailable */
  }
}

/** ICE servers from the settings: the default STUN server plus any configured (e.g. TURN). */
export function iceServers(prefs: CrewPrefs): RTCIceServer[] {
  if (!prefs.ice.trim()) return DEFAULT_ICE;
  try {
    const parsed = JSON.parse(prefs.ice) as RTCIceServer | RTCIceServer[];
    return [...DEFAULT_ICE, ...(Array.isArray(parsed) ? parsed : [parsed])];
  } catch {
    return DEFAULT_ICE;
  }
}

/** Check the ICE setting; returns an error message or null. */
export function checkIce(text: string): string | null {
  if (!text.trim()) return null;
  try {
    const v = JSON.parse(text) as unknown;
    const list = Array.isArray(v) ? v : [v];
    if (list.every((s) => s && typeof s === 'object' && 'urls' in s)) return null;
    return 'Each server needs "urls"';
  } catch {
    return 'Not valid JSON';
  }
}

/** A link that opens the join screen for a room. */
export function joinUrl(room: string, relay: string): string {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('join', room);
  url.searchParams.set('relay', relay);
  return url.toString();
}

function portSim(mp: MessagePort): SimPort {
  return {
    post: (m) => mp.postMessage(m),
    listen: (fn) => {
      mp.onmessage = (e) => fn(e.data);
    },
    close: () => {
      mp.postMessage({ type: 'bye' });
      mp.close();
    },
  };
}

export type NoticeKind = 'info' | 'warn' | 'error';

export class Crew {
  mode: 'solo' | 'host' | 'join';
  host: HostSession | undefined;
  room: HostedRoom | undefined;
  invite: PendingInvite | undefined;
  /** For a joiner: the room they came through (reconnects), if any. */
  readonly joinedRoom: { room: string; relay: string } | undefined;
  readonly join: JoinSession | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly listeners = new Set<() => void>();
  private readonly noticeListeners = new Set<(text: string, kind: NoticeKind) => void>();

  constructor(
    readonly client: SimClient,
    readonly meta: ModelMeta,
    readonly config: SessionConfig,
    join?: { session: JoinSession; room?: { room: string; relay: string } },
  ) {
    this.join = join?.session;
    this.joinedRoom = join?.room;
    this.mode = join ? 'join' : 'solo';
  }

  get prefs(): CrewPrefs {
    return loadCrewPrefs(this.config.app);
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onNotice(fn: (text: string, kind: NoticeKind) => void): () => void {
    this.noticeListeners.add(fn);
    return () => this.noticeListeners.delete(fn);
  }

  notice(text: string, kind: NoticeKind = 'info'): void {
    for (const fn of this.noticeListeners) fn(text, kind);
  }

  changed(): void {
    for (const fn of this.listeners) fn();
  }

  // ---------------------------------------------------------------- permissions

  /** The host (or a solo player) supervises: time, restarts, scenarios. */
  get supervisor(): boolean {
    return this.mode !== 'join';
  }

  get rules(): SessionRules {
    return this.host?.rules ?? this.join?.rules ?? DEFAULT_RULES;
  }

  canOperate(id: string): boolean {
    return this.mode === 'join' ? Boolean(this.join?.canOperate(id)) : true;
  }

  /** Short description of this person's place in the session (header chip). */
  summary(): string {
    if (this.mode === 'host') {
      const n = this.host?.people().filter((p) => p.status === 'connected').length ?? 0;
      const waiting = this.host?.people().filter((p) => p.status === 'waiting').length ?? 0;
      return `Hosting · ${n} joined${waiting ? ` · ${waiting} waiting` : ''}`;
    }
    if (this.mode === 'join' && this.join) {
      const j = this.join;
      if (j.state === 'lost') return 'Connection lost';
      if (j.state === 'ended') return 'Session ended';
      return `${j.host}'s plant · ${this.accessText(j.access)}`;
    }
    return 'Crew';
  }

  accessText(a: Access): string {
    if (a.role === 'observer') return 'Observer';
    if (this.rules.freeForAll) return 'Operator (all areas)';
    const names = a.areas.map((id) => this.config.areas.find((x) => x.id === id)?.label ?? id);
    return names.length ? `Operator: ${names.join(', ')}` : 'Operator (no area yet)';
  }

  // ---------------------------------------------------------------- hosting

  startHosting(opts: { rules?: SessionRules; known?: HandoverPerson[] } = {}): void {
    if (this.mode !== 'solo') return;
    const name = this.prefs.name.trim() || 'Supervisor';
    this.host = new HostSession({
      config: this.config,
      inputs: this.meta.inputs,
      hostName: name,
      openSim: () => portSim(this.client.attachPort()),
      onChange: () => this.changed(),
      onNotice: (t) => this.notice(t),
      onHandoverReady: (next) => this.handoverDone(next),
      rules: opts.rules,
      known: opts.known,
    });
    this.client.identify(name);
    const host = this.host;
    this.timer = setInterval(() => host.tick(), 50);
    this.mode = 'host';
    this.notice(`Session started; you are the supervisor (${name})`);
    this.changed();
  }

  /** Open a room on the relay so people can join with a code. */
  async openRoom(): Promise<HostedRoom | undefined> {
    const relay = relayUrl(this.prefs.relay);
    if (!this.host || !relay) return undefined;
    if (this.room) return this.room;
    const host = this.host;
    this.room = await hostRoom(
      relay,
      this.config.app,
      { iceServers: iceServers(this.prefs) },
      (link) => host.addLink(link),
      (m) => this.notice(m, 'error'),
    );
    this.changed();
    return this.room;
  }

  /** A fresh invitation code to send someone by hand. */
  async newInvite(): Promise<void> {
    this.invite?.cancel();
    this.invite = undefined;
    this.changed();
    this.invite = await createInvite({ iceServers: iceServers(this.prefs) });
    this.changed();
  }

  /** Finish an invitation with the joiner's reply code. */
  async acceptReply(code: string): Promise<void> {
    const inv = this.invite;
    if (!inv || !this.host) throw new Error('Make an invitation first');
    const link = await inv.accept(code);
    if (this.invite === inv) this.invite = undefined;
    this.host.addLink(link);
    this.changed();
  }

  setRules(rules: Partial<SessionRules>): void {
    this.host?.setRules(rules);
    if (rules.lockSpeed) this.client.setTimeScale(1);
  }

  async handover(id: string): Promise<void> {
    if (!this.host) return;
    this.host.handover(id, await this.client.save());
  }

  endHosting(): void {
    if (!this.host) return;
    this.host.end();
    this.stopHosting();
    this.notice('Session ended');
  }

  private stopHosting(): void {
    this.room?.close();
    this.room = undefined;
    this.invite?.cancel();
    this.invite = undefined;
    clearInterval(this.timer);
    this.host = undefined;
    this.client.identify('');
    this.mode = 'solo';
    this.changed();
  }

  private handoverDone(next: { room: string | null; relay: string | null; token: string; to: string }): void {
    this.stopHosting();
    if (next.room && next.relay) {
      // Follow the plant to its new host, keeping a place in the crew.
      try {
        sessionStorage.setItem(tokenKey(this.config.app, next.room), next.token);
      } catch {
        /* storage unavailable: the new host will be asked */
      }
      this.notice(`The plant is now with ${next.to}; joining their session…`);
      setTimeout(() => location.assign(joinUrl(next.room!, next.relay!)), 800);
    } else {
      this.notice(`The plant is now with ${next.to}. Ask them for an invitation to rejoin; this window keeps a copy of the plant.`, 'warn');
    }
  }

  /** The link people can open to join (room code path). */
  joinLink(): string | undefined {
    return this.room ? joinUrl(this.room.room, this.room.relay) : undefined;
  }

  dispose(): void {
    if (this.mode === 'host') this.endHosting();
    this.join?.leave();
  }
}
