import { afterEach, describe, expect, it } from 'vitest';
import { createRelay } from '../server/relay.mjs';

let close: (() => void) | undefined;
afterEach(() => close?.());

async function start(opts?: { pollMs?: number; idleMs?: number }) {
  const server = createRelay(opts);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  close = () => {
    server.closeAllConnections();
    server.close();
  };
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (res.status === 204 ? undefined : await res.json()) as any };
  };
  return { call };
}

describe('session relay', () => {
  it('passes messages between a host and a joiner', async () => {
    const { call } = await start({ pollMs: 300 });
    const room = await call('POST', '/rooms', { app: 'unit1-pwr' });
    expect(room.status).toBe(200);
    const code = room.body.room as string;
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    const hostKey = room.body.key as string;

    const peer = await call('POST', `/rooms/${code.toLowerCase()}/peers`, {});
    expect(peer.body).toMatchObject({ peer: 'p1', app: 'unit1-pwr' });
    const { peer: id, key } = peer.body as { peer: string; key: string };

    // The host's poll waits until the joiner speaks.
    const waiting = call('GET', `/rooms/${code}/recv?id=host&key=${hostKey}`);
    expect((await call('POST', `/rooms/${code}/send`, { from: id, key, to: 'host', data: { kind: 'join' } })).status).toBe(204);
    expect((await waiting).body).toEqual([{ from: 'p1', data: { kind: 'join' } }]);

    await call('POST', `/rooms/${code}/send`, { from: 'host', key: hostKey, to: id, data: { kind: 'invite', code: 'x' } });
    expect((await call('GET', `/rooms/${code}/recv?id=${id}&key=${key}`)).body).toEqual([{ from: 'host', data: { kind: 'invite', code: 'x' } }]);
    // Nothing waiting: the poll returns empty after the timeout.
    expect((await call('GET', `/rooms/${code}/recv?id=${id}&key=${key}`)).body).toEqual([]);
  });

  it('refuses wrong keys, peer-to-peer messages and unknown rooms', async () => {
    const { call } = await start({ pollMs: 100 });
    const room = (await call('POST', '/rooms', { app: 'a' })).body as { room: string; key: string };
    const a = (await call('POST', `/rooms/${room.room}/peers`, {})).body as { peer: string; key: string };
    const b = (await call('POST', `/rooms/${room.room}/peers`, {})).body as { peer: string; key: string };
    expect((await call('POST', `/rooms/${room.room}/send`, { from: a.peer, key: 'nope', to: 'host', data: 1 })).status).toBe(403);
    expect((await call('POST', `/rooms/${room.room}/send`, { from: a.peer, key: a.key, to: b.peer, data: 1 })).status).toBe(404);
    expect((await call('GET', `/rooms/${room.room}/recv?id=host&key=${a.key}`)).status).toBe(403);
    expect((await call('POST', '/rooms/ZZZZZZ/peers', {})).status).toBe(404);
  });

  it('ends a room when the host closes it', async () => {
    const { call } = await start({ pollMs: 2000 });
    const room = (await call('POST', '/rooms', { app: 'a' })).body as { room: string; key: string };
    const a = (await call('POST', `/rooms/${room.room}/peers`, {})).body as { peer: string; key: string };
    const waiting = call('GET', `/rooms/${room.room}/recv?id=${a.peer}&key=${a.key}`);
    expect((await call('DELETE', `/rooms/${room.room}?key=wrong`)).status).toBe(403);
    expect((await call('DELETE', `/rooms/${room.room}?key=${room.key}`)).status).toBe(204);
    expect((await waiting).status).toBe(410);
    expect((await call('POST', `/rooms/${room.room}/peers`, {})).status).toBe(404);
  });
});
