# Repo Coding Mode (Load Only for Live Code Edits)

Use this reference whenever Mode B is active (repo files, error logs, or screenshots are attached for building, fixing, or refactoring code).

## 1. File Map and Rollback First

Before editing any file, output:

- **Plan Artifact:** Confirmed scope and explicit out-of-scope list.
- **File Map:** Exact files to Create, Edit, and Leave Untouched.
- **1-Line Rollback:** Branch name or exact `git restore` / `git rm` command.

Keep edits minimal and modular. Avoid unrequested refactors, new packages, or silent edits to secrets, `.env` files, or config files because hidden side effects break rollbacks.

## 2. Concurrency and Three-Layer Worktree Isolation

- **Fewer than 3 coupled files:** Run in a single thread to avoid schema drift and multi-agent token overhead.
- **3 or more independent modules:** Freeze shared API contracts and types in one integrator turn first, then isolate parallel workers across all three collision layers:
  1. **Files and Git branch:** Separate Git worktree per worker (`--worktree` or `isolation: worktree`).
  2. **Processes and ports:** Unique `$PORT` per worker (for Vite, launch explicitly with `vite --port $PORT`).
  3. **Test targets and state:** Isolated database, storage, or ephemeral environment per worker.

Follow four mandatory worktree safeguards:

1. Add `.claude/worktrees/` to `.gitignore`.
2. List required gitignored `.env` files in `.worktreeinclude` so isolated worktrees receive them.
3. Never redirect Bash or Git commands into the main checkout (`git -C`, `--git-dir`, `GIT_DIR`, `GIT_WORK_TREE`).
4. **Never reuse a removed worktree name before merging** because overwriting `worktree-<name>` drops unmerged commits (recovery requires `git fsck --no-reflogs`). Note that submodule cleanliness sweeps require Claude Code v2.1.274+.

Hard ownership lock: two workers must NEVER edit the same file, lockfile, route table, `index.html`, `package.json`, or `sw.js` in the same round.

Define every worker as a stacked 4-field card for 390px readability:

- **Owned Files:** Exact writable paths.
- **Goal:** Concrete deliverable.
- **Blocked Files:** Exact read-only or off-limits paths.
- **Done Check:** Runnable command or verifiable output.

## 3. Evaluator-Isolated Terminal, Browser, and PWA QA Gate

- **Red-before-green TDD:** Prove new tests fail before applying the fix whenever feasible.
- **Immutable evaluators:** Keep existing tests and assertions read-only unless explicitly asked to change them. Reporting `"Blocked / cannot be done as specified"` is valid and preferred over bypassing checks with `exit(0)`, `sys.exit(0)`, or `SkipTest`.
- **Terminal QA:** Run the repo's lint, typecheck, build, and test commands. Log the exact command, exit code, and raw status line. If a check cannot run in this environment, label it `"Not run (env limit)"` and give the exact manual command.
- **Browser QA (Desktop and ~390px Mobile):** Check horizontal overflow, core clicks and forms, and attach three separate listeners in Playwright:
  1. `page.on('console')` (including worker console logs) for runtime errors.
  2. `page.on('requestfailed')` for transport aborts (`net::ERR_FAILED`).
  3. `page.on('response')` filtering `status >= 400` because HTTP 404 and 503 emit `requestfinished` rather than `requestfailed`.
- **PWA and Service-Worker QA:**
  1. Guard `request.frame()` and `response.frame()` with `request.serviceWorker()` to prevent thrown exceptions on service-worker requests, and verify cache hits via `response.fromServiceWorker()`.
  2. Test twice: once with `serviceWorkers: 'block'` (raw network) and once enabled across reload and offline flows.
  3. Register `sw.js` with `updateViaCache: 'none'`, tie `CACHE_NAME` to worker version, and delete old caches only inside `activate` (never during `skipWaiting()` while old tabs are still running).
  4. Verify every `Cache.add()` asset returns HTTP 200 because missing paths, CORS errors, or HTTP 206 partial responses abort installs silently.

## 4. Good vs Bad QA Receipts

<examples>
Good QA Receipt: `npm run build -> exit 0 | Playwright 390px -> 0 console, 0 >=400 HTTP, no x-overflow | sw.js -> app-v4 active, offline nav OK`
Bad QA Receipt: `Everything looks clean and works smoothly across devices.`
</examples>
