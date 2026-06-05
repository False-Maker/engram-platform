import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";

import {
  createPlatformInspector,
  PLATFORM_LEARNING_GOVERNANCE_SWEEP_CRON_DESCRIPTION,
  PLATFORM_LEARNING_GOVERNANCE_SWEEP_INSTRUCTION,
  PLATFORM_LEARNING_GOVERNANCE_SWEEP_METADATA_KEY,
  type PlatformInspectorFilter
} from "@engram/core-platform";
import type { TaskTimelineEvent } from "@engram/core-sessions";
import type { Artifact, SessionContext, TaskRequest, TaskState } from "@engram/shared-types";
import type { JsonObject } from "@engram/shared-types";

import { populateGatewayDiagnosticSample, type GatewayDiagnosticSampleResult } from "./diagnostic-sample.js";
import {
  authenticateGatewayRequest,
  buildGatewayRequestAuditContext,
  canAccessGatewayPrincipal,
  canAccessGatewaySession,
  canAccessGatewayTask,
  createGatewayAuthSelfResponse,
  createGatewaySessionAuditMetadata,
  createGatewayVisibilitySummary,
  hasGatewayPermission,
  isGatewayAdmin,
  readGatewaySessionPrincipalIds,
  readGatewayTaskRequestAuditContext,
  readGatewayTaskPrincipalId,
  resolveGatewayAuthConfig,
  summarizeGatewayAuthConfig,
  type GatewayAuthConfigInput,
  type GatewayRequestAuthContext,
  type GatewayResolvedAuthConfig
} from "./gateway-auth.js";
import { resolveGatewayServerConfig } from "./gateway-server-config.js";
import {
  buildGatewayTaskRequest,
  createGatewayEnvironment,
  runGatewayTask,
  type GatewayEnvironment
} from "./main.js";
import {
  getGatewayExecutionRunDetail,
  listGatewayExecutionRuns,
  selectActiveGatewayExecutionRuns
} from "./execution-audit-registry.js";
import {
  getGatewayIssueAuditTrail,
  getGatewayIssueAuditTrailRollupColdHistory,
  getGatewayIssueAuditTrailRollupHistory,
  getGatewayIssueAuditTrailRollups,
  getGatewayIssueDetail,
  getGatewayExecutionRunDebugSnapshot,
  getGatewayTaskDebugSnapshot,
  listGatewayIssues,
  triageGatewayIssue
} from "./gateway-debug-registry.js";
import { summarizeGatewayIssueAuditRepairCoverageFleet } from "./gateway-issue-audit-repair-coverage.js";
import { summarizeGatewayIssueAuditRepairFleet } from "./gateway-issue-triage.js";
import {
  filterGatewayExternalSessions,
  getGatewayIssueAuditColdHistoryReconcileDetail,
  getGatewayIssueAuditRunDetail,
  listGatewayIssueAuditColdHistoryReconciles,
  listGatewayIssueAuditColdHistoryReconcileMutations,
  resolveGatewayIssueAuditSnapshot
} from "./gateway-issue-audit-ledger.js";
import { inspectGatewayIssueAuditColdHistory } from "./gateway-issue-auditor.js";
import { GatewayTaskEventHub } from "./task-event-hub.js";
import { GatewayTaskControlPlane, readGatewayControl } from "./task-control-plane.js";
import { handleHermesInboundMessage } from "./channel-hermes-handler.js";
import { createGatewayErrorResponse, toGatewayErrorResponse } from "./gateway-error.js";
import { createRequestLogger } from "./logger.js";
import { createGatewayRateLimiter } from "./rate-limiter.js";
import { createJsonCronStore, createCronScheduler, computeNextRunAt } from "@engram/service-cron";
import { extendGatewayToolContextResolver, summarizeGatewayRuntime } from "./gateway-product-runtime.js";
import { renderGatewayAdminPage } from "./gateway-admin-page.js";
import {
  readGatewayTaskOrchestrationSummary,
  summarizeGatewayOrchestrationFleet
} from "./gateway-orchestration-surface.js";
import {
  batchTransitionGatewayLearningRecords,
  GatewayLearningStoreUnavailableError,
  getGatewayLearningRecordDetail,
  listGatewayLearningRecords,
  transitionGatewayLearningRecord
} from "./gateway-learning-registry.js";
import type {
  GatewayAdminOverviewResponse,
  GatewayAuthStateSummary,
  GatewayArtifactListQuery,
  GatewayDiagnosticStateResponse,
  GatewayExecutionRunActivitySnapshot,
  GatewayLearningAction,
  GatewayLearningBatchTransitionInput,
  GatewayLearningListQuery,
  GatewayLearningTransitionInput,
  GatewayIssueAuditTrailQuery,
  GatewayIssueAuditColdHistoryIntegrityQuery,
  GatewayIssueAuditColdHistoryReconcileInput,
  GatewayIssueAuditColdHistoryReconcileMutationQuery,
  GatewayIssueAuditColdHistoryReconcileQuery,
  GatewayIssueAuditRunInput,
  GatewayExecutionRunQuery,
  GatewayIssueQuery,
  GatewayIssueTriageInput,
  GatewayListEnvelope,
  GatewaySessionListQuery,
  GatewayPermission,
  GatewayTaskEventListResponse,
  GatewayTaskControlStateSnapshot,
  GatewayTaskRetryInput,
  GatewayTaskListQuery,
  GatewayTaskSubmissionInput,
  GatewayVisibilitySummary
} from "./gateway-api-types.js";

type GatewayDiagnosticServerOptions = {
  port?: number;
  bootstrapSample?: boolean;
  auth?: Partial<GatewayAuthConfigInput>;
};

type GatewayDiagnosticServerHandle = {
  env: GatewayEnvironment;
  port: number;
  sample?: GatewayDiagnosticSampleResult;
  taskController: GatewayTaskControlPlane;
  taskEventHub: GatewayTaskEventHub;
  close(): Promise<void>;
};

function getProcessArgs(): string[] {
  return (globalThis as { process?: { argv?: string[] } }).process?.argv ?? [];
}

function normalize(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function getRuntimeEnv(): Record<string, string | undefined> {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
}

function parsePositiveInteger(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function readRecentLogTail(logFile: string | undefined, lineLimit = 20): string[] {
  if (!logFile) {
    return [];
  }
  try {
    if (!fs.existsSync(logFile)) {
      return [];
    }
    const lines = fs.readFileSync(logFile, "utf8").split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
    return lines.slice(-lineLimit);
  } catch {
    return [];
  }
}

function resolveGatewayInstallMode(runtimeEnv: Record<string, string | undefined>): "linked" | "standalone" {
  const mode = normalize(runtimeEnv.ENGRAM_INSTALL_MODE)?.toLowerCase();
  return mode === "standalone" ? "standalone" : "linked";
}

function resolveGatewayStateBackend(runtimeEnv: Record<string, string | undefined>): "memory" | "local" | "sqlite" {
  const backend = normalize(runtimeEnv.ENGRAM_PLATFORM_STATE_BACKEND)?.toLowerCase();
  if (backend === "sqlite" || backend === "sql" || backend === "db") {
    return "sqlite";
  }
  if (backend === "local" || backend === "file" || backend === "fs") {
    return "local";
  }
  return "memory";
}

async function buildGatewayOperationsSummary(input: {
  env: GatewayEnvironment;
  effectiveConfig: ReturnType<typeof resolveGatewayServerConfig>;
  control: GatewayTaskControlStateSnapshot;
}): Promise<import("./gateway-api-types.js").GatewayOperationsSummary> {
  const runtimeEnv = getRuntimeEnv();
  const memory = input.env.memoryRuntime.inspect();
  const checks: import("./gateway-api-types.js").GatewayOperationsSummary["readiness"]["checks"] = [];

  checks.push({
    name: "state",
    status: "pass",
    detail: `state backend ${resolveGatewayStateBackend(runtimeEnv)}`
  });
  checks.push({
    name: "auth",
    status: input.effectiveConfig.auth.enabled || input.effectiveConfig.deploymentMode !== "production" ? "pass" : "warn",
    detail: input.effectiveConfig.auth.enabled
      ? "gateway auth enabled"
      : input.effectiveConfig.deploymentMode === "production"
        ? "gateway auth disabled"
        : "gateway auth disabled in development mode"
  });
  checks.push({
    name: "memory",
    status: memory.status === "healthy" ? "pass" : "warn",
    detail: `${memory.backend} ${memory.status}`
  });

  const hermesConfigured = Boolean(input.env.hermesConfig?.baseUrl);
  checks.push({
    name: "hermes",
    status: hermesConfigured || input.effectiveConfig.deploymentMode !== "production" ? "pass" : "warn",
    detail: hermesConfigured
      ? `bridge configured ${input.env.hermesConfig!.baseUrl}`
      : input.effectiveConfig.deploymentMode === "production"
        ? "bridge not configured"
        : "bridge not configured in development mode"
  });

  const releaseId = normalize(runtimeEnv.ENGRAM_RELEASE_ID);
  const logFile = normalize(runtimeEnv.ENGRAM_GATEWAY_LOG_FILE);
  const logTail = await readRecentLogTail(logFile);

  const release: import("./gateway-api-types.js").GatewayOperationsSummary["release"] = {
    installMode: resolveGatewayInstallMode(runtimeEnv),
    stateBackend: resolveGatewayStateBackend(runtimeEnv),
    resetOnBoot: normalize(runtimeEnv.ENGRAM_PLATFORM_STATE_RESET_ON_BOOT) === "true"
  };
  if (releaseId) {
    release.currentReleaseId = releaseId;
  }
  const stateFile = normalize(runtimeEnv.ENGRAM_PLATFORM_STATE_FILE);
  if (stateFile) {
    release.stateFile = stateFile;
  }
  const stateDirectory = normalize(runtimeEnv.ENGRAM_GATEWAY_STATE_DIR);
  if (stateDirectory) {
    release.stateDirectory = stateDirectory;
  }

  return {
    release,
    readiness: {
      status: checks.some((check) => check.status === "warn") ? "degraded" : "ready",
      checks
    },
    recovery: {
      recoveredTaskCount: input.control.summary.recovered,
      recentlyRecovered: input.control.recentlyRecovered
    },
    logs: {
      level: normalize(runtimeEnv.LOG_LEVEL) ?? "info",
      ...(logFile ? { file: logFile } : {}),
      ...(logTail.length > 0 ? { tail: logTail } : {})
    }
  };
}

function isDirectExecution(moduleUrl: string): boolean {
  const entrypoint = getProcessArgs()[1];
  return typeof entrypoint === "string" && entrypoint === new URL(moduleUrl).pathname;
}

function readTaskResultStatus(task: TaskState): string {
  return task.result?.status ?? task.status;
}

function emitTaskCompletionLogs(
  requestLog: ReturnType<typeof createRequestLogger>,
  task: TaskState
): void {
  const { routing } = task;

  if (routing.requiresPlanner) {
    requestLog.info(
      { taskId: task.id, status: task.plan?.status ?? "unknown" },
      "planner.completed"
    );
  }

  if (routing.executionTarget && routing.executionTarget !== "none") {
    requestLog.info(
      { taskId: task.id, status: task.lastExecutionResult?.status ?? "unknown" },
      "execution.completed"
    );
  }

  requestLog.info(
    { taskId: task.id, status: readTaskResultStatus(task) },
    "task.completed"
  );
}

function writeJson(response: any, requestId: string, statusCode: number, body: unknown) {
  response.statusCode = statusCode;
  response.setHeader("x-request-id", requestId);
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body, null, 2));
}

function writeHtml(response: any, requestId: string, statusCode: number, body: string) {
  response.statusCode = statusCode;
  response.setHeader("x-request-id", requestId);
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(body);
}

function writeError(
  response: any,
  requestId: string,
  statusCode: number,
  code: string,
  message: string
) {
  const errorResponse = createGatewayErrorResponse(code, message, statusCode, requestId);
  writeJson(response, requestId, errorResponse.status, errorResponse.body);
}

function notFound(response: any, requestId: string, message = "Not Found") {
  writeError(response, requestId, 404, "not_found", message);
}

function badRequest(response: any, requestId: string, message: string) {
  writeError(response, requestId, 400, "bad_request", message);
}

function conflict(response: any, requestId: string, message: string) {
  writeError(response, requestId, 409, "conflict", message);
}

function unauthorized(response: any, requestId: string, message = "Unauthorized") {
  writeError(response, requestId, 401, "unauthorized", message);
}

function forbidden(response: any, requestId: string, message = "Forbidden") {
  writeError(response, requestId, 403, "forbidden", message);
}

function serviceUnavailable(response: any, requestId: string, message: string) {
  writeError(response, requestId, 503, "service_unavailable", message);
}

function methodNotAllowed(response: any, requestId: string, allow: string[], method?: string) {
  response.setHeader("allow", allow.join(", "));
  writeError(
    response,
    requestId,
    405,
    "method_not_allowed",
    `Method ${method ?? "UNKNOWN"} is not allowed for this route`
  );
}

function routeSegments(url: URL): string[] {
  return url.pathname.split("/").filter(Boolean);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  return value.filter((entry): entry is string => typeof entry === "string");
}

function toSessionSource(request: TaskRequest): SessionContext["source"] {
  switch (request.requester.source) {
    case "subagent":
      return "subagent";
    case "system":
    case "automation":
      return "system";
    case "user":
    default:
      return "gateway";
  }
}

function isTerminalTaskStatus(status: TaskState["status"]): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function isAsyncManagedTask(task: TaskState): boolean {
  return isObject(task.metadata) && isObject(task.metadata.gatewayControl) && task.metadata.gatewayControl.mode === "async";
}

function readRemoteAddress(request: any): string | undefined {
  const remoteAddress = request.socket?.remoteAddress;
  return typeof remoteAddress === "string" && remoteAddress.length > 0 ? remoteAddress : undefined;
}

function createSafeAuthStateSummary(authConfig: GatewayResolvedAuthConfig): GatewayAuthStateSummary {
  const summary = summarizeGatewayAuthConfig(authConfig);
  return {
    enabled: summary.enabled,
    headerName: summary.headerName,
    principalCount: summary.principalCount
  };
}

type GatewayResourceAccessIndex = {
  visibility: GatewayVisibilitySummary;
  admin: boolean;
  taskIds: Set<string>;
  sessionIds: Set<string>;
  workspaceIds: Set<string>;
  taskById: Map<string, TaskState>;
  sessionById: Map<string, SessionContext>;
};

function filterTasksForAccess(
  authContext: GatewayRequestAuthContext,
  tasks: TaskState[]
): TaskState[] {
  return isGatewayAdmin(authContext)
    ? tasks
    : tasks.filter((task) => canAccessGatewayTask(authContext, task));
}

function buildGatewayResourceAccessIndex(
  authContext: GatewayRequestAuthContext,
  sessions: SessionContext[],
  tasks: TaskState[]
): GatewayResourceAccessIndex {
  const admin = isGatewayAdmin(authContext);
  const visibility = createGatewayVisibilitySummary(authContext);
  const accessibleTasks = filterTasksForAccess(authContext, tasks);
  const taskIds = new Set(accessibleTasks.map((task) => task.id));
  const sessionIds = new Set<string>();
  const workspaceIds = new Set<string>();

  for (const session of sessions) {
    if (admin || canAccessGatewaySession(authContext, session)) {
      sessionIds.add(session.id);
    }
  }

  for (const task of accessibleTasks) {
    sessionIds.add(task.sessionId);
    if (task.workspaceId) {
      workspaceIds.add(task.workspaceId);
    }
  }

  const accessibleSessions = sessions.filter((session) => sessionIds.has(session.id));
  for (const session of accessibleSessions) {
    if (session.workspaceId) {
      workspaceIds.add(session.workspaceId);
    }
  }

  return {
    visibility,
    admin,
    taskIds,
    sessionIds,
    workspaceIds,
    taskById: new Map(tasks.map((task) => [task.id, task])),
    sessionById: new Map(sessions.map((session) => [session.id, session]))
  };
}

function filterSessionsForAccess(
  sessions: SessionContext[],
  access: GatewayResourceAccessIndex
): SessionContext[] {
  return sessions.filter((session) => access.sessionIds.has(session.id));
}

function canAccessArtifactForPrincipal(
  artifact: Artifact,
  access: GatewayResourceAccessIndex
): boolean {
  if (access.admin) {
    return true;
  }
  if (artifact.taskId && access.taskIds.has(artifact.taskId)) {
    return true;
  }
  if (artifact.sessionId && access.sessionIds.has(artifact.sessionId)) {
    return true;
  }

  return false;
}

function filterArtifactsForAccess(
  artifacts: Artifact[],
  access: GatewayResourceAccessIndex
): Artifact[] {
  return artifacts.filter((artifact) => canAccessArtifactForPrincipal(artifact, access));
}

function canAccessTimelineEventForPrincipal(
  event: TaskTimelineEvent,
  access: GatewayResourceAccessIndex
): boolean {
  if (access.admin) {
    return true;
  }
  if (access.taskIds.has(event.taskId)) {
    return true;
  }
  if (access.sessionIds.has(event.sessionId)) {
    return true;
  }

  return false;
}

