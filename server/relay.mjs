#!/usr/bin/env node
/**
 * Shared-session signalling relay: lets a host share a short room code
 * instead of copying connection codes by hand.
 *
 * It only passes the one-off connection messages between a host and the
 * people joining; the plant itself then runs peer to peer and never touches
 * this server. No dependencies: `node server/relay.mjs` (PORT, default 8787).
 *
 * Endpoints (JSON bodies, CORS open):
 *   POST   /rooms                     {app}             → {room, key}      host opens a room
 *   POST   /rooms/:room/peers         {}                → {peer, key}      someone asks to join
 *   POST   /rooms/:room/send          {from, key, to, data} → 204          a message to the host or a peer
 *   GET    /rooms/:room/recv?id=&key=                   → [{from, data}]   waits up to 20 s for messages
 *   DELETE /rooms/:room?key=                            → 204              host closes the room
 *
 * A room lives while its host keeps polling (it is gone a minute after the
 * host stops) and at most 12 hours. Messages are capped in size and number.
 */
import { createServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I
const MAX_BODY = 64 * 1024;
const MAX_QUEUE = 100;
const MAX_ROOMS = 500;
const MAX_PEERS = 32;
const IDLE_MS = 60_000;
const ROOM_MAX_MS = 12 * 3600_000;
const POLL_MS = 20_000;

/** Create the relay (not yet listening). Options are for tests. */
export function createRelay({ pollMs = POLL_MS, idleMs = IDLE_MS } = {}) {
  /** @type {Map<string, any>} */
  const rooms = new Map();
  const key = () => randomBytes(16).toString('hex');

  const mailbox = () => ({ queue: [], waiter: null, seen: Date.now() });
  const deliver = (box, msg) => {
    if (box.queue.length >= MAX_QUEUE) box.queue.shift();
    box.queue.push(msg);
    if (box.waiter) box.waiter();
  };

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [code, r] of rooms) {
      if (now - r.host.seen > idleMs || now - r.created > ROOM_MAX_MS) {
        closeRoom(code);
        continue;
      }
      for (const [id, p] of r.peers) if (now - p.seen > idleMs) r.peers.delete(id);
    }
  }, Math.min(10_000, idleMs / 2));
  sweep.unref?.();

  function closeRoom(code) {
    const r = rooms.get(code);
    if (!r) return;
    rooms.delete(code);
    r.closed = true;
    for (const box of [r.host, ...r.peers.values()]) box.waiter?.();
  }

  function newCode() {
    for (;;) {
      let c = '';
      for (let i = 0; i < 6; i++) c += ALPHABET[randomInt(ALPHABET.length)];
      if (!rooms.has(c)) return c;
    }
  }

  const send = (res, status, body) => {
    res.writeHead(status, {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'cache-control': 'no-store',
    });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new Error('too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
        } catch {
          reject(new Error('bad json'));
        }
      });
      req.on('error', reject);
    });

  /** The mailbox for `id` in room `r`, if `k` is its key. */
  const boxFor = (r, id, k) => {
    if (id === 'host') return r.hostKey === k ? r.host : null;
    const p = r.peers.get(String(id));
    return p && p.key === k ? p : null;
  };

  async function handle(req, res) {
    if (req.method === 'OPTIONS') return send(res, 204);
    const url = new URL(req.url ?? '/', 'http://relay');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'rooms') return send(res, 404, { error: 'not found' });
    try {
      if (parts.length === 1 && req.method === 'POST') {
        const body = await readBody(req);
        if (rooms.size >= MAX_ROOMS) return send(res, 503, { error: 'relay full' });
        const room = newCode();
        const hostKey = key();
        rooms.set(room, { app: String(body.app ?? ''), hostKey, host: mailbox(), peers: new Map(), created: Date.now(), nextPeer: 1 });
        return send(res, 200, { room, key: hostKey });
      }
      const r = rooms.get(String(parts[1] ?? '').toUpperCase());
      if (!r) return send(res, 404, { error: 'No session with that code (it may have ended)' });
      const action = parts[2];
      if (!action && req.method === 'DELETE') {
        if (url.searchParams.get('key') !== r.hostKey) return send(res, 403, { error: 'forbidden' });
        closeRoom(String(parts[1]).toUpperCase());
        return send(res, 204);
      }
      if (action === 'peers' && req.method === 'POST') {
        await readBody(req);
        if (r.peers.size >= MAX_PEERS) return send(res, 503, { error: 'This session is full' });
        const peer = `p${r.nextPeer++}`;
        const box = { ...mailbox(), key: key() };
        r.peers.set(peer, box);
        return send(res, 200, { peer, key: box.key, app: r.app });
      }
      if (action === 'send' && req.method === 'POST') {
        const body = await readBody(req);
        const from = String(body.from ?? '');
        if (!boxFor(r, from, body.key)) return send(res, 403, { error: 'forbidden' });
        const to = String(body.to ?? '');
        // Peers talk only to the host; the host talks to any peer.
        const target = to === 'host' ? (from === 'host' ? null : r.host) : from === 'host' ? r.peers.get(to) : null;
        if (!target) return send(res, 404, { error: 'no such recipient' });
        deliver(target, { from, data: body.data ?? null });
        return send(res, 204);
      }
      if (action === 'recv' && req.method === 'GET') {
        const box = boxFor(r, url.searchParams.get('id') ?? '', url.searchParams.get('key'));
        if (!box) return send(res, 403, { error: 'forbidden' });
        box.seen = Date.now();
        if (!box.queue.length && !r.closed) {
          await new Promise((resolve) => {
            const timer = setTimeout(resolve, pollMs);
            box.waiter = () => {
              clearTimeout(timer);
              resolve();
            };
            req.on('close', () => {
              clearTimeout(timer);
              resolve();
            });
          });
          box.waiter = null;
        }
        box.seen = Date.now();
        if (r.closed) return send(res, 410, { error: 'The session has ended' });
        const out = box.queue.splice(0);
        return send(res, 200, out);
      }
      return send(res, 404, { error: 'not found' });
    } catch (err) {
      return send(res, 400, { error: err instanceof Error ? err.message : 'bad request' });
    }
  }

  const server = createServer((req, res) => void handle(req, res));
  server.on('close', () => clearInterval(sweep));
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT ?? 8787);
  createRelay().listen(port, () => console.log(`Session relay listening on :${port}`));
}
