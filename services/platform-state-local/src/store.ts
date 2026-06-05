import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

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

import { resolvePlatformStateLocalConfig } from "./config.js";
import type {
  PlatformStateLocalConfig,
  PlatformStateLocalEnvSource,
  PlatformStateSnapshot
} from "./types.js";

const EMPTY_SNAPSHOT: PlatformStateSnapshot = {
  version: 1,
  sessions: [],
  tasks: [],
  bindings: [],
  timeline: [],
  artifacts: [],
  skills: [],
  learningRecords: [],
  learningWorkflowEvents: []
};

let platformStateLocalFlushNonce = 0;

function cloneSnapshot(snapshot: PlatformStateSnapshot): PlatformStateSnapshot {
  return {
    version: 1,
    sessions: [...snapshot.sessions],
    tasks: [...snapshot.tasks],
    bindings: [...snapshot.bindings],
    timeline: [...snapshot.timeline],
    artifacts: [...snapshot.artifacts],
    skills: [...snapshot.skills],
    learningRecords: [...snapshot.learningRecords],
    learningWorkflowEvents: [...snapshot.learningWorkflowEvents]
  };
}

function parseSnapshot(raw: string): PlatformStateSnapshot {
  const parsed = JSON.parse(raw) as Partial<PlatformStateSnapshot> | undefined;
  return {
    version: 1,
    sessions: Array.isArray(parsed?.sessions) ? parsed.sessions : [],
    tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : [],
    bindings: Array.isArray(parsed?.bindings) ? parsed.bindings : [],
    timeline: Array.isArray(parsed?.timeline) ? parsed.timeline : [],
    artifacts: Array.isArray(parsed?.artifacts) ? parsed.artifacts : [],
    skills: Array.isArray(parsed?.skills) ? parsed.skills : [],
    learningRecords: Array.isArray(parsed?.learningRecords) ? parsed.learningRecords : [],
    learningWorkflowEvents: Array.isArray(parsed?.learningWorkflowEvents) ? parsed.learningWorkflowEvents : []
  };
}

function applyLimit<T>(items: T[], limit?: number): T[] {
  return typeof limit === "number" && limit >= 0 ? items.slice(0, limit) : items;
}

function matchesSessionQuery(session: SessionContext, query: SessionQuery): boolean {
  if (query.workspaceId && session.workspaceId !== query.workspaceId) {
    return false;
  }
  if (query.userId && session.userId !== query.userId) {
    return false;
  }
  if (query.channelId && session.channelId !== query.channelId) {
    return false;
  }
  if (query.source && session.source !== query.source) {
    return false;
  }
  return true;
}

function matchesTaskQuery(task: TaskState, query: SessionTaskQuery): boolean {
  if (query.sessionId && task.sessionId !== query.sessionId) {
    return false;
  }
  if (query.workspaceId && task.workspaceId !== query.workspaceId) {
    return false;
  }
  if (query.threadId && task.threadId !== query.threadId) {
    return false;
  }
  if (query.parentTaskId && task.parentTaskId !== query.parentTaskId) {
    return false;
  }
  if (query.taskType && task.taskType !== query.taskType) {
    return false;
  }
  if (query.status && task.status !== query.status) {
    return false;
  }
  return true;
}

function matchesTimelineQuery(event: TaskTimelineEvent, query: TaskTimelineQuery): boolean {
  if (query.taskId && event.taskId !== query.taskId) {
    return false;
  }
  if (query.sessionId && event.sessionId !== query.sessionId) {
    return false;
  }
  if (query.threadId && event.threadId !== query.threadId) {
    return false;
  }
  if (query.workspaceId && event.workspaceId !== query.workspaceId) {
    return false;
  }
  if (query.eventTypes && query.eventTypes.length > 0 && !query.eventTypes.includes(event.eventType)) {
    return false;
  }
  return true;
}

function matchesArtifactQuery(artifact: Artifact, query: ArtifactQuery): boolean {
  if (query.taskId && artifact.taskId !== query.taskId) {
    return false;
  }
  if (query.sessionId && artifact.sessionId !== query.sessionId) {
    return false;
  }
  if (query.workspaceId && artifact.workspaceId !== query.workspaceId) {
    return false;
  }
  if (query.kind && artifact.kind !== query.kind) {
    return false;
  }
  return true;
}

