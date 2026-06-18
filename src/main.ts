import { Plugin, Notice } from "obsidian";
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
  private autoSyncIntervalId: number | null = null;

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

    // Setup auto sync
    this.setupAutoSync();

    // Sync on open (layout ready)
    if (this.settings.syncOnOpen) {
      this.app.workspace.onLayoutReady(() => {
        this.runSync(true);
      });
    }
  }

  onunload(): void {
    if (this.autoSyncIntervalId) {
      window.clearInterval(this.autoSyncIntervalId);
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

  setupAutoSync(): void {
    if (this.autoSyncIntervalId) {
      window.clearInterval(this.autoSyncIntervalId);
      this.autoSyncIntervalId = null;
    }

    const intervalMinutes = this.settings.autoSyncIntervalMinutes;
    if (intervalMinutes > 0) {
      const intervalMs = intervalMinutes * 60 * 1000;
      this.autoSyncIntervalId = window.setInterval(() => {
        this.runSync(true);
      }, intervalMs);
      this.registerInterval(this.autoSyncIntervalId);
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
      if (!isBackground) {
        new Notice("Wiki Sync: Sync complete!");
      }
    } catch (err: any) {
      console.error("Wiki Sync Error:", err);
      this.statusBarItem.setText("Wiki Sync: Sync failed");
      new Notice(`Wiki Sync failed: ${err.message || err}`);
    } finally {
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
