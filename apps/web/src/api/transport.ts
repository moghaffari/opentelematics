/** The parts of `EventSource` the app uses. */
export interface EventStream {
  onopen: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  addEventListener(type: string, listener: (ev: Event) => void): void;
  close(): void;
}

const RECONNECT_MIN_MS = 3_000;
const RECONNECT_MAX_MS = 5 * 60_000;
/** A connection that lasted this long counts as working again. */
export const STABLE_CONNECTION_MS = 60_000;

/** 3 s, 6 s, 12 s, … up to 5 min. Every attempt costs the server database writes. */
export function reconnectDelayMs(failures: number): number {
  return Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** Math.max(0, failures - 1));
}

const PING_INTERVAL_MS = 30_000;

/** Server events over a WebSocket, behaving like an `EventSource` that does not reconnect itself. */
function openWebSocketEvents(url: string): EventStream {
  const target = new EventTarget();
  const wsUrl = new URL(url, window.location.href);
  wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(wsUrl);
  let awaitingPong = false;
  let done = false;

  const finish = () => {
    done = true;
    window.clearInterval(pingTimer);
    ws.close();
  };
  const fail = (ev: Event) => {
    if (done) return;
    finish();
    stream.onerror?.(ev);
  };
  // Keeps the connection open, and notices when it died silently (for example after sleep)
  const pingTimer = window.setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (awaitingPong) {
      fail(new Event('error'));
      return;
    }
    awaitingPong = true;
    ws.send('ping');
  }, PING_INTERVAL_MS);

  const stream: EventStream = {
    onopen: null,
    onerror: null,
    addEventListener: (type, listener) => target.addEventListener(type, listener),
    close: finish,
  };
  ws.onopen = (ev) => {
    if (!done) stream.onopen?.(ev);
  };
  ws.onclose = fail;
  ws.onerror = fail;
  ws.onmessage = (ev: MessageEvent<string>) => {
    if (done) return;
    if (ev.data === 'pong') {
      awaitingPong = false;
      return;
    }
    try {
      const { type } = JSON.parse(ev.data) as { type: string };
      target.dispatchEvent(new Event(type));
    } catch {
      // not an event we understand
    }
  };
  return stream;
}

/** How the app reaches the API. The browser demo swaps in a server running inside the page. */
export interface Transport {
  fetch(path: string, init?: RequestInit): Promise<Response>;
  openEvents(url: string, webSocket: boolean): EventStream;
}

let transport: Transport = {
  fetch: (path, init) => fetch(path, init),
  openEvents: (url, webSocket) => (webSocket ? openWebSocketEvents(url) : new EventSource(url)),
};

export function getTransport(): Transport {
  return transport;
}

export function setTransport(next: Transport): void {
  transport = next;
}
