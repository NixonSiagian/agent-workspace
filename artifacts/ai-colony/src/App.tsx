import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { useEffect } from "react";
import { io } from "socket.io-client";
import { useColonyStore } from "@/store/colony";
import PhaserGame from "@/components/PhaserGame";
import { FloatingHUD } from "@/components/ui/FloatingHUD";
import { useGetWorldState } from "@workspace/api-client-react";

const queryClient = new QueryClient();

function Colony() {
  const {
    updateAgentTick,
    updateAgent,
    addEvent,
    updateTask,
    setWorldState,
    addWorkspaceFile,
    appendTaskLog,
  } = useColonyStore();

  const { data: worldState } = useGetWorldState({
    query: { refetchOnWindowFocus: false },
  });

  useEffect(() => {
    if (worldState) setWorldState(worldState);
  }, [worldState, setWorldState]);

  useEffect(() => {
    const socket = io({ path: "/api/socket.io", transports: ["polling", "websocket"] });

    socket.on("agentTick", (data: { updates: any[]; tickCount: number }) => {
      updateAgentTick(data.updates, data.tickCount);
    });

    socket.on("agentUpdate", (agent: any) => updateAgent(agent));

    socket.on("worldEvent", (event: any) => addEvent(event));

    socket.on("taskUpdate", (data: any) => updateTask(data.id, data));

    // Real execution: file created in workspace
    socket.on("fileCreated", (data: { taskId: string; filename: string; timestamp: string }) => {
      addWorkspaceFile(data.taskId, data.filename);
    });

    // Real execution: streaming log line from backend
    socket.on("taskLog", (data: { taskId: string; line: string }) => {
      appendTaskLog(data.taskId, data.line);
    });

    return () => {
      socket.disconnect();
    };
  }, [updateAgentTick, updateAgent, addEvent, updateTask, addWorkspaceFile, appendTaskLog]);

  return (
    <div className="fixed inset-0 w-full h-full overflow-hidden" style={{ background: '#b8a888' }}>
      <PhaserGame />
      <FloatingHUD />
    </div>
  );
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={Colony} />
      <Route component={NotFound} />
    </Switch>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
