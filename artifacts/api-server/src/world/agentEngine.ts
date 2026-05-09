import { nanoid } from "nanoid";
import { db } from "@workspace/db";
import { agentsTable, tasksTable, subtasksTable, worldEventsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { ROOMS, getRoomById, getRoomCenter, getRoomForRole } from "./rooms.js";
import { findPath } from "./pathfinding.js";
import { WorkspaceManager } from "./workspace.js";
import {
  executeResearch,
  executeDevelopment,
  executeDebugging,
  executeDeployment,
  executeSEO,
  executePublisher,
  executeBrowserTask,
  executeSocialMedia,
  executeDesigner,
  executeHampersContent,
  executeMarketResearch,
} from "./executor.js";
import { requestApproval } from "./approvalSystem.js";
import type { Server as SocketServer } from "socket.io";

type AgentState =
  | "idle" | "walking" | "researching" | "coding"
  | "debugging" | "deploying" | "sleeping" | "discussing"
  | "planning" | "fixing" | "publishing" | "seo" | "browsing";
type AgentMood = "happy" | "focused" | "tired" | "stressed" | "excited" | "neutral" | "frustrated";

interface LiveAgent {
  id: string;
  name: string;
  role: string;
  personality: string;
  mood: AgentMood;
  energy: number;
  stress: number;
  state: AgentState;
  currentTaskId: string | null;
  roomId: string;
  posX: number;
  posY: number;
  color: string;
  path: Array<{ x: number; y: number }>;
  pathStep: number;
  targetRoomId: string | null;
  ticksSinceStateChange: number;
  memory: string[];
  createdAt: Date;
}

const liveAgents = new Map<string, LiveAgent>();
let tickCount = 0;
let io: SocketServer | null = null;
let tickInterval: ReturnType<typeof setInterval> | null = null;

export function setSocketServer(socketServer: SocketServer) {
  io = socketServer;
}

const AGENT_CONFIGS = [
  { name: "ARIA",  role: "Manager",      personality: "Strategic, decisive, calm under pressure",             color: "#00bcd4", roomId: "command" },
  { name: "BOLT",  role: "Developer",    personality: "Fast coder, loves optimization, caffeine-fueled",      color: "#4caf50", roomId: "developer" },
  { name: "SAGE",  role: "Researcher",   personality: "Methodical, curious, detail-oriented",                 color: "#e91e8c", roomId: "research" },
  { name: "GLITCH",role: "Debugger",     personality: "Paranoid perfectionist who finds every bug",           color: "#ff5722", roomId: "debug" },
  { name: "NEXUS", role: "Deployer",     personality: "Risk-aware, systematic, safety-first",                 color: "#ffc107", roomId: "deploy" },
  { name: "VAULT", role: "Browser",      personality: "Web automation expert, browser navigation specialist", color: "#9c27b0", roomId: "developer" },
  { name: "PRISM", role: "Publisher",    personality: "Creative communicator, loves shipping to the world",   color: "#e53935", roomId: "deploy" },
  { name: "ECHO",  role: "SEO",          personality: "Data-driven, keyword obsessed, growth-focused",        color: "#26a69a", roomId: "monitoring" },
  { name: "NOVA",  role: "Social Media", personality: "Trend-obsessed, creative storyteller, viral content expert", color: "#f06292", roomId: "meeting" },
  { name: "PIXEL", role: "Designer",     personality: "Visual perfectionist, brand guardian, aesthetic curator", color: "#ab47bc", roomId: "memory" },
];

async function emitEvent(
  message: string,
  agentId?: string,
  taskId?: string,
  roomId?: string,
  severity: "info" | "warning" | "critical" | "success" = "info"
) {
  const event = {
    id: nanoid(),
    type: "world",
    message,
    agentId: agentId || null,
    taskId: taskId || null,
    roomId: roomId || null,
    severity,
    timestamp: new Date(),
  };
  try {
    await db.insert(worldEventsTable).values(event);
  } catch {}
  io?.emit("worldEvent", event);
}

function emitAgentUpdate(agent: LiveAgent) {
  io?.emit("agentUpdate", {
    id: agent.id,
    name: agent.name,
    role: agent.role,
    personality: agent.personality,
    mood: agent.mood,
    energy: agent.energy,
    stress: agent.stress,
    state: agent.state,
    currentTaskId: agent.currentTaskId,
    roomId: agent.roomId,
    posX: agent.posX,
    posY: agent.posY,
    color: agent.color,
    createdAt: agent.createdAt,
  });
}

async function appendTaskLog(taskId: string, line: string) {
  try {
    const task = await db.select({ logs: tasksTable.logs }).from(tasksTable).where(eq(tasksTable.id, taskId)).then(r => r[0]);
    if (!task) return;
    const logs: string[] = JSON.parse(task.logs || "[]");
    logs.push(`[${new Date().toLocaleTimeString()}] ${line}`);
    await db.update(tasksTable).set({ logs: JSON.stringify(logs.slice(-200)), updatedAt: new Date() }).where(eq(tasksTable.id, taskId));
    io?.emit("taskLog", { taskId, line: `[${new Date().toLocaleTimeString()}] ${line}` });
  } catch {}
}

export async function initializeAgents() {
  const existing = await db.select().from(agentsTable);

  if (existing.length === 0) {
    for (const config of AGENT_CONFIGS) {
      const room = getRoomById(config.roomId)!;
      const center = getRoomCenter(room);
      const agent: LiveAgent = {
        id: nanoid(),
        name: config.name,
        role: config.role,
        personality: config.personality,
        mood: "neutral",
        energy: 88 + Math.random() * 12,
        stress: Math.random() * 8,
        state: "idle",
        currentTaskId: null,
        roomId: config.roomId,
        posX: center.x + (Math.random() - 0.5) * 3,
        posY: center.y + (Math.random() - 0.5) * 3,
        color: config.color,
        path: [],
        pathStep: 0,
        targetRoomId: null,
        ticksSinceStateChange: 0,
        memory: [],
        createdAt: new Date(),
      };
      liveAgents.set(agent.id, agent);
      await db.insert(agentsTable).values({
        id: agent.id,
        name: agent.name,
        role: agent.role,
        personality: agent.personality,
        mood: agent.mood,
        energy: agent.energy,
        stress: agent.stress,
        state: agent.state,
        currentTaskId: null,
        roomId: agent.roomId,
        posX: agent.posX,
        posY: agent.posY,
        color: agent.color,
      });
    }
  } else {
    for (const row of existing) {
      liveAgents.set(row.id, {
        ...row,
        energy: row.energy ?? 100,
        stress: row.stress ?? 0,
        mood: (row.mood as AgentMood) || "neutral",
        state: (row.state as AgentState) || "idle",
        path: [],
        pathStep: 0,
        targetRoomId: null,
        ticksSinceStateChange: 0,
        memory: [],
        createdAt: row.createdAt || new Date(),
      });
    }
  }

  await emitEvent("Colony online. All agents ready.", undefined, undefined, undefined, "success");
}

function updateMoodFromStats(agent: LiveAgent) {
  if (agent.energy < 20) agent.mood = "tired";
  else if (agent.stress > 80) agent.mood = "stressed";
  else if (agent.stress > 60) agent.mood = "frustrated";
  else if (agent.energy > 80 && agent.stress < 20) agent.mood = "happy";
  else if (["coding", "planning", "researching"].includes(agent.state)) agent.mood = "focused";
  else if (agent.state === "idle") agent.mood = "neutral";
  else agent.mood = "focused";
}

function tickAgent(agent: LiveAgent) {
  agent.ticksSinceStateChange++;

  if (agent.state === "walking" && agent.path.length > 0) {
    const next = agent.path[agent.pathStep];
    if (next) {
      const dx = next.x - agent.posX;
      const dy = next.y - agent.posY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 0.3) {
        agent.pathStep++;
        if (agent.pathStep >= agent.path.length) {
          if (agent.targetRoomId) {
            agent.roomId = agent.targetRoomId;
            agent.targetRoomId = null;
          }
          for (const room of ROOMS) {
            room.currentAgents = room.currentAgents.filter(id => id !== agent.id);
          }
          const arrivedRoom = getRoomById(agent.roomId);
          if (arrivedRoom) arrivedRoom.currentAgents.push(agent.id);

          const workStates: Record<string, AgentState> = {
            Manager: "planning",
            Researcher: "researching",
            Developer: "coding",
            Debugger: "fixing",
            Deployer: "deploying",
            Architect: "planning",
            Security: "idle",
            Analyst: "researching",
          };
          agent.state = workStates[agent.role] || "idle";
          agent.path = [];
          agent.pathStep = 0;
          agent.ticksSinceStateChange = 0;
        }
      } else {
        agent.posX += (dx / dist) * 0.4;
        agent.posY += (dy / dist) * 0.4;
      }
    }
  }

  // Energy/stress
  if (agent.state === "sleeping") {
    agent.energy = Math.min(100, agent.energy + 2);
    agent.stress = Math.max(0, agent.stress - 3);
  } else if (agent.state === "idle") {
    agent.energy = Math.min(100, agent.energy + 0.4);
    agent.stress = Math.max(0, agent.stress - 0.8);
  } else {
    agent.energy = Math.max(0, agent.energy - 0.25);
    agent.stress = Math.min(100, agent.stress + 0.08);
  }

  // Idle wander
  if (agent.state === "idle" && agent.ticksSinceStateChange > 30 && Math.random() < 0.06) {
    const nearby = ROOMS[Math.floor(Math.random() * ROOMS.length)];
    if (nearby.id !== agent.roomId) walkToRoom(agent, nearby.id);
  }

  if (agent.energy < 10 && agent.state !== "sleeping") {
    agent.state = "sleeping";
    agent.ticksSinceStateChange = 0;
  } else if (agent.energy > 55 && agent.state === "sleeping") {
    agent.state = "idle";
    agent.ticksSinceStateChange = 0;
  }

  updateMoodFromStats(agent);
}

