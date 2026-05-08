import { pgTable, text, real, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const agentsTable = pgTable("agents", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  role: text("role").notNull(),
  personality: text("personality").notNull(),
  mood: text("mood").notNull().default("neutral"),
  energy: real("energy").notNull().default(100),
  stress: real("stress").notNull().default(0),
  state: text("state").notNull().default("idle"),
  currentTaskId: text("current_task_id"),
  roomId: text("room_id").notNull(),
  posX: real("pos_x").notNull().default(0),
  posY: real("pos_y").notNull().default(0),
  color: text("color").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertAgentSchema = createInsertSchema(agentsTable).omit({ createdAt: true });
export type InsertAgent = z.infer<typeof insertAgentSchema>;
export type Agent = typeof agentsTable.$inferSelect;
