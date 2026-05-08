import { pgTable, text, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const worldEventsTable = pgTable("world_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  message: text("message").notNull(),
  agentId: text("agent_id"),
  taskId: text("task_id"),
  roomId: text("room_id"),
  severity: text("severity").notNull().default("info"),
  timestamp: timestamp("timestamp").notNull().defaultNow(),
});

export const insertWorldEventSchema = createInsertSchema(worldEventsTable).omit({ timestamp: true });
export type InsertWorldEvent = z.infer<typeof insertWorldEventSchema>;
export type WorldEvent = typeof worldEventsTable.$inferSelect;
