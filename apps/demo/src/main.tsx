import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import './index.css';
import { App } from '../../web/src/App';
import { api, setStoredToken } from '../../web/src/api/client';
import { setTransport, type EventStream } from '../../web/src/api/transport';
import { DemoBanner } from './DemoBanner';
import { createDemoServer, type DemoServer } from './demo-server';

const POLL_TICK_MS = 10_000;

function openEvents(server: DemoServer): EventStream {
  const target = new EventTarget();
  const unsubscribe = server.eventHub.subscribe((ev) => target.dispatchEvent(new Event(ev.type)));
  const stream: EventStream = {
    onopen: null,
    onerror: null,
    addEventListener: (type, listener) => target.addEventListener(type, listener),
    close: unsubscribe,
  };
  queueMicrotask(() => target.dispatchEvent(new Event('connected')));
  return stream;
}

async function start(): Promise<void> {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const server = await createDemoServer(new SQL.Database());
  setTransport({
    fetch: server.fetch,
    openEvents: () => openEvents(server),
  });

  // Visitors land straight on the dashboard
  const { token } = await api.demoLogin();
  setStoredToken(token);

  let busy = false;
  window.setInterval(() => {
    if (busy) return;
    busy = true;
    server
      .pollDueVehicles()
      .catch((err) => console.error('Demo poll failed:', err))
      .finally(() => {
        busy = false;
      });
  }, POLL_TICK_MS);

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <DemoBanner />
      <App />
    </StrictMode>,
  );
}

start().catch((err) => {
  console.error('Demo failed to start:', err);
  const status = document.getElementById('demo-status');
  if (status) {
    status.textContent =
      'The demo could not start. It needs a current browser with WebAssembly turned on.';
  }
});
