export interface WikiSyncSettings {
  repo: string;                     // "ericberic/jesse-and-eric"
  branch: string;                   // "main"
  repoPath: string;                 // "wiki" — strip prefix when writing to vault
  githubPat: string;
  lastSyncedSha: string;            // internal, not shown in UI
  syncOnOpen: boolean;              // default: true
  autoSyncIntervalMinutes: number;  // default: 0 (disabled)
  excludedPaths: string[];          // default: ["incoming", "_outbox", "raw"]
  pruneOrphanedFiles: boolean;      // default: false
  outboxEnabled: boolean;           // default: false (Phase 2)
  outboxVaultPath: string;          // default: "_outbox"
  outboxRepoPath: string;           // default: "incoming"
  lastSyncTimestamp?: number;        // default: 0
  vaultSubfolder: string;           // default: ""
}

export const DEFAULT_SETTINGS: WikiSyncSettings = {
  repo: "",
  branch: "main",
  repoPath: "",
  githubPat: "",
  lastSyncedSha: "",
  syncOnOpen: true,
  autoSyncIntervalMinutes: 0,
  excludedPaths: ["incoming", "_outbox", "raw"],
  pruneOrphanedFiles: false,
  outboxEnabled: false,
  outboxVaultPath: "_outbox",
  outboxRepoPath: "incoming",
  lastSyncTimestamp: 0,
  vaultSubfolder: ""
};

export interface RemoteFile {
  path: string; // Repo-relative path
  type: "blob" | "tree";
  sha: string;
  size?: number;
}
