import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createGuardedFetch, guardLookup, type LookupAll } from '../src/guarded-fetch.js';

const resolvesTo =
  (...addresses: string[]): LookupAll =>
  (_host, _opts, cb) =>
    cb(null, addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));

function lookup(fn: ReturnType<typeof guardLookup>, all: boolean) {
  return new Promise<unknown>((resolve, reject) =>
    fn('hooks.example.com', { all }, (err, address) => (err ? reject(err) : resolve(address))),
  );
}

describe('guarded fetch (SSRF protection on Node)', () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  it.each(['127.0.0.1', '10.0.0.5', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1'])(
    'refuses a hostname that resolves to %s',
    async (address) => {
      await expect(lookup(guardLookup(resolvesTo(address)), true)).rejects.toThrow(/blocked/i);
    },
  );

  it('refuses a hostname when only one of its addresses is private', async () => {
    const fn = guardLookup(resolvesTo('93.184.216.34', '10.0.0.5'));
    await expect(lookup(fn, true)).rejects.toThrow(/blocked/i);
  });

  it('hands public addresses to the socket in both lookup forms', async () => {
    const fn = guardLookup(resolvesTo('93.184.216.34'));
    expect(await lookup(fn, true)).toEqual([{ address: '93.184.216.34', family: 4 }]);
    expect(await lookup(fn, false)).toBe('93.184.216.34');
  });

  it('never connects to a local server behind a public-looking name', async () => {
    let hits = 0;
    server = createServer((_req, res) => {
      hits += 1;
      res.end('secret');
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;

    const guarded = createGuardedFetch(resolvesTo('127.0.0.1'));
    await expect(guarded(`http://hooks.example.com:${port}/`)).rejects.toThrow();
    // An address in the URL skips DNS, so it needs its own check
    await expect(guarded(`http://127.0.0.1:${port}/`)).rejects.toThrow(/blocked/i);
    await expect(guarded(`http://[::1]:${port}/`)).rejects.toThrow(/blocked/i);
    expect(hits).toBe(0);
  });
});
