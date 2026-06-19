import { App, TFile, TFolder } from "obsidian";
import { WikiSyncSettings, RemoteFile } from "./types";
import { GitHubClient, ChangedFile } from "./github";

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
  private cleanExcludedPaths: string[];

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
    this.cleanExcludedPaths = settings.excludedPaths
      .map((entry) => this.cleanPath(entry))
      .filter(Boolean);
  }

  isExcluded(vaultPath: string): boolean {
    const cleanPath = this.cleanPath(vaultPath);
    return this.cleanExcludedPaths.some((cleanEntry) => {
      return cleanPath === cleanEntry || cleanPath.startsWith(cleanEntry + "/");
    });
  }

  async sync(options: { forceFull?: boolean } = {}): Promise<void> {
    const headSha = await this.github.getHeadSha();
    if (options.forceFull || !this.settings.lastSyncedSha) {
      await this.firstPull(headSha);
    } else {
      await this.incrementalPull(headSha);
    }
  }

  async firstPull(headSha: string): Promise<void> {
    const files = await this.getRemoteFiles(headSha);
    const filtered = this.filterRemoteFiles(files);
    const sorted = this.sortIndexFirst(filtered);

    for (const file of sorted) {
      await this.downloadAndWriteFile(this.getVaultPath(file.path), file.sha);
    }

    this.settings.lastSyncedSha = headSha;
    this.updateStatus(headSha, this.getSyncedFilesCount());
  }

  async incrementalPull(headSha: string): Promise<void> {
    if (headSha === this.settings.lastSyncedSha) {
      this.updateStatus(headSha, this.getSyncedFilesCount());
      return;
    }

    let changedFiles: ChangedFile[];
    try {
      changedFiles = await this.github.getChangedFiles(
        this.settings.lastSyncedSha,
        headSha
      );
    } catch (err) {
      await this.firstPull(headSha);
      return;
    }

    if (changedFiles.length >= 300) {
      await this.firstPull(headSha);
      return;
    }

    for (const change of this.filterChangedFiles(changedFiles)) {
      const vaultPath = this.getVaultPath(change.path);
      if (change.status === "removed") {
        await this.trashFileIfPresent(vaultPath);
      } else {
        await this.downloadAndWriteFile(vaultPath, change.sha);
      }
    }

    this.settings.lastSyncedSha = headSha;
    this.updateStatus(headSha, this.getSyncedFilesCount());
  }

  private async getRemoteFiles(headSha: string): Promise<RemoteFile[]> {
    try {
      const { tree, truncated } = await this.github.getTree(headSha, true);
      return truncated
        ? await this.github.getContentsRecursive(this.settings.repoPath)
        : tree;
    } catch (err) {
      console.warn("Failed to fetch git tree, falling back to recursive contents API:", err);
      return this.github.getContentsRecursive(this.settings.repoPath);
    }
  }

  private filterRemoteFiles(files: RemoteFile[]): RemoteFile[] {
    const repoPrefix = this.getRepoPrefix();
    return files.filter((item) => {
      if (item.type !== "blob") return false;
      if (repoPrefix && !item.path.startsWith(repoPrefix)) return false;
      return !this.isExcluded(this.getVaultPath(item.path));
    });
  }

  private filterChangedFiles(changedFiles: ChangedFile[]): ChangedFile[] {
    const repoPrefix = this.getRepoPrefix();
    return changedFiles.filter((change) => {
      if (repoPrefix && !change.path.startsWith(repoPrefix)) return false;
      return !this.isExcluded(this.getVaultPath(change.path));
    });
  }

  private sortIndexFirst(files: RemoteFile[]): RemoteFile[] {
    return [...files].sort((a, b) => {
      const aIndex = this.isIndexFile(a.path) ? 0 : 1;
      const bIndex = this.isIndexFile(b.path) ? 0 : 1;
      return aIndex - bIndex;
    });
  }

  private isIndexFile(repoPath: string): boolean {
    const filename = this.getVaultPath(repoPath).split("/").pop() || "";
    return filename.toLowerCase() === "index.md";
  }

  private getVaultPath(repoPath: string): string {
    const cleanRepoPath = this.cleanRepoPath();
    let pathInVault = repoPath.replace(/\\/g, "/");
    if (cleanRepoPath) {
      const prefix = cleanRepoPath + "/";
      if (pathInVault.startsWith(prefix)) {
        pathInVault = pathInVault.substring(prefix.length);
      }
    }

    const cleanSubfolder = this.cleanVaultSubfolder();
    return cleanSubfolder ? `${cleanSubfolder}/${pathInVault}` : pathInVault;
  }

  private async downloadAndWriteFile(vaultPath: string, sha: string): Promise<void> {
    const content = await this.github.downloadFile(sha);
    await this.ensureFolderExists(vaultPath);

    const existingFile = this.app.vault.getAbstractFileByPath(vaultPath);
    if (existingFile instanceof TFile) {
      await this.app.vault.modifyBinary(existingFile, content);
      return;
    }

    if (existingFile) {
      await this.app.vault.trash(existingFile, true);
    }
    await this.app.vault.createBinary(vaultPath, content);
  }

  private async trashFileIfPresent(vaultPath: string): Promise<void> {
    const existingFile = this.app.vault.getAbstractFileByPath(vaultPath);
    if (existingFile instanceof TFile) {
      await this.app.vault.trash(existingFile, true);
    }
  }

  private async ensureFolderExists(vaultPath: string): Promise<void> {
    const parts = vaultPath.split("/");
    let currentPath = "";
    for (let i = 0; i < parts.length - 1; i++) {
      currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
      const existing = this.app.vault.getAbstractFileByPath(currentPath);
      if (existing instanceof TFolder) continue;
      if (existing) {
        await this.app.vault.trash(existing, true);
      }
      await this.app.vault.createFolder(currentPath);
    }
  }

  private getSyncedFilesCount(): number {
    let count = 0;
    const cleanSubfolder = this.cleanVaultSubfolder().toLowerCase();
    for (const file of this.app.vault.getFiles()) {
      const vaultPath = file.path.replace(/\\/g, "/");
      if (this.isExcluded(vaultPath)) continue;
      if (cleanSubfolder && !this.cleanPath(vaultPath).startsWith(cleanSubfolder + "/")) {
        continue;
      }
      count++;
    }
    return count;
  }

  private updateStatus(sha: string, count: number): void {
    if (!this.onStatusUpdate) return;
    const now = new Date();
    this.onStatusUpdate({
      sha: sha.substring(0, 7),
      time: now.toTimeString().split(" ")[0],
      count,
    });
  }

  private getRepoPrefix(): string {
    const repoPath = this.cleanRepoPath();
    return repoPath ? `${repoPath}/` : "";
  }

  private cleanRepoPath(): string {
    return this.cleanConfiguredPath(this.settings.repoPath);
  }

  private cleanVaultSubfolder(): string {
    return this.cleanConfiguredPath(this.settings.vaultSubfolder);
  }

  private cleanConfiguredPath(path: string): string {
    return path.trim().replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  }

  private cleanPath(path: string): string {
    return this.cleanConfiguredPath(path).toLowerCase();
  }
}
