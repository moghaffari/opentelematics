/** The parts of `EventSource` the app uses. */
export interface EventStream {
  onopen: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  addEventListener(type: string, listener: (ev: Event) => void): void;
  close(): void;
}

/** How the app reaches the API. The browser demo swaps in a server running inside the page. */
export interface Transport {
  fetch(path: string, init?: RequestInit): Promise<Response>;
  openEvents(url: string): EventStream;
}

let transport: Transport = {
  fetch: (path, init) => fetch(path, init),
  openEvents: (url) => new EventSource(url),
};

export function getTransport(): Transport {
  return transport;
}

export function setTransport(next: Transport): void {
  transport = next;
}
