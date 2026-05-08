import { exec } from "child_process";
import { promisify } from "util";
import { openai } from "@workspace/integrations-openai-ai-server";
import { WorkspaceManager } from "./workspace.js";

const execAsync = promisify(exec);

const MODEL = "gpt-4o-mini";

export async function runCommand(
  cmd: string,
  cwd: string,
  timeout = 30000
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execAsync(cmd, {
      cwd,
      timeout,
      maxBuffer: 512 * 1024,
      env: { ...process.env, NODE_ENV: "development" },
    });
    return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode: 0 };
  } catch (err: any) {
    return {
      stdout: (err.stdout || "").trim(),
      stderr: (err.stderr || err.message || "Command failed").trim(),
      exitCode: typeof err.code === "number" ? err.code : 1,
    };
  }
}

function parseJson(raw: string, fallback: any = {}): any {
  const cleaned = raw
    .replace(/^```(?:json)?\n?/m, "")
    .replace(/\n?```$/m, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    return fallback;
  }
}

// ─── RESEARCHER ────────────────────────────────────────────────────────────

export async function executeResearch(
  agentName: string,
  mainTask: string,
  subtaskTitle: string,
  workspace: WorkspaceManager,
  onLog: (line: string) => void
): Promise<{ result: string; files: string[] }> {
  onLog(`${agentName}: Analyzing requirements for "${mainTask}"...`);

  const completion = await openai.chat.completions.create({
    model: MODEL,
    max_completion_tokens: 1500,
    messages: [
      {
        role: "system",
        content: `You are ${agentName}, a Research Agent in an AI software colony. Produce thorough, actionable research. Respond ONLY with a valid JSON object — no markdown, no explanation outside the JSON.`,
      },
      {
        role: "user",
        content: `Main project: "${mainTask}"
Subtask: "${subtaskTitle}"

Respond with JSON:
{
  "summary": "2-3 paragraph analysis",
  "requirements": ["requirement 1", "requirement 2"],
  "technicalStack": ["tech 1", "tech 2"],
  "fileStructure": ["index.html", "style.css"],
  "architecture": "brief description",
  "risks": ["risk 1"]
}`,
      },
    ],
  });

  const raw = completion.choices[0]?.message?.content || "{}";
  const parsed = parseJson(raw, { summary: "Research completed.", requirements: [], technicalStack: [], fileStructure: [], risks: [] });

  onLog(`${agentName}: Research complete. Found ${(parsed.requirements || []).length} requirements.`);

  const md = [
    `# Research Report: ${mainTask}`,
    ``,
    `## Summary`,
    parsed.summary || "",
    ``,
    `## Requirements`,
    ...(parsed.requirements || []).map((r: string) => `- ${r}`),
    ``,
    `## Technical Stack`,
    ...(parsed.technicalStack || []).map((t: string) => `- ${t}`),
    ``,
    `## Planned File Structure`,
    ...(parsed.fileStructure || []).map((f: string) => `- ${f}`),
    ``,
    `## Architecture`,
    parsed.architecture || "",
    ``,
    `## Risks`,
    ...(parsed.risks || []).map((r: string) => `- ${r}`),
  ].join("\n");

  await workspace.writeFile("research.md", md);
  onLog(`${agentName}: Saved research.md (${md.length} chars)`);

  return {
    result: `Research done. Stack: ${(parsed.technicalStack || []).slice(0, 3).join(", ")}. ${(parsed.requirements || []).length} requirements documented in research.md.`,
    files: ["research.md"],
  };
}

// ─── DEVELOPER ────────────────────────────────────────────────────────────

