export interface WikiSyncSettings {
  repo: string;                     // "ericberic/jesse-and-eric"
  branch: string;                   // "main"
  repoPath: string;                 // "wiki" - strip prefix when writing to vault
  vaultSubfolder: string;           // optional dedicated vault folder for mirrored files
  githubPat: string;
  lastSyncedSha: string;            // internal, not shown in UI
  syncOnOpen: boolean;              // default: true
  autoSyncIntervalMinutes: number;  // default: 0 (disabled)
  excludedPaths: string[];          // default: ["incoming", "_outbox", "raw"]
  lastSyncTimestamp?: number;       // default: 0
  allowDeleteAtVaultRoot: boolean;  // allow deleting root-level files and folders when vaultSubfolder is empty
}

export const DEFAULT_SETTINGS: WikiSyncSettings = {
  repo: "",
  branch: "main",
  repoPath: "",
  vaultSubfolder: "",
  githubPat: "",
  lastSyncedSha: "",
  syncOnOpen: true,
  autoSyncIntervalMinutes: 0,
  excludedPaths: ["incoming", "_outbox", "raw"],
  lastSyncTimestamp: 0,
  allowDeleteAtVaultRoot: false
};

export interface RemoteFile {
  path: string; // Repo-relative path
  type: "blob" | "tree";
  sha: string;
  size?: number;
}
