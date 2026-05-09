import TelegramBot from "node-telegram-bot-api";
import { db } from "@workspace/db";
import { agentsTable, tasksTable } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { terminalExec, browserFetch } from "./tools.js";
import { getWorkspaceFiles, WorkspaceManager } from "./workspace.js";
import { getPreviewUrl } from "./tools.js";
import { handleApprovalCallback } from "./approvalSystem.js";
import { openai } from "@workspace/integrations-openai-ai-server";
import fs from "fs/promises";

let bot: TelegramBot | null = null;
let chatIds: Set<string> = new Set();

export function getTelegramChatIds(): Set<string> { return chatIds; }

type CreateTaskFn = (title: string, description: string, priority: string) => Promise<{ id: string; title: string }>;

// ─── ZIP + File Delivery ─────────────────────────────────────────────────────

export async function sendWorkspaceFiles(chatId: string, taskId: string, taskTitle: string): Promise<void> {
  if (!bot) return;
  const ws = new WorkspaceManager(taskId);
  const files = await ws.listFiles().catch(() => [] as Array<{ name: string; size: number }>);
  if (files.length === 0) {
    await bot.sendMessage(chatId, "📭 No files generated yet for this task.");
    return;
  }

  const textFiles = files.filter(f => /\.(md|txt|html|json|xml|csv)$/i.test(f.name));
  const contentFiles = files.filter(f => /\.(md|txt)$/i.test(f.name));

  for (const f of contentFiles.slice(0, 3)) {
    try {
      const content = await ws.readFile(f.name);
      if (content.length < 3800) {
        await bot.sendMessage(chatId, [
          `📄 *${f.name}*`, "", "```", content.slice(0, 3500), "```",
        ].join("\n"), { parse_mode: "Markdown" });
        await new Promise(r => setTimeout(r, 400));
      }
    } catch {}
  }

  try {
    const zipPath = `/tmp/colony-output-${taskId.slice(0, 8)}.zip`;
    const { exitCode } = await terminalExec(
      `cd /tmp/ai-colony-workspace && zip -r ${zipPath} ${taskId}/ 2>&1`,
      "/tmp", undefined, 30000
    );
    if (exitCode === 0) {
      await bot.sendDocument(chatId, zipPath, {}, {
        filename: `${taskTitle.slice(0, 30).replace(/[^a-zA-Z0-9-_]/g, "-")}-output.zip`,
        contentType: "application/zip",
      });
      await bot.sendMessage(chatId, [
        `✅ *${files.length} files delivered!*`, "",
        ...files.map(f => `• \`${f.name}\` (${(f.size / 1024).toFixed(1)} KB)`).slice(0, 12),
        files.length > 12 ? `…and ${files.length - 12} more` : "",
      ].filter(Boolean).join("\n"), { parse_mode: "Markdown" });
      fs.unlink(zipPath).catch(() => {});
    } else {
      for (const f of textFiles.slice(0, 5)) {
        try {
          const content = await ws.readFile(f.name);
          await bot.sendDocument(chatId, Buffer.from(content, "utf-8"), {}, {
            filename: f.name, contentType: "text/plain",
          });
          await new Promise(r => setTimeout(r, 300));
        } catch {}
      }
    }
  } catch (err: any) {
    await bot.sendMessage(chatId, `⚠️ Could not zip files: ${err.message}`);
  }
}

// ─── Bot Init ────────────────────────────────────────────────────────────────

