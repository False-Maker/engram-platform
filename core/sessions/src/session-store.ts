import type {
  JsonObject,
  SessionContext,
  TaskState,
  Timestamp
} from "@engram/shared-types";

export type SessionTaskBinding = {
  sessionId: string;
  taskId: string;
  threadId?: string;
};

export type SessionQuery = {
  workspaceId?: string;
  userId?: string;
  channelId?: string;
  source?: SessionContext["source"];
  limit?: number;
};

export type SessionTaskQuery = {
  sessionId?: string;
  workspaceId?: string;
  threadId?: string;
  parentTaskId?: string;
  taskType?: TaskState["taskType"];
  status?: TaskState["status"];
  limit?: number;
};

export type TaskTimelineEventType =
  | "task_created"
  | "task_queued"
  | "task_dispatch_started"
  | "task_cancel_requested"
  | "task_cancelled"
  | "task_failed"
  | "task_retried"
  | "task_recovered"
  | "issue_triaged"
  | "planner_started"
  | "planner_completed"
  | "execution_started"
  | "execution_completed"
  | "memory_sync_triggered"
  | "artifacts_persisted"
  | "memory_persisted"
  | "skill_crystallized"
  | "learning_recorded"
  | "task_completed"
  | "subagent_dispatched";

export type TaskTimelineEvent = {
  id: string;
  taskId: string;
  sessionId: string;
  threadId?: string;
  workspaceId?: string;
  eventType: TaskTimelineEventType;
  message: string;
  metadata?: JsonObject;
  createdAt: Timestamp;
};

export type TaskTimelineQuery = {
  taskId?: string;
  sessionId?: string;
  threadId?: string;
  workspaceId?: string;
  eventTypes?: TaskTimelineEventType[];
  limit?: number;
};

export interface SessionStore {
  get(id: string): Promise<SessionContext | undefined>;
  getTask(id: string): Promise<TaskState | undefined>;
  upsert(session: SessionContext): Promise<SessionContext>;
  bindTask(binding: SessionTaskBinding): Promise<void>;
  attachTaskState(task: TaskState): Promise<void>;
  appendTimeline(event: TaskTimelineEvent): Promise<void>;
  listSessions(query?: SessionQuery): Promise<SessionContext[]>;
  listTasks(query?: SessionTaskQuery): Promise<TaskState[]>;
  listTasksBySession(sessionId: string): Promise<TaskState[]>;
  listTasksByWorkspace(workspaceId: string): Promise<TaskState[]>;
  listTasksByParent(parentTaskId: string): Promise<TaskState[]>;
  listBindings(sessionId?: string): Promise<SessionTaskBinding[]>;
  listTimeline(query?: TaskTimelineQuery): Promise<TaskTimelineEvent[]>;
  listByWorkspace(workspaceId: string): Promise<SessionContext[]>;
}

export type ParsedSessionKey = {
  raw: string;
  agentId: string;
  parts: string[];
  isAgentScoped: boolean;
  subagentDepth: number;
};

const DEFAULT_SESSION_AGENT_ID = "main";

function normalizeSessionToken(value: string | undefined | null): string {
  return (value ?? "").trim().toLowerCase();
}

export function normalizeSessionAgentId(value: string | undefined | null): string {
  return normalizeSessionToken(value) || DEFAULT_SESSION_AGENT_ID;
}

export function parseSessionKey(sessionKey: string | undefined | null): ParsedSessionKey {
  const raw = (sessionKey ?? "").trim();
  if (!raw) {
    return {
      raw: "",
      agentId: DEFAULT_SESSION_AGENT_ID,
      parts: [],
      isAgentScoped: false,
      subagentDepth: 0
    };
  }

  const lowered = raw.toLowerCase();
  if (!lowered.startsWith("agent:")) {
    return {
      raw,
      agentId: DEFAULT_SESSION_AGENT_ID,
      parts: lowered.split(":").filter(Boolean),
      isAgentScoped: false,
      subagentDepth: 0
    };
  }

  const parts = lowered.split(":").filter(Boolean);
  const agentId = normalizeSessionAgentId(parts[1]);
  const subagentDepth = parts.filter((part) => part === "subagent").length;
  return {
    raw,
    agentId,
    parts,
    isAgentScoped: true,
    subagentDepth
  };
}

export function buildMainSessionKey(agentId?: string): string {
  return `agent:${normalizeSessionAgentId(agentId)}:main`;
}

export function buildScopedSessionKey(input: {
  agentId?: string;
  scope?: string;
  peerId?: string;
}): string {
  const agentId = normalizeSessionAgentId(input.agentId);
  const scope = normalizeSessionToken(input.scope) || "main";
  const peerId = normalizeSessionToken(input.peerId);
  if (!peerId) {
    return `agent:${agentId}:${scope}`;
  }
  return `agent:${agentId}:${scope}:${peerId}`;
}

export function getSubagentDepth(sessionKey: string | undefined | null): number {
  return parseSessionKey(sessionKey).subagentDepth;
}