function matchesLearningRecordQuery(record: LearningRecord, query: LearningRecordQuery): boolean {
  if (query.ids && query.ids.length > 0 && !query.ids.includes(record.id)) {
    return false;
  }
  if (query.kinds && query.kinds.length > 0 && !query.kinds.includes(record.kind)) {
    return false;
  }
  if (query.statuses && query.statuses.length > 0 && !query.statuses.includes(record.status)) {
    return false;
  }
  if (
    query.approvalStatuses &&
    query.approvalStatuses.length > 0 &&
    !query.approvalStatuses.includes(record.approval.status)
  ) {
    return false;
  }
  if (query.ownerKind && record.ownership.primary.kind !== query.ownerKind) {
    return false;
  }
  if (query.ownerId && record.ownership.primary.id !== query.ownerId) {
    return false;
  }
  if (query.taskId && record.ownership.taskId !== query.taskId) {
    return false;
  }
  if (query.sessionId && record.ownership.sessionId !== query.sessionId) {
    return false;
  }
  if (query.threadId && record.ownership.threadId !== query.threadId) {
    return false;
  }
  if (query.workspaceId && record.ownership.workspaceId !== query.workspaceId) {
    return false;
  }
  if (query.skillId && record.ownership.skillId !== query.skillId) {
    return false;
  }
  if (
    query.timelineEventId &&
    !record.ownership.timelineEventIds.includes(query.timelineEventId) &&
    !record.evidence.timelineEventIds.includes(query.timelineEventId)
  ) {
    return false;
  }
  if (query.tags && query.tags.length > 0) {
    const required = new Set(query.tags);
    if (!record.tags.some((tag) => required.has(tag))) {
      return false;
    }
  }
  return true;
}

function matchesLearningWorkflowEventQuery(
  event: LearningWorkflowEvent,
  query: LearningWorkflowEventQuery
): boolean {
  if (query.recordId && event.recordId !== query.recordId) {
    return false;
  }
  if (query.recordKind && event.recordKind !== query.recordKind) {
    return false;
  }
  if (query.eventTypes && query.eventTypes.length > 0 && !query.eventTypes.includes(event.eventType)) {
    return false;
  }
  if (query.ownerKind && event.ownership.primary.kind !== query.ownerKind) {
    return false;
  }
  if (query.ownerId && event.ownership.primary.id !== query.ownerId) {
    return false;
  }
  if (query.workspaceId && event.ownership.workspaceId !== query.workspaceId) {
    return false;
  }
  if (query.sessionId && event.ownership.sessionId !== query.sessionId) {
    return false;
  }
  if (query.threadId && event.ownership.threadId !== query.threadId) {
    return false;
  }
  if (query.taskId && event.ownership.taskId !== query.taskId) {
    return false;
  }
  if (query.skillId && event.ownership.skillId !== query.skillId) {
    return false;
  }
  if (query.timelineEventId && !event.ownership.timelineEventIds.includes(query.timelineEventId)) {
    return false;
  }
  return true;
}

class LocalPlatformStateRepository {
  private flushChain: Promise<void> = Promise.resolve();
  private flushCounter = 0;

  private constructor(
    private readonly config: PlatformStateLocalConfig,
    private state: PlatformStateSnapshot
  ) {}

  static async create(config: PlatformStateLocalConfig): Promise<LocalPlatformStateRepository> {
    if (config.resetOnBoot) {
      const repository = new LocalPlatformStateRepository(config, cloneSnapshot(EMPTY_SNAPSHOT));
      await repository.flush();
      return repository;
    }

    const existing = await readFile(config.filePath, "utf8").catch(() => undefined);
    const snapshot = existing ? parseSnapshot(existing) : cloneSnapshot(EMPTY_SNAPSHOT);
    const repository = new LocalPlatformStateRepository(config, snapshot);
    if (!existing) {
      await repository.flush();
    }
    return repository;
  }

  async flush(): Promise<void> {
    const sequence = this.flushCounter++;
    const operation = this.flushChain
      .catch(() => undefined)
      .then(async () => {
        const directory = path.dirname(this.config.filePath);
        await mkdir(directory, {
          recursive: true
        });
        const tempPath = `${this.config.filePath}.${process.pid}.${sequence}.${platformStateLocalFlushNonce++}.tmp`;
        await writeFile(tempPath, JSON.stringify(this.state, null, 2), "utf8");
        await rename(tempPath, this.config.filePath);
      });

    this.flushChain = operation;
    await operation;
  }

