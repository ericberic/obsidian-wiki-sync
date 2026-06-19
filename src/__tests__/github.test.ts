import { requestUrl } from "obsidian";
import { GitHubClient, base64ToUtf8, utf8ToBase64 } from "../github";

const mockRequestUrl = requestUrl as jest.Mock;

describe("Base64 Helpers", () => {
  test("UTF-8 safety for encoding and decoding", () => {
    const text = "Hello World! 🚀 Emojis & Spanish characters: ñ, á, ü";
    const encoded = utf8ToBase64(text);
    const decoded = base64ToUtf8(encoded);
    expect(decoded).toBe(text);
  });
});

describe("GitHubClient", () => {
  let client: GitHubClient;

  beforeEach(() => {
    jest.clearAllMocks();
    client = new GitHubClient("ericberic/obsidian-wiki-sync", "main", "fake-token");
  });

  test("getHeadSha() success", async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        object: {
          sha: "abcdef1234567890",
        },
      },
    });

    const sha = await client.getHeadSha();
    expect(sha).toBe("abcdef1234567890");
    expect(mockRequestUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.github.com/repos/ericberic/obsidian-wiki-sync/git/refs/heads/main",
        method: "GET",
        headers: expect.objectContaining({
          "Authorization": "token fake-token",
          "Accept": "application/vnd.github.v3+json",
        }),
      })
    );
  });

  test("getTree() success", async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        truncated: false,
        tree: [
          { path: "wiki/index.md", type: "blob", sha: "sha1" },
          { path: "wiki/sub", type: "tree", sha: "sha2" },
        ],
      },
    });

    const { tree, truncated } = await client.getTree("sha123", true);
    expect(truncated).toBe(false);
    expect(tree).toHaveLength(2);
    expect(tree[0]).toEqual({
      path: "wiki/index.md",
      type: "blob",
      sha: "sha1",
      size: undefined,
    });
  });

  test("getContentsRecursive() parses files and directories", async () => {
    // First call returns a file and a directory
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: [
        { path: "wiki/file1.md", type: "file", sha: "f1" },
        { path: "wiki/subfolder", type: "dir", sha: "d1" },
      ],
    });

    // Second call (for subfolder) returns a nested file
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: [
        { path: "wiki/subfolder/file2.md", type: "file", sha: "f2" },
      ],
    });

    const files = await client.getContentsRecursive("wiki");
    expect(files).toHaveLength(2);
    expect(files[0].path).toBe("wiki/file1.md");
    expect(files[1].path).toBe("wiki/subfolder/file2.md");
  });

  test("getChangedFiles() handles added, modified, removed, and renamed files", async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        files: [
          { filename: "wiki/added.md", status: "added", sha: "sha-add" },
          { filename: "wiki/modified.md", status: "modified", sha: "sha-mod" },
          { filename: "wiki/deleted.md", status: "removed" },
          {
            filename: "wiki/renamed-new.md",
            previous_filename: "wiki/renamed-old.md",
            status: "renamed",
            sha: "sha-rename",
          },
        ],
      },
    });

    const changes = await client.getChangedFiles("base-sha", "head-sha");
    expect(changes).toEqual([
      { path: "wiki/added.md", status: "added", sha: "sha-add" },
      { path: "wiki/modified.md", status: "modified", sha: "sha-mod" },
      { path: "wiki/deleted.md", status: "removed", sha: "" },
      { path: "wiki/renamed-old.md", status: "removed", sha: "" },
      { path: "wiki/renamed-new.md", status: "added", sha: "sha-rename" },
    ]);
  });

  test("downloadFile() base64 decodes content correctly", async () => {
    const rawContent = "Hello from GitHub! 🌟";
    const encoded = utf8ToBase64(rawContent);

    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        content: encoded,
        encoding: "base64",
      },
    });

    const content = await client.downloadFile("sha-index");
    expect(new TextDecoder("utf-8").decode(content)).toBe(rawContent);
    expect(mockRequestUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.github.com/repos/ericberic/obsidian-wiki-sync/git/blobs/sha-index",
        method: "GET",
      })
    );
  });

  test("downloadFile() successfully handles empty content", async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        content: "",
        encoding: "base64",
      },
    });

    const content = await client.downloadFile("sha-empty");
    expect(content.byteLength).toBe(0);
    expect(mockRequestUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.github.com/repos/ericberic/obsidian-wiki-sync/git/blobs/sha-empty",
        method: "GET",
      })
    );
  });

  test("getHeadSha() encodes branch name with special characters", async () => {
    const specialClient = new GitHubClient("ericberic/obsidian-wiki-sync", "feature/my branch #1", "fake-token");
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        object: {
          sha: "abcdef1234567890",
        },
      },
    });

    const sha = await specialClient.getHeadSha();
    expect(sha).toBe("abcdef1234567890");
    expect(mockRequestUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.github.com/repos/ericberic/obsidian-wiki-sync/git/refs/heads/feature%2Fmy%20branch%20%231",
      })
    );
  });

  test("getContentsRecursive() encodes path segments and branch with special characters", async () => {
    const specialClient = new GitHubClient("ericberic/obsidian-wiki-sync", "feature/my branch #1", "fake-token");
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: [
        { path: "wiki/file 1.md", type: "file", sha: "f1" },
      ],
    });

    const files = await specialClient.getContentsRecursive("wiki/my notes #new");
    expect(files).toHaveLength(1);
    expect(mockRequestUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.github.com/repos/ericberic/obsidian-wiki-sync/contents/wiki/my%20notes%20%23new?ref=feature%2Fmy%20branch%20%231",
      })
    );
  });

  test("uploadFile() encodes path segments with special characters", async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        content: {
          sha: "new-sha",
        },
      },
    });

    await client.uploadFile("wiki/my notes #new/file 1.md", "content", "old-sha");
    expect(mockRequestUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.github.com/repos/ericberic/obsidian-wiki-sync/contents/wiki/my%20notes%20%23new/file%201.md",
      })
    );
  });

  test("getHeadSha() throws on malformed JSON response", async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {},
    });
    await expect(client.getHeadSha()).rejects.toThrow("Invalid response structure for HEAD SHA");
  });

  test("getContentsRecursive() returns empty array on empty json response", async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: null,
    });
    const result = await client.getContentsRecursive("wiki");
    expect(result).toEqual([]);
  });

  test("uploadFile() throws on missing content sha in response", async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {},
    });
    await expect(client.uploadFile("wiki/file.md", "content")).rejects.toThrow("Invalid response structure for upload file");
  });

  test("utf8ToBase64 handles large inputs without stack overflow and correctly encodes", () => {
    const largeStr = "A".repeat(100000);
    const encoded = utf8ToBase64(largeStr);
    expect(encoded).toBe(btoa(largeStr));

    const utf8Str = "🌟 Hello World 🌟".repeat(5000);
    const encodedUtf8 = utf8ToBase64(utf8Str);
    expect(base64ToUtf8(encodedUtf8)).toBe(utf8Str);
  });

  test("GitHubClient constructor sanitizes repo parameter", () => {
    const clients = [
      new GitHubClient("/ericberic/obsidian-wiki-sync/", "main", "pat"),
      new GitHubClient("ericberic/obsidian-wiki-sync/", "main", "pat"),
      new GitHubClient("/ericberic/obsidian-wiki-sync", "main", "pat"),
      new GitHubClient("ericberic/obsidian-wiki-sync", "main", "pat"),
      new GitHubClient("  ericberic/obsidian-wiki-sync/  ", "main", "pat"),
    ];

    clients.forEach((c) => {
      expect((c as any).repo).toBe("ericberic/obsidian-wiki-sync");
    });
  });
});
