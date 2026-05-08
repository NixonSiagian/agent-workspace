import TelegramBot from "node-telegram-bot-api";
import { db } from "@workspace/db";
import { agentsTable, tasksTable, worldEventsTable } from "@workspace/db";
import { desc, eq } from "drizzle-orm";

let bot: TelegramBot | null = null;
let chatIds: Set<string> = new Set();

export function initTelegramBot(
  createTaskFn: (title: string, description: string, priority: string) => Promise<{ id: string; title: string }>
) {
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
      const text = msg.text?.trim() || "";

      if (text.startsWith("/start") || text.startsWith("/help")) {
        await bot!.sendMessage(chatId, [
          "🤖 *AI Colony OS — Command Center*",
          "",
          "Available commands:",
          "*/build* [description] — Assign a new task to the colony",
          "*/status* — Colony health & stats",
          "*/agents* — List all agents & their states",
          "*/tasks* — Recent tasks",
          "*/help* — Show this message",
          "",
          "_Example: /build create a portfolio website_",
        ].join("\n"), { parse_mode: "Markdown" });

      } else if (text.startsWith("/build")) {
        const prompt = text.replace(/^\/build\s*/i, "").trim();
        if (!prompt) {
          await bot!.sendMessage(chatId, "⚠️ Usage: `/build your task description`", { parse_mode: "Markdown" });
          return;
        }
        await bot!.sendMessage(chatId, `🚀 Dispatching task to colony: *${prompt}*`, { parse_mode: "Markdown" });
        try {
          const task = await createTaskFn(
            prompt.length > 60 ? prompt.slice(0, 60) + "…" : prompt,
            prompt,
            "medium"
          );
          await bot!.sendMessage(chatId,
            `✅ Task created!\n\n*${task.title}*\nID: \`${task.id}\`\n\nAgents are being assigned...`,
            { parse_mode: "Markdown" }
          );
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Failed to create task: ${err.message || err}`);
        }

      } else if (text.startsWith("/status")) {
        try {
          const agents = await db.select().from(agentsTable);
          const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.createdAt)).limit(5);
          const working = agents.filter(a => !["idle", "sleeping"].includes(a.state || "")).length;
          const sleeping = agents.filter(a => a.state === "sleeping").length;
          const activeTasks = tasks.filter(t => t.status === "in_progress" || t.status === "planning").length;
          const avgEnergy = agents.length ? Math.round(agents.reduce((s, a) => s + (a.energy || 0), 0) / agents.length) : 0;
          const health = avgEnergy > 70 ? "🟢 Healthy" : avgEnergy > 40 ? "🟡 Tired" : "🔴 Critical";

          await bot!.sendMessage(chatId, [
            "📊 *Colony Status*",
            "",
            `${health}`,
            `👥 Agents: ${agents.length} total, ${working} working, ${sleeping} sleeping`,
            `⚡ Avg Energy: ${avgEnergy}%`,
            `📋 Active Tasks: ${activeTasks}`,
            `⏰ Time: ${new Date().toLocaleTimeString()}`,
          ].join("\n"), { parse_mode: "Markdown" });
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
        }

      } else if (text.startsWith("/agents")) {
        try {
          const agents = await db.select().from(agentsTable);
          const STATE_EMOJI: Record<string, string> = {
            idle: "😴", walking: "🚶", coding: "💻", researching: "🔬",
            debugging: "🐛", deploying: "🚀", sleeping: "💤", discussing: "💬",
            planning: "📋", fixing: "🔧",
          };
          const lines = agents.map(a => {
            const emoji = STATE_EMOJI[a.state || "idle"] || "🤖";
            const energy = Math.round(a.energy || 0);
            return `${emoji} *${a.name}* (${a.role}) — ${a.state || "idle"} | ⚡${energy}%`;
          });
          await bot!.sendMessage(chatId, ["👥 *Colony Agents*", "", ...lines].join("\n"), { parse_mode: "Markdown" });
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
        }

      } else if (text.startsWith("/tasks")) {
        try {
          const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.createdAt)).limit(8);
          if (!tasks.length) {
            await bot!.sendMessage(chatId, "📋 No tasks yet. Use `/build [description]` to start one!", { parse_mode: "Markdown" });
            return;
          }
          const STATUS_EMOJI: Record<string, string> = {
            pending: "⏳", planning: "🗺️", in_progress: "⚡", completed: "✅", failed: "❌",
          };
          const lines = tasks.map(t => {
            const emoji = STATUS_EMOJI[t.status || "pending"] || "📋";
            const prog = t.progress != null ? ` ${Math.round(t.progress)}%` : "";
            return `${emoji} *${t.title}*${prog}`;
          });
          await bot!.sendMessage(chatId, ["📋 *Recent Tasks*", "", ...lines].join("\n"), { parse_mode: "Markdown" });
        } catch (err: any) {
          await bot!.sendMessage(chatId, `❌ Error: ${err.message}`);
        }

      } else if (text.startsWith("/")) {
        await bot!.sendMessage(chatId, "❓ Unknown command. Use /help for the list.");
      }
    });

    bot.on("polling_error", (err) => {
      console.error("[Telegram] Polling error:", err.message);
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

export function getTelegramBot() {
  return bot;
}
