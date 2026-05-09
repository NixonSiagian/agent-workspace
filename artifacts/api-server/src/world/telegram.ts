import TelegramBot from "node-telegram-bot-api";
import { db } from "@workspace/db";
import { agentsTable, tasksTable } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { terminalExec, browserFetch } from "./tools.js";
import { getWorkspaceFiles } from "./workspace.js";
import { getPreviewUrl } from "./tools.js";
import { handleApprovalCallback } from "./approvalSystem.js";

let bot: TelegramBot | null = null;
let chatIds: Set<string> = new Set();

export function getTelegramChatIds(): Set<string> { return chatIds; }

type CreateTaskFn = (title: string, description: string, priority: string) => Promise<{ id: string; title: string }>;

export function initTelegramBot(createTaskFn: CreateTaskFn) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.log("[Telegram] TELEGRAM_BOT_TOKEN not set — bot disabled. Add it to env vars to enable.");
    return;
  }

  try {
    bot = new TelegramBot(token, { polling: true });
    console.log("[Telegram] Bot initialized and polling.");

    bot.on("message", async (msg) => {
      const chatId = String(msg.chat.id);
      chatIds.add(chatId);
      const text = (msg.text || "").trim();

      // ── /help ─────────────────────────────────────────────────────────────
      if (text.startsWith("/start") || text.startsWith("/help")) {
        await bot!.sendMessage(chatId, [
          "🤖 *AI Colony OS — Remote Command Center*",
          "",
          "*Build & Execute*",
          "*/build* [description] — Assign a new task to the colony",
          "*/publish* [task-id] — Get the live preview URL for a task",
          "*/run* [command] — Execute a terminal command in the colony",
          "",
          "*🌐 Browser Automation*",
          "*/browse* [url] — Fetch and extract content from a URL",
          "*/automate* [task] — Run autonomous browser automation",
          "",
          "*Status & Monitoring*",
          "*/status* — Colony health & real-time stats",
          "*/agents* — All agents and their current states",
          "*/tasks* — Recent task list with progress",
          "*/workflow* — Current active pipeline",
          "*/logs* [task-id] — Recent execution logs for a task",
          "",
          "_Example: /automate search for MacBook Air prices on Amazon_",
        ].join("\n"), { parse_mode: "Markdown" });

      // ── /build ────────────────────────────────────────────────────────────
      } else if (text.startsWith("/build")) {
        const prompt = text.replace(/^\/build\s*/i, "").trim();
        if (!prompt) {
          await bot!.sendMessage(chatId, "⚠️ Usage: `/build your task description`\n\nExample: `/build create a portfolio website`", { parse_mode: "Markdown" });
          return;
        }
        await bot!.sendMessage(chatId, `🚀 Dispatching task to colony...\n\n*"${prompt.slice(0, 80)}"*\n\nAgents are waking up...`, { parse_mode: "Markdown" });
        try {
          const task = await createTaskFn(
            prompt.length > 60 ? prompt.slice(0, 60) + "…" : prompt,
            prompt,
            "high"
          );
          await bot!.sendMessage(chatId, [
            `✅ *Task Created!*`,
            ``,
            `📋 *${task.title}*`,
            `🆔 ID: \`${task.id}\``,
            ``,
            `ARIA is planning subtasks and assigning agents. You'll be notified when it's done.`,
            ``,
            `Use /logs \`${task.id.slice(0, 8)}\` to watch live progress.`,
          ].join("\n"), { parse_mode: "Markdown" });
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Failed to create task: ${err.message || err}`);
        }

      // ── /publish ─────────────────────────────────────────────────────────
      } else if (text.startsWith("/publish")) {
        const taskIdArg = text.replace(/^\/publish\s*/i, "").trim();
        try {
          let targetId = taskIdArg;
          if (!targetId) {
            // Use most recent completed task
            const tasks = await db.select().from(tasksTable)
              .orderBy(desc(tasksTable.completedAt)).limit(1);
            if (!tasks.length || !tasks[0].completedAt) {
              await bot!.sendMessage(chatId, "⚠️ No completed tasks found. Run `/tasks` to see recent tasks.");
              return;
            }
            targetId = tasks[0].id;
          }
          const task = await db.select().from(tasksTable).where(eq(tasksTable.id, targetId)).limit(1);
          if (!task.length) {
            await bot!.sendMessage(chatId, `❌ Task not found: \`${targetId}\``, { parse_mode: "Markdown" });
            return;
          }
          const t = task[0];
          const files = await getWorkspaceFiles(targetId);
          const htmlFiles = files.filter(f => f.name.endsWith(".html"));
          const previewUrl = getPreviewUrl(targetId, htmlFiles[0]?.name || "index.html");
          await bot!.sendMessage(chatId, [
            `📡 *Published: ${t.title}*`,
            ``,
            htmlFiles.length > 0 ? `🌍 *Preview URL:*\n${previewUrl}` : `📁 ${files.length} files generated (no HTML output)`,
            ``,
            `*Files (${files.length}):*`,
            ...files.slice(0, 8).map(f => `• \`${f.name}\` (${(f.size/1024).toFixed(1)} KB)`),
            files.length > 8 ? `…and ${files.length - 8} more` : "",
          ].filter(Boolean).join("\n"), { parse_mode: "Markdown" });
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
        }

      // ── /run ──────────────────────────────────────────────────────────────
      } else if (text.startsWith("/run")) {
        const cmd = text.replace(/^\/run\s*/i, "").trim();
        if (!cmd) {
          await bot!.sendMessage(chatId, "⚠️ Usage: `/run [command]`\n\nExample: `/run ls /tmp/ai-colony-workspace`", { parse_mode: "Markdown" });
          return;
        }
        // Security: block dangerous commands
        const BLOCKED = ["rm -rf /", "dd if=", ":(){ :|:", "sudo rm", "mkfs", "> /dev/"];
        if (BLOCKED.some(b => cmd.includes(b))) {
          await bot!.sendMessage(chatId, "🚫 That command is blocked for safety.");
          return;
        }
        await bot!.sendMessage(chatId, `💻 Executing: \`${cmd}\`...`, { parse_mode: "Markdown" });
        const logs: string[] = [];
        const result = await terminalExec(cmd, "/tmp", (line) => logs.push(line), 15000);
        const output = (result.stdout || result.stderr || "").slice(0, 1500);
        await bot!.sendMessage(chatId, [
          `${result.exitCode === 0 ? "✅" : "❌"} *Exit code: ${result.exitCode}*`,
          ``,
          output ? "```\n" + output + "\n```" : "_No output_",
        ].join("\n"), { parse_mode: "Markdown" });

      // ── /workflow ─────────────────────────────────────────────────────────
      } else if (text.startsWith("/workflow")) {
        try {
          const tasks = await db.select().from(tasksTable)
            .orderBy(desc(tasksTable.createdAt)).limit(10);
          const active = tasks.filter(t => ["planning", "in_progress"].includes(t.status || ""));
          const recent = tasks.filter(t => ["completed", "failed"].includes(t.status || "")).slice(0, 3);

          const STATUS_ICON: Record<string, string> = {
            pending: "⏳", planning: "🗺️", in_progress: "⚡", completed: "✅", failed: "❌",
          };

          const lines = [
            "🔄 *Active Workflow Pipeline*",
            "",
          ];
          if (active.length === 0) {
            lines.push("_No active tasks. Use /build to start one._");
          } else {
            for (const t of active) {
              const icon = STATUS_ICON[t.status || "pending"] || "📋";
              lines.push(`${icon} *${t.title}*`);
              lines.push(`   └ ${t.status?.replace("_", " ") || "pending"} · ${Math.round(t.progress || 0)}%`);
            }
          }
          if (recent.length > 0) {
            lines.push("", "*Recently Completed:*");
            for (const t of recent) {
              lines.push(`${STATUS_ICON[t.status || "completed"]} ${t.title}`);
            }
          }
          await bot!.sendMessage(chatId, lines.join("\n"), { parse_mode: "Markdown" });
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
        }

      // ── /logs ─────────────────────────────────────────────────────────────
      } else if (text.startsWith("/logs")) {
        const taskIdArg = text.replace(/^\/logs\s*/i, "").trim();
        try {
          let targetTask: any = null;
          if (taskIdArg) {
            const tasks = await db.select().from(tasksTable)
              .orderBy(desc(tasksTable.createdAt)).limit(20);
            targetTask = tasks.find(t => t.id.startsWith(taskIdArg) || t.id === taskIdArg)
              || tasks[0];
          } else {
            const tasks = await db.select().from(tasksTable)
              .orderBy(desc(tasksTable.updatedAt)).limit(1);
            targetTask = tasks[0];
          }
          if (!targetTask) {
            await bot!.sendMessage(chatId, "❌ Task not found.");
            return;
          }
          const logs = Array.isArray(targetTask.logs)
            ? targetTask.logs
            : (typeof targetTask.logs === "string" ? JSON.parse(targetTask.logs || "[]") : []);
          const recentLogs = logs.slice(-15);
          await bot!.sendMessage(chatId, [
            `📋 *Logs: ${targetTask.title}*`,
            `Status: ${targetTask.status} · ${Math.round(targetTask.progress || 0)}%`,
            ``,
            recentLogs.length > 0
              ? "```\n" + recentLogs.join("\n").slice(0, 2500) + "\n```"
              : "_No logs yet..._",
          ].join("\n"), { parse_mode: "Markdown" });
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
        }

      // ── /status ───────────────────────────────────────────────────────────
      } else if (text.startsWith("/status")) {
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
            "📊 *Colony Status*",
            "",
            health,
            `👥 Agents: ${agents.length} total | ${working} working | ${sleeping} sleeping`,
            `⚡ Avg Energy: ${avgEnergy}%`,
            `📋 Active Tasks: ${activeTasks}`,
            `⏰ Time: ${new Date().toLocaleTimeString()}`,
            ``,
            `_Use /workflow to see the task pipeline._`,
          ].join("\n"), { parse_mode: "Markdown" });
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
        }

      // ── /agents ───────────────────────────────────────────────────────────
      } else if (text.startsWith("/agents")) {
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

      // ── /tasks ────────────────────────────────────────────────────────────
      } else if (text.startsWith("/tasks")) {
        try {
          const tasks = await db.select().from(tasksTable)
            .orderBy(desc(tasksTable.createdAt)).limit(8);
          if (!tasks.length) {
            await bot!.sendMessage(chatId, "📋 No tasks yet. Use `/build [description]` to start one!", { parse_mode: "Markdown" });
            return;
          }
          const STATUS_EMOJI: Record<string, string> = {
            pending: "⏳", planning: "🗺️", in_progress: "⚡", completed: "✅", failed: "❌",
          };
          const lines = tasks.map(t => {
            const emoji = STATUS_EMOJI[t.status || "pending"] || "📋";
            const prog = t.progress != null ? ` — ${Math.round(t.progress)}%` : "";
            const id = `\`${t.id.slice(0, 8)}\``;
            return `${emoji} *${t.title.slice(0, 40)}*${prog}\n   └ ${id}`;
          });
          await bot!.sendMessage(chatId, ["📋 *Recent Tasks*", "", ...lines].join("\n"), { parse_mode: "Markdown" });
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
        }

      // ── /browse ───────────────────────────────────────────────────────────
      } else if (text.startsWith("/browse")) {
        const url = text.replace(/^\/browse\s*/i, "").trim();
        if (!url || !url.startsWith("http")) {
          await bot!.sendMessage(chatId, "⚠️ Usage: `/browse https://example.com`", { parse_mode: "Markdown" });
          return;
        }
        await bot!.sendMessage(chatId, `🌐 Fetching *${url}*...`, { parse_mode: "Markdown" });
        try {
          const result = await browserFetch(url);
          const preview = [
            `📄 *${result.title || "No title"}*`,
            `🔗 ${url}`,
            ``,
            result.text ? "```\n" + result.text.slice(0, 1800) + "\n```" : "_No text content extracted._",
          ].join("\n");
          await bot!.sendMessage(chatId, preview, { parse_mode: "Markdown" });
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Failed to fetch: ${err.message}`);
        }

      // ── /automate ─────────────────────────────────────────────────────────
      } else if (text.startsWith("/automate")) {
        const taskDesc = text.replace(/^\/automate\s*/i, "").trim();
        if (!taskDesc) {
          await bot!.sendMessage(chatId, [
            "⚠️ Usage: `/automate [task description]`",
            "",
            "Examples:",
            "• `/automate search for iPhone 15 Pro prices on Amazon`",
            "• `/automate find cheapest flights Jakarta to Bali`",
            "• `/automate research top 5 SaaS tools for project management`",
            "• `/automate book hotel in Bali for 2 nights in December`",
          ].join("\n"), { parse_mode: "Markdown" });
          return;
        }
        await bot!.sendMessage(chatId, [
          `🤖 *Browser Automation Task Created*`,
          ``,
          `🌐 VAULT will execute this browser automation:`,
          `*"${taskDesc.slice(0, 80)}"*`,
          ``,
          `📋 Agents are planning the automation steps...`,
          `⚠️ You will receive an approval request before any form submission.`,
        ].join("\n"), { parse_mode: "Markdown" });
        try {
          const task = await createTaskFn(
            taskDesc.length > 60 ? taskDesc.slice(0, 60) + "…" : taskDesc,
            `BROWSER_AUTOMATION: ${taskDesc}`,
            "high"
          );
          await bot!.sendMessage(chatId, [
            `✅ *Task Created: ${task.id.slice(0, 8)}*`,
            `Use /logs \`${task.id.slice(0, 8)}\` to watch browser automation in real-time.`,
          ].join("\n"), { parse_mode: "Markdown" });
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Failed: ${err.message}`);
        }

      } else if (text.startsWith("/")) {
        await bot!.sendMessage(chatId, "❓ Unknown command. Use /help for the list.");
      }
    });

    // ── Approval callback queries ────────────────────────────────────────────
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
