/**
 * Shared sessions: the room-code path. The host opens a room on a small relay
 * (server/relay.mjs) and shares its six-letter code; each joiner asks to join
 * through the relay, and the two exchange the WebRTC invitation and reply
 * there instead of by hand. After that the relay is out of the way.
 */
import { answerInvite, createInvite, type PendingInvite, type RtcOptions } from './rtc';
import type { Link } from './wire';

interface Msg {
  from: string;
  data: { kind: 'join' } | { kind: 'invite'; code: string } | { kind: 'reply'; code: string } | { kind: 'error'; message: string };
}

export class RelayError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Normalise a relay address typed by a person. */
export function relayUrl(raw: string): string {
  const t = raw.trim().replace(/\/+$/, '');
  if (!t) return '';
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

/** Room codes are case-insensitive and may be typed with spaces or dashes. */
export const normaliseRoom = (raw: string) => raw.replace(/[^0-9a-z]/gi, '').toUpperCase();

async function call<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { ...init, headers: { 'content-type': 'application/json' } });
  } catch {
    throw new RelayError('Could not reach the session relay', 0);
  }
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new RelayError(body.error ?? `Relay error ${res.status}`, res.status);
  return body as T;
}

const post = <T>(base: string, path: string, body: unknown) => call<T>(base, path, { method: 'POST', body: JSON.stringify(body) });

/** Poll a mailbox until stopped; `onMsg` gets each message. Ends on 404/410 (room gone). */
async function pollLoop(base: string, room: string, id: string, key: string, onMsg: (m: Msg) => void, stopped: () => boolean): Promise<void> {
  let failures = 0;
  while (!stopped()) {
    try {
      const msgs = await call<Msg[]>(base, `/rooms/${room}/recv?id=${encodeURIComponent(id)}&key=${key}`);
      failures = 0;
      for (const m of msgs) if (!stopped()) onMsg(m);
    } catch (err) {
      if (err instanceof RelayError && (err.status === 404 || err.status === 410 || err.status === 403)) throw err;
      if (++failures > 5) throw err;
      await new Promise((r) => setTimeout(r, 1000 * failures));
    }
  }
}

export interface HostedRoom {
  room: string;
  relay: string;
  close(): void;
}

/**
 * Open a room and keep answering join requests: each request gets its own
 * WebRTC invitation, and `onLink` gets each connection once it opens.
 */
export async function hostRoom(
  relay: string,
  app: string,
  opts: RtcOptions,
  onLink: (link: Link) => void,
  onError: (message: string) => void,
): Promise<HostedRoom> {
  const { room, key } = await post<{ room: string; key: string }>(relay, '/rooms', { app });
  let stopped = false;
  const pending = new Map<string, PendingInvite>();
  const reply = (to: string, data: Msg['data']) => post(relay, `/rooms/${room}/send`, { from: 'host', key, to, data }).catch(() => undefined);
  void pollLoop(
    relay,
    room,
    'host',
    key,
    (m) => {
      if (m.data.kind === 'join') {
        void createInvite(opts)
          .then((inv) => {
            pending.get(m.from)?.cancel();
            pending.set(m.from, inv);
            return reply(m.from, { kind: 'invite', code: inv.code });
          })
          .catch((err: unknown) => onError(`Could not prepare a connection: ${String(err)}`));
      } else if (m.data.kind === 'reply') {
        const inv = pending.get(m.from);
        pending.delete(m.from);
        inv
          ?.accept(m.data.code)
          .then(onLink)
          .catch((err: unknown) => onError(err instanceof Error ? err.message : String(err)));
      }
    },
    () => stopped,
  ).catch((err: unknown) => {
    if (!stopped) onError(`The session relay dropped the room: ${err instanceof Error ? err.message : String(err)}`);
  });
  return {
    room,
    relay,
    close() {
      stopped = true;
      for (const inv of pending.values()) inv.cancel();
      void call(relay, `/rooms/${room}?key=${key}`, { method: 'DELETE' }).catch(() => undefined);
    },
  };
}

/** Join a room: ask the host, answer their invitation, and wait for the connection. */
export async function joinRoom(relay: string, roomCode: string, app: string, opts: RtcOptions, timeoutMs = 60_000): Promise<Link> {
  const room = normaliseRoom(roomCode);
  const me = await post<{ peer: string; key: string; app: string }>(relay, `/rooms/${room}/peers`, {});
  if (me.app && me.app !== app) throw new Error('That room code is for the other simulator');
  await post(relay, `/rooms/${room}/send`, { from: me.peer, key: me.key, to: 'host', data: { kind: 'join' } });
  let stopped = false;
  try {
    return await new Promise<Link>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The host did not answer. Check the room code, or try again.')), timeoutMs);
      void pollLoop(
        relay,
        room,
        me.peer,
        me.key,
        (m) => {
          if (m.data.kind !== 'invite') return;
          stopped = true;
          answerInvite(m.data.code, opts)
            .then(async ({ code, link }) => {
              await post(relay, `/rooms/${room}/send`, { from: me.peer, key: me.key, to: 'host', data: { kind: 'reply', code } });
              resolve(await link);
            })
            .catch((err: unknown) => reject(err instanceof Error ? err : new Error(String(err))))
            .finally(() => clearTimeout(timer));
        },
        () => stopped,
      ).catch((err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  } finally {
    stopped = true;
  }
}
