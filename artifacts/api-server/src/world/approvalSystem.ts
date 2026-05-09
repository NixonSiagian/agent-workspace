import { nanoid } from "nanoid";
import TelegramBot from "node-telegram-bot-api";

export interface PendingApproval {
  approvalId: string;
  taskId: string;
  agentName: string;
  summary: string;
  data: Record<string, any>;
  resolve: (approved: boolean) => void;
  timeout: ReturnType<typeof setTimeout>;
  messageIds: Array<{ chatId: string; messageId: number }>;
}

const pendingApprovals = new Map<string, PendingApproval>();

export async function requestApproval(
  bot: TelegramBot | null,
  chatIds: Set<string>,
  taskId: string,
  agentName: string,
  summary: string,
  data: Record<string, any> = {},
  timeoutMs = 120000
): Promise<boolean> {
  if (!bot || chatIds.size === 0) {
    // No Telegram — auto-cancel for safety
    console.log(`[Approval] No Telegram bot — auto-cancelling approval for: ${summary}`);
    return false;
  }

  return new Promise<boolean>((resolve) => {
    const approvalId = nanoid(8);
    const messageIds: Array<{ chatId: string; messageId: number }> = [];

    const timeout = setTimeout(() => {
      pendingApprovals.delete(approvalId);
      // Edit all messages to show timeout
      for (const { chatId, messageId } of messageIds) {
        bot.editMessageText(
          `⏰ *APPROVAL TIMED OUT*\n\n${summary}\n\n_No response received. Action cancelled._`,
          { chat_id: chatId, message_id: messageId, parse_mode: "Markdown" }
        ).catch(() => {});
      }
      resolve(false);
    }, timeoutMs);

    pendingApprovals.set(approvalId, {
      approvalId, taskId, agentName, summary, data, resolve, timeout, messageIds,
    });

    const dataLines = Object.entries(data)
      .filter(([, v]) => v != null && v !== "")
      .map(([k, v]) => `• *${k}:* ${v}`)
      .join("\n");

    const text = [
      `⚠️ *BROWSER AUTOMATION — APPROVAL REQUIRED*`,
      ``,
      `🤖 Agent: *${agentName}*`,
      ``,
      `*Summary:*`,
      summary,
      dataLines ? `\n*Details:*\n${dataLines}` : ``,
      ``,
      `⏱ Expires in 2 minutes. No response = auto-cancel.`,
      ``,
      `🚫 This will NOT process any payment automatically.`,
    ].filter(l => l !== undefined).join("\n");

    for (const chatId of chatIds) {
      bot.sendMessage(chatId, text, {
        parse_mode: "Markdown",
        reply_markup: {
          inline_keyboard: [[
            { text: "✅ CONFIRM", callback_data: `approve:${approvalId}` },
            { text: "❌ CANCEL", callback_data: `cancel:${approvalId}` },
          ]],
        },
      }).then((msg) => {
        messageIds.push({ chatId: String(msg.chat.id), messageId: msg.message_id });
      }).catch((err) => {
        console.error("[Approval] Failed to send message:", err.message);
      });
    }
  });
}

export function handleApprovalCallback(
  bot: TelegramBot,
  callbackQuery: TelegramBot.CallbackQuery
): boolean {
  const data = callbackQuery.data || "";
  const chatId = String(callbackQuery.message?.chat.id || "");
  const messageId = callbackQuery.message?.message_id;

  if (!data.startsWith("approve:") && !data.startsWith("cancel:")) return false;

  const [action, approvalId] = data.split(":");
  const pending = pendingApprovals.get(approvalId);

  if (!pending) {
    bot.answerCallbackQuery(callbackQuery.id, {
      text: "⚠️ This approval has already been handled or expired.",
      show_alert: true,
    }).catch(() => {});
    return true;
  }

  clearTimeout(pending.timeout);
  pendingApprovals.delete(approvalId);

  const approved = action === "approve";
  pending.resolve(approved);

  bot.answerCallbackQuery(callbackQuery.id, {
    text: approved ? "✅ Approved! Agent continues." : "❌ Cancelled. Automation stopped.",
    show_alert: true,
  }).catch(() => {});

  if (messageId) {
    bot.editMessageText(
      approved
        ? `✅ *APPROVED* by user\n\n${pending.summary}`
        : `❌ *CANCELLED* by user\n\n${pending.summary}`,
      { chat_id: chatId, message_id: messageId, parse_mode: "Markdown" }
    ).catch(() => {});
  }

  return true;
}

export function getPendingApprovalCount(): number {
  return pendingApprovals.size;
}
