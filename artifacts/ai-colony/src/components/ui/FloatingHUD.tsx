import { useState, useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import {
  useGetColonyStats,
  useListTasks,
  useListAgents,
  useListEvents,
  useGetAgent,
  getGetAgentQueryKey,
  useCreateTask,
} from "@workspace/api-client-react";
import { useColonyStore } from "@/store/colony";

const MINIMAP_W = 160;
const MINIMAP_H = 104;
const WORLD_W = 40;
const WORLD_H = 26;
const MX = MINIMAP_W / WORLD_W;
const MY = MINIMAP_H / WORLD_H;

const MINIMAP_ROOMS = [
  { id: 'command',    x: 1,  y: 1,  w: 8, h: 6, fill: '#f2e8d4' },
  { id: 'research',   x: 11, y: 1,  w: 8, h: 6, fill: '#d4e4f4' },
  { id: 'developer',  x: 21, y: 1,  w: 8, h: 6, fill: '#d4f0d8' },
  { id: 'debug',      x: 1,  y: 9,  w: 8, h: 6, fill: '#f4d8d8' },
  { id: 'deploy',     x: 11, y: 9,  w: 8, h: 6, fill: '#d8f4e8' },
  { id: 'server',     x: 21, y: 9,  w: 8, h: 6, fill: '#c8d4e4' },
  { id: 'memory',     x: 1,  y: 17, w: 8, h: 6, fill: '#e4d8f4' },
  { id: 'meeting',    x: 11, y: 17, w: 8, h: 6, fill: '#f4e8d4' },
  { id: 'monitoring', x: 21, y: 17, w: 8, h: 6, fill: '#d4e0f4' },
  { id: 'energy',     x: 31, y: 9,  w: 6, h: 6, fill: '#f2f4d4' },
];

const STATUS_COLORS: Record<string, string> = {
  pending:    '#9ca3af',
  planning:   '#60a5fa',
  in_progress:'#f59e0b',
  debugging:  '#f97316',
  completed:  '#22c55e',
  failed:     '#ef4444',
};

const EVENT_COLORS: Record<string, string> = {
  info:    '#3b82f6',
  warning: '#f59e0b',
  critical:'#ef4444',
  success: '#22c55e',
};

const taskSchema = z.object({
  title: z.string().min(1, "Title required"),
  description: z.string().min(1, "Description required"),
  priority: z.enum(["low", "medium", "high", "critical"]),
});
type TaskFormData = z.infer<typeof taskSchema>;

function Minimap() {
  const agents = useColonyStore(s => s.agents);
  return (
    <svg
      width={MINIMAP_W}
      height={MINIMAP_H}
      style={{ display: 'block', borderRadius: 6, border: '1px solid #c8b08060' }}
    >
      <rect width={MINIMAP_W} height={MINIMAP_H} fill="#b8a888" rx={6} />
      {MINIMAP_ROOMS.map(r => (
        <rect
          key={r.id}
          x={r.x * MX}
          y={r.y * MY}
          width={r.w * MX}
          height={r.h * MY}
          fill={r.fill}
          stroke="#3d2810"
          strokeWidth={0.8}
        />
      ))}
      {agents.map(a => (
        <circle
          key={a.id}
          cx={a.posX * MX + MX / 2}
          cy={a.posY * MY + MY / 2}
          r={2.5}
          fill={a.color || '#ff6600'}
          stroke="#ffffff"
          strokeWidth={0.6}
        />
      ))}
    </svg>
  );
}

export function FloatingHUD() {
  const [showTaskModal, setShowTaskModal] = useState(false);
  const [showEvents, setShowEvents] = useState(false);
  const [showMinimap, setShowMinimap] = useState(true);
  const eventsEndRef = useRef<HTMLDivElement>(null);

  const agents = useColonyStore(s => s.agents);
  const storeTasks = useColonyStore(s => s.tasks);
  const events = useColonyStore(s => s.events);
  const selectedAgentId = useColonyStore(s => s.selectedAgentId);
  const setTasks = useColonyStore(s => s.setTasks);
  const setAgents = useColonyStore(s => s.setAgents);
  const setSelectedAgent = useColonyStore(s => s.setSelectedAgent);

  const { data: stats } = useGetColonyStats({ query: { refetchInterval: 5000 } });
  const { data: serverTasks } = useListTasks(undefined, { query: { refetchInterval: 15000 } });
  const { data: serverAgents } = useListAgents({ query: { refetchInterval: 20000 } });
  const { data: serverEvents } = useListEvents(undefined, { query: { refetchInterval: 30000 } });

  const agentKey = getGetAgentQueryKey(selectedAgentId ?? '');
  const { data: selectedAgent } = useGetAgent(selectedAgentId ?? '', {
    query: { enabled: !!selectedAgentId, queryKey: agentKey },
  });

  useEffect(() => { if (serverTasks) setTasks(serverTasks); }, [serverTasks, setTasks]);
  useEffect(() => { if (serverAgents) setAgents(serverAgents); }, [serverAgents, setAgents]);

  useEffect(() => {
    if (showEvents && eventsEndRef.current) {
      eventsEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [events, showEvents]);

  const { register, handleSubmit, reset, formState: { errors }, setValue, watch } = useForm<TaskFormData>({
    resolver: zodResolver(taskSchema),
    defaultValues: { priority: 'medium' },
  });
  const priority = watch('priority');

  const { mutate: createTask, isPending } = useCreateTask({
    mutation: {
      onSuccess: () => { reset(); setShowTaskModal(false); },
    },
  });

  const onSubmit = (data: TaskFormData) => {
    createTask({ data });
  };

  const activeCount = agents.filter(a => a.state !== 'sleeping' && a.state !== 'idle').length;
  const health = stats?.colonyHealth ?? 100;
  const healthColor = health > 80 ? '#22c55e' : health > 50 ? '#eab308' : '#ef4444';
  const avgEnergy = stats?.avgEnergy ?? 0;

  const allEvents = [
    ...(serverEvents || []),
    ...events,
  ].slice(-80);

  const recentTasks = storeTasks.slice(-12).reverse();

  return (
    <>
      {/* Top-left: Colony status chip */}
      <div
        data-testid="colony-chip"
        className="fixed top-3 left-3 z-20 flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium"
        style={{
          background: 'rgba(255,255,255,0.88)',
          backdropFilter: 'blur(8px)',
          border: '1px solid rgba(93,61,30,0.2)',
          color: '#3d2810',
          boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
          fontFamily: 'monospace',
        }}
      >
        <span
          style={{
            width: 8, height: 8, borderRadius: '50%',
            background: healthColor,
            display: 'inline-block',
            boxShadow: `0 0 4px ${healthColor}`,
          }}
        />
        <span style={{ fontWeight: 700 }}>AI Colony</span>
        <span style={{ color: '#9b7a58' }}>|</span>
        <span>{activeCount}/{agents.length || 8} active</span>
      </div>

      {/* Top-right: minimap toggle + panel */}
      <div className="fixed top-3 right-3 z-20 flex flex-col items-end gap-2">
        <button
          onClick={() => setShowMinimap(v => !v)}
          style={{
            background: 'rgba(255,255,255,0.88)',
            backdropFilter: 'blur(8px)',
            border: '1px solid rgba(93,61,30,0.2)',
            borderRadius: 6,
            padding: '4px 10px',
            fontSize: 11,
            fontFamily: 'monospace',
            color: '#3d2810',
            cursor: 'pointer',
            boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
          }}
        >
          {showMinimap ? 'Hide Map' : 'Map'}
        </button>
        {showMinimap && (
          <div style={{ boxShadow: '0 4px 16px rgba(0,0,0,0.18)', borderRadius: 8 }}>
            <Minimap />
          </div>
        )}
      </div>

      {/* Selected agent card */}
      {selectedAgentId && (
        <div
          data-testid="agent-card"
          className="fixed bottom-20 right-3 z-20 rounded-xl"
          style={{
            width: 220,
            background: 'rgba(255,255,255,0.94)',
            backdropFilter: 'blur(10px)',
            border: '1px solid rgba(93,61,30,0.2)',
            boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
            fontFamily: 'monospace',
            color: '#3d2810',
          }}
        >
          <div
            style={{ padding: '10px 12px 8px', borderBottom: '1px solid rgba(93,61,30,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                style={{
                  width: 12, height: 12, borderRadius: '50%',
                  background: selectedAgent?.color || agents.find(a => a.id === selectedAgentId)?.color || '#ff6600',
                  display: 'inline-block',
                  border: '1.5px solid rgba(0,0,0,0.15)',
                }}
              />
              <span style={{ fontWeight: 700, fontSize: 13 }}>
                {selectedAgent?.name || agents.find(a => a.id === selectedAgentId)?.name || '...'}
              </span>
            </div>
            <button
              onClick={() => setSelectedAgent(null)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 14, color: '#9b7a58', lineHeight: 1 }}
            >
              ×
            </button>
          </div>

          <div style={{ padding: '10px 12px', fontSize: 11, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {selectedAgent?.role && (
              <div style={{ color: '#7a5230', fontSize: 10 }}>{selectedAgent.role.toUpperCase()}</div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ color: '#9b7a58', minWidth: 40 }}>State</span>
              <span
                style={{
                  background: '#f2e8d4',
                  borderRadius: 4,
                  padding: '1px 6px',
                  fontSize: 10,
                  fontWeight: 600,
                  textTransform: 'capitalize',
                }}
              >
                {selectedAgent?.state || agents.find(a => a.id === selectedAgentId)?.state || 'idle'}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#7a5230' }}>
                <span>Energy</span>
                <span>{Math.round(selectedAgent?.energy ?? agents.find(a => a.id === selectedAgentId)?.energy ?? 0)}%</span>
              </div>
              <div style={{ height: 5, background: '#e8dcc8', borderRadius: 3, overflow: 'hidden' }}>
                <div
                  style={{
                    height: '100%',
                    width: `${selectedAgent?.energy ?? agents.find(a => a.id === selectedAgentId)?.energy ?? 0}%`,
                    background: '#22c55e',
                    borderRadius: 3,
                    transition: 'width 0.5s',
                  }}
                />
              </div>
            </div>

            {selectedAgent?.personality && (
              <div style={{ fontSize: 9, color: '#9b7a58', fontStyle: 'italic', lineHeight: 1.4 }}>
                {selectedAgent.personality}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Event log slide-up panel */}
      {showEvents && (
        <div
          data-testid="event-log"
          className="fixed left-3 right-3 z-20 rounded-t-xl"
          style={{
            bottom: 60,
            maxHeight: 220,
            background: 'rgba(255,255,255,0.96)',
            backdropFilter: 'blur(10px)',
            border: '1px solid rgba(93,61,30,0.2)',
            borderBottom: 'none',
            boxShadow: '0 -4px 20px rgba(0,0,0,0.12)',
            fontFamily: 'monospace',
            overflowY: 'auto',
          }}
        >
          <div style={{ padding: '8px 12px 4px', borderBottom: '1px solid rgba(93,61,30,0.1)', fontSize: 10, fontWeight: 700, color: '#5c3d1e', letterSpacing: '0.05em' }}>
            LIVE EVENTS
          </div>
          <div style={{ padding: '4px 0', fontSize: 10, color: '#4a2e10' }}>
            {allEvents.length === 0 && (
              <div style={{ padding: '8px 12px', color: '#9b7a58' }}>No events yet...</div>
            )}
            {allEvents.map((ev, i) => {
              const ts = ev.timestamp ? new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
              const sev = (ev as any).severity || 'info';
              return (
                <div
                  key={ev.id || i}
                  style={{ padding: '3px 12px', borderBottom: '1px solid rgba(0,0,0,0.03)', display: 'flex', gap: 8 }}
                >
                  <span style={{ color: '#9b7a58', minWidth: 68, flexShrink: 0 }}>{ts}</span>
                  <span style={{ color: EVENT_COLORS[sev] || '#4a2e10', textTransform: 'uppercase', fontSize: 9, fontWeight: 700, minWidth: 52, flexShrink: 0 }}>[{sev}]</span>
                  <span>{ev.message}</span>
                </div>
              );
            })}
            <div ref={eventsEndRef} />
          </div>
        </div>
      )}

      {/* Task list panel */}
      {showTaskModal && !showTaskModal && null /* placeholder */}

      {/* Bottom toolbar */}
      <div
        data-testid="bottom-toolbar"
        className="fixed bottom-0 left-0 right-0 z-20 flex items-center justify-between px-4"
        style={{
          height: 56,
          background: 'rgba(255,255,255,0.90)',
          backdropFilter: 'blur(12px)',
          borderTop: '1px solid rgba(93,61,30,0.15)',
          boxShadow: '0 -2px 12px rgba(0,0,0,0.1)',
          fontFamily: 'monospace',
        }}
      >
        {/* Left: New Task button */}
        <button
          onClick={() => setShowTaskModal(true)}
          style={{
            background: '#5c3d1e',
            color: '#f5edd8',
            border: 'none',
            borderRadius: 8,
            padding: '7px 16px',
            fontSize: 12,
            fontWeight: 700,
            fontFamily: 'monospace',
            cursor: 'pointer',
            letterSpacing: '0.03em',
          }}
        >
          + New Task
        </button>

        {/* Center: stats chips */}
        <div style={{ display: 'flex', gap: 16, alignItems: 'center', fontSize: 11, color: '#5c3d1e' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
            <span style={{ fontWeight: 700, fontSize: 14, color: '#3d2810' }}>{activeCount}</span>
            <span style={{ color: '#9b7a58', fontSize: 9 }}>ACTIVE</span>
          </div>
          <div style={{ width: 1, height: 24, background: 'rgba(93,61,30,0.2)' }} />
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
            <span style={{ fontWeight: 700, fontSize: 14, color: healthColor }}>{health}%</span>
            <span style={{ color: '#9b7a58', fontSize: 9 }}>HEALTH</span>
          </div>
          <div style={{ width: 1, height: 24, background: 'rgba(93,61,30,0.2)' }} />
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
            <span style={{ fontWeight: 700, fontSize: 14, color: '#3d2810' }}>{stats?.completedTasks ?? 0}</span>
            <span style={{ color: '#9b7a58', fontSize: 9 }}>DONE</span>
          </div>
          <div style={{ width: 1, height: 24, background: 'rgba(93,61,30,0.2)' }} />
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
            <span style={{ fontWeight: 700, fontSize: 14, color: '#3d2810' }}>{Math.round(avgEnergy)}%</span>
            <span style={{ color: '#9b7a58', fontSize: 9 }}>ENERGY</span>
          </div>
        </div>

        {/* Right: Events + Tasks toggles */}
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={() => setShowEvents(v => !v)}
            style={{
              background: showEvents ? '#5c3d1e' : 'rgba(93,61,30,0.1)',
              color: showEvents ? '#f5edd8' : '#5c3d1e',
              border: '1px solid rgba(93,61,30,0.2)',
              borderRadius: 8,
              padding: '6px 14px',
              fontSize: 11,
              fontWeight: 600,
              fontFamily: 'monospace',
              cursor: 'pointer',
            }}
          >
            Events {showEvents ? '▼' : '▲'}
          </button>
          <button
            onClick={() => setShowTaskModal(true)}
            style={{
              background: 'rgba(93,61,30,0.1)',
              color: '#5c3d1e',
              border: '1px solid rgba(93,61,30,0.2)',
              borderRadius: 8,
              padding: '6px 14px',
              fontSize: 11,
              fontWeight: 600,
              fontFamily: 'monospace',
              cursor: 'pointer',
            }}
          >
            Tasks ({recentTasks.length})
          </button>
        </div>
      </div>

      {/* Task modal */}
      {showTaskModal && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center"
          style={{ background: 'rgba(0,0,0,0.3)', backdropFilter: 'blur(3px)' }}
          onClick={e => { if (e.target === e.currentTarget) setShowTaskModal(false); }}
        >
          <div
            data-testid="task-modal"
            style={{
              background: '#faf6ef',
              border: '1px solid rgba(93,61,30,0.25)',
              borderRadius: 16,
              boxShadow: '0 20px 60px rgba(0,0,0,0.2)',
              width: 520,
              maxWidth: 'calc(100vw - 32px)',
              fontFamily: 'monospace',
              overflow: 'hidden',
            }}
          >
            {/* Modal header */}
            <div style={{ padding: '16px 20px 12px', borderBottom: '1px solid rgba(93,61,30,0.12)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 800, fontSize: 14, color: '#3d2810', letterSpacing: '0.04em' }}>ASSIGN TASK</span>
              <button
                onClick={() => setShowTaskModal(false)}
                style={{ background: 'none', border: 'none', fontSize: 18, color: '#9b7a58', cursor: 'pointer', lineHeight: 1 }}
              >
                ×
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit(onSubmit)} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <label style={{ fontSize: 10, fontWeight: 700, color: '#7a5230', letterSpacing: '0.06em' }}>TASK TITLE</label>
                <input
                  {...register('title')}
                  placeholder="e.g. Build REST API endpoint"
                  style={{
                    background: '#fff',
                    border: `1px solid ${errors.title ? '#ef4444' : 'rgba(93,61,30,0.2)'}`,
                    borderRadius: 8,
                    padding: '9px 12px',
                    fontSize: 12,
                    fontFamily: 'monospace',
                    color: '#3d2810',
                    outline: 'none',
                  }}
                />
                {errors.title && <span style={{ fontSize: 10, color: '#ef4444' }}>{errors.title.message}</span>}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <label style={{ fontSize: 10, fontWeight: 700, color: '#7a5230', letterSpacing: '0.06em' }}>DESCRIPTION</label>
                <textarea
                  {...register('description')}
                  placeholder="Describe what the AI agents should do..."
                  rows={3}
                  style={{
                    background: '#fff',
                    border: `1px solid ${errors.description ? '#ef4444' : 'rgba(93,61,30,0.2)'}`,
                    borderRadius: 8,
                    padding: '9px 12px',
                    fontSize: 12,
                    fontFamily: 'monospace',
                    color: '#3d2810',
                    outline: 'none',
                    resize: 'vertical',
                    minHeight: 72,
                  }}
                />
                {errors.description && <span style={{ fontSize: 10, color: '#ef4444' }}>{errors.description.message}</span>}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <label style={{ fontSize: 10, fontWeight: 700, color: '#7a5230', letterSpacing: '0.06em' }}>PRIORITY</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  {(['low', 'medium', 'high', 'critical'] as const).map(p => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setValue('priority', p)}
                      style={{
                        flex: 1,
                        padding: '7px 4px',
                        borderRadius: 7,
                        fontSize: 10,
                        fontWeight: 700,
                        fontFamily: 'monospace',
                        cursor: 'pointer',
                        letterSpacing: '0.04em',
                        textTransform: 'uppercase',
                        border: '1.5px solid',
                        borderColor: priority === p
                          ? ({ low: '#22c55e', medium: '#3b82f6', high: '#f59e0b', critical: '#ef4444' }[p])
                          : 'rgba(93,61,30,0.15)',
                        background: priority === p
                          ? ({ low: '#dcfce7', medium: '#dbeafe', high: '#fef3c7', critical: '#fee2e2' }[p])
                          : 'transparent',
                        color: priority === p
                          ? ({ low: '#166534', medium: '#1e40af', high: '#92400e', critical: '#991b1b' }[p])
                          : '#9b7a58',
                      }}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              {/* Recent tasks */}
              {recentTasks.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 140, overflowY: 'auto' }}>
                  <div style={{ fontSize: 9, fontWeight: 700, color: '#9b7a58', letterSpacing: '0.06em', marginBottom: 2 }}>RECENT TASKS</div>
                  {recentTasks.slice(0, 6).map(t => (
                    <div
                      key={t.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '4px 8px',
                        background: 'rgba(93,61,30,0.05)',
                        borderRadius: 5,
                        fontSize: 10,
                      }}
                    >
                      <span
                        style={{
                          width: 7, height: 7, borderRadius: '50%',
                          background: STATUS_COLORS[t.status] || '#9ca3af',
                          flexShrink: 0,
                        }}
                      />
                      <span style={{ color: '#3d2810', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {t.title}
                      </span>
                      <span style={{ color: '#9b7a58', fontSize: 9, textTransform: 'capitalize', flexShrink: 0 }}>
                        {t.status.replace('_', ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <button
                type="submit"
                disabled={isPending}
                style={{
                  background: isPending ? '#9b7a58' : '#5c3d1e',
                  color: '#f5edd8',
                  border: 'none',
                  borderRadius: 10,
                  padding: '11px 20px',
                  fontSize: 12,
                  fontWeight: 800,
                  fontFamily: 'monospace',
                  cursor: isPending ? 'not-allowed' : 'pointer',
                  letterSpacing: '0.04em',
                }}
              >
                {isPending ? 'Assigning...' : 'Assign to Colony'}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