function filterTimelineForAccess(
  timeline: TaskTimelineEvent[],
  access: GatewayResourceAccessIndex
): TaskTimelineEvent[] {
  return timeline.filter((event) => canAccessTimelineEventForPrincipal(event, access));
}

function canAccessWorkspaceForPrincipal(
  workspaceId: string,
  access: GatewayResourceAccessIndex
): boolean {
  return access.admin || access.workspaceIds.has(workspaceId);
}

function buildGatewayInspectorFilter(access: GatewayResourceAccessIndex): PlatformInspectorFilter {
  return {
    visibility: {
      scope: access.visibility.scope,
      ...(access.visibility.principalId ? { principalId: access.visibility.principalId } : {})
    },
    canAccessSession: (session) => access.admin || access.sessionIds.has(session.id),
    canAccessTask: (task) => access.admin || access.taskIds.has(task.id),
    canAccessArtifact: (artifact) => canAccessArtifactForPrincipal(artifact, access),
    canAccessTimeline: (event) => canAccessTimelineEventForPrincipal(event, access),
    canAccessMemoryRecord: (record) => {
      if (access.admin) {
        return true;
      }
      return record.scope === "task" && typeof record.taskId === "string" && access.taskIds.has(record.taskId);
    }
  };
}

function buildFilteredTaskControlSnapshot(
  env: GatewayEnvironment,
  rawSnapshot: GatewayTaskControlStateSnapshot,
  tasks: TaskState[],
  access: GatewayResourceAccessIndex,
  taskEventHub: GatewayTaskEventHub
): Promise<GatewayTaskControlStateSnapshot> {
  return buildFilteredTaskControlSnapshotInternal(env, rawSnapshot, tasks, access, taskEventHub);
}

async function buildExecutionActivitySnapshot(
  env: GatewayEnvironment,
  access: GatewayResourceAccessIndex
): Promise<GatewayExecutionRunActivitySnapshot> {
  const execution = await listGatewayExecutionRuns(env, {}, {
    canAccessTask: (task) => access.admin || access.taskIds.has(task.id)
  });

  return {
    summary: execution.summary,
    activeRuns: selectActiveGatewayExecutionRuns(execution.runs)
  };
}

async function buildFilteredIssueAuditSummary(
  env: GatewayEnvironment,
  taskEventHub: GatewayTaskEventHub,
  access: GatewayResourceAccessIndex
) {
  const base = await resolveGatewayIssueAuditSnapshot(env, env.issueAuditor.inspect(), access.visibility);
  if (access.admin) {
    return base.summary;
  }

  const {
    archivedArtifactCount: _archivedArtifactCount,
    retainedArtifactCount: _retainedArtifactCount,
    prunedArtifactCount: _prunedArtifactCount,
    repairSummary: _repairSummary,
    repairCoverage: _repairCoverage,
    reconcileCount: _reconcileCount,
    reconcileApplyCount: _reconcileApplyCount,
    reconcileDryRunCount: _reconcileDryRunCount,
    reconcileRetainedArtifactCount: _reconcileRetainedArtifactCount,
    reconcileArchivedArtifactCount: _reconcileArchivedArtifactCount,
    reconcilePrunedArtifactCount: _reconcilePrunedArtifactCount,
    reconcileApplyRetainedArtifactCount: _reconcileApplyRetainedArtifactCount,
    reconcileApplyArchivedArtifactCount: _reconcileApplyArchivedArtifactCount,
    reconcileApplyPrunedArtifactCount: _reconcileApplyPrunedArtifactCount,
    reconcileDryRunRetainedArtifactCount: _reconcileDryRunRetainedArtifactCount,
    reconcileDryRunArchivedArtifactCount: _reconcileDryRunArchivedArtifactCount,
    reconcileDryRunPrunedArtifactCount: _reconcileDryRunPrunedArtifactCount,
    lastIntroducedIssueCount: _lastIntroducedIssueCount,
    lastArchivedIssueCount: _lastArchivedIssueCount,
    lastPrunedArtifactCount: _lastPrunedArtifactCount,
    lastRequestedTaskId: _lastRequestedTaskId,
    lastRunArtifactId: _lastRunArtifactId,
    lastRunLinks: _lastRunLinks,
    lastReconcileStartedAt: _lastReconcileStartedAt,
    lastReconcileCompletedAt: _lastReconcileCompletedAt,
    lastReconcileId: _lastReconcileId,
    lastReconcileTaskId: _lastReconcileTaskId,
    lastReconcileDryRun: _lastReconcileDryRun,
    lastReconcileDurationMs: _lastReconcileDurationMs,
    lastReconcileMutationCount: _lastReconcileMutationCount,
    lastReconcileRebuiltIssueArtifacts: _lastReconcileRebuiltIssueArtifacts,
    lastReconcileDeletedOrphanArtifacts: _lastReconcileDeletedOrphanArtifacts,
    lastReconcileArtifactId: _lastReconcileArtifactId,
    lastReconcileLinks: _lastReconcileLinks,
    lastAppliedReconcileCompletedAt: _lastAppliedReconcileCompletedAt,
    lastAppliedReconcileId: _lastAppliedReconcileId,
    lastAppliedReconcileTaskId: _lastAppliedReconcileTaskId,
    lastAppliedReconcileDurationMs: _lastAppliedReconcileDurationMs,
    lastAppliedReconcileMutationCount: _lastAppliedReconcileMutationCount,
    lastAppliedReconcileRebuiltIssueArtifacts: _lastAppliedReconcileRebuiltIssueArtifacts,
    lastAppliedReconcileDeletedOrphanArtifacts: _lastAppliedReconcileDeletedOrphanArtifacts,
    lastAppliedReconcileArtifactId: _lastAppliedReconcileArtifactId,
    lastAppliedReconcileLinks: _lastAppliedReconcileLinks,
    ...summary
  } = base.summary;

  const current = await listGatewayIssues(env, taskEventHub, {
    currentlyDetected: true
  }, {
    visibility: access.visibility,
    canAccessTask: (task) => access.taskIds.has(task.id)
  });
  const historical = await listGatewayIssues(env, taskEventHub, {
    currentlyDetected: false
  }, {
    visibility: access.visibility,
    canAccessTask: (task) => access.taskIds.has(task.id)
  });
  const visibleTasks = (await env.sessionStore.listTasks()).filter((task) => access.taskIds.has(task.id));
  const repairCoverage = await summarizeGatewayIssueAuditRepairCoverageFleet(env, visibleTasks);

  return {
    ...summary,
    retainedArtifactCount: 0,
    archivedArtifactCount: 0,
    prunedArtifactCount: 0,
    reconcileCount: 0,
    reconcileApplyCount: 0,
    reconcileDryRunCount: 0,
    reconcileRetainedArtifactCount: 0,
    reconcileArchivedArtifactCount: 0,
    reconcilePrunedArtifactCount: 0,
    reconcileApplyRetainedArtifactCount: 0,
    reconcileApplyArchivedArtifactCount: 0,
    reconcileApplyPrunedArtifactCount: 0,
    reconcileDryRunRetainedArtifactCount: 0,
    reconcileDryRunArchivedArtifactCount: 0,
    reconcileDryRunPrunedArtifactCount: 0,
    repairSummary: summarizeGatewayIssueAuditRepairFleet(visibleTasks),
    repairCoverage,
    coldHistory: {
      status: "idle" as const,
      issueCount: 0,
      artifactCount: 0,
      orphanArtifactCount: 0,
      missingArtifactCount: 0,
      mismatchedArtifactCount: 0,
      archivedSegmentCount: 0,
      archivedEntryCount: 0,
      sampleIssues: [],
      sampleArtifacts: [],
      links: {
        ...(summary.coldHistory.links?.integrity ? { integrity: summary.coldHistory.links.integrity } : {}),
        ...(summary.coldHistory.links?.integrityV1 ? { integrityV1: summary.coldHistory.links.integrityV1 } : {})
      }
    },
    currentlyDetectedCount: current.summary.currentlyDetectedCount,
    historicalCount: historical.summary.historicalCount
  };
}

async function buildFilteredTaskControlSnapshotInternal(
  env: GatewayEnvironment,
  rawSnapshot: GatewayTaskControlStateSnapshot,
  tasks: TaskState[],
  access: GatewayResourceAccessIndex,
  taskEventHub: GatewayTaskEventHub
): Promise<GatewayTaskControlStateSnapshot> {
  const summary: GatewayTaskControlStateSnapshot["summary"] = {
    processingEnabled: rawSnapshot.summary.processingEnabled,
    concurrency: rawSnapshot.summary.concurrency,
    queued: 0,
    running: 0,
    cancellationRequested: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    recovered: 0,
    asyncTaskCount: 0
  };

  for (const task of tasks) {
    const control = readGatewayControl(task);
    if (!control || (!access.admin && !access.taskIds.has(task.id))) {
      continue;
    }

    summary.asyncTaskCount += 1;
    switch (control.status) {
      case "queued":
        summary.queued += 1;
        break;
      case "running":
        summary.running += 1;
        break;
      case "cancellation_requested":
        summary.cancellationRequested += 1;
        break;
      case "completed":
        summary.completed += 1;
        break;
      case "failed":
        summary.failed += 1;
        break;
      case "cancelled":
        summary.cancelled += 1;
        break;
    }

    if (control.recoveredAt) {
      summary.recovered += 1;
    }
  }

  return {
    summary,
    execution: await buildExecutionActivitySnapshot(env, access),
    activeTasks: rawSnapshot.activeTasks.filter((task) => access.admin || access.taskIds.has(task.taskId)),
    recentlyRecovered: rawSnapshot.recentlyRecovered.filter((task) => access.admin || access.taskIds.has(task.taskId)),
    eventStreams: taskEventHub.inspect(access.taskIds),
    issueAudit: await buildFilteredIssueAuditSummary(env, taskEventHub, access),
    visibility: access.visibility
  };
}

function ensurePrincipalQueryAccess(
  response: any,
  requestId: string,
  authContext: GatewayRequestAuthContext,
  principalId: string | undefined
): boolean {
  if (!principalId) {
    return true;
  }
  if (canAccessGatewayPrincipal(authContext, principalId)) {
    return true;
  }

  forbidden(
    response,
    requestId,
    `Principal ${authContext.principal.id} is not allowed to query resources for principal ${principalId}`
  );
  return false;
}

async function readJsonBody(request: any): Promise<unknown> {
  const chunks: Uint8Array[] = [];

  for await (const chunk of request) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }

  if (chunks.length === 0) {
    return {};
  }

  const body = Buffer.concat(chunks).toString("utf8");
  return JSON.parse(body);
}

function readHeader(request: any, headerName: string): string | undefined {
  const raw = request.headers?.[headerName];
  if (typeof raw === "string") {
    return raw;
  }
  if (Array.isArray(raw)) {
    return raw.find((entry) => typeof entry === "string");
  }
  return undefined;
}

