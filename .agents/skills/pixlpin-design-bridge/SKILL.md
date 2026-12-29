---
name: pixlpin-design-bridge
description: Bridges Pixlpin design inspiration and MCP resources into clean UI components, SVGs, illustrations, color palettes, and layout specs that hand off directly to repo-prompt-qa in Gemini and Antigravity. Use when the user mentions pixlpin, Pixlpin MCP, design inspiration, UI reference extraction, color palettes, SVGs, icons, illustrations, Figma layout specs, or wants to turn web/app design references into mobile-ready code with repo-prompt-qa. Do not trigger for pure backend, logic, or non-visual bug fixes (use repo-prompt-qa directly) or general Gemini tips (use prompt-generator).
compatibility: Works in Gemini mobile/web chats (screenshot mode) and MCP-capable hosts such as Antigravity Desktop/CLI, Claude Code, Codex CLI, and Cursor via https://pixlpin.com/api/mcp.
metadata:
  version: "1.1.0"
  companion-skill: "repo-prompt-qa"
  mobile-width-target: "390px"
---

# Pixlpin Design Bridge

Convert Pixlpin design references (via live Pixlpin MCP at `https://pixlpin.com/api/mcp` on connected hosts, or via free `pixlpin.com` screenshots on Android phone) into structured, copyright-safe Design Token Briefs and asset plans that plug directly into `repo-prompt-qa` for grounded web and art builds.

## When to Use

- Connecting or configuring Pixlpin's remote MCP server (`https://pixlpin.com/api/mcp`) in Antigravity Desktop, CLI, or another MCP host without guessing tool names or auth steps.
- Turning Pixlpin references (`Apps & Screenshots`, `Sites`, `Ads`, `UI Elements`, `Motion`, `Graphic`) into reusable UI components, SVGs, icons, color palettes, illustrations, or layout specs.
- Stacking `/pixlpin-design-bridge /repo-prompt-qa` so design extraction happens first and safe multi-file coding plus 390px QA happens second.

## Step 1: Route Mode and Verify Grounding

Always separate **Verified Facts**, **Assumptions**, and **Not specified** before proposing assets or code.

Select one mode based on what is actually available in the session:

- **Mode 1 (Phone / Screenshot Bridge - Best for Android Phone):** Use when the user is on Android phone only (where Antigravity `Remote plugins` only shows Marketplace plugins) or when conserving Pixlpin's 2 req/day free MCP limit. Work strictly from attached `pixlpin.com` screenshots, downloads, or pasted specs.
- **Mode 2 (Live Pixlpin MCP Mode - Connected Host):** Use when Antigravity Desktop, CLI, IDE, or another MCP host is authenticated with `https://pixlpin.com/api/mcp`. Read `references/pixlpin-mcp-setup.md` first.

Strict anti-fabrication rule: `https://pixlpin.com/api/mcp` is the verified remote endpoint, but exact live MCP tool names and parameter schemas remain `"Not specified"` until inspected from the connected server. Never guess tool names or fabricate credentials.

## Step 2: Map Request Types to Real Capabilities

Pixlpin is a design reference library (`Apps & Screenshots`, `Sites`, `Ads`, `UI Elements`, `Motion`, `Graphic`). Never promise raw downloadable files unless the verified MCP tool response explicitly returns them. Handle each requested asset type cleanly:

- **UI Components:** Extract structure, states (default, hover, active, disabled), spacing, and breakpoints from the reference, then author clean semantic HTML/CSS/React code.
- **SVGs and Icons:** Author clean, original inline SVGs or lightweight icon sets matching the reference stroke weight and geometry rather than scraping third-party brand logos.
- **Illustrations and Photos:** Treat Pixlpin visuals as style, lighting, and composition inspiration. Generate original art via an image tool or clean CSS/SVG artwork instead of hotlinking third-party images.
- **Color Palettes:** Extract exact HEX tokens (surface, card, primary accent, border, text primary, text muted) and verify readable contrast for mobile screens.
- **Figma Layouts:** Output a structured frame-by-frame spec (grid columns, padding, font scale, auto-layout stack rules) for both desktop and 390px mobile; state `"Not specified"` if no live Figma file export exists.

## Step 3: Asset, Copyright, and PWA Safety Check

Before handing assets to `repo-prompt-qa`, check four guardrails because unvetted assets break mobile layouts and offline PWAs:

1. **Originality and Brand Safety:** Never copy proprietary logos, trademarks, or exact screenshots from reference brands (such as Duolingo, Airbnb, Tinder, or Spotify). Translate layout grammar and visual rhythm into original styling.
2. **390px Mobile Fit:** Confirm typography scales cleanly, touch targets stay comfortable, and no fixed-width container causes horizontal overflow at 390px.
3. **Local Hosting Over Hotlinking:** Save final SVGs and compressed WebP/PNG assets inside the project repo rather than hotlinking external CDN URLs that fail offline or trigger CORS errors.
4. **PWA Cache Compatibility:** Confirm every asset added to `sw.js` precache returns HTTP 200 locally (avoid missing paths, cross-origin assets, or HTTP 206 partial responses that silently abort service-worker installs).

## Step 4: 390px Mobile-Compact Handoff to `repo-prompt-qa`

Output compact sections with stacked cards for 4+ fields and 2 to 3 column tables max (no 4-column tables or ASCII diagrams):

1. **Truth Audit:** Verified Facts / Assumptions / Not specified.
2. **Design Token Brief (Stacked Card):**
   - **Reference Category:** Exact Pixlpin category or screenshot source.
   - **Palette (HEX):** Background, surface, primary, accent, text tokens.
   - **Typography & Spacing:** Font stack, scale, radius, and padding tokens.
   - **Asset Build Plan:** Original UI components, SVGs, art, and layout frames to create.
3. **Asset & PWA Risk Check (`Asset | Source | Risk`):** 3-column table flagging CORS, size, contrast, or license risks.
4. **Ready Handoff Block for `/repo-prompt-qa`:** Provide a crisp 1-paragraph Goal + concrete 2 to 3 Success Checks so `repo-prompt-qa` can immediately build the File Map, implement minimal diffs, and run desktop plus 390px QA.

## Gotchas

- **Skill vs MCP connection:** A `SKILL.md` file teaches an agent how to use MCP tools, but it cannot connect to an MCP server by itself. Add `https://pixlpin.com/api/mcp` via Antigravity Desktop/CLI `+ Custom` or `mcp_config.json`.
- **Android phone-only limit:** Antigravity Mobile `Remote plugins` only exposes Marketplace plugins and does not support custom Pixlpin MCP setup. Use Mode 1 (`pixlpin.com` screenshots in Chrome) until a desktop or CLI host is available.
- **Free MCP quota trap:** Pixlpin's free MCP allows only 2 requests/day (20 screens max), whereas browsing `pixlpin.com` on the web is unlimited with 20 downloads/day. Explore on the web first before spending live MCP queries.
- **Stack cleanly with `repo-prompt-qa`:** Keep design research and token extraction inside `pixlpin-design-bridge`, and leave File Maps, Git worktrees, code diffs, and QA receipts to `repo-prompt-qa`.
