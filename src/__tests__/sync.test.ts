import { App, TFile, TFolder } from "obsidian";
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

  const isArrayBuffer = (data: any) =>
    data instanceof ArrayBuffer ||
    Object.prototype.toString.call(data) === "[object ArrayBuffer]";

  const anyArrayBuffer = {
    asymmetricMatch: (actual: any) => isArrayBuffer(actual),
    toString: () => "ArrayBuffer",
  };

  beforeEach(() => {
    jest.clearAllMocks();

    mockVault = {
      create: jest.fn().mockImplementation(async (path: string, data: any) => {
        if (typeof data !== "string") {
          throw new Error(`vault.create: data must be a string, got ${typeof data}`);
        }
        const file = Object.create(TFile.prototype);
        file.path = path;
        return file;
      }),
      modify: jest.fn().mockImplementation(async (file: any, data: any) => {
        if (typeof data !== "string") {
          throw new Error(`vault.modify: data must be a string, got ${typeof data}`);
        }
        return;
      }),
      createBinary: jest.fn().mockImplementation(async (path: string, data: any) => {
        if (!isArrayBuffer(data)) {
          throw new Error(`vault.createBinary: data must be an ArrayBuffer, got ${typeof data}`);
        }
        const file = Object.create(TFile.prototype);
        file.path = path;
        return file;
      }),
      modifyBinary: jest.fn().mockImplementation(async (file: any, data: any) => {
        if (!isArrayBuffer(data)) {
          throw new Error(`vault.modifyBinary: data must be an ArrayBuffer, got ${typeof data}`);
        }
        return;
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
      vaultSubfolder: "",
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

  afterEach(() => {
    // Assert create/modify are not called
    expect(mockVault.create).not.toHaveBeenCalled();
    expect(mockVault.modify).not.toHaveBeenCalled();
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

    test("handles backslashes as forward slashes", () => {
      expect(engine.isExcluded("incoming\\nested\\note.md")).toBe(true);
      expect(engine.isExcluded("raw\\note.md")).toBe(true);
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
      const createBinaryCalls = mockVault.createBinary.mock.calls;
      expect(createBinaryCalls).toHaveLength(3);
      expect(createBinaryCalls[0][0]).toBe("index.md"); // Priority check!
      expect(new TextDecoder().decode(createBinaryCalls[0][1])).toBe("Index Content");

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
      expect(mockVault.createBinary).toHaveBeenCalledWith("index.md", anyArrayBuffer);
      const idxCall = mockVault.createBinary.mock.calls.find((c: any) => c[0] === "index.md");
      expect(new TextDecoder().decode(idxCall[1])).toBe("Index Content");
    });

    test("prunes orphaned local files in full pull when pruneOrphanedFiles is enabled", async () => {
      settings.pruneOrphanedFiles = true;
      settings.vaultSubfolder = "Wiki";
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/index.md", type: "blob", sha: "sha-idx" },
        ],
      });
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Index Content").buffer);

      const mockIndexFile = Object.create(TFile.prototype);
      mockIndexFile.path = "Wiki/index.md";

      const mockOrphanedFile = Object.create(TFile.prototype);
      mockOrphanedFile.path = "Wiki/orphaned.md";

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

    test("skips pruning when pruneOrphanedFiles is enabled but no vaultSubfolder is configured", async () => {
      settings.pruneOrphanedFiles = true;
      settings.vaultSubfolder = "";
      const warnSpy = jest.spyOn(console, "warn").mockImplementation();
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/index.md", type: "blob", sha: "sha-idx" },
        ],
      });
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Index Content").buffer);

      const mockOrphanedFile = Object.create(TFile.prototype);
      mockOrphanedFile.path = "orphaned.md";
      mockVault.getFiles.mockReturnValue([mockOrphanedFile]);

      await engine.firstPull("head-sha-123");

      expect(mockVault.trash).not.toHaveBeenCalledWith(mockOrphanedFile, true);
      expect(warnSpy).toHaveBeenCalledWith("Wiki Sync: Pruning skipped because no Vault Subfolder is configured.");
      warnSpy.mockRestore();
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

    test("binary bytes are preserved exactly, not UTF-8 decoded", async () => {
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/binary.bin", type: "blob", sha: "sha-bin" },
        ],
      });
      const binaryData = new Uint8Array([0xFF, 0xFE, 0x00, 0x01, 0x80, 0x81]);
      mockGithub.downloadFile.mockResolvedValue(binaryData.buffer);

      await engine.sync();

      expect(mockVault.createBinary).toHaveBeenCalledWith("binary.bin", anyArrayBuffer);
      const call = mockVault.createBinary.mock.calls.find((c: any) => c[0] === "binary.bin");
      const writtenBytes = new Uint8Array(call[1]);
      expect(writtenBytes).toEqual(binaryData);
    });

    test("empty GitHub blob content writes a zero-byte ArrayBuffer", async () => {
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/empty.md", type: "blob", sha: "sha-empty" },
        ],
      });
      mockGithub.downloadFile.mockResolvedValue(new ArrayBuffer(0));

      await engine.sync();

      expect(mockVault.createBinary).toHaveBeenCalledWith("empty.md", anyArrayBuffer);
      const call = mockVault.createBinary.mock.calls.find((c: any) => c[0] === "empty.md");
      expect(call[1].byteLength).toBe(0);
    });

    test("repoPath filtering skips files outside the configured repoPath", async () => {
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/inside.md", type: "blob", sha: "sha-inside" },
          { path: "outside.md", type: "blob", sha: "sha-outside" },
          { path: "other-wiki/other.md", type: "blob", sha: "sha-other" },
        ],
      });
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Content").buffer);

      await engine.sync();

      expect(mockVault.createBinary).toHaveBeenCalledWith("inside.md", anyArrayBuffer);
      expect(mockVault.createBinary).not.toHaveBeenCalledWith("outside.md", anyArrayBuffer);
      expect(mockVault.createBinary).not.toHaveBeenCalledWith("other-wiki/other.md", anyArrayBuffer);
    });

    test("safety guard: skips pruning when no remote files are found to prevent vault wipe", async () => {
      settings.pruneOrphanedFiles = true;
      settings.vaultSubfolder = "Wiki";
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [], // Empty remote tree
      });

      const mockLocalFile = Object.create(TFile.prototype);
      mockLocalFile.path = "Wiki/local.md";
      mockVault.getFiles.mockReturnValue([mockLocalFile]);

      await engine.sync();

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

      expect(mockVault.createBinary).toHaveBeenCalledWith("added.md", anyArrayBuffer);
      expect(mockVault.modifyBinary).toHaveBeenCalledWith(mockFileObj, anyArrayBuffer);
      expect(mockVault.trash).toHaveBeenCalledWith(mockRemovedObj, true);

      const addCall = mockVault.createBinary.mock.calls.find((c: any) => c[0] === "added.md");
      expect(new TextDecoder().decode(addCall[1])).toBe("File Content");

      const modCall = mockVault.modifyBinary.mock.calls.find((c: any) => c[0] === mockFileObj);
      expect(new TextDecoder().decode(modCall[1])).toBe("File Content");
    });

    test("incremental remote deletion trashes the mapped local file", async () => {
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockResolvedValue([
        { path: "wiki/removed.md", status: "removed", sha: "" },
      ]);

      const mockRemovedFile = Object.create(TFile.prototype);
      mockRemovedFile.path = "removed.md";
      mockVault.getAbstractFileByPath.mockImplementation((path: string) => {
        if (path === "removed.md") return mockRemovedFile;
        return null;
      });

      await engine.sync();

      expect(mockVault.trash).toHaveBeenCalledWith(mockRemovedFile, true);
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
      expect(mockVault.createBinary).toHaveBeenCalledWith("index.md", anyArrayBuffer);
      const idxCall = mockVault.createBinary.mock.calls.find((c: any) => c[0] === "index.md");
      expect(new TextDecoder().decode(idxCall[1])).toBe("Index Content");
    });

    test(">=300 compare files falls back to full pull without pruning by default", async () => {
      mockGithub.getHeadSha.mockResolvedValue("new-sha");

      const changes = Array.from({ length: 300 }, (_, i) => ({
        path: `wiki/file${i}.md`,
        status: "added" as const,
        sha: `sha-${i}`,
      }));
      mockGithub.getChangedFiles.mockResolvedValue(changes);

      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/index.md", type: "blob", sha: "sha-idx" }],
      });
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Index Content").buffer);

      const mockLocalOnlyFile = Object.create(TFile.prototype);
      mockLocalOnlyFile.path = "local-only.md";
      mockVault.getFiles.mockReturnValue([mockLocalOnlyFile]);

      await engine.sync();

      expect(mockGithub.getTree).toHaveBeenCalledWith("new-sha", true);
      expect(mockVault.createBinary).toHaveBeenCalledWith("index.md", anyArrayBuffer);
      expect(mockVault.trash).not.toHaveBeenCalled();
    });

    test("replaces folder with file if there is a type mismatch in incremental pull", async () => {
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockResolvedValue([
        { path: "wiki/page.md", status: "modified", sha: "sha-page" },
      ]);
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Page Content").buffer);

      const mockFolderObj = Object.create(TFolder.prototype);
      mockFolderObj.path = "page.md";
      mockVault.getAbstractFileByPath.mockReturnValue(mockFolderObj);

      await engine.sync();

      expect(mockVault.trash).toHaveBeenCalledWith(mockFolderObj, true);
      expect(mockVault.createBinary).toHaveBeenCalledWith("page.md", anyArrayBuffer);
      const pageCall = mockVault.createBinary.mock.calls.find((c: any) => c[0] === "page.md");
      expect(new TextDecoder().decode(pageCall[1])).toBe("Page Content");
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
      expect(mockVault.createBinary).toHaveBeenCalledWith("index.md", anyArrayBuffer);
      const idxCall = mockVault.createBinary.mock.calls.find((c: any) => c[0] === "index.md");
      expect(new TextDecoder().decode(idxCall[1])).toBe("Index Content");
    });

    test("compare failure falls back to full pull without pruning by default", async () => {
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockRejectedValue(new Error("Commit not found"));

      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/index.md", type: "blob", sha: "sha-idx" }],
      });
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Index Content").buffer);

      const mockLocalOnlyFile = Object.create(TFile.prototype);
      mockLocalOnlyFile.path = "local-only.md";
      mockVault.getFiles.mockReturnValue([mockLocalOnlyFile]);

      await engine.sync();

      expect(mockGithub.getTree).toHaveBeenCalledWith("new-sha", true);
      expect(mockVault.createBinary).toHaveBeenCalledWith("index.md", anyArrayBuffer);
      expect(mockVault.trash).not.toHaveBeenCalled();
    });
  });

  describe("Collisions and Folder Trashing", () => {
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

    test("folder/file collision: remote file wins when local is a folder", async () => {
      settings.lastSyncedSha = "old-sha"; // Ensure incremental pull
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockResolvedValue([
        { path: "wiki/colliding.md", status: "added", sha: "sha-col" },
      ]);
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("File content").buffer);

      const mockFolder = Object.create(TFolder.prototype);
      mockFolder.path = "colliding.md";
      mockVault.getAbstractFileByPath.mockImplementation((path: string) => {
        if (path === "colliding.md") return mockFolder;
        return null;
      });

      await engine.sync();

      expect(mockVault.trash).toHaveBeenCalledWith(mockFolder, true);
      expect(mockVault.createBinary).toHaveBeenCalledWith("colliding.md", anyArrayBuffer);
    });

    test("folder/file collision: remote folder wins when local is a file", async () => {
      // Remote path is wiki/nested/file.md. Locally there is a file at "nested"
      settings.lastSyncedSha = "old-sha"; // Ensure incremental pull
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockResolvedValue([
        { path: "wiki/nested/file.md", status: "added", sha: "sha-nested" },
      ]);
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Nested content").buffer);

      const mockFile = Object.create(TFile.prototype);
      mockFile.path = "nested";
      mockVault.getAbstractFileByPath.mockImplementation((path: string) => {
        if (path === "nested") return mockFile;
        return null;
      });

      await engine.sync();

      expect(mockVault.trash).toHaveBeenCalledWith(mockFile, true);
      expect(mockVault.createFolder).toHaveBeenCalledWith("nested");
      expect(mockVault.createBinary).toHaveBeenCalledWith("nested/file.md", anyArrayBuffer);
    });

    test("folder/file collision: refuses to overwrite non-empty folder with a file", async () => {
      settings.lastSyncedSha = "old-sha"; // Ensure incremental pull
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockResolvedValue([
        { path: "wiki/colliding.md", status: "added", sha: "sha-col" },
      ]);
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("File content").buffer);

      const mockFolder = Object.create(TFolder.prototype);
      mockFolder.path = "colliding.md";
      mockFolder.children = [Object.create(TFile.prototype)]; // non-empty
      mockVault.getAbstractFileByPath.mockImplementation((path: string) => {
        if (path === "colliding.md") return mockFolder;
        return null;
      });

      await expect(engine.sync()).rejects.toThrow('Cannot overwrite non-empty folder at "colliding.md" with a file.');
      expect(mockVault.trash).not.toHaveBeenCalled();
    });

    test("synchronizes concurrent folder creation using folderPromises to prevent race conditions", async () => {
      let activeCalls = 0;
      let maxActiveCalls = 0;
      const deferreds: (() => void)[] = [];

      mockVault.createFolder.mockImplementation(async () => {
        activeCalls++;
        maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
        await new Promise<void>((resolve) => {
          deferreds.push(resolve);
        });
        activeCalls--;
      });

      mockVault.getAbstractFileByPath.mockReturnValue(null);

      // Trigger two concurrent folder creation tasks for the exact same path
      const promise1 = (engine as any).ensureFolderExists("shared-folder/file1.md");
      const promise2 = (engine as any).ensureFolderExists("shared-folder/file2.md");

      // Give event loop ticks to start both
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Under the hood, createFolder("shared-folder") should be called only once
      expect(mockVault.createFolder).toHaveBeenCalledTimes(1);
      expect(maxActiveCalls).toBe(1);

      // Resolve the folder creation
      deferreds.forEach((resolve) => resolve());

      await Promise.all([promise1, promise2]);

      expect(mockVault.createFolder).toHaveBeenCalledTimes(1);
    });

    test("syncs files into the configured vaultSubfolder and prefixes paths", async () => {
      settings.vaultSubfolder = "Wiki-Folder";
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/notes/page.md", type: "blob" as const, sha: "sha-page" },
        ],
      });
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Hello").buffer);

      await engine.sync();

      expect(mockVault.createBinary).toHaveBeenCalledWith("Wiki-Folder/notes/page.md", anyArrayBuffer);
      expect(mockVault.createFolder).toHaveBeenCalledWith("Wiki-Folder/notes");
    });

    test("pruneOrphanedFiles only deletes local files under the vaultSubfolder", async () => {
      settings.vaultSubfolder = "Wiki-Folder";
      settings.pruneOrphanedFiles = true;
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/notes/page.md", type: "blob" as const, sha: "sha-page" },
        ],
      });
      mockGithub.downloadFile.mockResolvedValue(new TextEncoder().encode("Hello").buffer);

      // Local files
      const wikiFile = Object.create(TFile.prototype);
      wikiFile.path = "Wiki-Folder/notes/old-page.md"; // orphaned under Wiki-Folder

      const personalFile = Object.create(TFile.prototype);
      personalFile.path = "Personal/diary.md"; // outside Wiki-Folder

      mockVault.getFiles.mockReturnValue([wikiFile, personalFile]);

      await engine.sync();

      expect(mockVault.trash).toHaveBeenCalledWith(wikiFile, true);
      expect(mockVault.trash).not.toHaveBeenCalledWith(personalFile, true);
    });

    test("cleanEmptyParents recursively deletes empty directories up to the vaultSubfolder boundary", async () => {
      settings.vaultSubfolder = "Wiki-Folder";
      
      const subdirFolder = Object.create(TFolder.prototype);
      subdirFolder.path = "Wiki-Folder/notes/subdir";
      subdirFolder.children = []; // empty

      const notesFolder = Object.create(TFolder.prototype);
      notesFolder.path = "Wiki-Folder/notes";
      notesFolder.children = []; // empty

      const wikiFolder = Object.create(TFolder.prototype);
      wikiFolder.path = "Wiki-Folder";
      wikiFolder.children = []; // empty but it's the boundary

      mockVault.getAbstractFileByPath.mockImplementation((path: string) => {
        if (path === "Wiki-Folder/notes/subdir") return subdirFolder;
        if (path === "Wiki-Folder/notes") return notesFolder;
        if (path === "Wiki-Folder") return wikiFolder;
        return null;
      });

      await (engine as any).cleanEmptyParents("Wiki-Folder/notes/subdir/file.md");

      expect(mockVault.trash).toHaveBeenCalledWith(subdirFolder, true);
      expect(mockVault.trash).toHaveBeenCalledWith(notesFolder, true);
      expect(mockVault.trash).not.toHaveBeenCalledWith(wikiFolder, true);
    });
  });

  describe("Parallel Execution error handling", () => {
    test("parallelLimit halts downloading other files if one fails", async () => {
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      
      const treeFiles = Array.from({ length: 15 }, (_, i) => ({
        path: `wiki/file${i}.md`,
        type: "blob" as const,
        sha: `sha-${i}`,
      }));
      
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: treeFiles,
      });

      // Let sha-0 fail, others succeed
      mockGithub.downloadFile.mockImplementation(async (sha: string) => {
        if (sha === "sha-0") {
          throw new Error("Download failed");
        }
        return new TextEncoder().encode("content").buffer;
      });

      await expect(engine.sync()).rejects.toThrow("Download failed");

      // Verify that not all 15 files were attempted to be downloaded (since concurrency limit is 5, so at most 5 started, but definitely not all 15)
      expect(mockGithub.downloadFile.mock.calls.length).toBeLessThan(15);
    });

    test("parallelLimit collects first error and avoids unhandled rejections when multiple fail", async () => {
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/file0.md", type: "blob" as const, sha: "sha-0" },
          { path: "wiki/file1.md", type: "blob" as const, sha: "sha-1" },
        ],
      });

      // Both fail
      mockGithub.downloadFile.mockImplementation(async (sha: string) => {
        throw new Error(`Download failed for ${sha}`);
      });

      await expect(engine.sync()).rejects.toThrow("Download failed for sha-0");
    });
  });
});
