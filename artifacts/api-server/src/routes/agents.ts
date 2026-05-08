import { Router } from "express";
import { db } from "@workspace/db";
import { agentsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { getLiveAgents } from "../world/agentEngine.js";

const router = Router();

router.get("/agents", async (req, res) => {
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
  res.json(agents);
});

router.get("/agents/:id", async (req, res) => {
  const agents = getLiveAgents();
  const agent = agents.find(a => a.id === req.params.id);
  if (!agent) return void res.status(404).json({ error: "Agent not found" });
  res.json({
    id: agent.id,
    name: agent.name,
    role: agent.role,
    personality: agent.personality,
    mood: agent.mood,
    energy: agent.energy,
    stress: agent.stress,
    state: agent.state,
    currentTaskId: agent.currentTaskId || null,
    roomId: agent.roomId,
    posX: agent.posX,
    posY: agent.posY,
    color: agent.color,
    createdAt: agent.createdAt,
  });
});

export default router;