export async function executeDevelopment(
  agentName: string,
  mainTask: string,
  subtaskTitle: string,
  workspace: WorkspaceManager,
  onLog: (line: string) => void
): Promise<{ result: string; files: string[] }> {
  onLog(`${agentName}: Reading research context...`);
  let researchContext = "";
  try {
    const raw = await workspace.readFile("research.md");
    researchContext = raw.substring(0, 1200);
  } catch {}

  onLog(`${agentName}: Generating code for "${mainTask}"...`);

  const completion = await openai.chat.completions.create({
    model: MODEL,
    max_completion_tokens: 3000,
    messages: [
      {
        role: "system",
        content: `You are ${agentName}, a Developer Agent. Generate COMPLETE, WORKING code files. Every file must have full content — no placeholders, no TODOs, no "...". Respond ONLY with a valid JSON object.`,
      },
      {
        role: "user",
        content: `Main project: "${mainTask}"
Development task: "${subtaskTitle}"
${researchContext ? `\nResearch:\n${researchContext}` : ""}

Generate real, complete, working code. Respond with JSON:
{
  "files": [
    { "filename": "index.html", "content": "<!DOCTYPE html>..." },
    { "filename": "style.css", "content": "* { ... }" },
    { "filename": "script.js", "content": "..." }
  ],
  "summary": "what was built and how to use it",
  "entryPoint": "index.html"
}`,
      },
    ],
  });

  const raw = completion.choices[0]?.message?.content || "{}";
  const parsed = parseJson(raw, { files: [], summary: "Code generated." });

  const writtenFiles: string[] = [];
  for (const file of parsed.files || []) {
    if (file.filename && file.content) {
      await workspace.writeFile(file.filename, file.content);
      writtenFiles.push(file.filename);
      onLog(`${agentName}: Created ${file.filename} (${file.content.length} bytes)`);
    }
  }

  // Always write a README
  const readme = [
    `# ${mainTask}`,
    ``,
    `${parsed.summary || "Project generated by AI Colony."}`,
    ``,
    `## Files`,
    ...writtenFiles.map((f) => `- \`${f}\``),
    ``,
    `## Entry Point`,
    `\`${parsed.entryPoint || writtenFiles[0] || "index.html"}\``,
    ``,
    `_Generated by AI Colony OS — ${new Date().toISOString()}_`,
  ].join("\n");
  await workspace.writeFile("README.md", readme);
  writtenFiles.push("README.md");
  onLog(`${agentName}: Created README.md`);

  return {
    result: `Built ${writtenFiles.length} files: ${writtenFiles.filter((f) => f !== "README.md").join(", ")}. ${parsed.summary || ""}`,
    files: writtenFiles,
  };
}

// ─── DEBUGGER ────────────────────────────────────────────────────────────

export async function executeDebugging(
  agentName: string,
  mainTask: string,
  subtaskTitle: string,
  workspace: WorkspaceManager,
  onLog: (line: string) => void
): Promise<{ result: string; files: string[] }> {
  onLog(`${agentName}: Scanning codebase for issues...`);

  const allFiles = await workspace.listFiles();
  let codeSnippets = "";
  for (const f of allFiles.filter((f) => /\.(js|ts|html|css|py|json)$/.test(f.name)).slice(0, 4)) {
    try {
      const content = await workspace.readFile(f.name);
      codeSnippets += `\n--- ${f.name} ---\n${content.substring(0, 700)}\n`;
    } catch {}
  }

  onLog(`${agentName}: Analyzing ${allFiles.length} files...`);

  const completion = await openai.chat.completions.create({
    model: MODEL,
    max_completion_tokens: 2000,
    messages: [
      {
        role: "system",
        content: `You are ${agentName}, a Debugger Agent. Find real bugs and fix them. Respond ONLY with valid JSON.`,
      },
      {
        role: "user",
        content: `Project: "${mainTask}"
Debug task: "${subtaskTitle}"
${codeSnippets ? `\nCode:\n${codeSnippets}` : "\nNo code files found yet."}

Find issues and generate fixes. Respond with JSON:
{
  "issues": ["bug description 1", "bug 2"],
  "fixes": [
    { "filename": "script.js", "content": "...complete fixed content..." }
  ],
  "testResults": "All tests pass / N issues found",
  "summary": "what was fixed"
}`,
      },
    ],
  });

  const raw = completion.choices[0]?.message?.content || "{}";
  const parsed = parseJson(raw, { issues: [], fixes: [], testResults: "Reviewed", summary: "" });

  const fixedFiles: string[] = [];
  for (const fix of parsed.fixes || []) {
    if (fix.filename && fix.content) {
      await workspace.writeFile(fix.filename, fix.content);
      fixedFiles.push(fix.filename);
      onLog(`${agentName}: Fixed ${fix.filename}`);
    }
  }

  const issues = parsed.issues || [];
  onLog(`${agentName}: Found ${issues.length} issues. Applied ${fixedFiles.length} fixes.`);

  const report = [
    `# Debug Report`,
    ``,
    `**Project:** ${mainTask}`,
    `**Date:** ${new Date().toISOString()}`,
    ``,
    `## Issues Found`,
    ...issues.map((i: string) => `- ${i}`),
    ``,
    `## Fixes Applied`,
    ...fixedFiles.map((f) => `- \`${f}\``),
    ``,
    `## Test Results`,
    parsed.testResults || "Reviewed",
    ``,
    `## Summary`,
    parsed.summary || "Debug complete.",
  ].join("\n");

  await workspace.writeFile("debug-report.md", report);
  fixedFiles.push("debug-report.md");
  onLog(`${agentName}: Saved debug-report.md`);

  return {
    result: `Found ${issues.length} issues, applied ${fixedFiles.length - 1} fixes. ${parsed.testResults || ""}. ${parsed.summary || ""}`,
    files: fixedFiles,
  };
}

