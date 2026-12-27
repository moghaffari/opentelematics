import type { NotificationPayload, Notifier } from '../ports/storage.js';
import { validateOutboundUrl } from '../security/url-validator.js';
import { notificationIcon } from './notification-icons.js';
import type {
  AlertConfig,
  AlertRecord,
  AlertSeverity,
  BudgetStatus,
  CanonicalSnapshot,
  ChargeSession,
  VehicleState,
} from '../types/canonical.js';

export const DEFAULT_ALERT_CONFIG: AlertConfig = {
  lowSocThreshold: 20,
  tpmsMinBar: 2.5,
  notifyUnlockedParked: true,
  notifyClosureOpen: true,
  notifySoftwareUpdate: true,
  notifyChargeComplete: true,
  notifyChargeStopped: true,
};

export interface EvaluateSnapshotAlertsInput {
  vehicleId: string;
  snapshot: CanonicalSnapshot;
  state: VehicleState;
  config?: Partial<AlertConfig>;
  budgetStatus?: BudgetStatus;
  nowMs?: number;
  idGenerator?: () => string;
}

function defaultId(): string {
  return crypto.randomUUID();
}

/**
 * Evaluates a canonical snapshot + state (+ optional API budget status) against
 * alert rules and returns any triggered `AlertRecord`s. Strictly read-only.
 */
export function evaluateSnapshotAlerts(input: EvaluateSnapshotAlertsInput): AlertRecord[] {
  const config: AlertConfig = { ...DEFAULT_ALERT_CONFIG, ...input.config };
  const nowMs = input.nowMs ?? input.snapshot.timestamp ?? Date.now();
  const nextId = input.idGenerator ?? defaultId;
  const { vehicleId, snapshot, state, budgetStatus } = input;

  const alerts: AlertRecord[] = [];

  const pushAlert = (
    type: AlertRecord['type'],
    severity: AlertSeverity,
    title: string,
    message: string,
    metadata?: Record<string, unknown>,
  ) => {
    alerts.push({
      id: nextId(),
      vehicleId,
      type,
      severity,
      title,
      message,
      acknowledged: false,
      acknowledgedAt: null,
      metadataJson: metadata ? JSON.stringify(metadata) : null,
      createdAt: nowMs,
    });
  };

  // 1. Low SoC
  const soc = snapshot.battery?.soc;
  if (soc != null && soc < config.lowSocThreshold) {
    const severity: AlertSeverity = soc <= 10 ? 'critical' : 'warning';
    pushAlert(
      'low_soc',
      severity,
      'Low Battery',
      `Battery level is ${soc}% (below ${config.lowSocThreshold}% threshold).`,
      { soc, threshold: config.lowSocThreshold },
    );
  }

  // 2. Unlocked while parked
  if (
    config.notifyUnlockedParked &&
    state === 'parked' &&
    snapshot.closures?.locked === false &&
    snapshot.closures.isUserPresent !== true
  ) {
    pushAlert(
      'unlocked_parked',
      'warning',
      'Vehicle Left Unlocked',
      'Vehicle is parked and unlocked with no user present.',
    );
  }

  // 3. Doors / windows / trunk / frunk open while parked
  if (config.notifyClosureOpen && state === 'parked' && snapshot.closures) {
    const openParts: string[] = [];
    const { doorsOpen, windowsOpen, trunkOpen, frunkOpen } = snapshot.closures;
    if (doorsOpen?.fl) openParts.push('front-left door');
    if (doorsOpen?.fr) openParts.push('front-right door');
    if (doorsOpen?.rl) openParts.push('rear-left door');
    if (doorsOpen?.rr) openParts.push('rear-right door');
    if (windowsOpen?.fl) openParts.push('front-left window');
    if (windowsOpen?.fr) openParts.push('front-right window');
    if (windowsOpen?.rl) openParts.push('rear-left window');
    if (windowsOpen?.rr) openParts.push('rear-right window');
    if (trunkOpen) openParts.push('trunk');
    if (frunkOpen) openParts.push('frunk');

    if (openParts.length > 0) {
      pushAlert(
        'closure_open',
        'warning',
        'Open Closure While Parked',
        `Vehicle is parked with open: ${openParts.join(', ')}.`,
        { openParts },
      );
    }
  }

  // 4. TPMS low pressure
  if (snapshot.tires) {
    const lowTires: Array<{ tire: string; bar: number }> = [];
    const pb = snapshot.tires.pressureBar;
    if (pb) {
      for (const [tire, bar] of Object.entries(pb)) {
        if (bar != null && bar < config.tpmsMinBar) {
          lowTires.push({ tire, bar });
        }
      }
    }
    if (snapshot.tires.warning === true || lowTires.length > 0) {
      const detail =
        lowTires.length > 0
          ? lowTires.map((t) => `${t.tire.toUpperCase()}: ${t.bar} bar`).join(', ')
          : 'TPMS warning indicator active';
      pushAlert(
        'tpms_low',
        'warning',
        'Low Tire Pressure',
        `Tire pressure warning (${detail}; min ${config.tpmsMinBar} bar).`,
        { lowTires, minBar: config.tpmsMinBar },
      );
    }
  }

  // 5. Software update available
  if (config.notifySoftwareUpdate && snapshot.software?.updateStatus === 'available') {
    const version = snapshot.software.updateVersion ?? 'new version';
    pushAlert(
      'software_update',
      'info',
      'Software Update Available',
      `Vehicle software update (${version}) is available.`,
      { updateVersion: snapshot.software.updateVersion ?? null },
    );
  }

  // 6. API Budget alerts
  if (budgetStatus) {
    const alert = evaluateBudgetAlert({ vehicleId, budgetStatus, nowMs, idGenerator: nextId });
    if (alert) alerts.push(alert);
  }

  return alerts;
}

