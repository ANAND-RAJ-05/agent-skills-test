---
name: generative-icons-bridge
description: >-
  Connects Generative Icons by LottieFiles (hosted MCP, REST API v1, or CLI) to
  search, evaluate, bundle, and integrate MIT-licensed animated dotLottie and
  SMIL SVG icons with clean mobile/PWA handoffs to repo-prompt-qa. Use when the
  user mentions generativeicons.com, Generative Icons MCP, LottieFiles animated
  icons, dotLottie icon bundles, @lottiefiles/generative-icons-runtime, or wants
  consistent animated icons in web, React, iOS, Android, or PWA apps. Do not
  trigger for general static design inspiration (use pixlpin-design-bridge) or
  pure non-visual logic bugs (use repo-prompt-qa directly).
compatibility: >-
  Hosted Streamable HTTP MCP works on Antigravity Desktop App, CLI, and IDE
  (plus Claude Code, Cursor, and Codex) via https://generativeicons.com/mcp.
  Read-only REST API v1 works without MCP or sign-in.
metadata:
  version: "1.0.0"
  companion-skill: "repo-prompt-qa"
  mobile-width-target: "390px"
---

# Generative Icons Bridge

Search, configure, and integrate **Generative Icons** by LottieFiles (1,161 MIT-licensed animated native vector dotLottie icons on a 32-unit grid) using the hosted MCP server (`https://generativeicons.com/mcp`), the no-auth REST API v1, or the optional `generative-icons` CLI — then hand off clean, offline-safe asset plans to `repo-prompt-qa`.

## When to Use

- Connecting `https://generativeicons.com/mcp` (and optional `https://generativeicons.com/mcp/docs`) in Antigravity Desktop, CLI, or IDE.
- Finding animated icons by meaning (e.g., `"upload failed"`, `"alerts"`) and integrating `.lottie` assets or animated SMIL SVGs into web, React, Next.js, iOS, Android, or PWA projects.
- Stacking `/generative-icons-bridge /repo-prompt-qa` so icon lookup, format choice, and PWA safety checks happen before File Maps and 390px QA.

## Step 1: Route Mode and Verify Grounding

Always separate **Verified Facts**, **Assumptions**, and **Not specified** before proposing icon IDs or code.

Pick one mode based on what is actually available in the session:

- **Mode 1 (Hosted MCP Mode — Desktop / CLI / IDE):** Use when `.agents/mcp_config.json` (or global `~/.gemini/config/mcp_config.json`) connects to `https://generativeicons.com/mcp` (`search_icons`, `get_icon`, `list_categories`, `read_guide`) and `https://generativeicons.com/mcp/docs` (`search_guides`, `read_guide`). Read [generative-icons-setup.md](./references/generative-icons-setup.md) for setup and limits.
- **Mode 2 (No-MCP Fallback — REST API / Web / Remote Agents):** Use on Remote Agents / Mobile (which only load Marketplace plugins and do not mount custom remote MCP URLs) or when MCP is not connected. Query `https://generativeicons.com/api/v1` (no sign-in required for reading), browse `https://generativeicons.com/`, or read `https://generativeicons.com/openapi.json` / `catalog.json`.
- **Mode 3 (Local CLI / Authoring Mode — Desktop / CLI):** Use `npx generative-icons` (macOS/Linux arm64/x64) or the optional local stdio MCP server (`npx generative-icons mcp`) to run `add`, `export`, `create`, `check`, `draft`, `build`, or `preview`.

Strict anti-fabrication rule: **Never invent icon IDs or guess `.lottie` URLs.** Always copy exact IDs and URLs returned by MCP, `/api/v1/icons`, `catalog.json`, or the website.

## Step 2: Search Meaning and Pick the Right Render Format

1. **Search by meaning, not appearance:** Common synonyms are built in (e.g., `"delete"` matches `trash`, `"envelope"` matches `mail`). Check exact icon ID, category, and whether it is **two-state** (stateful reverse play) or continuous/loader.
2. **Choose the smallest suitable target format:**
   - **Web (vanilla JS):** `@lottiefiles/generative-icons-runtime` (`createIcon`) with local `.lottie` + descriptor module (or `bundle.lottie` up to 100 icons).
   - **React / Next.js:** Add `@lottiefiles/generative-icons-react` (keep all `@lottiefiles/generative-icons*` packages on the same version).
   - **iOS / Android:** Copy `.lottie` into app assets and play with `dotlottie-ios` (SwiftUI) or `dotlottie-android` (Compose/Views). Light and Strong animations live inside the file as `<id>` and `<id>-strong`.
   - **Static HTML / Markdown / Email (no player):** Export SMIL animated SVG via `generative-icons export <id> --out <file>.svg`. Triggers `hover`, `click`, `toggle`, and `js` require **inline SVG**; `<img>` plays only `loop` and `load`. Pass a unique `--id-prefix` for each inline copy on a page.
