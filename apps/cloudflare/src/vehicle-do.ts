import type { RealtimeMessage } from '@opentelematics/core';

export interface VehicleDoEnv {
  DB: D1Database;
  CONFIG_KV?: KVNamespace;
}

interface StoredVehicleDoState {
  vehicleId: string;
  state: string;
  onlineState: string;
  nextPollAt: number | null;
  lastSnapshotJson: string | null;
  updatedAt: number;
}

/** Cannot clash with a vehicle id, which never starts with a colon. */
export const LIVE_FEED_NAME = ':live-feed';

const MAX_SOCKETS = 50;
const MAX_CLIENT_MESSAGE_SIZE = 1024;

function closeQuietly(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    // already closed
  }
}

/**
 * SQLite-backed Durable Object (`new_sqlite_classes = ["VehicleDurableObject"]`)
 * compatible with the Cloudflare Workers Free Tier.
 *
 * Responsibilities:
 * - Stores hot per-vehicle state in DO-local SQLite (`ctx.storage.sql`), avoiding KV writes.
 * - Schedules alarm-based polling cadence (`ctx.storage.setAlarm`).
 * - Manages Hibernatable WebSocket connections for live dashboard updates.
 *
 * One extra instance, named `LIVE_FEED_NAME`, relays events of all vehicles to open dashboards.
 */
export class VehicleDurableObject {
  private readonly ctx: DurableObjectState;

