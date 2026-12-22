/**
 * Outbound URL SSRF validator using ONLY Web-standard URL parsing.
 * Zero Node or Cloudflare imports.
 */

export interface ValidateOutboundUrlOptions {
  /** Whether query strings (`?foo=bar`) are permitted (default: true). */
  allowQuery?: boolean;
}

function isBlockedIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    if (n < 0 || n > 255) return false;
    octets.push(n);
  }

  const [a, b, c] = octets as [number, number, number, number];
  // 0.0.0.0/8 (unspecified)
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC 1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (RFC 6598 CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC 1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 0) return true;
  // 198.18.0.0/15 (benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 192.168.0.0/16 (RFC 1918 private)
  if (a === 192 && b === 168) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved)
  if (a >= 224) return true;

  return false;
}

function isBlockedIpv6(host: string): boolean {
  if (!host.startsWith('[') || !host.endsWith(']')) return false;
  const raw = host.slice(1, -1).toLowerCase();

  // Loopback or unspecified
  if (raw === '::1' || raw === '::' || /^0(:0)*:0?1$/.test(raw) || /^0(:0)*$/.test(raw)) {
    return true;
  }
  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (raw.includes('::ffff:') || raw.startsWith('0:0:0:0:0:ffff:')) {
    return true;
  }
  // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) IPv4-embedding prefixes
  if (raw.startsWith('64:ff9b:') || raw.startsWith('2002:')) {
    return true;
  }
  // Deprecated IPv4-compatible IPv6 (e.g. ::7f00:1, ::127.0.0.1)
  if (/^::([0-9a-f]{1,4}(:[0-9a-f]{1,4})?|\d+\.\d+\.\d+\.\d+)$/i.test(raw)) {
    return true;
  }
  // Unique Local Addresses fc00::/7 (fc00..fdff)
  if (/^f[cd][0-9a-f]{2}:/i.test(raw) || raw === 'fc00::' || raw === 'fd00::') {
    return true;
  }
  // Link-local fe80::/10 (fe80..febf) and deprecated site-local fec0::/10 (fec0..feff)
  if (/^fe[89a-f][0-9a-f]:/i.test(raw)) {
    return true;
  }
  // Discard-only 100::/64
  if (raw.startsWith('100::')) {
    return true;
  }
  // Multicast ff00::/8
  if (/^ff[0-9a-f]{2}:/i.test(raw)) {
    return true;
  }

  return false;
}

/** Whether a plain IP address, as returned by DNS, is private or reserved. */
export function isBlockedAddress(address: string): boolean {
  return address.includes(':') ? isBlockedIpv6(`[${address}]`) : isBlockedIpv4(address);
}

/**
 * Validates that an outbound URL is safe against SSRF:
 * - Requires `https:` protocol
 * - Rejects embedded credentials (`username`/`password`) and `#hash` fragments
 * - Optionally rejects query strings (`allowQuery: false`)
 * - Rejects localhost, `.local`, `.internal`, private/loopback/link-local/CGNAT IPv4,
 *   and loopback/ULA/link-local/IPv4-mapped IPv6 addresses.
 */
export function validateOutboundUrl(
  rawUrl: string,
  opts: ValidateOutboundUrlOptions = {},
): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid outbound URL: "${rawUrl}"`);
  }

  if (url.protocol !== 'https:') {
    throw new Error(`Outbound URL must use https: protocol (got "${url.protocol}")`);
  }

  if (url.username || url.password) {
    throw new Error('Outbound URL must not contain embedded credentials');
  }

  if (url.hash) {
    throw new Error('Outbound URL must not contain a URL fragment (#hash)');
  }

  if (opts.allowQuery === false && url.search) {
    throw new Error('Outbound URL must not contain query parameters');
  }

  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host) {
    throw new Error('Outbound URL must specify a hostname');
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error(`Outbound URL hostname "${host}" is blocked (local/internal host)`);
  }

  // Reject single-label numeric/hex IP literals that could bypass dotted-quad checks
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    throw new Error(`Outbound URL hostname "${host}" is blocked (numeric IP literal)`);
  }

  if (isBlockedIpv4(host)) {
    throw new Error(`Outbound URL IPv4 address "${host}" is blocked (private/reserved range)`);
  }

  if (isBlockedIpv6(host)) {
    throw new Error(`Outbound URL IPv6 address "${host}" is blocked (private/reserved range)`);
  }

  return url;
}