function walkToRoom(agent: LiveAgent, targetRoomId: string) {
  const targetRoom = getRoomById(targetRoomId);
  if (!targetRoom) return;
  const center = getRoomCenter(targetRoom);
  const destX = center.x + (Math.random() - 0.5) * (targetRoom.width * 0.4);
  const destY = center.y + (Math.random() - 0.5) * (targetRoom.height * 0.4);
  agent.path = findPath(agent.posX, agent.posY, destX, destY);
  agent.pathStep = 0;
  agent.state = "walking";
  agent.targetRoomId = targetRoomId;
  agent.ticksSinceStateChange = 0;
}

export async function assignTaskToAgents(taskId: string, title: string, description: string) {
  const manager = Array.from(liveAgents.values()).find(a => a.role === "Manager");
  if (!manager) return;

  try {
    await db.update(tasksTable).set({ status: "planning", updatedAt: new Date() }).where(eq(tasksTable.id, taskId));
    manager.state = "planning";
    manager.currentTaskId = taskId;
    emitAgentUpdate(manager);
    io?.emit("taskUpdate", { id: taskId, status: "planning", progress: 3 });

    const logLine = (line: string) => appendTaskLog(taskId, line);

    // Telegram notification: task started
    import("./telegram.js").then(({ sendTelegramNotification }) => {
      sendTelegramNotification(`🚀 *New Task Started*\n\n*${title}*\n\nAgents are planning...`).catch(() => {});
    }).catch(() => {});

    await emitEvent(`${manager.name} is planning: "${title}"`, manager.id, taskId, manager.roomId, "info");
    await logLine(`${manager.name}: Analyzing task — "${title}"`);

    // Use real OpenAI to plan subtasks
    const { openai } = await import("@workspace/integrations-openai-ai-server");
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      max_completion_tokens: 600,
      messages: [
        {
          role: "system",
          content: `You are ${manager.name}, an AI Manager. Break tasks into concrete subtasks for specialist agents. Respond ONLY with valid JSON.`,
        },
        {
          role: "user",
          content: `Project: "${title}"\nDetails: "${description}"\n\nBreak into 4-6 subtasks using the best roles. JSON format:\n{"subtasks":[{"title":"...","agentRole":"Researcher|Developer|Debugger|Deployer|SEO|Publisher|Browser"}]}\n\nGuidelines:\n- Researcher: web research, requirements gathering, data analysis\n- Developer: writing code, building features, UI development\n- Debugger: testing, fixing bugs, reviewing code\n- Deployer: running builds, packaging, git, infrastructure\n- SEO: meta tags, sitemap, content optimization (use for web projects)\n- Publisher: creating publish pages, final packaging, release notes\n- Browser: autonomous web browsing, price comparison, flight/hotel search, ecommerce automation, form filling, web scraping (use when task involves searching or gathering data from real websites)\n- Social Media: Instagram captions, TikTok hooks, hashtag sets, content calendars (use for any social/marketing content task)\n- Designer: brand palette, visual guidelines, AI image prompts, packaging design (use for branding/design tasks)\n- Content: SEO articles, blog posts, product descriptions, meta tags (use for content writing tasks)\n- Marketing: competitor analysis, trend research, market sizing, target segment analysis (use for market research tasks)\n\nIMPORTANT: If the description starts with BROWSER_AUTOMATION, make the FIRST subtask use Browser role and have at least 2 Browser subtasks.\nIMPORTANT: For hampers/gifting business tasks involving content, social media, or marketing, always include Social Media, Designer, or Content roles as appropriate.`,
        },
      ],
    });

    const raw = completion.choices[0]?.message?.content || '{"subtasks":[]}';
    let parsed: { subtasks: Array<{ title: string; agentRole: string }> } = { subtasks: [] };
    try {
      parsed = JSON.parse(raw.replace(/^```(?:json)?\n?/m, "").replace(/\n?```$/m, "").trim());
    } catch {}

    if (!parsed.subtasks?.length) {
      parsed.subtasks = [
        { title: "Research requirements and technical approach", agentRole: "Researcher" },
        { title: "Implement the complete solution with working code", agentRole: "Developer" },
        { title: "Review, test, and fix all issues", agentRole: "Debugger" },
        { title: "Optimize SEO and content structure", agentRole: "SEO" },
        { title: "Package, deploy, and publish the final project", agentRole: "Deployer" },
        { title: "Create publish page and release notes", agentRole: "Publisher" },
      ];
    }

    await logLine(`${manager.name}: Created ${parsed.subtasks.length} subtasks. Assigning agents...`);

    for (const st of parsed.subtasks) {
      await db.insert(subtasksTable).values({
        id: nanoid(),
        parentTaskId: taskId,
        title: st.title,
        status: "pending",
        agentRole: st.agentRole,
      });
    }

    await emitEvent(`${manager.name} assigned ${parsed.subtasks.length} subtasks to team`, manager.id, taskId, manager.roomId, "info");
    await db.update(tasksTable).set({ status: "in_progress", progress: 8, updatedAt: new Date() }).where(eq(tasksTable.id, taskId));
    io?.emit("taskUpdate", { id: taskId, status: "in_progress", progress: 8 });

    manager.state = "idle";
    manager.currentTaskId = null;
    emitAgentUpdate(manager);

    // Execute subtasks with real agents
    executeSubtasks(taskId, title, description, parsed.subtasks).catch(async (err) => {
      await db.update(tasksTable).set({ status: "failed", updatedAt: new Date() }).where(eq(tasksTable.id, taskId));
      io?.emit("taskUpdate", { id: taskId, status: "failed" });
      await emitEvent(`Task execution failed: ${String(err).substring(0, 100)}`, undefined, taskId, undefined, "critical");
    });
  } catch (err) {
    await db.update(tasksTable).set({ status: "failed", updatedAt: new Date() }).where(eq(tasksTable.id, taskId));
    await emitEvent(`Task planning failed`, manager.id, taskId, manager.roomId, "critical");
  }
}

