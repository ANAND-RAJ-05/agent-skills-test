# Generative Icons MCP, API, and Antigravity Setup Reference

Load this reference when connecting `https://generativeicons.com/mcp` in Antigravity, querying REST API v1 without MCP, or using the `generative-icons` CLI.

## 1. Verified Endpoints and Discovery

From [Generative Icons Developers](https://generativeicons.com/developers/):

| Surface | Endpoint / URL | Auth & Notes |
| :--- | :--- | :--- |
| **Icons MCP** | `https://generativeicons.com/mcp` | Streamable HTTP (`2025-06-18`, `2025-03-26`, `2024-11-05`); no sign-in for reading |
| **Guides MCP** | `https://generativeicons.com/mcp/docs` | Streamable HTTP; no sign-in |
| **REST API v1** | `https://generativeicons.com/api/v1` | OpenAPI 3.1 at `https://generativeicons.com/openapi.json` |
| **A2A Agent** | `https://generativeicons.com/a2a` | JSON-RPC (A2A 1.0 `SendMessage`, 0.3 `message/send`) |
| **Full Catalog** | `https://generativeicons.com/catalog.json` | Full library metadata JSON |
| **Overview / Agent Auth** | `https://generativeicons.com/llms.txt` | Optional anonymous token guide at `https://generativeicons.com/auth.md` |

Server cards:
- `https://generativeicons.com/.well-known/mcp/server-card.json`
- `https://generativeicons.com/mcp/docs/server-card.json`
- `https://generativeicons.com/.well-known/agent-card.json`

### Hosted MCP Tool Names

- **`https://generativeicons.com/mcp`:** `search_icons`, `get_icon`, `list_categories`, `read_guide` (also exposes guides as resources).
- **`https://generativeicons.com/mcp/docs`:** `search_guides`, `read_guide`.

## 2. Antigravity Surface Reality Check

| Setup | MCP Support | Recommended Workflow |
| :--- | :--- | :--- |
| **Remote Agents / Mobile** | Marketplace plugins only (no custom MCP URL form; no Generative Icons plugin in catalog) | Mode 2 REST API v1 / web browse at `generativeicons.com` + `generative-icons-bridge` skill |
| **Antigravity Desktop App** | Custom Streamable HTTP (`+ Custom`) + workspace `.agents/mcp_config.json` | Mode 1 live hosted MCP (`https://generativeicons.com/mcp`) |
| **Antigravity CLI / IDE** | `agy mcp add`, `.agents/mcp_config.json`, or global `~/.gemini/config/mcp_config.json` | Mode 1 live hosted MCP, plus optional Mode 3 `npx generative-icons` CLI |

### Option A: Antigravity Desktop App UI

1. If in **Knowledge Work** layout, switch **Settings > General > Interface Layout** to **Software Engineering**.
2. Open **Plugins > Installed > MCP Servers** and click **Add > Add MCP server > `+ Custom`** (or **Add MCP Server (+)** > **`+ Custom`**).
3. Enter `https://generativeicons.com/mcp` as **Server URL**.
4. Leave **OAuth** on **Automatic** (no sign-in or custom headers needed), name it `generative-icons`, and click **Add**.
5. Optionally repeat for `https://generativeicons.com/mcp/docs` as `generative-icons-docs`.

### Option B: Antigravity CLI

```bash
agy mcp add generative-icons https://generativeicons.com/mcp
agy mcp add generative-icons-docs https://generativeicons.com/mcp/docs
```

Run `/mcp` inside a CLI session to inspect connection status and discovered tools.

### Option C: Workspace `.agents/mcp_config.json` (Already Scaffolded)

This repo includes `.agents/mcp_config.json`:

```json
{
  "mcpServers": {
    "generative-icons": {
      "url": "https://generativeicons.com/mcp"
    },
    "generative-icons-docs": {
      "url": "https://generativeicons.com/mcp/docs"
    }
  }
}
```

- Antigravity accepts `url` as well as the legacy `serverUrl` key.
- Repository-level `.agents/mcp_config.json` files stay blocked in **Restricted Mode** until you trust the workspace.

### Option D: Optional Local Stdio MCP (Authoring / Exporting)

Only add this on Desktop/CLI/IDE if you need the CLI to `add`, `export`, `create`, `check`, `draft`, `preview`, or `build` icons directly via MCP (requires Node.js and macOS/Linux):

```json
{
  "mcpServers": {
    "generative-icons-cli": {
      "command": "npx",
      "args": ["generative-icons", "mcp"]
    }
  }
}
```

Tools exposed by `generative-icons mcp`: `search`, `add`, `context`, `create`, `check`, `draft`, `preview`, `build`, `export` (`login` and `submit` stay in the terminal).

## 3. REST API v1 Quick Reference (No Sign-In)

Always use `/api/v1/` (unversioned `/api/` paths are deprecated since 6 October 2026 and scheduled for removal on 6 April 2027).

| Request | Purpose |
| :--- | :--- |
| `GET /api/v1/icons?q=<meaning>&category=&limit=` | Ranked search (name, synonyms, typos, natural language) |
| `GET /api/v1/icons?limit=&offset=` | Paginated library listing |
| `GET /api/v1/icons/<id>` | Description, states, styles, motions, file URL, SHA-256, install commands, JS/React/iOS/Android snippets |
| `GET /api/v1/categories` | Categories with icon counts |
| `GET /api/v1/search?q=` | Semantic similarity alone |
| `GET /api/v1/bundle.lottie?icons=bell,check&color=&darkColor=&lightColor=&theme=&style=&weight=&motion=` | Up to 100 icons packed into one `.lottie` file (with CORS headers); `/api/v1/bundle/<name>.lottie` names the file |

Quick check:

```bash
curl 'https://generativeicons.com/api/v1/icons?q=upload+failed&limit=3'
```

## 4. Rate Limits and Quotas

- **Anonymous reads (IP-based):** `120` requests/minute shared across REST API, both MCP servers, and A2A agent.
- **Anonymous registered agent token:** `600` requests/minute (details at `https://generativeicons.com/auth.md`).
- **Rate-limit headers:** Every response includes `RateLimit-Policy`; HTTP `429` includes `Retry-After`.
- **Generating new icons:** `10` icons/day per LottieFiles account (1 active job at a time, `6` generate requests/min, `10` device-connect requests/min per IP).

## 5. Generating New Icons (Optional Auth Flow)

Generating requires a LottieFiles account via RFC 8628 device authorization (`POST /api/v1/connect` -> user approves `verification_uri_complete` -> poll `POST /api/v1/connect/token` for `gic_...` Bearer token lasting 30 days).

- Endpoints: `GET /api/v1/me`, `POST /api/v1/generate` (`{"prompt": "..."}`), `GET /api/v1/jobs/<id>`, `GET /api/v1/me/jobs?cursor=`, `POST /api/v1/connect/revoke`.
- Generated icons take ~1–7 minutes and publish as **public, unreviewed, MIT-licensed community icons**.
- Keep tokens out of Git and project files; store only in environment variables or local auth storage.

## 6. Packages and Minimal Web Usage

| Package | Role |
| :--- | :--- |
| `generative-icons` | CLI wrapper (runs platform binary on macOS/Linux arm64/x64) |
| `@lottiefiles/generative-icons` | Per-icon descriptors, native `.lottie` assets, `catalog.json`, schemas, docs |
| `@lottiefiles/generative-icons-runtime` | Playback, paint, state, reduced-motion, and lifecycle API |
| `@lottiefiles/generative-icons-react` | React / Next.js `AnimatedIcon` component |

Keep all `@lottiefiles/generative-icons*` packages on the same version.

```js
import { createIcon } from '@lottiefiles/generative-icons-runtime';
import icon, { src } from './generative-icons/heart.mjs'; // written by `generative-icons add`

const handle = await createIcon(document.querySelector('canvas'), {
  icon,
  src,
  motion: 'strong',
});
handle.play();
```

## 7. Not Specified / Verify Live

- Exact input/output JSON schemas of MCP tool calls (`search_icons`, `get_icon`, etc.) and `generative-icons mcp` tools — inspect from the connected server before invoking.
- Whether a given Remote Agents environment allows outbound `curl` to `generativeicons.com` depends on network allowlist/permissions; verify live before assuming API reachability.
- Whether future Antigravity Mobile / Remote Agents releases add a Marketplace plugin for Generative Icons or custom remote MCP URLs.
