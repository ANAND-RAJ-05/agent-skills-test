# Pixlpin MCP Setup and Antigravity Integration Guide

Load this reference when connecting Pixlpin to Antigravity or running Mode 2 (Live Pixlpin MCP Mode).

## 1. Verified vs Unverified Connection Details

- **Verified site:** `https://pixlpin.com/` (categories: `Apps & Screenshots`, `Sites`, `Ads`, `UI Elements`, `Motion`, `Graphic`).
- **Verified remote MCP endpoint:** `https://pixlpin.com/api/mcp` (remote HTTP MCP with OAuth authentication).
- **Verified free vs paid limits (check live pricing before upgrading):**
  - Free website (`pixlpin.com`): unlimited browsing and search, 200 collections, 20 downloads/day.
  - Free MCP: 2 requests/day (max 20 screens total). Pro plan: $7.88/month billed yearly.
- **Verified Antigravity surface boundary:**
  - Antigravity Mobile (`Settings > Manage plugins` / `Remote plugins`) only supports Marketplace plugins and does not list Pixlpin or a `+ Custom` remote MCP URL form.
  - Custom remote MCP servers (`+ Custom` / `mcp_config.json`) are supported in Antigravity Desktop App, CLI, and IDE.
- **Not specified / Uncertain (never fabricate):**
  - Exact live MCP tool names and parameter schemas returned by `https://pixlpin.com/api/mcp` until inspected after connecting.
  - Whether phone-only Antigravity Remote Agents can auto-load `.agents/mcp_config.json` with OAuth from a GitHub repo remains Uncertain.

## 2. Antigravity Desktop / CLI Setup (For When You Have a PC or Host)

### Option A: Antigravity Desktop App UI

1. Open Antigravity Desktop App.
2. Go to `Plugins > Installed > MCP Servers > Add MCP Server (+) > + Custom`.
3. Set `Server URL` to `https://pixlpin.com/api/mcp`.
4. Click `Authenticate` and finish OAuth sign-in in your browser.

### Option B: `mcp_config.json` Reference Snippet

```json
{
  "mcpServers": {
    "pixlpin": {
      "serverUrl": "[https://pixlpin.com/api/mcp](https://pixlpin.com/api/mcp)"
    }
  }
}
```

Verify whether your current Antigravity CLI/IDE build expects `serverUrl` or `url` before saving, and complete OAuth authentication when prompted.

## 3. Android Phone-Only vs Connected Host Reality Check

| Setup | MCP Support | Best Workflow |
| --- | --- | --- |
| Android phone only | Marketplace plugins only (no custom Pixlpin MCP) | Mode 1 screenshot bridge + `Chrome DevTools` & `Modern Web Guidance` |
| Antigravity Desktop / CLI | Custom remote HTTP (`https://pixlpin.com/api/mcp`) + local `stdio` | Mode 2 live MCP + unzipped skills in `.agents/skills/` |
| Cloud dev shell | Custom remote HTTP + local `stdio` | Mode 2 live MCP + unzipped skills in `.agents/skills/` |

Note on Android `Remote plugins`: add `Chrome DevTools` and `Modern Web Guidance` for web builds and QA. Skip `Gemini API` unless your app code itself calls the Gemini developer API (it does not sync Gemini app chats or saved skills).

## 4. Safe MCP Tool Execution Rules (Protect the 2 req/day Free Quota)

1. **Discover before calling:** Inspect the live tool list returned by `https://pixlpin.com/api/mcp` instead of guessing tool names.
2. **Spend free quota wisely:** On the free MCP tier (2 requests/day, max 20 screens), confirm exact category (`UI Elements`, `Sites`, `Apps & Screenshots`, `Graphic`, `Motion`) and 1 to 2 tight keywords before firing a query so you do not waste a request on vague searches.
3. **Prefer web browsing for exploration:** Use `pixlpin.com` directly for broad browsing and take 1 to 3 screenshots for Mode 1; reserve live MCP calls for final high-signal pulls.
4. **Extract tokens, do not dump raw blobs:** Convert pulled references into a compact Design Token Brief before handing off to `repo-prompt-qa`.
5. **Keep secrets out of repo files:** Store any Pixlpin OAuth tokens or API keys strictly in local client auth storage or environment variables, never in `SKILL.md`, `index.html`, or Git commits.

## 5. Pairing Command Pattern (Gemini and Antigravity)

- **Android phone workflow today (Mode 1):** Browse `pixlpin.com` in Chrome, capture 1 to 3 screenshots, open a fresh Gemini chat, attach screenshots first, and run:
  `/pixlpin-design-bridge /repo-prompt-qa Extract a clean mobile-first color palette, layout spec, and original SVG/UI component plan from these Pixlpin references, then build the verified diff for my repo.`
- **Connected Antigravity workflow later (Mode 2):** Unzip `pixlpin-design-bridge` and `repo-prompt-qa` into `.agents/skills/`, connect `https://pixlpin.com/api/mcp` via `+ Custom` and authenticate, then run design extraction first and File Map plus 390px QA second.
