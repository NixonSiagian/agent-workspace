import { Router } from "express";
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

  // Prevent path traversal
  if (filename.includes("..") || filename.startsWith("/")) {
    return void res.status(400).json({ error: "Invalid filename" });
  }

  try {
    const content = await getWorkspaceFileContent(req.params.taskId, filename);
    const ext = filename.split(".").pop()?.toLowerCase() || "";
    const mimeTypes: Record<string, string> = {
      html: "text/html",
      css: "text/css",
      js: "application/javascript",
      ts: "text/plain",
      json: "application/json",
      md: "text/plain",
      txt: "text/plain",
      py: "text/plain",
    };
    res.setHeader("Content-Type", mimeTypes[ext] || "text/plain");
    res.send(content);
  } catch {
    res.status(404).json({ error: "File not found" });
  }
});

export default router;
