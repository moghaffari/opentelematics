import type {
  AlertRecord,
  CanonicalSnapshot,
  VehicleOnlineState,
  VehicleState,
} from '@opentelematics/core';

export type ServerEvent =
  | {
      type: 'snapshot';
      vehicleId: string;
      snapshot: CanonicalSnapshot;
      timestamp: number;
    }
  | {
      /** The car fell asleep, went offline or woke up, so there is no snapshot to send. */
      type: 'state';
      vehicleId: string;
      state: VehicleState;
      onlineState: VehicleOnlineState;
      timestamp: number;
    }
  | {
      type: 'alert';
      alert: AlertRecord;
      timestamp: number;
    };

export type ServerEventListener = (event: ServerEvent) => void;

/**
 * Lightweight, 100% Web-standard in-memory pub/sub hub for SSE real-time updates.
 */
export class EventHub {
  private readonly listeners = new Set<ServerEventListener>();

  subscribe(listener: ServerEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: ServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  get listenerCount(): number {
    return this.listeners.size;
  }
}
