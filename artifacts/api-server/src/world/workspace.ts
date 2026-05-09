import fs from "fs/promises";
import path from "path";

const BASE_DIR = "/tmp/ai-colony-workspace";

export class WorkspaceManager {
  private taskId: string;
  public dir: string;

  constructor(taskId: string) {
    this.taskId = taskId;
    this.dir = path.join(BASE_DIR, taskId);
  }

  async init(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
  }

  async writeFile(filename: string, content: string): Promise<void> {
    const filePath = path.join(this.dir, filename);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content, "utf-8");
  }

  async writeFileBinary(filename: string, content: Buffer): Promise<void> {
    const filePath = path.join(this.dir, filename);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content);
  }

  async readFile(filename: string): Promise<string> {
    return fs.readFile(path.join(this.dir, filename), "utf-8");
  }

  async readFileBinary(filename: string): Promise<Buffer> {
    return fs.readFile(path.join(this.dir, filename));
  }

  async listFiles(): Promise<Array<{ name: string; size: number }>> {
    return this.listRecursive(this.dir, "");
  }

  private async listRecursive(dir: string, prefix: string): Promise<Array<{ name: string; size: number }>> {
    const result: Array<{ name: string; size: number }> = [];
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === "node_modules") continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          result.push(...await this.listRecursive(path.join(dir, entry.name), rel));
        } else {
          const stat = await fs.stat(path.join(dir, entry.name));
          result.push({ name: rel, size: stat.size });
        }
      }
    } catch {}
    return result;
  }

  getPath(filename: string): string {
    return path.join(this.dir, filename);
  }
}

export async function getWorkspaceFiles(taskId: string): Promise<Array<{ name: string; size: number }>> {
  const ws = new WorkspaceManager(taskId);
  return ws.listFiles();
}

export async function getWorkspaceFileContent(taskId: string, filename: string): Promise<string> {
  const ws = new WorkspaceManager(taskId);
  return ws.readFile(filename);
}
