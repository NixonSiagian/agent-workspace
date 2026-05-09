import { Router } from "express";
import path from "path";
import fs from "fs/promises";
import { getWorkspaceFiles, getWorkspaceFileContent } from "../world/workspace.js";

const router = Router();

// List files in a task's workspace
router.get("/workspace/:taskId/files", async (req, res) => {
  try {
    const files = await getWorkspaceFiles(req.params.taskId);
    res.json({ taskId: req.params.taskId, files });
  } catch {
    res.json({ taskId: req.params.taskId, files: [] });
  }
});

// Get file content — filename passed as query param: ?name=index.html
router.get("/workspace/:taskId/content", async (req, res) => {
  const filename = String(req.query["name"] || "");
  if (!filename) return void res.status(400).json({ error: "Missing ?name= query parameter" });
  if (filename.includes("..") || filename.startsWith("/")) {
    return void res.status(400).json({ error: "Invalid filename" });
  }
  try {
    const content = await getWorkspaceFileContent(req.params.taskId, filename);
    const ext = filename.split(".").pop()?.toLowerCase() || "";
    const mimeTypes: Record<string, string> = {
      html: "text/html", css: "text/css", js: "application/javascript",
      ts: "text/plain", json: "application/json", md: "text/plain",
      txt: "text/plain", py: "text/plain", xml: "text/xml",
    };
    res.setHeader("Content-Type", mimeTypes[ext] || "text/plain");
    res.send(content);
  } catch {
    res.status(404).json({ error: "File not found" });
  }
});

// ─── Live Preview — serve generated web apps directly ────────────────────────

// Live preview — use router.use() to avoid path-to-regexp v8 wildcard issues
// req.path is the sub-path after the mount point (e.g. "/index.html" or "/")
router.use("/workspace/:taskId/preview", async (req, res) => {
  const taskId = req.params.taskId;
  // req.path is relative to the mount point: "/" or "/index.html" etc.
  const subPath = req.path === "/" ? "index.html" : req.path.replace(/^\//, "");

  if (subPath.includes("..")) {
    return void res.status(400).send("Invalid path");
  }

  const workspaceBase = `/tmp/ai-colony-workspace/${taskId}`;
  const fullPath = path.join(workspaceBase, subPath);

  const MIME: Record<string, string> = {
    html: "text/html; charset=utf-8",
    css: "text/css",
    js: "application/javascript",
    json: "application/json",
    md: "text/plain; charset=utf-8",
    txt: "text/plain; charset=utf-8",
    py: "text/plain; charset=utf-8",
    xml: "text/xml",
    svg: "image/svg+xml",
  };

  const BINARY_TYPES: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    ico: "image/x-icon",
    pdf: "application/pdf",
  };

  try {
    const ext = path.extname(subPath).slice(1).toLowerCase();
    if (BINARY_TYPES[ext]) {
      // Binary file — read as Buffer
      const content = await fs.readFile(fullPath);
      res.setHeader("Content-Type", BINARY_TYPES[ext]);
      res.setHeader("Cache-Control", "no-cache, no-store");
      res.send(content);
    } else {
      const content = await fs.readFile(fullPath, "utf-8");
      res.setHeader("Content-Type", MIME[ext] || "text/plain; charset=utf-8");
      res.setHeader("X-Frame-Options", "SAMEORIGIN");
      res.setHeader("Cache-Control", "no-cache, no-store");
      res.send(content);
    }
  } catch {
    // No file found — look for any HTML or show directory listing
    try {
      const entries = await fs.readdir(workspaceBase);
      // If asking for index.html but it doesn't exist, redirect to first HTML
      if (subPath === "index.html") {
        const htmlFile = entries.find(e => e.endsWith(".html"));
        if (htmlFile) {
          return void res.redirect(`/api/workspace/${taskId}/preview/${htmlFile}`);
        }
      }
      // Directory listing page
      const listing = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>📁 Workspace: ${taskId.slice(0, 12)}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:'SF Mono',monospace;background:#0d1117;color:#e6edf3;padding:40px 24px;min-height:100vh}
  h1{color:#58a6ff;font-size:20px;margin-bottom:8px}
  .sub{color:#8b949e;font-size:13px;margin-bottom:32px}
  .file{display:flex;align-items:center;gap:12px;padding:12px 16px;border:1px solid #21262d;border-radius:8px;margin-bottom:8px;text-decoration:none;color:#e6edf3;transition:background 0.15s}
  .file:hover{background:#161b22;border-color:#30363d}
  .icon{font-size:18px;width:24px;text-align:center}
  .name{flex:1;font-size:13px}
</style></head>
<body>
<h1>📁 Workspace Output</h1>
<p class="sub">Task ID: ${taskId}</p>
${entries.map(e => {
  const ext = path.extname(e).slice(1);
  const icons: Record<string, string> = { html: "🌐", css: "🎨", js: "⚡", ts: "🔷", json: "📋", md: "📝", py: "🐍", txt: "📄", xml: "🗂️" };
  return `<a class="file" href="/api/workspace/${taskId}/preview/${e}"><span class="icon">${icons[ext] || "📁"}</span><span class="name">${e}</span></a>`;
}).join("")}
</body></html>`;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.send(listing);
    } catch {
      res.status(404).send(`<pre style="background:#0d1117;color:#f85149;padding:20px">Workspace not found: ${taskId}\nNo files generated yet.</pre>`);
    }
  }
});

export default router;
