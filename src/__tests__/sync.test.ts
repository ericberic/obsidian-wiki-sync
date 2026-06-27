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
  let filesByPath: Map<string, any>;
  let foldersByPath: Map<string, any>;
  let rootFolder: any;

  const isArrayBuffer = (data: any) =>
    data instanceof ArrayBuffer ||
    Object.prototype.toString.call(data) === "[object ArrayBuffer]";

  const anyArrayBuffer = {
    asymmetricMatch: (actual: any) => isArrayBuffer(actual),
    toString: () => "ArrayBuffer",
  };

  const toArrayBuffer = (content: string) =>
    new TextEncoder().encode(content).buffer;

  function makeFile(path: string) {
    const file = Object.create(TFile.prototype);
    file.path = path;
    file.name = path.split("/").pop() || path;
    return file;
  }

  function makeFolder(path: string) {
    const folder = Object.create(TFolder.prototype);
    folder.path = path;
    folder.name = path.split("/").pop() || path;
    folder.children = [];
    return folder;
  }

  function addFile(path: string) {
    const file = makeFile(path);
    filesByPath.set(path, file);
    return file;
  }

  function addFolder(path: string) {
    const folder = makeFolder(path);
    foldersByPath.set(path, folder);
    return folder;
  }

  function buildHierarchy() {
    // Clear all children first
    for (const folder of foldersByPath.values()) {
      folder.children = [];
    }

    // Go through all files and add them to their parent's children
    for (const file of filesByPath.values()) {
      const parts = file.path.split("/");
      if (parts.length > 1) {
        const parentPath = parts.slice(0, -1).join("/");
        const parentFolder = foldersByPath.get(parentPath);
        if (parentFolder) {
          parentFolder.children.push(file);
        }
      } else {
        rootFolder.children.push(file);
      }
    }

    // Go through all folders and add them to their parent's children
    for (const folder of foldersByPath.values()) {
      if (folder.path === "") continue;
      const parts = folder.path.split("/");
      if (parts.length > 1) {
        const parentPath = parts.slice(0, -1).join("/");
        const parentFolder = foldersByPath.get(parentPath);
        if (parentFolder) {
          parentFolder.children.push(folder);
        }
      } else {
        rootFolder.children.push(folder);
      }
    }
  }

  beforeEach(() => {
    jest.clearAllMocks();
    filesByPath = new Map();
    foldersByPath = new Map();
    rootFolder = makeFolder("");
    rootFolder.path = "";
    foldersByPath.set("", rootFolder);

    mockVault = {
      create: jest.fn().mockImplementation(async (_path: string, data: any) => {
        if (typeof data !== "string") {
          throw new Error(`vault.create: data must be a string, got ${typeof data}`);
        }
      }),
      modify: jest.fn().mockImplementation(async (_file: any, data: any) => {
        if (typeof data !== "string") {
          throw new Error(`vault.modify: data must be a string, got ${typeof data}`);
        }
      }),
      createBinary: jest.fn().mockImplementation(async (path: string, data: any) => {
        if (!isArrayBuffer(data)) {
          throw new Error(`vault.createBinary: data must be an ArrayBuffer, got ${typeof data}`);
        }
        return addFile(path);
      }),
      modifyBinary: jest.fn().mockImplementation(async (_file: any, data: any) => {
        if (!isArrayBuffer(data)) {
          throw new Error(`vault.modifyBinary: data must be an ArrayBuffer, got ${typeof data}`);
        }
      }),
      trash: jest.fn().mockImplementation(async (item: any) => {
        filesByPath.delete(item.path);
        foldersByPath.delete(item.path);
      }),
      getAbstractFileByPath: jest.fn().mockImplementation((path: string) => {
        return filesByPath.get(path) || foldersByPath.get(path) || null;
      }),
      getRoot: jest.fn().mockImplementation(() => {
        return rootFolder;
      }),
      createFolder: jest.fn().mockImplementation(async (path: string) => {
        if (filesByPath.has(path)) {
          throw new Error(`File exists at ${path}`);
        }
        if (!foldersByPath.has(path)) {
          addFolder(path);
        }
      }),
      getFiles: jest.fn().mockImplementation(() => Array.from(filesByPath.values())),
      adapter: {
        writeBinary: jest.fn().mockResolvedValue(undefined),
        exists: jest.fn().mockResolvedValue(true),
        remove: jest.fn().mockResolvedValue(undefined),
      },
    };

    mockApp = {
      vault: mockVault,
    };

    settings = {
      repo: "ericberic/jesse-and-eric",
      branch: "main",
      repoPath: "wiki",
      vaultSubfolder: "",
      githubPat: "secret",
      lastSyncedSha: "",
      syncOnOpen: true,
      autoSyncIntervalMinutes: 30,
      excludedPaths: ["incoming", "_outbox", "raw"],
      lastSyncTimestamp: 0,
      allowDeleteAtVaultRoot: false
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
    expect(mockVault.create).not.toHaveBeenCalled();
    expect(mockVault.modify).not.toHaveBeenCalled();
  });

  describe("isExcluded", () => {
    test("matches exact and nested path segments case-insensitively", () => {
      expect(engine.isExcluded("incoming")).toBe(true);
      expect(engine.isExcluded("Incoming/note.md")).toBe(true);
      expect(engine.isExcluded("raw\\nested\\note.md")).toBe(true);
    });

    test("does not match partial path segments", () => {
      expect(engine.isExcluded("incoming-notes.md")).toBe(false);
      expect(engine.isExcluded("raw-file.md")).toBe(false);
    });
  });

  describe("firstPull", () => {
    test("pulls index.md first, strips repoPath, and writes binary content", async () => {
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
        if (sha === "sha-idx") return toArrayBuffer("Index Content");
        if (sha === "sha-p1") return toArrayBuffer("Page 1 Content");
        if (sha === "sha-img") return toArrayBuffer("Image Binary");
        return toArrayBuffer("");
      });

      const result = await engine.sync();

      expect(result).toEqual({ added: 3, modified: 0, removed: 0 });
      const calls = mockVault.createBinary.mock.calls;
      expect(calls).toHaveLength(3);
      expect(calls[0][0]).toBe("index.md");
      expect(new TextDecoder().decode(calls[0][1])).toBe("Index Content");
      expect(mockVault.createFolder).toHaveBeenCalledWith("resources");
      expect(mockVault.createFolder).toHaveBeenCalledWith("notes");
      expect(settings.lastSyncedSha).toBe("head-sha-123");
      expect(mockOnStatusUpdate).toHaveBeenCalledWith({
        sha: "head-sh",
        time: expect.any(String),
        count: 3,
      });
    });

    test("falls back to the Contents API when recursive tree is truncated", async () => {
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({ truncated: true, tree: [] });
      mockGithub.getContentsRecursive.mockResolvedValue([
        { path: "wiki/index.md", type: "blob", sha: "sha-idx" },
      ]);
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Index Content"));

      await engine.sync();

      expect(mockGithub.getContentsRecursive).toHaveBeenCalledWith("wiki");
      expect(mockVault.createBinary).toHaveBeenCalledWith("index.md", anyArrayBuffer);
    });

    test("preserves local-only files during full pull", async () => {
      addFile("local-only.md");
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/index.md", type: "blob", sha: "sha-idx" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Index Content"));

      await engine.sync();

      expect(filesByPath.has("local-only.md")).toBe(true);
      expect(mockVault.trash).not.toHaveBeenCalled();
    });

    test("preserves binary bytes exactly", async () => {
      const binaryData = new Uint8Array([0xFF, 0xFE, 0x00, 0x01, 0x80, 0x81]);
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/binary.bin", type: "blob", sha: "sha-bin" }],
      });
      mockGithub.downloadFile.mockResolvedValue(binaryData.buffer);

      await engine.sync();

      const call = mockVault.createBinary.mock.calls.find((c: any) => c[0] === "binary.bin");
      expect(new Uint8Array(call[1])).toEqual(binaryData);
    });

    test("writes zero-byte blobs as empty ArrayBuffers", async () => {
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/empty.md", type: "blob", sha: "sha-empty" }],
      });
      mockGithub.downloadFile.mockResolvedValue(new ArrayBuffer(0));

      await engine.sync();

      const call = mockVault.createBinary.mock.calls.find((c: any) => c[0] === "empty.md");
      expect(call[1].byteLength).toBe(0);
    });

    test("skips files outside repoPath and excluded vault paths", async () => {
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [
          { path: "wiki/inside.md", type: "blob", sha: "sha-inside" },
          { path: "wiki/raw/skipped.md", type: "blob", sha: "sha-raw" },
          { path: "outside.md", type: "blob", sha: "sha-outside" },
        ],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Content"));

      await engine.sync();

      expect(mockVault.createBinary).toHaveBeenCalledWith("inside.md", anyArrayBuffer);
      expect(mockVault.createBinary).not.toHaveBeenCalledWith("raw/skipped.md", anyArrayBuffer);
      expect(mockVault.createBinary).not.toHaveBeenCalledWith("outside.md", anyArrayBuffer);
    });

    test("syncs files into the configured vaultSubfolder", async () => {
      settings.vaultSubfolder = "Wiki-Folder";
      engine = new SyncEngine(mockApp as unknown as App, settings, mockGithub, mockOnStatusUpdate);
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/notes/page.md", type: "blob", sha: "sha-page" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Hello"));

      await engine.sync();

      expect(mockVault.createBinary).toHaveBeenCalledWith("Wiki-Folder/notes/page.md", anyArrayBuffer);
      expect(mockVault.createFolder).toHaveBeenCalledWith("Wiki-Folder");
      expect(mockVault.createFolder).toHaveBeenCalledWith("Wiki-Folder/notes");
    });
  });

  describe("incrementalPull", () => {
    beforeEach(() => {
      settings.lastSyncedSha = "old-sha";
    });

    test("skips sync if SHA is unchanged", async () => {
      mockGithub.getHeadSha.mockResolvedValue("old-sha");

      await engine.sync();

      expect(mockGithub.getChangedFiles).not.toHaveBeenCalled();
      expect(mockOnStatusUpdate).toHaveBeenCalledWith({
        sha: "old-sha",
        time: expect.any(String),
        count: 0,
      });
    });

    test("force full sync restores local edits even when SHA is unchanged", async () => {
      const damagedFile = addFile("page.md");
      mockGithub.getHeadSha.mockResolvedValue("old-sha");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/page.md", type: "blob", sha: "sha-page" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Remote Content"));

      const result = await engine.sync({ forceFull: true });

      expect(result).toEqual({ added: 0, modified: 1, removed: 0 });
      expect(mockGithub.getChangedFiles).not.toHaveBeenCalled();
      expect(mockGithub.getTree).toHaveBeenCalledWith("old-sha", true);
      expect(mockVault.modifyBinary).toHaveBeenCalledWith(damagedFile, anyArrayBuffer);
      const modifyCall = mockVault.modifyBinary.mock.calls.find((c: any) => c[0] === damagedFile);
      expect(new TextDecoder().decode(modifyCall[1])).toBe("Remote Content");
      expect(settings.lastSyncedSha).toBe("old-sha");
    });

    test("applies added, modified, and removed files", async () => {
      const modified = addFile("modified.md");
      const removed = addFile("removed.md");
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockResolvedValue([
        { path: "wiki/added.md", status: "added", sha: "sha-add" },
        { path: "wiki/modified.md", status: "modified", sha: "sha-mod" },
        { path: "wiki/removed.md", status: "removed", sha: "" },
      ]);
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("File Content"));

      const result = await engine.sync();

      expect(result).toEqual({ added: 1, modified: 1, removed: 1 });
      expect(mockVault.createBinary).toHaveBeenCalledWith("added.md", anyArrayBuffer);
      expect(mockVault.modifyBinary).toHaveBeenCalledWith(modified, anyArrayBuffer);
      expect(mockVault.trash).toHaveBeenCalledWith(removed, true);
      expect(settings.lastSyncedSha).toBe("new-sha");
    });

    test("falls back to full pull for compare failures without pruning local-only files", async () => {
      addFile("local-only.md");
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockRejectedValue(new Error("Commit not found"));
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/index.md", type: "blob", sha: "sha-idx" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Index Content"));

      await engine.sync();

      expect(mockGithub.getTree).toHaveBeenCalledWith("new-sha", true);
      expect(filesByPath.has("local-only.md")).toBe(true);
      expect(mockVault.trash).not.toHaveBeenCalled();
    });

    test("falls back to full pull when compare reaches the 300-file cap", async () => {
      addFile("local-only.md");
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockResolvedValue(
        Array.from({ length: 300 }, (_, i) => ({
          path: `wiki/file${i}.md`,
          status: "added" as const,
          sha: `sha-${i}`,
        }))
      );
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/index.md", type: "blob", sha: "sha-idx" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Index Content"));

      await engine.sync();

      expect(mockGithub.getTree).toHaveBeenCalledWith("new-sha", true);
      expect(filesByPath.has("local-only.md")).toBe(true);
      expect(mockVault.trash).not.toHaveBeenCalled();
    });
  });

  describe("file and folder collisions", () => {
    test("remote file overwrites a local folder at the same path", async () => {
      settings.lastSyncedSha = "old-sha";
      const folder = addFolder("colliding.md");
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockResolvedValue([
        { path: "wiki/colliding.md", status: "added", sha: "sha-col" },
      ]);
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("File content"));

      await engine.sync();

      expect(mockVault.trash).toHaveBeenCalledWith(folder, true);
      expect(mockVault.createBinary).toHaveBeenCalledWith("colliding.md", anyArrayBuffer);
    });

    test("remote folder path overwrites a local file blocking folder creation", async () => {
      settings.lastSyncedSha = "old-sha";
      const file = addFile("nested");
      mockGithub.getHeadSha.mockResolvedValue("new-sha");
      mockGithub.getChangedFiles.mockResolvedValue([
        { path: "wiki/nested/file.md", status: "added", sha: "sha-nested" },
      ]);
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Nested content"));

      await engine.sync();

      expect(mockVault.trash).toHaveBeenCalledWith(file, true);
      expect(mockVault.createFolder).toHaveBeenCalledWith("nested");
      expect(mockVault.createBinary).toHaveBeenCalledWith("nested/file.md", anyArrayBuffer);
    });
  });

  describe("stale file and folder cleanup", () => {
    test("firstPull prunes stale files inside vaultSubfolder if configured", async () => {
      settings.vaultSubfolder = "wiki-mirror";
      engine = new SyncEngine(mockApp as unknown as App, settings, mockGithub, mockOnStatusUpdate);

      addFile("wiki-mirror/stale-file.md");
      addFolder("wiki-mirror/nested");
      addFile("wiki-mirror/nested/stale-nested.md");
      addFile("wiki-mirror/inside.md");
      addFile("outside-subfolder.md");

      buildHierarchy();

      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/inside.md", type: "blob", sha: "sha-inside" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Inside Content"));

      await engine.sync();

      expect(filesByPath.has("wiki-mirror/inside.md")).toBe(true);
      expect(filesByPath.has("outside-subfolder.md")).toBe(true);
      expect(filesByPath.has("wiki-mirror/stale-file.md")).toBe(false);
      expect(filesByPath.has("wiki-mirror/nested/stale-nested.md")).toBe(false);
    });

    test("firstPull does not prune stale files if vaultSubfolder is not configured", async () => {
      settings.vaultSubfolder = "";
      engine = new SyncEngine(mockApp as unknown as App, settings, mockGithub, mockOnStatusUpdate);

      addFile("stale-file.md");
      addFile("inside.md");

      buildHierarchy();

      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/inside.md", type: "blob", sha: "sha-inside" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Inside Content"));

      await engine.sync();

      expect(filesByPath.has("inside.md")).toBe(true);
      expect(filesByPath.has("stale-file.md")).toBe(true);
    });

    test("firstPull preserves excluded files even when inside vaultSubfolder", async () => {
      settings.vaultSubfolder = "wiki-mirror";
      settings.excludedPaths.push("wiki-mirror/raw");
      engine = new SyncEngine(mockApp as unknown as App, settings, mockGithub, mockOnStatusUpdate);

      addFolder("wiki-mirror/raw");
      addFile("wiki-mirror/raw/some-excluded.md");
      addFile("wiki-mirror/inside.md");

      buildHierarchy();

      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/inside.md", type: "blob", sha: "sha-inside" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Inside Content"));

      await engine.sync();

      expect(filesByPath.has("wiki-mirror/inside.md")).toBe(true);
      expect(filesByPath.has("wiki-mirror/raw/some-excluded.md")).toBe(true);
    });

    test("cleanEmptyFolders removes empty directories recursively but preserves non-empty, excluded, or root ones", async () => {
      settings.vaultSubfolder = "wiki-mirror";
      engine = new SyncEngine(mockApp as unknown as App, settings, mockGithub, mockOnStatusUpdate);

      // Create folder structure
      addFolder("wiki-mirror");
      addFolder("wiki-mirror/empty-dir");
      addFolder("wiki-mirror/empty-dir/nested-empty");
      addFolder("wiki-mirror/non-empty-dir");
      addFile("wiki-mirror/non-empty-dir/file.md");
      addFolder("wiki-mirror/excluded-dir"); // excluded path will match settings.excludedPaths
      settings.excludedPaths.push("wiki-mirror/excluded-dir");

      // Re-initialize engine to reload cleanExcludedPaths
      engine = new SyncEngine(mockApp as unknown as App, settings, mockGithub, mockOnStatusUpdate);

      buildHierarchy();

      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/non-empty-dir/file.md", type: "blob", sha: "sha-file" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("File Content"));

      await engine.sync();

      // empty-dir and nested-empty should be deleted
      expect(foldersByPath.has("wiki-mirror/empty-dir")).toBe(false);
      expect(foldersByPath.has("wiki-mirror/empty-dir/nested-empty")).toBe(false);

      // non-empty-dir, excluded-dir, and wiki-mirror (subfolder root) should be preserved
      expect(foldersByPath.has("wiki-mirror/non-empty-dir")).toBe(true);
      expect(foldersByPath.has("wiki-mirror/excluded-dir")).toBe(true);
      expect(foldersByPath.has("wiki-mirror")).toBe(true);
    });

    test("cleanEmptyFolders returns early and does not delete anything if vaultSubfolder is not configured", async () => {
      settings.vaultSubfolder = "";
      engine = new SyncEngine(mockApp as unknown as App, settings, mockGithub, mockOnStatusUpdate);

      addFolder("some-empty-dir");
      buildHierarchy();

      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/index.md", type: "blob", sha: "sha-idx" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Content"));

      await engine.sync();

      // some-empty-dir should be preserved because empty vaultSubfolder guards against empty directory pruning
      expect(foldersByPath.has("some-empty-dir")).toBe(true);
    });

    test("firstPull prunes stale files at vault root when allowDeleteAtVaultRoot is enabled", async () => {
      settings.vaultSubfolder = "";
      (settings as any).allowDeleteAtVaultRoot = true;
      engine = new SyncEngine(mockApp as unknown as App, settings, mockGithub, mockOnStatusUpdate);

      addFile("stale-file.md");
      addFile("inside.md");

      buildHierarchy();

      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/inside.md", type: "blob", sha: "sha-inside" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Inside Content"));

      await engine.sync();

      expect(filesByPath.has("inside.md")).toBe(true);
      expect(filesByPath.has("stale-file.md")).toBe(false);
    });

    test("firstPull does not prune stale files at vault root when allowDeleteAtVaultRoot is disabled", async () => {
      settings.vaultSubfolder = "";
      (settings as any).allowDeleteAtVaultRoot = false;
      engine = new SyncEngine(mockApp as unknown as App, settings, mockGithub, mockOnStatusUpdate);

      addFile("stale-file.md");
      addFile("inside.md");

      buildHierarchy();

      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/inside.md", type: "blob", sha: "sha-inside" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Inside Content"));

      await engine.sync();

      expect(filesByPath.has("inside.md")).toBe(true);
      expect(filesByPath.has("stale-file.md")).toBe(true);
    });

    test("cleanEmptyFolders removes empty directories at vault root when allowDeleteAtVaultRoot is enabled", async () => {
      settings.vaultSubfolder = "";
      (settings as any).allowDeleteAtVaultRoot = true;
      engine = new SyncEngine(mockApp as unknown as App, settings, mockGithub, mockOnStatusUpdate);

      addFolder("some-empty-dir");
      addFolder("some-non-empty-dir");
      addFile("some-non-empty-dir/file.md");

      buildHierarchy();

      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/some-non-empty-dir/file.md", type: "blob", sha: "sha-file" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Content"));

      await engine.sync();

      expect(foldersByPath.has("some-empty-dir")).toBe(false);
      expect(foldersByPath.has("some-non-empty-dir")).toBe(true);
    });
  });

  describe("stale vault cache recovery (mobile)", () => {
    test("createFolder failure is ignored when folder exists on disk but not in vault cache", async () => {
      mockVault.createFolder.mockRejectedValue(new Error("File already exists."));
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/notes/page.md", type: "blob", sha: "sha-page" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Page Content"));

      const result = await engine.sync();

      expect(result.added).toBe(1);
      expect(mockVault.createFolder).toHaveBeenCalledWith("notes");
    });

    test("createBinary failure falls back to adapter.remove and retrying createBinary when file exists on disk but not in cache", async () => {
      mockVault.createBinary
        .mockRejectedValueOnce(new Error("File already exists."))
        .mockResolvedValueOnce({} as any);
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/index.md", type: "blob", sha: "sha-idx" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Index Content"));

      const result = await engine.sync();

      expect(result.added).toBe(1);
      expect(mockVault.createBinary).toHaveBeenCalledTimes(2);
      expect(mockVault.createBinary).toHaveBeenLastCalledWith("index.md", anyArrayBuffer);
      expect(mockVault.adapter.remove).toHaveBeenCalledWith("index.md");
    });

    test("sync completes and prunes stale files even after cache-miss recoveries", async () => {
      settings.vaultSubfolder = "wiki-mirror";
      engine = new SyncEngine(mockApp as unknown as App, settings, mockGithub, mockOnStatusUpdate);

      addFile("wiki-mirror/stale.md");
      buildHierarchy();

      mockVault.createFolder.mockRejectedValue(new Error("File already exists."));
      mockVault.createBinary
        .mockRejectedValueOnce(new Error("File already exists."))
        .mockResolvedValueOnce({} as any);
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/notes/page.md", type: "blob", sha: "sha-page" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Page Content"));

      const result = await engine.sync();

      expect(result.added).toBe(1);
      expect(result.removed).toBe(1);
      expect(mockVault.createBinary).toHaveBeenCalledTimes(2);
      expect(mockVault.adapter.remove).toHaveBeenCalledWith("wiki-mirror/notes/page.md");
      expect(filesByPath.has("wiki-mirror/stale.md")).toBe(false);
    });

    test("recovers ghost files on force full sync even if not in incremental changes", async () => {
      mockVault.createBinary
        .mockRejectedValueOnce(new Error("File already exists."))
        .mockResolvedValueOnce({} as any);
      
      mockGithub.getHeadSha.mockResolvedValue("head-sha-123");
      mockGithub.getTree.mockResolvedValue({
        truncated: false,
        tree: [{ path: "wiki/syntheses/core-values-discussion-guide.md", type: "blob", sha: "sha-guide" }],
      });
      mockGithub.downloadFile.mockResolvedValue(toArrayBuffer("Guide Content"));

      const result = await engine.sync({ forceFull: true });

      expect(result.added).toBe(1);
      expect(mockVault.createBinary).toHaveBeenCalledTimes(2);
      expect(mockVault.createBinary).toHaveBeenLastCalledWith("syntheses/core-values-discussion-guide.md", anyArrayBuffer);
      expect(mockVault.adapter.remove).toHaveBeenCalledWith("syntheses/core-values-discussion-guide.md");
    });
  });
});
