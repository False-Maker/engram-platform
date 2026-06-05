import type { Artifact } from "@engram/shared-types";
import type { LearningRecord } from "@engram/core-learning";
import type {
  SessionContext,
  TaskState,
  MemoryRecord
} from "@engram/shared-types";
import type { TaskTimelineEvent } from "@engram/core-sessions";

import type {
  PlatformServices
} from "./platform-types.js";

export type PlatformTaskTreeNode = {
  task: TaskState;
  children: PlatformTaskTreeNode[];
};

export type SessionDiagnosticsSummary = {
  taskCount: number;
  completedTaskCount: number;
  artifactCount: number;
  timelineEventCount: number;
  memoryRecordCount: number;
  learningRecordCount: number;
};

export type PlatformDiagnosticsVisibility = {
  scope: "all" | "owned";
  principalId?: string;
};

export type SessionDiagnosticsSnapshot = {
  session: SessionContext;
  tasks: TaskState[];
  taskTree: PlatformTaskTreeNode[];
  artifacts: Artifact[];
  timeline: Awaited<ReturnType<PlatformServices["sessionStore"]["listTimeline"]>>;
  memoryRecords: MemoryRecord[];
  learningRecords: LearningRecord[];
  visibility?: PlatformDiagnosticsVisibility;
  summary: SessionDiagnosticsSummary;
};

export type WorkspaceDiagnosticsSummary = {
  sessionCount: number;
  taskCount: number;
  artifactCount: number;
  timelineEventCount: number;
  memoryRecordCount: number;
  learningRecordCount: number;
};

export type WorkspaceDiagnosticsSnapshot = {
  workspaceId: string;
  sessions: SessionContext[];
  tasks: TaskState[];
  artifacts: Artifact[];
  timeline: Awaited<ReturnType<PlatformServices["sessionStore"]["listTimeline"]>>;
  memoryRecords: MemoryRecord[];
  learningRecords: LearningRecord[];
  sessionSnapshots: SessionDiagnosticsSnapshot[];
  visibility?: PlatformDiagnosticsVisibility;
  summary: WorkspaceDiagnosticsSummary;
};

export type PlatformInspectorFilter = {
  visibility?: PlatformDiagnosticsVisibility;
  canAccessSession?: (session: SessionContext) => boolean;
  canAccessTask?: (task: TaskState) => boolean;
  canAccessArtifact?: (artifact: Artifact) => boolean;
  canAccessTimeline?: (event: TaskTimelineEvent) => boolean;
  canAccessMemoryRecord?: (record: MemoryRecord) => boolean;
  canAccessLearningRecord?: (record: LearningRecord) => boolean;
};

function sortByCreatedAt<T extends { createdAt?: string; updatedAt?: string; generatedAt?: string }>(items: T[]): T[] {
  return [...items].sort((left, right) => {
    const leftValue = left.generatedAt ?? left.createdAt ?? left.updatedAt ?? "";
    const rightValue = right.generatedAt ?? right.createdAt ?? right.updatedAt ?? "";
    return leftValue.localeCompare(rightValue);
  });
}

