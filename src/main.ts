import './style.css';
import './ui/modern/modern.css';
import './ui/retro/retro.css';
import './ui/session/session.css';
import { SimClient } from './engine/client';
import { SESSION_CONFIG } from './sim/sessionAreas';
import { mountDebugView } from './ui/debug/debugView';
import { mountApp } from './ui/modern/app';
import { Crew } from './ui/session/crew';
import { bootJoin } from './ui/session/joinScreen';

const root = document.getElementById('app')!;
const params = new URLSearchParams(location.search);

const newId = () => Math.random().toString(36).slice(2, 10);

/**
 * Session id: windows opened with "New window" carry it in the URL and share
 * one simulation. A reload keeps it (sessionStorage), so a reload rejoins the
 * running plant if another window still holds it.
 */
function sessionId(): string {
  let id = params.get('session') ?? '';
  try {
    id ||= sessionStorage.getItem('unit2.session') ?? '';
    id ||= newId();
    sessionStorage.setItem('unit2.session', id);
  } catch {
    id ||= newId();
  }
  return id;
}

const fail = (err: unknown) => {
  root.textContent = `Failed to start simulation: ${err instanceof Error ? err.message : String(err)}`;
};

if (params.has('join')) {
  // A shared session on someone else's computer (R12).
  bootJoin(root, {
    config: SESSION_CONFIG,
    brand: 'UNIT 2 · RBMK simulator',
    mount: (client, meta, crew) => mountApp(root, client, meta, { crew }),
    newSession: () => {
      const id = newId();
      try {
        sessionStorage.setItem('unit2.session', id);
      } catch {
        /* storage unavailable */
      }
      return id;
    },
  });
} else {
  const session = sessionId();
  const client = new SimClient({ session });
  client.ready
    .then(async (meta) => {
      // Wait for the first frame so every widget has data to show.
      if (!client.lastFrame) await new Promise<void>((resolve) => client.onFrame(() => resolve()));
      // `?debug` opens the bare developer panel.
      if (params.has('debug')) mountDebugView(root, client, meta);
      else mountApp(root, client, meta, { session, crew: new Crew(client, meta, SESSION_CONFIG) });
    })
    .catch(fail);
}
