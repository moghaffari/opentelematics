import { describe, expect, it, vi } from 'vitest';
import {
  CostGovernor,
  NtfyNotifier,
  WebhookNotifier,
  evaluateSnapshotAlerts,
  type CanonicalSnapshot,
} from '../src/index.js';

describe('Alert Evaluator & Web-Standard Notifiers', () => {
  it('evaluates low_soc, unlocked_parked, closure_open, tpms_low, software_update, and budget alerts', () => {
    const now = Date.UTC(2026, 5, 15, 12, 0, 0);
    const snapshot: CanonicalSnapshot = {
      vehicleId: 'veh-1',
      timestamp: now,
      source: 'poll',
      onlineState: 'online',
      battery: { soc: 9 },
      closures: {
        locked: false,
        isUserPresent: false,
        windowsOpen: { fl: true },
        trunkOpen: true,
      },
      tires: {
        pressureBar: { fl: 2.2, fr: 2.9, rl: 2.9, rr: 2.9 },
      },
      software: {
        version: '2026.2.1',
        updateStatus: 'available',
        updateVersion: '2026.8.1',
      },
    };

    const budgetStatus = new CostGovernor().evaluateBudget({
      providerId: 'tesla-fleet',
      usageRecords: [
        {
          id: 'u1',
          providerId: 'tesla-fleet',
          callType: 'vehicle_data',
          count: 5000,
          estimatedCostUsd: 10,
          timestamp: now - 3600_000,
        },
      ],
      nowMs: now,
    });

    let seq = 0;
    const alerts = evaluateSnapshotAlerts({
      vehicleId: 'veh-1',
      snapshot,
      state: 'parked',
      budgetStatus,
      nowMs: now,
      idGenerator: () => `al-${++seq}`,
    });

    const types = alerts.map((a) => a.type);
    expect(types).toEqual([
      'low_soc',
      'unlocked_parked',
      'closure_open',
      'tpms_low',
      'software_update',
      'budget_paused',
    ]);
    expect(alerts.find((a) => a.type === 'low_soc')?.severity).toBe('critical');
    expect(alerts.find((a) => a.type === 'budget_paused')?.severity).toBe('critical');
  });

  it('dispatches JSON payload via WebhookNotifier using fetch', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('ok', { status: 200 }));
    const notifier = new WebhookNotifier({
      url: 'https://hooks.example.com/telemetry',
      headers: { 'X-Webhook-Secret': 'abc' },
      fetchImpl: mockFetch,
    });

    await notifier.send({
      title: 'Low Battery',
      body: 'Battery is at 15%',
      severity: 'warning',
      vehicleId: 'veh-1',
      code: 'low_soc',
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe('https://hooks.example.com/telemetry');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      title: 'Low Battery',
      severity: 'warning',
      vehicleId: 'veh-1',
    });
  });

  it('dispatches push notification via NtfyNotifier using fetch', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('ok', { status: 200 }));
    const notifier = new NtfyNotifier({
      baseUrl: 'https://ntfy.example.com/',
      topic: 'my-tesla',
      token: 'tk_secret',
      fetchImpl: mockFetch,
    });

    await notifier.send({
      title: 'API Budget Cap Reached',
      body: 'Polling paused at $10.00',
      severity: 'critical',
      code: 'budget_paused',
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe('https://ntfy.example.com/my-tesla');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Priority).toBe('5');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tk_secret');
    expect((init?.headers as Record<string, string>).Tags).toBe('money_with_wings');
    expect(init?.body).toBe('Polling paused at $10.00');
  });
});
