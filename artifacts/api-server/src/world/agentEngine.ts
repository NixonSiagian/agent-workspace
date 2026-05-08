import { nanoid } from "nanoid";
import { db } from "@workspace/db";
import { agentsTable, tasksTable, subtasksTable, worldEventsTable } from "@workspace/db";
import { eq, desc, sql } from "drizzle-orm";
import { ROOMS, getRoomById, getRoomCenter, getRoomForRole } from "./rooms.js";
import { findPath } from "./pathfinding.js";
import { openai } from "@workspace/integrations-openai-ai-server";
import type { Server as SocketServer } from "socket.io";

type AgentState = "idle" | "walking" | "researching" | "coding" | "debugging" | "deploying" | "sleeping" | "discussing" | "planning" | "fixing";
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
  { name: "ARIA", role: "Manager", personality: "Strategic, decisive, calm under pressure", color: "#00ffff", roomId: "command" },
  { name: "BOLT", role: "Developer", personality: "Fast coder, loves optimization, caffeine-fueled", color: "#39ff14", roomId: "developer" },
  { name: "SAGE", role: "Researcher", personality: "Methodical, curious, detail-oriented", color: "#ff6ec7", roomId: "research" },
  { name: "GLITCH", role: "Debugger", personality: "Paranoid perfectionist who finds every bug", color: "#ff4500", roomId: "debug" },
  { name: "NEXUS", role: "Deployer", personality: "Risk-aware, systematic, safety-first", color: "#ffd700", roomId: "deploy" },
  { name: "VAULT", role: "Architect", personality: "Big picture thinker, system designer", color: "#9b59b6", roomId: "command" },
  { name: "PRISM", role: "Security", personality: "Vigilant, untrusting, zero-tolerance", color: "#e74c3c", roomId: "monitoring" },
  { name: "ECHO", role: "Analyst", personality: "Data-driven, statistical, quiet", color: "#1abc9c", roomId: "monitoring" },
];

async function emitEvent(message: string, agentId?: string, taskId?: string, roomId?: string, severity: "info" | "warning" | "critical" | "success" = "info") {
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
        energy: 90 + Math.random() * 10,
        stress: Math.random() * 10,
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

  await emitEvent("Colony initialized. All agents online.", undefined, undefined, undefined, "success");
}

function updateMoodFromStats(agent: LiveAgent) {
  if (agent.energy < 20) agent.mood = "tired";
  else if (agent.stress > 80) agent.mood = "stressed";
  else if (agent.stress > 60) agent.mood = "frustrated";
  else if (agent.energy > 80 && agent.stress < 20) agent.mood = "happy";
  else if (agent.state === "coding" || agent.state === "planning") agent.mood = "focused";
  else if (agent.state === "idle") agent.mood = "neutral";
  else agent.mood = "focused";
}

