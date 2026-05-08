import { createServer } from "http";
import { Server as SocketServer } from "socket.io";
import app from "./app.js";
import { logger } from "./lib/logger.js";
import { initializeAgents, startWorldTick, setSocketServer } from "./world/agentEngine.js";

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
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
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
});