/** Plugged-in cars regularly top up by a percent or so; that is not worth a message. */
const MIN_REPORTED_GAIN_PCT = 2;
const MIN_REPORTED_ENERGY_KWH = 1;

/**
 * Alert for a charge that just ended, judged by the snapshot that ended it. Returns null when
 * the owner already knows (unplugged, driving off) or the car doesn't say why it ended.
 */
export function evaluateChargeAlert(input: {
  vehicleId: string;
  session: ChargeSession;
  snapshot: CanonicalSnapshot;
  state: VehicleState;
  config?: Partial<AlertConfig>;
  nowMs: number;
  idGenerator?: () => string;
}): AlertRecord | null {
  const { session, snapshot } = input;
  const config: AlertConfig = { ...DEFAULT_ALERT_CONFIG, ...input.config };
  const charging = snapshot.charging?.state;
  const soc = snapshot.battery?.soc;
  if (input.state !== 'parked' || soc == null || !charging || charging === 'disconnected') return null;

  const limit = snapshot.charging?.chargeLimitSoc;
  const gain = soc - (session.startSoc ?? soc);
  const record = (type: AlertRecord['type'], severity: AlertSeverity, title: string, message: string) => ({
    id: (input.idGenerator ?? defaultId)(),
    vehicleId: input.vehicleId,
    type,
    severity,
    title,
    message,
    acknowledged: false,
    acknowledgedAt: null,
    metadataJson: JSON.stringify({ chargeSessionId: session.id, soc, limit: limit ?? null }),
    createdAt: input.nowMs,
  });

  if (charging === 'complete' || (limit != null && soc >= limit - 1)) {
    const worthReporting =
      gain >= MIN_REPORTED_GAIN_PCT ||
      (session.maxPowerKw > 0 && session.energyAddedKwh >= MIN_REPORTED_ENERGY_KWH);
    if (!config.notifyChargeComplete || !worthReporting) return null;
    const energy =
      session.energyAddedKwh > 0 ? `, ${Number(session.energyAddedKwh.toFixed(1))} kWh added` : '';
    return record('charge_complete', 'info', 'Charging Complete', `Battery is at ${soc}%${energy}.`);
  }

  if (charging !== 'stopped' && charging !== 'no_power') return null;
  // A car waiting for its scheduled charge can report "starting" and then "stopped"
  const didCharge = session.maxPowerKw > 0 || gain >= 1;
  if (!config.notifyChargeStopped || !didCharge) return null;
  const reason = charging === 'no_power' ? 'The charger has no power. ' : '';
  const below = limit != null ? `, below the ${limit}% limit` : '';
  return record(
    'charge_stopped',
    'warning',
    'Charging Stopped',
    `${reason}Charging stopped at ${soc}%${below}.`,
  );
}