function parseLimit(value: string | null): number | undefined {
  if (typeof value !== "string" || value.length === 0) {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseAfter(value: string | null): number | undefined {
  return parseLimit(value);
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({
    offset
  }), "utf8").toString("base64url");
}

function parseCursor(value: string | null): number | undefined {
  if (typeof value !== "string" || value.length === 0) {
    return undefined;
  }

  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      offset?: unknown;
    };
    if (typeof decoded.offset !== "number" || !Number.isFinite(decoded.offset)) {
      throw new Error("cursor payload missing offset");
    }
    const normalized = Math.trunc(decoded.offset);
    if (normalized < 0) {
      throw new Error("cursor offset must be non-negative");
    }
    return normalized;
  } catch (error) {
    throw new Error(`Invalid cursor: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function paginateItems<T>(items: T[], limit: number | undefined, cursor: string | undefined): {
  pageItems: T[];
  page: {
    returned: number;
    total: number;
    limit: number;
    nextCursor?: string;
  };
} {
  const offset = parseCursor(cursor ?? null) ?? 0;
  const normalizedLimit = typeof limit === "number" && limit >= 0 ? limit : 50;
  const pageItems = items.slice(offset, offset + normalizedLimit);
  const nextOffset = offset + pageItems.length;

  return {
    pageItems,
    page: {
      returned: pageItems.length,
      total: items.length,
      limit: normalizedLimit,
      ...(nextOffset < items.length ? { nextCursor: encodeCursor(nextOffset) } : {})
    }
  };
}

function buildListEnvelope<TItem, TQuery, TSummary = undefined>(
  visibility: GatewayVisibilitySummary,
  query: TQuery,
  items: TItem[],
  options: {
    limit?: number;
    cursor?: string;
    summary?: TSummary;
  } = {}
): GatewayListEnvelope<TItem, TQuery, TSummary> {
  const pagination = paginateItems(items, options.limit, options.cursor);
  return {
    visibility,
    query,
    page: pagination.page,
    items: pagination.pageItems,
    ...(options.summary !== undefined ? { summary: options.summary } : {})
  };
}

function buildListEnvelopeOptions<TSummary = undefined>(input: {
  limit: number | undefined;
  cursor: string | undefined;
  summary?: TSummary;
}): {
  limit?: number;
  cursor?: string;
  summary?: TSummary;
} {
  return {
    ...(typeof input.limit === "number" ? { limit: input.limit } : {}),
    ...(typeof input.cursor === "string" ? { cursor: input.cursor } : {}),
    ...(input.summary !== undefined ? { summary: input.summary } : {})
  };
}

function writeSseEvent(
  response: any,
  options: {
    event: string;
    data: unknown;
    id?: number;
  }
) {
  if (typeof options.id === "number") {
    response.write(`id: ${options.id}\n`);
  }
  response.write(`event: ${options.event}\n`);
  response.write(`data: ${JSON.stringify(options.data)}\n\n`);
}

function normalizeTaskTypeHint(value: string | undefined): TaskRequest["taskTypeHint"] | undefined {
  return value === "conversation" || value === "analysis" || value === "coding" || value === "hybrid" || value === "memory_maintenance"
    ? value
    : undefined;
}

function buildOperationalTaskRequest(input: {
  env: GatewayEnvironment;
  instruction: string;
  requester: TaskRequest["requester"];
  taskTypeHint?: TaskRequest["taskTypeHint"];
  title?: string;
  objective?: string;
  sessionId?: string;
  threadId?: string;
  parentTaskId?: string;
  workspace?: TaskRequest["workspace"];
  priority?: TaskRequest["priority"];
  metadata?: TaskRequest["metadata"];
  constraints?: TaskRequest["constraints"];
  memoryScopeHints?: TaskRequest["memoryScopeHints"];
}): TaskRequest {
  const createdAt = input.env.clock.now();
  return {
    id: input.env.ids.next("task"),
    sessionId: input.sessionId ?? `session_${input.requester.source}_${input.env.ids.next("session")}`,
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.parentTaskId ? { parentTaskId: input.parentTaskId } : {}),
    ...(input.taskTypeHint ? { taskTypeHint: input.taskTypeHint } : {}),
    priority: input.priority ?? "normal",
    ...(input.title ? { title: input.title } : {}),
    instruction: input.instruction,
    ...(input.objective ? { objective: input.objective } : {}),
    requester: input.requester,
    ...(input.workspace ? { workspace: input.workspace } : {}),
    inputArtifactIds: [],
    ...(input.memoryScopeHints ? { memoryScopeHints: input.memoryScopeHints } : {}),
    ...(input.constraints ? { constraints: input.constraints } : {}),
    ...(input.metadata ? { metadata: input.metadata } : {}),
    createdAt
  };
}

function parseTaskSubmissionInput(body: unknown): GatewayTaskSubmissionInput {
  if (!isObject(body)) {
    throw new Error("Task request body must be a JSON object");
  }

  const instruction = asString(body.instruction);
  if (!instruction || instruction.trim().length === 0) {
    throw new Error("instruction is required");
  }

  const input: GatewayTaskSubmissionInput = {
    instruction
  };

  const submissionMode = asString(body.submissionMode);
  if (submissionMode === "sync" || submissionMode === "async") {
    input.submissionMode = submissionMode;
  }

  const taskTypeHint = asString(body.taskTypeHint);
  if (taskTypeHint === "conversation" || taskTypeHint === "analysis" || taskTypeHint === "coding" || taskTypeHint === "hybrid" || taskTypeHint === "memory_maintenance") {
    input.taskTypeHint = taskTypeHint;
  }

  const priority = asString(body.priority);
  if (priority === "low" || priority === "normal" || priority === "high" || priority === "urgent") {
    input.priority = priority;
  }

  const title = asString(body.title);
  if (title) {
    input.title = title;
  }

  const objective = asString(body.objective);
  if (objective) {
    input.objective = objective;
  }

  const sessionId = asString(body.sessionId);
  if (sessionId) {
    input.sessionId = sessionId;
  }

  const threadId = asString(body.threadId);
  if (threadId) {
    input.threadId = threadId;
  }

  const parentTaskId = asString(body.parentTaskId);
  if (parentTaskId) {
    input.parentTaskId = parentTaskId;
  }

  const userId = asString(body.userId);
  if (userId) {
    input.userId = userId;
  }

  const channelId = asString(body.channelId);
  if (channelId) {
    input.channelId = channelId;
  }

  const suffix = asString(body.suffix);
  if (suffix) {
    input.suffix = suffix;
  }

  if (isObject(body.metadata)) {
    input.metadata = body.metadata as JsonObject;
  }

  if (isObject(body.control)) {
    const control: NonNullable<GatewayTaskSubmissionInput["control"]> = {};
    const dispatchDelayMs = asNumber(body.control.dispatchDelayMs);
    if (typeof dispatchDelayMs === "number" && dispatchDelayMs >= 0) {
      control.dispatchDelayMs = Math.trunc(dispatchDelayMs);
    }

    if (Object.keys(control).length > 0) {
      input.control = control;
    }
  }

  if (isObject(body.workspace)) {
    const workspace: NonNullable<GatewayTaskSubmissionInput["workspace"]> = {};
    const workspaceId = asString(body.workspace.workspaceId);
    const rootDir = asString(body.workspace.rootDir);
    const cwd = asString(body.workspace.cwd);

    if (workspaceId) {
      workspace.workspaceId = workspaceId;
    }

    if (rootDir) {
      workspace.rootDir = rootDir;
    }

    if (cwd) {
      workspace.cwd = cwd;
    }

    if (Object.keys(workspace).length > 0) {
      input.workspace = workspace;
    }
  }

  return input;
}

function parseTaskRetryInput(body: unknown): GatewayTaskRetryInput {
  if (!isObject(body)) {
    return {};
  }

  const input: GatewayTaskRetryInput = {};
  const submissionMode = asString(body.submissionMode);
  if (submissionMode === "sync" || submissionMode === "async") {
    input.submissionMode = submissionMode;
  }

  if (isObject(body.control)) {
    const control: NonNullable<GatewayTaskRetryInput["control"]> = {};
    const dispatchDelayMs = asNumber(body.control.dispatchDelayMs);
    if (typeof dispatchDelayMs === "number" && dispatchDelayMs >= 0) {
      control.dispatchDelayMs = Math.trunc(dispatchDelayMs);
    }

    if (Object.keys(control).length > 0) {
      input.control = control;
    }
  }

  return input;
}

function parseTaskListQuery(url: URL): GatewayTaskListQuery {
  const query: GatewayTaskListQuery = {};
  const sessionId = normalize(url.searchParams.get("sessionId") ?? undefined);
  const workspaceId = normalize(url.searchParams.get("workspaceId") ?? undefined);
  const threadId = normalize(url.searchParams.get("threadId") ?? undefined);
  const parentTaskId = normalize(url.searchParams.get("parentTaskId") ?? undefined);
  const principalId = normalize(url.searchParams.get("principalId") ?? undefined);
  const taskType = normalize(url.searchParams.get("taskType") ?? undefined);
  const status = normalize(url.searchParams.get("status") ?? undefined);
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = normalize(url.searchParams.get("cursor") ?? undefined);

  if (sessionId) {
    query.sessionId = sessionId;
  }
  if (workspaceId) {
    query.workspaceId = workspaceId;
  }
  if (threadId) {
    query.threadId = threadId;
  }
  if (parentTaskId) {
    query.parentTaskId = parentTaskId;
  }
  if (principalId) {
    query.principalId = principalId;
  }
  if (taskType === "conversation" || taskType === "analysis" || taskType === "coding" || taskType === "hybrid" || taskType === "memory_maintenance") {
    query.taskType = taskType;
  }
  if (status === "queued" || status === "routing" || status === "planning" || status === "running" || status === "waiting_approval" || status === "blocked" || status === "completed" || status === "failed" || status === "cancelled") {
    query.status = status;
  }
  if (typeof limit === "number") {
    query.limit = limit;
  }
  if (cursor) {
    query.cursor = cursor;
  }

  return query;
}

function parseSessionListQuery(url: URL): GatewaySessionListQuery {
  const query: GatewaySessionListQuery = {};
  const workspaceId = normalize(url.searchParams.get("workspaceId") ?? undefined);
  const userId = normalize(url.searchParams.get("userId") ?? undefined);
  const channelId = normalize(url.searchParams.get("channelId") ?? undefined);
  const source = normalize(url.searchParams.get("source") ?? undefined);
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = normalize(url.searchParams.get("cursor") ?? undefined);

  if (workspaceId) {
    query.workspaceId = workspaceId;
  }
  if (userId) {
    query.userId = userId;
  }
  if (channelId) {
    query.channelId = channelId;
  }
  if (source === "gateway" || source === "api" || source === "system" || source === "subagent") {
    query.source = source;
  }
  if (typeof limit === "number") {
    query.limit = limit;
  }
  if (cursor) {
    query.cursor = cursor;
  }

  return query;
}

function parseExecutionRunQuery(url: URL): GatewayExecutionRunQuery {
  const query: GatewayExecutionRunQuery = {};
  const taskId = normalize(url.searchParams.get("taskId") ?? undefined);
  const sessionId = normalize(url.searchParams.get("sessionId") ?? undefined);
  const workspaceId = normalize(url.searchParams.get("workspaceId") ?? undefined);
  const principalId = normalize(url.searchParams.get("principalId") ?? undefined);
  const status = normalize(url.searchParams.get("status") ?? undefined);
  const target = normalize(url.searchParams.get("target") ?? undefined);
  const health = normalize(url.searchParams.get("health") ?? undefined);
  const eventSource = normalize(url.searchParams.get("eventSource") ?? undefined);
  const activeOnly = normalize(url.searchParams.get("activeOnly") ?? undefined);
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = normalize(url.searchParams.get("cursor") ?? undefined);

  if (taskId) {
    query.taskId = taskId;
  }
  if (sessionId) {
    query.sessionId = sessionId;
  }
  if (workspaceId) {
    query.workspaceId = workspaceId;
  }
  if (principalId) {
    query.principalId = principalId;
  }
  if (
    status === "queued" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting_approval" ||
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "timed_out"
  ) {
    query.status = status;
  }
  if (target === "opencode" || target === "acp") {
    query.target = target;
  }
  if (health === "terminal" || health === "healthy" || health === "waiting_for_live" || health === "stale") {
    query.health = health;
  }
  if (eventSource === "result" || eventSource === "live" || eventSource === "none") {
    query.eventSource = eventSource;
  }
  if (activeOnly === "1" || activeOnly === "true") {
    query.activeOnly = true;
  } else if (activeOnly === "0" || activeOnly === "false") {
    query.activeOnly = false;
  }
  if (typeof limit === "number") {
    query.limit = limit;
  }
  if (cursor) {
    query.cursor = cursor;
  }

  return query;
}

function parseIssueQuery(url: URL): GatewayIssueQuery {
  const query: GatewayIssueQuery = {};
  const principalId = normalize(url.searchParams.get("principalId") ?? undefined);
  const scope = normalize(url.searchParams.get("scope") ?? undefined);
  const severity = normalize(url.searchParams.get("severity") ?? undefined);
  const status = normalize(url.searchParams.get("status") ?? undefined);
  const code = normalize(url.searchParams.get("code") ?? undefined);
  const taskId = normalize(url.searchParams.get("taskId") ?? undefined);
  const runId = normalize(url.searchParams.get("runId") ?? undefined);
  const currentlyDetected = normalize(url.searchParams.get("currentlyDetected") ?? undefined);
  const repaired = normalize(url.searchParams.get("repaired") ?? undefined);
  const repairCoverage = normalize(url.searchParams.get("repairCoverage") ?? undefined);
  const repairCoverageHealth = normalize(url.searchParams.get("repairCoverageHealth") ?? undefined);
  const repairCoverageSource = normalize(url.searchParams.get("repairCoverageSource") ?? undefined);
  const repairCoveragePreserved = normalize(url.searchParams.get("repairCoveragePreserved") ?? undefined);
  const repairCoveragePreservationPolicy = normalize(url.searchParams.get("repairCoveragePreservationPolicy") ?? undefined);
  const repairCoveragePreservationTrigger = normalize(url.searchParams.get("repairCoveragePreservationTrigger") ?? undefined);
  const repairCoveragePreservationFallbackSource = normalize(url.searchParams.get("repairCoveragePreservationFallbackSource") ?? undefined);
  const repairCoveragePreservationSource = normalize(url.searchParams.get("repairCoveragePreservationSource") ?? undefined);
  const activeOnly = normalize(url.searchParams.get("activeOnly") ?? undefined);
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = normalize(url.searchParams.get("cursor") ?? undefined);

  if (principalId) {
    query.principalId = principalId;
  }
  if (scope === "task" || scope === "execution_run") {
    query.scope = scope;
  }
  if (severity === "error" || severity === "warning") {
    query.severity = severity;
  }
  if (status === "open" || status === "acknowledged" || status === "resolved") {
    query.status = status;
  }
  if (code) {
    query.code = code;
  }
  if (taskId) {
    query.taskId = taskId;
  }
  if (runId) {
    query.runId = runId;
  }
  if (currentlyDetected === "1" || currentlyDetected === "true") {
    query.currentlyDetected = true;
  } else if (currentlyDetected === "0" || currentlyDetected === "false") {
    query.currentlyDetected = false;
  }
  if (repaired === "1" || repaired === "true") {
    query.repaired = true;
  } else if (repaired === "0" || repaired === "false") {
    query.repaired = false;
  }
  if (repairCoverage === "durable" || repairCoverage === "backfill_pending" || repairCoverage === "absent") {
    query.repairCoverage = repairCoverage;
  }
  if (
    repairCoverageHealth === "idle"
    || repairCoverageHealth === "healthy"
    || repairCoverageHealth === "degraded"
    || repairCoverageHealth === "critical"
  ) {
    query.repairCoverageHealth = repairCoverageHealth;
  }
  if (
    repairCoverageSource === "issue_observation"
    || repairCoverageSource === "cold_history_artifact"
    || repairCoverageSource === "issue_dossier"
    || repairCoverageSource === "reconcile_ledger"
  ) {
    query.repairCoverageSource = repairCoverageSource;
  }
  if (repairCoveragePreserved === "1" || repairCoveragePreserved === "true") {
    query.repairCoveragePreserved = true;
  } else if (repairCoveragePreserved === "0" || repairCoveragePreserved === "false") {
    query.repairCoveragePreserved = false;
  }
  if (
    repairCoveragePreservationPolicy === "critical_single_source_pending_repair"
    || repairCoveragePreservationPolicy === "degraded_multi_source_pending_repair"
  ) {
    query.repairCoveragePreservationPolicy = repairCoveragePreservationPolicy;
  }
  if (
    repairCoveragePreservationTrigger === "issue_audit_cycle"
    || repairCoveragePreservationTrigger === "source_loss_guard"
  ) {
    query.repairCoveragePreservationTrigger = repairCoveragePreservationTrigger;
  }
  if (
    repairCoveragePreservationFallbackSource === "artifact_id"
    || repairCoveragePreservationFallbackSource === "artifact_payload"
    || repairCoveragePreservationFallbackSource === "artifact_registry"
    || repairCoveragePreservationFallbackSource === "task_metadata_shadow"
  ) {
    query.repairCoveragePreservationFallbackSource = repairCoveragePreservationFallbackSource;
  }
  if (
    repairCoveragePreservationSource === "issue_observation"
    || repairCoveragePreservationSource === "cold_history_artifact"
    || repairCoveragePreservationSource === "issue_dossier"
    || repairCoveragePreservationSource === "reconcile_ledger"
  ) {
    query.repairCoveragePreservationSource = repairCoveragePreservationSource;
  }
  if (activeOnly === "1" || activeOnly === "true") {
    query.activeOnly = true;
  } else if (activeOnly === "0" || activeOnly === "false") {
    query.activeOnly = false;
  }
  if (typeof limit === "number") {
    query.limit = limit;
  }
  if (cursor) {
    query.cursor = cursor;
  }

  return query;
}

function parseIssueTriageInput(body: unknown): GatewayIssueTriageInput {
  if (!isObject(body)) {
    throw new Error("Issue triage request body must be a JSON object");
  }

  const status = asString(body.status);
  if (status !== "open" && status !== "acknowledged" && status !== "resolved") {
    throw new Error("status must be one of open, acknowledged, or resolved");
  }

  const input: GatewayIssueTriageInput = {
    status
  };
  const note = asString(body.note)?.trim();
  if (note) {
    if (note.length > 1000) {
      throw new Error("note must be 1000 characters or fewer");
    }
    input.note = note;
  }

  return input;
}

function parseIssueAuditTrailQuery(url: URL): GatewayIssueAuditTrailQuery {
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = normalize(url.searchParams.get("cursor") ?? undefined);
  return {
    ...(typeof limit === "number" ? { limit } : {}),
    ...(cursor ? { cursor } : {})
  };
}

function parseIssueAuditColdHistoryIntegrityQuery(url: URL): GatewayIssueAuditColdHistoryIntegrityQuery {
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = normalize(url.searchParams.get("cursor") ?? undefined);
  const requestedKind = asString(url.searchParams.get("kind"));
  const requestedReason = asString(url.searchParams.get("reason"));
  const taskId = normalize(url.searchParams.get("taskId") ?? undefined);
  if (requestedKind && requestedKind !== "issue" && requestedKind !== "artifact") {
    throw new Error("kind must be one of issue or artifact");
  }
  if (requestedReason && requestedReason !== "missing_artifact" && requestedReason !== "mismatched_artifact" && requestedReason !== "orphan_artifact") {
    throw new Error("reason must be one of missing_artifact, mismatched_artifact, or orphan_artifact");
  }
  const kind = requestedKind === "issue" || requestedKind === "artifact"
    ? requestedKind
    : undefined;
  const reason = requestedReason === "missing_artifact" || requestedReason === "mismatched_artifact" || requestedReason === "orphan_artifact"
    ? requestedReason
    : undefined;

  return {
    ...(typeof limit === "number" ? { limit } : {}),
    ...(cursor ? { cursor } : {}),
    ...(kind ? { kind } : {}),
    ...(reason ? { reason } : {}),
    ...(taskId ? { taskId } : {})
  };
}

function parseIssueAuditRunInput(body: unknown): GatewayIssueAuditRunInput {
  if (!isObject(body)) {
    return {};
  }

  const requestedScope = asString(body.scope);
  if (requestedScope && requestedScope !== "all" && requestedScope !== "task") {
    throw new Error("scope must be one of all or task");
  }

  const taskId = asString(body.taskId);
  const reason = asString(body.reason)?.trim();
  if (reason && reason.length > 500) {
    throw new Error("reason must be 500 characters or fewer");
  }

  const scope = requestedScope === "task" || taskId
    ? "task"
    : requestedScope === "all"
      ? "all"
      : undefined;
  if (scope === "task" && !taskId) {
    throw new Error("taskId is required when scope=task");
  }

  return {
    ...(scope ? { scope } : {}),
    ...(taskId ? { taskId } : {}),
    ...(reason ? { reason } : {})
  };
}

function parseIssueAuditColdHistoryReconcileInput(body: unknown): GatewayIssueAuditColdHistoryReconcileInput {
  if (!isObject(body)) {
    return {
      dryRun: false
    };
  }

  const taskId = asString(body.taskId);
  const dryRun = typeof body.dryRun === "boolean" ? body.dryRun : false;
  return {
    ...(taskId ? { taskId } : {}),
    dryRun
  };
}

function parseIssueAuditColdHistoryReconcileQuery(url: URL): GatewayIssueAuditColdHistoryReconcileQuery {
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = normalize(url.searchParams.get("cursor") ?? undefined);
  const taskId = normalize(url.searchParams.get("taskId") ?? undefined);
  const issueId = normalize(url.searchParams.get("issueId") ?? undefined);
  const requestedDryRun = normalize(url.searchParams.get("dryRun") ?? undefined);
  let dryRun: boolean | undefined;
  if (requestedDryRun !== undefined) {
    if (requestedDryRun === "1" || requestedDryRun === "true") {
      dryRun = true;
    } else if (requestedDryRun === "0" || requestedDryRun === "false") {
      dryRun = false;
    } else {
      throw new Error("dryRun must be true or false");
    }
  }

  return {
    ...(typeof limit === "number" ? { limit } : {}),
    ...(cursor ? { cursor } : {}),
    ...(taskId ? { taskId } : {}),
    ...(issueId ? { issueId } : {}),
    ...(typeof dryRun === "boolean" ? { dryRun } : {})
  };
}

function parseIssueAuditColdHistoryReconcileMutationQuery(url: URL): GatewayIssueAuditColdHistoryReconcileMutationQuery {
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = normalize(url.searchParams.get("cursor") ?? undefined);
  const taskId = normalize(url.searchParams.get("taskId") ?? undefined);
  const issueId = normalize(url.searchParams.get("issueId") ?? undefined);
  const requestedDryRun = normalize(url.searchParams.get("dryRun") ?? undefined);
  const requestedKind = normalize(url.searchParams.get("kind") ?? undefined);
  const requestedReason = normalize(url.searchParams.get("reason") ?? undefined);
  let dryRun: boolean | undefined;
  if (requestedDryRun !== undefined) {
    if (requestedDryRun === "1" || requestedDryRun === "true") {
      dryRun = true;
    } else if (requestedDryRun === "0" || requestedDryRun === "false") {
      dryRun = false;
    } else {
      throw new Error("dryRun must be true or false");
    }
  }
  if (requestedKind && requestedKind !== "rebuild_issue_artifact" && requestedKind !== "delete_orphan_artifact") {
    throw new Error("kind must be one of rebuild_issue_artifact or delete_orphan_artifact");
  }
  if (requestedReason && requestedReason !== "missing_artifact" && requestedReason !== "mismatched_artifact" && requestedReason !== "orphan_artifact") {
    throw new Error("reason must be one of missing_artifact, mismatched_artifact, or orphan_artifact");
  }

  const kind = requestedKind === "rebuild_issue_artifact" || requestedKind === "delete_orphan_artifact"
    ? requestedKind
    : undefined;
  const reason = requestedReason === "missing_artifact" || requestedReason === "mismatched_artifact" || requestedReason === "orphan_artifact"
    ? requestedReason
    : undefined;

  return {
    ...(typeof limit === "number" ? { limit } : {}),
    ...(cursor ? { cursor } : {}),
    ...(taskId ? { taskId } : {}),
    ...(issueId ? { issueId } : {}),
    ...(typeof dryRun === "boolean" ? { dryRun } : {}),
    ...(kind ? { kind } : {}),
    ...(reason ? { reason } : {})
  };
}

function parseArtifactListQuery(url: URL): GatewayArtifactListQuery {
  const query: GatewayArtifactListQuery = {};

  const taskId = normalize(url.searchParams.get("taskId") ?? undefined);
  const sessionId = normalize(url.searchParams.get("sessionId") ?? undefined);
  const workspaceId = normalize(url.searchParams.get("workspaceId") ?? undefined);
  const kind = normalize(url.searchParams.get("kind") ?? undefined);
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = normalize(url.searchParams.get("cursor") ?? undefined);

  if (taskId) {
    query.taskId = taskId;
  }
  if (sessionId) {
    query.sessionId = sessionId;
  }
  if (workspaceId) {
    query.workspaceId = workspaceId;
  }
  if (kind === "patch" || kind === "file" || kind === "report" || kind === "summary" || kind === "log" || kind === "attachment" || kind === "structured_output") {
    query.kind = kind;
  }
  if (typeof limit === "number") {
    query.limit = limit;
  }
  if (cursor) {
    query.cursor = cursor;
  }

  return query;
}

function parseLearningListQuery(url: URL): GatewayLearningListQuery {
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = normalize(url.searchParams.get("cursor") ?? undefined);
  const approvalStatus = normalize(url.searchParams.get("approvalStatus") ?? undefined);

  const query: GatewayLearningListQuery = {
    ...(normalize(url.searchParams.get("workspaceId") ?? undefined)
      ? { workspaceId: normalize(url.searchParams.get("workspaceId") ?? undefined)! }
      : {}),
    ...(normalize(url.searchParams.get("sessionId") ?? undefined)
      ? { sessionId: normalize(url.searchParams.get("sessionId") ?? undefined)! }
      : {}),
    ...(normalize(url.searchParams.get("taskId") ?? undefined)
      ? { taskId: normalize(url.searchParams.get("taskId") ?? undefined)! }
      : {}),
    ...(normalize(url.searchParams.get("principalId") ?? undefined)
      ? { principalId: normalize(url.searchParams.get("principalId") ?? undefined)! }
      : {}),
    ...(normalize(url.searchParams.get("kind") ?? undefined)
      ? { kind: normalize(url.searchParams.get("kind") ?? undefined)! }
      : {}),
    ...(normalize(url.searchParams.get("status") ?? undefined)
      ? { status: normalize(url.searchParams.get("status") ?? undefined)! }
      : {})
  };

  if (
    approvalStatus === "pending"
    || approvalStatus === "approved"
    || approvalStatus === "rejected"
    || approvalStatus === "not_required"
    || approvalStatus === "unknown"
  ) {
    query.approvalStatus = approvalStatus;
  } else if (approvalStatus) {
    throw new Error("approvalStatus must be one of pending, approved, rejected, not_required, or unknown");
  }
  if (typeof limit === "number") {
    query.limit = limit;
  }
  if (cursor) {
    query.cursor = cursor;
  }

  return query;
}

function parseLearningTransitionInput(body: unknown): GatewayLearningTransitionInput {
  if (typeof body !== "object" || body === null) {
    throw new Error("Learning transition payload must be an object");
  }

  const source = body as {
    action?: unknown;
    note?: unknown;
  };
  const action = normalize(typeof source.action === "string" ? source.action : undefined);
  const note = normalize(typeof source.note === "string" ? source.note : undefined);

  if (
    action !== "request_approval" &&
    action !== "approve" &&
    action !== "reject" &&
    action !== "apply" &&
    action !== "archive" &&
    action !== "mark_helpful" &&
    action !== "mark_needs_review"
  ) {
    throw new Error("Learning action must be one of request_approval, approve, reject, apply, archive, mark_helpful, or mark_needs_review");
  }

  return {
    action,
    ...(note ? { note } : {})
  };
}

function parseLearningBatchTransitionInput(body: unknown): GatewayLearningBatchTransitionInput {
  if (typeof body !== "object" || body === null) {
    throw new Error("Learning batch transition payload must be an object");
  }

  const source = body as {
    ids?: unknown;
    action?: unknown;
    note?: unknown;
  };
  if (!Array.isArray(source.ids) || source.ids.length === 0) {
    throw new Error("ids must be a non-empty array");
  }

  return {
    ids: source.ids
      .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
      .map((entry) => entry.trim()),
    ...parseLearningTransitionInput({
      action: source.action,
      note: source.note
    })
  };
}

function filterTasksByPrincipalId(tasks: TaskState[], principalId: string | undefined): TaskState[] {
  if (!principalId) {
    return tasks;
  }

  return tasks.filter((task) => readGatewayTaskRequestAuditContext(task)?.principal.id === principalId);
}

async function ensureGatewaySessionAuditContext(
  env: GatewayEnvironment,
  request: TaskRequest,
  authContext: ReturnType<typeof buildGatewayRequestAuditContext>
): Promise<void> {
  const existingSession = await env.sessionStore.get(request.sessionId);
  const now = env.clock.now();
  const session: SessionContext = existingSession ?? {
    id: request.sessionId,
    threadId: request.threadId ?? env.ids.next("thread"),
    source: toSessionSource(request),
    memoryScopeOrder: request.memoryScopeHints ?? ["task", "session", "workspace", "user"],
    approvalMode: request.constraints?.approvalMode ?? "inherit",
    createdAt: now,
    updatedAt: now
  };

  if (request.workspace?.workspaceId) {
    session.workspaceId = request.workspace.workspaceId;
  }
  if (request.requester.userId) {
    session.userId = request.requester.userId;
  }
  if (request.requester.channelId) {
    session.channelId = request.requester.channelId;
  }
  if (request.workspace?.rootDir) {
    session.rootDir = request.workspace.rootDir;
  }
  if (request.workspace?.cwd) {
    session.cwd = request.workspace.cwd;
  }

  session.metadata = createGatewaySessionAuditMetadata(session.metadata, authContext);
  session.updatedAt = now;
  await env.sessionStore.upsert(session);
}

async function buildAdminOverviewPayload(
  requestId: string,
  env: GatewayEnvironment,
  taskController: GatewayTaskControlPlane,
  taskEventHub: GatewayTaskEventHub,
  authConfig: GatewayResolvedAuthConfig
): Promise<GatewayAdminOverviewResponse> {
  const sessions = filterGatewayExternalSessions(await env.sessionStore.listSessions());
  const tasks = await env.sessionStore.listTasks();
  const artifacts = await env.artifactStore.list();
  const control = await taskController.inspect();
  const authSummary = summarizeGatewayAuthConfig(authConfig);
  const execution = await listGatewayExecutionRuns(env);
  const activeExecutionRuns = selectActiveGatewayExecutionRuns(execution.runs);
  const operations = await buildGatewayOperationsSummary({
    env,
    effectiveConfig: resolveGatewayServerConfig(getRuntimeEnv()),
    control
  });
  const issues = await listGatewayIssues(env, taskEventHub, {
    limit: 20
  }, {
    visibility: {
      scope: "all",
      admin: true
    }
  });
  const learning = await listGatewayLearningRecords(
    env,
    {},
    {
      visibility: {
        scope: "all",
        admin: true
      },
      admin: true
    }
  );

  const principalActivity = new Map<string, GatewayAdminOverviewResponse["principals"][number]>();
  let unattributedTaskCount = 0;

  const sortedTasks = [...tasks].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  for (const task of sortedTasks) {
    const requestAudit = readGatewayTaskRequestAuditContext(task);
    if (!requestAudit) {
      unattributedTaskCount += 1;
      continue;
    }

    const existing = principalActivity.get(requestAudit.principal.id);
    const activity = existing ?? {
      principal: requestAudit.principal,
      taskCount: 0,
      sessionCount: 0,
      activeTaskCount: 0,
      asyncTaskCount: 0,
      queuedCount: 0,
      runningCount: 0,
      completedCount: 0,
      failedCount: 0,
      cancelledCount: 0,
      workspaceIds: [],
      sessionIds: [],
      recentTaskIds: []
    };

    activity.taskCount += 1;
    if (!isTerminalTaskStatus(task.status)) {
      activity.activeTaskCount += 1;
    }
    if (isAsyncManagedTask(task)) {
      activity.asyncTaskCount += 1;
    }

    switch (task.status) {
      case "queued":
        activity.queuedCount += 1;
        break;
      case "running":
      case "routing":
      case "planning":
      case "waiting_approval":
      case "blocked":
        activity.runningCount += 1;
        break;
      case "completed":
        activity.completedCount += 1;
        break;
      case "failed":
        activity.failedCount += 1;
        break;
      case "cancelled":
        activity.cancelledCount += 1;
        break;
    }

    if (!activity.latestTaskAt || task.updatedAt > activity.latestTaskAt) {
      activity.latestTaskAt = task.updatedAt;
    }

    if (!activity.sessionIds.includes(task.sessionId)) {
      activity.sessionIds = [...activity.sessionIds, task.sessionId];
      activity.sessionCount = activity.sessionIds.length;
    }
    if (task.workspaceId && !activity.workspaceIds.includes(task.workspaceId)) {
      activity.workspaceIds = [...activity.workspaceIds, task.workspaceId];
    }
    if (!activity.recentTaskIds.includes(task.id) && activity.recentTaskIds.length < 5) {
      activity.recentTaskIds = [...activity.recentTaskIds, task.id];
    }

    principalActivity.set(requestAudit.principal.id, activity);
  }

  return {
    requestId,
    auth: authSummary,
    memory: env.memoryRuntime.inspect(),
    runtime: summarizeGatewayRuntime(getRuntimeEnv()),
    operations,
    learning: learning.summary,
    orchestration: summarizeGatewayOrchestrationFleet(sortedTasks),
    summary: {
      sessionCount: sessions.length,
      taskCount: tasks.length,
      activeTaskCount: tasks.filter((task) => !isTerminalTaskStatus(task.status)).length,
      asyncTaskCount: tasks.filter((task) => isAsyncManagedTask(task)).length,
      artifactCount: artifacts.length,
      unattributedTaskCount
    },
    control: control.summary,
    eventStreams: taskEventHub.inspect(),
    execution: execution.summary,
    activeExecutionRuns,
    issues: issues.summary,
    issueAudit: (await resolveGatewayIssueAuditSnapshot(env, env.issueAuditor.inspect(), {
      scope: "all",
      admin: true
    })).summary,
    principals: [...principalActivity.values()].sort((left, right) => {
      if (right.taskCount !== left.taskCount) {
        return right.taskCount - left.taskCount;
      }

      return (right.latestTaskAt ?? "").localeCompare(left.latestTaskAt ?? "");
    }),
    recentExecutionRuns: execution.runs.slice(0, 10),
    recentIssues: issues.issues.slice(0, 10),
    recentLearnings: learning.items.slice(0, 10),
    recentTasks: sortedTasks.slice(0, 10).map((task) => {
      const requestAudit = readGatewayTaskRequestAuditContext(task);
      const orchestration = readGatewayTaskOrchestrationSummary(task);
      return {
        taskId: task.id,
        title: task.title,
        sessionId: task.sessionId,
        ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
        taskType: task.taskType,
        status: task.status,
        async: isAsyncManagedTask(task),
        ...(typeof orchestration?.mode === "string" ? { orchestrationMode: orchestration.mode } : {}),
        ...(typeof orchestration?.executionMode === "string" ? { orchestrationExecutionMode: orchestration.executionMode } : {}),
        ...(typeof orchestration?.plannerUsed === "string" ? { orchestrationPlannerUsed: orchestration.plannerUsed } : {}),
        ...(typeof orchestration?.sandboxDecision === "string" ? { orchestrationSandboxDecision: orchestration.sandboxDecision } : {}),
        ...(typeof orchestration?.subagentRequestCount === "number"
          ? { orchestrationSubagentRequestCount: orchestration.subagentRequestCount }
          : {}),
        ...(typeof orchestration?.memoryUsed === "boolean" ? { orchestrationMemoryUsed: orchestration.memoryUsed } : {}),
        ...(typeof orchestration?.recallSignalCount === "number"
          ? { orchestrationRecallSignalCount: orchestration.recallSignalCount }
          : {}),
        ...(typeof orchestration?.summary === "string" ? { orchestrationSummary: orchestration.summary } : {}),
        ...(requestAudit?.principal.id ? { principalId: requestAudit.principal.id } : {}),
        ...(requestAudit?.principal.displayName
          ? { principalDisplayName: requestAudit.principal.displayName }
          : {}),
        createdAt: task.createdAt,
        updatedAt: task.updatedAt
      };
    })
  };
}

async function buildStatePayload(
  env: GatewayEnvironment,
  taskController: GatewayTaskControlPlane,
  taskEventHub: GatewayTaskEventHub,
  authConfig: GatewayResolvedAuthConfig,
  authContext: GatewayRequestAuthContext,
  sample?: GatewayDiagnosticSampleResult
) : Promise<GatewayDiagnosticStateResponse> {
  const sessions = filterGatewayExternalSessions(await env.sessionStore.listSessions());
  const tasks = await env.sessionStore.listTasks();
  const bindings = await env.sessionStore.listBindings();
  const artifacts = await env.artifactStore.list();
  const timeline = await env.sessionStore.listTimeline();
  const access = buildGatewayResourceAccessIndex(authContext, sessions, tasks);
  const visibleSessions = filterSessionsForAccess(sessions, access);
  const visibleTasks = tasks.filter((task) => access.admin || access.taskIds.has(task.id));
  const visibleArtifacts = filterArtifactsForAccess(artifacts, access);
  const visibleTimeline = filterTimelineForAccess(timeline, access);
  const visibleBindings = bindings.filter((binding) =>
    access.admin || access.taskIds.has(binding.taskId) || access.sessionIds.has(binding.sessionId)
  );
  const taskControl = await buildFilteredTaskControlSnapshot(
    env,
    await taskController.inspect(),
    tasks,
    access,
    taskEventHub
  );
  const execution = await listGatewayExecutionRuns(
    env,
    {},
    {
      canAccessTask: (task) => access.admin || access.taskIds.has(task.id)
    }
  );
  const issues = await listGatewayIssues(env, taskEventHub, {}, {
    visibility: access.visibility,
    canAccessTask: (task) => access.admin || access.taskIds.has(task.id)
  });
  const learning = await listGatewayLearningRecords(
    env,
    {},
    {
      visibility: access.visibility,
      admin: access.admin,
      principalId: access.visibility.principalId,
      taskIds: access.taskIds,
      sessionIds: access.sessionIds,
      workspaceIds: access.workspaceIds
    }
  );
  const workspaceIds = [...new Set(
    visibleSessions
      .map((session) => session.workspaceId)
      .filter((workspaceId): workspaceId is string => typeof workspaceId === "string")
  )];
  for (const task of visibleTasks) {
    if (task.workspaceId && !workspaceIds.includes(task.workspaceId)) {
      workspaceIds.push(task.workspaceId);
    }
  }

  const operations = await buildGatewayOperationsSummary({
    env,
    effectiveConfig: resolveGatewayServerConfig(getRuntimeEnv()),
    control: taskControl
  });

  return {
    workspaceIds,
    sessions: visibleSessions.map((session) => ({
      id: session.id,
      ...(session.workspaceId ? { workspaceId: session.workspaceId } : {}),
      ...(session.activeTaskId ? { activeTaskId: session.activeTaskId } : {}),
      source: session.source
    })),
    taskCount: visibleTasks.length,
    artifactCount: visibleArtifacts.length,
    timelineEventCount: visibleTimeline.length,
    bindingCount: visibleBindings.length,
    memory: env.memoryRuntime.inspect(),
    runtime: summarizeGatewayRuntime(getRuntimeEnv()),
    operations,
    taskControl: taskControl.summary,
    taskEventStreams: taskControl.eventStreams ?? taskEventHub.inspect(access.taskIds),
    auth: createSafeAuthStateSummary(authConfig),
    visibility: access.visibility,
    execution: execution.summary,
    activeExecutionRuns: selectActiveGatewayExecutionRuns(execution.runs),
    issues: issues.summary,
    learning: learning.summary,
    issueAudit: await buildFilteredIssueAuditSummary(env, taskEventHub, access),
    ...(access.admin && sample ? { sample } : {})
  };
}

export async function startGatewayDiagnosticServer(
  options: GatewayDiagnosticServerOptions = {}
): Promise<GatewayDiagnosticServerHandle> {
  const config = resolveGatewayServerConfig();
  const authConfigInput: GatewayAuthConfigInput = {
    headerName: options.auth?.headerName ?? config.auth.headerName,
    enabled: options.auth?.enabled ?? config.auth.enabled,
    ...(options.auth?.principals ?? config.auth.principals
      ? { principals: options.auth?.principals ?? config.auth.principals }
      : {}),
    ...(options.auth?.apiKey ?? config.auth.apiKey
      ? { apiKey: options.auth?.apiKey ?? config.auth.apiKey }
      : {})
  };
  const effectiveConfig = {
    ...config,
    ...(typeof options.port === "number" ? { port: options.port } : {}),
    ...(typeof options.bootstrapSample === "boolean" ? { bootstrapSample: options.bootstrapSample } : {}),
    auth: authConfigInput
  };
  const resolvedAuthConfig = resolveGatewayAuthConfig(authConfigInput);
  const env = await createGatewayEnvironment();
  const taskEventHub = new GatewayTaskEventHub(env);
  const taskController = new GatewayTaskControlPlane(env, {
    concurrency: effectiveConfig.taskControl.concurrency,
    eventHub: taskEventHub
  });
  const cronStore = createJsonCronStore(
    effectiveConfig.cron.storeFile ?? path.join(env.workspaceRoot, ".engram-platform-state", "cron-jobs.json")
  );
  const cronContext = {
    create(params: {
      cron: string;
      instruction: string;
      taskType?: string;
      enabled?: boolean;
    }) {
      const normalizedTaskType = normalizeTaskTypeHint(params.taskType);
      const nextRunAt = computeNextRunAt(params.cron, new Date());
      if (!nextRunAt) {
        throw new Error(`Invalid cron expression: ${params.cron}`);
      }
      return cronStore.create({
        cron: params.cron,
        instruction: params.instruction,
        ...(normalizedTaskType ? { taskType: normalizedTaskType } : {}),
        enabled: params.enabled ?? true,
        nextRunAt
      });
    },
    list() {
      return cronStore.list();
    },
    delete(id: string) {
      return cronStore.delete(id);
    }
  };
  if (effectiveConfig.learningGovernance.sweepEnabled) {
    const existingSweepJob = cronStore.list().find((job) =>
      job.taskType === "memory_maintenance"
      && job.instruction === PLATFORM_LEARNING_GOVERNANCE_SWEEP_INSTRUCTION
    );
    const nextRunAt = computeNextRunAt(
      effectiveConfig.learningGovernance.sweepCron,
      new Date()
    );
    if (existingSweepJob) {
      cronStore.update(existingSweepJob.id, {
        enabled: true,
        cron: effectiveConfig.learningGovernance.sweepCron,
        instruction: PLATFORM_LEARNING_GOVERNANCE_SWEEP_INSTRUCTION,
        taskType: "memory_maintenance",
        ...(nextRunAt ? { nextRunAt } : {})
      });
    } else if (nextRunAt) {
      cronStore.create({
        cron: effectiveConfig.learningGovernance.sweepCron,
        instruction: PLATFORM_LEARNING_GOVERNANCE_SWEEP_INSTRUCTION,
        taskType: "memory_maintenance",
        enabled: true,
        nextRunAt
      });
    }
  }
  env.services.toolContextResolver = extendGatewayToolContextResolver(
    env.services.toolContextResolver,
    ({ task, session, workspace }) => ({
      delegate: {
        async submitTask(instruction: string, taskType?: string) {
          const request = buildOperationalTaskRequest({
            env,
            instruction,
            requester: {
              source: "subagent",
              agentId: task.id,
              ...(task.request.requester.userId ? { userId: task.request.requester.userId } : {}),
              ...(task.request.requester.channelId ? { channelId: task.request.requester.channelId } : {})
            },
            ...(normalizeTaskTypeHint(taskType) ? { taskTypeHint: normalizeTaskTypeHint(taskType) } : {}),
            title: `Delegated task for ${task.title}`,
            ...(task.request.objective ? { objective: task.request.objective } : {}),
            sessionId: session.id,
            threadId: session.threadId,
            parentTaskId: task.id,
            workspace: {
              ...(workspace.workspaceId ? { workspaceId: workspace.workspaceId } : {}),
              ...(workspace.rootDir ? { rootDir: workspace.rootDir } : {}),
              ...(workspace.cwd ? { cwd: workspace.cwd } : {})
            },
            priority: task.priority,
            ...(task.request.constraints ? { constraints: task.request.constraints } : {}),
            ...(task.request.memoryScopeHints ? { memoryScopeHints: task.request.memoryScopeHints } : {})
          });
          const accepted = await taskController.submitTask(request);
          return { taskId: accepted.task.id };
        }
      },
      cron: cronContext
    })
  );
  const cronScheduler = effectiveConfig.cron.enabled
    ? createCronScheduler({
        store: cronStore,
        intervalMs: effectiveConfig.cron.intervalMs,
        onFire: async (job) => {
          const isLearningGovernanceSweep =
            job.taskType === "memory_maintenance"
            && job.instruction === PLATFORM_LEARNING_GOVERNANCE_SWEEP_INSTRUCTION;
          const request = buildOperationalTaskRequest({
            env,
            instruction: isLearningGovernanceSweep
              ? PLATFORM_LEARNING_GOVERNANCE_SWEEP_INSTRUCTION
              : job.instruction,
            requester: {
              source: "automation",
              userId: "gateway-cron",
              channelId: "cron"
            },
            ...(normalizeTaskTypeHint(job.taskType) ? { taskTypeHint: normalizeTaskTypeHint(job.taskType) } : {}),
            title: isLearningGovernanceSweep
              ? "Learning governance sweep"
              : `Cron job ${job.id}`,
            objective: isLearningGovernanceSweep
              ? PLATFORM_LEARNING_GOVERNANCE_SWEEP_CRON_DESCRIPTION
              : `Scheduled execution for cron job ${job.id}`,
            sessionId: `session_cron_${job.id}`,
            threadId: `thread_cron_${job.id}`,
            workspace: {
              workspaceId: "workspace_main",
              rootDir: env.workspaceRoot,
              cwd: env.workspaceRoot
            },
            metadata: {
              gatewayCron: {
                jobId: job.id,
                cron: job.cron
              },
              ...(isLearningGovernanceSweep
                ? {
                    [PLATFORM_LEARNING_GOVERNANCE_SWEEP_METADATA_KEY]: true
                  }
                : {})
            },
            constraints: {
              approvalMode: "on_request",
              sandboxProfile: "workspace-write"
            },
            memoryScopeHints: ["task", "session", "workspace", "user"]
          });
          await taskController.submitTask(request);
        }
      })
    : undefined;
  const rateLimiter = typeof effectiveConfig.rateLimit.globalRpm === "number"
    ? createGatewayRateLimiter(effectiveConfig.rateLimit.globalRpm)
    : undefined;
  const userRateLimitRpm = effectiveConfig.rateLimit.perPrincipalRpm;
  const userRateLimiters = new Map<string, ReturnType<typeof createGatewayRateLimiter>>();
  await taskController.initialize();
  cronScheduler?.start();
  env.issueAuditor.start();
  const inspector = createPlatformInspector(env.services);
  const sample = effectiveConfig.bootstrapSample ? await populateGatewayDiagnosticSample(env) : undefined;

  const server = createServer(async (request: any, response: any) => {
    const requestId = env.ids.next("req");
    const requestLog = createRequestLogger(requestId);
    const requestMethod = request.method ?? "GET";
    let requestPath = request.url ?? "";
    let taskId: string | undefined;

    requestLog.info(
      {
        method: requestMethod,
        url: request.url ?? ""
      },
      "http.request.received"
    );
    response.once("finish", () => {
      requestLog.info(
        {
          method: requestMethod,
          path: requestPath,
          statusCode: response.statusCode
        },
        "http.request.completed"
      );
    });

    try {
      if (!request.url) {
        badRequest(response, requestId, "Missing request URL");
        return;
      }

      const url = new URL(request.url, "http://127.0.0.1");
      requestPath = url.pathname;
      const segments = routeSegments(url);
      const method = requestMethod;

      if (url.pathname === "/health") {
        writeJson(response, requestId, 200, {
          requestId,
          status: "healthy",
          service: "engram-gateway-diagnostics"
        });
        return;
      }

      if (url.pathname === "/ready") {
        const operations = await buildGatewayOperationsSummary({
          env,
          effectiveConfig,
          control: await taskController.inspect()
        });
        writeJson(response, requestId, operations.readiness.status === "ready" ? 200 : 503, {
          requestId,
          status: operations.readiness.status,
          service: "engram-gateway-diagnostics",
          readiness: operations.readiness
        });
        return;
      }

      const authenticated = authenticateGatewayRequest(
        resolvedAuthConfig,
        readHeader(request, resolvedAuthConfig.headerName)
      );
      if (!authenticated) {
        unauthorized(response, requestId);
        return;
      }

      const remoteAddress = readRemoteAddress(request);
      const userAgent = readHeader(request, "user-agent");
      const requestAudit = buildGatewayRequestAuditContext(authenticated, {
        requestId,
        receivedAt: env.clock.now(),
        ...(remoteAddress ? { remoteAddress } : {}),
        ...(userAgent ? { userAgent } : {})
      });

      const requirePermission = (permission: GatewayPermission): boolean => {
        if (hasGatewayPermission(authenticated, permission)) {
          return true;
        }

        forbidden(
          response,
          requestId,
          `Principal ${authenticated.principal.id} is not allowed to perform ${permission}`
        );
        return false;
      };

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "auth" && segments[2] === "me") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        writeJson(response, requestId, 200, createGatewayAuthSelfResponse(requestId, resolvedAuthConfig, authenticated));
        return;
      }

      if (
        segments.length === 4 &&
        segments[0] === "api" &&
        segments[1] === "channels" &&
        segments[2] === "hermes" &&
        segments[3] === "inbound"
      ) {
        if (method !== "POST") {
          methodNotAllowed(response, requestId, ["POST"], method);
          return;
        }
        if (!requirePermission("task.submit")) {
          return;
        }
        if (!env.hermesChannelAdapter) {
          const errorResponse = createGatewayErrorResponse(
            "not_configured",
            "Hermes not enabled",
            503,
            requestId
          );
          writeJson(response, requestId, errorResponse.status, errorResponse.body);
          return;
        }

        const accepted = await handleHermesInboundMessage(env, await readJsonBody(request));
        writeJson(response, requestId, 202, accepted);
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "sessions") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("session.read")) {
          return;
        }

        try {
          const query = parseSessionListQuery(url);
          const sessions = filterGatewayExternalSessions(await env.sessionStore.listSessions({
            ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
            ...(query.userId ? { userId: query.userId } : {}),
            ...(query.channelId ? { channelId: query.channelId } : {}),
            ...(query.source ? { source: query.source } : {})
          }));
          const tasks = await env.sessionStore.listTasks();
          const access = buildGatewayResourceAccessIndex(authenticated, sessions, tasks);
          const visibleSessions = filterSessionsForAccess(sessions, access);
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              access.visibility,
              query,
              visibleSessions,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor
              })
            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "tasks") {
        if (method === "POST") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("task.read")) {
          return;
        }

        try {
          const query = parseTaskListQuery(url);
          if (!ensurePrincipalQueryAccess(response, requestId, authenticated, query.principalId)) {
            return;
          }
          const tasks = filterTasksByPrincipalId(
            filterTasksForAccess(authenticated, await env.sessionStore.listTasks({
              ...(query.sessionId ? { sessionId: query.sessionId } : {}),
              ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
              ...(query.threadId ? { threadId: query.threadId } : {}),
              ...(query.parentTaskId ? { parentTaskId: query.parentTaskId } : {}),
              ...(query.taskType ? { taskType: query.taskType } : {}),
              ...(query.status ? { status: query.status } : {})
            })),
            query.principalId
          );
          const access = buildGatewayResourceAccessIndex(authenticated, await env.sessionStore.listSessions(), tasks);
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              access.visibility,
              query,
              tasks,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor
              })
            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "artifacts") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("artifact.read")) {
          return;
        }

        try {
          const query = parseArtifactListQuery(url);
          const access = buildGatewayResourceAccessIndex(
            authenticated,
            await env.sessionStore.listSessions(),
            await env.sessionStore.listTasks()
          );
          const artifacts = filterArtifactsForAccess(
            await env.artifactStore.list({
              ...(query.taskId ? { taskId: query.taskId } : {}),
              ...(query.sessionId ? { sessionId: query.sessionId } : {}),
              ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
              ...(query.kind ? { kind: query.kind as Artifact["kind"] } : {})
            }),
            access
          );
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              access.visibility,
              query,
              artifacts,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor
              })
            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "artifacts") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("artifact.read")) {
          return;
        }

        const artifact = await env.artifactStore.get(decodeURIComponent(segments[3]!));
        if (!artifact) {
          notFound(response, requestId, `Artifact ${segments[3]} not found`);
          return;
        }
        const access = buildGatewayResourceAccessIndex(
          authenticated,
          await env.sessionStore.listSessions(),
          await env.sessionStore.listTasks()
        );
        if (!canAccessArtifactForPrincipal(artifact, access)) {
          forbidden(
            response,
            requestId,
            `Principal ${authenticated.principal.id} is not allowed to inspect artifact ${segments[3]}`
          );
          return;
        }

        writeJson(response, requestId, 200, {
          visibility: access.visibility,
          artifact
        });
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "execution-runs") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("task.read")) {
          return;
        }

        try {
          const query = parseExecutionRunQuery(url);
          if (!ensurePrincipalQueryAccess(response, requestId, authenticated, query.principalId)) {
            return;
          }
          const access = buildGatewayResourceAccessIndex(
            authenticated,
            await env.sessionStore.listSessions(),
            await env.sessionStore.listTasks()
          );
          const fullQuery: GatewayExecutionRunQuery = {
            ...(query.taskId ? { taskId: query.taskId } : {}),
            ...(query.sessionId ? { sessionId: query.sessionId } : {}),
            ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
            ...(query.principalId ? { principalId: query.principalId } : {}),
            ...(query.status ? { status: query.status } : {}),
            ...(query.target ? { target: query.target } : {}),
            ...(query.health ? { health: query.health } : {}),
            ...(query.eventSource ? { eventSource: query.eventSource } : {}),
            ...(typeof query.activeOnly === "boolean" ? { activeOnly: query.activeOnly } : {})
          };
          const payload = await listGatewayExecutionRuns(env, fullQuery, {
            canAccessTask: (task) => access.admin || access.taskIds.has(task.id)
          });
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              access.visibility,
              query,
              payload.runs,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor,
                summary: payload.summary
              })
            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issues") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueQuery(url);
          if (!ensurePrincipalQueryAccess(response, requestId, authenticated, query.principalId)) {
            return;
          }
          const fullQuery: GatewayIssueQuery = {
            ...(query.principalId ? { principalId: query.principalId } : {}),
            ...(query.scope ? { scope: query.scope } : {}),
            ...(query.severity ? { severity: query.severity } : {}),
            ...(query.status ? { status: query.status } : {}),
            ...(query.code ? { code: query.code } : {}),
            ...(query.taskId ? { taskId: query.taskId } : {}),
            ...(query.runId ? { runId: query.runId } : {}),
            ...(typeof query.currentlyDetected === "boolean" ? { currentlyDetected: query.currentlyDetected } : {}),
            ...(typeof query.repaired === "boolean" ? { repaired: query.repaired } : {}),
            ...(query.repairCoverage ? { repairCoverage: query.repairCoverage } : {}),
            ...(query.repairCoverageHealth ? { repairCoverageHealth: query.repairCoverageHealth } : {}),
            ...(query.repairCoverageSource ? { repairCoverageSource: query.repairCoverageSource } : {}),
            ...(typeof query.repairCoveragePreserved === "boolean" ? { repairCoveragePreserved: query.repairCoveragePreserved } : {}),
            ...(query.repairCoveragePreservationPolicy ? { repairCoveragePreservationPolicy: query.repairCoveragePreservationPolicy } : {}),
            ...(query.repairCoveragePreservationTrigger ? { repairCoveragePreservationTrigger: query.repairCoveragePreservationTrigger } : {}),
            ...(query.repairCoveragePreservationFallbackSource ? { repairCoveragePreservationFallbackSource: query.repairCoveragePreservationFallbackSource } : {}),
            ...(query.repairCoveragePreservationSource ? { repairCoveragePreservationSource: query.repairCoveragePreservationSource } : {}),
            ...(typeof query.activeOnly === "boolean" ? { activeOnly: query.activeOnly } : {})
          };
          const payload = await listGatewayIssues(env, taskEventHub, fullQuery, {
            visibility: {
              scope: "all",
              admin: true
            }
          });
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              payload.visibility,
              query,
              payload.issues,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor,
                summary: payload.summary
              })
            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 5 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issue-audit" && segments[4] === "runs") {
        if (method === "GET") {
          if (!requirePermission("admin.read")) {
            return;
          }

          try {
            const limit = parseLimit(url.searchParams.get("limit"));
            const cursor = normalize(url.searchParams.get("cursor") ?? undefined);
            const snapshot = await resolveGatewayIssueAuditSnapshot(
              env,
              env.issueAuditor.inspect(),
              {
                scope: "all",
                admin: true
              }
            );
            writeJson(
              response,
              requestId,
              200,
              buildListEnvelope(
                snapshot.visibility,
                {
                  ...(typeof limit === "number" ? { limit } : {}),
                  ...(cursor ? { cursor } : {})
                },
                snapshot.recentRuns,
                buildListEnvelopeOptions({
                  limit,
                  cursor
                })
              )
            );
          } catch (error) {
            badRequest(response, requestId, error instanceof Error ? error.message : String(error));
          }
          return;
        }

        if (method === "POST") {
          if (!requirePermission("admin.write")) {
            return;
          }

          try {
            const input = parseIssueAuditRunInput(await readJsonBody(request));
            const detail = await env.issueAuditor.runManual(input);
            writeJson(response, requestId, 201, {
              visibility: {
                scope: "all",
                admin: true
              },
              ...detail
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (message.includes("not found")) {
              notFound(response, requestId, message);
              return;
            }
            badRequest(response, requestId, message);
          }
          return;
        }

        methodNotAllowed(response, requestId, ["GET", "POST"], method);
        return;
      }

      if (segments.length === 6 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issue-audit" && segments[4] === "runs") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        const payload = await getGatewayIssueAuditRunDetail(
          env,
          decodeURIComponent(segments[5]!),
          {
            scope: "all",
            admin: true
          }
        );
        if (!payload) {
          notFound(response, requestId, `Issue audit run ${segments[5]} not found`);
          return;
        }

        writeJson(response, requestId, 200, payload);
        return;
      }

      if (segments.length === 6 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issue-audit" && segments[4] === "cold-history" && segments[5] === "integrity") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditColdHistoryIntegrityQuery(url);
          const inspection = await inspectGatewayIssueAuditColdHistory(env, {
            ...(query.kind ? { kind: query.kind } : {}),
            ...(query.reason ? { reason: query.reason } : {}),
            ...(query.taskId ? { taskId: query.taskId } : {})
          });
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              {
                scope: "all",
                admin: true
              },
              query,
              inspection.items,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor,
                summary: {
	                  ...inspection.summary,
	                  links: {
	                    integrity: "/api/admin/issue-audit/cold-history/integrity",
	                    integrityV1: "/api/v1/admin/issue-audit/cold-history/integrity",
	                    reconcile: "/api/admin/issue-audit/cold-history/reconcile",
	                    reconcileV1: "/api/v1/admin/issue-audit/cold-history/reconcile",
	                    reconciles: "/api/admin/issue-audit/cold-history/reconciles",
	                    reconcilesV1: "/api/v1/admin/issue-audit/cold-history/reconciles",
	                    reconcileMutations: "/api/admin/issue-audit/cold-history/reconciles/mutations",
	                    reconcileMutationsV1: "/api/v1/admin/issue-audit/cold-history/reconciles/mutations",
	                    
	                  }
	                }
	              })
	            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
	        }
	        return;
	      }

      if (segments.length === 6 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issue-audit" && segments[4] === "cold-history" && segments[5] === "reconciles") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditColdHistoryReconcileQuery(url);
          const payload = await listGatewayIssueAuditColdHistoryReconciles(
            env,
            query,
            {
              scope: "all",
              admin: true
            }
          );
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              payload.visibility,
              query,
              payload.items,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor,
                summary: payload.summary
              })
            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 7 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issue-audit" && segments[4] === "cold-history" && segments[5] === "reconciles" && segments[6] === "mutations") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditColdHistoryReconcileMutationQuery(url);
          const payload = await listGatewayIssueAuditColdHistoryReconcileMutations(
            env,
            query,
            {
              scope: "all",
              admin: true
            }
          );
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              payload.visibility,
              query,
              payload.items,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor,
                summary: payload.summary
              })
            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 7 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issue-audit" && segments[4] === "cold-history" && segments[5] === "reconciles") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        const payload = await getGatewayIssueAuditColdHistoryReconcileDetail(
          env,
          decodeURIComponent(segments[6]!),
          {
            scope: "all",
            admin: true
          }
        );
        if (!payload) {
          notFound(response, requestId, `Cold-history reconcile ${segments[6]} not found`);
          return;
        }

        writeJson(response, requestId, 200, payload);
        return;
      }

	      if (segments.length === 6 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issue-audit" && segments[4] === "cold-history" && segments[5] === "reconcile") {
	        if (method !== "POST") {
	          methodNotAllowed(response, requestId, ["POST"], method);
	          return;
	        }
	        if (!requirePermission("admin.write")) {
	          return;
	        }

	        try {
	          const input = parseIssueAuditColdHistoryReconcileInput(await readJsonBody(request));
	          const result = await env.issueAuditor.reconcileColdHistory(input);
	          writeJson(response, requestId, 200, {
	            visibility: {
	              scope: "all",
	              admin: true
	            },
	            ...result
	          });
	        } catch (error) {
	          const message = error instanceof Error ? error.message : String(error);
	          if (message.includes("not found")) {
	            notFound(response, requestId, message);
	            return;
	          }
	          badRequest(response, requestId, message);
	        }
	        return;
	      }

	      if (segments.length === 5 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issues") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        const payload = await getGatewayIssueDetail(
          env,
          taskEventHub,
          decodeURIComponent(segments[4]!),
          {
            visibility: {
              scope: "all",
              admin: true
            }
          }
        );
        if (!payload) {
          notFound(response, requestId, `Issue ${segments[4]} not found`);
          return;
        }

        writeJson(response, requestId, 200, payload);
        return;
      }

      if (segments.length === 6 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issues" && segments[5] === "audit-trail") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditTrailQuery(url);
          const payload = await getGatewayIssueAuditTrail(
            env,
            taskEventHub,
            decodeURIComponent(segments[4]!),
            query,
            {
              visibility: {
                scope: "all",
                admin: true
              }
            }
          );
          if (!payload) {
            notFound(response, requestId, `Issue ${segments[4]} not found`);
            return;
          }

          writeJson(response, requestId, 200, payload);
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 7 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issues" && segments[5] === "audit-trail" && segments[6] === "rollups") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditTrailQuery(url);
          const payload = await getGatewayIssueAuditTrailRollups(
            env,
            taskEventHub,
            decodeURIComponent(segments[4]!),
            query,
            {
              visibility: {
                scope: "all",
                admin: true
              }
            }
          );
          if (!payload) {
            notFound(response, requestId, `Issue ${segments[4]} not found`);
            return;
          }

          writeJson(response, requestId, 200, payload);
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 8 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issues" && segments[5] === "audit-trail" && segments[6] === "rollups" && segments[7] === "history") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditTrailQuery(url);
          const payload = await getGatewayIssueAuditTrailRollupHistory(
            env,
            taskEventHub,
            decodeURIComponent(segments[4]!),
            query,
            {
              visibility: {
                scope: "all",
                admin: true
              }
            }
          );
          if (!payload) {
            notFound(response, requestId, `Issue ${segments[4]} not found`);
            return;
          }

          writeJson(response, requestId, 200, payload);
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 8 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issues" && segments[5] === "audit-trail" && segments[6] === "rollups" && segments[7] === "cold-history") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditTrailQuery(url);
          const payload = await getGatewayIssueAuditTrailRollupColdHistory(
            env,
            taskEventHub,
            decodeURIComponent(segments[4]!),
            query,
            {
              visibility: {
                scope: "all",
                admin: true
              }
            }
          );
          if (!payload) {
            notFound(response, requestId, `Issue ${segments[4]} not found`);
            return;
          }

          writeJson(response, requestId, 200, payload);
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 6 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "issues" && segments[5] === "triage") {
        if (method !== "POST") {
          methodNotAllowed(response, requestId, ["POST"], method);
          return;
        }
        if (!requirePermission("admin.write")) {
          return;
        }

        try {
          const input = parseIssueTriageInput(await readJsonBody(request));
          const payload = await triageGatewayIssue(
            env,
            taskEventHub,
            decodeURIComponent(segments[4]!),
            input,
            requestAudit,
            {
              scope: "all",
              admin: true
            }
          );
          writeJson(response, requestId, 200, payload);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("not found")) {
            notFound(response, requestId, message);
            return;
          }
          badRequest(response, requestId, message);
        }
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "learning") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseLearningListQuery(url);
          if (!ensurePrincipalQueryAccess(response, requestId, authenticated, query.principalId)) {
            return;
          }
          const access = buildGatewayResourceAccessIndex(
            authenticated,
            await env.sessionStore.listSessions(),
            await env.sessionStore.listTasks()
          );
          const payload = await listGatewayLearningRecords(
            env,
            query,
            {
              visibility: access.visibility,
              admin: access.admin,
              principalId: access.visibility.principalId,
              taskIds: access.taskIds,
              sessionIds: access.sessionIds,
              workspaceIds: access.workspaceIds
            }
          );
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              access.visibility,
              query,
              payload.items,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor,
                summary: payload.summary
              })
            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 5 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "learning") {
        if (segments[4] === "batch-transition") {
          if (method !== "POST") {
            methodNotAllowed(response, requestId, ["POST"], method);
            return;
          }
          if (!requirePermission("admin.write")) {
            return;
          }

          try {
            const access = buildGatewayResourceAccessIndex(
              authenticated,
              await env.sessionStore.listSessions(),
              await env.sessionStore.listTasks()
            );
            const input = parseLearningBatchTransitionInput(await readJsonBody(request));
            const payload = await batchTransitionGatewayLearningRecords(
              env,
              {
                ids: input.ids,
                action: input.action,
                principal: authenticated.principal,
                ...(input.note ? { note: input.note } : {})
              },
              {
                visibility: access.visibility,
                admin: access.admin,
                principalId: access.visibility.principalId,
                taskIds: access.taskIds,
                sessionIds: access.sessionIds,
                workspaceIds: access.workspaceIds
              }
            );
            writeJson(response, requestId, 200, payload);
          } catch (error) {
            if (error instanceof GatewayLearningStoreUnavailableError) {
              serviceUnavailable(response, requestId, error.message);
              return;
            }
            badRequest(response, requestId, error instanceof Error ? error.message : String(error));
          }
          return;
        }

        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const access = buildGatewayResourceAccessIndex(
            authenticated,
            await env.sessionStore.listSessions(),
            await env.sessionStore.listTasks()
          );
          const payload = await getGatewayLearningRecordDetail(
            env,
            decodeURIComponent(segments[4]!),
            {
              visibility: access.visibility,
              admin: access.admin,
              principalId: access.visibility.principalId,
              taskIds: access.taskIds,
              sessionIds: access.sessionIds,
              workspaceIds: access.workspaceIds
            }
          );
          if (!payload) {
            notFound(response, requestId, `Learning record ${segments[4]} not found`);
            return;
          }
          writeJson(response, requestId, 200, payload);
        } catch (error) {
          if (error instanceof GatewayLearningStoreUnavailableError) {
            serviceUnavailable(response, requestId, error.message);
            return;
          }
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 6 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "learning" && segments[5] === "transition") {
        if (method !== "POST") {
          methodNotAllowed(response, requestId, ["POST"], method);
          return;
        }
        if (!requirePermission("admin.write")) {
          return;
        }

        try {
          const access = buildGatewayResourceAccessIndex(
            authenticated,
            await env.sessionStore.listSessions(),
            await env.sessionStore.listTasks()
          );
          const input = parseLearningTransitionInput(await readJsonBody(request));
          const payload = await transitionGatewayLearningRecord(
            env,
            decodeURIComponent(segments[4]!),
            {
              action: input.action,
              principal: authenticated.principal,
              ...(input.note ? { note: input.note } : {})
            },
            {
              visibility: access.visibility,
              admin: access.admin,
              principalId: access.visibility.principalId,
              taskIds: access.taskIds,
              sessionIds: access.sessionIds,
              workspaceIds: access.workspaceIds
            }
          );
          if (!payload) {
            notFound(response, requestId, `Learning record ${segments[4]} not found`);
            return;
          }
          writeJson(response, requestId, 200, payload);
        } catch (error) {
          if (error instanceof GatewayLearningStoreUnavailableError) {
            serviceUnavailable(response, requestId, error.message);
            return;
          }
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 6 && segments[0] === "api" && segments[1] === "v1" && segments[2] === "admin" && segments[3] === "learning" && segments[5] === "transition") {
        if (method !== "POST") {
          methodNotAllowed(response, requestId, ["POST"], method);
          return;
        }
        if (!requirePermission("admin.write")) {
          return;
        }
        try {
          const access = buildGatewayResourceAccessIndex(
            authenticated,
            await env.sessionStore.listSessions(),
            await env.sessionStore.listTasks()
          );
          const input = parseLearningTransitionInput(await readJsonBody(request));
          const payload = await transitionGatewayLearningRecord(
            env,
            decodeURIComponent(segments[4]!),
            {
              action: input.action,
              principal: authenticated.principal,
              ...(input.note ? { note: input.note } : {})
            },
            {
              visibility: access.visibility,
              admin: access.admin,
              principalId: access.visibility.principalId,
              taskIds: access.taskIds,
              sessionIds: access.sessionIds,
              workspaceIds: access.workspaceIds
            }
          );
          if (!payload) {
            notFound(response, requestId, `Learning record ${segments[4]} not found`);
            return;
          }
          writeJson(response, requestId, 200, payload);
        } catch (error) {
          if (error instanceof GatewayLearningStoreUnavailableError) {
            serviceUnavailable(response, requestId, error.message);
            return;
          }
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 2 && segments[0] === "api" && segments[1] === "state") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("state.read")) {
          return;
        }
        writeJson(
          response,
          requestId,
          200,
          await buildStatePayload(env, taskController, taskEventHub, resolvedAuthConfig, authenticated, sample)
        );
        return;
      }

      if (segments.length === 1 && segments[0] === "admin") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        writeHtml(
          response,
          requestId,
          200,
          renderGatewayAdminPage({
            authEnabled: resolvedAuthConfig.enabled,
            authHeaderName: resolvedAuthConfig.headerName
          })
        );
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "control" && segments[2] === "state") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("state.read")) {
          return;
        }
        const sessions = await env.sessionStore.listSessions();
        const tasks = await env.sessionStore.listTasks();
        const access = buildGatewayResourceAccessIndex(authenticated, sessions, tasks);
        writeJson(response, requestId, 200, {
          ...(await buildFilteredTaskControlSnapshot(env, await taskController.inspect(), tasks, access, taskEventHub)),
          auth: createSafeAuthStateSummary(resolvedAuthConfig)
        });
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "overview") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }
        writeJson(
          response,
          requestId,
          200,
          await buildAdminOverviewPayload(requestId, env, taskController, taskEventHub, resolvedAuthConfig)
        );
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "learning") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseLearningListQuery(url);
          if (!ensurePrincipalQueryAccess(response, requestId, authenticated, query.principalId)) {
            return;
          }
          const access = buildGatewayResourceAccessIndex(
            authenticated,
            await env.sessionStore.listSessions(),
            await env.sessionStore.listTasks()
          );
          const payload = await listGatewayLearningRecords(
            env,
            query,
            {
              visibility: access.visibility,
              admin: access.admin,
              principalId: access.visibility.principalId,
              taskIds: access.taskIds,
              sessionIds: access.sessionIds,
              workspaceIds: access.workspaceIds
            }
          );
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              access.visibility,
              query,
              payload.items,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor,
                summary: payload.summary
              })
            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "learning") {
        if (segments[3] === "batch-transition") {
          if (method !== "POST") {
            methodNotAllowed(response, requestId, ["POST"], method);
            return;
          }
          if (!requirePermission("admin.write")) {
            return;
          }

          try {
            const access = buildGatewayResourceAccessIndex(
              authenticated,
              await env.sessionStore.listSessions(),
              await env.sessionStore.listTasks()
            );
            const input = parseLearningBatchTransitionInput(await readJsonBody(request));
            const payload = await batchTransitionGatewayLearningRecords(
              env,
              {
                ids: input.ids,
                action: input.action,
                principal: authenticated.principal,
                ...(input.note ? { note: input.note } : {})
              },
              {
                visibility: access.visibility,
                admin: access.admin,
                principalId: access.visibility.principalId,
                taskIds: access.taskIds,
                sessionIds: access.sessionIds,
                workspaceIds: access.workspaceIds
              }
            );
            writeJson(response, requestId, 200, payload);
          } catch (error) {
            if (error instanceof GatewayLearningStoreUnavailableError) {
              serviceUnavailable(response, requestId, error.message);
              return;
            }
            badRequest(response, requestId, error instanceof Error ? error.message : String(error));
          }
          return;
        }

        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const access = buildGatewayResourceAccessIndex(
            authenticated,
            await env.sessionStore.listSessions(),
            await env.sessionStore.listTasks()
          );
          const payload = await getGatewayLearningRecordDetail(
            env,
            decodeURIComponent(segments[3]!),
            {
              visibility: access.visibility,
              admin: access.admin,
              principalId: access.visibility.principalId,
              taskIds: access.taskIds,
              sessionIds: access.sessionIds,
              workspaceIds: access.workspaceIds
            }
          );
          if (!payload) {
            notFound(response, requestId, `Learning record ${segments[3]} not found`);
            return;
          }
          writeJson(response, requestId, 200, payload);
        } catch (error) {
          if (error instanceof GatewayLearningStoreUnavailableError) {
            serviceUnavailable(response, requestId, error.message);
            return;
          }
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 5 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "learning" && segments[4] === "transition") {
        if (method !== "POST") {
          methodNotAllowed(response, requestId, ["POST"], method);
          return;
        }
        if (!requirePermission("admin.write")) {
          return;
        }
        try {
          const access = buildGatewayResourceAccessIndex(
            authenticated,
            await env.sessionStore.listSessions(),
            await env.sessionStore.listTasks()
          );
          const input = parseLearningTransitionInput(await readJsonBody(request));
          const payload = await transitionGatewayLearningRecord(
            env,
            decodeURIComponent(segments[3]!),
            {
              action: input.action,
              principal: authenticated.principal,
              ...(input.note ? { note: input.note } : {})
            },
            {
              visibility: access.visibility,
              admin: access.admin,
              principalId: access.visibility.principalId,
              taskIds: access.taskIds,
              sessionIds: access.sessionIds,
              workspaceIds: access.workspaceIds
            }
          );
          if (!payload) {
            notFound(response, requestId, `Learning record ${segments[3]} not found`);
            return;
          }
          writeJson(response, requestId, 200, payload);
        } catch (error) {
          if (error instanceof GatewayLearningStoreUnavailableError) {
            serviceUnavailable(response, requestId, error.message);
            return;
          }
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issue-audit") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        writeJson(
          response,
          requestId,
          200,
          await resolveGatewayIssueAuditSnapshot(
            env,
            env.issueAuditor.inspect(),
            {
              scope: "all",
              admin: true
            }
          )
        );
        return;
      }

      if (segments.length === 5 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issue-audit" && segments[3] === "cold-history" && segments[4] === "integrity") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditColdHistoryIntegrityQuery(url);
          const inspection = await inspectGatewayIssueAuditColdHistory(env, {
            ...(query.kind ? { kind: query.kind } : {}),
            ...(query.reason ? { reason: query.reason } : {}),
            ...(query.taskId ? { taskId: query.taskId } : {})
          });
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              {
                scope: "all",
                admin: true
              },
              query,
              inspection.items,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor,
                summary: {
	                  ...inspection.summary,
	                  links: {
	                    integrity: "/api/admin/issue-audit/cold-history/integrity",
	                    integrityV1: "/api/v1/admin/issue-audit/cold-history/integrity",
	                    reconcile: "/api/admin/issue-audit/cold-history/reconcile",
	                    reconcileV1: "/api/v1/admin/issue-audit/cold-history/reconcile",
	                    reconciles: "/api/admin/issue-audit/cold-history/reconciles",
	                    reconcilesV1: "/api/v1/admin/issue-audit/cold-history/reconciles",
	                    reconcileMutations: "/api/admin/issue-audit/cold-history/reconciles/mutations",
	                    reconcileMutationsV1: "/api/v1/admin/issue-audit/cold-history/reconciles/mutations"
	                  }
	                }
	              })
	            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
	        }
	        return;
	      }

      if (segments.length === 5 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issue-audit" && segments[3] === "cold-history" && segments[4] === "reconciles") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditColdHistoryReconcileQuery(url);
          const payload = await listGatewayIssueAuditColdHistoryReconciles(
            env,
            query,
            {
              scope: "all",
              admin: true
            }
          );
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              payload.visibility,
              query,
              payload.items,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor,
                summary: payload.summary
              })
            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 6 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issue-audit" && segments[3] === "cold-history" && segments[4] === "reconciles" && segments[5] === "mutations") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditColdHistoryReconcileMutationQuery(url);
          const payload = await listGatewayIssueAuditColdHistoryReconcileMutations(
            env,
            query,
            {
              scope: "all",
              admin: true
            }
          );
          writeJson(
            response,
            requestId,
            200,
            buildListEnvelope(
              payload.visibility,
              query,
              payload.items,
              buildListEnvelopeOptions({
                limit: query.limit,
                cursor: query.cursor,
                summary: payload.summary
              })
            )
          );
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 6 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issue-audit" && segments[3] === "cold-history" && segments[4] === "reconciles") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        const payload = await getGatewayIssueAuditColdHistoryReconcileDetail(
          env,
          decodeURIComponent(segments[5]!),
          {
            scope: "all",
            admin: true
          }
        );
        if (!payload) {
          notFound(response, requestId, `Cold-history reconcile ${segments[5]} not found`);
          return;
        }

        writeJson(response, requestId, 200, payload);
        return;
      }

	      if (segments.length === 5 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issue-audit" && segments[3] === "cold-history" && segments[4] === "reconcile") {
	        if (method !== "POST") {
	          methodNotAllowed(response, requestId, ["POST"], method);
	          return;
	        }
	        if (!requirePermission("admin.write")) {
	          return;
	        }

	        try {
	          const input = parseIssueAuditColdHistoryReconcileInput(await readJsonBody(request));
	          const result = await env.issueAuditor.reconcileColdHistory(input);
	          writeJson(response, requestId, 200, {
	            visibility: {
	              scope: "all",
	              admin: true
	            },
	            ...result
	          });
	        } catch (error) {
	          const message = error instanceof Error ? error.message : String(error);
	          if (message.includes("not found")) {
	            notFound(response, requestId, message);
	            return;
	          }
	          badRequest(response, requestId, message);
	        }
	        return;
	      }

	      if (segments.length === 4 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issue-audit" && segments[3] === "run") {
        if (method !== "POST") {
          methodNotAllowed(response, requestId, ["POST"], method);
          return;
        }
        if (!requirePermission("admin.write")) {
          return;
        }

        try {
          const input = parseIssueAuditRunInput(await readJsonBody(request));
          const detail = await env.issueAuditor.runManual(input);
          writeJson(response, requestId, 201, {
            visibility: {
              scope: "all",
              admin: true
            },
            ...detail
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("not found")) {
            notFound(response, requestId, message);
            return;
          }
          badRequest(response, requestId, message);
        }
        return;
      }

      if (segments.length === 5 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issue-audit" && segments[3] === "runs") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        const payload = await getGatewayIssueAuditRunDetail(
          env,
          decodeURIComponent(segments[4]!),
          {
            scope: "all",
            admin: true
          }
        );
        if (!payload) {
          notFound(response, requestId, `Issue audit run ${segments[4]} not found`);
          return;
        }

        writeJson(response, requestId, 200, payload);
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issues") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        const query = parseIssueQuery(url);
        if (!ensurePrincipalQueryAccess(response, requestId, authenticated, query.principalId)) {
          return;
        }
        writeJson(
          response,
          requestId,
          200,
          await listGatewayIssues(env, taskEventHub, {
            ...(query.principalId ? { principalId: query.principalId } : {}),
            ...(query.scope ? { scope: query.scope } : {}),
            ...(query.severity ? { severity: query.severity } : {}),
            ...(query.status ? { status: query.status } : {}),
            ...(query.code ? { code: query.code } : {}),
            ...(query.taskId ? { taskId: query.taskId } : {}),
            ...(query.runId ? { runId: query.runId } : {}),
            ...(typeof query.currentlyDetected === "boolean" ? { currentlyDetected: query.currentlyDetected } : {}),
            ...(typeof query.repaired === "boolean" ? { repaired: query.repaired } : {}),
            ...(query.repairCoverage ? { repairCoverage: query.repairCoverage } : {}),
            ...(query.repairCoverageHealth ? { repairCoverageHealth: query.repairCoverageHealth } : {}),
            ...(query.repairCoverageSource ? { repairCoverageSource: query.repairCoverageSource } : {}),
            ...(typeof query.repairCoveragePreserved === "boolean" ? { repairCoveragePreserved: query.repairCoveragePreserved } : {}),
            ...(query.repairCoveragePreservationPolicy ? { repairCoveragePreservationPolicy: query.repairCoveragePreservationPolicy } : {}),
            ...(query.repairCoveragePreservationTrigger ? { repairCoveragePreservationTrigger: query.repairCoveragePreservationTrigger } : {}),
            ...(query.repairCoveragePreservationFallbackSource ? { repairCoveragePreservationFallbackSource: query.repairCoveragePreservationFallbackSource } : {}),
            ...(query.repairCoveragePreservationSource ? { repairCoveragePreservationSource: query.repairCoveragePreservationSource } : {}),
            ...(typeof query.activeOnly === "boolean" ? { activeOnly: query.activeOnly } : {}),
            ...(typeof query.limit === "number" ? { limit: query.limit } : {})
          }, {
            visibility: {
              scope: "all",
              admin: true
            }
          })
        );
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issues") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        const payload = await getGatewayIssueDetail(
          env,
          taskEventHub,
          decodeURIComponent(segments[3]!),
          {
            visibility: {
              scope: "all",
              admin: true
            }
          }
        );
        if (!payload) {
          notFound(response, requestId, `Issue ${segments[3]} not found`);
          return;
        }

        writeJson(response, requestId, 200, payload);
        return;
      }

      if (segments.length === 5 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issues" && segments[4] === "audit-trail") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditTrailQuery(url);
          const payload = await getGatewayIssueAuditTrail(
            env,
            taskEventHub,
            decodeURIComponent(segments[3]!),
            query,
            {
              visibility: {
                scope: "all",
                admin: true
              }
            }
          );
          if (!payload) {
            notFound(response, requestId, `Issue ${segments[3]} not found`);
            return;
          }

          writeJson(response, requestId, 200, payload);
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 6 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issues" && segments[4] === "audit-trail" && segments[5] === "rollups") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditTrailQuery(url);
          const payload = await getGatewayIssueAuditTrailRollups(
            env,
            taskEventHub,
            decodeURIComponent(segments[3]!),
            query,
            {
              visibility: {
                scope: "all",
                admin: true
              }
            }
          );
          if (!payload) {
            notFound(response, requestId, `Issue ${segments[3]} not found`);
            return;
          }

          writeJson(response, requestId, 200, payload);
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 7 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issues" && segments[4] === "audit-trail" && segments[5] === "rollups" && segments[6] === "history") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditTrailQuery(url);
          const payload = await getGatewayIssueAuditTrailRollupHistory(
            env,
            taskEventHub,
            decodeURIComponent(segments[3]!),
            query,
            {
              visibility: {
                scope: "all",
                admin: true
              }
            }
          );
          if (!payload) {
            notFound(response, requestId, `Issue ${segments[3]} not found`);
            return;
          }

          writeJson(response, requestId, 200, payload);
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 7 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issues" && segments[4] === "audit-trail" && segments[5] === "rollups" && segments[6] === "cold-history") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("admin.read")) {
          return;
        }

        try {
          const query = parseIssueAuditTrailQuery(url);
          const payload = await getGatewayIssueAuditTrailRollupColdHistory(
            env,
            taskEventHub,
            decodeURIComponent(segments[3]!),
            query,
            {
              visibility: {
                scope: "all",
                admin: true
              }
            }
          );
          if (!payload) {
            notFound(response, requestId, `Issue ${segments[3]} not found`);
            return;
          }

          writeJson(response, requestId, 200, payload);
        } catch (error) {
          badRequest(response, requestId, error instanceof Error ? error.message : String(error));
        }
        return;
      }

      if (segments.length === 5 && segments[0] === "api" && segments[1] === "admin" && segments[2] === "issues" && segments[4] === "triage") {
        if (method !== "POST") {
          methodNotAllowed(response, requestId, ["POST"], method);
          return;
        }
        if (!requirePermission("admin.write")) {
          return;
        }

        try {
          const input = parseIssueTriageInput(await readJsonBody(request));
          const payload = await triageGatewayIssue(
            env,
            taskEventHub,
            decodeURIComponent(segments[3]!),
            input,
            requestAudit,
            {
              scope: "all",
              admin: true
            }
          );
          writeJson(response, requestId, 200, payload);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("not found")) {
            notFound(response, requestId, message);
            return;
          }
          badRequest(response, requestId, message);
        }
        return;
      }

      if (segments.length === 2 && segments[0] === "api" && segments[1] === "sessions") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("session.read")) {
          return;
        }
        const query: {
          workspaceId?: string;
          userId?: string;
          channelId?: string;
          source?: "gateway" | "api" | "system" | "subagent";
          limit?: number;
        } = {};
        const workspaceId = normalize(url.searchParams.get("workspaceId") ?? undefined);
        const userId = normalize(url.searchParams.get("userId") ?? undefined);
        const channelId = normalize(url.searchParams.get("channelId") ?? undefined);
        const source = normalize(url.searchParams.get("source") ?? undefined);
        const limit = parseLimit(url.searchParams.get("limit"));

        if (workspaceId) {
          query.workspaceId = workspaceId;
        }
        if (userId) {
          query.userId = userId;
        }
        if (channelId) {
          query.channelId = channelId;
        }
        if (source === "gateway" || source === "api" || source === "system" || source === "subagent") {
          query.source = source;
        }
        if (typeof limit === "number") {
          query.limit = limit;
        }

        const sessions = filterGatewayExternalSessions(await env.sessionStore.listSessions(query));
        const tasks = await env.sessionStore.listTasks();
        const access = buildGatewayResourceAccessIndex(authenticated, sessions, tasks);
        writeJson(response, requestId, 200, filterSessionsForAccess(sessions, access));
        return;
      }

      if (segments.length === 2 && segments[0] === "api" && segments[1] === "tasks") {
        if (method === "POST") {
          if (!requirePermission("task.submit")) {
            return;
          }
          if (rateLimiter) {
            const rateLimit = rateLimiter.check(authenticated.principal.id);
            if (!rateLimit.allowed) {
              const errorResponse = createGatewayErrorResponse(
                "rate_limited",
                `Principal ${authenticated.principal.id} exceeded ${rateLimit.limit} requests per minute`,
                429,
                requestId
              );
              response.setHeader("retry-after", String(rateLimit.retryAfterSeconds));
              writeJson(response, requestId, errorResponse.status, errorResponse.body);
              return;
            }
          }
          if (typeof userRateLimitRpm === "number") {
            const principalId = authenticated.principal.id;
            let userLimiter = userRateLimiters.get(principalId);
            if (!userLimiter) {
              userLimiter = createGatewayRateLimiter(userRateLimitRpm);
              userRateLimiters.set(principalId, userLimiter);
            }
            const userRateLimit = userLimiter.check(principalId);
            if (!userRateLimit.allowed) {
              const errorResponse = createGatewayErrorResponse(
                "rate_limited",
                "Rate limit exceeded",
                429,
                requestId
              );
              response.setHeader("retry-after", String(userRateLimit.retryAfterSeconds));
              writeJson(response, requestId, errorResponse.status, errorResponse.body);
              return;
            }
          }
          const input = parseTaskSubmissionInput(await readJsonBody(request));
          const taskRequest = buildGatewayTaskRequest(env, {
            ...input,
            requestAudit
          });
          taskId = taskRequest.id;
          const taskType = taskRequest.taskTypeHint ?? "conversation";
          await ensureGatewaySessionAuditContext(env, taskRequest, requestAudit);
          requestLog.info(
            {
              taskId: taskRequest.id,
              taskType,
              submissionMode: input.submissionMode ?? "sync"
            },
            "task.submitted"
          );
          if (input.submissionMode === "async") {
            const accepted = await taskController.submitTask(taskRequest, {
              actor: requestAudit
            });
            requestLog.info(
              {
                taskId: accepted.task.id,
                queuePosition: accepted.queuePosition,
                status: accepted.task.status
              },
              "task.accepted"
            );
            writeJson(response, requestId, 202, accepted);
            return;
          }

          const routing = await env.services.taskRouter.route({ request: taskRequest });
          if (routing.requiresPlanner) {
            requestLog.info(
              { taskId: taskRequest.id, mode: routing.orchestrationMode ?? "none" },
              "planner.started"
            );
          }
          if (routing.executionTarget && routing.executionTarget !== "none") {
            requestLog.info(
              { taskId: taskRequest.id, target: routing.executionTarget },
              "execution.started"
            );
          }

          const result = await runGatewayTask(env, taskRequest);
          await taskEventHub.ingestTask(result.task);
          emitTaskCompletionLogs(requestLog, result.task);
          writeJson(response, requestId, 200, result);
          return;
        }

        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET", "POST"], method);
          return;
        }
        if (!requirePermission("task.read")) {
          return;
        }
        const taskQuery = parseTaskListQuery(url);
        if (!ensurePrincipalQueryAccess(response, requestId, authenticated, taskQuery.principalId)) {
          return;
        }
        const taskStoreQuery: {
          sessionId?: string;
          workspaceId?: string;
          threadId?: string;
          parentTaskId?: string;
          taskType?: TaskState["taskType"];
          status?: TaskState["status"];
        } = {};
        if (taskQuery.sessionId) {
          taskStoreQuery.sessionId = taskQuery.sessionId;
        }
        if (taskQuery.workspaceId) {
          taskStoreQuery.workspaceId = taskQuery.workspaceId;
        }
        if (taskQuery.threadId) {
          taskStoreQuery.threadId = taskQuery.threadId;
        }
        if (taskQuery.parentTaskId) {
          taskStoreQuery.parentTaskId = taskQuery.parentTaskId;
        }
        if (taskQuery.taskType) {
          taskStoreQuery.taskType = taskQuery.taskType;
        }
        if (taskQuery.status) {
          taskStoreQuery.status = taskQuery.status;
        }
        const taskList = filterTasksByPrincipalId(
          filterTasksForAccess(authenticated, await env.sessionStore.listTasks(taskStoreQuery)),
          taskQuery.principalId
        );
        writeJson(
          response,
          requestId,
          200,
          typeof taskQuery.limit === "number" ? taskList.slice(0, taskQuery.limit) : taskList
        );
        return;
      }

      if (segments.length === 2 && segments[0] === "api" && segments[1] === "artifacts") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("artifact.read")) {
          return;
        }
        const artifactQuery = parseArtifactListQuery(url);
        const sessions = await env.sessionStore.listSessions();
        const tasks = await env.sessionStore.listTasks();
        const access = buildGatewayResourceAccessIndex(authenticated, sessions, tasks);
        const artifacts = await env.artifactStore.list({
          ...(artifactQuery.taskId ? { taskId: artifactQuery.taskId } : {}),
          ...(artifactQuery.sessionId ? { sessionId: artifactQuery.sessionId } : {}),
          ...(artifactQuery.workspaceId ? { workspaceId: artifactQuery.workspaceId } : {}),
          ...(artifactQuery.kind ? { kind: artifactQuery.kind } : {}),
          ...(typeof artifactQuery.limit === "number" ? { limit: artifactQuery.limit } : {})
        });
        writeJson(response, requestId, 200, filterArtifactsForAccess(artifacts, access));
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "artifacts") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("artifact.read")) {
          return;
        }

        const artifact = await env.artifactStore.get(decodeURIComponent(segments[2]!));
        if (!artifact) {
          notFound(response, requestId, `Artifact ${segments[2]} not found`);
          return;
        }
        const access = buildGatewayResourceAccessIndex(
          authenticated,
          await env.sessionStore.listSessions(),
          await env.sessionStore.listTasks()
        );
        if (!canAccessArtifactForPrincipal(artifact, access)) {
          forbidden(
            response,
            requestId,
            `Principal ${authenticated.principal.id} is not allowed to inspect artifact ${segments[2]}`
          );
          return;
        }

        writeJson(response, requestId, 200, {
          visibility: access.visibility,
          artifact
        });
        return;
      }

      if (segments.length === 2 && segments[0] === "api" && segments[1] === "execution-runs") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("task.read")) {
          return;
        }

        const query = parseExecutionRunQuery(url);
        if (!ensurePrincipalQueryAccess(response, requestId, authenticated, query.principalId)) {
          return;
        }
        const access = buildGatewayResourceAccessIndex(
          authenticated,
          await env.sessionStore.listSessions(),
          await env.sessionStore.listTasks()
        );
        const payload = await listGatewayExecutionRuns(env, query, {
          canAccessTask: (task) => access.admin || access.taskIds.has(task.id)
        });
        writeJson(response, requestId, 200, {
          visibility: access.visibility,
          summary: payload.summary,
          runs: payload.runs
        });
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "workspaces") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("workspace.read")) {
          return;
        }
        const workspaceId = segments[2]!;
        const workspaceSessions = await env.sessionStore.listByWorkspace(workspaceId);
        const workspaceTasks = await env.sessionStore.listTasksByWorkspace(workspaceId);
        const access = buildGatewayResourceAccessIndex(authenticated, workspaceSessions, workspaceTasks);
        if (!canAccessWorkspaceForPrincipal(workspaceId, access)) {
          forbidden(
            response,
            requestId,
            `Principal ${authenticated.principal.id} is not allowed to inspect workspace ${workspaceId}`
          );
          return;
        }
        const snapshot = await inspector.inspectWorkspace(workspaceId, buildGatewayInspectorFilter(access));
        writeJson(response, requestId, 200, snapshot);
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "sessions") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("session.read")) {
          return;
        }
        const sessionId = segments[2]!;
        const session = await env.sessionStore.get(sessionId);
        if (!session) {
          notFound(response, requestId, `Session ${sessionId} not found`);
          return;
        }
        const sessionTasks = await env.sessionStore.listTasksBySession(sessionId);
        const access = buildGatewayResourceAccessIndex(authenticated, [session], sessionTasks);
        if (!access.sessionIds.has(sessionId)) {
          forbidden(
            response,
            requestId,
            `Principal ${authenticated.principal.id} is not allowed to inspect session ${sessionId}`
          );
          return;
        }
        const snapshot = await inspector.inspectSession(sessionId, buildGatewayInspectorFilter(access));
        if (!snapshot) {
          notFound(response, requestId, `Session ${sessionId} not found`);
          return;
        }

        writeJson(response, requestId, 200, snapshot);
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "tasks") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("task.read")) {
          return;
        }
        const taskId = segments[2]!;
        const task = await env.sessionStore.getTask(taskId);
        if (!task) {
          notFound(response, requestId, `Task ${taskId} not found`);
          return;
        }
        if (!canAccessGatewayTask(authenticated, task)) {
          forbidden(
            response,
            requestId,
            `Principal ${authenticated.principal.id} is not allowed to inspect task ${taskId}`
          );
          return;
        }

        writeJson(response, requestId, 200, task);
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "tasks" && segments[3] === "debug") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("task.read")) {
          return;
        }

        const task = await env.sessionStore.getTask(segments[2]!);
        if (!task) {
          notFound(response, requestId, `Task ${segments[2]} not found`);
          return;
        }
        if (!canAccessGatewayTask(authenticated, task)) {
          forbidden(
            response,
            requestId,
            `Principal ${authenticated.principal.id} is not allowed to inspect debug snapshot for task ${segments[2]}`
          );
          return;
        }

        const access = buildGatewayResourceAccessIndex(
          authenticated,
          await env.sessionStore.listSessions(),
          [task]
        );
        const snapshot = await getGatewayTaskDebugSnapshot(env, taskEventHub, task.id, access.visibility);
        if (!snapshot) {
          notFound(response, requestId, `Task ${segments[2]} not found`);
          return;
        }

        writeJson(response, requestId, 200, snapshot);
        return;
      }

      if (segments.length === 3 && segments[0] === "api" && segments[1] === "execution-runs") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("task.read")) {
          return;
        }

        const detail = await getGatewayExecutionRunDetail(env, segments[2]!);
        if (!detail) {
          notFound(response, requestId, `Execution run ${segments[2]} not found`);
          return;
        }

        const task = await env.sessionStore.getTask(detail.task.id);
        if (!task || !canAccessGatewayTask(authenticated, task)) {
          forbidden(
            response,
            requestId,
            `Principal ${authenticated.principal.id} is not allowed to inspect execution run ${segments[2]}`
          );
          return;
        }

        const access = buildGatewayResourceAccessIndex(
          authenticated,
          await env.sessionStore.listSessions(),
          [task]
        );
        detail.visibility = access.visibility;
        writeJson(response, requestId, 200, detail);
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "execution-runs" && segments[3] === "debug") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("task.read")) {
          return;
        }

        const detail = await getGatewayExecutionRunDetail(env, segments[2]!);
        if (!detail) {
          notFound(response, requestId, `Execution run ${segments[2]} not found`);
          return;
        }

        const task = await env.sessionStore.getTask(detail.task.id);
        if (!task || !canAccessGatewayTask(authenticated, task)) {
          forbidden(
            response,
            requestId,
            `Principal ${authenticated.principal.id} is not allowed to inspect execution-run debug snapshot ${segments[2]}`
          );
          return;
        }

        const access = buildGatewayResourceAccessIndex(
          authenticated,
          await env.sessionStore.listSessions(),
          [task]
        );
        const snapshot = await getGatewayExecutionRunDebugSnapshot(env, taskEventHub, segments[2]!, access.visibility);
        if (!snapshot) {
          notFound(response, requestId, `Execution run ${segments[2]} not found`);
          return;
        }

        writeJson(response, requestId, 200, snapshot);
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "tasks" && segments[3] === "cancel") {
        if (method !== "POST") {
          methodNotAllowed(response, requestId, ["POST"], method);
          return;
        }
        if (!requirePermission("task.control")) {
          return;
        }

        try {
          const taskId = segments[2]!;
          const existingTask = await env.sessionStore.getTask(taskId);
          if (!existingTask) {
            notFound(response, requestId, `Task ${taskId} not found`);
            return;
          }
          if (!canAccessGatewayTask(authenticated, existingTask)) {
            forbidden(
              response,
              requestId,
              `Principal ${authenticated.principal.id} is not allowed to cancel task ${taskId}`
            );
            return;
          }
          await ensureGatewaySessionAuditContext(env, existingTask.request, requestAudit);
          const task = await taskController.cancelTask(taskId, "Cancellation requested", requestAudit);
          writeJson(response, requestId, 200, {
            task
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("not found")) {
            notFound(response, requestId, message);
            return;
          }
          conflict(response, requestId, message);
        }
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "tasks" && segments[3] === "retry") {
        if (method !== "POST") {
          methodNotAllowed(response, requestId, ["POST"], method);
          return;
        }
        if (!requirePermission("task.control")) {
          return;
        }

        const input = parseTaskRetryInput(await readJsonBody(request));
        if (input.submissionMode === "sync") {
          badRequest(response, requestId, "Retry currently only supports submissionMode=async");
          return;
        }

        try {
          const taskId = segments[2]!;
          const existingTask = await env.sessionStore.getTask(taskId);
          if (!existingTask) {
            notFound(response, requestId, `Task ${taskId} not found`);
            return;
          }
          if (!canAccessGatewayTask(authenticated, existingTask)) {
            forbidden(
              response,
              requestId,
              `Principal ${authenticated.principal.id} is not allowed to retry task ${taskId}`
            );
            return;
          }
          await ensureGatewaySessionAuditContext(env, existingTask.request, requestAudit);
          const accepted = await taskController.retryTask(taskId, input, requestAudit);
          writeJson(response, requestId, 202, accepted);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("not found")) {
            notFound(response, requestId, message);
            return;
          }
          conflict(response, requestId, message);
        }
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "tasks" && segments[3] === "events") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("task.events.read")) {
          return;
        }

        try {
          const task = await env.sessionStore.getTask(segments[2]!);
          if (!task) {
            notFound(response, requestId, `Task ${segments[2]} not found`);
            return;
          }
          if (!canAccessGatewayTask(authenticated, task)) {
            forbidden(
              response,
              requestId,
              `Principal ${authenticated.principal.id} is not allowed to inspect events for task ${segments[2]}`
            );
            return;
          }
          const eventQuery: {
            after?: number;
            limit?: number;
          } = {};
          const after = parseAfter(url.searchParams.get("after"));
          const limit = parseLimit(url.searchParams.get("limit"));
          if (typeof after === "number") {
            eventQuery.after = after;
          }
          if (typeof limit === "number") {
            eventQuery.limit = limit;
          }
          const payload = await taskEventHub.list(segments[2]!, eventQuery);
          writeJson(response, requestId, 200, payload);
        } catch (error) {
          notFound(
            response,
            requestId,
            error instanceof Error ? error.message : `Task ${segments[2]} not found`
          );
        }
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "tasks" && segments[3] === "stream") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("task.events.read")) {
          return;
        }

        let latestSequence = parseAfter(url.searchParams.get("after")) ?? 0;
        try {
          const task = await env.sessionStore.getTask(segments[2]!);
          if (!task) {
            notFound(response, requestId, `Task ${segments[2]} not found`);
            return;
          }
          if (!canAccessGatewayTask(authenticated, task)) {
            forbidden(
              response,
              requestId,
              `Principal ${authenticated.principal.id} is not allowed to stream task ${segments[2]}`
            );
            return;
          }

          response.statusCode = 200;
          response.setHeader("x-request-id", requestId);
          response.setHeader("content-type", "text/event-stream; charset=utf-8");
          response.setHeader("cache-control", "no-cache, no-transform");
          response.setHeader("connection", "keep-alive");
          response.write(`retry: 1000\n`);
          writeSseEvent(response, {
            event: "stream_open",
            data: {
              taskId: task.id,
              requestId
            }
          });

          const sendSnapshotEvent = (payload: GatewayTaskEventListResponse) => {
            for (const event of payload.events) {
              if (event.sequence <= latestSequence) {
                continue;
              }
              latestSequence = event.sequence;
              writeSseEvent(response, {
                id: event.sequence,
                event: "task_event",
                data: event
              });
            }
          };

          const subscription = await taskEventHub.subscribe(task.id, (event) => {
            if (event.sequence <= latestSequence) {
              return;
            }

            latestSequence = event.sequence;
            writeSseEvent(response, {
              id: event.sequence,
              event: "task_event",
              data: event
            });

            if (event.terminal) {
              writeSseEvent(response, {
                event: "stream_terminal",
                data: {
                  taskId: task.id,
                  latestSequence
                }
              });
              cleanup();
            }
          });

          const snapshot = subscription.snapshot;
          sendSnapshotEvent(snapshot);

          if (snapshot.terminal) {
            writeSseEvent(response, {
              event: "stream_terminal",
              data: {
                taskId: task.id,
                latestSequence
              }
            });
            subscription.unsubscribe();
            response.end();
            return;
          }

          const heartbeat = setInterval(() => {
            response.write(`: heartbeat ${Date.now()}\n\n`);
          }, 15000);

          const cleanup = () => {
            clearInterval(heartbeat);
            subscription.unsubscribe();
            if (!response.writableEnded) {
              response.end();
            }
          };

          request.on?.("close", cleanup);
          response.on?.("close", cleanup);
        } catch (error) {
          if (!response.headersSent) {
            notFound(
              response,
              requestId,
              error instanceof Error ? error.message : `Task ${segments[2]} not found`
            );
          } else if (!response.writableEnded) {
            writeSseEvent(response, {
              event: "stream_error",
              data: {
                message: error instanceof Error ? error.message : String(error)
              }
            });
            response.end();
          }
        }
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "tasks" && segments[3] === "timeline") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("task.read")) {
          return;
        }
        const timelineTask = await env.sessionStore.getTask(segments[2]!);
        if (!timelineTask) {
          notFound(response, requestId, `Task ${segments[2]} not found`);
          return;
        }
        if (!canAccessGatewayTask(authenticated, timelineTask)) {
          forbidden(
            response,
            requestId,
            `Principal ${authenticated.principal.id} is not allowed to inspect timeline for task ${segments[2]}`
          );
          return;
        }
        const timeline = await env.sessionStore.listTimeline({
          taskId: segments[2]!
        });
        writeJson(response, requestId, 200, timeline);
        return;
      }

      if (segments.length === 4 && segments[0] === "api" && segments[1] === "tasks" && segments[3] === "artifacts") {
        if (method !== "GET") {
          methodNotAllowed(response, requestId, ["GET"], method);
          return;
        }
        if (!requirePermission("artifact.read")) {
          return;
        }
        const artifactTask = await env.sessionStore.getTask(segments[2]!);
        if (!artifactTask) {
          notFound(response, requestId, `Task ${segments[2]} not found`);
          return;
        }
        if (!canAccessGatewayTask(authenticated, artifactTask)) {
          forbidden(
            response,
            requestId,
            `Principal ${authenticated.principal.id} is not allowed to inspect artifacts for task ${segments[2]}`
          );
          return;
        }
        const artifacts = await env.artifactStore.listByTask(segments[2]!);
        writeJson(response, requestId, 200, artifacts);
        return;
      }

      notFound(response, requestId);
    } catch (error) {
      requestLog.error(
        {
          ...(taskId !== undefined ? { taskId } : {}),
          err: error instanceof Error ? error.message : String(error)
        },
        taskId !== undefined ? "task.failed" : "http.request.failed"
      );
      const errorResponse = toGatewayErrorResponse(error, requestId);
      writeJson(response, requestId, errorResponse.status, errorResponse.body);
    }
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    // Bind all interfaces so Docker port publishing works from the host.
    server.listen(effectiveConfig.port ?? 0, "0.0.0.0", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Failed to resolve diagnostic server address"));
        return;
      }

      resolve(address.port);
    });
  });

  return {
    env,
    port,
    taskController,
    taskEventHub,
    ...(sample ? { sample } : {}),
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((error?: Error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });
      cronScheduler?.stop();
      await taskController.shutdown();
      await env.issueAuditor.stop();
    }
  };
}

if (isDirectExecution(import.meta.url)) {
  const config = resolveGatewayServerConfig();
  const handle = await startGatewayDiagnosticServer(config);

  console.log(
    JSON.stringify(
        {
          listening: true,
          port: handle.port,
          auth: summarizeGatewayAuthConfig(resolveGatewayAuthConfig(config.auth)),
          sample: handle.sample
        },
      null,
      2
    )
  );
}
