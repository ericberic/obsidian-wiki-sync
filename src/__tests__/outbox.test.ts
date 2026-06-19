import { App } from "obsidian";
import { OutboxManager } from "../outbox";
import { WikiSyncSettings } from "../types";

describe("OutboxManager Stub", () => {
  let mockApp: any;
  let settings: WikiSyncSettings;
  let manager: OutboxManager;

  beforeEach(() => {
    mockApp = {};
    settings = {
      repo: "ericberic/jesse-and-eric",
      branch: "main",
      repoPath: "wiki",
      githubPat: "secret",
      lastSyncedSha: "",
      syncOnOpen: true,
      autoSyncIntervalMinutes: 30,
      excludedPaths: ["incoming", "_outbox", "raw"],
      pruneOrphanedFiles: false,
      outboxEnabled: false,
      outboxVaultPath: "_outbox",
      outboxRepoPath: "incoming",
      vaultSubfolder: "",
    };
    manager = new OutboxManager(mockApp as unknown as App, settings);
  });

  test("watch is a no-op", () => {
    expect(() => manager.watch()).not.toThrow();
  });

  test("queue is a no-op", () => {
    expect(() => manager.queue()).not.toThrow();
  });

  test("flush is a no-op", () => {
    expect(() => manager.flush()).not.toThrow();
  });
});
