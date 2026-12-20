import initSqlJs from 'sql.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoServer, type DemoServer } from '../src/demo-server.js';

describe('browser demo server', () => {
  let server: DemoServer;
  let token: string;

  async function call(path: string, method = 'GET', body?: unknown) {
    const res = await server.fetch(path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  }

  beforeEach(async () => {
    const SQL = await initSqlJs();
    server = await createDemoServer(new SQL.Database());
    const res = await server.fetch('/api/auth/demo-login', { method: 'POST' });
    ({ token } = (await res.json()) as { token: string });
  });

  it('serves the sample cars with drives and charges', async () => {
    const { json } = await call('/api/vehicles');
    expect(json.vehicles.length).toBeGreaterThanOrEqual(2);
    const id = json.vehicles[0].id;
    expect((await call(`/api/vehicles/${id}/drives`)).json.drives.length).toBeGreaterThan(0);
    expect((await call(`/api/vehicles/${id}/charges`)).json.charges.length).toBeGreaterThan(0);
  });

  it('keeps edits and announces simulated drives', async () => {
    const id = (await call('/api/vehicles')).json.vehicles[0].id;
    await call(`/api/vehicles/${id}`, 'PATCH', { displayName: 'Renamed' });
    const events: string[] = [];
    server.eventHub.subscribe((ev) => events.push(ev.type));
    expect(
      (await call(`/api/demo/vehicles/${id}/action`, 'POST', { action: 'drive', seconds: 60 }))
        .status,
    ).toBe(200);
    expect(events).toContain('snapshot');
    const vehicles = (await call('/api/vehicles')).json.vehicles;
    expect(vehicles.find((v: { id: string }) => v.id === id).displayName).toBe('Renamed');
  });

  it('never contacts the outside world', async () => {
    const outside = vi.spyOn(globalThis, 'fetch');
    const id = (await call('/api/vehicles')).json.vehicles[0].id;
    await call('/api/alerts/config', 'PATCH', { webhookUrl: 'https://hooks.example.com/x' });
    await call('/api/alerts/test', 'POST', {});
    await call(`/api/vehicles/${id}/poll`, 'POST');
    await server.pollDueVehicles();
    expect(outside).not.toHaveBeenCalled();
    outside.mockRestore();
  });
});
