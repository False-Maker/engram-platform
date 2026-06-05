import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Artifact, SessionContext, SkillSnapshot, TaskState } from "@engram/shared-types";
import type {
  ArtifactBatchWriteResult,
  ArtifactDeleteResult,
  ArtifactQuery,
  ArtifactStore,
  ArtifactWriteResult
} from "@engram/core-artifacts";
import type {
  LearningRecord,
  LearningRecordQuery,
  LearningStore,
  LearningWorkflowEvent,
  LearningWorkflowEventQuery
} from "@engram/core-learning";
import {
  filterStoredSkillSnapshots,
  type SkillStore,
  type SkillStoreFilter
} from "@engram/core-skills";
import type {
  SessionQuery,
  SessionStore,
  SessionTaskBinding,
  SessionTaskQuery,
  TaskTimelineEvent,
  TaskTimelineQuery
} from "@engram/core-sessions";

import { resolvePlatformStateSqliteConfig } from "./config.js";
import type {
  PlatformStateSqliteConfig,
  PlatformStateSqliteEnvSource
} from "./types.js";

type SqlitePrimitive = string | number | null;
type SqliteParams = SqlitePrimitive[];

type SqliteRow = {
  id?: string;
  session_id?: string;
  task_id?: string;
  thread_id?: string;
  workspace_id?: string;
  user_id?: string;
  channel_id?: string;
  source?: string;
  parent_task_id?: string;
  task_type?: string;
  status?: string;
  event_type?: string;
  kind?: string;
  execution_run_id?: string;
  approval_status?: string;
  learning_status?: string;
  enabled?: number;
  data: string;
};

function parseJson<T>(raw: string): T {
  return JSON.parse(raw) as T;
}

function applyLimit<T>(items: T[], limit?: number): T[] {
  return typeof limit === "number" && limit >= 0 ? items.slice(0, limit) : items;
}

function normalizeThreadId(value: string | undefined): string {
  return value ?? "";
}

function buildWhereClause(
  filters: Array<{
    condition: string;
    value: SqlitePrimitive | undefined;
  }>
): {
  sql: string;
  params: SqliteParams;
} {
  const clauses: string[] = [];
  const params: SqliteParams = [];

  for (const filter of filters) {
    if (filter.value === undefined) {
      continue;
    }

    clauses.push(filter.condition);
    params.push(filter.value);
  }

  return {
    sql: clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "",
    params
  };
}

function readRows<T>(rows: unknown[]): T[] {
  return rows.map((row) => parseJson<T>((row as SqliteRow).data));
}

class SqlitePlatformStateRepository {
  private readonly database: any;

