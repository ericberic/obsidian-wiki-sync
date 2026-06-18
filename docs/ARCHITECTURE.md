# Architecture — obsidian-wiki-sync

## Source Layout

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
2. Filter: `type === "blob"` AND path starts with `{repoPath}/`
3. Strip `{repoPath}/` prefix → vault-relative path
4. Skip files whose vault-relative path is in `excludedPaths`; pull `index.md` first among remaining
5. Download each via `GET /repos/{repo}/contents/{path}?ref={branch}`, decode base64
6. Handle `truncated: true` by falling back to recursive Contents API listings
7. Store HEAD SHA in `data.json`

### Incremental pull (has stored SHA)

1. Get current HEAD SHA — if unchanged, return early
2. `GET /repos/{repo}/compare/{lastSha}...{currentSha}` → `files[]`
3. **300-file cap:** if `files.length >= 300` the Compare API truncated the list — fall back to full first-pull logic rather than syncing an incomplete diff
4. For each file: skip if outside `repoPath/`; strip `{repoPath}/` prefix → vault-relative path; skip if in `excludedPaths`; else download (added/modified) or `vault.trash()` (removed)
5. Update `lastSyncedSha`, `saveData()`

### Excluded paths

Default: `["incoming", "_outbox", "raw"]`. Matched on path segments, not bare string prefix — a file is excluded if its vault-relative path equals an entry exactly OR starts with `entry + "/"`. This prevents `"raw"` from matching `"raw-notes.md"`.
