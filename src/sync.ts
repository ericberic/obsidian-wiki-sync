import { App, TFile, TFolder } from "obsidian";
import { WikiSyncSettings, RemoteFile } from "./types";
import { GitHubClient, ChangedFile } from "./github";

export interface SyncStatus {
  sha: string;
  time: string;
  count: number;
}

export interface SyncResult {
  added: number;
  modified: number;
  removed: number;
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

  async sync(options: { forceFull?: boolean } = {}): Promise<SyncResult> {
    const headSha = await this.github.getHeadSha();
    if (options.forceFull || !this.settings.lastSyncedSha) {
      return this.firstPull(headSha);
    } else {
      return this.incrementalPull(headSha);
    }
  }

  async firstPull(headSha: string): Promise<SyncResult> {
    const files = await this.getRemoteFiles(headSha);
    const filtered = this.filterRemoteFiles(files);
    const sorted = this.sortIndexFirst(filtered);

    let added = 0;
    let modified = 0;
    for (const file of sorted) {
      const isAdded = await this.downloadAndWriteFile(this.getVaultPath(file.path), file.sha);
      if (isAdded) added++;
      else modified++;
    }

    const removed = await this.pruneStaleFiles(filtered);
    await this.cleanEmptyFolders(this.cleanVaultSubfolder());

    this.settings.lastSyncedSha = headSha;
    this.updateStatus(headSha, this.getSyncedFilesCount());

    return { added, modified, removed };
  }

  async incrementalPull(headSha: string): Promise<SyncResult> {
    if (headSha === this.settings.lastSyncedSha) {
      this.updateStatus(headSha, this.getSyncedFilesCount());
      return { added: 0, modified: 0, removed: 0 };
    }

    let changedFiles: ChangedFile[];
    try {
      changedFiles = await this.github.getChangedFiles(
        this.settings.lastSyncedSha,
        headSha
      );
    } catch (err) {
      return this.firstPull(headSha);
    }

    if (changedFiles.length >= 300) {
      return this.firstPull(headSha);
    }

    let added = 0;
    let modified = 0;
    let removed = 0;

    for (const change of this.filterChangedFiles(changedFiles)) {
      const vaultPath = this.getVaultPath(change.path);
      if (change.status === "removed") {
        const wasTrashed = await this.trashFileIfPresent(vaultPath);
        if (wasTrashed) {
          removed++;
        }
      } else {
        const isAdded = await this.downloadAndWriteFile(vaultPath, change.sha);
        if (isAdded) {
          added++;
        } else {
          modified++;
        }
      }
    }

    await this.cleanEmptyFolders(this.cleanVaultSubfolder());

    this.settings.lastSyncedSha = headSha;
    this.updateStatus(headSha, this.getSyncedFilesCount());

    return { added, modified, removed };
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
      const vaultPath = this.getVaultPath(item.path);
      const parts = vaultPath.split("/");
      if (parts.some((part) => part.startsWith("."))) return false;
      return !this.isExcluded(vaultPath);
    });
  }

  private filterChangedFiles(changedFiles: ChangedFile[]): ChangedFile[] {
    const repoPrefix = this.getRepoPrefix();
    return changedFiles.filter((change) => {
      if (repoPrefix && !change.path.startsWith(repoPrefix)) return false;
      const vaultPath = this.getVaultPath(change.path);
      const parts = vaultPath.split("/");
      if (parts.some((part) => part.startsWith("."))) return false;
      return !this.isExcluded(vaultPath);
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

  private async downloadAndWriteFile(vaultPath: string, sha: string): Promise<boolean> {
    const content = await this.github.downloadFile(sha);
    await this.ensureFolderExists(vaultPath);

    const existingFile = this.app.vault.getAbstractFileByPath(vaultPath);
    if (existingFile instanceof TFile) {
      await this.app.vault.modifyBinary(existingFile, content);
      return false;
    }

    if (existingFile) {
      await this.app.vault.trash(existingFile, true);
    }

    try {
      await this.app.vault.createBinary(vaultPath, content);
    } catch (err) {
      if (await this.app.vault.adapter.exists(vaultPath)) {
        await this.app.vault.adapter.remove(vaultPath);
        await this.app.vault.createBinary(vaultPath, content);
      } else {
        throw err;
      }
    }
    return true;
  }

  private async trashFileIfPresent(vaultPath: string): Promise<boolean> {
    const existingFile = this.app.vault.getAbstractFileByPath(vaultPath);
    if (existingFile instanceof TFile) {
      await this.app.vault.trash(existingFile, true);
      return true;
    }
    return false;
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
      try {
        await this.app.vault.createFolder(currentPath);
      } catch (err) {
        if (!(await this.app.vault.adapter.exists(currentPath))) {
          throw err;
        }
      }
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

  private async pruneStaleFiles(remoteFiles: RemoteFile[]): Promise<number> {
    const cleanSubfolder = this.cleanVaultSubfolder();
    if (!cleanSubfolder && !this.settings.allowDeleteAtVaultRoot) {
      return 0;
    }

    const cleanSubfolderLower = cleanSubfolder.toLowerCase();
    const remotePaths = new Set(
      remoteFiles.map((file) => this.getVaultPath(file.path).toLowerCase())
    );

    let deletedCount = 0;
    for (const file of this.app.vault.getFiles()) {
      const vaultPath = file.path.replace(/\\/g, "/");
      const vaultPathLower = vaultPath.toLowerCase();

      // Check if file is inside the vault subfolder
      if (cleanSubfolderLower && !vaultPathLower.startsWith(cleanSubfolderLower + "/")) {
        continue;
      }

      // Skip excluded files
      if (this.isExcluded(vaultPath)) {
        continue;
      }

      // If the file is not in the remote file set, delete it
      if (!remotePaths.has(vaultPathLower)) {
        await this.app.vault.trash(file, true);
        deletedCount++;
      }
    }
    return deletedCount;
  }

  private async cleanEmptyFolders(folderPath: string, subfolderRoot?: string): Promise<boolean> {
    const root = subfolderRoot ?? this.cleanVaultSubfolder();

    // Guard against scanning the root vault if not configured and not permitted
    if (folderPath === "" && !this.settings.allowDeleteAtVaultRoot) {
      return false;
    }

    const folder = folderPath === ""
      ? this.app.vault.getRoot()
      : this.app.vault.getAbstractFileByPath(folderPath);

    if (!(folder instanceof TFolder)) {
      return false;
    }

    let hasContent = false;
    const children = [...folder.children];

    for (const child of children) {
      if (child instanceof TFolder) {
        if (this.isExcluded(child.path)) {
          hasContent = true;
          continue;
        }
        const childDeleted = await this.cleanEmptyFolders(child.path, root);
        if (!childDeleted) {
          hasContent = true;
        }
      } else {
        hasContent = true;
      }
    }

    if (!hasContent && folderPath !== "" && folderPath.toLowerCase() !== root.toLowerCase()) {
      await this.app.vault.trash(folder, true);
      return true;
    }

    return false;
  }
}
