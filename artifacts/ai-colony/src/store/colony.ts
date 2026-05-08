import { create } from 'zustand';
import { Agent, Task, WorldEvent, WorldState } from '@workspace/api-client-react';

export interface AgentTickUpdate {
  id: string;
  posX: number;
  posY: number;
  state: string;
  mood: string;
  energy: number;
  roomId: string;
}

interface ColonyStore {
  agents: Agent[];
  tasks: Task[];
  events: WorldEvent[];
  selectedAgentId: string | null;
  worldTime: string;
  // workspaceFiles: taskId -> list of filenames
  workspaceFiles: Record<string, string[]>;
  // taskLogs: taskId -> list of log lines
  taskLogs: Record<string, string[]>;
  setAgents: (agents: Agent[]) => void;
  updateAgentTick: (updates: AgentTickUpdate[], tickCount: number) => void;
  updateAgent: (agent: Agent) => void;
  addEvent: (event: WorldEvent) => void;
  setSelectedAgent: (id: string | null) => void;
  updateTask: (id: string, update: Partial<Task>) => void;
  setTasks: (tasks: Task[]) => void;
  setWorldState: (state: WorldState) => void;
  setWorldTime: (time: string) => void;
  addWorkspaceFile: (taskId: string, filename: string) => void;
  appendTaskLog: (taskId: string, line: string) => void;
  setTaskLogs: (taskId: string, lines: string[]) => void;
}

export const useColonyStore = create<ColonyStore>((set) => ({
  agents: [],
  tasks: [],
  events: [],
  selectedAgentId: null,
  worldTime: '00:00',
  workspaceFiles: {},
  taskLogs: {},

  setAgents: (agents) => set({ agents }),

  updateAgentTick: (updates) =>
    set((state) => {
      const updatedAgents = [...state.agents];
      for (const update of updates) {
        const index = updatedAgents.findIndex((a) => a.id === update.id);
        if (index !== -1) {
          updatedAgents[index] = { ...updatedAgents[index], ...update } as Agent;
        }
      }
      return { agents: updatedAgents };
    }),

  updateAgent: (agent) =>
    set((state) => ({
      agents: state.agents.map((a) => (a.id === agent.id ? { ...a, ...agent } : a)),
    })),

  addEvent: (event) =>
    set((state) => ({ events: [...state.events, event].slice(-150) })),

  setSelectedAgent: (selectedAgentId) => set({ selectedAgentId }),

  updateTask: (id, update) =>
    set((state) => ({
      tasks: state.tasks.map((t) => (t.id === id ? { ...t, ...update } : t)),
    })),

  setTasks: (tasks) => set({ tasks }),

  setWorldState: (worldState) =>
    set({ agents: worldState.agents, tasks: worldState.tasks, worldTime: worldState.worldTime }),

  setWorldTime: (worldTime) => set({ worldTime }),

  addWorkspaceFile: (taskId, filename) =>
    set((state) => {
      const existing = state.workspaceFiles[taskId] || [];
      if (existing.includes(filename)) return state;
      return {
        workspaceFiles: {
          ...state.workspaceFiles,
          [taskId]: [...existing, filename],
        },
      };
    }),

  appendTaskLog: (taskId, line) =>
    set((state) => {
      const existing = state.taskLogs[taskId] || [];
      return {
        taskLogs: {
          ...state.taskLogs,
          [taskId]: [...existing, line].slice(-300),
        },
      };
    }),

  setTaskLogs: (taskId, lines) =>
    set((state) => ({
      taskLogs: { ...state.taskLogs, [taskId]: lines },
    })),
}));
