import type { ArtifactStore } from "@engram/core-artifacts";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { LearningRecord, LearningStore, SkillCrystallizationOutcomeRecord } from "@engram/core-learning";
import { createInMemoryLearningStore } from "@engram/core-learning";
import type { MemoryStore } from "@engram/core-memory";
import { createModelRegistry } from "@engram/core-models";
import { PreferredExecutionRouter } from "@engram/core-execution";
import { HeuristicTaskRouter } from "@engram/core-routing";
import { createFilesystemWorkspaceResolver } from "@engram/core-workspace";
import { evaluateApproval, redactSensitive } from "@engram/core-policies";
import { createSkillStore, discoverSkillsFromDirectory, type SkillStore } from "@engram/core-skills";
import { createToolRegistry, registerDefaultTools } from "@engram/core-tools";
import { createHermesChannelAdapter, type ChannelAdapter } from "@engram/adapter-channels-hermes";
import { OpencodeExecutionAdapter } from "@engram/adapter-execution-opencode";
import { AnthropicTaskPlanningModelAdapter, AnthropicAgentLoopClient } from "@engram/adapter-llm-anthropic";
import { checkHermesHealth, loadHermesGatewayConfig, type HermesGatewayConfig } from "@engram/service-gateway-hermes";
import {
  HeuristicTaskPlanner,
  LlmBackedTaskPlanner,
  PlatformTaskOrchestrator,
  type TaskPlanningModelAdapter
} from "@engram/core-orchestration";
import {
  PlatformKernel,
  toPlatformError,
  type PlatformClock,
  type PlatformIdGenerator,
  type PlatformRunResult,
  type PlatformServices
} from "@engram/core-platform";
import type { SessionStore } from "@engram/core-sessions";
import {
  checkOpencodeServiceHealth,
  createOpencodeExecutionAdapter,
  resolveOpencodeServiceConfig,
  type OpencodeLocalTaskSpec
} from "@engram/service-execution-opencode";
import type { Artifact, JsonObject, MemoryRecord, SessionContext, SkillSnapshot, TaskRequest, TaskState, TaskType } from "@engram/shared-types";
import { createInMemorySessionStore } from "@engram/core-sessions";

import {
  GatewayClock,
  GatewayIdGenerator,
  createGatewayModelResolver,
  createGatewayToolContextResolver,
  registerGatewayAnthropicModels,
  resolveGatewayModelRoutingSettings
} from "./gateway-product-runtime.js";
import {
  createGatewayManagedMemoryStore,
  type GatewayMemoryRuntime
} from "./gateway-memory-runtime.js";
import {
  InMemoryGatewayArtifactStore,
  InMemoryGatewayMemoryStore
} from "./gateway-in-memory-state.js";
import {
  resolveGatewayExecutionHealthPolicy,
  type GatewayExecutionHealthPolicy
} from "./execution-health-policy.js";
import { GatewayIssueAuditor } from "./gateway-issue-auditor.js";
import type { GatewayTaskEventHub } from "./task-event-hub.js";
import { parseGatewayIssueAuditColdHistoryArtifactId } from "./gateway-issue-audit-cold-history-artifact.js";
import { parseGatewayIssueDossierArtifactId } from "./gateway-issue-dossier-artifact.js";
import {
  mergeGatewayIssueMetadata,
  readGatewayIssueArtifactSourceRegistry,
  removeGatewayIssueArtifactSourceShadow,
  upsertGatewayIssueArtifactSourceShadow
} from "./gateway-issue-triage.js";
import { installGatewayExecutionLiveCapture } from "./execution-live-capture.js";
import { applyGatewayRequestAuditMetadata } from "./gateway-auth.js";
import { resolveGatewayServerConfig } from "./gateway-server-config.js";
import {
  deleteGatewayIssueAuditArtifactSourceRecord,
  readGatewayIssueAuditArtifactSourceRecord,
  upsertGatewayIssueAuditArtifactSourceRecord
} from "./gateway-issue-audit-ledger.js";
import type {
  GatewayRequestAuditContext,
  GatewayAsyncControlInput,
  GatewayIssueAuditRepairCoveragePreservationFallbackSource,
  GatewayTaskSubmissionInput
} from "./gateway-api-types.js";

type BuildTaskOptions = GatewayTaskSubmissionInput & {
  requestAudit?: GatewayRequestAuditContext;
  defaultLocalTaskSpec?: boolean;
};

type GatewayExternalDependencyBootHealth = {
  ok: boolean;
  detail: string;
};

export type GatewayEnvironment = {
  artifactStore: ArtifactStore;
  clock: PlatformClock;
  executionHealthPolicy: GatewayExecutionHealthPolicy;
  ids: PlatformIdGenerator;
  issueAuditor: GatewayIssueAuditor;
  learningStore: LearningStore;
  memoryRuntime: GatewayMemoryRuntime;
  memoryStore: MemoryStore;
  kernel: PlatformKernel;
  services: PlatformServices;
  sessionStore: SessionStore;
  taskEventHub?: GatewayTaskEventHub;
  workspaceRoot: string;
  /** Hermes multi-channel gateway — present only when ENGRAM_HERMES_GATEWAY_URL is configured. */
  hermesConfig?: HermesGatewayConfig;
  hermesChannelAdapter?: ChannelAdapter;
};

function getRuntimeEnv(): Record<string, string | undefined> {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
}

function getProcessArgs(): string[] {
  return (globalThis as { process?: { argv?: string[] } }).process?.argv ?? [];
}

function getModuleDirectory(moduleUrl: string): string {
  return path.dirname(fileURLToPath(moduleUrl));
}

function toPosixPath(value: string): string {
  return value.split(path.sep).join("/");
}

function getGatewayWorkspaceRoot(): string {
  return path.resolve(getModuleDirectory(import.meta.url), "../../../../");
}

function getGatewayArtifactDirectory(): string {
  return path.join("engram-platform", "apps", "gateway", ".engram-opencode");
}

