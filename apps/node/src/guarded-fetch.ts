import { isBlockedAddress } from '@opentelematics/core';
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import { isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

export type LookupAll = (
  hostname: string,
  options: LookupOptions & { all: true },
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

function blocked(host: string): Error {
  return new Error(`Outbound request to "${host}" is blocked (private or reserved address)`);
}

/**
 * Resolves a hostname and refuses it when any of its addresses is private or reserved.
 * The socket connects to exactly the addresses checked here, so DNS cannot change in between.
 */
export function guardLookup(lookupAll: LookupAll = dnsLookup) {
  return (hostname: string, options: LookupOptions, callback: LookupCallback): void => {
    lookupAll(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, []);
      const first = addresses[0];
      if (!first || addresses.some((a) => isBlockedAddress(a.address))) {
        return callback(blocked(hostname), []);
      }
      if (options.all) return callback(null, addresses);
      callback(null, first.address, first.family);
    });
  };
}

/**
 * `fetch` for the self-hosted server. Cloudflare blocks requests to private networks itself;
 * on Node a webhook hostname could otherwise point at the LAN or a cloud metadata service.
 */
export function createGuardedFetch(lookupAll?: LookupAll): typeof fetch {
  const dispatcher = new Agent({ connect: { lookup: guardLookup(lookupAll) as never } });
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    // Sockets skip DNS for a literal address, so the lookup above never sees it
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && isBlockedAddress(host)) throw blocked(host);
    return undiciFetch(url, { ...(init as object), dispatcher });
  }) as unknown as typeof fetch;
}
