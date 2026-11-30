/**
 * Joining a shared session: the screen shown instead of a local plant when
 * the page is opened with `?join` (optionally `?join=ROOM&relay=URL`).
 *
 * Once the host lets this person in, the normal interface is mounted on a
 * SimClient that talks to the host's plant. This module also handles what
 * happens later: a dropped connection (reconnect through the relay), the end
 * of the session, and being handed the plant (this window becomes the host).
 */
import { SimClient } from '../../engine/client';
import type { ModelMeta } from '../../engine/protocol';
import { JoinSession, type JoinEvent } from '../../engine/session/joinSession';
import type { SessionConfig } from '../../engine/session/policy';
import { joinRoom, normaliseRoom, relayUrl } from '../../engine/session/relay';
import { answerInvite } from '../../engine/session/rtc';
import type { Link, SessionMsg } from '../../engine/session/wire';
import { h } from '../dom';
import { Crew, iceServers, joinUrl, loadCrewPrefs, saveCrewPrefs, tokenKey } from './crew';

export interface JoinBoot {
  config: SessionConfig;
  /** Title shown on the join screen, e.g. "UNIT 1 · PWR simulator". */
  brand: string;
  /** Mount the interface on a client (replacing whatever is mounted). */
  mount: (client: SimClient, meta: ModelMeta, crew: Crew) => void;
  /** A new local session id (when this window is handed the plant). */
  newSession: () => string;
}

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err));