function getGatewayMarkerPath(suffix = "mainline"): string {
  return toPosixPath(path.join(getGatewayArtifactDirectory(), `mainline-output-${suffix}.ts`));
}

function getGatewayReportPath(suffix = "mainline"): string {
  return toPosixPath(path.join(getGatewayArtifactDirectory(), `execution-report-${suffix}.json`));
}

function normalize(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function parsePathList(value: string | undefined): string[] {
  const normalized = normalize(value);
  if (!normalized) {
    return [];
  }

  return normalized
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => path.resolve(entry));
}

function resolveGatewaySkillDirectories(runtimeEnv: Record<string, string | undefined>): string[] {
  const directories = [
    path.join(getGatewayWorkspaceRoot(), "skills"),
    ...parsePathList(runtimeEnv.ENGRAM_GATEWAY_SKILLS_DIR),
    ...parsePathList(runtimeEnv.ENGRAM_GATEWAY_SKILLS_DIRS)
  ];

  return [...new Set(directories)];
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }

  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }

  return fallback;
}

export function resolveGatewayExternalDependencyBootValidation(
  requestedValidateOnBoot: boolean,
  deploymentMode: "development" | "production"
): boolean {
  return requestedValidateOnBoot || deploymentMode === "production";
}

export function assertGatewayExternalDependencyBootHealth(
  dependencyName: string,
  health: GatewayExternalDependencyBootHealth
): void {
  if (health.ok) {
    return;
  }

  throw new Error(`${dependencyName} health check failed: ${health.detail}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function mergeJsonObject(base?: Record<string, unknown>, override?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!base && !override) {
    return undefined;
  }

  return {
    ...(base ?? {}),
    ...(override ?? {})
  };
}

function buildGatewayAsyncMetadata(control?: GatewayAsyncControlInput): Record<string, unknown> | undefined {
  if (!control || typeof control.dispatchDelayMs !== "number" || !Number.isFinite(control.dispatchDelayMs)) {
    return undefined;
  }

  return {
    dispatchDelayMs: Math.max(0, Math.trunc(control.dispatchDelayMs))
  };
}

function mergeGatewayTaskMetadata(
  base?: NonNullable<TaskRequest["metadata"]>,
  override?: NonNullable<TaskRequest["metadata"]>,
  control?: GatewayAsyncControlInput
): NonNullable<TaskRequest["metadata"]> | undefined {
  const merged: Record<string, unknown> = {
    ...(base ?? {}),
    ...(override ?? {})
  };

  if (isObject(base?.opencodeLocal) || isObject(override?.opencodeLocal)) {
    const baseLocal = isObject(base?.opencodeLocal) ? base.opencodeLocal : undefined;
    const overrideLocal = isObject(override?.opencodeLocal) ? override.opencodeLocal : undefined;
    const mergedLocal = mergeJsonObject(baseLocal, overrideLocal);
    if (mergedLocal) {
      if (isObject(baseLocal?.report) || isObject(overrideLocal?.report)) {
        mergedLocal.report = mergeJsonObject(
          isObject(baseLocal?.report) ? baseLocal.report : undefined,
          isObject(overrideLocal?.report) ? overrideLocal.report : undefined
        );
      }
      merged.opencodeLocal = mergedLocal;
    }
  }

  const baseAsync = isObject(base?.gatewayAsync) ? base.gatewayAsync : undefined;
  const overrideAsync = isObject(override?.gatewayAsync) ? override.gatewayAsync : undefined;
  const controlAsync = buildGatewayAsyncMetadata(control);
  const mergedAsync = mergeJsonObject(
    mergeJsonObject(baseAsync, overrideAsync),
    controlAsync
  );
  if (mergedAsync) {
    merged.gatewayAsync = mergedAsync;
  }

  return Object.keys(merged).length > 0
    ? merged as NonNullable<TaskRequest["metadata"]>
    : undefined;
}

function resolveGatewayMemoryBackend(env: Record<string, string | undefined>): "memory" | "memory-graph" {
  const normalized = normalize(env.ENGRAM_MEMORY_BACKEND)?.toLowerCase();
  if (normalized === "memory-graph" || normalized === "memory_graph") {
    return "memory-graph";
  }

  if (normalized === "memory" || normalized === "local" || normalized === "in-memory" || normalized === "in_memory") {
    return "memory";
  }

  return "memory";
}

function resolveGatewayPlatformStateBackend(
  env: Record<string, string | undefined>,
  deploymentMode: "development" | "production" = "development"
): "memory" | "local" | "sqlite" {
  const normalized = normalize(env.ENGRAM_PLATFORM_STATE_BACKEND)?.toLowerCase();
  if (normalized === "sqlite" || normalized === "sql" || normalized === "db") {
    return "sqlite";
  }
  if (normalized === "local" || normalized === "file" || normalized === "fs") {
    return "local";
  }

  return deploymentMode === "production" ? "local" : "memory";
}

function assertGatewayDeploymentSafety(
  runtimeEnv: Record<string, string | undefined>,
  gatewayServerConfig: ReturnType<typeof resolveGatewayServerConfig>
): void {
  if (gatewayServerConfig.deploymentMode !== "production") {
    return;
  }

  const stateBackend = resolveGatewayPlatformStateBackend(runtimeEnv, gatewayServerConfig.deploymentMode);
  if (!gatewayServerConfig.auth.enabled) {
    throw new Error("Production mode requires gateway authentication to be enabled");
  }
  if (gatewayServerConfig.bootstrapSample) {
    throw new Error("Production mode forbids diagnostic sample bootstrap data");
  }
  if (stateBackend === "memory") {
    throw new Error("Production mode requires a durable platform state backend");
  }
}

function isDirectExecution(moduleUrl: string): boolean {
  const entrypoint = getProcessArgs()[1];
  return typeof entrypoint === "string" && path.resolve(entrypoint) === fileURLToPath(moduleUrl);
}

function buildGatewayMarkerSource(taskId: string, generatedAt: string): string {
  return [
    "// Generated by the gateway local opencode verification task.",
    "export const gatewayOpencodeMainline = {",
    `  taskId: ${JSON.stringify(taskId)},`,
    `  generatedAt: ${JSON.stringify(generatedAt)},`,
    '  runtime: "local",',
    '  path: "gateway -> platform -> adapter -> service"',
    "} as const;",
    ""
  ].join("\n");
}

function seedMemoryRecords(now: string): MemoryRecord[] {
  return [
    {
      id: "mem_workspace_001",
      scope: "workspace",
      scopeId: "workspace_main",
      type: "fact",
      content: "The gateway mainline should run against the in-repo local opencode runtime.",
      summary: "Gateway mainline uses the local opencode runtime.",
      tags: ["platform", "gateway", "opencode"],
      visibility: "model",
      owner: "platform",
      confidence: 0.9,
      freshness: 0.9,
      pinned: true,
      workspaceId: "workspace_main",
      sourceRef: {
        sourceType: "manual",
        sourceId: "seed:workspace"
      },
      createdAt: now,
      updatedAt: now
    }
  ];
}

function buildLocalTaskSpec(
  taskId: string,
  generatedAt: string,
  suffix = "mainline",
  summary = "Gateway local opencode mainline execution completed."
): OpencodeLocalTaskSpec {
  return {
    kind: "workspace_edits",
    summary,
    files: [
      {
        path: getGatewayMarkerPath(suffix),
        description: "Gateway mainline marker source",
        content: buildGatewayMarkerSource(taskId, generatedAt)
      }
    ],
    report: {
      path: getGatewayReportPath(suffix),
      label: `gateway local opencode execution report (${suffix})`,
      format: "json"
    }
  };
}

function createDefaultTaskMetadata(
  taskId: string,
  createdAt: string,
  suffix = "mainline"
): NonNullable<TaskRequest["metadata"]> {
  return {
    opencodeLocal: buildLocalTaskSpec(taskId, createdAt, suffix)
  };
}

async function createGatewayMemoryStore(
  clock: PlatformClock,
  gatewayServerConfig: ReturnType<typeof resolveGatewayServerConfig>
): Promise<{
  memoryRuntime: GatewayMemoryRuntime;
  memoryStore: MemoryStore;
}> {
  const runtimeEnv = getRuntimeEnv();
  if (resolveGatewayMemoryBackend(runtimeEnv) !== "memory-graph") {
    const memoryStore = createGatewayManagedMemoryStore({
      backend: "memory",
      mode: "in_memory",
      now: () => clock.now(),
      delegate: new InMemoryGatewayMemoryStore(seedMemoryRecords(clock.now())),
      validateOnBoot: gatewayServerConfig.deploymentMode === "production"
    });
    return {
      memoryRuntime: memoryStore,
      memoryStore
    };
  }

  const memoryGraph = await import("@engram/service-memory-graph");
  const config = memoryGraph.resolveMemoryGraphServiceConfig(runtimeEnv);
  const validateOnBoot = resolveGatewayExternalDependencyBootValidation(
    config.boot.validateOnBoot,
    gatewayServerConfig.deploymentMode
  );
  const health = validateOnBoot
    ? await memoryGraph.checkMemoryGraphHealth(config)
    : undefined;

  if (health) {
    console.log(JSON.stringify({ memoryGraphHealth: health }, null, 2));
    assertGatewayExternalDependencyBootHealth("Memory Graph", health);
  }

  const memoryStore = createGatewayManagedMemoryStore({
    backend: "memory-graph",
    mode: "external_service",
    now: () => clock.now(),
    delegate: memoryGraph.createMemoryGraphStore(config),
    validateOnBoot,
    ...(health ? { bootHealth: health } : {})
  });

  if (parseBoolean(runtimeEnv.ENGRAM_MEMORY_GRAPH_BOOTSTRAP_DEMO_RECORDS, false)) {
    await memoryStore.batchUpsert(seedMemoryRecords(clock.now()));
  }

  return {
    memoryRuntime: memoryStore,
    memoryStore
  };
}

async function createExecutionAdapter(
  gatewayServerConfig: ReturnType<typeof resolveGatewayServerConfig>
): Promise<OpencodeExecutionAdapter> {
  const runtimeEnv = getRuntimeEnv();
  const config = resolveOpencodeServiceConfig({
    ...runtimeEnv,
    ENGRAM_OPENCODE_SESSION_TITLE: runtimeEnv.ENGRAM_OPENCODE_SESSION_TITLE ?? "Engram Gateway Coding Task",
    ENGRAM_OPENCODE_AGENT: runtimeEnv.ENGRAM_OPENCODE_AGENT ?? "engram-platform"
  });
  const workspaceRoot = getGatewayWorkspaceRoot();
  const healthcheckDirectory = config.boot.healthcheckDirectory ?? workspaceRoot;

  if (resolveGatewayExternalDependencyBootValidation(
    config.boot.validateOnBoot,
    gatewayServerConfig.deploymentMode
  )) {
    const health = await checkOpencodeServiceHealth(config, healthcheckDirectory);
    console.log(JSON.stringify({ opencodeHealth: health }, null, 2));
    assertGatewayExternalDependencyBootHealth("OpenCode", health);
  }

  return createOpencodeExecutionAdapter(config);
}

async function createGatewayPlatformStateStores(
  gatewayServerConfig: ReturnType<typeof resolveGatewayServerConfig>
): Promise<{
  artifactStore: ArtifactStore;
  learningStore: LearningStore;
  skillStore: SkillStore;
  sessionStore: SessionStore;
}> {
  const runtimeEnv = getRuntimeEnv();
  const backend = resolveGatewayPlatformStateBackend(runtimeEnv, gatewayServerConfig.deploymentMode);
  if (backend === "memory") {
    return {
      artifactStore: new InMemoryGatewayArtifactStore(),
      learningStore: createInMemoryLearningStore(),
      skillStore: createSkillStore(),
      sessionStore: createInMemorySessionStore()
    };
  }

  if (backend === "sqlite") {
    const sqliteState = await import("@engram/service-platform-state-sqlite");
    const sqliteBackend = await sqliteState.createSqlitePlatformStateBackendFromEnv(runtimeEnv);
    return {
      artifactStore: sqliteBackend.artifactStore,
      learningStore: sqliteBackend.learningStore,
      skillStore: sqliteBackend.skillStore,
      sessionStore: sqliteBackend.sessionStore
    };
  }

  const localState = await import("@engram/service-platform-state-local");
  const localBackend = await localState.createLocalPlatformStateBackendFromEnv(runtimeEnv);
  return {
    artifactStore: localBackend.artifactStore,
    learningStore: localBackend.learningStore,
    skillStore: localBackend.skillStore,
    sessionStore: localBackend.sessionStore
  };
}

function isTerminalTaskStatus(status: TaskState["status"]): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function isSkillCrystallizationOutcomeRecord(
  record: LearningRecord
): record is SkillCrystallizationOutcomeRecord {
  return record.kind === "skill_crystallization_outcome";
}

function mergeDiscoveredSkill(
  discovered: SkillSnapshot,
  existing: SkillSnapshot | undefined,
  now: string
): SkillSnapshot {
  if (!existing) {
    return discovered;
  }

  return {
    ...discovered,
    enabled: existing.enabled,
    updatedAt: existing.updatedAt ?? discovered.updatedAt ?? now,
    metadata: {
      ...(discovered.metadata ?? {}),
      ...(existing.metadata ?? {}),
      discoveredSkillRefreshedAt: now
    }
  };
}

async function restorePublishedLearningSkills(input: {
  learningStore: LearningStore;
  skillStore: SkillStore;
  now: string;
}): Promise<void> {
  const records = await input.learningStore.list({
    kinds: ["skill_crystallization_outcome"],
    statuses: ["applied", "archived"]
  });

  for (const record of records) {
    if (!isSkillCrystallizationOutcomeRecord(record) || !record.content.proposedSkill) {
      continue;
    }

    const skillId = record.content.publishedSkillId ?? record.content.proposedSkill.id;
    const existing = input.skillStore.get(skillId);
    const restoredSkill: SkillSnapshot = {
      ...record.content.proposedSkill,
      id: skillId,
      enabled: record.status !== "archived",
      updatedAt: existing?.updatedAt ?? record.updatedAt ?? input.now,
      metadata: {
        ...(record.content.proposedSkill.metadata ?? {}),
        ...(existing?.metadata ?? {}),
        learningRecordId: record.id,
        learningRestoredAt: input.now,
        skillLifecycle: record.status === "archived" ? "rolled_back" : "published"
      }
    };
    input.skillStore.upsert(restoredSkill);
  }
}

function createGatewaySessionStore(
  base: SessionStore,
  resolveIssueAuditor: () => GatewayIssueAuditor | undefined,
  resolveTaskEventHub: () => GatewayTaskEventHub | undefined
): {
  sessionStore: SessionStore;
  persistTaskState: (task: TaskState) => Promise<void>;
} {
  const mergeGatewayControlMetadata = (
    source: Pick<TaskState, "metadata">,
    task: TaskState
  ): TaskState => {
    const sourceControl = isObject(source.metadata?.gatewayControl)
      ? source.metadata.gatewayControl as Record<string, unknown>
      : undefined;
    if (!sourceControl || isObject(task.metadata?.gatewayControl)) {
      return task;
    }

    const control = JSON.parse(JSON.stringify(sourceControl)) as Record<string, unknown>;
    if (task.status === "completed" || task.status === "failed" || task.status === "cancelled") {
      control.status = task.status;
      if (typeof control.finishedAt !== "string") {
        control.finishedAt = task.completedAt ?? task.updatedAt;
      }
    }

    const metadata = mergeJsonObject(task.metadata, {
      gatewayControl: control
    });
    if (!metadata) {
      return task;
    }

    return {
      ...task,
      metadata: metadata as NonNullable<TaskState["metadata"]>
    };
  };

  const persistTaskState = async (task: TaskState): Promise<void> => {
    const existing = await base.getTask(task.id);
    const next = existing
      ? mergeGatewayControlMetadata(existing, mergeGatewayIssueMetadata(existing, task))
      : task;
    await base.attachTaskState(next);
  };

  return {
    persistTaskState,
    sessionStore: {
      async get(id) {
        return base.get(id);
      },
      async getTask(id) {
        return base.getTask(id);
      },
      async upsert(session) {
        return base.upsert(session);
      },
      async bindTask(binding) {
        return base.bindTask(binding);
      },
      async attachTaskState(task) {
        await persistTaskState(task);
        const issueAuditor = resolveIssueAuditor();
        if (!issueAuditor) {
          return;
        }
        if (isTerminalTaskStatus(task.status) && !issueAuditor.isStarted()) {
          await issueAuditor.auditTask(task.id);
        } else {
          issueAuditor.touchTask(task.id);
        }
      },
      async appendTimeline(event) {
        await base.appendTimeline(event);
        const eventHub = resolveTaskEventHub();
        if (!eventHub) {
          return;
        }

        await eventHub.emit({
          taskId: event.taskId,
          sessionId: event.sessionId,
          source: "timeline",
          type: `timeline.${event.eventType}`,
          message: event.message,
          createdAt: event.createdAt,
          ...(isObject(event.metadata) ? { data: event.metadata as JsonObject } : {}),
          key: `timeline:${event.id}`
        });
      },
      async listSessions(query) {
        return base.listSessions(query);
      },
      async listTasks(query) {
        return base.listTasks(query);
      },
      async listTasksBySession(sessionId) {
        return base.listTasksBySession(sessionId);
      },
      async listTasksByWorkspace(workspaceId) {
        return base.listTasksByWorkspace(workspaceId);
      },
      async listTasksByParent(parentTaskId) {
        return base.listTasksByParent(parentTaskId);
      },
      async listBindings(sessionId) {
        return base.listBindings(sessionId);
      },
      async listTimeline(query) {
        return base.listTimeline(query);
      },
      async listByWorkspace(workspaceId) {
        return base.listByWorkspace(workspaceId);
      }
    }
  };
}

function resolveGatewayArtifactSourceLossGuardInput(
  artifact: Artifact | undefined,
  artifactSourceRecord?: Awaited<ReturnType<typeof readGatewayIssueAuditArtifactSourceRecord>>
): {
  taskId?: string;
  issueId?: string;
  removedSource: "issue_dossier" | "cold_history_artifact";
  fallbackSource?: GatewayIssueAuditRepairCoveragePreservationFallbackSource;
} | undefined {
  if (!artifact) {
    return undefined;
  }

  const isIssueDossierArtifact = artifact.metadata?.gatewayIssueDossier === true
    || artifactSourceRecord?.source === "issue_dossier"
    || artifact.id.includes(":issue-dossier:");
  const isColdHistoryArtifact = artifact.metadata?.gatewayIssueAuditColdHistory === true
    || artifactSourceRecord?.source === "cold_history_artifact"
    || artifact.id.includes(":issue-audit-cold-history:");
  if (!isIssueDossierArtifact && !isColdHistoryArtifact) {
    return undefined;
  }

  const issueId = typeof artifact.metadata?.issueId === "string" && artifact.metadata.issueId.length > 0
    ? artifact.metadata.issueId
    : undefined;
  const taskId = typeof artifact.taskId === "string" && artifact.taskId.length > 0
    ? artifact.taskId
    : undefined;

  if (taskId && issueId) {
    return {
      taskId,
      issueId,
      removedSource: isIssueDossierArtifact ? "issue_dossier" : "cold_history_artifact"
    };
  }

  if (artifactSourceRecord) {
    return {
      taskId: artifactSourceRecord.taskId,
      issueId: artifactSourceRecord.issueId,
      removedSource: artifactSourceRecord.source,
      fallbackSource: "artifact_registry"
    };
  }

  const parsedFromId = isIssueDossierArtifact
    ? parseGatewayIssueDossierArtifactId(artifact.id)
    : parseGatewayIssueAuditColdHistoryArtifactId(artifact.id);
  if (parsedFromId) {
    return {
      taskId: parsedFromId.taskId,
      issueId: parsedFromId.issueId,
      removedSource: isIssueDossierArtifact ? "issue_dossier" : "cold_history_artifact",
      fallbackSource: "artifact_id"
    };
  }

  if (isIssueDossierArtifact && artifact.content) {
    try {
      const parsed = JSON.parse(artifact.content) as {
        issue?: {
          id?: unknown;
        };
        task?: {
          id?: unknown;
        };
      };
      const payloadIssueId = typeof parsed.issue?.id === "string" && parsed.issue.id.length > 0
        ? parsed.issue.id
        : undefined;
      const payloadTaskId = typeof parsed.task?.id === "string" && parsed.task.id.length > 0
        ? parsed.task.id
        : undefined;
      if (payloadTaskId && payloadIssueId) {
        return {
          taskId: payloadTaskId,
          issueId: payloadIssueId,
          removedSource: "issue_dossier",
          fallbackSource: "artifact_payload"
        };
      }
    } catch (error) {
      void toPlatformError(error, {
        code: "INTERNAL_ERROR",
        message: "Failed to parse gateway issue dossier artifact payload"
      });
      // Ignore payload parsing failures and fall through.
    }
  }

  if (isColdHistoryArtifact) {
    return {
      ...(taskId ? { taskId } : {}),
      ...(issueId ? { issueId } : {}),
      removedSource: "cold_history_artifact"
    };
  }

  return undefined;
}

async function findGatewayTaskArtifactSourceShadowRecord(
  env: GatewayEnvironment,
  artifactId: string,
  taskIdHint?: string
): Promise<{
  taskId: string;
  issueId: string;
  source: "issue_dossier" | "cold_history_artifact";
} | undefined> {
  if (taskIdHint) {
    const task = await env.sessionStore.getTask(taskIdHint);
    const record = task ? readGatewayIssueArtifactSourceRegistry(task)[artifactId] : undefined;
    if (record) {
      return {
        taskId: taskIdHint,
        issueId: record.issueId,
        source: record.source
      };
    }
  }

  const tasks = await env.sessionStore.listTasks();
  for (const task of tasks) {
    const record = readGatewayIssueArtifactSourceRegistry(task)[artifactId];
    if (record) {
      return {
        taskId: task.id,
        issueId: record.issueId,
        source: record.source
      };
    }
  }

  return undefined;
}

async function syncGatewayTaskArtifactSourceShadow(
  env: GatewayEnvironment,
  persistTaskState: (task: TaskState) => Promise<void>,
  input: {
    artifactId: string;
    taskId: string;
    issueId: string;
    source: "issue_dossier" | "cold_history_artifact";
    updatedAt: string;
  }
): Promise<void> {
  const task = await env.sessionStore.getTask(input.taskId);
  if (!task) {
    return;
  }

  await persistTaskState(upsertGatewayIssueArtifactSourceShadow(task, input));
}

async function removeGatewayTaskArtifactSourceShadow(
  env: GatewayEnvironment,
  persistTaskState: (task: TaskState) => Promise<void>,
  artifactId: string,
  taskIdHint?: string
): Promise<void> {
  const task = taskIdHint
    ? await env.sessionStore.getTask(taskIdHint)
    : undefined;
  if (task) {
    await persistTaskState(removeGatewayIssueArtifactSourceShadow(task, artifactId, env.clock.now()));
    return;
  }

  const tasks = await env.sessionStore.listTasks();
  for (const candidate of tasks) {
    if (readGatewayIssueArtifactSourceRegistry(candidate)[artifactId]) {
      await persistTaskState(removeGatewayIssueArtifactSourceShadow(candidate, artifactId, env.clock.now()));
      return;
    }
  }
}

function createGatewayArtifactStore(
  base: ArtifactStore,
  resolveEnvironment: () => GatewayEnvironment | undefined,
  resolveIssueAuditor: () => GatewayIssueAuditor | undefined,
  persistTaskState: (task: TaskState) => Promise<void>
): ArtifactStore {
  return {
    async get(id) {
      return base.get(id);
    },
    async upsert(artifact) {
      const result = await base.upsert(artifact);
      const sourceRecord = resolveGatewayArtifactSourceLossGuardInput(artifact);
      const env = resolveEnvironment();
      if (env && sourceRecord?.taskId && sourceRecord.issueId) {
        await upsertGatewayIssueAuditArtifactSourceRecord(
          env,
          {
            artifactId: artifact.id,
            taskId: sourceRecord.taskId,
            issueId: sourceRecord.issueId,
            source: sourceRecord.removedSource,
            updatedAt: artifact.updatedAt ?? artifact.createdAt
          }
        );
        await syncGatewayTaskArtifactSourceShadow(env, persistTaskState, {
          artifactId: artifact.id,
          taskId: sourceRecord.taskId,
          issueId: sourceRecord.issueId,
          source: sourceRecord.removedSource,
          updatedAt: artifact.updatedAt ?? artifact.createdAt
        });
      }
      return result;
    },
    async batchUpsert(artifacts) {
      const results = [];
      for (const artifact of artifacts) {
        results.push(await this.upsert(artifact));
      }
      return {
        results
      };
    },
    async delete(id) {
      const artifact = await base.get(id);
      const env = resolveEnvironment();
      const artifactSourceRecord = env
        ? await readGatewayIssueAuditArtifactSourceRecord(env, id)
        : undefined;
      const taskShadowRecord = env
        ? await findGatewayTaskArtifactSourceShadowRecord(env, id, artifact?.taskId)
        : undefined;
      const guardInput = (() => {
        const hasDirectArtifactIdentity = Boolean(
          artifact
          && typeof artifact.taskId === "string"
          && artifact.taskId.length > 0
          && typeof artifact.metadata?.issueId === "string"
          && artifact.metadata.issueId.length > 0
        );

        if (!hasDirectArtifactIdentity && !artifactSourceRecord && taskShadowRecord) {
          return {
            taskId: taskShadowRecord.taskId,
            issueId: taskShadowRecord.issueId,
            removedSource: taskShadowRecord.source,
            fallbackSource: "task_metadata_shadow" as const
          };
        }

        return resolveGatewayArtifactSourceLossGuardInput(artifact, artifactSourceRecord);
      })();
      const issueAuditor = resolveIssueAuditor();
      if (guardInput && issueAuditor) {
        await issueAuditor.guardPendingRepairCoverageForArtifactSourceLoss(guardInput);
      }
      const result = await base.delete(id);
      if (env) {
        await deleteGatewayIssueAuditArtifactSourceRecord(env, id);
        await removeGatewayTaskArtifactSourceShadow(env, persistTaskState, id, artifact?.taskId ?? taskShadowRecord?.taskId);
      }
      return result;
    },
    async list(query) {
      return base.list(query);
    },
    async listByTask(taskId) {
      return base.listByTask(taskId);
    },
    async listBySession(sessionId) {
      return base.listBySession(sessionId);
    },
    async listByWorkspace(workspaceId) {
      return base.listByWorkspace(workspaceId);
    }
  };
}

export async function createGatewayEnvironment(): Promise<GatewayEnvironment> {
  const clock = new GatewayClock();
  const ids = new GatewayIdGenerator();
  const runtimeEnv = getRuntimeEnv();
  const executionHealthPolicy = resolveGatewayExecutionHealthPolicy(runtimeEnv);
  const gatewayServerConfig = resolveGatewayServerConfig(runtimeEnv);
  assertGatewayDeploymentSafety(runtimeEnv, gatewayServerConfig);
  const {
    memoryRuntime,
    memoryStore
  } = await createGatewayMemoryStore(clock, gatewayServerConfig);
  const {
    artifactStore: baseArtifactStore,
    learningStore,
    skillStore,
    sessionStore: baseSessionStore
  } = await createGatewayPlatformStateStores(gatewayServerConfig);
  let issueAuditor: GatewayIssueAuditor | undefined;
  let gatewayEnv: GatewayEnvironment | undefined;
  const sessionStoreBundle = createGatewaySessionStore(
    baseSessionStore,
    () => issueAuditor,
    () => gatewayEnv?.taskEventHub
  );
  const artifactStore = createGatewayArtifactStore(
    baseArtifactStore,
    () => gatewayEnv,
    () => issueAuditor,
    sessionStoreBundle.persistTaskState
  );
  const sessionStore = sessionStoreBundle.sessionStore;
  const executionAdapter = await createExecutionAdapter(gatewayServerConfig);
  const modelRegistry = createModelRegistry();
  const modelRouting = resolveGatewayModelRoutingSettings(runtimeEnv);
  registerGatewayAnthropicModels(modelRegistry, modelRouting);
  const resolveAnthropicModel = createGatewayModelResolver(modelRegistry, modelRouting);

  const plannerMode = normalize(runtimeEnv.ENGRAM_GATEWAY_PLANNER_MODE)?.toLowerCase() ?? "heuristic";
  const plannerAdapter = Boolean(runtimeEnv["ANTHROPIC_API_KEY"])
    ? new AnthropicTaskPlanningModelAdapter({
        ...(resolveAnthropicModel ? { resolveModel: resolveAnthropicModel } : {})
      })
    : undefined;

  if (plannerMode === "anthropic" && !plannerAdapter) {
    throw new Error("ENGRAM_GATEWAY_PLANNER_MODE=anthropic requires ANTHROPIC_API_KEY");
  }

  const taskPlanner = plannerAdapter
    ? new LlmBackedTaskPlanner(plannerAdapter, new HeuristicTaskPlanner())
    : new HeuristicTaskPlanner();

  const services: PlatformServices = {
    clock,
    ids,
    taskRouter: new HeuristicTaskRouter(),
    executionRouter: new PreferredExecutionRouter(),
    orchestration: {
      taskPlanner,
      taskOrchestrator: new PlatformTaskOrchestrator(taskPlanner)
    },
    artifactStore,
    execution: {
      targets: [
        {
          id: "exec_target_opencode",
          kind: "opencode",
          displayName: "OpenCode Local Runtime",
          adapter: "@engram/adapter-execution-opencode",
          capabilities: ["shell", "filesystem", "patch", "todo", "streaming", "resumable_session"],
          supportsStreaming: true,
          supportsResumableSessions: true
        }
      ],
      adapters: {
        opencode: executionAdapter
      }
    },
    learningStore,
    sessionStore,
    workspaceResolver: createFilesystemWorkspaceResolver({ defaultRootDir: getGatewayWorkspaceRoot() }),
    memoryStore,
    skillStore,
    toolRegistry: createToolRegistry(),
    modelRegistry,
    policyEngine: { evaluateApproval, redactSensitive }
  };

  services.toolContextResolver = createGatewayToolContextResolver({
    runtimeEnv,
    services
  });

  // F1/F2: Register tools and wire agent loop client
  if (services.toolRegistry) {
    const memoryDeps = memoryStore ? {
      async search(query: string, scope?: string) {
        const result = await memoryStore.search({
          text: query,
          ...(scope ? { scopes: [scope as import("@engram/shared-types").MemoryScope] } : {})
        });
        return result.records.map((r) => ({
          id: r.id,
          content: r.content,
          score: r.confidence
        }));
      },
      async write(content: string, scope: string, metadata?: Record<string, string>) {
        const record: import("@engram/shared-types").MemoryRecord = {
          id: ids.next("mem"),
          scope: scope as import("@engram/shared-types").MemoryScope,
          scopeId: "gateway",
          type: "fact",
          content,
          tags: [],
          visibility: "model",
          owner: "platform",
          confidence: 1.0,
          freshness: 1.0,
          pinned: false,
          ...(metadata?.summary ? { summary: metadata.summary } : {}),
          sourceRef: { sourceType: "manual", sourceId: "gateway" },
          createdAt: clock.now(),
          updatedAt: clock.now()
        };
        const result = await memoryStore.upsert(record);
        return result.recordId;
      }
    } : undefined;

    if (memoryDeps) {
      registerDefaultTools(services.toolRegistry, { memory: memoryDeps });
    } else {
      registerDefaultTools(services.toolRegistry);
    }
  }

  if (runtimeEnv["ANTHROPIC_API_KEY"]) {
    services.agentLoopClient = new AnthropicAgentLoopClient({
      ...(resolveAnthropicModel ? { resolveModel: resolveAnthropicModel } : {})
    });
  }

  // Auto-discover Hermes skills from the workspace skills/ directory.
  const { skillStore: gatewaySkillStore } = services;
  if (gatewaySkillStore) {
    const now = clock.now();
    for (const skillDirectory of resolveGatewaySkillDirectories(runtimeEnv)) {
      const discoveredSkills = await discoverSkillsFromDirectory(
        skillDirectory,
        { includeRoot: true, enabledOnly: false }
      );
      for (const skill of discoveredSkills) {
        gatewaySkillStore.upsert(mergeDiscoveredSkill(
          skill,
          gatewaySkillStore.get(skill.id),
          now
        ));
      }
    }
    await restorePublishedLearningSkills({
      learningStore,
      skillStore: gatewaySkillStore,
      now: clock.now()
    });
  }

  const kernel = new PlatformKernel(services);
  const env = {
    artifactStore,
    clock,
    executionHealthPolicy,
    ids,
    issueAuditor: undefined as unknown as GatewayIssueAuditor,
    learningStore,
    memoryRuntime,
    memoryStore,
    kernel,
    services,
    sessionStore,
    workspaceRoot: getGatewayWorkspaceRoot()
  };

  // Hermes multi-channel gateway — optional, activated by ENGRAM_HERMES_GATEWAY_URL
  if (runtimeEnv["ENGRAM_HERMES_GATEWAY_URL"]) {
    const hermesConfig = loadHermesGatewayConfig();
    if (runtimeEnv["ENGRAM_HERMES_GATEWAY_VALIDATE_ON_BOOT"] === "true") {
      const hermesHealth = await checkHermesHealth(hermesConfig);
      if (!hermesHealth.reachable) {
        console.warn(`[hermes] gateway not reachable at ${hermesConfig.baseUrl}: ${hermesHealth.detail ?? hermesHealth.statusCode}`);
      }
    }
    (env as GatewayEnvironment).hermesConfig = hermesConfig;
    (env as GatewayEnvironment).hermesChannelAdapter = createHermesChannelAdapter();
  }

  const typedEnv = env satisfies Omit<GatewayEnvironment, "issueAuditor"> & {
    issueAuditor: GatewayIssueAuditor;
  };
  issueAuditor = new GatewayIssueAuditor(env as GatewayEnvironment, {
    intervalMs: gatewayServerConfig.issueAudit.intervalMs,
    artifactRetentionRuns: gatewayServerConfig.issueAudit.artifactRetentionRuns,
    artifactHistoryRuns: gatewayServerConfig.issueAudit.artifactHistoryRuns,
    reconcileArtifactRetentionRuns: gatewayServerConfig.issueAudit.reconcileArtifactRetentionRuns,
    reconcileArtifactHistoryRuns: gatewayServerConfig.issueAudit.reconcileArtifactHistoryRuns,
    reconcileDryRunArtifactRetentionRuns: gatewayServerConfig.issueAudit.reconcileDryRunArtifactRetentionRuns,
    reconcileDryRunArtifactHistoryRuns: gatewayServerConfig.issueAudit.reconcileDryRunArtifactHistoryRuns,
    provenanceTrailEntries: gatewayServerConfig.issueAudit.provenanceTrailEntries,
    provenanceRollupBuckets: gatewayServerConfig.issueAudit.provenanceRollupBuckets,
    provenanceRollupHistorySegments: gatewayServerConfig.issueAudit.provenanceRollupHistorySegments,
    persistTaskState: sessionStoreBundle.persistTaskState
  });
  env.issueAuditor = issueAuditor;
  gatewayEnv = env as GatewayEnvironment;
  await issueAuditor.hydrateLegacyRepairSummaries({
    syncDossiers: false
  });
  await issueAuditor.reconcileArtifactSourceInventoryOnly();
  installGatewayExecutionLiveCapture(env);

  return env as GatewayEnvironment;
}

export function buildGatewayTaskRequest(
  env: GatewayEnvironment,
  options: BuildTaskOptions = {}
): TaskRequest {
  const createdAt = env.clock.now();
  const taskId = env.ids.next("task");
  const taskTypeHint = options.taskTypeHint ?? "coding";
  const useExecutionRuntime = taskTypeHint === "coding" || taskTypeHint === "hybrid";
  const defaultSuffix = options.suffix ?? taskTypeHint;
  const hasLocalTaskSpecOverride = isObject(options.metadata?.opencodeLocal);
  const shouldInjectDefaultLocalTaskSpec = options.defaultLocalTaskSpec ?? hasLocalTaskSpecOverride;

  const request: TaskRequest = {
    id: taskId,
    sessionId: options.sessionId ?? "session_gateway_mainline",
    threadId: options.threadId ?? "thread_gateway_mainline",
    taskTypeHint,
    priority: options.priority ?? "normal",
    title: options.title ?? `Gateway ${taskTypeHint} task ${taskId}`,
    instruction: options.instruction ?? (
      useExecutionRuntime
        ? "Create or update the gateway local mainline marker source file and persist a JSON execution report in the repository workspace."
        : "Analyze the current gateway platform path and summarize the recommended execution flow."
    ),
    objective: options.objective ?? (
      useExecutionRuntime
        ? "Run the main coding path through gateway -> platform -> opencode adapter -> local execution-opencode service."
        : "Produce a planner-driven summary of the gateway platform path without dispatching to the execution runtime."
    ),
    requester: {
      source: "user",
      userId: options.userId ?? "user_gateway_mainline",
      channelId: options.channelId ?? "terminal"
    },
    workspace: {
      workspaceId: options.workspace?.workspaceId ?? "workspace_main",
      rootDir: options.workspace?.rootDir ?? env.workspaceRoot,
      cwd: options.workspace?.cwd ?? options.workspace?.rootDir ?? env.workspaceRoot
    },
    inputArtifactIds: [],
    memoryScopeHints: ["task", "session", "workspace", "user"],
    constraints: {
      approvalMode: "on_request",
      sandboxProfile: "workspace-write"
    },
    createdAt
  };

  if (options.parentTaskId) {
    request.parentTaskId = options.parentTaskId;
  }

  if (useExecutionRuntime) {
    request.executionTargetHint = "opencode";
    const metadata = applyGatewayRequestAuditMetadata(mergeGatewayTaskMetadata(
      shouldInjectDefaultLocalTaskSpec
        ? createDefaultTaskMetadata(taskId, createdAt, defaultSuffix)
        : undefined,
      options.metadata,
      options.control
    ), options.requestAudit);
    if (metadata) {
      request.metadata = metadata;
    }
  } else {
    const metadata = applyGatewayRequestAuditMetadata(
      mergeGatewayTaskMetadata(undefined, options.metadata, options.control),
      options.requestAudit
    );
    if (metadata) {
      request.metadata = metadata;
    }
  }

  return request;
}

export function buildGatewayCodingTaskRequest(
  env: GatewayEnvironment,
  options: BuildTaskOptions = {}
): TaskRequest {
  return buildGatewayTaskRequest(env, {
    ...options,
    taskTypeHint: "coding",
    defaultLocalTaskSpec: options.defaultLocalTaskSpec ?? true
  });
}

export function buildGatewayAnalysisTaskRequest(
  env: GatewayEnvironment,
  options: BuildTaskOptions = {}
): TaskRequest {
  return buildGatewayTaskRequest(env, {
    ...options,
    taskTypeHint: "analysis"
  });
}

export function buildGatewayHybridTaskRequest(
  env: GatewayEnvironment,
  options: BuildTaskOptions = {}
): TaskRequest {
  return buildGatewayTaskRequest(env, {
    ...options,
    taskTypeHint: "hybrid",
    defaultLocalTaskSpec: options.defaultLocalTaskSpec ?? true
  });
}

export async function runGatewayTask(
  env: GatewayEnvironment,
  request: TaskRequest,
  options?: {
    lifecycleOwner?: "kernel" | "external";
    existingTask?: TaskState;
    existingSession?: SessionContext;
  }
): Promise<PlatformRunResult> {
  return env.kernel.handleTask({
    request,
    ...(options?.lifecycleOwner ? { lifecycleOwner: options.lifecycleOwner } : {}),
    ...(options?.existingTask ? { existingTask: options.existingTask } : {}),
    ...(options?.existingSession ? { existingSession: options.existingSession } : {})
  });
}

export async function runGatewayCodingTask(
  env?: GatewayEnvironment,
  options: BuildTaskOptions = {}
): Promise<PlatformRunResult> {
  const gatewayEnv = env ?? await createGatewayEnvironment();
  const request = buildGatewayCodingTaskRequest(gatewayEnv, options);
  return runGatewayTask(gatewayEnv, request);
}

if (isDirectExecution(import.meta.url)) {
  const result = await runGatewayCodingTask();
  console.log(JSON.stringify(result, null, 2));
}
