import type { SessionContext, TaskState } from "@engram/shared-types";
import type {
  SessionQuery,
  SessionStore,
  SessionTaskBinding,
  SessionTaskQuery,
  TaskTimelineEvent,
  TaskTimelineQuery,
} from "./session-store.js";

function matchesTaskQuery(task: TaskState, query: SessionTaskQuery): boolean {
  if (query.sessionId && task.sessionId !== query.sessionId) return false;
  if (query.workspaceId && task.workspaceId !== query.workspaceId) return false;
  if (query.threadId && task.threadId !== query.threadId) return false;
  if (query.parentTaskId && task.parentTaskId !== query.parentTaskId) return false;
  if (query.taskType && task.taskType !== query.taskType) return false;
  if (query.status && task.status !== query.status) return false;
  return true;
}

function matchesSessionQuery(session: SessionContext, query: SessionQuery): boolean {
  if (query.workspaceId && session.workspaceId !== query.workspaceId) return false;
  if (query.userId && session.userId !== query.userId) return false;
  if (query.channelId && session.channelId !== query.channelId) return false;
  if (query.source && session.source !== query.source) return false;
  return true;
}

function matchesTimelineQuery(event: TaskTimelineEvent, query: TaskTimelineQuery): boolean {
  if (query.taskId && event.taskId !== query.taskId) return false;
  if (query.sessionId && event.sessionId !== query.sessionId) return false;
  if (query.threadId && event.threadId !== query.threadId) return false;
  if (query.workspaceId && event.workspaceId !== query.workspaceId) return false;
  if (
    query.eventTypes &&
    query.eventTypes.length > 0 &&
    !query.eventTypes.includes(event.eventType)
  ) {
    return false;
  }
  return true;
}

function applyLimit<T>(items: T[], limit: number | undefined): T[] {
  return typeof limit === "number" && limit >= 0 ? items.slice(0, limit) : items;
}

/**
 * In-memory implementation of SessionStore.
 * Suitable for development and testing. Not persistent across restarts.
 */
export class InMemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, SessionContext>();
  private readonly tasks = new Map<string, TaskState>();
  private readonly bindings: SessionTaskBinding[] = [];
  private readonly timeline: TaskTimelineEvent[] = [];

  async get(id: string): Promise<SessionContext | undefined> {
    return this.sessions.get(id);
  }

  async getTask(id: string): Promise<TaskState | undefined> {
    return this.tasks.get(id);
  }

  async upsert(session: SessionContext): Promise<SessionContext> {
    this.sessions.set(session.id, session);
    return session;
  }

  async bindTask(binding: SessionTaskBinding): Promise<void> {
    const exists = this.bindings.some(
      (e) =>
        e.sessionId === binding.sessionId &&
        e.taskId === binding.taskId &&
        e.threadId === binding.threadId
    );
    if (!exists) {
      this.bindings.push(binding);
    }
  }

  async attachTaskState(task: TaskState): Promise<void> {
    this.tasks.set(task.id, task);
  }

  async appendTimeline(event: TaskTimelineEvent): Promise<void> {
    this.timeline.push(event);
  }

  async listSessions(query: SessionQuery = {}): Promise<SessionContext[]> {
    const matches = [...this.sessions.values()].filter((s) => matchesSessionQuery(s, query));
    return applyLimit(matches, query.limit);
  }

  async listTasks(query: SessionTaskQuery = {}): Promise<TaskState[]> {
    const matches = [...this.tasks.values()].filter((t) => matchesTaskQuery(t, query));
    return applyLimit(matches, query.limit);
  }

  async listTasksBySession(sessionId: string): Promise<TaskState[]> {
    return this.listTasks({ sessionId });
  }

  async listTasksByWorkspace(workspaceId: string): Promise<TaskState[]> {
    return this.listTasks({ workspaceId });
  }

  async listTasksByParent(parentTaskId: string): Promise<TaskState[]> {
    return this.listTasks({ parentTaskId });
  }

  async listBindings(sessionId?: string): Promise<SessionTaskBinding[]> {
    return typeof sessionId === "string"
      ? this.bindings.filter((b) => b.sessionId === sessionId)
      : [...this.bindings];
  }

  async listTimeline(query: TaskTimelineQuery = {}): Promise<TaskTimelineEvent[]> {
    const matches = this.timeline.filter((e) => matchesTimelineQuery(e, query));
    return applyLimit(matches, query.limit);
  }

  async listByWorkspace(workspaceId: string): Promise<SessionContext[]> {
    return [...this.sessions.values()].filter((s) => s.workspaceId === workspaceId);
  }
}

export function createInMemorySessionStore(): InMemorySessionStore {
  return new InMemorySessionStore();
}