  constructor(ctx: DurableObjectState, _env: VehicleDoEnv) {
    this.ctx = ctx;
    // Answers keep-alive pings without waking a hibernating object
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS do_vehicle_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          vehicle_id TEXT NOT NULL,
          state TEXT NOT NULL,
          online_state TEXT NOT NULL,
          next_poll_at INTEGER,
          last_snapshot_json TEXT,
          updated_at INTEGER NOT NULL
        );
      `);
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // WebSocket upgrade for live vehicle updates (Hibernatable WebSocket API)
    if (url.pathname === '/ws' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const open = this.ctx.getWebSockets().filter((ws) => !this.closeIfExpired(ws));
      if (open.length >= MAX_SOCKETS) {
        return Response.json(
          { error: 'TOO_MANY_CONNECTIONS', message: 'Too many open live connections' },
          { status: 429 },
        );
      }

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.ctx.acceptWebSocket(server);

      const expHeader = request.headers.get('X-OT-Auth-Exp');
      const expSec = expHeader ? Number(expHeader) : NaN;
      if (Number.isFinite(expSec) && expSec > 0) {
        server.serializeAttachment({ exp: expSec });
      }

      const current = this.readState();
      if (current?.lastSnapshotJson) {
        try {
          server.send(
            JSON.stringify({
              type: 'snapshot',
              vehicleId: current.vehicleId,
              snapshot: JSON.parse(current.lastSnapshotJson),
              timestamp: current.updatedAt,
            }),
          );
        } catch {
          // ignore malformed cached snapshot
        }
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/scrub-location' && request.method === 'POST') {
      const current = this.readState();
      if (current?.lastSnapshotJson) {
        try {
          const parsed = JSON.parse(current.lastSnapshotJson) as Record<string, unknown>;
          delete parsed.location;
          this.writeState({
            ...current,
            lastSnapshotJson: JSON.stringify(parsed),
            updatedAt: Date.now(),
          });
        } catch {
          // ignore malformed JSON
        }
      }
      return Response.json({ ok: true });
    }

    if (url.pathname === '/state' && request.method === 'GET') {
      return Response.json({ state: this.readState() });
    }

    if (url.pathname === '/state' && request.method === 'POST') {
      const body = (await request.json()) as Partial<StoredVehicleDoState>;
      const now = Date.now();
      this.writeState({
        vehicleId: body.vehicleId ?? 'unknown',
        state: body.state ?? 'asleep',
        onlineState: body.onlineState ?? 'asleep',
        nextPollAt: body.nextPollAt ?? null,
        lastSnapshotJson: body.lastSnapshotJson ?? null,
        updatedAt: body.updatedAt ?? now,
      });

      if (typeof body.nextPollAt === 'number' && body.nextPollAt > now) {
        await this.ctx.storage.setAlarm(body.nextPollAt);
      }

      return Response.json({ ok: true });
    }

    if (url.pathname === '/schedule' && request.method === 'POST') {
      const body = (await request.json()) as { delaySec?: number | null };
      if (typeof body.delaySec === 'number' && body.delaySec > 0) {
        const alarmAt = Date.now() + Math.round(body.delaySec * 1000);
        await this.ctx.storage.setAlarm(alarmAt);
        return Response.json({ scheduled: true, alarmAt });
      }
      await this.ctx.storage.deleteAlarm();
      return Response.json({ scheduled: false });
    }

    // Live feed: pass the event on without storing it
    if (url.pathname === '/relay' && request.method === 'POST') {
      return Response.json({ ok: true, delivered: this.broadcast(await request.text()) });
    }

    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const message = (await request.json()) as RealtimeMessage;
      if (message.type === 'snapshot') {
        const prev = this.readState();
        this.writeState({
          vehicleId: message.vehicleId,
          state: prev?.state ?? 'parked',
          onlineState: message.snapshot.onlineState,
          nextPollAt: prev?.nextPollAt ?? null,
          lastSnapshotJson: JSON.stringify(message.snapshot),
          updatedAt: message.timestamp,
        });
      }
      const delivered = this.broadcast(JSON.stringify(message));
      return Response.json({ ok: true, delivered });
    }

    return new Response('Not Found', { status: 404 });
  }

  async alarm(): Promise<void> {
    const current = this.readState();
    if (!current) return;
    // Notify connected clients that a scheduled poll window has elapsed
    const message: RealtimeMessage = {
      type: 'alert_triggered',
      vehicleId: current.vehicleId,
      severity: 'info',
      code: 'POLL_ALARM',
      title: 'Scheduled poll tick',
      message: `Vehicle ${current.vehicleId} poll window reached`,
      timestamp: Date.now(),
    };
    this.broadcast(JSON.stringify(message));
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (this.closeIfExpired(ws)) return;
    // Clients only ever send "ping"
    const size = typeof message === 'string' ? message.length : message.byteLength;
    if (size > MAX_CLIENT_MESSAGE_SIZE) {
      closeQuietly(ws, 1009, 'Message too big');
      return;
    }
    if (typeof message === 'string' && message === 'ping') {
      ws.send('pong');
    }
  }

  webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean): void {
    closeQuietly(ws, code, reason);
  }

  private closeIfExpired(ws: WebSocket): boolean {
    const att = ws.deserializeAttachment() as { exp?: number } | null;
    if (!att?.exp || Date.now() / 1000 < att.exp) return false;
    closeQuietly(ws, 4001, 'Session expired');
    return true;
  }

  private broadcast(payload: string): number {
    const sockets = this.ctx.getWebSockets();
    let sent = 0;
    for (const ws of sockets) {
      if (this.closeIfExpired(ws)) continue;
      try {
        ws.send(payload);
        sent += 1;
      } catch {
        // socket closed; runtime will clean up
      }
    }
    return sent;
  }

  private readState(): StoredVehicleDoState | null {
    const rows = this.ctx.storage.sql
      .exec(
        'SELECT vehicle_id, state, online_state, next_poll_at, last_snapshot_json, updated_at FROM do_vehicle_state WHERE id = 1',
      )
      .toArray();
    const row = rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      vehicleId: String(row.vehicle_id),
      state: String(row.state),
      onlineState: String(row.online_state),
      nextPollAt: typeof row.next_poll_at === 'number' ? row.next_poll_at : null,
      lastSnapshotJson: typeof row.last_snapshot_json === 'string' ? row.last_snapshot_json : null,
      updatedAt: Number(row.updated_at),
    };
  }

  private writeState(next: StoredVehicleDoState): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO do_vehicle_state (id, vehicle_id, state, online_state, next_poll_at, last_snapshot_json, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         vehicle_id = excluded.vehicle_id,
         state = excluded.state,
         online_state = excluded.online_state,
         next_poll_at = excluded.next_poll_at,
         last_snapshot_json = excluded.last_snapshot_json,
         updated_at = excluded.updated_at`,
      next.vehicleId,
      next.state,
      next.onlineState,
      next.nextPollAt,
      next.lastSnapshotJson,
      next.updatedAt,
    );
  }
}
