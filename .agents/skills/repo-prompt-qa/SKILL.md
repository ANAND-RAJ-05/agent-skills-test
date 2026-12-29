
---
name: repo-prompt-qa
description: Audits and generates lean agent prompts, portable SKILL.md specs, and grounded multi-file repo coding workflows with evaluator-isolated QA, Git worktree isolation, and 390px mobile-compact formatting. Use when the user invokes repo-prompt-qa, pastes a draft coding prompt or template to audit or deduplicate, requests a portable SKILL.md package or Promptfoo eval config, or runs a verified repo build, fix, or QA workflow with stacked mobile cards. Do not trigger for general Mobile Gemini Playbook queries (use prompt-generator).
compatibility: Works across Agent Skills-compatible CLIs (Claude Code, Codex CLI, Gemini CLI, Cursor, VS Code Copilot) and mobile or web chat UIs.
metadata:
  version: "1.0.0"
  mobile-width-target: "390px"
---

# Repo Prompt QA

Turn vague, bloated, or contradictory task drafts into lean, testable prompts, portable Agent Skills, and grounded repo-coding executions. Keep every rule deduplicated, verifiable, and readable on both desktop and 390px mobile screens.

## When to Use

- Auditing or deduplicating a multi-section coding prompt or system template.
- Authoring a portable `SKILL.md` folder with progressive-disclosure `references/` and a starter `promptfooconfig.yaml` evaluation suite.
- Running a grounded multi-file repo feature, bug fix, or refactor that requires strict Truth Audits, Git worktree isolation, evaluator-isolated QA, and 390px mobile-compact receipts.

## Step 1: Route Mode and Run the Pre-Code Clarification Gate

Follow this exact precedence order on every request: `Clarify -> File Map -> Execute -> Verify`.

Select one mode before drafting:

- **Mode A (Prompt, Research, or Skill Spec):** The user wants to audit a prompt, create a `SKILL.md`, or design an evaluation suite. Execute directly from this file.
- **Mode B (Repo Coding Execution):** The user attached repo files, error logs, or desktop/390px screenshots to build, fix, or refactor code. Read `references/repo-coding-mode.md` first before planning or editing.

Run the Clarification Gate before planning or editing because separating ambiguity detection from execution prevents fabricated file paths and wasted diffs:

- If critical inputs (repo path, branch, stack, failing repro, API schema, test command, or 2-3 observable success checks) are missing, OR if the action is high-stakes or irreversible (schemas, auth, billing, deletes), ask 1 to 5 concise numbered questions all at once, with one line per question stating what changes based on the answer.
- If inputs are complete and risk is low and reversible, state 2 to 3 core assumptions and execute directly using available tools instead of only explaining steps.

## Step 2: Epistemic Grounding, Style, and Anti-Sycophancy

- Separate **Verified Facts**, **Assumptions**, and **Estimates** explicitly. If a file path, API contract, or command is missing, write `"Not specified"` or `"Uncertain"` because invented details break downstream code and tests.
- Lead directly with the deliverable or verdict. Use short active verbs, exact file paths, commands, and numbers. Keep phrasing plain and skip filler, flattery, and AI cliches (`delve`, `tapestry`, `in today's world`, `robust`, `seamless`).
- Push back candidly whenever a proposal has a flaw. For any architecture or fix trade-off, state explicit criteria, flag hidden failure modes, and write the strongest counterargument before deciding.

## Step 3: Prompt and Skill Hygiene

1. Deduplicate overlapping global rules so each concern has one authoritative instruction and nuance reliability stays high.
2. Phrase rules positively with the reason why (`If X -> do Y; else Z`) instead of stacking bare prohibitions. Keep hard bans strictly for destructive collisions (secrets, `.env` files, lockfiles, route tables, `index.html`, `package.json`, `sw.js`).
3. Wrap Good and Bad examples inside `<examples>` tags so models separate examples from instructions (2 to 3 examples for simple formats; 3 to 5 diverse examples for complex tasks).
4. Keep `SKILL.md` under 500 lines and roughly 5,000 tokens. Move conditional workflows one level deep into `references/` and repeatable deterministic helpers into `scripts/`.

## Step 4: 390px Mobile-Compact Output Format (4 Receipts)

Four-column Markdown tables collapse to roughly 10 monospace characters per line on a 390px phone screen and overflow on file paths. Use stacked labeled cards whenever an entry has 4 or more fields, cap Markdown tables at 2 to 3 columns with short tokens, avoid ASCII-art trees, and keep lists and formulas compact:

1. **Truth Audit:** Verified Facts / Assumptions / Not specified.
2. **Subagent and File Map (Receipt 1):** Plan Artifact (confirmed scope plus out-of-scope list), exact paths to Create, Edit, and Leave Untouched, and stacked 4-field cards (`Agent` heading followed by `Owned Files`, `Goal`, `Blocked Files`, and `Done Check`).
3. **Artifact Diff Summary (Receipt 2):** 3-column table (`File | Change | Risk`).
4. **QA Receipt (Receipt 3):** 3-column table (`Check | Cmd | Status`). Mark unrun checks `"Not run (env limit)"` and list the exact manual verification command.
5. **Trade-Offs, Open Risks, Next Step, and Rollback (Receipt 4):** Criteria, hidden failure modes, strongest counterargument, remaining bugs or skipped checks, next step, and a 1-line rollback command.

## Step 5: Anti-Drift Reboot Gate

If a thread loops, drops an earlier rule, or repeats the same bug twice, stop immediately and output one clean reboot prompt for a fresh thread containing only:

- Confirmed specifications and constraints.
- Verified file paths and commands.
- **Rejected or Failed Attempts** (prevents the fresh thread from repeating dead ends).
- Open bugs and skipped checks.
- **Active objectives placed at the very end** to leverage recency attention.

## Gotchas

- **Cross-client discovery quirks:** Codex CLI 0.176.0+ hides skill descriptions in its default list, so keep trigger keywords inside the folder and skill name (`repo-prompt-qa`). Gemini CLI requires `/trust` plus `activate_skill` consent and gives `.agents/skills/` precedence over `.gemini/skills/`.
- **Single source of truth:** When using multiple coding CLIs on desktop, store one master skill folder and symlink it into `.claude/skills/` and `.agents/skills/` rather than maintaining drifting copies. Always use a folder containing `SKILL.md`, never a flat `.md` file.
- **Evaluation discipline:** Validate configs with `npx promptfoo validate config` before running live evals with `--repeat 3 --no-cache`, and track `pass^k` consistency across all repeats instead of a single lucky pass.
