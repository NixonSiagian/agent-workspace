export interface Room {
  id: string;
  name: string;
  type: string;
  tileX: number;
  tileY: number;
  width: number;
  height: number;
  capacity: number;
  currentAgents: string[];
  activity: string;
}

export const ROOMS: Room[] = [
  { id: "command", name: "Command Center", type: "command", tileX: 1, tileY: 1, width: 8, height: 6, capacity: 3, currentAgents: [], activity: "Coordinating operations" },
  { id: "research", name: "Research Lab", type: "research", tileX: 11, tileY: 1, width: 8, height: 6, capacity: 3, currentAgents: [], activity: "Analyzing data" },
  { id: "developer", name: "Developer Room", type: "developer", tileX: 21, tileY: 1, width: 8, height: 6, capacity: 4, currentAgents: [], activity: "Writing code" },
  { id: "debug", name: "Debug Terminal", type: "debug", tileX: 1, tileY: 9, width: 8, height: 6, capacity: 2, currentAgents: [], activity: "Fixing bugs" },
  { id: "deploy", name: "Deploy Bay", type: "deploy", tileX: 11, tileY: 9, width: 8, height: 6, capacity: 2, currentAgents: [], activity: "Deploying builds" },
  { id: "server", name: "Server Room", type: "server", tileX: 21, tileY: 9, width: 8, height: 6, capacity: 2, currentAgents: [], activity: "Managing infrastructure" },
  { id: "memory", name: "Memory Vault", type: "memory", tileX: 1, tileY: 17, width: 8, height: 6, capacity: 2, currentAgents: [], activity: "Storing knowledge" },
  { id: "meeting", name: "Meeting Room", type: "meeting", tileX: 11, tileY: 17, width: 8, height: 6, capacity: 6, currentAgents: [], activity: "Strategic planning" },
  { id: "monitoring", name: "Monitoring Center", type: "monitoring", tileX: 21, tileY: 17, width: 8, height: 6, capacity: 3, currentAgents: [], activity: "Watching systems" },
  { id: "energy", name: "Energy Core", type: "energy", tileX: 31, tileY: 9, width: 6, height: 6, capacity: 1, currentAgents: [], activity: "Power management" },
];

export function getRoomById(id: string): Room | undefined {
  return ROOMS.find(r => r.id === id);
}

export function getRoomCenter(room: Room): { x: number; y: number } {
  return {
    x: room.tileX + Math.floor(room.width / 2),
    y: room.tileY + Math.floor(room.height / 2),
  };
}

export function getRoomForRole(role: string): string {
  const roleRoomMap: Record<string, string> = {
    Manager: "command",
    Researcher: "research",
    Developer: "developer",
    Debugger: "debug",
    Deployer: "deploy",
    Architect: "command",
    Browser: "developer",
    Publisher: "deploy",
    SEO: "monitoring",
    "Social Media": "meeting",
    Designer: "memory",
    Content: "research",
    Marketing: "meeting",
  };
  return roleRoomMap[role] || "command";
}