  flushSync(): void {
    const sequence = this.flushCounter++;
    const directory = path.dirname(this.config.filePath);
    mkdirSync(directory, {
      recursive: true
    });
    const tempPath = `${this.config.filePath}.${process.pid}.${sequence}.${platformStateLocalFlushNonce++}.tmp`;
    writeFileSync(tempPath, JSON.stringify(this.state, null, 2), "utf8");
    renameSync(tempPath, this.config.filePath);
    this.flushChain = Promise.resolve();
  }

  getSession(id: string): SessionContext | undefined {
    return this.state.sessions.find((session) => session.id === id);
  }

  getTask(id: string): TaskState | undefined {
    return this.state.tasks.find((task) => task.id === id);
  }

  getArtifact(id: string): Artifact | undefined {
    return this.state.artifacts.find((artifact) => artifact.id === id);
  }

  getLearningRecord(id: string): LearningRecord | undefined {
    return this.state.learningRecords.find((record) => record.id === id);
  }

  getSkill(id: string): SkillSnapshot | undefined {
    return this.state.skills.find((skill) => skill.id === id);
  }

  upsertSession(session: SessionContext) {
    const index = this.state.sessions.findIndex((entry) => entry.id === session.id);
    if (index >= 0) {
      this.state.sessions[index] = session;
      return;
    }
    this.state.sessions.push(session);
  }

  upsertTask(task: TaskState) {
    const index = this.state.tasks.findIndex((entry) => entry.id === task.id);
    if (index >= 0) {
      this.state.tasks[index] = task;
      return;
    }
    this.state.tasks.push(task);
  }

  upsertArtifact(artifact: Artifact) {
    const index = this.state.artifacts.findIndex((entry) => entry.id === artifact.id);
    if (index >= 0) {
      this.state.artifacts[index] = artifact;
      return;
    }
    this.state.artifacts.push(artifact);
  }

  upsertLearningRecord(record: LearningRecord) {
    const index = this.state.learningRecords.findIndex((entry) => entry.id === record.id);
    if (index >= 0) {
      this.state.learningRecords[index] = record;
      return;
    }
    this.state.learningRecords.push(record);
  }

  upsertSkill(skill: SkillSnapshot) {
    const index = this.state.skills.findIndex((entry) => entry.id === skill.id);
    if (index >= 0) {
      this.state.skills[index] = skill;
      return;
    }
    this.state.skills.push(skill);
  }

  appendLearningWorkflowEvent(event: LearningWorkflowEvent) {
    this.state.learningWorkflowEvents.push(event);
  }

  deleteArtifact(id: string): boolean {
    const index = this.state.artifacts.findIndex((entry) => entry.id === id);
    if (index < 0) {
      return false;
    }
    this.state.artifacts.splice(index, 1);
    return true;
  }

  removeSkill(id: string): boolean {
    const index = this.state.skills.findIndex((entry) => entry.id === id);
    if (index < 0) {
      return false;
    }
    this.state.skills.splice(index, 1);
    return true;
  }

  appendBinding(binding: SessionTaskBinding) {
    const exists = this.state.bindings.some((entry) =>
      entry.sessionId === binding.sessionId &&
      entry.taskId === binding.taskId &&
      entry.threadId === binding.threadId
    );
    if (!exists) {
      this.state.bindings.push(binding);
    }
  }

  appendTimeline(event: TaskTimelineEvent) {
    this.state.timeline.push(event);
  }

  listSessions(query: SessionQuery = {}): SessionContext[] {
    return applyLimit(
      this.state.sessions.filter((session) => matchesSessionQuery(session, query)),
      query.limit
    );
  }

  listTasks(query: SessionTaskQuery = {}): TaskState[] {
    return applyLimit(
      this.state.tasks.filter((task) => matchesTaskQuery(task, query)),
      query.limit
    );
  }

  listBindings(sessionId?: string): SessionTaskBinding[] {
    return typeof sessionId === "string"
      ? this.state.bindings.filter((binding) => binding.sessionId === sessionId)
      : [...this.state.bindings];
  }

  listTimeline(query: TaskTimelineQuery = {}): TaskTimelineEvent[] {
    return applyLimit(
      this.state.timeline.filter((event) => matchesTimelineQuery(event, query)),
      query.limit
    );
  }

  listArtifacts(query: ArtifactQuery = {}): Artifact[] {
    return applyLimit(
      this.state.artifacts.filter((artifact) => matchesArtifactQuery(artifact, query)),
      query.limit
    );
  }

  listSkills(filter?: SkillStoreFilter): SkillSnapshot[] {
    return filterStoredSkillSnapshots(this.state.skills, filter);
  }

