import './style.css';
import './ui/modern/modern.css';
import './ui/retro/retro.css';
import { SimClient } from './engine/client';
import { mountDebugView } from './ui/debug/debugView';
import { mountApp } from './ui/modern/app';

const root = document.getElementById('app')!;

/**
 * Session id: windows opened with "New window" carry it in the URL and share
 * one simulation. A reload keeps it (sessionStorage), so a reload rejoins the
 * running plant if another window still holds it.
 */
function sessionId(): string {
  const fromUrl = new URLSearchParams(location.search).get('session');
  let id = fromUrl ?? '';
  try {
    id ||= sessionStorage.getItem('unit2.session') ?? '';
    id ||= Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem('unit2.session', id);
  } catch {
    id ||= Math.random().toString(36).slice(2, 10);
  }
  return id;
}

const session = sessionId();
const client = new SimClient({ session });

client.ready
  .then(async (meta) => {
    // Wait for the first frame so every widget has data to show.
    if (!client.lastFrame) await new Promise<void>((resolve) => client.onFrame(() => resolve()));
    // `?debug` opens the bare developer panel.
    if (new URLSearchParams(location.search).has('debug')) mountDebugView(root, client, meta);
    else mountApp(root, client, meta, { session });
  })
  .catch((err: unknown) => {
    root.textContent = `Failed to start simulation: ${err instanceof Error ? err.message : String(err)}`;
  });