3. **Apply visual tokens cleanly:**
   - **Styles:** `outline` (weight `1`–`3`; native iOS/Android show `1.5`, `2`, `2.5` unless baked via `add --bake-weight <w>`), `solid`, or `duotone`.
   - **Motion:** `light` or `strong` — these are separate authored motions. Never fake `strong` by speeding up `light`.
   - **Colors:** 6-digit hex values; resolve CSS/theme tokens before passing them to the runtime or bundle endpoint.

## Step 3: PWA, Accessibility, and Secret Safety Check

Before handing assets to `repo-prompt-qa`, verify four guardrails:

1. **Local Hosting Over Hotlinking:** Save `.lottie` files, bundle files, or exported `.svg` files inside the repository rather than hotlinking `generativeicons.com` CDN URLs that fail offline or hit CORS/rate limits.
2. **PWA Cache Compatibility:** Confirm every asset added to `sw.js` precache returns local HTTP `200` (avoid cross-origin entries, missing paths, or HTTP `206` responses that break service-worker installation).
3. **Accessibility & Reduced Motion:** Icons are decorative by default — keep accessible labels on the parent button/control. The web runtime respects `prefers-reduced-motion`; on iOS/Android check reduced motion before playing. Prefer the player over inline SMIL SVG inside apps so reduced motion and stateful reverse work properly.
4. **390px Fit & Secret Hygiene:** Keep icon sizes/tap targets comfortable at 390px with no overflow. Never commit LottieFiles tokens (`gic_...`), `GAI_ENGINE_TOKEN`, or auth secrets to Git or app source files.

## Step 4: Missing Icons (Always Ask First)

Only create or generate a new icon when no library icon fits. Before starting:
- List what you searched for and the closest existing library matches.
- Tell the user that generating/building a new icon requires a **LottieFiles sign-in** (10/day quota via website/API device flow, or hosted Creator MCP export via `generative-icons login` for local CLI authoring) and takes about 1–7 minutes on the site.
- Note that icons generated via the website/API are published as **public, unreviewed, MIT-licensed community icons** — inspect them closely before shipping.

## Step 5: 390px Mobile-Compact Handoff to `repo-prompt-qa`

Format outputs cleanly for mobile screens (stacked cards for 4+ fields; 2–3 column tables max):

1. **Truth Audit:** Verified Facts / Assumptions / Not specified.
2. **Icon Plan Card:**
   - **Mode Used:** Hosted MCP / REST API v1 / CLI.
   - **Selected Icons:** Exact IDs, stateful vs gesture, motion (`light`/`strong`), style, weight, 6-digit hex color.
   - **Target Format:** Runtime (`.lottie`) / bundle / inline SMIL SVG / native dotLottie.
   - **Asset Destination:** Exact repo path + `sw.js` precache impact.
3. **Risk Check Table (`Icon ID | Source | Risk`):** 3-column table flagging unreviewed community icons, offline/CORS, reduced motion, or inline SVG ID collisions.
4. **Ready Handoff Block for `/repo-prompt-qa`:** Short Goal + 2–3 concrete Success Checks (including 390px mobile layout verification).

## Gotchas

- **Naming avoids CLI collisions:** This skill is named `generative-icons-bridge` so it never conflicts with the upstream `generative-icons` skill path if you later run `npx generative-icons init`.
- **Skill vs MCP connection:** A `SKILL.md` teaches the agent the workflow, but cannot attach an MCP server itself. On Desktop/CLI/IDE, trust the workspace so `.agents/mcp_config.json` loads (or add `https://generativeicons.com/mcp` via `+ Custom` / `agy mcp add`).
- **Deprecated API path:** Always use `/api/v1/` (unversioned `/api/` paths are deprecated and scheduled for removal on 6 April 2027).
- **Do not hand-edit generated files:** Never manually edit installed `.lottie` assets, descriptors, `.generative-icons/`, or kit copies — change config/source and rerun the CLI command.
