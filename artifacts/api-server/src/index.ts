import { createServer } from "http";
import { Server as SocketServer } from "socket.io";
import app from "./app.js";
import { logger } from "./lib/logger.js";
import { initializeAgents, startWorldTick, setSocketServer, assignTaskToAgents } from "./world/agentEngine.js";
import { initTelegramBot } from "./world/telegram.js";
import { db } from "@workspace/db";
import { tasksTable } from "@workspace/db";
import { nanoid } from "nanoid";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error("PORT environment variable is required but was not provided.");
}

const port = Number(rawPort);
if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const httpServer = createServer(app);

const io = new SocketServer(httpServer, {
  cors: { origin: "*", methods: ["GET", "POST"] },
  path: "/api/socket.io",
});

setSocketServer(io);

io.on("connection", (socket) => {
  logger.info({ socketId: socket.id }, "Client connected");
  socket.on("disconnect", () => {
    logger.info({ socketId: socket.id }, "Client disconnected");
  });
});

httpServer.listen(port, async () => {
  logger.info({ port }, "Server listening");
  try {
    await initializeAgents();
    startWorldTick();
    logger.info("World initialized and ticking");
  } catch (err) {
    logger.error({ err }, "Failed to initialize world");
  }

  try {
    initTelegramBot(async (title: string, description: string, priority: string) => {
      const id = nanoid();
      await db.insert(tasksTable).values({
        id, title, description,
        priority: priority as "low" | "medium" | "high" | "critical",
        status: "pending", progress: 0, logs: "[]",
      });
      assignTaskToAgents(id, title, description).catch(() => {});
      return { id, title };
    });
  } catch (err: any) {
    logger.warn({ err: err.message }, "Telegram bot failed to initialize (non-fatal)");
  }
});