async function executeSubtasks(
  taskId: string,
  title: string,
  description: string,
  subtaskDefs: Array<{ title: string; agentRole: string }>
) {
  const workspace = new WorkspaceManager(taskId);
  await workspace.init();

  const dbSubtasks = await db.select().from(subtasksTable).where(eq(subtasksTable.parentTaskId, taskId));
  const progressPerStep = 85 / dbSubtasks.length;
  let progress = 8;

  const logLine = async (line: string) => {
    await appendTaskLog(taskId, line);
    await emitEvent(line, undefined, taskId, undefined, "info");
  };

  const emitFile = (filename: string) => {
    io?.emit("fileCreated", { taskId, filename, timestamp: new Date().toISOString() });
  };

  for (const sub of dbSubtasks) {
    // Find available agent with matching role
    const agent =
      Array.from(liveAgents.values()).find(a => a.role === sub.agentRole && !a.currentTaskId) ||
      Array.from(liveAgents.values()).find(a => a.role === sub.agentRole);

    if (!agent) {
      await logLine(`No ${sub.agentRole} agent available, skipping: ${sub.title}`);
      continue;
    }

    // Walk agent to work room
    const targetRoom = getRoomForRole(agent.role);
    if (agent.roomId !== targetRoom) {
      walkToRoom(agent, targetRoom);
      const roomName = getRoomById(targetRoom)?.name || targetRoom;
      await emitEvent(`${agent.name} walking to ${roomName}`, agent.id, taskId, agent.roomId, "info");
      await new Promise(r => setTimeout(r, 2500));
    }

    // Set agent to working state
    const workState: AgentState =
      sub.agentRole === "Developer" ? "coding" :
      sub.agentRole === "Debugger" ? "debugging" :
      sub.agentRole === "Deployer" ? "deploying" :
      sub.agentRole === "Researcher" ? "researching" :
      sub.agentRole === "Publisher" ? "publishing" :
      sub.agentRole === "SEO" ? "seo" :
      sub.agentRole === "Browser" ? "browsing" :
      sub.agentRole === "Social Media" ? "discussing" :
      sub.agentRole === "Designer" ? "planning" :
      sub.agentRole === "Content" ? "coding" :
      sub.agentRole === "Marketing" ? "researching" : "planning";

    agent.state = workState;
    agent.currentTaskId = taskId;
    emitAgentUpdate(agent);

    await db.update(subtasksTable).set({ status: "in_progress", assignedAgentId: agent.id }).where(eq(subtasksTable.id, sub.id));
    await emitEvent(`${agent.name} started: "${sub.title}"`, agent.id, taskId, agent.roomId, "info");
    io?.emit("taskUpdate", { id: taskId, status: "in_progress", progress });

    let result = "";
    let files: string[] = [];

    try {
      const onLog = async (line: string) => {
        await logLine(line);
      };

      switch (sub.agentRole) {
        case "Researcher":
          ({ result, files } = await executeResearch(agent.name, title, sub.title, workspace, onLog));
          break;
        case "Developer":
          ({ result, files } = await executeDevelopment(agent.name, title, sub.title, workspace, onLog));
          break;
        case "Debugger":
          ({ result, files } = await executeDebugging(agent.name, title, sub.title, workspace, onLog));
          break;
        case "Deployer":
          ({ result, files } = await executeDeployment(agent.name, title, sub.title, workspace, onLog));
          break;
        case "SEO":
          ({ result, files } = await executeSEO(agent.name, title, sub.title, workspace, onLog));
          break;
        case "Publisher":
          ({ result, files } = await executePublisher(agent.name, title, sub.title, workspace, onLog));
          break;
        case "Browser": {
          const approvalFn = async (summary: string, data: Record<string, any>) => {
            const { getTelegramBot, getTelegramChatIds } = await import("./telegram.js");
            const tgBot = getTelegramBot();
            const tgChatIds = getTelegramChatIds();
            return requestApproval(tgBot, tgChatIds, taskId, agent.name, summary, data);
          };
          ({ result, files } = await executeBrowserTask(agent.name, title, sub.title, workspace, onLog, approvalFn));
          break;
        }
        case "Social Media":
          ({ result, files } = await executeSocialMedia(agent.name, title, sub.title, workspace, onLog));
          break;
        case "Designer":
          ({ result, files } = await executeDesigner(agent.name, title, sub.title, workspace, onLog));
          break;
        case "Content":
          ({ result, files } = await executeHampersContent(agent.name, title, sub.title, workspace, onLog));
          break;
        case "Marketing":
          ({ result, files } = await executeMarketResearch(agent.name, title, sub.title, workspace, onLog));
          break;
        default:
          // Generic planning step
          result = `${agent.name} completed planning for: ${sub.title}`;
          await logLine(result);
      }

      // Emit file creation events
      for (const f of files) {
        emitFile(f);
        await logLine(`[FILE] ${f} created`);
      }

      await db.update(subtasksTable).set({ status: "completed", result }).where(eq(subtasksTable.id, sub.id));

      progress = Math.min(93, progress + progressPerStep);
      await db.update(tasksTable).set({ progress, updatedAt: new Date() }).where(eq(tasksTable.id, taskId));

      await emitEvent(`${agent.name} completed: "${sub.title}"`, agent.id, taskId, agent.roomId, "success");
      io?.emit("taskUpdate", { id: taskId, status: "in_progress", progress });

      agent.state = "idle";
      agent.currentTaskId = null;
      agent.mood = "happy";
      agent.stress = Math.max(0, agent.stress - 5);
      emitAgentUpdate(agent);
    } catch (err: any) {
      const errMsg = String(err?.message || err).substring(0, 200);
      await logLine(`ERROR in ${sub.agentRole}: ${errMsg}`);
      await db.update(subtasksTable).set({ status: "failed", result: errMsg }).where(eq(subtasksTable.id, sub.id));
      agent.stress = Math.min(100, agent.stress + 15);
      agent.state = "idle";
      agent.currentTaskId = null;
      emitAgentUpdate(agent);
      await emitEvent(`${agent.name} hit an error on "${sub.title}": ${errMsg.substring(0, 80)}`, agent.id, taskId, agent.roomId, "warning");
    }

    await new Promise(r => setTimeout(r, 800));
  }

  // Final workspace file list
  const finalFiles = await workspace.listFiles();
  const fileListLog = `Workspace contains ${finalFiles.length} files: ${finalFiles.map(f => f.name).join(", ")}`;
  await logLine(fileListLog);

  await db.update(tasksTable).set({
    status: "completed",
    progress: 100,
    completedAt: new Date(),
    updatedAt: new Date(),
  }).where(eq(tasksTable.id, taskId));

  io?.emit("taskUpdate", { id: taskId, status: "completed", progress: 100 });
  await emitEvent(`Task "${title}" completed! ${finalFiles.length} files in workspace.`, undefined, taskId, undefined, "success");

  // ── Telegram: formatted summary + auto file delivery ──────────────────────
  import("./telegram.js").then(async ({ sendTelegramNotification, sendWorkspaceFiles, getTelegramBot, getTelegramChatIds }) => {
    const tgBot = getTelegramBot();
    const tgChatIds = getTelegramChatIds();
    if (!tgBot || tgChatIds.size === 0) return;

    // Generate a clean AI summary of what was produced
    let summaryLines: string[] = [];
    try {
      const { openai } = await import("@workspace/integrations-openai-ai-server");
      const completion = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        max_completion_tokens: 180,
        messages: [
          {
            role: "system",
            content: "You are an AI task completion notifier for a hampers business AI system. Write a brief, warm, human-readable summary of what was completed. Use 2-4 bullet points. Max 120 words. No headers. Be specific about what was produced.",
          },
          {
            role: "user",
            content: `Task: "${title}"\nFiles produced: ${finalFiles.map(f => f.name).join(", ") || "none"}`,
          },
        ],
      });
      const raw = completion.choices[0]?.message?.content?.trim() || "";
      if (raw) summaryLines = raw.split("\n").filter(Boolean);
    } catch {}

    const header = [
      `✅ *Task Complete!*`,
      ``,
      `📋 *${title}*`,
    ];
    const body = summaryLines.length > 0
      ? ["", ...summaryLines]
      : [`\n📁 ${finalFiles.length} file${finalFiles.length !== 1 ? "s" : ""} generated.`];
    const footer = finalFiles.length > 0
      ? [`\n_Sending files now..._`]
      : [];

    await sendTelegramNotification([...header, ...body, ...footer].join("\n"));

    // Auto-deliver files to all chat IDs
    if (finalFiles.length > 0) {
      for (const chatId of tgChatIds) {
        await sendWorkspaceFiles(String(chatId), taskId, title).catch(() => {});
      }
    }
  }).catch(() => {});
}

export function startWorldTick() {
  if (tickInterval) return;
  tickInterval = setInterval(async () => {
    tickCount++;
    const updates: Array<{
      id: string; posX: number; posY: number; state: string; mood: string; energy: number; roomId: string;
    }> = [];

    for (const agent of liveAgents.values()) {
      tickAgent(agent);
      updates.push({
        id: agent.id,
        posX: agent.posX,
        posY: agent.posY,
        state: agent.state,
        mood: agent.mood,
        energy: agent.energy,
        roomId: agent.roomId,
      });

      if (tickCount % 10 === 0) {
        db.update(agentsTable).set({
          posX: agent.posX,
          posY: agent.posY,
          state: agent.state,
          mood: agent.mood,
          energy: agent.energy,
          stress: agent.stress,
          roomId: agent.roomId,
          currentTaskId: agent.currentTaskId,
        }).where(eq(agentsTable.id, agent.id)).catch(() => {});
      }
    }

    io?.emit("agentTick", { updates, tickCount });
  }, 200);
}

export function getLiveAgents(): LiveAgent[] {
  return Array.from(liveAgents.values());
}

export function getWorldTickCount(): number {
  return tickCount;
}
