import { App, PluginSettingTab, Setting, Notice } from "obsidian";
import type { WikiSyncPlugin } from "./main";

export class WikiSyncSettingTab extends PluginSettingTab {
  private plugin: WikiSyncPlugin;

  constructor(app: App, plugin: WikiSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Wiki Sync Settings" });

    new Setting(containerEl)
      .setName("GitHub Repository")
      .setDesc("The repository to sync from (e.g. owner/repo)")
      .addText((text) =>
        text
          .setPlaceholder("ericberic/jesse-and-eric")
          .setValue(this.plugin.settings.repo)
          .onChange(async (value) => {
            this.plugin.settings.repo = value;
            this.plugin.debouncedSaveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Branch")
      .setDesc("The repository branch to sync")
      .addText((text) =>
        text
          .setPlaceholder("main")
          .setValue(this.plugin.settings.branch)
          .onChange(async (value) => {
            this.plugin.settings.branch = value;
            this.plugin.debouncedSaveSettings();
          })
      );

     new Setting(containerEl)
      .setName("Subdirectory Path")
      .setDesc("Optional subdirectory inside the repository containing the wiki (e.g., wiki)")
      .addText((text) =>
        text
          .setPlaceholder("wiki")
          .setValue(this.plugin.settings.repoPath)
          .onChange(async (value) => {
            this.plugin.settings.repoPath = value;
            this.plugin.debouncedSaveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Vault Subfolder")
      .setDesc("Optional dedicated folder in the vault to sync files into (e.g., Wiki)")
      .addText((text) =>
        text
          .setPlaceholder("Wiki")
          .setValue(this.plugin.settings.vaultSubfolder)
          .onChange(async (value) => {
            this.plugin.settings.vaultSubfolder = value;
            this.plugin.debouncedSaveSettings();
          })
      );

    new Setting(containerEl)
      .setName("GitHub Personal Access Token (PAT)")
      .setDesc("PAT with Contents: Read access for public/private repos")
      .addText((text) => {
        text.inputEl.type = "password";
        text
          .setPlaceholder("ghp_...")
          .setValue(this.plugin.settings.githubPat)
          .onChange(async (value) => {
            this.plugin.settings.githubPat = value;
            this.plugin.debouncedSaveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Sync on Vault Open")
      .setDesc("Automatically run sync when the vault is opened")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.syncOnOpen)
          .onChange(async (value) => {
            this.plugin.settings.syncOnOpen = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Auto-Sync Interval (minutes)")
      .setDesc("Sync automatically at this interval. Set to 0 to disable.")
      .addText((text) =>
        text
          .setPlaceholder("30")
          .setValue(String(this.plugin.settings.autoSyncIntervalMinutes))
          .onChange(async (value) => {
            const num = parseInt(value, 10);
            this.plugin.settings.autoSyncIntervalMinutes = isNaN(num) ? 0 : Math.max(0, num);
            this.plugin.debouncedSaveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Excluded Paths")
      .setDesc("Comma-separated list of vault-relative path prefixes to ignore (e.g. incoming, _outbox, raw)")
      .addTextArea((text) =>
        text
          .setPlaceholder("incoming, _outbox, raw")
          .setValue(this.plugin.settings.excludedPaths.join(", "))
          .onChange(async (value) => {
            this.plugin.settings.excludedPaths = value
              .split(",")
              .map((s) => s.trim().replace(/\\/g, "/"))
              .filter(Boolean);
            this.plugin.debouncedSaveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Prune Orphaned Files")
      .setDesc("Delete local files in the vault that do not exist in the remote repository. WARNING: This can delete personal notes if they are not in the repository or excluded paths.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.pruneOrphanedFiles)
          .onChange(async (value) => {
            this.plugin.settings.pruneOrphanedFiles = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Reset Sync State")
      .setDesc("Clear the cached last synced commit SHA. The next sync will run a full first pull.")
      .addButton((button) =>
        button
          .setButtonText("Reset Sync State")
          .setWarning()
          .onClick(async () => {
            this.plugin.settings.lastSyncedSha = "";
            await this.plugin.saveSettings();
            new Notice("Sync state reset. Next sync will be a full pull.");
          })
      );

    containerEl.createEl("h3", { text: "Outbox (Phase 2, coming soon)" });

    new Setting(containerEl)
      .setName("Enable Outbox")
      .setDesc("Enable outbox monitoring for uploading notes (disabled in Phase 1)")
      .addToggle((toggle) =>
        toggle
          .setValue(false)
          .setDisabled(true)
      );

    new Setting(containerEl)
      .setName("Outbox Vault Path")
      .setDesc("Vault folder to monitor (disabled in Phase 1)")
      .addText((text) =>
        text
          .setValue(this.plugin.settings.outboxVaultPath)
          .setDisabled(true)
      );

    new Setting(containerEl)
      .setName("Outbox Repository Path")
      .setDesc("Target repository path for outbox uploads (disabled in Phase 1)")
      .addText((text) =>
        text
          .setValue(this.plugin.settings.outboxRepoPath)
          .setDisabled(true)
      );

    const descEl = containerEl.createEl("div");
    descEl.style.marginTop = "15px";
    descEl.style.fontSize = "0.85em";
    descEl.style.color = "var(--text-muted)";
    descEl.style.fontStyle = "italic";
    descEl.setText("Required GitHub PAT permissions: Contents (Read-only)");
  }
}