/** Budget alerts need no snapshot: once the cap is reached, no further snapshots are fetched. */
export function evaluateBudgetAlert(input: {
  vehicleId: string;
  budgetStatus: BudgetStatus;
  nowMs: number;
  idGenerator?: () => string;
}): AlertRecord | null {
  const { vehicleId, budgetStatus, nowMs } = input;
  const spend = budgetStatus.mtdSpendUsd.toFixed(2);
  const cap = budgetStatus.monthlyHardCapUsd.toFixed(2);
  const base = {
    id: (input.idGenerator ?? defaultId)(),
    vehicleId,
    acknowledged: false,
    acknowledgedAt: null,
    createdAt: nowMs,
  };

  if (budgetStatus.level === 'paused') {
    return {
      ...base,
      type: 'budget_paused',
      severity: 'critical',
      title: 'API Budget Cap Reached',
      message: `Polling paused: MTD spend $${spend} reached cap $${cap}.`,
      metadataJson: JSON.stringify({
        providerId: budgetStatus.providerId,
        mtdSpendUsd: budgetStatus.mtdSpendUsd,
        monthlyHardCapUsd: budgetStatus.monthlyHardCapUsd,
      }),
    };
  }
  if (budgetStatus.level === 'warning' || budgetStatus.level === 'degraded') {
    return {
      ...base,
      type: 'budget_warning',
      severity: 'warning',
      title: budgetStatus.level === 'degraded' ? 'API Budget Degraded' : 'API Budget Warning',
      message: `MTD spend $${spend} (${budgetStatus.capUtilizationPct.toFixed(0)}% of $${cap} cap; EOM forecast $${budgetStatus.eomProjectedUsd.toFixed(2)}).`,
      metadataJson: JSON.stringify({
        providerId: budgetStatus.providerId,
        level: budgetStatus.level,
        mtdSpendUsd: budgetStatus.mtdSpendUsd,
        eomProjectedUsd: budgetStatus.eomProjectedUsd,
      }),
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Web-standard Notifier implementations (pure fetch, zero Node imports)
// ---------------------------------------------------------------------------

export interface WebhookNotifierOptions {
  url: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

const OUTBOUND_TIMEOUT_MS = 5000;
const NTFY_TOPIC_REGEX = /^[A-Za-z0-9_-]{1,64}$/;

export class WebhookNotifier implements Notifier {
  readonly id = 'webhook';
  private readonly url: string;
  private readonly headers: Record<string, string>;
  private readonly fetchImpl: typeof fetch;

  constructor(options: WebhookNotifierOptions) {
    this.url = validateOutboundUrl(options.url).toString();
    this.headers = options.headers ?? {};
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async send(payload: NotificationPayload): Promise<void> {
    const validatedUrl = validateOutboundUrl(this.url).toString();
    const res = await this.fetchImpl(validatedUrl, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        ...this.headers,
      },
      body: JSON.stringify({
        ...payload,
        timestamp: Date.now(),
      }),
    });

    if (!res.ok) {
      throw new Error(`WebhookNotifier failed with HTTP ${res.status}`);
    }
  }
}

export interface NtfyNotifierOptions {
  /** Base URL (default: `https://ntfy.sh`). */
  baseUrl?: string;
  topic: string;
  token?: string;
  fetchImpl?: typeof fetch;
}

function severityToNtfyPriority(severity: AlertSeverity): string {
  switch (severity) {
    case 'critical':
      return '5';
    case 'warning':
      return '4';
    case 'info':
      return '3';
  }
}

export class NtfyNotifier implements Notifier {
  readonly id = 'ntfy';
  private readonly baseUrl: string;
  private readonly topic: string;
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: NtfyNotifierOptions) {
    const rawBase = (options.baseUrl ?? 'https://ntfy.sh').replace(/\/+$/, '');
    this.baseUrl = validateOutboundUrl(rawBase, { allowQuery: false })
      .toString()
      .replace(/\/+$/, '');
    if (!NTFY_TOPIC_REGEX.test(options.topic)) {
      throw new Error(
        `Invalid ntfy topic "${options.topic}": must match /^[A-Za-z0-9_-]{1,64}$/`,
      );
    }
    this.topic = options.topic;
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async send(payload: NotificationPayload): Promise<void> {
    const url = validateOutboundUrl(`${this.baseUrl}/${encodeURIComponent(this.topic)}`, {
      allowQuery: false,
    }).toString();
    const headers: Record<string, string> = {
      Title: payload.title,
      Priority: severityToNtfyPriority(payload.severity),
      Tags: notificationIcon(payload).ntfyTag,
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const res = await this.fetchImpl(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      headers,
      body: payload.body,
    });

    if (!res.ok) {
      throw new Error(`NtfyNotifier failed with HTTP ${res.status}`);
    }
  }
}
