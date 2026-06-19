# Development Guide — obsidian-wiki-sync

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

## Phase 1 Scope

- Plugin is a read-only mobile mirror of GitHub content.
- Plugin never commits to the remote repo or modifies `wiki/` on GitHub.
- No conflict detection, no manifest file, no bidirectional sync.
- Server always wins — remote content overwrites vault on sync.
- State = single value: `lastSyncedSha` in `data.json`.
- Full pulls preserve local-only files. They do not infer deletions.
- Incremental pulls may trash a local file only when GitHub Compare reports that remote path as removed.

---

## Testing

Stack: Jest + ts-jest, `testEnvironment: jsdom`, `moduleNameMapper: { obsidian: '__mocks__/obsidian.ts' }`.

Keep `__mocks__/obsidian.ts` minimal — add stubs only when a test breaks.

**Test:** `github.ts` (getHeadSha, getTree filtering, getChangedFiles mapping, downloadFile base64 decode via mocked `requestUrl`), `sync.ts` (first pull, truncated fallback, index.md priority, incremental, binary writes, excludedPaths, repoPath prefix strip, vaultSubfolder prefix).

**Do not test:** plugin lifecycle (`onload`/`onunload`), settings tab UI, `TextDecoder`/`TextEncoder` correctness, HTTP errors/rate limits, trigger wiring.

---

## Release

Trigger: push a tag matching `[0-9]+.[0-9]+.[0-9]+`. CI runs `npm ci → build → GitHub Release` with `main.js`, `manifest.json`, `styles.css`. BRAT requires a release to exist before install.

---

## Out of Scope

Do not implement:

- Bidirectional sync or conflict detection
- A manifest file committed back to the repo
- Multi-device symmetric sync
- `.obsidian/` config sync
- ZIP-based first-sync
- Outbox/upload behavior
- Full-pull pruning or strict mirror deletion

Do not take architecture cues from `silvanocerza/github-gitless-sync` beyond its GitHub API call patterns.
