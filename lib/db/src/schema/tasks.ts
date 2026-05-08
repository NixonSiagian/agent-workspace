import { pgTable, text, real, timestamp, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const tasksTable = pgTable("tasks", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  status: text("status").notNull().default("pending"),
  priority: text("priority").notNull().default("medium"),
  assignedAgentId: text("assigned_agent_id"),
  progress: real("progress").notNull().default(0),
  logs: text("logs").notNull().default("[]"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
});

export const subtasksTable = pgTable("subtasks", {
  id: text("id").primaryKey(),
  parentTaskId: text("parent_task_id").notNull(),
  title: text("title").notNull(),
  status: text("status").notNull().default("pending"),
  assignedAgentId: text("assigned_agent_id"),
  agentRole: text("agent_role").notNull(),
  result: text("result"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertTaskSchema = createInsertSchema(tasksTable).omit({ createdAt: true, updatedAt: true });
export type InsertTask = z.infer<typeof insertTaskSchema>;
export type Task = typeof tasksTable.$inferSelect;

export const insertSubtaskSchema = createInsertSchema(subtasksTable).omit({ createdAt: true });
export type InsertSubtask = z.infer<typeof insertSubtaskSchema>;
export type Subtask = typeof subtasksTable.$inferSelect;
