import { requestUrl } from "obsidian";
import { RemoteFile } from "./types";

export function base64ToUtf8(base64: string): string {
  const cleaned = base64.replace(/\s/g, "");
  const binaryString = atob(cleaned);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  const decoder = new TextDecoder("utf-8");
  return decoder.decode(bytes);
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const cleaned = base64.replace(/\s/g, "");
  const binaryString = atob(cleaned);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

export function utf8ToBase64(utf8: string): string {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(utf8);
  let binaryString = "";
  for (let i = 0; i < bytes.length; i++) {
    binaryString += String.fromCharCode(bytes[i]);
  }
  return btoa(binaryString);
}

export interface ChangedFile {
  path: string;
  status: "added" | "modified" | "removed";
  sha: string;
}

export class GitHubClient {
  private repo: string;
  private branch: string;
  private githubPat: string;

  constructor(repo: string, branch: string, githubPat: string) {
    this.repo = repo.trim().replace(/^\//, "").replace(/\/$/, "");
    this.branch = branch.trim() || "main";
    this.githubPat = githubPat.trim();
  }

  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "Accept": "application/vnd.github.v3+json",
    };
    if (this.githubPat) {
      headers["Authorization"] = `token ${this.githubPat}`;
    }
    return headers;
  }

  async getHeadSha(): Promise<string> {
    const url = `https://api.github.com/repos/${this.repo}/git/refs/heads/${encodeURIComponent(this.branch)}`;
    const res = await requestUrl({
      url,
      method: "GET",
      headers: this.getHeaders(),
    });

    if (res.status !== 200) {
      throw new Error(`Failed to get HEAD SHA: ${res.status} - ${res.text}`);
    }

    const sha = res.json?.object?.sha;
    if (!sha) {
      throw new Error(`Invalid response structure for HEAD SHA: ${res.text}`);
    }
    return sha;
  }

  async getTree(sha: string, recursive: boolean): Promise<{ tree: RemoteFile[]; truncated: boolean }> {
    const url = `https://api.github.com/repos/${this.repo}/git/trees/${sha}?recursive=${recursive ? "1" : "0"}`;
    const res = await requestUrl({
      url,
      method: "GET",
      headers: this.getHeaders(),
    });

    if (res.status !== 200) {
      throw new Error(`Failed to get tree: ${res.status} - ${res.text}`);
    }

    const data = res.json;
    const truncated = !!data?.truncated;
    const tree = (data?.tree || []).map((item: any) => ({
      path: item.path,
      type: item.type,
      sha: item.sha,
      size: item.size,
    }));

    return { tree, truncated };
  }

  async getContentsRecursive(path: string): Promise<RemoteFile[]> {
    const cleanPath = path.replace(/^\//, "").replace(/\/$/, "");
    const encodedPath = cleanPath ? cleanPath.split("/").map(encodeURIComponent).join("/") : "";
    const pathPart = encodedPath ? `/${encodedPath}` : "";
    const url = `https://api.github.com/repos/${this.repo}/contents${pathPart}?ref=${encodeURIComponent(this.branch)}`;
    const res = await requestUrl({
      url,
      method: "GET",
      headers: this.getHeaders(),
    });

    if (res.status !== 200) {
      throw new Error(`Failed to get contents at path "${path}": ${res.status} - ${res.text}`);
    }

    const data = res.json;
    if (!data) {
      return [];
    }
    const items = Array.isArray(data) ? data : [data];
    let results: RemoteFile[] = [];

    const dirPromises: Promise<RemoteFile[]>[] = [];
    for (const item of items) {
      if (!item) continue;
      if (item.type === "dir") {
        dirPromises.push(this.getContentsRecursive(item.path));
      } else if (item.type === "file" || item.type === "blob") {
        results.push({
          path: item.path,
          type: "blob",
          sha: item.sha,
          size: item.size,
        });
      }
    }

    if (dirPromises.length > 0) {
      const subResults = await Promise.all(dirPromises);
      for (const subItems of subResults) {
        results = results.concat(subItems);
      }
    }

    return results;
  }

  async getChangedFiles(baseSha: string, headSha: string): Promise<ChangedFile[]> {
    const url = `https://api.github.com/repos/${this.repo}/compare/${baseSha}...${headSha}`;
    const res = await requestUrl({
      url,
      method: "GET",
      headers: this.getHeaders(),
    });

    if (res.status !== 200) {
      throw new Error(`Failed to compare commits: ${res.status} - ${res.text}`);
    }

    const files = res.json?.files || [];
    const changedFiles: ChangedFile[] = [];

    for (const file of files) {
      const status = file.status;
      if (status === "renamed") {
        if (file.previous_filename) {
          changedFiles.push({
            path: file.previous_filename,
            status: "removed",
            sha: "",
          });
        }
        changedFiles.push({
          path: file.filename,
          status: "added",
          sha: file.sha,
        });
      } else if (status === "removed") {
        changedFiles.push({
          path: file.filename,
          status: "removed",
          sha: "",
        });
      } else if (status === "added" || status === "copied") {
        changedFiles.push({
          path: file.filename,
          status: "added",
          sha: file.sha,
        });
      } else {
        // modified, changed, etc.
        changedFiles.push({
          path: file.filename,
          status: "modified",
          sha: file.sha,
        });
      }
    }

    return changedFiles;
  }

  async downloadFile(sha: string): Promise<ArrayBuffer> {
    const url = `https://api.github.com/repos/${this.repo}/git/blobs/${sha}`;
    const res = await requestUrl({
      url,
      method: "GET",
      headers: this.getHeaders(),
    });

    if (res.status !== 200) {
      throw new Error(`Failed to download blob "${sha}": ${res.status} - ${res.text}`);
    }

    const data = res.json;
    if (data?.encoding === "base64" && typeof data?.content === "string") {
      return base64ToArrayBuffer(data.content);
    }

    throw new Error(`Unsupported encoding or empty content for blob "${sha}"`);
  }

  async uploadFile(path: string, content: string, sha?: string): Promise<string> {
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    const url = `https://api.github.com/repos/${this.repo}/contents/${encodedPath}`;
    const body: Record<string, any> = {
      message: `Upload file ${path} via Wiki Sync`,
      content: utf8ToBase64(content),
      branch: this.branch,
    };
    if (sha) {
      body.sha = sha;
    }

    const res = await requestUrl({
      url,
      method: "PUT",
      headers: {
        ...this.getHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (res.status !== 200 && res.status !== 201) {
      throw new Error(`Failed to upload file "${path}": ${res.status} - ${res.text}`);
    }

    const shaResult = res.json?.content?.sha;
    if (!shaResult) {
      throw new Error(`Invalid response structure for upload file "${path}": ${res.text}`);
    }
    return shaResult;
  }
}
