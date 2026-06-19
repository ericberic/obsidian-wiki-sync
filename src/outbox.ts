import { App } from "obsidian";
import { WikiSyncSettings } from "./types";

export class OutboxManager {
  private app: App;
  private settings: WikiSyncSettings;

  constructor(app: App, settings: WikiSyncSettings) {
    this.app = app;
    this.settings = settings;
  }

  watch(): void {
    // Stubbed: No action for Phase 1
  }

  queue(): void {
    // Stubbed: No action for Phase 1
  }

  flush(): void {
    // Stubbed: No action for Phase 1
  }

  destroy(): void {
    // Stubbed: No action for Phase 1
  }
}
