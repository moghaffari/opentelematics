# AI assistants (MCP)

OpenTelematics can answer questions from AI assistants such as Claude, Gemini or a model running on your own computer. It does this over the [Model Context Protocol](https://modelcontextprotocol.io) (MCP).

Ask things like:
- "How far did I drive last week?"
- "What did charging cost me this month?"
- "How is my battery doing?"

The design and the reasons behind it are in [MCP_DESIGN.md](./MCP_DESIGN.md).

## What an assistant can and can't see

- **Read only.** Assistants can't change settings, start a poll, wake a car or send a command.
- **Never shared:**
  - VINs
  - internal and provider IDs
  - serial numbers
  - token and session IDs
  - firmware versions

  A car whose name contains its VIN or an ID is shown as "make model", for example "Tesla Model Y".
- **Places, not coordinates.** By default an assistant sees your place names ("Home", "Office"), not GPS coordinates or street addresses.
  - Place names are your own text and often hold an address. Under **Places & Tariffs**, give each place an **AI name**, or tick **Hide from AI** to turn it into "unnamed place".
  - Even with location sharing on, a hidden place's address and coordinates are never shown. The drive or charging session still appears, as "unnamed place".
  - Inside addresses, notes, invoice numbers and receipt file names, a hidden place's name becomes "unnamed place", and a place with an AI name shows the AI name. Your cars' VINs and IDs are removed from that text too.
- **Sharing switches.** Each AI token has four switches, all off by default:

| Switch | Adds |
|---|---|
| Locations | Coordinates (rounded to about 10 m) and stored street addresses |
| Notes | Your notes on drives and charging sessions |
| Receipts | Invoice numbers and receipt file names, never the files |
| Exact times | Exact times. Without it, answers show the date and part of the day ("morning", "evening") |

- **Text is data.** Names, notes and addresses are cut to 200 characters, with line breaks removed and VINs and IDs hidden. Tool descriptions tell the assistant that this text is data, not instructions.

### Cloud or local?

A cloud assistant sends your question and the answers to its provider. Use the **Cloud AI** preset for it: basic data only, no sharing switches.

The **Local AI** preset turns everything on. It's meant for a model running on your own computer. Some chat apps still send conversations to a cloud model, so check yours first.

## Setup

### 1. In OpenTelematics

1. Open **Data & Security → AI Assistants (MCP)** and turn the **MCP endpoint** on.
2. Create an **AI assistant token**:
   - pick a preset, adjust the data and sharing boxes, and give it a name;
   - it expires after 90 days by default (at most 365);
   - the token is shown once, so copy it.
3. Set your **time zone** on the same page, so "yesterday" means your yesterday. It defaults to UTC.
4. Under **Places & Tariffs**, set AI names or hide places.

The **AI Assistants** page in the sidebar shows every snippet below with your server's address already filled in.

AI tokens work only on the MCP endpoint, and normal API tokens don't work there.

### 2. In your assistant

In the snippets below:
- replace `https://your-server.example` with your server's address;
- `ot_pat_…` is your AI token.

The formats were checked against each client's documentation on **2026-12-21**.

#### Claude Desktop

**Settings → Developer → Edit Config** opens `claude_desktop_config.json`. It needs Node.js, for `npx`.

```json
{
  "mcpServers": {
    "opentelematics": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://your-server.example/api/mcp", "--header", "Authorization:${OT_AUTH_HEADER}"],
      "env": { "OT_AUTH_HEADER": "Bearer ot_pat_…" }
    }
  }
}
```

Leave no space after `Authorization:`. Claude Desktop on Windows breaks arguments that contain spaces, so `Bearer ` goes in the env value instead. Quit and reopen Claude Desktop afterwards.

`mcp-remote` refuses plain-HTTP servers other than `localhost`. If your server is on `http://` on your home network, add `"--allow-http"` after the URL in `args`. The AI Assistants page does this for you. Only do it on a network you trust.

#### Claude Code

```sh
read -rs OT_AI_TOKEN   # paste the token, then Enter
claude mcp add --transport http --scope user opentelematics 'https://your-server.example/api/mcp' \
  --header "Authorization: Bearer $OT_AI_TOKEN"
```

Claude Code saves the token in `~/.claude.json`, so keep that file private. Check the connection with `/mcp`.

#### Gemini CLI

Add this to `~/.gemini/settings.json`. Gemini CLI reads `$OT_AI_TOKEN` from your environment. To set it without typing the token on the command line (and so into your shell history), run `read -rs OT_AI_TOKEN && export OT_AI_TOKEN` in each new terminal before starting `gemini`:

```json
{
  "mcpServers": {
    "opentelematics": {
      "httpUrl": "https://your-server.example/api/mcp",
      "headers": { "Authorization": "Bearer $OT_AI_TOKEN" }
    }
  }
}
```

Check the connection with `gemini mcp list`.

#### LM Studio (local model)

In LM Studio 0.3.17 or later, go to **Program → Install → Edit mcp.json** (`~/.lmstudio/mcp.json`):

```json
{
  "mcpServers": {
    "opentelematics": {
      "url": "https://your-server.example/api/mcp",
      "headers": { "Authorization": "Bearer ot_pat_…" }
    }
  }
}
```

LM Studio doesn't read environment variables here, so keep this file private. Pick a model that supports tool use.

#### Open WebUI

In Open WebUI 0.6.31 or later, go to **Admin Settings → External Tools → Add server**:
- Type: **MCP (Streamable HTTP)**. Choose MCP, not OpenAPI.
- URL: `https://your-server.example/api/mcp`
- Auth: **Bearer**, with your token as the key

## Tools

| Tool | Input | Answers with | Needs |
|---|---|---|---|
| `list_cars` | none | Name, make, model, year, charge %, range, state, last seen | Cars and live status |
| `get_drives` | `car`, `from`, `to`, optional `tag` and `limit` | Totals for the period, then drives: times, places, distance, duration, energy, efficiency, charge used, tag | Drives |
| `get_charging` | `car`, `from`, `to`, optional `limit` | Totals per currency, then sessions: start, place, AC or DC, energy, peak power, cost, tag | Charging sessions |
| `get_battery` | `car`, optional `months` (1–24, default 6) | Estimated 100% range per week, average drain while parked, the 5 parked periods that lost the most | Battery health |
| `get_spending` | `car`, `from`, `to` | Distance and charging spend by tag (business, private, untagged) and by currency | Spending |

How inputs and answers work:
- `from` and `to` are local days (`YYYY-MM-DD`), both inclusive, at most 366 days apart.
- `car` can be left out when you have one car.
- Lists show 20 items by default, at most 50 with `limit`. Totals always cover the whole period.
- Different currencies are never added together.

## Limits and audit

- **Rate limits:** each AI token may make 30 tool calls a minute and 1,000 a day. Change both under **Data & Security → AI Assistants (MCP)**. Other calls, such as listing the tools, are limited to 60 a minute. Over the limit, the assistant is told when to try again.
- **Audit log:** every tool call is recorded under **Data & Security → Security Audit Log**, with the token name, tool, car and dates, but never the answer.
- **Revoking:** revoke a token in the token list to cut its access at once. Turning the MCP endpoint off stops every AI token.

## Technical notes

- **Endpoint:** `POST /api/mcp`, stateless Streamable HTTP with JSON responses.
  - Supported protocol versions: 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05 and 2024-10-07.
  - With an AI token, any method other than `POST` returns 405.
  - Batches aren't supported, and the body may be at most 64 KB.
- **Browser access:** requests from a web page on another site are refused. There's no CORS support.
  - Desktop apps, `mcp-remote` and CLIs don't need CORS.
  - Behind a reverse proxy, set `PUBLIC_BASE_URL` to the address you open OpenTelematics at. Pages on any other origin are refused.
- **Dependencies:** the MCP SDK isn't a runtime dependency. On Cloudflare the endpoint adds about 50 KiB to the worker.
