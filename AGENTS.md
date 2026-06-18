# AGENTS.md — obsidian-wiki-sync

TypeScript Obsidian plugin that pulls `wiki/` from `ericberic/jesse-and-eric` into an Obsidian vault. **Phase 1: read-only pull.** Agents (Antigravity, Claude Code, Codex) are primary implementors; humans are read-only consumers on iPhone.

Full spec: [issue #1](https://github.com/ericberic/obsidian-wiki-sync/issues/1)

---

## Git Discipline — Always Use Worktrees

**All code changes must go through a git worktree on a dedicated branch. Never modify the main working tree directly.**

```bash
# Before making any changes:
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

**Toolchain:** Node.js + esbuild (not tsc for output — esbuild bundles). `tsconfig.json` uses `lib: ["ES2021", "DOM"]`. No CommonJS `require()` anywhere.

Before opening a PR: `npm run build && npm test` must both pass with no errors.

---

## Architecture

```
src/
  main.ts       — WikiSyncPlugin, onload, triggers, commands, intervals
  types.ts      — WikiSyncSettings, DEFAULT_SETTINGS, RemoteFile
  github.ts     — GitHubClient: getHeadSha, getTree, getChangedFiles, downloadFile, uploadFile
  sync.ts       — SyncEngine: firstPull, incrementalPull, isExcluded
  outbox.ts     — OutboxManager: watch, queue, flush, push (Phase 2 — stubbed, gated by outboxEnabled)
  settings.ts   — WikiSyncSettingTab
__mocks__/
  obsidian.ts   — Minimal stubs for requestUrl, Platform, Plugin, Vault, Notice, Setting
manifest.json
esbuild.config.mjs
package.json
tsconfig.json
.github/workflows/
  release.yml   — tag push → npm ci → build → GitHub Release + assets
```

---

## Core Constraints

### iOS Compatibility (non-negotiable)

- **All HTTP via `requestUrl` from `'obsidian'`** — never `fetch`. Bypasses iOS WebKit CORS.
- Base64: use `TextDecoder` / `TextEncoder` + `Uint8Array` for UTF-8 safety — plain `atob()`/`btoa()` corrupts non-ASCII characters (emojis, accented letters). Never `Buffer`.
- No `require()`, no Node.js built-ins, no Electron APIs, no native binaries
- `Platform.isMobileApp` for platform-specific paths
- Settings via `loadData()` / `saveData()` — never `localStorage`

### Phase 1 Scope (read-only)

- Plugin never commits to the repo or modifies any file in `wiki/`
- No conflict detection, no manifest file, no bidirectional sync
- State = single value: `lastSyncedSha` stored in `data.json`
- Server always wins — remote content overwrites vault on sync

---

## Settings Schema

```ts
interface WikiSyncSettings {
  repo: string;                     // "ericberic/jesse-and-eric"
  branch: string;                   // "main"
  repoPath: string;                 // "wiki" — strip prefix when writing to vault
  githubPat: string;
  lastSyncedSha: string;            // internal, not shown in UI
  syncOnOpen: boolean;              // default: true
  autoSyncIntervalMinutes: number;  // default: 30, 0 = disabled
  excludedPaths: string[];          // default: ["incoming", "_outbox", "raw"]
  outboxEnabled: boolean;           // default: false (Phase 2)
  outboxVaultPath: string;          // default: "_outbox"
  outboxRepoPath: string;           // default: "incoming"
}
```

---

## Sync Engine

### First pull (no stored SHA)

1. `GET /repos/{repo}/git/trees/{branch}?recursive=1`
2. Filter: `type === "blob"` AND path starts with `{repoPath}/` AND not in `excludedPaths`
3. Strip `{repoPath}/` prefix → vault-relative path; pull `index.md` first
4. Download each via `GET /repos/{repo}/contents/{path}?ref={branch}`, `atob()` decode
5. Handle `truncated: true` by falling back to recursive Contents API listings
6. Store HEAD SHA in `data.json`

### Incremental pull (has stored SHA)

1. Get current HEAD SHA — if unchanged, return early
2. `GET /repos/{repo}/compare/{lastSha}...{currentSha}` → `files[]`
3. **300-file cap:** if `files.length >= 300` the Compare API has truncated the list — fall back to full first-pull logic (tree fetch + download all) rather than syncing an incomplete diff
4. For each file: skip if outside `repoPath/` or in `excludedPaths`, else download (added/modified) or `vault.trash()` (removed)
5. Update `lastSyncedSha`, `saveData()`

### Excluded paths

Default: `["incoming", "_outbox", "raw"]`. Matched on path segments, not bare string prefix — a file is excluded if its vault-relative path equals an entry exactly OR starts with `entry + "/"`. This prevents `"raw"` from matching `"raw-notes.md"`. Files matching are never written or trashed by the plugin.

---

## Testing

**Stack:** Jest + ts-jest, `testEnvironment: jsdom`, `moduleNameMapper: { obsidian: '__mocks__/obsidian.ts' }`.

`__mocks__/obsidian.ts` stubs only what this plugin imports — keep it minimal. Add stubs only when a test breaks.

Key test surface (see issue #1 for full matrix):

- `github.ts`: `getHeadSha`, `getTree` filtering, `getChangedFiles`, `downloadFile` base64 decode — all via mocked `requestUrl`
- `sync.ts`: first pull (normal + truncated fallback + index.md priority), incremental (unchanged SHA early-return, added/modified/removed), `excludedPaths` honored for both write and trash, `repoPath` prefix strip/re-add
- `outbox.ts`: when `outboxEnabled: false`, `flush()` is a no-op and no vault events registered

**Do not test:** plugin lifecycle (`onload`/`onunload`), settings tab UI, `TextDecoder`/`TextEncoder` correctness, HTTP errors/rate limits, trigger wiring.

---

## Release Workflow

Trigger: push tag matching `[0-9]+.[0-9]+.[0-9]+`
Steps: `npm ci` → `npm run build` → create GitHub Release → upload `main.js`, `manifest.json`, `styles.css`

BRAT reads from release assets. A release must exist before BRAT install works on device.

---

## What We Are NOT Building

- Bidirectional sync or conflict detection
- A manifest file committed back to the repo
- Multi-device symmetric sync
- `.obsidian/` config directory sync
- ZIP-based first-sync

Do not take architecture cues from `silvanocerza/github-gitless-sync` beyond its GitHub API call patterns (`client.ts`, blob handling, tree fetching).
