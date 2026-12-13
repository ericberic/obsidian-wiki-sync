import { Plugin, Notice, debounce } from "obsidian";
import { WikiSyncSettings, DEFAULT_SETTINGS } from "./types";
import { GitHubClient } from "./github";
import { SyncEngine, SyncStatus } from "./sync";
import { WikiSyncSettingTab } from "./settings";

export default class WikiSyncPlugin extends Plugin {
  settings!: WikiSyncSettings;
  syncEngine!: SyncEngine;
  private isSyncing = false;
  private statusBarItem!: HTMLElement;


  debouncedSaveSettings = debounce(async () => {
    await this.saveSettings();
  }, 1000);

  async onload(): Promise<void> {
    await this.loadSettings();

    // Initialize status bar
    this.statusBarItem = this.addStatusBarItem();
    this.updateStatusBarText({
      sha: this.settings.lastSyncedSha ? this.settings.lastSyncedSha.substring(0, 7) : "none",
      time: "never",
      count: 0,
    });

    this.initializeComponents();

    // Register ribbon icon
    this.addRibbonIcon("sync", "Wiki Sync: Pull now", () => {
      this.runSync();
    });

    // Register commands
    this.addCommand({
      id: "pull-now",
      name: "Pull now",
      callback: () => {
        this.runSync();
      },
    });

    this.addCommand({
      id: "force-full-sync",
      name: "Force full sync",
      callback: () => {
        this.runSync(false, true);
      },
    });

    // Register settings tab
    this.addSettingTab(new WikiSyncSettingTab(this.app, this));

    // Setup auto sync check (every minute)
    this.registerInterval(window.setInterval(() => {
      this.checkAutoSync();
    }, 60000));

    // Sync on open (layout ready)
    if (this.settings.syncOnOpen) {
      this.app.workspace.onLayoutReady(() => {
        this.runSync(true);
      });
    }
  }

  private initializeComponents(): void {
    const githubClient = new GitHubClient(
      this.settings.repo,
      this.settings.branch,
      this.settings.githubPat
    );

    this.syncEngine = new SyncEngine(
      this.app,
      this.settings,
      githubClient,
      (status) => this.updateStatusBarText(status)
    );
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.initializeComponents(); // Re-initialize with updated settings
  }

  checkAutoSync(): void {
    if (this.isSyncing) return;
    const intervalMinutes = this.settings.autoSyncIntervalMinutes;
    if (intervalMinutes > 0) {
      const now = Date.now();
      if (!this.settings.lastSyncTimestamp) {
        this.settings.lastSyncTimestamp = now;
        this.saveData(this.settings);
        return;
      }
      const lastSync = this.settings.lastSyncTimestamp;
      if (now - lastSync >= intervalMinutes * 60 * 1000) {
        this.runSync(true);
      }
    }
  }

  async runSync(isBackground = false, forceFull = false): Promise<void> {
    if (this.isSyncing) {
      if (!isBackground) {
        new Notice("Wiki Sync is already running.");
      }
      return;
    }

    if (!this.settings.repo) {
      if (!isBackground) {
        new Notice("Wiki Sync: Please configure GitHub repository in settings.");
      }
      return;
    }

    this.isSyncing = true;
    this.statusBarItem.setText("Wiki Sync: Syncing...");

    if (!isBackground) {
      new Notice("Wiki Sync: Pulling from GitHub...");
    }

    try {
      const result = await this.syncEngine.sync({ forceFull });
      this.settings.lastSyncTimestamp = Date.now();
      const hasChanges = result.added > 0 || result.modified > 0 || result.removed > 0;
      if (!isBackground && !hasChanges) {
        new Notice("Wiki Sync: Up to date (no changes).");
      }
      if (hasChanges) {
        new Notice(
          `Wiki Sync: Sync complete!\nAdded: ${result.added} | Modified: ${result.modified} | Deleted: ${result.removed}`
        );
      }
    } catch (err: any) {
      console.error("Wiki Sync Error:", err);
      this.statusBarItem.setText("Wiki Sync: Sync failed");
      if (!isBackground) {
        new Notice("Wiki Sync failed: " + (err.message || err));
      }
    } finally {
      await this.saveData(this.settings);
      this.isSyncing = false;
    }
  }

  private updateStatusBarText(status: SyncStatus): void {
    this.statusBarItem.setText(
      `Wiki Sync: ${status.sha} | ${status.time} | ${status.count} files`
    );
  }
}
export { WikiSyncPlugin };
