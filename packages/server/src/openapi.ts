/**
 * OpenAPI 3.1.0 specification for the OpenTelematics strictly read-only REST API.
 */
export const OPENAPI_SPEC = {
  openapi: '3.1.0',
  info: {
    title: 'OpenTelematics API',
    version: '1.0.0',
    description:
      'Strictly read-only, privacy-first EV telemetry, tax logbook, battery health, and cost-governed Fleet API portal. All /api/* endpoints (except public auth bootstrap/health) require authentication and mandatory TOTP MFA verification (or a read-only Personal Access Token).',
    license: {
      name: 'AGPL-3.0-or-later',
      url: 'https://www.gnu.org/licenses/agpl-3.0.en.html',
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT or ot_pat_*',
        description:
          'Session JWT (requires mfaVerified: true) or read-only Personal Access Token (ot_pat_*).',
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/api/health': {
      get: {
        summary: 'Health check',
        security: [],
        responses: { '200': { description: 'Service status' } },
      },
    },
    '/api/auth/providers': {
      get: {
        summary: 'List configured authentication providers',
        security: [],
        responses: { '200': { description: 'Auth provider metadata' } },
      },
    },
    '/api/auth/setup': {
      post: {
        summary: 'First-time owner account creation',
        security: [],
        responses: { '201': { description: 'Pre-MFA session token' } },
      },
    },
    '/api/auth/login': {
      post: {
        summary: 'Local email/password login (issues pre-MFA token)',
        security: [],
        responses: {
          '200': { description: 'Pre-MFA session token' },
          '429': { description: 'Rate limit exceeded' },
        },
      },
    },
    '/api/auth/demo-login': {
      post: {
        summary: 'Demo Mode session login (active only when DEMO_MODE=true)',
        security: [],
        responses: { '200': { description: 'Signed demo session token' } },
      },
    },
    '/api/auth/oauth/{providerId}/start': {
      get: {
        summary: 'Initiate external OAuth/OIDC login (Google, GitHub)',
        security: [],
        responses: { '302': { description: 'Redirect to external IdP' } },
      },
    },
    '/api/auth/oauth/{providerId}/callback': {
      get: {
        summary: 'Handle external OAuth/OIDC callback',
        security: [],
        responses: { '302': { description: 'Redirect with pre-MFA token' } },
      },
    },
    '/api/auth/mfa/enroll': {
      post: {
        summary: 'Enroll TOTP MFA and generate recovery codes',
        responses: { '200': { description: 'TOTP secret, otpauth URI, and 8 recovery codes' } },
      },
    },
    '/api/auth/mfa/verify': {
      post: {
        summary: 'Verify TOTP or recovery code and upgrade session token to mfaVerified: true',
        responses: {
          '200': { description: 'Upgraded session token' },
          '429': { description: 'Rate limit exceeded' },
        },
      },
    },
    '/api/auth/passkeys/login/options': {
      post: {
        summary: 'Start signing in with a passkey',
        security: [],
        responses: {
          '200': { description: 'WebAuthn request options with a one-time challenge, valid for 5 minutes' },
          '404': { description: 'Passkeys need an https domain name in PUBLIC_BASE_URL, or localhost' },
          '429': { description: 'Rate limit exceeded' },
        },
      },
    },
    '/api/auth/passkeys/login/verify': {
      post: {
        summary: 'Finish signing in with a passkey',
        security: [],
        responses: {
          '200': { description: 'Session token with mfaVerified: true' },
          '401': { description: 'Passkey not accepted' },
          '429': { description: 'Rate limit exceeded' },
        },
      },
    },
    '/api/auth/passkeys': {
      get: {
        summary: 'List your own passkeys',
        responses: { '200': { description: 'Names, creation dates and last use' } },
      },
    },
    '/api/auth/passkeys/register/options': {
      post: {
        summary: 'Start adding a passkey. Needs a new authenticator or recovery code',
        responses: {
          '200': { description: 'WebAuthn creation options' },
          '401': { description: 'Code missing, wrong or already used' },
          '409': { description: 'You already have 10 passkeys' },
        },
      },
    },
    '/api/auth/passkeys/register/verify': {
      post: {
        summary: 'Finish adding a passkey',
        responses: {
          '201': { description: 'The new passkey' },
          '400': { description: 'Passkey not accepted' },
        },
      },
    },
    '/api/auth/passkeys/{id}': {
      patch: {
        summary: 'Rename one of your passkeys',
        responses: { '200': { description: 'New name' }, '404': { description: 'Passkey not found' } },
      },
    },
    '/api/auth/passkeys/{id}/remove': {
      post: {
        summary:
          'Remove one of your passkeys and sign out all other sessions. Needs a new authenticator or recovery code',
        responses: {
          '200': { description: 'New session token for this browser' },
          '401': { description: 'Code missing, wrong or already used' },
          '404': { description: 'Passkey not found' },
        },
      },
    },
    '/api/auth/me': {
      get: {
        summary: 'Current authenticated user info',
        responses: { '200': { description: 'User profile & MFA status' } },
      },
    },
    '/api/auth/logout': {
      post: {
        summary: 'Log out current session',
        responses: { '200': { description: 'OK' } },
      },
    },
    '/api/events/stream': {
      get: {
        summary: 'Real-time Server-Sent Events (SSE) stream for live snapshots, sleep state changes and alerts. Not available on Cloudflare (410): connect a WebSocket to /api/events/ws there.',
        responses: {
          '200': { description: 'text/event-stream' },
          '410': { description: 'Cloudflare only: use the WebSocket /api/events/ws' },
        },
      },
    },
    '/api/openapi.json': {
      get: {
        summary: 'OpenAPI 3.1.0 specification document',
        responses: { '200': { description: 'OpenAPI JSON' } },
      },
    },
    '/api/vehicles': {
      get: {
        summary: 'List all vehicles with latest snapshot',
        responses: { '200': { description: 'Vehicles list' } },
      },
    },
    '/api/vehicles/{id}': {
      get: {
        summary: 'Get vehicle details, latest snapshot, and active sessions',
        responses: { '200': { description: 'Vehicle detail' } },
      },
    },
    '/api/vehicles/{id}/snapshots': {
      get: {
        summary: 'List historical telemetry snapshots for a vehicle',
        responses: { '200': { description: 'Snapshots array' } },
      },
    },
    '/api/vehicles/{id}/poll': {
      post: {
        summary: 'Trigger a strictly non-waking manual poll (refuses asleep/offline vehicles)',
        responses: { '200': { description: 'Poll result' } },
      },
    },
    '/api/vehicles/{id}/health': {
      get: {
        summary: 'Battery health, vampire drain, monthly stats, and software version history',
        responses: { '200': { description: 'VehicleHealthReport' } },
      },
    },
    '/api/vehicles/{id}/drives': {
      get: {
        summary: 'List drives for a vehicle',
        responses: { '200': { description: 'Drives list' } },
      },
    },
    '/api/vehicles/{id}/drives/export.csv': {
      get: {
        summary: 'Export drives as CSV',
        responses: { '200': { description: 'text/csv' } },
      },
    },
    '/api/drives/{driveId}': {
      get: {
        summary: 'Get drive details and GPS route positions',
        responses: { '200': { description: 'Drive + positions' } },
      },
      patch: {
        summary: 'Update drive tax logbook tag and notes',
        responses: { '200': { description: 'Updated drive' } },
      },
    },
    '/api/drives/{driveId}/export.gpx': {
      get: {
        summary: 'Export drive GPS track as GPX 1.1 XML',
        responses: { '200': { description: 'application/gpx+xml' } },
      },
    },
    '/api/vehicles/{id}/charges': {
      get: {
        summary: 'List charging sessions for a vehicle',
        responses: { '200': { description: 'Charging sessions list' } },
      },
    },
    '/api/vehicles/{id}/charges/export.csv': {
      get: {
        summary: 'Export charging sessions as CSV',
        responses: { '200': { description: 'text/csv' } },
      },
    },
    '/api/charges/{chargeId}': {
      get: {
        summary: 'Get charging session details and power/SoC charge curve',
        responses: { '200': { description: 'Charge session + curve points' } },
      },
      patch: {
        summary: 'Update charging session cost, tariff, tax tag, invoice, and receipt',
        responses: { '200': { description: 'Updated charge session' } },
      },
    },
    '/api/vehicles/{id}/tax-report': {
      get: {
        summary: 'Tax-relevant trip energy cost matching report (JSON)',
        responses: { '200': { description: 'TaxReport' } },
      },
    },
    '/api/vehicles/{id}/tax-report.csv': {
      get: {
        summary: 'Tax-relevant trip energy cost matching report (CSV)',
        responses: { '200': { description: 'text/csv' } },
      },
    },
    '/api/polling': {
      get: {
        summary: 'Default and per-vehicle polling intervals with cost estimates (owner)',
        responses: { '200': { description: 'Polling overview' } },
      },
    },
    '/api/polling/estimate': {
      post: {
        summary: 'Estimate the monthly API cost of a polling choice without saving it (owner)',
        responses: { '200': { description: 'Effective intervals and estimate' } },
      },
    },
    '/api/polling/default': {
      put: {
        summary: 'Set the polling intervals used by vehicles without their own setting (owner)',
        responses: { '200': { description: 'Polling overview' } },
      },
    },
    '/api/polling/vehicles/{id}': {
      put: {
        summary: 'Set polling intervals for one vehicle (owner)',
        responses: { '200': { description: 'Polling overview' } },
      },
      delete: {
        summary: 'Make a vehicle use the default polling intervals again (owner)',
        responses: { '200': { description: 'Polling overview' } },
      },
    },
    '/api/geofences': {
      get: {
        summary: 'List configured geofences',
        responses: { '200': { description: 'Geofences list' } },
      },
      post: {
        summary: 'Create or update a geofence (owner)',
        responses: { '201': { description: 'Geofence' } },
      },
    },
    '/api/geofences/{id}': {
      delete: {
        summary: 'Delete a geofence (owner)',
        responses: { '200': { description: 'OK' } },
      },
    },
    '/api/tariffs': {
      get: {
        summary: 'List configured charging tariffs',
        responses: { '200': { description: 'Tariffs list' } },
      },
      post: {
        summary: 'Create or update a charging tariff (owner)',
        responses: { '201': { description: 'Tariff' } },
      },
    },
    '/api/tariffs/{id}': {
      delete: {
        summary: 'Delete a charging tariff (owner)',
        responses: { '200': { description: 'OK' } },
      },
    },
    '/api/alerts': {
      get: {
        summary: 'List vehicle and budget alerts',
        responses: { '200': { description: 'Alerts list' } },
      },
    },
    '/api/alerts/{id}/ack': {
      post: {
        summary: 'Acknowledge an alert (owner)',
        responses: { '200': { description: 'OK' } },
      },
    },
    '/api/alerts/config': {
      get: {
        summary: 'Get alert thresholds and notifier settings',
        responses: { '200': { description: 'AlertConfig' } },
      },
      patch: {
        summary: 'Update alert thresholds and notifier settings (owner)',
        responses: { '200': { description: 'Updated AlertConfig' } },
      },
    },
    '/api/alerts/telegram/chats': {
      post: {
        summary: 'List chats that wrote to the Telegram bot, to find a chat ID (owner)',
        responses: {
          '200': { description: 'Chats with id, name and type' },
          '400': { description: 'No valid bot token, or Telegram refused it' },
        },
      },
    },
    '/api/alerts/test': {
      post: {
        summary: 'Send a test alert to the configured webhook, ntfy and Telegram channels (owner)',
        responses: { '200': { description: 'Test alert delivery status' } },
      },
    },
    '/api/budget': {
      get: {
        summary: 'Get Cost Governor budget config, usage status, and monthly estimates',
        responses: { '200': { description: 'Budget overview' } },
      },
      patch: {
        summary: 'Update Cost Governor budget caps and polling profile (owner)',
        responses: { '200': { description: 'Updated budget config & status' } },
      },
    },
    '/api/privacy': {
      get: {
        summary: 'Get location privacy & retention configuration',
        responses: { '200': { description: 'PrivacyConfig' } },
      },
      patch: {
        summary: 'Update location privacy & retention configuration (owner)',
        responses: { '200': { description: 'Updated PrivacyConfig' } },
      },
    },
    '/api/privacy/prune': {
      post: {
        summary: 'Prune snapshots and GPS positions older than retentionDays (owner)',
        responses: { '200': { description: 'Deleted counts and cutoff ISO timestamp' } },
      },
    },
    '/api/tokens': {
      get: {
        summary: 'List Personal Access Tokens for current owner (hashes redacted)',
        responses: { '200': { description: 'Tokens list' } },
      },
      post: {
        summary: 'Create a read-only Personal Access Token (owner)',
        responses: { '201': { description: 'Token metadata + one-time rawToken' } },
      },
    },
    '/api/tokens/{id}': {
      delete: {
        summary: 'Revoke a Personal Access Token (owner)',
        responses: { '200': { description: 'OK' } },
      },
    },
    '/api/export/json': {
      get: {
        summary: 'Export complete portable JSON backup',
        responses: { '200': { description: 'application/json attachment' } },
      },
    },
    '/api/import/csv': {
      post: {
        summary: 'Import drives or charging sessions from OpenTelematics or TeslaMate CSV (owner)',
        responses: { '200': { description: 'Import counts' } },
      },
    },
    '/api/audit-logs': {
      get: {
        summary: 'List persistent security audit logs (owner)',
        responses: { '200': { description: 'Audit logs list' } },
      },
    },
  },
} as const;
