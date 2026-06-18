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

## Engineering Principles

- **YAGNI:** implement only what the current issue requires — no speculative features.
- **DRY:** extract shared logic into a helper; never copy-paste a block.
- **Single responsibility:** each module/class owns one concern; program to interfaces, not implementations.
- **TDD:** write or update tests before or alongside implementation, never after.
- **Test layers:** unit-test pure logic in `github.ts`, `sync.ts`, and `outbox.ts`; integration-test the full pull flow against a mocked `requestUrl` layer.
- **Data model first:** define or update `types.ts` interfaces before writing implementation code.
- **PRs only:** all changes land via a PR from a worktree branch — no direct commits to `main`.
- **`gh` CLI:** use `gh` for all GitHub operations (PRs, issues, releases).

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