  private constructor(
    private readonly config: PlatformStateSqliteConfig,
    database: any
  ) {
    this.database = database;
    this.database.exec(`PRAGMA journal_mode = ${config.journalMode};`);
    this.database.exec(`PRAGMA busy_timeout = ${config.busyTimeoutMs};`);
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT,
        user_id TEXT,
        channel_id TEXT,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_workspace ON sessions(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_channel ON sessions(channel_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_source ON sessions(source);

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        workspace_id TEXT,
        thread_id TEXT,
        parent_task_id TEXT,
        task_type TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_session ON tasks(session_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_workspace ON tasks(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_thread ON tasks(thread_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_type_status ON tasks(task_type, status);

      CREATE TABLE IF NOT EXISTS bindings (
        session_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        thread_id TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (session_id, task_id, thread_id)
      );
      CREATE INDEX IF NOT EXISTS idx_bindings_session ON bindings(session_id);

      CREATE TABLE IF NOT EXISTS timeline (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        thread_id TEXT,
        workspace_id TEXT,
        event_type TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_timeline_task ON timeline(task_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_timeline_session ON timeline(session_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_timeline_workspace ON timeline(workspace_id, created_at);

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        session_id TEXT,
        workspace_id TEXT,
        execution_run_id TEXT,
        kind TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_artifacts_task ON artifacts(task_id);
      CREATE INDEX IF NOT EXISTS idx_artifacts_session ON artifacts(session_id);
      CREATE INDEX IF NOT EXISTS idx_artifacts_workspace ON artifacts(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_artifacts_kind ON artifacts(kind);
      CREATE INDEX IF NOT EXISTS idx_artifacts_execution_run ON artifacts(execution_run_id);

      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        workspace_id TEXT,
        enabled INTEGER NOT NULL,
        loaded_at TEXT NOT NULL,
        updated_at TEXT,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_skills_workspace ON skills(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_skills_enabled ON skills(enabled);

      CREATE TABLE IF NOT EXISTS learning_records (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        thread_id TEXT,
        workspace_id TEXT,
        owner_kind TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        skill_id TEXT,
        kind TEXT NOT NULL,
        learning_status TEXT NOT NULL,
        approval_status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_learning_task ON learning_records(task_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_learning_session ON learning_records(session_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_learning_thread ON learning_records(thread_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_learning_workspace ON learning_records(workspace_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_learning_owner ON learning_records(owner_kind, owner_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_learning_skill ON learning_records(skill_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_learning_status ON learning_records(learning_status, approval_status);

      CREATE TABLE IF NOT EXISTS learning_workflow_events (
        id TEXT PRIMARY KEY,
        record_id TEXT NOT NULL,
        record_kind TEXT NOT NULL,
        event_type TEXT NOT NULL,
        owner_kind TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        workspace_id TEXT,
        session_id TEXT,
        thread_id TEXT,
        task_id TEXT,
        skill_id TEXT,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_learning_events_record ON learning_workflow_events(record_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_learning_events_owner ON learning_workflow_events(owner_kind, owner_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_learning_events_task ON learning_workflow_events(task_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_learning_events_session ON learning_workflow_events(session_id, created_at);
    `);
  }

  static async create(config: PlatformStateSqliteConfig): Promise<SqlitePlatformStateRepository> {
    if (config.filePath !== ":memory:") {
      await mkdir(path.dirname(config.filePath), {
        recursive: true
      });
      if (config.resetOnBoot) {
        await rm(config.filePath, {
          force: true
        }).catch(() => undefined);
      }
    }

    const database = new DatabaseSync(config.filePath);
    return new SqlitePlatformStateRepository(config, database);
  }

  getSession(id: string): SessionContext | undefined {
    const row = this.database.prepare(
      "SELECT data FROM sessions WHERE id = ?"
    ).get(id) as SqliteRow | undefined;
    return row ? parseJson<SessionContext>(row.data) : undefined;
  }

  getTask(id: string): TaskState | undefined {
    const row = this.database.prepare(
      "SELECT data FROM tasks WHERE id = ?"
    ).get(id) as SqliteRow | undefined;
    return row ? parseJson<TaskState>(row.data) : undefined;
  }

  getArtifact(id: string): Artifact | undefined {
    const row = this.database.prepare(
      "SELECT data FROM artifacts WHERE id = ?"
    ).get(id) as SqliteRow | undefined;
    return row ? parseJson<Artifact>(row.data) : undefined;
  }

  getLearningRecord(id: string): LearningRecord | undefined {
    const row = this.database.prepare(
      "SELECT data FROM learning_records WHERE id = ?"
    ).get(id) as SqliteRow | undefined;
    return row ? parseJson<LearningRecord>(row.data) : undefined;
  }

  getSkill(id: string): SkillSnapshot | undefined {
    const row = this.database.prepare(
      "SELECT data FROM skills WHERE id = ?"
    ).get(id) as SqliteRow | undefined;
    return row ? parseJson<SkillSnapshot>(row.data) : undefined;
  }

  upsertSession(session: SessionContext) {
    this.database.prepare(`
      INSERT INTO sessions (
        id, workspace_id, user_id, channel_id, source, created_at, updated_at, data
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        workspace_id = excluded.workspace_id,
        user_id = excluded.user_id,
        channel_id = excluded.channel_id,
        source = excluded.source,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        data = excluded.data
    `).run(
      session.id,
      session.workspaceId ?? null,
      session.userId ?? null,
      session.channelId ?? null,
      session.source,
      session.createdAt,
      session.updatedAt,
      JSON.stringify(session)
    );
  }

  upsertTask(task: TaskState) {
    this.database.prepare(`
      INSERT INTO tasks (
        id, session_id, workspace_id, thread_id, parent_task_id, task_type, status, created_at, updated_at, data
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        session_id = excluded.session_id,
        workspace_id = excluded.workspace_id,
        thread_id = excluded.thread_id,
        parent_task_id = excluded.parent_task_id,
        task_type = excluded.task_type,
        status = excluded.status,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        data = excluded.data
    `).run(
      task.id,
      task.sessionId,
      task.workspaceId ?? null,
      task.threadId ?? null,
      task.parentTaskId ?? null,
      task.taskType,
      task.status,
      task.createdAt,
      task.updatedAt,
      JSON.stringify(task)
    );
  }

  upsertArtifact(artifact: Artifact) {
    this.database.prepare(`
      INSERT INTO artifacts (
        id, task_id, session_id, workspace_id, execution_run_id, kind, created_at, updated_at, data
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        task_id = excluded.task_id,
        session_id = excluded.session_id,
        workspace_id = excluded.workspace_id,
        execution_run_id = excluded.execution_run_id,
        kind = excluded.kind,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        data = excluded.data
    `).run(
      artifact.id,
      artifact.taskId,
      artifact.sessionId ?? null,
      artifact.workspaceId ?? null,
      artifact.executionRunId ?? null,
      artifact.kind,
      artifact.createdAt,
      artifact.updatedAt ?? null,
      JSON.stringify(artifact)
    );
  }

  upsertLearningRecord(record: LearningRecord) {
    this.database.prepare(`
      INSERT INTO learning_records (
        id, task_id, session_id, thread_id, workspace_id, owner_kind, owner_id, skill_id, kind, learning_status, approval_status, created_at, updated_at, data
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        task_id = excluded.task_id,
        session_id = excluded.session_id,
        thread_id = excluded.thread_id,
        workspace_id = excluded.workspace_id,
        owner_kind = excluded.owner_kind,
        owner_id = excluded.owner_id,
        skill_id = excluded.skill_id,
        kind = excluded.kind,
        learning_status = excluded.learning_status,
        approval_status = excluded.approval_status,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        data = excluded.data
    `).run(
      record.id,
      record.ownership.taskId,
      record.ownership.sessionId,
      record.ownership.threadId ?? null,
      record.ownership.workspaceId ?? null,
      record.ownership.primary.kind,
      record.ownership.primary.id,
      record.ownership.skillId ?? null,
      record.kind,
      record.status,
      record.approval.status,
      record.createdAt,
      record.updatedAt,
      JSON.stringify(record)
    );
  }

  upsertSkill(skill: SkillSnapshot) {
    this.database.prepare(`
      INSERT INTO skills (
        id, workspace_id, enabled, loaded_at, updated_at, data
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        workspace_id = excluded.workspace_id,
        enabled = excluded.enabled,
        loaded_at = excluded.loaded_at,
        updated_at = excluded.updated_at,
        data = excluded.data
    `).run(
      skill.id,
      skill.workspaceId ?? null,
      skill.enabled ? 1 : 0,
      skill.loadedAt,
      skill.updatedAt ?? null,
      JSON.stringify(skill)
    );
  }

  appendLearningWorkflowEvent(event: LearningWorkflowEvent) {
    this.database.prepare(`
      INSERT INTO learning_workflow_events (
        id, record_id, record_kind, event_type, owner_kind, owner_id, workspace_id, session_id, thread_id, task_id, skill_id, created_at, data
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        record_id = excluded.record_id,
        record_kind = excluded.record_kind,
        event_type = excluded.event_type,
        owner_kind = excluded.owner_kind,
        owner_id = excluded.owner_id,
        workspace_id = excluded.workspace_id,
        session_id = excluded.session_id,
        thread_id = excluded.thread_id,
        task_id = excluded.task_id,
        skill_id = excluded.skill_id,
        created_at = excluded.created_at,
        data = excluded.data
    `).run(
      event.id,
      event.recordId,
      event.recordKind,
      event.eventType,
      event.ownership.primary.kind,
      event.ownership.primary.id,
      event.ownership.workspaceId ?? null,
      event.ownership.sessionId ?? null,
      event.ownership.threadId ?? null,
      event.ownership.taskId ?? null,
      event.ownership.skillId ?? null,
      event.createdAt,
      JSON.stringify(event)
    );
  }

  deleteArtifact(id: string): boolean {
    const result = this.database.prepare(
      "DELETE FROM artifacts WHERE id = ?"
    ).run(id) as { changes?: number };
    return (result.changes ?? 0) > 0;
  }

  removeSkill(id: string): boolean {
    const result = this.database.prepare(
      "DELETE FROM skills WHERE id = ?"
    ).run(id) as { changes?: number };
    return (result.changes ?? 0) > 0;
  }

  appendBinding(binding: SessionTaskBinding) {
    this.database.prepare(`
      INSERT INTO bindings (session_id, task_id, thread_id)
      VALUES (?, ?, ?)
      ON CONFLICT(session_id, task_id, thread_id) DO NOTHING
    `).run(
      binding.sessionId,
      binding.taskId,
      normalizeThreadId(binding.threadId)
    );
  }

  appendTimeline(event: TaskTimelineEvent) {
    this.database.prepare(`
      INSERT INTO timeline (
        id, task_id, session_id, thread_id, workspace_id, event_type, created_at, data
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        task_id = excluded.task_id,
        session_id = excluded.session_id,
        thread_id = excluded.thread_id,
        workspace_id = excluded.workspace_id,
        event_type = excluded.event_type,
        created_at = excluded.created_at,
        data = excluded.data
    `).run(
      event.id,
      event.taskId,
      event.sessionId,
      event.threadId ?? null,
      event.workspaceId ?? null,
      event.eventType,
      event.createdAt,
      JSON.stringify(event)
    );
  }

  listSessions(query: SessionQuery = {}): SessionContext[] {
    const where = buildWhereClause([
      {
        condition: "workspace_id = ?",
        value: query.workspaceId
      },
      {
        condition: "user_id = ?",
        value: query.userId
      },
      {
        condition: "channel_id = ?",
        value: query.channelId
      },
      {
        condition: "source = ?",
        value: query.source
      }
    ]);

    const sql = `SELECT data FROM sessions${where.sql} ORDER BY created_at ASC, id ASC${
      typeof query.limit === "number" && query.limit >= 0 ? " LIMIT ?" : ""
    }`;
    const params = typeof query.limit === "number" && query.limit >= 0
      ? [...where.params, query.limit]
      : where.params;

    const rows = this.database.prepare(sql).all(...params) as SqliteRow[];
    return readRows<SessionContext>(rows);
  }

  listTasks(query: SessionTaskQuery = {}): TaskState[] {
    const where = buildWhereClause([
      {
        condition: "session_id = ?",
        value: query.sessionId
      },
      {
        condition: "workspace_id = ?",
        value: query.workspaceId
      },
      {
        condition: "thread_id = ?",
        value: query.threadId
      },
      {
        condition: "parent_task_id = ?",
        value: query.parentTaskId
      },
      {
        condition: "task_type = ?",
        value: query.taskType
      },
      {
        condition: "status = ?",
        value: query.status
      }
    ]);

    const sql = `SELECT data FROM tasks${where.sql} ORDER BY created_at ASC, id ASC${
      typeof query.limit === "number" && query.limit >= 0 ? " LIMIT ?" : ""
    }`;
    const params = typeof query.limit === "number" && query.limit >= 0
      ? [...where.params, query.limit]
      : where.params;

    const rows = this.database.prepare(sql).all(...params) as SqliteRow[];
    return readRows<TaskState>(rows);
  }

  listBindings(sessionId?: string): SessionTaskBinding[] {
    const sql = typeof sessionId === "string"
      ? "SELECT session_id, task_id, thread_id FROM bindings WHERE session_id = ? ORDER BY session_id ASC, task_id ASC, thread_id ASC"
      : "SELECT session_id, task_id, thread_id FROM bindings ORDER BY session_id ASC, task_id ASC, thread_id ASC";
    const rows = typeof sessionId === "string"
      ? this.database.prepare(sql).all(sessionId) as Array<{
          session_id: string;
          task_id: string;
          thread_id: string;
        }>
      : this.database.prepare(sql).all() as Array<{
          session_id: string;
          task_id: string;
          thread_id: string;
        }>;

    return rows.map((row) => ({
      sessionId: row.session_id,
      taskId: row.task_id,
      ...(row.thread_id.length > 0 ? { threadId: row.thread_id } : {})
    }));
  }

  listTimeline(query: TaskTimelineQuery = {}): TaskTimelineEvent[] {
    const params: SqliteParams = [];
    const clauses: string[] = [];

    if (query.taskId) {
      clauses.push("task_id = ?");
      params.push(query.taskId);
    }
    if (query.sessionId) {
      clauses.push("session_id = ?");
      params.push(query.sessionId);
    }
    if (query.threadId) {
      clauses.push("thread_id = ?");
      params.push(query.threadId);
    }
    if (query.workspaceId) {
      clauses.push("workspace_id = ?");
      params.push(query.workspaceId);
    }
    if (query.eventTypes && query.eventTypes.length > 0) {
      const placeholders = query.eventTypes.map(() => "?").join(", ");
      clauses.push(`event_type IN (${placeholders})`);
      params.push(...query.eventTypes);
    }

    const sql = `SELECT data FROM timeline${clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY created_at ASC, id ASC${
      typeof query.limit === "number" && query.limit >= 0 ? " LIMIT ?" : ""
    }`;
    if (typeof query.limit === "number" && query.limit >= 0) {
      params.push(query.limit);
    }

    const rows = this.database.prepare(sql).all(...params) as SqliteRow[];
    return readRows<TaskTimelineEvent>(rows);
  }

  listArtifacts(query: ArtifactQuery = {}): Artifact[] {
    const where = buildWhereClause([
      {
        condition: "task_id = ?",
        value: query.taskId
      },
      {
        condition: "session_id = ?",
        value: query.sessionId
      },
      {
        condition: "workspace_id = ?",
        value: query.workspaceId
      },
      {
        condition: "kind = ?",
        value: query.kind
      }
    ]);

    const sql = `SELECT data FROM artifacts${where.sql} ORDER BY created_at ASC, id ASC${
      typeof query.limit === "number" && query.limit >= 0 ? " LIMIT ?" : ""
    }`;
    const params = typeof query.limit === "number" && query.limit >= 0
      ? [...where.params, query.limit]
      : where.params;

    const rows = this.database.prepare(sql).all(...params) as SqliteRow[];
    return readRows<Artifact>(rows);
  }

  listSkills(filter: SkillStoreFilter = {}): SkillSnapshot[] {
    const where = buildWhereClause([
      {
        condition: "workspace_id = ?",
        value: filter.workspaceId
      },
      {
        condition: "enabled = ?",
        value: filter.enabled === undefined ? undefined : filter.enabled ? 1 : 0
      }
    ]);

    const rows = this.database.prepare(
      `SELECT data FROM skills${where.sql} ORDER BY loaded_at ASC, id ASC`
    ).all(...where.params) as SqliteRow[];
    return filterStoredSkillSnapshots(readRows<SkillSnapshot>(rows), {
      ...(filter.tags ? { tags: filter.tags } : {})
    });
  }

  listLearningRecords(query: LearningRecordQuery = {}): LearningRecord[] {
    const params: SqliteParams = [];
    const clauses: string[] = [];

    if (query.ids && query.ids.length > 0) {
      const placeholders = query.ids.map(() => "?").join(", ");
      clauses.push(`id IN (${placeholders})`);
      params.push(...query.ids);
    }
    if (query.kinds && query.kinds.length > 0) {
      const placeholders = query.kinds.map(() => "?").join(", ");
      clauses.push(`kind IN (${placeholders})`);
      params.push(...query.kinds);
    }
    if (query.taskId) {
      clauses.push("task_id = ?");
      params.push(query.taskId);
    }
    if (query.sessionId) {
      clauses.push("session_id = ?");
      params.push(query.sessionId);
    }
    if (query.threadId) {
      clauses.push("thread_id = ?");
      params.push(query.threadId);
    }
    if (query.workspaceId) {
      clauses.push("workspace_id = ?");
      params.push(query.workspaceId);
    }
    if (query.statuses && query.statuses.length > 0) {
      const placeholders = query.statuses.map(() => "?").join(", ");
      clauses.push(`learning_status IN (${placeholders})`);
      params.push(...query.statuses);
    }
    if (query.approvalStatuses && query.approvalStatuses.length > 0) {
      const placeholders = query.approvalStatuses.map(() => "?").join(", ");
      clauses.push(`approval_status IN (${placeholders})`);
      params.push(...query.approvalStatuses);
    }
    if (query.ownerKind) {
      clauses.push("owner_kind = ?");
      params.push(query.ownerKind);
    }
    if (query.ownerId) {
      clauses.push("owner_id = ?");
      params.push(query.ownerId);
    }
    if (query.skillId) {
      clauses.push("skill_id = ?");
      params.push(query.skillId);
    }
    if (query.timelineEventId) {
      clauses.push("data LIKE ?");
      params.push(`%${query.timelineEventId}%`);
    }

    const sql = `SELECT data FROM learning_records${clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY updated_at DESC, id ASC${
      typeof query.limit === "number" && query.limit >= 0 ? " LIMIT ?" : ""
    }`;
    if (typeof query.limit === "number" && query.limit >= 0) {
      params.push(query.limit);
    }

    const rows = this.database.prepare(sql).all(...params) as SqliteRow[];
    const matches = readRows<LearningRecord>(rows).filter((record) => {
      if (query.tags && query.tags.length > 0) {
        const required = new Set(query.tags);
        if (!record.tags.some((tag) => required.has(tag))) {
          return false;
        }
      }
      if (
        query.timelineEventId &&
        !record.ownership.timelineEventIds.includes(query.timelineEventId) &&
        !record.evidence.timelineEventIds.includes(query.timelineEventId)
      ) {
        return false;
      }
      return true;
    });
    return matches;
  }

  listLearningWorkflowEvents(query: LearningWorkflowEventQuery = {}): LearningWorkflowEvent[] {
    const params: SqliteParams = [];
    const clauses: string[] = [];

    if (query.recordId) {
      clauses.push("record_id = ?");
      params.push(query.recordId);
    }
    if (query.recordKind) {
      clauses.push("record_kind = ?");
      params.push(query.recordKind);
    }
    if (query.eventTypes && query.eventTypes.length > 0) {
      const placeholders = query.eventTypes.map(() => "?").join(", ");
      clauses.push(`event_type IN (${placeholders})`);
      params.push(...query.eventTypes);
    }
    if (query.ownerKind) {
      clauses.push("owner_kind = ?");
      params.push(query.ownerKind);
    }
    if (query.ownerId) {
      clauses.push("owner_id = ?");
      params.push(query.ownerId);
    }
    if (query.workspaceId) {
      clauses.push("workspace_id = ?");
      params.push(query.workspaceId);
    }
    if (query.sessionId) {
      clauses.push("session_id = ?");
      params.push(query.sessionId);
    }
    if (query.threadId) {
      clauses.push("thread_id = ?");
      params.push(query.threadId);
    }
    if (query.taskId) {
      clauses.push("task_id = ?");
      params.push(query.taskId);
    }
    if (query.skillId) {
      clauses.push("skill_id = ?");
      params.push(query.skillId);
    }

    const sql = `SELECT data FROM learning_workflow_events${clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY created_at ASC, id ASC${
      typeof query.limit === "number" && query.limit >= 0 ? " LIMIT ?" : ""
    }`;
    if (typeof query.limit === "number" && query.limit >= 0) {
      params.push(query.limit);
    }

    const rows = this.database.prepare(sql).all(...params) as SqliteRow[];
    const matches = readRows<LearningWorkflowEvent>(rows).filter((event) => {
      if (query.timelineEventId && !event.ownership.timelineEventIds.includes(query.timelineEventId)) {
        return false;
      }
      return true;
    });
    return matches;
  }
}

export class SqlitePlatformSessionStore implements SessionStore {
  constructor(private readonly repository: SqlitePlatformStateRepository) {}

  async get(id: string): Promise<SessionContext | undefined> {
    return this.repository.getSession(id);
  }

  async getTask(id: string): Promise<TaskState | undefined> {
    return this.repository.getTask(id);
  }

  async upsert(session: SessionContext): Promise<SessionContext> {
    this.repository.upsertSession(session);
    return session;
  }

  async bindTask(binding: SessionTaskBinding): Promise<void> {
    this.repository.appendBinding(binding);
  }

  async attachTaskState(task: TaskState): Promise<void> {
    this.repository.upsertTask(task);
  }

  async appendTimeline(event: TaskTimelineEvent): Promise<void> {
    this.repository.appendTimeline(event);
  }

  async listSessions(query: SessionQuery = {}): Promise<SessionContext[]> {
    return this.repository.listSessions(query);
  }

  async listTasks(query: SessionTaskQuery = {}): Promise<TaskState[]> {
    return this.repository.listTasks(query);
  }

  async listTasksBySession(sessionId: string): Promise<TaskState[]> {
    return this.repository.listTasks({
      sessionId
    });
  }

  async listTasksByWorkspace(workspaceId: string): Promise<TaskState[]> {
    return this.repository.listTasks({
      workspaceId
    });
  }

  async listTasksByParent(parentTaskId: string): Promise<TaskState[]> {
    return this.repository.listTasks({
      parentTaskId
    });
  }

  async listBindings(sessionId?: string): Promise<SessionTaskBinding[]> {
    return this.repository.listBindings(sessionId);
  }

  async listTimeline(query: TaskTimelineQuery = {}): Promise<TaskTimelineEvent[]> {
    return this.repository.listTimeline(query);
  }

  async listByWorkspace(workspaceId: string): Promise<SessionContext[]> {
    return this.repository.listSessions({
      workspaceId
    });
  }
}

export class SqlitePlatformArtifactStore implements ArtifactStore {
  constructor(private readonly repository: SqlitePlatformStateRepository) {}

  async get(id: string): Promise<Artifact | undefined> {
    return this.repository.getArtifact(id);
  }

  async upsert(artifact: Artifact): Promise<ArtifactWriteResult> {
    const existing = this.repository.getArtifact(artifact.id);
    this.repository.upsertArtifact(artifact);

    if (!existing) {
      return {
        artifactId: artifact.id,
        status: "created"
      };
    }

    const previous = JSON.stringify(existing);
    const next = JSON.stringify(artifact);
    return {
      artifactId: artifact.id,
      status: previous === next ? "noop" : "updated"
    };
  }

  async batchUpsert(artifacts: Artifact[]): Promise<ArtifactBatchWriteResult> {
    const results: ArtifactWriteResult[] = [];
    for (const artifact of artifacts) {
      results.push(await this.upsert(artifact));
    }
    return {
      results
    };
  }

  async delete(id: string): Promise<ArtifactDeleteResult> {
    const deleted = this.repository.deleteArtifact(id);
    return {
      artifactId: id,
      status: deleted ? "deleted" : "missing"
    };
  }

  async list(query: ArtifactQuery = {}): Promise<Artifact[]> {
    return this.repository.listArtifacts(query);
  }

  async listByTask(taskId: string): Promise<Artifact[]> {
    return this.repository.listArtifacts({
      taskId
    });
  }

  async listBySession(sessionId: string): Promise<Artifact[]> {
    return this.repository.listArtifacts({
      sessionId
    });
  }

  async listByWorkspace(workspaceId: string): Promise<Artifact[]> {
    return this.repository.listArtifacts({
      workspaceId
    });
  }
}

export class SqlitePlatformLearningStore implements LearningStore {
  constructor(private readonly repository: SqlitePlatformStateRepository) {}

  async get(id: string): Promise<LearningRecord | undefined> {
    return this.repository.getLearningRecord(id);
  }

  async upsert(record: LearningRecord): Promise<LearningRecord> {
    this.repository.upsertLearningRecord(record);
    return record;
  }

  async list(query: LearningRecordQuery = {}): Promise<LearningRecord[]> {
    return this.repository.listLearningRecords(query);
  }

  async appendEvent(event: LearningWorkflowEvent): Promise<void> {
    this.repository.appendLearningWorkflowEvent(event);
  }

  async listEvents(query: LearningWorkflowEventQuery = {}): Promise<LearningWorkflowEvent[]> {
    return this.repository.listLearningWorkflowEvents(query);
  }
}

export class SqlitePlatformSkillStore implements SkillStore {
  constructor(private readonly repository: SqlitePlatformStateRepository) {}

  get(id: string): SkillSnapshot | undefined {
    return this.repository.getSkill(id);
  }

  list(filter?: SkillStoreFilter): readonly SkillSnapshot[] {
    return this.repository.listSkills(filter);
  }

  upsert(skill: SkillSnapshot): void {
    this.repository.upsertSkill(skill);
  }

  remove(id: string): boolean {
    return this.repository.removeSkill(id);
  }
}

export type SqlitePlatformStateBackend = {
  sessionStore: SessionStore;
  artifactStore: ArtifactStore;
  learningStore: LearningStore;
  skillStore: SkillStore;
  filePath: string;
};

export async function createSqlitePlatformStateBackend(
  config: PlatformStateSqliteConfig
): Promise<SqlitePlatformStateBackend> {
  const repository = await SqlitePlatformStateRepository.create(config);
  return {
    sessionStore: new SqlitePlatformSessionStore(repository),
    artifactStore: new SqlitePlatformArtifactStore(repository),
    learningStore: new SqlitePlatformLearningStore(repository),
    skillStore: new SqlitePlatformSkillStore(repository),
    filePath: config.filePath
  };
}

export async function createSqlitePlatformStateBackendFromEnv(
  env?: PlatformStateSqliteEnvSource
): Promise<SqlitePlatformStateBackend> {
  return createSqlitePlatformStateBackend(resolvePlatformStateSqliteConfig(env));
}