function readToken(app: string, room: string | undefined): string | undefined {
  if (!room) return undefined;
  try {
    return sessionStorage.getItem(tokenKey(app, room)) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeToken(app: string, room: string | undefined, token: string | undefined): void {
  if (!room || !token) return;
  try {
    sessionStorage.setItem(tokenKey(app, room), token);
  } catch {
    /* storage unavailable */
  }
}

/** A banner across the top of the page (connection lost, session ended). */
function banner(text: string, kind: 'warn' | 'error', ...actions: HTMLElement[]): HTMLElement {
  document.querySelector('.crew-banner')?.remove();
  const el = h('div', { className: `crew-banner ${kind}`, role: 'alert' }, h('span', {}, text), ...actions);
  document.body.append(el);
  return el;
}

function homeButton(label = 'Run my own plant'): HTMLButtonElement {
  const b = h('button', { type: 'button', className: 'hdr-btn' }, label);
  b.onclick = () => {
    const url = new URL(location.href);
    url.search = '';
    location.assign(url.toString());
  };
  return b;
}

function againButton(): HTMLButtonElement {
  const b = h('button', { type: 'button', className: 'hdr-btn on' }, 'Join again');
  b.onclick = () => {
    const url = new URL(location.href);
    url.search = '?join';
    location.assign(url.toString());
  };
  return b;
}

export function bootJoin(root: HTMLElement, boot: JoinBoot): void {
  const { config } = boot;
  const params = new URLSearchParams(location.search);
  const prefs = loadCrewPrefs(config.app);
  const roomParam = normaliseRoom(params.get('join') ?? '');
  const relayParam = relayUrl(params.get('relay') ?? '') || relayUrl(prefs.relay);

  // ---------------------------------------------------------------- form
  const status = h('p', { className: 'crew-status', role: 'status' });
  const nameInput = h('input', { type: 'text', value: prefs.name, maxLength: 40, placeholder: 'Your name', className: 'crew-input', required: true });
  const roomInput = h('input', { type: 'text', value: roomParam, maxLength: 9, placeholder: 'ABC 123', className: 'crew-input crew-room-input', autocapitalize: 'characters' });
  const relayInput = h('input', { type: 'url', value: relayParam, placeholder: 'https://relay.example.org', className: 'crew-input' });
  const inviteInput = h('textarea', { rows: 4, className: 'crew-input crew-code', placeholder: 'Paste the invitation code from the host' });
  const replyOut = h('textarea', { rows: 4, readOnly: true, className: 'crew-input crew-code' });
  const replyBox = h('div', { className: 'crew-reply', hidden: true });
  const joinRoomBtn = h('button', { type: 'button', className: 'hdr-btn on' }, 'Join');
  const replyBtn = h('button', { type: 'button', className: 'hdr-btn on' }, 'Make my reply code');
  const copyReply = h('button', { type: 'button', className: 'hdr-btn' }, 'Copy');
  copyReply.onclick = () => void navigator.clipboard?.writeText(replyOut.value).then(() => (copyReply.textContent = 'Copied'));
  replyBox.append(h('label', {}, 'Send this reply code back to the host', replyOut), h('div', { className: 'crew-row' }, copyReply));

  const name = () => nameInput.value.trim();
  const remember = () => saveCrewPrefs(config.app, { ...loadCrewPrefs(config.app), name: name(), relay: relayInput.value.trim() || loadCrewPrefs(config.app).relay });
  const needName = () => {
    if (name()) return false;
    status.textContent = 'Enter your name first: the crew sees it next to everything you do.';
    nameInput.focus();
    return true;
  };

  joinRoomBtn.onclick = async () => {
    if (needName()) return;
    const relay = relayUrl(relayInput.value);
    const room = normaliseRoom(roomInput.value);
    if (!relay || room.length < 4) {
      status.textContent = 'Enter the room code (and the relay address, if the link did not include it).';
      return;
    }
    remember();
    joinRoomBtn.disabled = true;
    status.textContent = 'Contacting the host…';
    try {
      const link = await joinRoom(relay, room, config.app, { iceServers: iceServers(loadCrewPrefs(config.app)) });
      start(link, { room, relay });
    } catch (err) {
      status.textContent = msg(err);
      joinRoomBtn.disabled = false;
    }
  };

  replyBtn.onclick = async () => {
    if (needName()) return;
    remember();
    replyBtn.disabled = true;
    status.textContent = 'Preparing your reply…';
    try {
      const { code, link } = await answerInvite(inviteInput.value, { iceServers: iceServers(loadCrewPrefs(config.app)) });
      replyOut.value = code;
      replyBox.hidden = false;
      status.textContent = 'Send the reply code to the host. This page connects as soon as they paste it.';
      start(await link, undefined);
    } catch (err) {
      status.textContent = msg(err);
      replyBtn.disabled = false;
    }
  };

  const roomSection = h(
    'section',
    { className: 'crew-section' },
    h('h3', {}, 'With a room code'),
    h('div', { className: 'crew-row' }, h('label', {}, 'Room code', roomInput), joinRoomBtn),
    h('details', { className: 'crew-settings', open: !relayParam }, h('summary', {}, 'Relay address'), h('label', {}, 'Session relay', relayInput)),
  );
  const inviteSection = h(
    'section',
    { className: 'crew-section' },
    h('h3', {}, 'With an invitation code'),
    h('label', {}, 'Invitation code', inviteInput),
    h('div', { className: 'crew-row' }, replyBtn),
    replyBox,
  );
  root.replaceChildren(
    h(
      'div',
      { className: 'crew-join' },
      h(
        'div',
        { className: 'crew-dialog' },
        h('h2', {}, `Join a shared session`),
        h('p', { className: 'crew-intro' }, `${boot.brand}. The plant runs on the host's computer; you see every screen and operate the areas the host gives you.`),
        h('label', {}, 'Your name', nameInput),
        roomParam ? roomSection : inviteSection,
        roomParam ? inviteSection : roomSection,
        status,
        h('div', { className: 'crew-row' }, homeButton('Back to my own plant')),
      ),
    ),
  );
  if (roomParam && relayParam && name()) joinRoomBtn.click();
  else (name() ? (roomParam ? joinRoomBtn : inviteInput) : nameInput).focus();

  // ---------------------------------------------------------------- session
  function start(link: Link, room: { room: string; relay: string } | undefined): void {
    let crew: Crew | undefined;
    let tookOver = false;
    let reconnecting = false;
    const js = new JoinSession({ config, name: name(), token: readToken(config.app, room?.room), onEvent: (e) => void onEvent(e) });
    const client = new SimClient({ port: js.port, gate: js.gate });
    const ticker = setInterval(() => js.tick(), 1000);

    async function onEvent(e: JoinEvent): Promise<void> {
      if (tookOver) return;
      switch (e.kind) {
        case 'state':
          if (js.state === 'waiting') status.textContent = 'Waiting for the host to let you in…';
          if (js.state === 'admitted') {
            writeToken(config.app, room?.room, js.token);
            document.querySelector('.crew-banner')?.remove();
          }
          if (js.state === 'lost') lost();
          crew?.changed();
          return;
        case 'roster':
          crew?.changed();
          return;
        case 'denied':
          crew?.notice(e.reason, 'warn');
          return;
        case 'ended':
          clearInterval(ticker);
          if (e.next) {
            writeToken(config.app, e.next.room, e.next.token);
            banner(`${e.reason}. Moving to the new host…`, 'warn');
            setTimeout(() => location.assign(joinUrl(e.next!.room, e.next!.relay)), 800);
          } else if (crew) banner(e.reason, 'warn', againButton(), homeButton());
          else {
            status.textContent = e.reason;
            joinRoomBtn.disabled = replyBtn.disabled = false;
          }
          crew?.changed();
          return;
        case 'handover':
          return takeOver(e.msg);
      }
    }

    function lost(): void {
      if (!crew) {
        status.textContent = 'The connection to the host was lost.';
        return;
      }
      if (!room) {
        banner('Lost the connection to the host. Ask them for a new invitation code.', 'error', againButton(), homeButton());
        return;
      }
      banner('Lost the connection to the host. Reconnecting…', 'error', homeButton());
      if (reconnecting) return;
      reconnecting = true;
      const attempt = async () => {
        if (js.state !== 'lost') {
          reconnecting = false;
          return;
        }
        try {
          js.attach(await joinRoom(room.relay, room.room, config.app, { iceServers: iceServers(loadCrewPrefs(config.app)) }, 20_000));
          reconnecting = false;
        } catch (err) {
          const gone = /No session|ended/.test(msg(err));
          if (gone) {
            reconnecting = false;
            banner('The session has ended.', 'warn', homeButton());
          } else setTimeout(() => void attempt(), 3000);
        }
      };
      void attempt();
    }

    async function takeOver(m: Extract<SessionMsg, { t: 'handover' }>): Promise<void> {
      if (!confirm(`${m.from} is handing the plant to you. It will run on this computer and you become the shift supervisor. Take over?`)) {
        js.send({ t: 'handover-declined' });
        return;
      }
      tookOver = true;
      clearInterval(ticker);
      try {
        const local = new SimClient({ session: boot.newSession() });
        const meta = await local.ready;
        await local.load(m.snapshot);
        const next = new Crew(local, meta, config);
        next.startHosting({ rules: m.rules, known: m.people });
        let roomCode: string | null = null;
        const relay = room?.relay ?? relayUrl(loadCrewPrefs(config.app).relay);
        if (relay) {
          saveCrewPrefs(config.app, { ...loadCrewPrefs(config.app), relay });
          roomCode = (await next.openRoom().catch(() => undefined))?.room ?? null;
        }
        js.send({ t: 'handover-ready', room: roomCode, relay: roomCode ? relay : null });
        setTimeout(() => js.leave(), 1500);
        history.replaceState(null, '', location.pathname);
        if (!local.lastFrame) await new Promise<void>((resolve) => local.onFrame(() => resolve()));
        document.querySelector('.crew-banner')?.remove();
        boot.mount(local, meta, next);
        next.notice(`You now hold the plant${roomCode ? `; room code ${roomCode}` : '. Send the others new invitation codes from the crew panel'}.`, 'warn');
      } catch (err) {
        banner(`Could not take over the plant: ${msg(err)}`, 'error', homeButton());
      }
    }

    js.attach(link);
    status.textContent = 'Connected. Introducing you to the host…';
    void client.ready.then(async (meta) => {
      if (!client.lastFrame) await new Promise<void>((resolve) => client.onFrame(() => resolve()));
      if (tookOver) return;
      crew = new Crew(client, meta, config, { session: js, room });
      boot.mount(client, meta, crew);
      crew.notice(`Joined ${js.host}'s session as ${crew.accessText(js.access)}`);
    });
  }
}