function sortTasks(tasks: TaskState[]): TaskState[] {
  return [...tasks].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

function buildTaskTree(tasks: TaskState[]): PlatformTaskTreeNode[] {
  const nodes = new Map<string, PlatformTaskTreeNode>();
  for (const task of tasks) {
    nodes.set(task.id, {
      task,
      children: []
    });
  }

  const roots: PlatformTaskTreeNode[] = [];
  for (const task of tasks) {
    const node = nodes.get(task.id)!;
    if (task.parentTaskId) {
      const parent = nodes.get(task.parentTaskId);
      if (parent) {
        parent.children.push(node);
        continue;
      }
    }

    roots.push(node);
  }

  const sortNode = (node: PlatformTaskTreeNode) => {
    node.children.sort((left, right) => left.task.createdAt.localeCompare(right.task.createdAt));
    node.children.forEach(sortNode);
  };
  roots.sort((left, right) => left.task.createdAt.localeCompare(right.task.createdAt));
  roots.forEach(sortNode);

  return roots;
}

async function collectSessionArtifacts(
  services: PlatformServices,
  sessionId: string
): Promise<Artifact[]> {
  if (!services.artifactStore) {
    return [];
  }

  const artifacts = await services.artifactStore.listBySession(sessionId);
  return sortByCreatedAt(artifacts);
}

async function collectWorkspaceArtifacts(
  services: PlatformServices,
  workspaceId: string
): Promise<Artifact[]> {
  if (!services.artifactStore) {
    return [];
  }

  const artifacts = await services.artifactStore.listByWorkspace(workspaceId);
  return sortByCreatedAt(artifacts);
}

async function collectSessionMemoryRecords(
  services: PlatformServices,
  session: SessionContext
): Promise<MemoryRecord[]> {
  if (!services.memoryStore) {
    return [];
  }

  const result = await services.memoryStore.search({
    sessionId: session.id,
    includeExpired: true
  });

  return sortByCreatedAt(result.records);
}

async function collectWorkspaceMemoryRecords(
  services: PlatformServices,
  workspaceId: string
): Promise<MemoryRecord[]> {
  if (!services.memoryStore) {
    return [];
  }

  const result = await services.memoryStore.search({
    workspaceId,
    includeExpired: true
  });

  return sortByCreatedAt(result.records);
}

async function collectSessionLearningRecords(
  services: PlatformServices,
  sessionId: string
): Promise<LearningRecord[]> {
  if (!services.learningStore) {
    return [];
  }

  return sortByCreatedAt(await services.learningStore.list({ sessionId }));
}

async function collectWorkspaceLearningRecords(
  services: PlatformServices,
  workspaceId: string
): Promise<LearningRecord[]> {
  if (!services.learningStore) {
    return [];
  }

  return sortByCreatedAt(await services.learningStore.list({ workspaceId }));
}

export class PlatformInspector {
  constructor(private readonly services: PlatformServices) {}

  async inspectSession(
    sessionId: string,
    filter: PlatformInspectorFilter = {}
  ): Promise<SessionDiagnosticsSnapshot | undefined> {
    const session = await this.services.sessionStore.get(sessionId);
    if (!session) {
      return undefined;
    }
    if (filter.canAccessSession && !filter.canAccessSession(session)) {
      return undefined;
    }

    const tasks = sortTasks(await this.services.sessionStore.listTasksBySession(session.id))
      .filter((task) => filter.canAccessTask ? filter.canAccessTask(task) : true);
    const taskTree = buildTaskTree(tasks);
    const artifacts = (await collectSessionArtifacts(this.services, session.id))
      .filter((artifact) => filter.canAccessArtifact ? filter.canAccessArtifact(artifact) : true);
    const timeline = (await this.services.sessionStore.listTimeline({
      sessionId: session.id
    })).filter((event) => filter.canAccessTimeline ? filter.canAccessTimeline(event) : true);
    const memoryRecords = (await collectSessionMemoryRecords(this.services, session))
      .filter((record) => filter.canAccessMemoryRecord ? filter.canAccessMemoryRecord(record) : true);
    const learningRecords = (await collectSessionLearningRecords(this.services, session.id))
      .filter((record) => filter.canAccessLearningRecord ? filter.canAccessLearningRecord(record) : true);

    return {
      session,
      tasks,
      taskTree,
      artifacts,
      timeline: sortByCreatedAt(timeline),
      memoryRecords,
      learningRecords,
      ...(filter.visibility ? { visibility: filter.visibility } : {}),
      summary: {
        taskCount: tasks.length,
        completedTaskCount: tasks.filter((task) => task.status === "completed").length,
        artifactCount: artifacts.length,
        timelineEventCount: timeline.length,
        memoryRecordCount: memoryRecords.length,
        learningRecordCount: learningRecords.length
      }
    };
  }

  async inspectWorkspace(
    workspaceId: string,
    filter: PlatformInspectorFilter = {}
  ): Promise<WorkspaceDiagnosticsSnapshot> {
    const sessions = sortByCreatedAt(await this.services.sessionStore.listByWorkspace(workspaceId))
      .filter((session) => filter.canAccessSession ? filter.canAccessSession(session) : true);
    const tasks = sortTasks(await this.services.sessionStore.listTasksByWorkspace(workspaceId))
      .filter((task) => filter.canAccessTask ? filter.canAccessTask(task) : true);
    const artifacts = (await collectWorkspaceArtifacts(this.services, workspaceId))
      .filter((artifact) => filter.canAccessArtifact ? filter.canAccessArtifact(artifact) : true);
    const timeline = (await this.services.sessionStore.listTimeline({
      workspaceId
    })).filter((event) => filter.canAccessTimeline ? filter.canAccessTimeline(event) : true);
    const memoryRecords = (await collectWorkspaceMemoryRecords(this.services, workspaceId))
      .filter((record) => filter.canAccessMemoryRecord ? filter.canAccessMemoryRecord(record) : true);
    const learningRecords = (await collectWorkspaceLearningRecords(this.services, workspaceId))
      .filter((record) => filter.canAccessLearningRecord ? filter.canAccessLearningRecord(record) : true);
    const sessionSnapshots = (
      await Promise.all(sessions.map((session) => this.inspectSession(session.id, filter)))
    ).filter((snapshot): snapshot is SessionDiagnosticsSnapshot => Boolean(snapshot));

    return {
      workspaceId,
      sessions,
      tasks,
      artifacts,
      timeline: sortByCreatedAt(timeline),
      memoryRecords,
      learningRecords,
      sessionSnapshots,
      ...(filter.visibility ? { visibility: filter.visibility } : {}),
      summary: {
        sessionCount: sessions.length,
        taskCount: tasks.length,
        artifactCount: artifacts.length,
        timelineEventCount: timeline.length,
        memoryRecordCount: memoryRecords.length,
        learningRecordCount: learningRecords.length
      }
    };
  }
}

export function createPlatformInspector(services: PlatformServices): PlatformInspector {
  return new PlatformInspector(services);
}
