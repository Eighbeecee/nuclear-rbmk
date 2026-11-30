/**
 * Shared sessions: what travels over a peer connection, and how it is framed.
 *
 * A connection carries two kinds of message: the ordinary simulation protocol
 * (`sim`: the same messages a browser window exchanges with the worker) and
 * session control (`ses`: joining, roles, hand-over). Everything is JSON text.
 * Long messages (saved plants, long trend histories) are cut into chunks,
 * because data channels limit the size of one message.
 */
import type { FromSim, ToSim } from '../protocol';
import type { Snapshot } from '../types';

/** Bumped when the session messages change incompatibly. */
export const SESSION_PROTOCOL = 1;

export type Role = 'operator' | 'observer';

/** What one person may do. The host is the supervisor and may do everything. */
export interface Access {
  role: Role;
  /** Control areas this person holds (operators). */
  areas: string[];
}

export interface SessionRules {
  /** Anyone admitted as an operator may operate any control. */
  freeForAll: boolean;
  /** The host keeps the simulation at 1× (crew training). */
  lockSpeed: boolean;
}

export const DEFAULT_RULES: SessionRules = { freeForAll: false, lockSpeed: false };

export interface RosterEntry {
  id: string;
  name: string;
  /** 'supervisor' for the host. */
  role: Role | 'supervisor';
  areas: string[];
  status: 'waiting' | 'connected' | 'away';
}

/** People carried to the new host on a hand-over, so they are let straight back in. */
export interface HandoverPerson {
  name: string;
  token: string;
  access: Access;
}

/** Session control messages. */
export type SessionMsg =
  // Joiner → host
  | { t: 'hello'; v: number; app: string; name: string; token?: string }
  | { t: 'ping' }
  /** The new host's room for a hand-over (null without a relay). */
  | { t: 'handover-ready'; room: string | null; relay: string | null }
  | { t: 'handover-declined' }
  // Host → joiner
  /** The host has the request and will decide. */
  | { t: 'waiting' }
  | { t: 'welcome'; id: string; token: string; host: string; access: Access; rules: SessionRules; roster: RosterEntry[] }
  | { t: 'roster'; roster: RosterEntry[]; rules: SessionRules }
  | { t: 'access'; access: Access }
  | { t: 'denied'; reason: string }
  | { t: 'handover'; snapshot: Snapshot; rules: SessionRules; people: HandoverPerson[]; from: string }
  /** The session is over for this person; `next` is where it continues, if anywhere. */
  | { t: 'ended'; reason: string; next?: { room: string; relay: string; token: string } };

export type Wire = { c: 'sim'; m: ToSim | FromSim } | { c: 'ses'; m: SessionMsg };

/** Largest piece sent as one data-channel message, in characters. */
export const CHUNK = 16_000;
const CHUNK_MARK = '\u0001';

let chunkSeq = 0;

/** Encode a message as one or more strings to send in order. */
export function encodeWire(w: Wire, chunk = CHUNK): string[] {
  const text = JSON.stringify(w);
  if (text.length <= chunk) return [text];
  const id = (chunkSeq = (chunkSeq + 1) % 1e9).toString(36);
  const n = Math.ceil(text.length / chunk);
  const parts: string[] = [];
  for (let i = 0; i < n; i++) parts.push(`${CHUNK_MARK}${id}:${i}:${n}:${text.slice(i * chunk, (i + 1) * chunk)}`);
  return parts;
}

/** Reassembles chunked messages. Returns a message once it is complete. */
export class WireDecoder {
  private readonly partial = new Map<string, string[]>();

  feed(text: string): Wire | undefined {
    if (!text.startsWith(CHUNK_MARK)) return parse(text);
    const m = /^.([0-9a-z]+):(\d+):(\d+):/.exec(text);
    if (!m) return undefined;
    const [head, id, i, n] = m as unknown as [string, string, string, string];
    const total = Number(n);
    if (total > 10_000) return undefined;
    let parts = this.partial.get(id);
    if (!parts) {
      parts = new Array<string>(total);
      this.partial.set(id, parts);
      // A message never completed should not pile up.
      if (this.partial.size > 8) this.partial.delete(this.partial.keys().next().value!);
    }
    parts[Number(i)] = text.slice(head.length);
    for (let k = 0; k < total; k++) if (parts[k] === undefined) return undefined;
    this.partial.delete(id);
    return parse(parts.join(''));
  }
}

function parse(text: string): Wire | undefined {
  try {
    const w = JSON.parse(text) as Wire;
    return w && (w.c === 'sim' || w.c === 'ses') && typeof w.m === 'object' && w.m !== null ? w : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A message pipe to one other person, whatever carries it (a WebRTC data
 * channel in the browser, an in-memory pair in tests). Text in, text out.
 */
export interface Link {
  send(text: string): void;
  close(): void;
  onMessage: ((text: string) => void) | undefined;
  onClose: (() => void) | undefined;
}

/** Send a message over a link, chunked as needed. */
export function sendWire(link: Link, w: Wire): void {
  for (const part of encodeWire(w)) link.send(part);
}

/** Two connected in-memory links (tests, and same-page demos). Delivery is asynchronous, like a network. */
export function linkPair(): [Link, Link] {
  let closed = false;
  const make = (): Link => ({ send: () => undefined, close: () => undefined, onMessage: undefined, onClose: undefined });
  const a = make();
  const b = make();
  const wire = (from: Link, to: Link) => {
    from.send = (text) => {
      // Like a network: what was sent before a close still arrives.
      if (!closed) queueMicrotask(() => to.onMessage?.(text));
    };
    from.close = () => {
      if (closed) return;
      closed = true;
      queueMicrotask(() => {
        a.onClose?.();
        b.onClose?.();
      });
    };
  };
  wire(a, b);
  wire(b, a);
  return [a, b];
}