function tickAgent(agent: LiveAgent) {
  agent.ticksSinceStateChange++;

  // Move along path
  if (agent.state === "walking" && agent.path.length > 0) {
    const next = agent.path[agent.pathStep];
    if (next) {
      const dx = next.x - agent.posX;
      const dy = next.y - agent.posY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 0.3) {
        agent.pathStep++;
        if (agent.pathStep >= agent.path.length) {
          // Arrived at destination
          if (agent.targetRoomId) {
            agent.roomId = agent.targetRoomId;
            agent.targetRoomId = null;
          }
          // Update room in ROOMS
          for (const room of ROOMS) {
            room.currentAgents = room.currentAgents.filter(id => id !== agent.id);
          }
          const arrivedRoom = getRoomById(agent.roomId);
          if (arrivedRoom) arrivedRoom.currentAgents.push(agent.id);

          // Transition to work state based on role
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

  // Energy and stress dynamics
  if (agent.state === "sleeping") {
    agent.energy = Math.min(100, agent.energy + 2);
    agent.stress = Math.max(0, agent.stress - 3);
  } else if (agent.state === "idle") {
    agent.energy = Math.min(100, agent.energy + 0.5);
    agent.stress = Math.max(0, agent.stress - 1);
  } else {
    agent.energy = Math.max(0, agent.energy - 0.3);
    agent.stress = Math.min(100, agent.stress + 0.1);
  }

  // Random idle behaviors
  if (agent.state === "idle" && agent.ticksSinceStateChange > 20 && Math.random() < 0.1) {
    const nearbyRoom = ROOMS[Math.floor(Math.random() * ROOMS.length)];
    if (nearbyRoom.id !== agent.roomId) {
      walkToRoom(agent, nearbyRoom.id);
    }
  }

  // Need rest
  if (agent.energy < 10 && agent.state !== "sleeping") {
    agent.state = "sleeping";
    agent.ticksSinceStateChange = 0;
  } else if (agent.energy > 50 && agent.state === "sleeping") {
    agent.state = "idle";
    agent.ticksSinceStateChange = 0;
  }

  updateMoodFromStats(agent);
}

function walkToRoom(agent: LiveAgent, targetRoomId: string) {
  const targetRoom = getRoomById(targetRoomId);
  if (!targetRoom) return;
  const center = getRoomCenter(targetRoom);
  // Add slight random offset within target room
  const destX = center.x + (Math.random() - 0.5) * (targetRoom.width * 0.4);
  const destY = center.y + (Math.random() - 0.5) * (targetRoom.height * 0.4);
  agent.path = findPath(agent.posX, agent.posY, destX, destY);
  agent.pathStep = 0;
  agent.state = "walking";
  agent.targetRoomId = targetRoomId;
  agent.ticksSinceStateChange = 0;
}

export async function assignTaskToAgents(taskId: string, description: string) {
  // Find Manager agent to plan the task
  const manager = Array.from(liveAgents.values()).find(a => a.role === "Manager");
  if (!manager) return;

  try {
    await db.update(tasksTable).set({ status: "planning", updatedAt: new Date() }).where(eq(tasksTable.id, taskId));
    manager.state = "planning";
    manager.currentTaskId = taskId;
    io?.emit("taskUpdate", { id: taskId, status: "planning", progress: 5 });
    await emitEvent(`${manager.name} is analyzing the task: "${description}"`, manager.id, taskId, manager.roomId, "info");

    // Use OpenAI to plan the task
    const completion = await openai.chat.completions.create({
      model: "gpt-5-mini",
      max_completion_tokens: 800,
      messages: [{
        role: "user",
        content: `You are ${manager.name}, an AI Manager in a software colony. Break this task into 3-4 specific subtasks for different agents (Researcher, Developer, Debugger, Deployer). Task: "${description}"\n\nRespond as JSON: { "subtasks": [{ "title": "...", "agentRole": "..." }] }`
      }]
    });

    const content = completion.choices[0]?.message?.content || '{"subtasks":[]}';
    let parsed: { subtasks: Array<{ title: string; agentRole: string }> } = { subtasks: [] };
    try {
      parsed = JSON.parse(content.replace(/```json\n?|\n?```/g, "").trim());
    } catch {}

    if (!parsed.subtasks?.length) {
      parsed.subtasks = [
        { title: "Research requirements and gather context", agentRole: "Researcher" },
        { title: "Design and implement the solution", agentRole: "Developer" },
        { title: "Test and debug the implementation", agentRole: "Debugger" },
        { title: "Deploy the completed project", agentRole: "Deployer" },
      ];
    }

    // Create subtasks in DB
    for (const st of parsed.subtasks) {
      const stId = nanoid();
      await db.insert(subtasksTable).values({
        id: stId,
        parentTaskId: taskId,
        title: st.title,
        status: "pending",
        agentRole: st.agentRole,
      });
    }

    await emitEvent(`${manager.name} split task into ${parsed.subtasks.length} subtasks. Assigning agents...`, manager.id, taskId, manager.roomId, "info");
    await db.update(tasksTable).set({ status: "in_progress", progress: 10, updatedAt: new Date() }).where(eq(tasksTable.id, taskId));
    io?.emit("taskUpdate", { id: taskId, status: "in_progress", progress: 10 });

    // Execute subtasks sequentially in background
    executeSubtasks(taskId, description, parsed.subtasks).catch(console.error);
  } catch (err) {
    console.error("Task planning error:", err);
    await db.update(tasksTable).set({ status: "failed", updatedAt: new Date() }).where(eq(tasksTable.id, taskId));
    await emitEvent(`Task failed during planning phase`, manager.id, taskId, manager.roomId, "critical");
  }
}

async function executeSubtasks(taskId: string, mainDesc: string, subtasks: Array<{ title: string; agentRole: string }>) {
  const dbSubtasks = await db.select().from(subtasksTable).where(eq(subtasksTable.parentTaskId, taskId));
  let progress = 10;
  const progressPerStep = 80 / subtasks.length;

  for (let i = 0; i < dbSubtasks.length; i++) {
    const sub = dbSubtasks[i];
    const agent = Array.from(liveAgents.values()).find(a => a.role === sub.agentRole && !a.currentTaskId)
      || Array.from(liveAgents.values()).find(a => a.role === sub.agentRole);

    if (!agent) continue;

    // Move agent to appropriate room
    const targetRoom = getRoomForRole(agent.role);
    if (agent.roomId !== targetRoom) {
      walkToRoom(agent, targetRoom);
      await emitEvent(`${agent.name} is walking to ${getRoomById(targetRoom)?.name || targetRoom}`, agent.id, taskId, agent.roomId, "info");
      // Wait for movement
      await new Promise(r => setTimeout(r, 3000));
    }

    const workState: AgentState = sub.agentRole === "Developer" ? "coding" :
      sub.agentRole === "Debugger" ? "debugging" :
      sub.agentRole === "Deployer" ? "deploying" :
      sub.agentRole === "Researcher" ? "researching" : "planning";

    agent.state = workState;
    agent.currentTaskId = taskId;
    emitAgentUpdate(agent);

    await db.update(subtasksTable).set({ status: "in_progress", assignedAgentId: agent.id }).where(eq(subtasksTable.id, sub.id));
    await emitEvent(`${agent.name} started: "${sub.title}"`, agent.id, taskId, agent.roomId, "info");
    io?.emit("taskUpdate", { id: taskId, status: "in_progress", progress });

    // Use AI to execute the subtask
    try {
      const result = await openai.chat.completions.create({
        model: "gpt-5-mini",
        max_completion_tokens: 600,
        messages: [{
          role: "user",
          content: `You are ${agent.name}, a ${agent.role} AI agent. Complete this subtask as part of the larger project.\n\nMain task: "${mainDesc}"\nYour subtask: "${sub.title}"\n\nProvide a concise technical output/result (2-3 sentences) describing what you did and the outcome.`
        }]
      });

      const subtaskResult = result.choices[0]?.message?.content || "Subtask completed successfully.";
      await db.update(subtasksTable).set({ status: "completed", result: subtaskResult }).where(eq(subtasksTable.id, sub.id));

      // Log result to task
      const task = await db.select().from(tasksTable).where(eq(tasksTable.id, taskId)).then(r => r[0]);
      if (task) {
        const logs: string[] = JSON.parse(task.logs || "[]");
        logs.push(`[${agent.name}] ${subtaskResult}`);
        progress = Math.min(90, progress + progressPerStep);
        await db.update(tasksTable).set({ progress, logs: JSON.stringify(logs), updatedAt: new Date() }).where(eq(tasksTable.id, taskId));
      }

      await emitEvent(`${agent.name} completed: "${sub.title}"`, agent.id, taskId, agent.roomId, "success");
      io?.emit("taskUpdate", { id: taskId, status: "in_progress", progress });
      agent.state = "idle";
      agent.currentTaskId = null;
      agent.mood = "happy";
      emitAgentUpdate(agent);
    } catch (err) {
      console.error("Subtask execution error:", err);
      await db.update(subtasksTable).set({ status: "failed" }).where(eq(subtasksTable.id, sub.id));
      agent.stress = Math.min(100, agent.stress + 20);
    }

    await new Promise(r => setTimeout(r, 1000));
  }

  // Mark task complete
  await db.update(tasksTable).set({
    status: "completed",
    progress: 100,
    completedAt: new Date(),
    updatedAt: new Date()
  }).where(eq(tasksTable.id, taskId));

  io?.emit("taskUpdate", { id: taskId, status: "completed", progress: 100 });
  await emitEvent(`Task completed successfully!`, undefined, taskId, undefined, "success");
}

export function startWorldTick() {
  if (tickInterval) return;
  tickInterval = setInterval(async () => {
    tickCount++;
    const updates: Array<{ id: string; posX: number; posY: number; state: string; mood: string; energy: number; roomId: string }> = [];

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

      // Persist to DB every 10 ticks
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

    // Random world events every ~30 ticks
    if (tickCount % 30 === 0) {
      const randomEvents = [
        { msg: "Server load spike detected in Energy Core", room: "energy", severity: "warning" as const },
        { msg: "New optimization pattern discovered", room: "research", severity: "success" as const },
        { msg: "Memory leak identified and patched", room: "debug", severity: "success" as const },
        { msg: "Deployment pipeline is healthy", room: "deploy", severity: "info" as const },
        { msg: "Security scan completed — no threats found", room: "monitoring", severity: "success" as const },
      ];
      const ev = randomEvents[Math.floor(Math.random() * randomEvents.length)];
      await emitEvent(ev.msg, undefined, undefined, ev.room, ev.severity);
    }
  }, 200); // 5 FPS tick rate
}

export function getLiveAgents(): LiveAgent[] {
  return Array.from(liveAgents.values());
}

export function getWorldTickCount(): number {
  return tickCount;
}
