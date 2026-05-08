import { Router } from "express";
import { db } from "@workspace/db";
import { agentsTable, tasksTable, worldEventsTable } from "@workspace/db";
import { desc, sql } from "drizzle-orm";
import { ROOMS } from "../world/rooms.js";
import { getLiveAgents, getWorldTickCount } from "../world/agentEngine.js";

const router = Router();

router.get("/world/state", async (req, res) => {
  const agents = getLiveAgents().map(a => ({
    id: a.id,
    name: a.name,
    role: a.role,
    personality: a.personality,
    mood: a.mood,
    energy: a.energy,
    stress: a.stress,
    state: a.state,
    currentTaskId: a.currentTaskId || null,
    roomId: a.roomId,
    posX: a.posX,
    posY: a.posY,
    color: a.color,
    createdAt: a.createdAt,
  }));

  const tasks = await db.select().from(tasksTable).orderBy(desc(tasksTable.createdAt)).limit(20);

  res.json({
    agents,
    tasks: tasks.map(t => ({ ...t, logs: JSON.parse(t.logs || "[]") })),
    rooms: ROOMS,
    tickCount: getWorldTickCount(),
    worldTime: new Date().toISOString(),
  });
});

router.get("/world/rooms", async (req, res) => {
  const agents = getLiveAgents();
  const rooms = ROOMS.map(r => ({
    ...r,
    currentAgents: agents.filter(a => a.roomId === r.id).map(a => a.id),
  }));
  res.json(rooms);
});

router.get("/events", async (req, res) => {
  const limit = parseInt(String(req.query.limit || "50"));
  const events = await db.select().from(worldEventsTable)
    .orderBy(desc(worldEventsTable.timestamp))
    .limit(limit);
  res.json(events);
});

router.get("/colony/stats", async (req, res) => {
  const agents = getLiveAgents();
  const allTasks = await db.select().from(tasksTable);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const totalAgents = agents.length;
  const activeAgents = agents.filter(a => a.state !== "idle" && a.state !== "sleeping").length;
  const totalTasks = allTasks.length;
  const completedTasks = allTasks.filter(t => t.status === "completed").length;
  const failedTasks = allTasks.filter(t => t.status === "failed").length;
  const inProgressTasks = allTasks.filter(t => t.status === "in_progress" || t.status === "planning").length;
  const averageEnergy = agents.reduce((s, a) => s + a.energy, 0) / (totalAgents || 1);
  const averageStress = agents.reduce((s, a) => s + a.stress, 0) / (totalAgents || 1);
  const colonyHealth = Math.max(0, 100 - averageStress * 0.5 + averageEnergy * 0.3 - failedTasks * 5);
  const tasksCompletedToday = allTasks.filter(t => t.status === "completed" && t.completedAt && t.completedAt >= today).length;

  res.json({
    totalAgents,
    activeAgents,
    totalTasks,
    completedTasks,
    failedTasks,
    inProgressTasks,
    averageEnergy: Math.round(averageEnergy * 10) / 10,
    averageStress: Math.round(averageStress * 10) / 10,
    colonyHealth: Math.round(Math.min(100, colonyHealth) * 10) / 10,
    tasksCompletedToday,
  });
});

export default router;
