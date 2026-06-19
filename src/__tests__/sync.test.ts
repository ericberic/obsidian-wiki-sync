import { App, TFile } from "obsidian";
import { SyncEngine } from "../sync";
import { WikiSyncSettings } from "../types";
import { GitHubClient } from "../github";

jest.mock("../github");

describe("SyncEngine", () => {
  let mockApp: any;
  let mockVault: any;
  let settings: WikiSyncSettings;
  let mockGithub: jest.Mocked<GitHubClient>;
  let engine: SyncEngine;
  let mockOnStatusUpdate: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();

    mockVault = {
      create: jest.fn().mockImplementation(async (path: string, data: any) => {
        const index = mockVault.create.mock.calls.length - 1;
        if (data && typeof data !== "string") {
          mockVault.create.mock.calls[index][1] = new TextDecoder().decode(data);
        }
      }),
      modify: jest.fn().mockImplementation(async (file: any, data: any) => {
        const index = mockVault.modify.mock.calls.length - 1;
        if (data && typeof data !== "string") {
          mockVault.modify.mock.calls[index][1] = new TextDecoder().decode(data);
        }
      }),
      createBinary: jest.fn().mockImplementation(async (path: string, data: any) => {
        return mockVault.create(path, data);
      }),
      modifyBinary: jest.fn().mockImplementation(async (file: any, data: any) => {
        return mockVault.modify(file, data);
      }),
      trash: jest.fn().mockResolvedValue(undefined),
      getAbstractFileByPath: jest.fn().mockReturnValue(null),
      createFolder: jest.fn().mockResolvedValue(undefined),
      getFiles: jest.fn().mockReturnValue([]),
    };

    mockApp = {
      vault: mockVault,
    };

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
    };

    mockGithub = new GitHubClient("", "", "") as jest.Mocked<GitHubClient>;
    mockOnStatusUpdate = jest.fn();

    engine = new SyncEngine(
      mockApp as unknown as App,
      settings,
      mockGithub,
      mockOnStatusUpdate
    );
  });

  describe("isExcluded", () => {
    test("excludes exact path match", () => {
      expect(engine.isExcluded("incoming")).toBe(true);
      expect(engine.isExcluded("raw")).toBe(true);
    });

    test("excludes nested path match", () => {
      expect(engine.isExcluded("incoming/note.md")).toBe(true);
      expect(engine.isExcluded("raw/nested/note.md")).toBe(true);
    });

    test("excludes paths case-insensitively", () => {
      expect(engine.isExcluded("Incoming")).toBe(true);
      expect(engine.isExcluded("RAW/nested.md")).toBe(true);
    });

    test("does not exclude partial segment matches", () => {
      expect(engine.isExcluded("incoming-notes.md")).toBe(false);
      expect(engine.isExcluded("raw-file.md")).toBe(false);
    });

    test("handles leading and trailing slashes", () => {
      expect(engine.isExcluded("/incoming/")).toBe(true);
      expect(engine.isExcluded("/raw/nested")).toBe(true);
    });
  });

  describe("First Pull", () => {
    test("performs first pull successfully with repoPath stripping and index.md priority", async () => {
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/resources/image.png", type: "blob", sha: "sha-img" },
          { path: "wiki/index.md", type: "blob", sha: "sha-idx" },
          { path: "wiki/notes/page1.md", type: "blob", sha: "sha-p1" },
        ],
      });
      mockGithub.downloadFile.mockImplementation(async (sha: string) => {
        const toAb = (str: string) => new TextEncoder().encode(str).buffer;
        if (sha === "sha-idx") return toAb("Index Content");
        if (sha === "sha-p1") return toAb("Page 1 Content");
        if (sha === "sha-img") return toAb("Image Binary");
        return toAb("");
      });

      const mockImgFile = Object.create(TFile.prototype);
      mockImgFile.path = "resources/image.png";
      const mockIdxFile = Object.create(TFile.prototype);
      mockIdxFile.path = "index.md";
      const mockP1File = Object.create(TFile.prototype);
      mockP1File.path = "notes/page1.md";
      mockVault.getFiles.mockReturnValue([mockImgFile, mockIdxFile, mockP1File]);

      await engine.sync();

      // Check folder creation calls
      expect(mockVault.createFolder).toHaveBeenCalledWith("resources");
      expect(mockVault.createFolder).toHaveBeenCalledWith("notes");

      // Check index.md pulled first before page1.md or resources
      const createCalls = mockVault.create.mock.calls;
      expect(createCalls).toHaveLength(3);
      expect(createCalls[0][0]).toBe("index.md"); // Priority check!
      expect(createCalls[0][1]).toBe("Index Content");

      // Settings updated
      expect(settings.lastSyncedSha).toBe("head-sha-123");
      expect(mockOnStatusUpdate).toHaveBeenCalledWith({
        sha: "head-sh",
        time: expect.any(String),
        count: 3,
      });
    });

    test("falls back to Contents API when tree is truncated", async () => {
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: true,
        tree: [],
      });
      mockGithub.getContentsRecursive.mockResolvedValue([
        { path: "wiki/index.md", type: "blob", sha: "sha-idx" },
      ]);
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Index Content").buffer);

      await engine.sync();

      expect(mockGithub.getContentsRecursive).toHaveBeenCalledWith("wiki");
      expect(mockVault.create).toHaveBeenCalledWith("index.md", "Index Content");
    });

    test("prunes orphaned local files in full pull when pruneOrphanedFiles is enabled", async () => {
      settings.pruneOrphanedFiles = true;
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/index.md", type: "blob", sha: "sha-idx" },
        ],
      });
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Index Content").buffer);

      const mockIndexFile = Object.create(TFile.prototype);
      mockIndexFile.path = "Index.md";

      const mockOrphanedFile = Object.create(TFile.prototype);
      mockOrphanedFile.path = "orphaned.md";

      const mockExcludedFile = Object.create(TFile.prototype);
      mockExcludedFile.path = "incoming/raw-notes.md";

      mockVault.getFiles.mockReturnValue([
        mockIndexFile,
        mockOrphanedFile,
        mockExcludedFile,
      ]);

      await engine.firstPull("head-sha-123");

      expect(mockVault.trash).toHaveBeenCalledWith(mockOrphanedFile, true);
      expect(mockVault.trash).not.toHaveBeenCalledWith(mockIndexFile, true);
      expect(mockVault.trash).not.toHaveBeenCalledWith(mockExcludedFile, true);
    });

    test("skips pruning orphaned local files in full pull when pruneOrphanedFiles is disabled", async () => {
      settings.pruneOrphanedFiles = false;
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/index.md", type: "blob", sha: "sha-idx" },
        ],
      });
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Index Content").buffer);

      const mockIndexFile = Object.create(TFile.prototype);
      mockIndexFile.path = "Index.md";

      const mockOrphanedFile = Object.create(TFile.prototype);
      mockOrphanedFile.path = "orphaned.md";

      mockVault.getFiles.mockReturnValue([
        mockIndexFile,
        mockOrphanedFile,
      ]);

      await engine.firstPull("head-sha-123");

      expect(mockVault.trash).not.toHaveBeenCalled();
    });
  });

  describe("Incremental Pull", () => {
    beforeEach(() => {
      settings.lastSyncedSha = "old-sha";
    });

    test("skips sync if SHA is unchanged", async () => {
      mockGithub.getHeadSha.mockResolvedValue("old-sha");
      mockVault.getFiles.mockReturnValue([]);

      await engine.sync();

      expect(mockGithub.getChangedFiles).not.toHaveBeenCalled();
      expect(mockOnStatusUpdate).toHaveBeenCalledWith({
        sha: "old-sha",
        time: expect.any(String),
        count: 0,
      });
    });

    test("syncs added, modified, and deleted files", async () => {
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockResolvedValue([
        { path: "wiki/added.md", status: "added", sha: "sha-add" },
        { path: "wiki/modified.md", status: "modified", sha: "sha-mod" },
        { path: "wiki/removed.md", status: "removed", sha: "" },
      ]);
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("File Content").buffer);

      // Mock modified.md existing, others not
      const mockFileObj = Object.create(TFile.prototype);
      mockFileObj.path = "modified.md";

      const mockRemovedObj = Object.create(TFile.prototype);
      mockRemovedObj.path = "removed.md";

      mockVault.getAbstractFileByPath.mockImplementation((path: string) => {
        if (path === "modified.md") return mockFileObj;
        if (path === "removed.md") return mockRemovedObj;
        return null;
      });

      await engine.sync();

      expect(mockVault.create).toHaveBeenCalledWith("added.md", "File Content");
      expect(mockVault.modify).toHaveBeenCalledWith(mockFileObj, "File Content");
      expect(mockVault.trash).toHaveBeenCalledWith(mockRemovedObj, true);
    });

    test("triggers first pull fallback if changed files list is >= 300", async () => {
      mockGithub.getHeadSha.mockResolvedValue("new-sha");

      // Generate 300 dummy changes
      const changes = Array.from({ length: 300 }, (_, i) => ({
        path: `wiki/file${i}.md`,
        status: "added" as const,
        sha: `sha-${i}`,
      }));
      mockGithub.getChangedFiles.mockResolvedValue(changes);

      // Setup first pull mock returns
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/index.md", type: "blob", sha: "sha-idx" }],
      });
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Index Content").buffer);

      await engine.sync();

      expect(mockGithub.getTree).toHaveBeenCalledWith("new-sha", true);
      expect(mockVault.create).toHaveBeenCalledWith("index.md", "Index Content");
    });

    test("replaces folder with file if there is a type mismatch in incremental pull", async () => {
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockResolvedValue([
        { path: "wiki/page.md", status: "modified", sha: "sha-page" },
      ]);
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Page Content").buffer);

      const mockFolderObj = { path: "page.md" }; // Not an instance of TFile
      mockVault.getAbstractFileByPath.mockReturnValue(mockFolderObj);

      await engine.sync();

      expect(mockVault.trash).toHaveBeenCalledWith(mockFolderObj, true);
      expect(mockVault.create).toHaveBeenCalledWith("page.md", "Page Content");
    });

    test("falls back to full pull if getChangedFiles fails (history rewrite)", async () => {
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockRejectedValue(new Error("Commit not found"));

      // Setup first pull mock returns
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/index.md", type: "blob", sha: "sha-idx" }],
      });
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Index Content").buffer);

      await engine.sync();

      expect(mockGithub.getTree).toHaveBeenCalledWith("new-sha", true);
      expect(mockVault.create).toHaveBeenCalledWith("index.md", "Index Content");
    });
  });

  test("ensureFolderExists trashes a conflicting file and creates folder", async () => {
    // Set up a mock file existing at "notes" instead of a folder
    const mockFileObj = Object.create(TFile.prototype);
    mockFileObj.path = "notes";
    mockVault.getAbstractFileByPath.mockImplementation((path: string) => {
      if (path === "notes") return mockFileObj;
      return null;
    });

    await (engine as any).ensureFolderExists("notes/page.md");

    expect(mockVault.trash).toHaveBeenCalledWith(mockFileObj, true);
    expect(mockVault.createFolder).toHaveBeenCalledWith("notes");
  });
});
