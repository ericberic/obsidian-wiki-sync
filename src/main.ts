import { Plugin, Notice, debounce } from "obsidian";
import { WikiSyncSettings, DEFAULT_SETTINGS } from "./types";
import { GitHubClient } from "./github";
import { SyncEngine, SyncStatus } from "./sync";
import { OutboxManager } from "./outbox";
import { WikiSyncSettingTab } from "./settings";

export default class WikiSyncPlugin extends Plugin {
  settings!: WikiSyncSettings;
  syncEngine!: SyncEngine;
  outboxManager!: OutboxManager;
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

  onunload(): void {
    if (this.outboxManager) {
      this.outboxManager.destroy();
    }
  }

  private initializeComponents(): void {
    if (this.outboxManager) {
      this.outboxManager.destroy();
    }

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

    this.outboxManager = new OutboxManager(this.app, this.settings);
    this.outboxManager.watch();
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

  async runSync(isBackground = false): Promise<void> {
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
      await this.syncEngine.sync();
      this.settings.lastSyncTimestamp = Date.now();
      if (!isBackground) {
        new Notice("Wiki Sync: Sync complete!");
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
