/**
 * Shared sessions: WebRTC data channels between the host and each joiner.
 * Peer to peer, so the site itself stays static.
 *
 * Connecting needs one exchange of descriptions (an offer from the host, an
 * answer from the joiner). They travel either through the relay (room codes,
 * relay.ts) or by hand as text: an *invitation code* the host sends by chat,
 * and a *reply code* the joiner sends back. Candidates are gathered before a
 * code is made, so a single exchange is enough.
 *
 * Public STUN servers get most home and mobile connections through directly;
 * strict corporate or carrier networks need a TURN relay, which the host or
 * joiner can add in the session settings.
 */
import type { Link } from './wire';

export const DEFAULT_ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

export interface RtcOptions {
  iceServers?: RTCIceServer[];
  /** Give up gathering candidates after this long and use what there is, ms. */
  gatherMs?: number;
  /** Give up on a connection that has not opened after this long, ms. */
  connectMs?: number;
}

const OFFER = 'U1I.';
const ANSWER = 'U1R.';

// ---------------------------------------------------------------- codes

async function deflate(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64 = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));

/** Pack a session description into a short code to paste. */
export async function encodeCode(kind: 'offer' | 'answer', sdp: string): Promise<string> {
  return (kind === 'offer' ? OFFER : ANSWER) + toB64(await deflate(sdp));
}

/** Unpack a pasted code; throws a readable error if it is not one. */
export async function decodeCode(code: string, expect: 'offer' | 'answer'): Promise<string> {
  const c = code.replace(/\s+/g, '');
  const prefix = expect === 'offer' ? OFFER : ANSWER;
  if (!c.startsWith(prefix)) {
    const other = expect === 'offer' ? ANSWER : OFFER;
    throw new Error(
      c.startsWith(other)
        ? expect === 'offer'
          ? 'That is a reply code; paste the invitation code from the host'
          : 'That is an invitation code; paste the reply code from the person joining'
        : 'That does not look like a session code',
    );
  }
  try {
    return await inflate(fromB64(c.slice(prefix.length)));
  } catch {
    throw new Error('The code is incomplete or damaged; copy it again');
  }
}

// ---------------------------------------------------------------- connections

function waitForCandidates(pc: RTCPeerConnection, ms: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => pc.iceGatheringState === 'complete' && done();
    const timer = setTimeout(done, ms);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

/** A Link over an open data channel. */
function channelLink(pc: RTCPeerConnection, dc: RTCDataChannel): Link {
  let closed = false;
  const link: Link = {
    send(text) {
      if (!closed && dc.readyState === 'open') dc.send(text);
    },
    close() {
      if (closed) return;
      closed = true;
      // Let anything just sent (a goodbye) leave before closing.
      setTimeout(() => {
        dc.close();
        pc.close();
      }, 300);
      queueMicrotask(() => link.onClose?.());
    },
    onMessage: undefined,
    onClose: undefined,
  };
  dc.onmessage = (e) => typeof e.data === 'string' && link.onMessage?.(e.data);
  const lost = () => {
    if (closed) return;
    closed = true;
    pc.close();
    link.onClose?.();
  };
  dc.onclose = lost;
  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') lost();
  });
  return link;
}

function opened(pc: RTCPeerConnection, dc: RTCDataChannel, ms: number): Promise<Link> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pc.close();
      reject(new Error('Could not connect. One of the networks may need a TURN relay (session settings).'));
    }, ms);
    const open = () => {
      clearTimeout(timer);
      resolve(channelLink(pc, dc));
    };
    if (dc.readyState === 'open') open();
    else dc.onopen = open;
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed') {
        clearTimeout(timer);
        reject(new Error('The connection failed. One of the networks may need a TURN relay (session settings).'));
      }
    });
  });
}

export interface PendingInvite {
  /** The invitation code for the joiner. */
  code: string;
  /** Finish with the joiner's reply code; resolves when the channel is open. */
  accept(reply: string): Promise<Link>;
  cancel(): void;
}

/** Host: make an invitation for one person. */
export async function createInvite(opts: RtcOptions = {}): Promise<PendingInvite> {
  const pc = new RTCPeerConnection({ iceServers: opts.iceServers ?? DEFAULT_ICE });
  const dc = pc.createDataChannel('unit-session', { ordered: true });
  await pc.setLocalDescription(await pc.createOffer());
  await waitForCandidates(pc, opts.gatherMs ?? 4000);
  const code = await encodeCode('offer', pc.localDescription!.sdp);
  return {
    code,
    async accept(reply) {
      const sdp = await decodeCode(reply, 'answer');
      await pc.setRemoteDescription({ type: 'answer', sdp });
      return opened(pc, dc, opts.connectMs ?? 20_000);
    },
    cancel: () => pc.close(),
  };
}

/** Joiner: answer an invitation. Returns the reply code and the connection to come. */
export async function answerInvite(invite: string, opts: RtcOptions = {}): Promise<{ code: string; link: Promise<Link> }> {
  const sdp = await decodeCode(invite, 'offer');
  const pc = new RTCPeerConnection({ iceServers: opts.iceServers ?? DEFAULT_ICE });
  const channel = new Promise<RTCDataChannel>((resolve) => {
    pc.ondatachannel = (e) => resolve(e.channel);
  });
  await pc.setRemoteDescription({ type: 'offer', sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await waitForCandidates(pc, opts.gatherMs ?? 4000);
  const code = await encodeCode('answer', pc.localDescription!.sdp);
  const ms = opts.connectMs ?? 60_000;
  const link = Promise.race([
    channel.then((dc) => opened(pc, dc, ms)),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('The host did not connect. Check they pasted your reply code, or ask for a new invitation.')), ms),
    ),
  ]);
  return { code, link };
}
