import { useState } from 'react';
import { Bot, Check, Copy } from 'lucide-react';
import { copyText } from '../utils/clipboard';

/** Config formats checked against each client's docs on 2026-12-21; see docs/MCP.md. */
const LOCAL_HTTP = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/)/;

function snippets(url: string) {
  // mcp-remote refuses plain-HTTP servers other than localhost unless told otherwise.
  const plainHttp = url.startsWith('http:') && !LOCAL_HTTP.test(url);
  return [
    {
      id: 'claude-desktop',
      name: 'Claude Desktop',
      where:
        'Settings → Developer → Edit Config (claude_desktop_config.json). Needs Node.js for npx. Quit and reopen Claude Desktop afterwards.',
      code: JSON.stringify(
        {
          mcpServers: {
            opentelematics: {
              command: 'npx',
              args: [
                '-y',
                'mcp-remote',
                url,
                ...(plainHttp ? ['--allow-http'] : []),
                '--header',
                'Authorization:${OT_AUTH_HEADER}',
              ],
              env: { OT_AUTH_HEADER: 'Bearer ot_pat_PASTE_YOUR_AI_TOKEN' },
            },
          },
        },
        null,
        2,
      ),
      note:
        'There is no space after "Authorization:" on purpose: Claude Desktop on Windows breaks arguments with spaces. The "Bearer " part goes in the env value.' +
        (plainHttp
          ? ' This server uses plain HTTP, so the settings include --allow-http. Use that only on a network you trust.'
          : ''),
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      where: 'In a terminal. Set the variable first so the token stays out of your shell history.',
      code: `read -rs OT_AI_TOKEN   # paste the token, then Enter\nclaude mcp add --transport http --scope user opentelematics '${url}' \\\n  --header "Authorization: Bearer $OT_AI_TOKEN"`,
      note: 'Claude Code saves the token in ~/.claude.json; keep that file private. Check the connection with /mcp inside Claude Code.',
    },
    {
      id: 'gemini-cli',
      name: 'Gemini CLI',
      where:
        '~/.gemini/settings.json. Gemini CLI reads $OT_AI_TOKEN from your environment; set it without typing the token on the command line: read -rs OT_AI_TOKEN && export OT_AI_TOKEN',
      code: JSON.stringify(
        {
          mcpServers: {
            opentelematics: {
              httpUrl: url,
              headers: { Authorization: 'Bearer $OT_AI_TOKEN' },
            },
          },
        },
        null,
        2,
      ),
      note: 'Set the variable in each new terminal before starting gemini. Check the connection with gemini mcp list.',
    },
    {
      id: 'lm-studio',
      name: 'LM Studio (local model)',
      where: 'Program tab → Install → Edit mcp.json (~/.lmstudio/mcp.json). Needs LM Studio 0.3.17 or later.',
      code: JSON.stringify(
        {
          mcpServers: {
            opentelematics: {
              url,
              headers: { Authorization: 'Bearer ot_pat_PASTE_YOUR_AI_TOKEN' },
            },
          },
        },
        null,
        2,
      ),
      note: 'LM Studio does not read environment variables here, so the token is in the file. Keep the file private. Pick a model that supports tool use.',
    },
    {
      id: 'open-webui',
      name: 'Open WebUI',
      where: 'Admin Settings → External Tools → Add server. Needs Open WebUI 0.6.31 or later.',
      code: `Type:   MCP (Streamable HTTP)\nURL:    ${url}\nAuth:   Bearer\nKey:    ot_pat_PASTE_YOUR_AI_TOKEN`,
      note: 'Choose MCP, not OpenAPI. Open WebUI may use a cloud model; use a Cloud AI token unless the model runs on your own machine.',
    },
  ];
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(text).then((ok) => {
          setState(ok ? 'copied' : 'failed');
          setTimeout(() => setState('idle'), 2500);
        });
      }}
      className="inline-flex items-center gap-1 text-[11px] font-semibold text-violet-300 hover:text-violet-200 cursor-pointer"
    >
      {state === 'copied' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Select and copy by hand' : 'Copy'}
    </button>
  );
}

/** Copy-and-paste settings for connecting AI assistants to /api/mcp. */
export function AiSetupView({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const url = `${window.location.origin}/api/mcp`;
  const clients = snippets(url);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-100 flex items-center gap-2">
          <Bot className="w-5 h-5 text-violet-400" />
          AI Assistants
        </h1>
        <p className="text-xs text-zinc-400 mt-0.5 max-w-3xl">
          Connect Claude, Gemini or a local model to your car data over MCP. Assistants can only
          read, and answers never contain VINs or internal IDs.
        </p>
      </div>

      <ol className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-5 space-y-2 text-xs text-zinc-300 list-decimal list-inside">
        <li>
          Turn the MCP endpoint on and create an <span className="font-semibold">AI assistant token</span>{' '}
          in{' '}
          {onOpenSettings ? (
            <button
              type="button"
              onClick={onOpenSettings}
              className="text-violet-300 hover:text-violet-200 underline cursor-pointer"
            >
              Data &amp; Security
            </button>
          ) : (
            'Data & Security'
          )}
          . Use the Cloud AI preset for cloud assistants.
        </li>
        <li>Set your time zone there too, so "yesterday" means your yesterday.</li>
        <li>Under Places &amp; Tariffs, give places an AI name or hide them from AI.</li>
        <li>Add the server to your assistant with one of the settings below.</li>
      </ol>

      <div className="flex items-center gap-2 text-xs text-zinc-400">
        Server URL:
        <code className="font-mono text-zinc-100 bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1">
          {url}
        </code>
        <CopyButton text={url} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {clients.map((c) => (
          <section
            key={c.id}
            className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-4 space-y-2"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-100">{c.name}</h2>
              <CopyButton text={c.code} />
            </div>
            <p className="text-[11px] text-zinc-400">{c.where}</p>
            <pre className="text-[11px] font-mono text-zinc-200 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 overflow-x-auto">
              {c.code}
            </pre>
            <p className="text-[11px] text-zinc-500">{c.note}</p>
          </section>
        ))}
      </div>

      <p className="text-[11px] text-zinc-500">
        Try asking: “How far did I drive last week?”, “What did charging cost me this month?” or
        “How is my battery doing?”.
      </p>
    </div>
  );
}
