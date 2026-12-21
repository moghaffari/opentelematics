# Design: MCP server for AI assistants

**Status:** proposal, reviewed once by an independent architect review. To be agreed before any code is written.

## Goal

Let an AI assistant answer questions about your cars from the data OpenTelematics has already stored, for example:

- "How much did I spend on charging in November, and how much of it was business?"
- "Is my battery wearing faster than normal?"
- "Why did the car lose 6% overnight?"

It must work with any AI that speaks the [Model Context Protocol](https://modelcontextprotocol.io) (MCP), not only Claude: Gemini CLI, a local model through LM Studio or Open WebUI, editors with an agent mode, and so on.

## Rules

1. **Read only.** MCP tools only read stored data. They never call Tesla or Volvo, so they can't wake a car or spend Tesla API budget, and nothing can be changed through them.
2. **No identifiers.** VINs, internal IDs, external IDs, serial numbers, token IDs, session IDs and firmware versions never appear in tool input or output.
3. **Places, not coordinates.** By default the AI sees place names (for example "Home" or "Office"), not GPS coordinates or street addresses.
4. **Sharing is chosen per AI token, and can't be bypassed.** AI tokens only work on the MCP endpoint, so their sharing switches can't be got around through the REST API (see [AI tokens](#ai-tokens)).
5. **Same behaviour on both runtimes.** The MCP endpoint is part of the existing server and behaves the same on Cloudflare and Node/Docker.
6. **Off unless turned on.** A server-wide setting turns MCP on. When it's off, the endpoint returns 404 and the AI token options are hidden.

## How AI apps connect

### The endpoint

`POST /api/mcp` uses MCP's Streamable HTTP transport, **stateless** (no sessions) and with **JSON responses only** (no SSE stream). `GET /api/mcp` returns 405.

It lives under `/api/` on purpose. On both runtimes only `/api/*` and `/.well-known/*` reach the server code; everything else is served as the web app. Under `/api/` it also gets the existing sign-in check, the `Cache-Control: no-store` header and the security headers without any routing changes.

The app sends an AI token:

```
Authorization: Bearer ot_pat_…
```

This works with apps that can set a header on a remote MCP server, such as Gemini CLI, Claude Desktop and Claude Code. Which app versions support remote servers with custom headers is checked again before release.

### Apps that only start local programs

Some apps can only start MCP servers as local programs (stdio). For those, the setup page documents the existing open-source bridge [`mcp-remote`](https://www.npmjs.com/package/mcp-remote), with the token taken from an environment variable:

```
npx mcp-remote https://your-server/api/mcp --header "Authorization: Bearer ${OPENTELEMATICS_TOKEN}"
```

The project doesn't publish its own bridge package in v1. That avoids owning an npm package and its supply-chain risk; a bridge can be added later if `mcp-remote` stops fitting.

### Sign-in

v1 uses AI tokens only. OAuth sign-in, needed by web connectors such as Claude.ai and ChatGPT, comes later and only if people ask for it.

### Apps without MCP

The REST API and `/api/openapi.json` keep working as today for normal **API tokens**. REST returns the full data, including VINs and coordinates. That's why AI tokens can't use REST.

## AI tokens

### Two kinds of token

A personal access token gets a **kind**:

| Kind | Works on | Can't use |
|---|---|---|
| `api` (every existing token) | REST API, as today | `/api/mcp` |
| `ai` (new) | `/api/mcp` only | every other `/api/*` path |

The check sits in the existing token sign-in step, next to `isPatBlockedPath`.

Tokens today may only send GET requests (except `POST /api/realtime/ticket`). MCP needs POST, so `POST /api/mcp` becomes a second exception, **for `ai` tokens only**. The handler then keeps the read-only promise itself: it only answers `initialize`, `ping`, `tools/list`, `tools/call` and the `notifications/initialized` acknowledgement.

### What an AI token may see

Each tool needs a basic scope, as listed in [Tools](#tools). Four sharing switches add sensitive detail; they're **off by default** and only mean something on `ai` tokens:

| Switch (scope) | Adds |
|---|---|
| `read:location` | Coordinates (rounded to 4 decimals, about 10 m) and stored street addresses, next to place names |
| `read:notes` | Your free-text notes on drives and charging sessions |
| `read:receipts` | Invoice numbers and receipt file names on charging sessions (never the files) |
| `share:times` | Exact times. Without it, drives and sessions show the date and part of day ("morning", "evening") only, so routines at "Home" are harder to read |

Today a token created without a scope list gets every scope. That stays the rule for `api` tokens, using a fixed list of today's 7 scopes, so existing behaviour doesn't change. AI tokens always list their scopes, and the new switches are never added by default. A test covers both rules.

### Token page

The token page in Settings gets an "AI assistant" option:
- It explains each switch in plain words.
- It has two presets:
  - **Cloud AI:** basic scopes only, no switches.
  - **Local AI:** all switches on, with a warning that apps like Open WebUI or LM Studio may still send data to a cloud model if you pick one there.
- AI tokens expire after 90 days by default.

## Referring to cars

Tools take and return the car's **display name**, for example `"Model Y Long Range"`. The server maps the name to the internal ID; the AI never sees the ID.

### Unique names everywhere
Names are compared case-insensitively, after trimming and Unicode normalisation (NFKC). Uniqueness is enforced on every write, not only in AI answers:
- Renaming a car to a name that's already taken is refused. **This changes current behaviour**, which allows duplicates.
- When the Tesla, Volvo or Smartcar loaders add a car, they store a de-duplicated name ("2024 Volvo EX40 (2)") straight away.
- A one-time migration renames existing duplicates, ordered by creation time, and saves the result. The dashboard and the AI then always show the same names.

### Names that contain identifiers
Some fallback names contain IDs: Tesla uses `Tesla <externalId>` and Smartcar `Smartcar <id>`, and people sometimes type a VIN into a name. A name that contains the car's VIN or external ID, or anything shaped like a VIN, is replaced in AI answers with `make model` (plus " (2)" when needed). Tools also accept that replacement name as input.

### When no car is named
`car` is optional in every tool. With one car, that car is used. With several, the tool returns an error that lists the names.

## Time zone

A new app setting, **time zone** (an IANA name such as `Europe/Berlin`), defaults to UTC. It's set in Settings, and the setup wizard suggests the browser's time zone.

- Dates in tool input (`from`, `to`, both `YYYY-MM-DD` and **inclusive**) are local days in that time zone.
- Times in answers are local, with the offset (`2026-11-03T18:42+01:00`).
- Monthly and weekly groupings in AI answers use it.

The rest of the app keeps using UTC for now. Moving the dashboard to the same setting is a separate change.

## Tools

v1 has five tools.

**Inputs** are flat and few, so small local models can call them reliably.

**Schemas** are written by hand and use a simple subset of JSON Schema:
- `type: object` with string and integer properties, `enum` and `description`;
- no `$ref`, `anyOf`/`oneOf`, nullable types, `format` or `additionalProperties`.

**Answers** are one compact JSON text block:
- No `structuredContent` and no `outputSchema` in v1, because many clients ignore them.
- Amounts come as `cost` plus `currency`; units are in field names (`distance_km`).
- Lists return 20 items by default. An optional `limit` goes up to 50, and the answer states the total count.
- An answer is cut at about 8 KB, so it fits small local models.

| Tool | Input | Returns | Scope |
|---|---|---|---|
| `list_cars` | none | Each car: name, make, model, year, charge %, range km, state (`driving`, `charging`, `parked`, `asleep`, `offline`), last seen | `read:vehicles` |
| `get_drives` | `car`, `from`, `to`, optional `tag` (`business`, `private`, `untagged`), optional `limit` | Totals for the period, then drives: start, end, from place, to place, distance, duration, energy, efficiency, charge used, tag | `read:drives` |
| `get_charging` | `car`, `from`, `to`, optional `limit` | Totals per currency, then sessions: start, place, AC or DC, energy added, peak power, cost, currency, tag | `read:charges` |
| `get_battery` | `car`, optional `months` (default 6, maximum 24) | Estimated 100% range, one value per week, with a note that it's an estimate from the car's reported range and only reaches back as far as stored data; average vampire drain %/24h; the 5 parked periods with the most drain | `read:health` |
| `get_spending` | `car`, `from`, `to` | Charging spend and energy, plus distance, split by tag (business, private, untagged) and by currency; number of untagged drives | `read:tax` |

The Tesla API budget isn't part of v1.

### Building answers safely
- **Allowlist only.** Answers are built field by field from an allowlist, never by deleting fields from internal objects. The existing health and tax report objects contain IDs, notes, invoice numbers and firmware history, so they're never passed through as they are.
- **Fixed error messages.** Tool errors become fixed messages, such as "No car called X. Cars: …" or "Something went wrong reading the data". Internal error text, which can contain IDs or SQL, never reaches the AI.
- **VIN removal.** Every free-text field in an answer goes through the existing VIN redaction: car names, place names, tariff names and notes.
- **Read-only access by design.** `packages/mcp` receives a narrow, read-only view of storage (a `Pick<StorageAdapter, …>` of list and get methods only). Write methods can't be reached from tool code.

### Places
A place is the name of the saved place (geofence) that a location falls in, otherwise `"unnamed place"`.
- **Drives:** drives don't store a place, so the start and end points are matched against saved places on each call. If location logging was paused, there are no coordinates and the place is "unnamed place".
- **Charging and parking:** sessions already store their saved place.
- **Hiding a place:** place names are your own text and often contain an address ("Home – Musterstr. 5"). Each saved place gets an optional **AI name**, used instead of its name in AI answers, and a **hide from AI** switch, which turns it into "unnamed place". The token page reminds you of this.

### Storage work needed
- **Battery trend:** the battery report today reads only the newest 1,000 snapshots, which with frugal polling covers about 1–3 weeks. A new storage query returns **one value per day** (the estimated 100% range from snapshots at ≥ 20% charge, worked out in SQL), so 24 months is about 730 rows instead of tens of thousands of snapshots.
- **Vampire drain:** read parking sessions for the requested date range instead of the newest 1,000.
- **Spending:** the tax report today has no private energy or cost and adds mixed currencies together. `get_spending` gets its own sum per tag and per currency, and the tax report is fixed to keep currencies apart at the same time.
- **Retention:** if data retention pruning is on, trends only reach back as far as the kept data. Answers say so.

## Text you typed

Drive notes, place names and car names are your own text, and the AI reads them as part of the data. MCP tools can't change anything. But the AI app may have **other** tools, such as web fetch, email or file writing, and text planted in a note could try to steer the AI into sending your data somewhere through those. So:

- Notes are off by default (`read:notes`).
- Text fields are cut to 200 characters, with line breaks and control characters removed.
- Text sits in clearly named data fields, and tool descriptions say these fields are data, not instructions.
- The setup page suggests not combining an AI token that shares notes with AI apps that can send email or fetch web pages.

## Logging, limits and cost

- Only `tools/call` requests are rate-limited and written to the audit log. `initialize`, `tools/list` and `ping` aren't. Every rate-limit check and audit row is a database write, and on the Cloudflare free tier D1 allows 100,000 writes a day.
- **Limits per AI token:** 30 tool calls a minute, and 1,000 a day. At the daily cap that's about 3,000 writes, a small share of the D1 limit. Both limits can be changed in settings.
- **Audit entries:** token name, tool, car name and date range, never the answer. The token sign-in step stores the token's ID and name for this, which it doesn't do today.
- **Logs:** server logs go through the existing VIN redaction.
- **Free-tier CPU:** each tool's CPU time is measured on Cloudflare before release, not assumed. Date ranges are capped at 366 days.

## Where the code goes

- **`packages/mcp`:** a small, dependency-free JSON-RPC handler over `fetch` (about 200–300 lines) plus the tool functions, their hand-written schemas and the allowlist answer builders.
  - The official MCP TypeScript SDK isn't used at runtime. Bundled for Workers, it adds about 750 KB minified, which would more than double the worker. It also needs a special validator on Workers, because its default one compiles code at runtime, which Workers don't allow.
  - The SDK is a **dev dependency**: its client is used in tests to check the handler follows the protocol.
- **`packages/server`:** mounts `/api/mcp`, adds token kinds and switches, rate limits and audit, the on/off setting, demo data seeding on first call in demo mode, the time zone setting, the per-place AI name and hide switch, and the storage queries above.
- **`apps/web`:** the AI assistant option on the token page, the time zone setting, the AI name and hide switch on places, and a setup page with copy-and-paste settings for Claude Desktop, Claude Code, Gemini CLI, LM Studio and Open WebUI.
- **Static demo:** not included, because it has no server.

### Protocol versions
The handler supports the MCP protocol versions current at build time, listed in the code. It negotiates with the `MCP-Protocol-Version` header and the `initialize` request, and refuses versions it doesn't know. It checks the `Origin` header when one is sent. Live notifications ("the car started charging") aren't possible in stateless mode. They would need sessions kept in a Durable Object, so they're out of scope.

### Versioning
Tool changes only ever add fields. `serverInfo.version` follows the app's release version.

## Tests

- **Every tool:** checked against seeded demo data.
- **No leaks:** a test collects every real ID, external ID, VIN, firmware version and saved-place ID from the seeded database. It then checks that no answer contains any of them, nothing shaped like a UUID or VIN, and no coordinate with 3 or more decimals (unless the token has `read:location`).
  - It also checks notes and invoice numbers don't appear unless switched on.
  - It uses tricky test data: a VIN typed into a car name, a car named `Tesla <externalId>`, and an address used as a place name.
  - It runs on the Node and the Workers test setups.
- **Tokens:** an `ai` token is refused on REST paths, an `api` token is refused on `/api/mcp`, and each tool refuses a token without its scope. A token created without scopes gets today's 7, not the new switches.
- **Car names:** matching works, a missing `car` works with one car and errors with several, an unknown name errors, and duplicate names are refused and migrated.
- **Time zone:** dates and times around midnight in a non-UTC zone.
- **Read only:** no provider call or poll happens during any tool call.
- **Protocol:** the MCP SDK client and the MCP Inspector against the endpoint.
- **By hand:** Claude Desktop, Gemini CLI and a local model in LM Studio before release.

## Build order

1. Storage queries, token kinds, the POST exception, the default-scope rule and the on/off setting.
2. Unique car names (rule, loaders and migration) and the identifier-free name replacement.
3. Time zone setting.
4. `packages/mcp`: tool functions with allowlist answers, plus the leak tests.
5. `/api/mcp` handler, rate limits and audit.
6. Token page, places AI name and hide switch, and setup page.

## Open questions

1. **City for unnamed places:** should an unnamed place show the city? That needs reverse geocoding, which the app doesn't do today. Proposal: not in v1.
2. **Dashboard time zone:** should the dashboard move to the new time zone setting at the same time? Proposal: separate change.
