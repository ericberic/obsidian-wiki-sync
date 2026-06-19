import { App, TFile, TFolder } from "obsidian";
import { WikiSyncSettings, RemoteFile } from "./types";
import { GitHubClient } from "./github";

export interface SyncStatus {
  sha: string;
  time: string;
  count: number;
}

export class SyncEngine {
  private app: App;
  private settings: WikiSyncSettings;
  private github: GitHubClient;
  private onStatusUpdate?: (status: SyncStatus) => void;
  private folderPromises = new Map<string, Promise<void>>();

  constructor(
    app: App,
    settings: WikiSyncSettings,
    github: GitHubClient,
    onStatusUpdate?: (status: SyncStatus) => void
  ) {
    this.app = app;
    this.settings = settings;
    this.github = github;
    this.onStatusUpdate = onStatusUpdate;
  }

  isExcluded(vaultPath: string): boolean {
    const cleanPath = vaultPath.replace(/\\/g, "/").replace(/^\//, "").replace(/\/$/, "").toLowerCase();
    return this.settings.excludedPaths.some((entry) => {
      const cleanEntry = entry.trim().replace(/\\/g, "/").replace(/^\//, "").replace(/\/$/, "").toLowerCase();
      if (!cleanEntry) return false;
      return cleanPath === cleanEntry || cleanPath.startsWith(cleanEntry + "/");
    });
  }

  private getVaultPath(repoPath: string): string {
    const cleanRepoPath = this.settings.repoPath.trim().replace(/^\//, "").replace(/\/$/, "");
    let pathInVault = repoPath;
    if (cleanRepoPath) {
      const prefix = cleanRepoPath + "/";
      if (repoPath.startsWith(prefix)) {
        pathInVault = repoPath.substring(prefix.length);
      }
    }
    const cleanSubfolder = this.settings.vaultSubfolder.trim().replace(/^\//, "").replace(/\/$/, "");
    if (cleanSubfolder) {
      return cleanSubfolder + "/" + pathInVault;
    }
    return pathInVault;
  }

  private async ensureFolderExists(vaultPath: string): Promise<void> {
    const parts = vaultPath.split("/");
    let currentPath = "";
    for (let i = 0; i < parts.length - 1; i++) {
      currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
      await this.createFolderSingle(currentPath);
    }
  }

  private async createFolderSingle(folderPath: string): Promise<void> {
    let promise = this.folderPromises.get(folderPath);
    if (!promise) {
      promise = (async () => {
        const folder = this.app.vault.getAbstractFileByPath(folderPath);
        if (folder && !(folder instanceof TFolder)) {
          try {
            await this.app.vault.trash(folder, true);
            await this.app.vault.createFolder(folderPath);
          } catch (err) {
            const doubleCheck = this.app.vault.getAbstractFileByPath(folderPath);
            if (!doubleCheck || !(doubleCheck instanceof TFolder)) {
              throw err;
            }
          }
        } else if (!folder) {
          try {
            await this.app.vault.createFolder(folderPath);
          } catch (err) {
            // Ignore error if the folder was created concurrently by another promise
            if (!this.app.vault.getAbstractFileByPath(folderPath)) {
              throw err;
            }
          }
        }
      })();
      this.folderPromises.set(folderPath, promise);
    }
    await promise;
  }

  private async downloadAndWriteFile(vaultPath: string, sha: string): Promise<void> {
    const content = await this.github.downloadFile(sha);
    await this.ensureFolderExists(vaultPath);

    const existingFile = this.app.vault.getAbstractFileByPath(vaultPath);
    if (existingFile) {
      if (existingFile instanceof TFile) {
        await this.app.vault.modifyBinary(existingFile, content);
      } else if (existingFile instanceof TFolder && existingFile.children.length === 0) {
        await this.app.vault.trash(existingFile, true);
        await this.app.vault.createBinary(vaultPath, content);
      } else {
        throw new Error(`Cannot overwrite non-empty folder at "${vaultPath}" with a file.`);
      }
    } else {
      await this.app.vault.createBinary(vaultPath, content);
    }
  }

  private async cleanEmptyParents(vaultPath: string): Promise<void> {
    const parts = vaultPath.split("/");
    for (let i = parts.length - 2; i >= 0; i--) {
      const folderPath = parts.slice(0, i + 1).join("/");
      if (!folderPath) continue;

      const cleanSubfolder = this.settings.vaultSubfolder.trim().replace(/^\//, "").replace(/\/$/, "");
      if (cleanSubfolder && folderPath.toLowerCase() === cleanSubfolder.toLowerCase()) {
        break;
      }

      const folder = this.app.vault.getAbstractFileByPath(folderPath);
      if (folder && folder instanceof TFolder) {
        if (folder.children.length === 0) {
          await this.app.vault.trash(folder, true);
        } else {
          break;
        }
      }
    }
  }

  async sync(): Promise<void> {
    this.folderPromises.clear();
    const headSha = await this.github.getHeadSha();
    if (!this.settings.lastSyncedSha) {
      await this.firstPull(headSha);
    } else {
      await this.incrementalPull(headSha);
    }
  }

  async firstPull(headSha: string): Promise<void> {
    let files: RemoteFile[] = [];
    try {
      const { tree, truncated } = await this.github.getTree(headSha, true);
      if (truncated) {
        files = await this.github.getContentsRecursive(this.settings.repoPath);
      } else {
        files = tree;
      }
    } catch (err) {
      console.warn("Failed to fetch git tree, falling back to recursive contents API:", err);
      // If recursive tree fetch fails, attempt recursive contents fallback
      files = await this.github.getContentsRecursive(this.settings.repoPath);
    }

    // Filter to blobs and check repoPath inclusion
    const cleanRepoPath = this.settings.repoPath.trim().replace(/^\//, "").replace(/\/$/, "");
    const repoPrefix = cleanRepoPath ? cleanRepoPath + "/" : "";

    const filtered = files.filter((item) => {
      if (item.type !== "blob") return false;
      if (repoPrefix && !item.path.startsWith(repoPrefix)) return false;
      const vaultPath = this.getVaultPath(item.path);
      return !this.isExcluded(vaultPath);
    });

    // Prioritize index.md
    const indexFiles: RemoteFile[] = [];
    const otherFiles: RemoteFile[] = [];

    for (const file of filtered) {
      const vaultPath = this.getVaultPath(file.path);
      const filename = vaultPath.split("/").pop() || "";
      if (filename.toLowerCase() === "index.md") {
        indexFiles.push(file);
      } else {
        otherFiles.push(file);
      }
    }

    // Download and modify index.md files sequentially
    for (const file of indexFiles) {
      const vaultPath = this.getVaultPath(file.path);
      await this.downloadAndWriteFile(vaultPath, file.sha);
    }

    // Download other files in parallel (concurrency limit = 5)
    await this.parallelLimit(otherFiles, 5, async (file) => {
      const vaultPath = this.getVaultPath(file.path);
      await this.downloadAndWriteFile(vaultPath, file.sha);
    });

    // Prune orphaned local files
    if (this.settings.pruneOrphanedFiles && filtered.length > 0) {
      const cleanSubfolder = this.settings.vaultSubfolder.trim().replace(/^\//, "").replace(/\/$/, "").toLowerCase();
      if (!cleanSubfolder) {
        console.warn("Wiki Sync: Pruning skipped because no Vault Subfolder is configured.");
      } else {
        const remoteVaultPaths = new Set(filtered.map((f) => this.getVaultPath(f.path).toLowerCase()));
        const localFiles = this.app.vault.getFiles();
        for (const localFile of localFiles) {
          const vaultPath = localFile.path;
          if (this.isExcluded(vaultPath)) {
            continue;
          }
          if (!vaultPath.toLowerCase().startsWith(cleanSubfolder + "/")) {
            continue;
          }
          if (!remoteVaultPaths.has(vaultPath.toLowerCase())) {
            await this.app.vault.trash(localFile, true);
            await this.cleanEmptyParents(vaultPath);
          }
        }
      }
    }

    this.settings.lastSyncedSha = headSha;
    this.updateStatus(headSha, this.getSyncedFilesCount());
  }

  async incrementalPull(headSha: string): Promise<void> {
    if (headSha === this.settings.lastSyncedSha) {
      // SHA matches, early exit
      this.updateStatus(headSha, this.getSyncedFilesCount());
      return;
    }

    let changedFiles;
    try {
      changedFiles = await this.github.getChangedFiles(
        this.settings.lastSyncedSha,
        headSha
      );
    } catch (err) {
      // Fallback to firstPull if incremental sync fails (e.g. force-push/history rewrite)
      await this.firstPull(headSha);
      return;
    }

    // 300-file cap: fallback to first pull if Compare API limits hit
    if (changedFiles.length >= 300) {
      await this.firstPull(headSha);
      return;
    }

    const cleanRepoPath = this.settings.repoPath.trim().replace(/^\//, "").replace(/\/$/, "");
    const repoPrefix = cleanRepoPath ? cleanRepoPath + "/" : "";

    const filteredChanges = changedFiles.filter((change) => {
      if (repoPrefix && !change.path.startsWith(repoPrefix)) {
        return false;
      }
      const vaultPath = this.getVaultPath(change.path);
      return !this.isExcluded(vaultPath);
    });

    const removals = filteredChanges.filter((c) => c.status === "removed");
    const additions = filteredChanges.filter((c) => c.status !== "removed");

    // Run removals first to avoid race conditions with folder cleanups
    await this.parallelLimit(removals, 5, async (change) => {
      const vaultPath = this.getVaultPath(change.path);
      const existingFile = this.app.vault.getAbstractFileByPath(vaultPath);
      if (existingFile && existingFile instanceof TFile) {
        await this.app.vault.trash(existingFile, true);
        await this.cleanEmptyParents(vaultPath);
      }
    });

    // Then run additions and updates
    await this.parallelLimit(additions, 5, async (change) => {
      const vaultPath = this.getVaultPath(change.path);
      await this.downloadAndWriteFile(vaultPath, change.sha);
    });

    this.settings.lastSyncedSha = headSha;
    // Updated count is the total non-excluded files in the vault now
    this.updateStatus(headSha, this.getSyncedFilesCount());
  }

  private getSyncedFilesCount(): number {
    let count = 0;
    const files = this.app.vault.getFiles();
    const cleanSubfolder = this.settings.vaultSubfolder.trim().replace(/^\//, "").replace(/\/$/, "").toLowerCase();
    for (const file of files) {
      const vaultPath = file.path;
      if (this.isExcluded(vaultPath)) {
        continue;
      }
      if (cleanSubfolder && !vaultPath.toLowerCase().startsWith(cleanSubfolder + "/")) {
        continue;
      }
      count++;
    }
    return count;
  }

  private updateStatus(sha: string, count: number): void {
    if (this.onStatusUpdate) {
      const now = new Date();
      const timeStr = now.toTimeString().split(" ")[0]; // "HH:MM:SS"
      this.onStatusUpdate({
        sha: sha.substring(0, 7),
        time: timeStr,
        count,
      });
    }
  }

  private async parallelLimit<T>(
    items: T[],
    limit: number,
    fn: (item: T) => Promise<void>
  ): Promise<void> {
    const queue = [...items];
    let hasError = false;
    let firstError: any = null;
    const workers = Array(Math.min(limit, queue.length)).fill(null).map(async () => {
      while (queue.length > 0 && !hasError) {
        const item = queue.shift();
        if (item !== undefined) {
          try {
            await fn(item);
          } catch (err) {
            hasError = true;
            if (!firstError) {
              firstError = err;
            }
          }
        }
      }
    });
    await Promise.all(workers);
    if (firstError) {
      throw firstError;
    }
  }
}