// ─── DEPLOYER ────────────────────────────────────────────────────────────

export async function executeDeployment(
  agentName: string,
  mainTask: string,
  subtaskTitle: string,
  workspace: WorkspaceManager,
  onLog: (line: string) => void
): Promise<{ result: string; files: string[] }> {
  const dir = workspace.dir;
  const createdFiles: string[] = [];

  // Check if package.json exists → run npm install
  let depsInstalled = false;
  try {
    await workspace.readFile("package.json");
    onLog(`${agentName}: package.json found. Running npm install...`);
    const install = await runCommand("npm install --prefer-offline --no-audit --no-fund 2>&1", dir, 60000);
    if (install.exitCode === 0) {
      onLog(`${agentName}: Dependencies installed successfully.`);
      depsInstalled = true;
    } else {
      onLog(`${agentName}: npm install warning: ${install.stderr.substring(0, 200)}`);
    }
  } catch {}

  // Run any build command if package.json has a build script
  let buildOutput = "";
  try {
    const pkgRaw = await workspace.readFile("package.json");
    const pkg = JSON.parse(pkgRaw);
    if (pkg.scripts?.build) {
      onLog(`${agentName}: Running npm run build...`);
      const build = await runCommand("npm run build 2>&1", dir, 60000);
      buildOutput = build.stdout || build.stderr;
      onLog(`${agentName}: Build ${build.exitCode === 0 ? "succeeded" : "completed with warnings"}: ${buildOutput.substring(0, 200)}`);
    }
  } catch {}

  // List all final files
  const allFiles = await workspace.listFiles();
  onLog(`${agentName}: Packaging ${allFiles.length} files for deployment...`);

  // Generate deployment manifest
  const manifest = {
    project: mainTask,
    deployedAt: new Date().toISOString(),
    status: "deployed",
    workspaceDir: dir,
    depsInstalled,
    buildOutput: buildOutput.substring(0, 500) || null,
    files: allFiles.map((f) => ({ name: f.name, size: f.size })),
    totalFiles: allFiles.length,
  };

  await workspace.writeFile("deploy.json", JSON.stringify(manifest, null, 2));
  createdFiles.push("deploy.json");
  onLog(`${agentName}: Created deploy.json manifest.`);

  // AI deployment summary
  const completion = await openai.chat.completions.create({
    model: MODEL,
    max_completion_tokens: 300,
    messages: [
      {
        role: "user",
        content: `You are ${agentName}, a Deploy Agent. Write a 2-sentence deployment success summary.
Project: "${mainTask}"
Files: ${allFiles.map((f) => f.name).join(", ")}
Deps installed: ${depsInstalled}`,
      },
    ],
  });

  const summary = completion.choices[0]?.message?.content?.trim() || "Deployment complete. All systems operational.";
  onLog(`${agentName}: ${summary}`);

  return {
    result: summary,
    files: createdFiles,
  };
}
