# Wiki Sync for Obsidian

A small Obsidian plugin that mirrors a folder from a GitHub repository into your vault. It is **pull-only**: GitHub is the source of truth, and the plugin never commits or pushes anything.

It was built for one use case: keeping a Markdown knowledge base that lives in Git readable on a phone, where running Git is not an option. It talks to the GitHub REST API through Obsidian's `requestUrl`, so it works on iOS and Android as well as desktop.

> **Status:** This was a personal tool and is no longer actively developed. It is shared as-is in case it is useful. Issues and pull requests are welcome, but responses may be slow.

## Features

- Pulls files (Markdown and binary attachments) from a branch of any repository you can read, public or private.
- Optionally syncs only a subdirectory of the repo (for example `wiki/`) and writes it into a dedicated vault folder.
- Incremental sync using the GitHub Compare API, with an automatic fall back to a full pull for large diffs.
- Sync on vault open, on an interval, from the ribbon icon, or with the **Pull now** / **Force full sync** commands.
- Excluded paths, matched on whole path segments (so `raw` does not match `raw-notes.md`).
- Removes files locally when they are deleted upstream, and prunes stale files inside the vault subfolder.

## Installation

The plugin is not in the Obsidian community plugin directory.

**With BRAT (easiest):** install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin, choose *Add beta plugin*, and enter `ericberic/obsidian-wiki-sync`.

**Manually:** download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/ericberic/obsidian-wiki-sync/releases/latest) into `<your vault>/.obsidian/plugins/obsidian-wiki-sync/`, then enable **Wiki Sync** under *Settings → Community plugins*.

## Configuration

| Setting | Description |
|---|---|
| GitHub repository | `owner/repo` to pull from. |
| Branch | Branch to sync. Defaults to `main`. |
| Subdirectory path | Optional folder inside the repo to sync (for example `wiki`). The prefix is stripped when writing to the vault. |
| Vault subfolder | Optional vault folder to write into (for example `Wiki`). Recommended, so synced files are kept apart from your own notes. |
| GitHub personal access token | Needed for private repos, and recommended for public ones to avoid rate limits. |
| Sync on vault open | Run a sync when Obsidian starts. |
| Auto-sync interval | Minutes between background syncs. `0` turns it off. |
| Excluded paths | Comma-separated vault-relative paths to skip. |
| Allow delete at vault root | Only applies when *Vault subfolder* is empty. Lets the plugin delete local-only files at the vault root so it exactly matches GitHub. **Dangerous**: leave it off unless the vault holds nothing but synced content. |

### Creating a token

Use a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) limited to the one repository, with **Contents: Read-only** permission and nothing else.

## Important behaviour

- **Remote always wins.** Any local edit to a synced file is overwritten on the next sync. Treat the synced folder as read-only.
- **Your token is stored in plain text** in `.obsidian/plugins/obsidian-wiki-sync/data.json`, like all Obsidian plugin settings. If you sync or back up your vault somewhere else (iCloud, Obsidian Sync, another Git repo), the token goes with it. Keep it read-only and scoped to a single repository.
- The plugin never writes to GitHub.

## Development

```bash
npm install
npm run dev     # watch build
npm run build   # type-check and production build to main.js
npm test        # Jest
npm run lint    # ESLint
```

To test locally, symlink or copy the repo folder into a vault's `.obsidian/plugins/` directory. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the sync engine works and [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for platform constraints and the release process.

Releases are built by GitHub Actions when a tag such as `1.3.1` is pushed.

## License

[MIT](LICENSE)