export function initTelegramBot(createTaskFn: CreateTaskFn) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.log("[Telegram] TELEGRAM_BOT_TOKEN not set — bot disabled.");
    return;
  }

  try {
    bot = new TelegramBot(token, { polling: true });
    console.log("[Telegram] Bot initialized and polling.");

    // ── Message router ───────────────────────────────────────────────────────
    bot.on("message", async (msg) => {
      const chatId = String(msg.chat.id);
      chatIds.add(chatId);
      const text = (msg.text || "").trim();
      if (!text) return;

      // ── Command detection ─────────────────────────────────────────────────
      // Handles /cmd, /cmd@botname, /cmd arg, /cmd@botname arg
      const isCommand = text.startsWith("/");
      const cmdToken = isCommand
        ? text.split(/\s+/)[0].replace(/^\//, "").replace(/@.*$/, "").toLowerCase()
        : "";
      const cmdArg = isCommand
        ? text.slice(text.indexOf(cmdToken) + cmdToken.length + 1).trim()
        : text;

      // ═══════════════════════════════════════════════════════════════════════
      // BRANCH 1: SLASH COMMANDS — always direct to command handlers
      // ═══════════════════════════════════════════════════════════════════════
      if (isCommand) {
        switch (cmdToken) {

          // ── /help | /start | /menu ─────────────────────────────────────────
          case "help":
          case "start":
          case "menu": {
            await bot!.sendMessage(chatId, [
              "🤖 *AI Colony OS — Command Center*",
              "",
              "*📋 System Commands*",
              "*/help* — Show this menu",
              "*/status* — Colony health & live stats",
              "*/agents* — All agents and states",
              "*/logs* [task-id] — Execution logs",
              "*/tasks* — Recent task list",
              "*/projects* — Same as /tasks",
              "*/workflow* — Active pipeline view",
              "*/workspace* [task-id] — List workspace files",
              "",
              "*⚡ Build & Execute*",
              "*/build* [description] — Assign a new task",
              "*/publish* [task-id] — Get the live preview URL",
              "*/files* [task-id] — Download output as ZIP",
              "*/run* [command] — Execute a terminal command",
              "",
              "*🌐 Browser Automation*",
              "*/browse* [url] — Fetch and extract from a URL",
              "*/automate* [task] — Run autonomous browser automation",
              "",
              "*🧺 Hampers Business Suite*",
              "*/hampers* — Show full hampers command menu",
              "*/caption* [product] — Instagram caption pack",
              "*/tiktok* [product] — TikTok hook scripts",
              "*/hashtags* [topic] — Hashtag strategy sets",
              "*/article* [topic] — SEO article + meta tags",
              "*/competitor* [niche] — Competitor analysis",
              "*/trends* [topic] — Market trends report",
              "*/brand* [concept] — Brand design system",
              "",
              "_Tip: Send any plain text to create an AI task automatically._",
            ].join("\n"), { parse_mode: "Markdown" });
            break;
          }

          // ── /status ───────────────────────────────────────────────────────
          case "status": {
            try {
              const agents = await db.select().from(agentsTable);
              const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.createdAt)).limit(5);
              const working = agents.filter(a => !["idle", "sleeping"].includes(a.state || "")).length;
              const sleeping = agents.filter(a => a.state === "sleeping").length;
              const activeTasks = tasks.filter(t => t.status === "in_progress" || t.status === "planning").length;
              const avgEnergy = agents.length
                ? Math.round(agents.reduce((s, a) => s + (a.energy || 0), 0) / agents.length)
                : 0;
              const health = avgEnergy > 70 ? "🟢 Healthy" : avgEnergy > 40 ? "🟡 Tired" : "🔴 Critical";
              await bot!.sendMessage(chatId, [
                "📊 *Colony Status*", "",
                health,
                `👥 Agents: ${agents.length} total | ${working} working | ${sleeping} sleeping`,
                `⚡ Avg Energy: ${avgEnergy}%`,
                `📋 Active Tasks: ${activeTasks}`,
                `⏰ Time: ${new Date().toLocaleTimeString()}`,
                "",
                "_Use /workflow for pipeline · /agents for full agent list_",
              ].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
            }
            break;
          }

          // ── /agents ───────────────────────────────────────────────────────
          case "agents": {
            try {
              const agents = await db.select().from(agentsTable);
              const STATE_EMOJI: Record<string, string> = {
                idle: "😴", walking: "🚶", coding: "💻", researching: "🔬",
                debugging: "🐛", deploying: "🚀", sleeping: "💤", discussing: "💬",
                planning: "📋", fixing: "🔧", publishing: "📡", seo: "🔎", browsing: "🌐",
              };
              const lines = agents.map(a => {
                const emoji = STATE_EMOJI[a.state || "idle"] || "🤖";
                return `${emoji} *${a.name}* (${a.role}) — ${a.state || "idle"} | ⚡${Math.round(a.energy || 0)}%`;
              });
              await bot!.sendMessage(chatId, ["👥 *Colony Agents*", "", ...lines].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
            }
            break;
          }

          // ── /logs ─────────────────────────────────────────────────────────
          case "logs": {
            try {
              let targetTask: any = null;
              if (cmdArg) {
                const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.createdAt)).limit(30);
                targetTask = tasks.find(t => t.id.startsWith(cmdArg) || t.id === cmdArg) || tasks[0];
              } else {
                const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.updatedAt)).limit(1);
                targetTask = tasks[0];
              }
              if (!targetTask) {
                await bot!.sendMessage(chatId, "❌ No tasks found. Use /tasks to see recent tasks.");
                break;
              }
              const logs = Array.isArray(targetTask.logs)
                ? targetTask.logs
                : (typeof targetTask.logs === "string" ? JSON.parse(targetTask.logs || "[]") : []);
              const recentLogs = logs.slice(-15);
              await bot!.sendMessage(chatId, [
                `📋 *Logs: ${targetTask.title}*`,
                `Status: ${targetTask.status} · ${Math.round(targetTask.progress || 0)}%`,
                "",
                recentLogs.length > 0
                  ? "```\n" + recentLogs.join("\n").slice(0, 2500) + "\n```"
                  : "_No logs yet..._",
              ].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
            }
            break;
          }

          // ── /tasks | /projects ────────────────────────────────────────────
          case "tasks":
          case "projects": {
            try {
              const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.createdAt)).limit(8);
              if (!tasks.length) {
                await bot!.sendMessage(chatId, "📋 No tasks yet. Use `/build [description]` to start one!", { parse_mode: "Markdown" });
                break;
              }
              const STATUS_EMOJI: Record<string, string> = {
                pending: "⏳", planning: "🗺️", in_progress: "⚡", completed: "✅", failed: "❌",
              };
              const lines = tasks.map(t => {
                const emoji = STATUS_EMOJI[t.status || "pending"] || "📋";
                const prog = t.progress != null ? ` — ${Math.round(t.progress)}%` : "";
                return `${emoji} *${t.title.slice(0, 40)}*${prog}\n   └ \`${t.id.slice(0, 8)}\``;
              });
              await bot!.sendMessage(chatId, ["📋 *Recent Tasks*", "", ...lines].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
            }
            break;
          }

          // ── /workflow ─────────────────────────────────────────────────────
          case "workflow": {
            try {
              const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.createdAt)).limit(10);
              const active = tasks.filter(t => ["planning", "in_progress"].includes(t.status || ""));
              const recent = tasks.filter(t => ["completed", "failed"].includes(t.status || "")).slice(0, 3);
              const ICON: Record<string, string> = {
                pending: "⏳", planning: "🗺️", in_progress: "⚡", completed: "✅", failed: "❌",
              };
              const lines = ["🔄 *Active Workflow Pipeline*", ""];
              if (active.length === 0) {
                lines.push("_No active tasks. Send any text or use /build to start one._");
              } else {
                for (const t of active) {
                  lines.push(`${ICON[t.status || "pending"] || "📋"} *${t.title}*`);
                  lines.push(`   └ ${t.status?.replace("_", " ") || "pending"} · ${Math.round(t.progress || 0)}%`);
                }
              }
              if (recent.length > 0) {
                lines.push("", "*Recently Completed:*");
                for (const t of recent) lines.push(`${ICON[t.status || "completed"]} ${t.title}`);
              }
              await bot!.sendMessage(chatId, lines.join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
            }
            break;
          }

          // ── /workspace ────────────────────────────────────────────────────
          case "workspace": {
            try {
              let targetTask: any = null;
              if (cmdArg) {
                const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.createdAt)).limit(30);
                targetTask = tasks.find(t => t.id.startsWith(cmdArg) || t.id === cmdArg);
              }
              if (!targetTask) {
                const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.completedAt)).limit(1);
                targetTask = tasks[0];
              }
              if (!targetTask) {
                await bot!.sendMessage(chatId, "❌ No tasks found. Use /tasks to see recent tasks.");
                break;
              }
              const files = await getWorkspaceFiles(targetTask.id);
              if (!files.length) {
                await bot!.sendMessage(chatId, `📭 No files yet for *${targetTask.title.slice(0, 40)}*`, { parse_mode: "Markdown" });
                break;
              }
              const EXT_ICON: Record<string, string> = { md: "📝", html: "🌐", json: "📋", txt: "📄", css: "🎨", js: "⚡", ts: "🔷" };
              await bot!.sendMessage(chatId, [
                `📁 *Workspace: ${targetTask.title.slice(0, 40)}*`,
                `Status: ${targetTask.status} · \`${targetTask.id.slice(0, 8)}\``,
                "",
                ...files.slice(0, 15).map(f => {
                  const ext = f.name.split(".").pop() || "";
                  return `${EXT_ICON[ext] || "📁"} \`${f.name}\` — ${(f.size / 1024).toFixed(1)} KB`;
                }),
                files.length > 15 ? `…and ${files.length - 15} more` : "",
                "",
                `Use */files \`${targetTask.id.slice(0, 8)}\`* to download as ZIP.`,
              ].filter(Boolean).join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
            }
            break;
          }

          // ── /build ────────────────────────────────────────────────────────
          case "build": {
            if (!cmdArg) {
              await bot!.sendMessage(chatId,
                "⚠️ Usage: `/build your task description`\n\nExample: `/build create a portfolio website`\n\n_Tip: You can also just send plain text._",
                { parse_mode: "Markdown" });
              break;
            }
            await bot!.sendMessage(chatId, `🚀 Dispatching task...\n\n*"${cmdArg.slice(0, 80)}"*`, { parse_mode: "Markdown" });
            try {
              const task = await createTaskFn(
                cmdArg.length > 60 ? cmdArg.slice(0, 60) + "…" : cmdArg,
                cmdArg, "high"
              );
              await bot!.sendMessage(chatId, [
                `✅ *Task Created!*`, "",
                `📋 *${task.title}*`,
                `🆔 \`${task.id.slice(0, 8)}\``, "",
                `ARIA is planning subtasks and assigning agents.`,
                `Use /logs \`${task.id.slice(0, 8)}\` to watch live progress.`,
              ].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Failed: ${err.message}`);
            }
            break;
          }

          // ── /publish ──────────────────────────────────────────────────────
          case "publish": {
            try {
              let targetId = cmdArg;
              if (!targetId) {
                const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.completedAt)).limit(1);
                if (!tasks.length || !tasks[0].completedAt) {
                  await bot!.sendMessage(chatId, "⚠️ No completed tasks found. Use /tasks to see recent tasks.");
                  break;
                }
                targetId = tasks[0].id;
              }
              const task = await db.select().from(tasksTable).where(eq(tasksTable.id, targetId)).limit(1);
              if (!task.length) {
                await bot!.sendMessage(chatId, `❌ Task not found: \`${targetId}\``, { parse_mode: "Markdown" });
                break;
              }
              const t = task[0];
              const files = await getWorkspaceFiles(targetId);
              const htmlFiles = files.filter(f => f.name.endsWith(".html"));
              const previewUrl = getPreviewUrl(targetId, htmlFiles[0]?.name || "index.html");
              await bot!.sendMessage(chatId, [
                `📡 *Published: ${t.title}*`, "",
                htmlFiles.length > 0 ? `🌍 *Preview:*\n${previewUrl}` : `📁 ${files.length} files (no HTML output)`,
                "",
                `*Files (${files.length}):*`,
                ...files.slice(0, 8).map(f => `• \`${f.name}\` (${(f.size / 1024).toFixed(1)} KB)`),
                files.length > 8 ? `…and ${files.length - 8} more` : "",
              ].filter(Boolean).join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
            }
            break;
          }

          // ── /files ────────────────────────────────────────────────────────
          case "files": {
            try {
              let targetTask: any = null;
              if (cmdArg) {
                const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.createdAt)).limit(30);
                targetTask = tasks.find(t => t.id.startsWith(cmdArg) || t.id === cmdArg);
              }
              if (!targetTask) {
                const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.completedAt)).limit(1);
                targetTask = tasks[0];
              }
              if (!targetTask) {
                await bot!.sendMessage(chatId, "❌ No completed tasks found. Use /tasks to see recent tasks.");
                break;
              }
              if (targetTask.status !== "completed") {
                await bot!.sendMessage(chatId, [
                  `⏳ Task *${targetTask.title.slice(0, 40)}* is still ${targetTask.status} (${Math.round(targetTask.progress || 0)}%).`,
                  `Try again when it's completed.`,
                ].join("\n"), { parse_mode: "Markdown" });
                break;
              }
              await bot!.sendMessage(chatId, `📦 Packaging files for *${targetTask.title.slice(0, 40)}*...`, { parse_mode: "Markdown" });
              await sendWorkspaceFiles(chatId, targetTask.id, targetTask.title);
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
            }
            break;
          }

          // ── /run ──────────────────────────────────────────────────────────
          case "run": {
            if (!cmdArg) {
              await bot!.sendMessage(chatId, "⚠️ Usage: `/run [command]`\n\nExample: `/run ls /tmp/ai-colony-workspace`", { parse_mode: "Markdown" });
              break;
            }
            const BLOCKED = ["rm -rf /", "dd if=", ":(){ :|:", "sudo rm", "mkfs", "> /dev/"];
            if (BLOCKED.some(b => cmdArg.includes(b))) {
              await bot!.sendMessage(chatId, "🚫 That command is blocked for safety.");
              break;
            }
            await bot!.sendMessage(chatId, `💻 Running: \`${cmdArg}\`...`, { parse_mode: "Markdown" });
            const result = await terminalExec(cmdArg, "/tmp", undefined, 15000);
            const output = (result.stdout || result.stderr || "").slice(0, 1500);
            await bot!.sendMessage(chatId, [
              `${result.exitCode === 0 ? "✅" : "❌"} *Exit ${result.exitCode}*`, "",
              output ? "```\n" + output + "\n```" : "_No output_",
            ].join("\n"), { parse_mode: "Markdown" });
            break;
          }

          // ── /browse ───────────────────────────────────────────────────────
          case "browse": {
            if (!cmdArg || !cmdArg.startsWith("http")) {
              await bot!.sendMessage(chatId, "⚠️ Usage: `/browse https://example.com`", { parse_mode: "Markdown" });
              break;
            }
            await bot!.sendMessage(chatId, `🌐 Fetching *${cmdArg}*...`, { parse_mode: "Markdown" });
            try {
              const fetched = await browserFetch(cmdArg);
              await bot!.sendMessage(chatId, [
                `📄 *${fetched.title || "No title"}*`,
                `🔗 ${cmdArg}`, "",
                fetched.text ? "```\n" + fetched.text.slice(0, 1800) + "\n```" : "_No text extracted._",
              ].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Failed to fetch: ${err.message}`);
            }
            break;
          }

          // ── /automate ─────────────────────────────────────────────────────
          case "automate": {
            if (!cmdArg) {
              await bot!.sendMessage(chatId, [
                "⚠️ Usage: `/automate [task description]`", "",
                "Examples:",
                "• `/automate search for iPhone 15 Pro prices on Amazon`",
                "• `/automate find cheapest flights Jakarta to Bali`",
              ].join("\n"), { parse_mode: "Markdown" });
              break;
            }
            await bot!.sendMessage(chatId, [
              `🤖 *Browser Automation Started*`, "",
              `🌐 VAULT will execute: *"${cmdArg.slice(0, 80)}"*`,
              `⚠️ Approval required before any form submission.`,
            ].join("\n"), { parse_mode: "Markdown" });
            try {
              const task = await createTaskFn(
                cmdArg.length > 60 ? cmdArg.slice(0, 60) + "…" : cmdArg,
                `BROWSER_AUTOMATION: ${cmdArg}`, "high"
              );
              await bot!.sendMessage(chatId,
                `✅ *Task \`${task.id.slice(0, 8)}\` created*\nUse /logs \`${task.id.slice(0, 8)}\` to watch progress.`,
                { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Failed: ${err.message}`);
            }
            break;
          }

          // ── /hampers ──────────────────────────────────────────────────────
          case "hampers": {
            await bot!.sendMessage(chatId, [
              "🧺 *AI Colony — Hampers Business Suite*",
              "",
              "*Social Media (NOVA)*",
              "*/caption* [product] — 4 Instagram caption variations",
              "*/tiktok* [product] — 3 TikTok hook + video concepts",
              "*/hashtags* [topic] — Full hashtag strategy (5 sets)",
              "",
              "*Content & SEO (ECHO)*",
              "*/article* [topic] — SEO article + meta tags",
              "",
              "*Research (SAGE)*",
              "*/competitor* [brand/niche] — Competitor analysis report",
              "*/trends* [topic] — Market trends & opportunities",
              "",
              "*Design (PIXEL)*",
              "*/brand* [concept] — Brand palette + visual guidelines",
              "",
              "*File Delivery*",
              "*/files* [task-id] — Download workspace output as ZIP",
              "*/workspace* [task-id] — List files without downloading",
              "",
              "_Example: /caption Ramadan gift hamper premium_",
            ].join("\n"), { parse_mode: "Markdown" });
            break;
          }

          // ── /caption ──────────────────────────────────────────────────────
          case "caption": {
            const product = cmdArg || "premium gift hamper";
            await bot!.sendMessage(chatId, `📸 NOVA is writing Instagram captions for *"${product}"*...`, { parse_mode: "Markdown" });
            try {
              const task = await createTaskFn(
                `Instagram captions: ${product.slice(0, 40)}`,
                `HAMPERS_SOCIAL: Create 4 Instagram caption variations for: "${product}". Include emotional, urgency, storytelling, and educational styles. Generate hashtag sets. Focus on premium hampers gifting brand.`,
                "high"
              );
              await bot!.sendMessage(chatId, [
                `✅ *Task \`${task.id.slice(0, 8)}\` created*`,
                `NOVA is crafting captions. Includes: 4 variations, hashtag sets, 7-day calendar.`,
                `Use /files \`${task.id.slice(0, 8)}\` to download when done.`,
              ].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Failed: ${err.message}`);
            }
            break;
          }

          // ── /tiktok ───────────────────────────────────────────────────────
          case "tiktok": {
            const product = cmdArg || "gift hamper unboxing";
            await bot!.sendMessage(chatId, `🎬 NOVA is scripting TikTok hooks for *"${product}"*...`, { parse_mode: "Markdown" });
            try {
              const task = await createTaskFn(
                `TikTok hooks: ${product.slice(0, 40)}`,
                `HAMPERS_SOCIAL: Create 3 viral TikTok hook scripts and full video concepts for: "${product}". Include different trend formats (POV, unboxing, storytelling). Hampers gifting brand.`,
                "high"
              );
              await bot!.sendMessage(chatId, [
                `✅ *Task \`${task.id.slice(0, 8)}\` created*`,
                `Includes: 3 hooks (15s/30s/60s) + full video concepts.`,
                `Use /files \`${task.id.slice(0, 8)}\` to download.`,
              ].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Failed: ${err.message}`);
            }
            break;
          }

          // ── /hashtags ─────────────────────────────────────────────────────
          case "hashtags": {
            const topic = cmdArg || "hampers gifting Indonesia";
            await bot!.sendMessage(chatId, `#️⃣ NOVA is building hashtag strategy for *"${topic}"*...`, { parse_mode: "Markdown" });
            try {
              const task = await createTaskFn(
                `Hashtag strategy: ${topic.slice(0, 40)}`,
                `HAMPERS_SOCIAL: Build a complete hashtag strategy for: "${topic}". Include 5 sets: primary, niche, trending, local, engagement. Ready-to-copy combo sets. Hampers gifting brand Indonesia.`,
                "medium"
              );
              await bot!.sendMessage(chatId, [
                `✅ *Task \`${task.id.slice(0, 8)}\` created*`,
                `Includes: 5 hashtag sets + combo sets + best posting times.`,
                `Use /files \`${task.id.slice(0, 8)}\` to download.`,
              ].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Failed: ${err.message}`);
            }
            break;
          }

          // ── /article ──────────────────────────────────────────────────────
          case "article": {
            const topic = cmdArg || "best gift hampers in Indonesia";
            await bot!.sendMessage(chatId, `✍️ ECHO is writing an SEO article on *"${topic}"*...`, { parse_mode: "Markdown" });
            try {
              const task = await createTaskFn(
                `SEO article: ${topic.slice(0, 40)}`,
                `HAMPERS_CONTENT: Write a full SEO-optimized article about: "${topic}". Include meta tags, schema markup, FAQs, internal link suggestions. Indonesia e-commerce market for premium hampers gifting.`,
                "high"
              );
              await bot!.sendMessage(chatId, [
                `✅ *Task \`${task.id.slice(0, 8)}\` created*`,
                `ECHO is writing your SEO article (~1200 words) + meta tags + FAQs.`,
                `Use /files \`${task.id.slice(0, 8)}\` to download.`,
              ].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Failed: ${err.message}`);
            }
            break;
          }

          // ── /competitor ───────────────────────────────────────────────────
          case "competitor": {
            const niche = cmdArg || "hampers gift baskets Indonesia";
            await bot!.sendMessage(chatId, `🔬 SAGE is analyzing competitors for *"${niche}"*...`, { parse_mode: "Markdown" });
            try {
              const task = await createTaskFn(
                `Competitor analysis: ${niche.slice(0, 40)}`,
                `HAMPERS_MARKETING: Research and analyze competitors in: "${niche}". Identify key players, pricing, strengths, weaknesses, market gaps. Indonesia hampers/gifting market. Actionable insights.`,
                "high"
              );
              await bot!.sendMessage(chatId, [
                `✅ *Task \`${task.id.slice(0, 8)}\` created*`,
                `SAGE is analyzing 5+ competitors: profiles, pricing, opportunities.`,
                `Use /files \`${task.id.slice(0, 8)}\` to download.`,
              ].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Failed: ${err.message}`);
            }
            break;
          }

          // ── /trends ───────────────────────────────────────────────────────
          case "trends": {
            const topic = cmdArg || "gift hampers market Indonesia 2024";
            await bot!.sendMessage(chatId, `📈 SAGE is researching market trends for *"${topic}"*...`, { parse_mode: "Markdown" });
            try {
              const task = await createTaskFn(
                `Market trends: ${topic.slice(0, 40)}`,
                `HAMPERS_MARKETING: Research current trends for: "${topic}". Market sizing, trending products, customer segments, seasonal patterns. Indonesia gifting/hampers market. Actionable insights.`,
                "medium"
              );
              await bot!.sendMessage(chatId, [
                `✅ *Task \`${task.id.slice(0, 8)}\` created*`,
                `SAGE is mapping market trends, sizing & segments.`,
                `Use /files \`${task.id.slice(0, 8)}\` to download.`,
              ].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Failed: ${err.message}`);
            }
            break;
          }

          // ── /brand ────────────────────────────────────────────────────────
          case "brand": {
            const concept = cmdArg || "premium hampers gift brand";
            await bot!.sendMessage(chatId, `🎨 PIXEL is designing brand guidelines for *"${concept}"*...`, { parse_mode: "Markdown" });
            try {
              const task = await createTaskFn(
                `Brand design: ${concept.slice(0, 40)}`,
                `HAMPERS_DESIGN: Create a full brand design system for: "${concept}". Color palette, typography, visual style, AI image prompts, packaging ideas. Premium hampers gifting brand.`,
                "high"
              );
              await bot!.sendMessage(chatId, [
                `✅ *Task \`${task.id.slice(0, 8)}\` created*`,
                `PIXEL is crafting: palette + typography + image prompts + packaging.`,
                `Use /files \`${task.id.slice(0, 8)}\` to download.`,
              ].join("\n"), { parse_mode: "Markdown" });
            } catch (err: any) {
              await bot!.sendMessage(chatId, `❌ Failed: ${err.message}`);
            }
            break;
          }

          // ── Unknown command ───────────────────────────────────────────────
          default: {
            await bot!.sendMessage(chatId, [
              `❓ Unknown command: \`/${cmdToken}\``, "",
              `Use /help for the full command list, or /hampers for the business suite.`,
            ].join("\n"), { parse_mode: "Markdown" });
            break;
          }

        } // end switch

      // ═══════════════════════════════════════════════════════════════════════
      // BRANCH 2: PLAIN TEXT → Conversational AI Business Assistant
      // Natural questions/ideas get AI chat; explicit build requests get tasks
      // ═══════════════════════════════════════════════════════════════════════
      } else {
        // Detect if the message is an explicit automation/build request
        const buildKeywords = /^(build|create|make|generate|write|research|analyze|design|develop|launch|set up|draft|produce|optimize|find me|get me)\b/i;
        const isExplicitBuild = buildKeywords.test(text.trim()) && text.length > 15;

        if (isExplicitBuild) {
          // Treat as a build task
          await bot!.sendMessage(chatId, `🚀 Got it — dispatching to the colony...\n\n*"${text.slice(0, 80)}"*`, { parse_mode: "Markdown" });
          try {
            const task = await createTaskFn(
              text.length > 60 ? text.slice(0, 60) + "…" : text,
              text, "high"
            );
            await bot!.sendMessage(chatId, [
              `✅ *Task Created!*`, "",
              `📋 *${task.title}*`,
              `🆔 \`${task.id.slice(0, 8)}\``, "",
              `ARIA is breaking this into subtasks and assigning agents.`,
              `Use /logs \`${task.id.slice(0, 8)}\` to watch live progress.`,
              `Files will be sent automatically when done.`,
            ].join("\n"), { parse_mode: "Markdown" });
          } catch (err: any) {
            await bot!.sendMessage(chatId, `❌ Failed to create task: ${err.message}`);
          }
        } else {
          // Conversational AI mode — respond like a smart business assistant
          try {
            const completion = await openai.chat.completions.create({
              model: "gpt-4o-mini",
              max_completion_tokens: 400,
              messages: [
                {
                  role: "system",
                  content: [
                    "You are the AI Colony OS assistant — a smart, warm, and practical AI business advisor for a premium hampers gift basket company in Indonesia.",
                    "",
                    "Your personality: Professional, creative, actionable. You speak like a knowledgeable business partner.",
                    "You help with: branding, social media, packaging, SEO, competitor research, content, pricing, seasonal campaigns.",
                    "",
                    "Your AI agent team:",
                    "• ARIA — Strategy & planning",
                    "• SAGE — Research & competitor analysis",
                    "• ECHO — Copywriting & SEO articles",
                    "• NOVA — Social media captions, TikTok, hashtags",
                    "• PIXEL — Design & branding",
                    "• BOLT — Tech & automation",
                    "• GLITCH — SEO optimization",
                    "• NEXUS — Publishing & deployment",
                    "• VAULT — Browser automation",
                    "",
                    "Format your reply:",
                    "- Keep it under 250 words",
                    "- Use bullet points for lists",
                    "- Bold *key terms* with asterisks",
                    "- End with ONE specific actionable suggestion",
                    "- If an agent can execute this, mention the command: `/build [task]` or the specific hampers command",
                  ].join("\n"),
                },
                { role: "user", content: text },
              ],
            });

            const reply = completion.choices[0]?.message?.content?.trim()
              || "I'm not sure how to help with that. Try /help for a list of commands or /hampers for the business suite.";

            await bot!.sendMessage(chatId, reply, { parse_mode: "Markdown" });
          } catch (err: any) {
            // Fallback if AI fails — acknowledge and offer commands
            await bot!.sendMessage(chatId, [
              `💬 Received your message.`,
              ``,
              `I can help you with the hampers business! Try:`,
              `• /hampers — full business command suite`,
              `• /caption [product] — Instagram captions`,
              `• /tiktok [product] — TikTok scripts`,
              `• /build [task] — assign any task to the colony`,
              `• /help — full command list`,
            ].join("\n"), { parse_mode: "Markdown" });
          }
        }
      }
    }); // end bot.on("message")

    // ── Approval callback queries ─────────────────────────────────────────────
    bot.on("callback_query", (callbackQuery) => {
      if (!callbackQuery.data) return;
      const handled = handleApprovalCallback(bot!, callbackQuery);
      if (!handled) {
        bot!.answerCallbackQuery(callbackQuery.id, { text: "⚠️ Unknown action." }).catch(() => {});
      }
    });

    bot.on("polling_error", (err) => {
      console.error("[Telegram] Polling error:", (err as any).message);
    });

  } catch (err: any) {
    console.error("[Telegram] Failed to init bot:", err.message);
    bot = null;
  }
}

// ─── Notifications ───────────────────────────────────────────────────────────

export async function sendTelegramNotification(message: string) {
  if (!bot || chatIds.size === 0) return;
  for (const chatId of chatIds) {
    try {
      await bot.sendMessage(chatId, message, { parse_mode: "Markdown" });
    } catch (err: any) {
      if (err.message?.includes("bot was blocked") || err.message?.includes("chat not found")) {
        chatIds.delete(chatId);
      }
    }
  }
}

export function getTelegramBot() { return bot; }
