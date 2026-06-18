# AGENTS.md — obsidian-wiki-sync

TypeScript Obsidian plugin that pulls `wiki/` from `ericberic/jesse-and-eric` into an Obsidian vault. **Phase 1: read-only pull.** Agents are primary implementors; humans are read-only consumers on iPhone.

Full spec: [issue #1](https://github.com/ericberic/obsidian-wiki-sync/issues/1) · Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

---

## Git Discipline — Always Use Worktrees

**All code changes must go through a git worktree on a dedicated branch. Never modify the main working tree directly.**

```bash
git worktree add .claude/worktrees/<name> -b <branch-name>
# Work, commit, and push from that worktree, then open a PR.
```

Direct commits to `main` are forbidden regardless of how small the change.

---

## Build & Test

| Command | What it does |
|---|---|
| `npm run build` | Compile TypeScript via esbuild → `main.js` |
| `npm run dev` | Watch mode build |
| `npm test` | Run Jest test suite |
| `npm run lint` | ESLint check |

**Toolchain:** Node.js + esbuild (not tsc). `tsconfig.json` uses `lib: ["ES2021", "DOM"]`. No CommonJS `require()` anywhere.

Before opening a PR: `npm run build && npm test` must both pass.

---

## iOS Constraints (non-negotiable)

- **All HTTP via `requestUrl` from `'obsidian'`** — never `fetch`. Bypasses iOS WebKit CORS.
- Base64: use `TextDecoder` / `TextEncoder` + `Uint8Array` for UTF-8 safety. Never `atob()`/`btoa()` on arbitrary content; never `Buffer`.
- No `require()`, no Node.js built-ins, no Electron APIs, no native binaries.
- Settings via `loadData()` / `saveData()` — never `localStorage`.

---

## Phase 1 Scope (hard constraints)

- Plugin never commits to the repo or writes to `wiki/` on GitHub.
- No conflict detection, no manifest file, no bidirectional sync.
- Server always wins — remote content overwrites vault on sync.
- State = single value: `lastSyncedSha` in `data.json`.

---

## Testing

Stack: Jest + ts-jest, `testEnvironment: jsdom`, `moduleNameMapper: { obsidian: '__mocks__/obsidian.ts' }`.

Keep `__mocks__/obsidian.ts` minimal — add stubs only when a test breaks.

**Test:** `github.ts` (getHeadSha, getTree filtering, downloadFile base64 decode), `sync.ts` (first pull, truncated fallback, index.md priority, incremental, excludedPaths, repoPath prefix strip), `outbox.ts` (flush is no-op when outboxEnabled: false).

**Do not test:** plugin lifecycle, settings tab UI, TextDecoder/TextEncoder correctness, HTTP errors/rate limits, trigger wiring.

---

## Release

Trigger: push a tag matching `[0-9]+.[0-9]+.[0-9]+`. CI runs `npm ci → build → GitHub Release` with `main.js`, `manifest.json`, `styles.css`. BRAT requires a release to exist before install.

---

## What We Are NOT Building

- Bidirectional sync or conflict detection
- A manifest file committed back to the repo
- Multi-device symmetric sync
- `.obsidian/` config sync
- ZIP-based first-sync

Do not take architecture cues from `silvanocerza/github-gitless-sync` beyond its GitHub API call patterns.