  listLearningRecords(query: LearningRecordQuery = {}): LearningRecord[] {
    return applyLimit(
      [...this.state.learningRecords]
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
        .filter((record) => matchesLearningRecordQuery(record, query)),
      query.limit
    );
  }

  listLearningWorkflowEvents(query: LearningWorkflowEventQuery = {}): LearningWorkflowEvent[] {
    return applyLimit(
      [...this.state.learningWorkflowEvents]
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
        .filter((event) => matchesLearningWorkflowEventQuery(event, query)),
      query.limit
    );
  }
}

export class LocalPlatformSessionStore implements SessionStore {
  constructor(private readonly repository: LocalPlatformStateRepository) {}

  async get(id: string): Promise<SessionContext | undefined> {
    return this.repository.getSession(id);
  }

  async getTask(id: string): Promise<TaskState | undefined> {
    return this.repository.getTask(id);
  }

  async upsert(session: SessionContext): Promise<SessionContext> {
    this.repository.upsertSession(session);
    await this.repository.flush();
    return session;
  }

  async bindTask(binding: SessionTaskBinding): Promise<void> {
    this.repository.appendBinding(binding);
    await this.repository.flush();
  }

  async attachTaskState(task: TaskState): Promise<void> {
    this.repository.upsertTask(task);
    await this.repository.flush();
  }

  async appendTimeline(event: TaskTimelineEvent): Promise<void> {
    this.repository.appendTimeline(event);
    await this.repository.flush();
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

export class LocalPlatformArtifactStore implements ArtifactStore {
  constructor(private readonly repository: LocalPlatformStateRepository) {}

  async get(id: string): Promise<Artifact | undefined> {
    return this.repository.getArtifact(id);
  }

  async upsert(artifact: Artifact): Promise<ArtifactWriteResult> {
    const existing = this.repository.getArtifact(artifact.id);
    this.repository.upsertArtifact(artifact);
    await this.repository.flush();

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
    await this.repository.flush();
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

export class LocalPlatformLearningStore implements LearningStore {
  constructor(private readonly repository: LocalPlatformStateRepository) {}

  async get(id: string): Promise<LearningRecord | undefined> {
    return this.repository.getLearningRecord(id);
  }

  async upsert(record: LearningRecord): Promise<LearningRecord> {
    this.repository.upsertLearningRecord(record);
    await this.repository.flush();
    return record;
  }

  async list(query: LearningRecordQuery = {}): Promise<LearningRecord[]> {
    return this.repository.listLearningRecords(query);
  }

  async appendEvent(event: LearningWorkflowEvent): Promise<void> {
    this.repository.appendLearningWorkflowEvent(event);
    await this.repository.flush();
  }

  async listEvents(query: LearningWorkflowEventQuery = {}): Promise<LearningWorkflowEvent[]> {
    return this.repository.listLearningWorkflowEvents(query);
  }
}

export class LocalPlatformSkillStore implements SkillStore {
  constructor(private readonly repository: LocalPlatformStateRepository) {}

  get(id: string): SkillSnapshot | undefined {
    return this.repository.getSkill(id);
  }

  list(filter?: SkillStoreFilter): readonly SkillSnapshot[] {
    return this.repository.listSkills(filter);
  }

  upsert(skill: SkillSnapshot): void {
    this.repository.upsertSkill(skill);
    this.repository.flushSync();
  }

  remove(id: string): boolean {
    const removed = this.repository.removeSkill(id);
    if (removed) {
      this.repository.flushSync();
    }
    return removed;
  }
}

export type LocalPlatformStateBackend = {
  sessionStore: SessionStore;
  artifactStore: ArtifactStore;
  learningStore: LearningStore;
  skillStore: SkillStore;
  filePath: string;
};

export async function createLocalPlatformStateBackend(
  config: PlatformStateLocalConfig
): Promise<LocalPlatformStateBackend> {
  const repository = await LocalPlatformStateRepository.create(config);
  return {
    sessionStore: new LocalPlatformSessionStore(repository),
    artifactStore: new LocalPlatformArtifactStore(repository),
    learningStore: new LocalPlatformLearningStore(repository),
    skillStore: new LocalPlatformSkillStore(repository),
    filePath: config.filePath
  };
}

export async function createLocalPlatformStateBackendFromEnv(
  env?: PlatformStateLocalEnvSource
): Promise<LocalPlatformStateBackend> {
  return createLocalPlatformStateBackend(resolvePlatformStateLocalConfig(env));
}
