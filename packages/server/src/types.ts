import type {
  CacheAdapter,
  CostGovernor,
  IdentityProviderRegistry,
  ProviderRegistry,
  RealtimePublisher,
  StorageAdapter,
  UserRole,
  VehicleStateMachine,
} from '@opentelematics/core';
import type { SimulatorProvider } from '@opentelematics/provider-simulator';
import type { EventHub } from './events.js';

export type RuntimeKind = 'cloudflare' | 'node' | 'test';

export interface ServerDeps {
  storage: StorageAdapter;
  providers: ProviderRegistry;
  identityProviders?: IdentityProviderRegistry;
  cache?: CacheAdapter;
  realtime?: RealtimePublisher;
  costGovernor?: CostGovernor;
  /** Secret used to AES-256-GCM encrypt TOTP secrets, OAuth tokens, and Tesla private keys. */
  encryptionKey: string;
  /** Secret used to HMAC-SHA256 sign session tokens and OAuth state tokens. */
  sessionSecret: string;
  /** When true, portal runs in public read-only Demo Mode with Simulator controls enabled. */
  demoMode?: boolean;
  /** Optional simulator provider reference (also looked up from `providers.get('simulator')`). */
  simulator?: SimulatorProvider;
  /** Runtime label reported by `/api/health`. */
  runtime?: RuntimeKind;
  /** Injectable `fetch` implementation for Tesla OAuth / external calls (useful for tests). */
  fetchImpl?: typeof fetch;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
  /** Optional shared map of in-memory VehicleStateMachines keyed by vehicleId. */
  stateMachines?: Map<string, VehicleStateMachine>;
  /** Issuer label shown in authenticator apps during TOTP enrollment. */
  mfaIssuer?: string;
  /** Optional sliding-window rate limit config for auth login / MFA verify endpoints. */
  authRateLimit?: {
    maxAttempts?: number;
    windowMs?: number;
  };
  /** Optional shared SSE EventHub for live snapshot & alert pub/sub. */
  eventHub?: EventHub;
  /**
   * Path of a WebSocket carrying the same events as `/api/events/stream`. Set where the scheduler
   * runs in another process than the request, so an in-memory hub cannot reach open dashboards.
   */
  eventsWebSocketPath?: string;
  /** Explicit allowlist of email addresses permitted to register via external OAuth. */
  allowedOAuthEmails?: string[];
  /** When set, creating the first owner by password requires this token (allowlisted OAuth emails do not need it). */
  setupToken?: string;
  /** Canonical public origin (e.g. `https://telemetry.example.com`) for OAuth redirect URIs. */
  publicOrigin?: string;
  /** Whether to trust `X-Forwarded-For` / `X-Real-IP` on Node runtime (default: false). */
  trustProxy?: boolean;
}

export interface AuthUserView {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  authProvider: string;
  mfaEnabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AuthVariables {
  userId?: string;
  userEmail?: string;
  userRole?: UserRole;
  mfaVerified?: boolean;
  tokenJti?: string;
  tokenExp?: number;
  isPat?: boolean;
  authType?: 'session' | 'pat' | 'ticket';
  patScopes?: string[];
  patId?: string;
  patName?: string;
  patKind?: 'api' | 'ai';
}

export type AppEnv = { Variables: AuthVariables };

export type TripCostBasis = 'preceding_charge' | 'weighted_average' | 'unpriced';

export interface TaxReportBusinessTrip {
  driveId: string;
  startedAt: number;
  endedAt: number | null;
  distanceKm: number;
  energyUsedKwh: number;
  efficiencyWhKm: number | null;
  matchedCostPerKwh: number | null;
  costBasis: TripCostBasis;
  actualEnergyCost: number | null;
  /** Currency of the charge the price came from; null when unpriced. */
  currency: string | null;
  /** Rebuilt from odometer readings: the trip happened between startedAt and endedAt. */
  timesApproximate: boolean;
  notes: string | null;
  linkedChargeId?: string;
  linkedInvoiceNumber?: string;
}

export interface TaxReportSummary {
  businessDistanceKm: number;
  businessEnergyKwh: number;
  /** Sum of trip costs; mixes currencies when there are several. */
  businessActualCost: number;
  /** Trip costs per currency, sorted by currency. */
  businessActualCostByCurrency: { currency: string; cost: number }[];
  businessDriveCount: number;
  privateDistanceKm: number;
  untaggedDistanceKm: number;
}

export interface TaxReportCurrencyTotal {
  currency: string;
  chargedKwh: number;
  cost: number;
}

export interface TaxReport {
  vehicleId: string;
  /** The last priced charge's currency. With several currencies, use `chargingCostByCurrency`. */
  currency: string;
  weightedCostPerKwh: number | null;
  totalChargedKwh: number;
  /** Sum of every priced charge; mixes currencies when there are several. */
  totalChargingCost: number;
  /** Priced charging per currency, sorted by currency. Never adds currencies together. */
  chargingCostByCurrency: TaxReportCurrencyTotal[];
  receiptCount: number;
  summary: TaxReportSummary;
  businessTrips: TaxReportBusinessTrip[];
}
