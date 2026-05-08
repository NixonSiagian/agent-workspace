import { Router } from "express";
import { db } from "@workspace/db";
import { tasksTable, subtasksTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assignTaskToAgents } from "../world/agentEngine.js";
import { CreateTaskBody } from "@workspace/api-zod";

const router = Router();

router.get("/tasks", async (req, res) => {
  const { status } = req.query;
  let query = db.select().from(tasksTable).orderBy(desc(tasksTable.createdAt));
  const tasks = await query;
  const filtered = status ? tasks.filter(t => t.status === status) : tasks;
  res.json(filtered.map(t => ({
    ...t,
    logs: JSON.parse(t.logs || "[]"),
  })));
});

router.post("/tasks", async (req, res) => {
  const parse = CreateTaskBody.safeParse(req.body);
  if (!parse.success) return void res.status(400).json({ error: "Invalid request body" });

  const { title, description, priority = "medium" } = parse.data;
  const id = nanoid();
  const now = new Date();

  const [task] = await db.insert(tasksTable).values({
    id,
    title,
    description,
    status: "pending",
    priority,
    progress: 0,
    logs: "[]",
    createdAt: now,
    updatedAt: now,
  }).returning();

  // Fire and forget task pipeline — pass both title and description for real execution
  assignTaskToAgents(id, title, description).catch(console.error);

  res.status(201).json({ ...task, logs: [] });
});

router.get("/tasks/:id", async (req, res) => {
  const [task] = await db.select().from(tasksTable).where(eq(tasksTable.id, req.params.id));
  if (!task) return void res.status(404).json({ error: "Task not found" });
  res.json({ ...task, logs: JSON.parse(task.logs || "[]") });
});

router.get("/tasks/:id/subtasks", async (req, res) => {
  const subtasks = await db.select().from(subtasksTable)
    .where(eq(subtasksTable.parentTaskId, req.params.id))
    .orderBy(subtasksTable.createdAt);
  res.json(subtasks);
});

export default router;
