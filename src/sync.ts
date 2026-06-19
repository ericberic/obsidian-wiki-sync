import { App, TFile } from "obsidian";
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
    const cleanPath = vaultPath.replace(/^\//, "").replace(/\/$/, "").toLowerCase();
    return this.settings.excludedPaths.some((entry) => {
      const cleanEntry = entry.trim().replace(/^\//, "").replace(/\/$/, "").toLowerCase();
      if (!cleanEntry) return false;
      return cleanPath === cleanEntry || cleanPath.startsWith(cleanEntry + "/");
    });
  }

  private getVaultPath(repoPath: string): string {
    const cleanRepoPath = this.settings.repoPath.trim().replace(/^\//, "").replace(/\/$/, "");
    if (!cleanRepoPath) {
      return repoPath;
    }
    const prefix = cleanRepoPath + "/";
    if (repoPath.startsWith(prefix)) {
      return repoPath.substring(prefix.length);
    }
    return repoPath;
  }

  private async ensureFolderExists(vaultPath: string): Promise<void> {
    const parts = vaultPath.split("/");
    let currentPath = "";
    for (let i = 0; i < parts.length - 1; i++) {
      currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
      const folder = this.app.vault.getAbstractFileByPath(currentPath);
      if (!folder) {
        try {
          await this.app.vault.createFolder(currentPath);
        } catch (err) {
          // Ignore error if the folder was created concurrently by another promise
          if (!this.app.vault.getAbstractFileByPath(currentPath)) {
            throw err;
          }
        }
      }
    }
  }

  async sync(): Promise<void> {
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
      const content = await this.github.downloadFile(file.sha);
      await this.ensureFolderExists(vaultPath);

      const existingFile = this.app.vault.getAbstractFileByPath(vaultPath);
      if (existingFile) {
        if (existingFile instanceof TFile) {
          await this.app.vault.modify(existingFile, content as any);
        } else {
          await this.app.vault.trash(existingFile, true);
          await this.app.vault.create(vaultPath, content as any);
        }
      } else {
        await this.app.vault.create(vaultPath, content as any);
      }
    }

    // Download other files in parallel (concurrency limit = 5)
    await this.parallelLimit(otherFiles, 5, async (file) => {
      const vaultPath = this.getVaultPath(file.path);
      const content = await this.github.downloadFile(file.sha);
      await this.ensureFolderExists(vaultPath);

      const existingFile = this.app.vault.getAbstractFileByPath(vaultPath);
      if (existingFile) {
        if (existingFile instanceof TFile) {
          await this.app.vault.modify(existingFile, content as any);
        } else {
          await this.app.vault.trash(existingFile, true);
          await this.app.vault.create(vaultPath, content as any);
        }
      } else {
        await this.app.vault.create(vaultPath, content as any);
      }
    });

    // Prune orphaned local files
    if (this.settings.pruneOrphanedFiles) {
      const remoteVaultPaths = new Set(filtered.map((f) => this.getVaultPath(f.path).toLowerCase()));
      const localFiles = this.app.vault.getFiles();
      for (const localFile of localFiles) {
        const vaultPath = localFile.path;
        if (this.isExcluded(vaultPath)) {
          continue;
        }
        if (!remoteVaultPaths.has(vaultPath.toLowerCase())) {
          await this.app.vault.trash(localFile, true);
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

    const changedFiles = await this.github.getChangedFiles(
      this.settings.lastSyncedSha,
      headSha
    );

    // 300-file cap: fallback to first pull if Compare API limits hit
    if (changedFiles.length >= 300) {
      await this.firstPull(headSha);
      return;
    }

    const cleanRepoPath = this.settings.repoPath.trim().replace(/^\//, "").replace(/\/$/, "");
    const repoPrefix = cleanRepoPath ? cleanRepoPath + "/" : "";

    for (const change of changedFiles) {
      // Verify scope of changed file
      if (repoPrefix && !change.path.startsWith(repoPrefix)) {
        continue;
      }

      const vaultPath = this.getVaultPath(change.path);
      if (this.isExcluded(vaultPath)) {
        continue;
      }

      if (change.status === "removed") {
        const existingFile = this.app.vault.getAbstractFileByPath(vaultPath);
        if (existingFile && existingFile instanceof TFile) {
          await this.app.vault.trash(existingFile, true);
        }
      } else {
        // added or modified
        const content = await this.github.downloadFile(change.sha);
        await this.ensureFolderExists(vaultPath);

        const existingFile = this.app.vault.getAbstractFileByPath(vaultPath);
        if (existingFile) {
          if (existingFile instanceof TFile) {
            await this.app.vault.modify(existingFile, content as any);
          } else {
            await this.app.vault.trash(existingFile, true);
            await this.app.vault.create(vaultPath, content as any);
          }
        } else {
          await this.app.vault.create(vaultPath, content as any);
        }
      }
    }

    this.settings.lastSyncedSha = headSha;
    // Updated count is the total non-excluded files in the vault now
    this.updateStatus(headSha, this.getSyncedFilesCount());
  }

  private getSyncedFilesCount(): number {
    let count = 0;
    const files = this.app.vault.getFiles();
    for (const file of files) {
      if (!this.isExcluded(file.path)) {
        count++;
      }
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
    const executing = new Set<Promise<void>>();
    for (const item of items) {
      const p = Promise.resolve().then(() => fn(item));
      executing.add(p);
      const clean = () => executing.delete(p);
      p.then(clean, clean);
      if (executing.size >= limit) {
        await Promise.race(executing);
      }
    }
    await Promise.all(executing);
  }
}
