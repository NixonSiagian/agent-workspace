import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { useEffect } from "react";
import { io } from "socket.io-client";
import { useColonyStore } from "@/store/colony";
import PhaserGame from "@/components/PhaserGame";
import { TopBar } from "@/components/ui/TopBar";
import { EventConsole } from "@/components/ui/EventConsole";
import { StatsRow } from "@/components/ui/StatsRow";
import { TaskPanel } from "@/components/ui/TaskPanel";
import { AgentInspector } from "@/components/ui/AgentInspector";
import { useGetWorldState } from "@workspace/api-client-react";

const queryClient = new QueryClient();

function MainDashboard() {
  const { updateAgentTick, updateAgent, addEvent, updateTask, setWorldState } = useColonyStore();

  const { data: worldState } = useGetWorldState({
    query: {
      refetchOnWindowFocus: false,
    }
  });

  useEffect(() => {
    if (worldState) {
      setWorldState(worldState);
    }
  }, [worldState, setWorldState]);

  useEffect(() => {
    const socket = io({ path: "/api/socket.io", transports: ["polling", "websocket"] });

    socket.on("agentTick", (data: { updates: any[]; tickCount: number }) => {
      updateAgentTick(data.updates, data.tickCount);
    });

    socket.on("agentUpdate", (agent) => {
      updateAgent(agent);
    });

    socket.on("worldEvent", (event) => {
      addEvent(event);
    });

    socket.on("taskUpdate", (data) => {
      updateTask(data.id, data);
    });

    return () => {
      socket.disconnect();
    };
  }, [updateAgentTick, updateAgent, addEvent, updateTask]);

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden dark bg-[#080c14] text-foreground font-sans">
      <PhaserGame />
      
      <div className="pointer-events-none absolute inset-0 z-10 p-6 flex flex-col justify-between">
        {/* Top */}
        <div className="w-full">
          <TopBar />
        </div>

        {/* Middle / Sides */}
        <div className="flex-1 flex items-start justify-between mt-6 overflow-hidden">
          <div className="pointer-events-auto h-full pb-6">
            <TaskPanel />
          </div>
          <div className="pointer-events-auto">
            <AgentInspector />
          </div>
        </div>

        {/* Bottom */}
        <div className="w-full flex flex-col justify-end mt-4">
          <StatsRow />
          <EventConsole />
        </div>
      </div>
    </div>
  );
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={MainDashboard} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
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

export default App;
