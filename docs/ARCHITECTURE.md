# Architecture — obsidian-wiki-sync

## Source Layout

```
src/
  main.ts       — WikiSyncPlugin, onload, triggers, commands, intervals
  types.ts      — WikiSyncSettings, DEFAULT_SETTINGS, RemoteFile
  github.ts     — GitHubClient: getHeadSha, getTree, getChangedFiles, downloadFile
  sync.ts       — SyncEngine: firstPull, incrementalPull, isExcluded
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
  vaultSubfolder: string;           // optional vault folder to mirror into
  githubPat: string;
  lastSyncedSha: string;            // internal, not shown in UI
  syncOnOpen: boolean;              // default: true
  autoSyncIntervalMinutes: number;  // default: 0, disabled
  excludedPaths: string[];          // default: ["incoming", "_outbox", "raw"]
  lastSyncTimestamp?: number;       // auto-sync scheduling
}
```

---

## Sync Engine

Phase 1 is a read-only GitHub mirror for mobile Obsidian. GitHub is authoritative for files it maps into the vault. The plugin does not track local edits, commit to GitHub, push files, maintain a manifest, or try to behave like Git.

Manual "Pull now" always runs a full remote overwrite pass. This repairs local edits or deleted content even when the GitHub HEAD SHA has not changed. Background/open sync may use the stored SHA to skip work when the remote has not changed.

### First pull (no stored SHA)

1. `GET /repos/{repo}/git/trees/{branch}?recursive=1`
2. Filter: `type === "blob"` AND path starts with `{repoPath}/`
3. Strip `{repoPath}/` prefix → vault-relative path
4. Skip files whose vault-relative path is in `excludedPaths`; pull `index.md` first among remaining
5. Download each via `GET /repos/{repo}/git/blobs/{sha}`, decode base64 to `ArrayBuffer`, and write with `createBinary` / `modifyBinary`
6. Handle `truncated: true` by falling back to recursive Contents API listings
7. Store HEAD SHA in `data.json`
8. Preserve local-only files; full pulls do not infer deletions

### Incremental pull (has stored SHA)

1. Get current HEAD SHA — if unchanged and this is not a forced manual pull, return early
2. `GET /repos/{repo}/compare/{lastSha}...{currentSha}` → `files[]`
3. **300-file cap:** if `files.length >= 300` the Compare API truncated the list — fall back to full first-pull logic rather than syncing an incomplete diff
4. For each file: skip if outside `repoPath/`; strip `{repoPath}/` prefix → vault-relative path; apply `vaultSubfolder` if configured; skip if in `excludedPaths`; else download (added/modified) or `vault.trash()` (removed files only)
5. Update `lastSyncedSha`, `saveData()`

### Excluded paths

Default: `["incoming", "_outbox", "raw"]`. Matched on path segments, not bare string prefix — a file is excluded if its vault-relative path equals an entry exactly OR starts with `entry + "/"`. This prevents `"raw"` from matching `"raw-notes.md"`.

### Local-only files

Local-only files are preserved by default and there is no strict mirror mode in Phase 1. A full pull after Compare API fallback may leave stale local files behind. This is an intentional safety trade-off for the mobile read-only use case.
