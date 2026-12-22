import { SUPPORTED_PROTOCOL_VERSIONS as SDK_VERSIONS } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_MESSAGE_BYTES,
  SUPPORTED_PROTOCOL_VERSIONS,
  handleMcpMessage,
  isToolCall,
  type McpToolContext,
} from '../src/index.js';
import { TESLA_ID, createFixture, drive, type Fixture } from './fixtures.js';

const ALL = ['read:vehicles', 'read:drives', 'read:charges', 'read:health', 'read:tax'];
const INFO = { serverVersion: '9.9.9' };

/** `id: null` sends a notification (no id). */
const rpc = (method: string, params?: unknown, id: number | string | null = 1) =>
  JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) });

type Body = {
  jsonrpc: string;
  id: unknown;
  result?: Record<string, unknown> & {
    content?: { type: string; text: string }[];
    isError?: boolean;
    tools?: { name: string; inputSchema: unknown; annotations?: unknown }[];
  };
  error?: { code: number; message: string };
};

describe('handleMcpMessage', () => {
  let f: Fixture;
  let ctx: McpToolContext;
  beforeEach(async () => {
    f = await createFixture();
    ctx = f.ctx(ALL);
  });
  afterEach(() => f.close());

  const send = async (raw: string, c: McpToolContext = ctx) => {
    const res = await handleMcpMessage(raw, c, INFO);
    return { ...res, json: res.body ? (JSON.parse(res.body) as Body) : null };
  };

  it('supports the same protocol versions as the SDK, newest first', () => {
    expect(SUPPORTED_PROTOCOL_VERSIONS).toEqual(SDK_VERSIONS);
  });

  describe('initialize', () => {
    it('answers with the client version when it is supported', async () => {
      const res = await send(rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } }));
      expect(res.status).toBe(200);
      expect(res.json?.id).toBe(1);
      expect(res.json?.result).toMatchObject({
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'opentelematics', version: '9.9.9' },
      });
    });

    it('answers with the newest version otherwise', async () => {
      const res = await send(rpc('initialize', { protocolVersion: '1999-01-01' }));
      expect(res.json?.result?.protocolVersion).toBe(SUPPORTED_PROTOCOL_VERSIONS[0]);
    });
  });

  it('accepts notifications with 202 and no body', async () => {
    const res = await send(rpc('notifications/initialized', undefined, null));
    expect(res).toMatchObject({ status: 202, body: null });
  });

  it('answers ping', async () => {
    expect((await send(rpc('ping'))).json?.result).toEqual({});
  });

  it('lists only the tools the token has scopes for, marked read-only', async () => {
    const res = await send(rpc('tools/list'), f.ctx(['read:vehicles', 'read:tax', 'read:location']));
    const tools = res.json?.result?.tools ?? [];
    expect(tools.map((t) => t.name)).toEqual(['list_cars', 'get_spending']);
    expect(tools[0]).toMatchObject({
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
    });
  });

  it('refuses unknown methods with -32601', async () => {
    const res = await send(rpc('resources/list'));
    expect(res.status).toBe(200);
    expect(res.json?.error?.code).toBe(-32601);
  });

  describe('malformed requests (Review Focus 5)', () => {
    it.each([
      ['not JSON', '{nope', -32700],
      ['a JSON array (no batching)', `[${rpc('ping')}]`, -32600],
      ['a JSON number', '5', -32600],
      ['no jsonrpc field', JSON.stringify({ id: 1, method: 'ping' }), -32600],
      ['a method that is not a string', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 5 }), -32600],
      ['over 64 KB', rpc('ping', { pad: 'x'.repeat(MAX_MESSAGE_BYTES) }), -32600],
    ])('%s gets a JSON-RPC error with HTTP 400', async (_name, raw, code) => {
      const res = await send(raw);
      expect(res.status).toBe(400);
      expect(res.json).toMatchObject({ jsonrpc: '2.0', id: null, error: { code } });
    });
  });

  describe('tools/call', () => {
    it('runs a tool and returns its answer as one JSON text block', async () => {
      const res = await send(rpc('tools/call', { name: 'list_cars', arguments: {} }));
      expect(res.status).toBe(200);
      expect(res.toolCall).toEqual({ tool: 'list_cars' });
      expect(res.json?.result?.isError).toBe(false);
      const content = res.json?.result?.content ?? [];
      expect(content).toHaveLength(1);
      expect(content[0]?.type).toBe('text');
      expect((JSON.parse(content[0]!.text) as { cars: unknown[] }).cars).toHaveLength(3);
    });

    it('reports the car and dates of the call for the audit log', async () => {
      await f.storage.upsertDrive(drive(TESLA_ID, Date.UTC(2026, 5, 2)));
      const res = await send(
        rpc('tools/call', { name: 'get_drives', arguments: { car: 'Tesla Model Y', from: '2026-06-01', to: '2026-06-30' } }),
      );
      expect(res.toolCall).toEqual({ tool: 'get_drives', car: 'Tesla Model Y', from: '2026-06-01', to: '2026-06-30' });
      expect(res.json?.result?.isError).toBe(false);
    });

    it('refuses a tool the token has no scope for, as a tool error', async () => {
      const res = await send(rpc('tools/call', { name: 'get_drives', arguments: {} }), f.ctx(['read:vehicles']));
      expect(res.json?.result).toMatchObject({
        isError: true,
        content: [{ type: 'text', text: 'This token may not use get_drives' }],
      });
    });

    it('passes a ToolError message on', async () => {
      const res = await send(rpc('tools/call', { name: 'get_drives', arguments: { from: 'soon', to: 'later', car: 'Blue EX40' } }));
      expect(res.json?.result).toMatchObject({
        isError: true,
        content: [{ text: 'Dates must look like YYYY-MM-DD.' }],
      });
    });

    it('hides other errors behind a fixed message', async () => {
      const broken: McpToolContext = {
        ...ctx,
        storage: {
          ...ctx.storage,
          listVehicles: () => Promise.reject(new Error(`db down for ${TESLA_ID}`)),
        } as McpToolContext['storage'],
      };
      const res = await send(rpc('tools/call', { name: 'list_cars', arguments: {} }), broken);
      expect(res.json?.result).toMatchObject({
        isError: true,
        content: [{ text: 'Something went wrong reading the data' }],
      });
      expect(res.body).not.toContain(TESLA_ID);
    });

    it('refuses unknown tools and bad arguments with -32602', async () => {
      expect((await send(rpc('tools/call', { name: 'delete_car' }))).json?.error?.code).toBe(-32602);
      expect((await send(rpc('tools/call', { name: 'list_cars', arguments: [] }))).json?.error?.code).toBe(-32602);
    });
  });

  it('tells tool calls apart before running them', () => {
    expect(isToolCall(rpc('tools/call', { name: 'list_cars' }))).toBe(true);
    expect(isToolCall(rpc('tools/list'))).toBe(false);
    expect(isToolCall('{nope')).toBe(false);
  });

  it('refuses request ids that are not whole numbers', async () => {
    const res = await send('{"jsonrpc":"2.0","id":1.5,"method":"ping"}');
    expect(res.status).toBe(400);
  });

  it('does not cut an emoji in half in the audit entry', async () => {
    const res = await send(rpc('tools/call', { name: 'get_drives', arguments: { car: `${'x'.repeat(79)}🚗🚗` } }));
    expect(res.toolCall?.car).toBe(`${'x'.repeat(79)}🚗`);
  });
});
