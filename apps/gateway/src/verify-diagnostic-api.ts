import assert from "node:assert/strict";

import type { JsonObject } from "@engram/shared-types";

import { startGatewayDiagnosticServer } from "./diagnostic-server.js";
import { buildGatewayIssueAuditRunArtifactId } from "./gateway-issue-audit-run-artifact.js";
import {
  readGatewayIssueAuditLedger,
  writeGatewayIssueAuditLedger
} from "./gateway-issue-audit-ledger.js";

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

const originalFirstLiveGraceMs = process.env.ENGRAM_GATEWAY_EXECUTION_FIRST_LIVE_GRACE_MS;
const originalStaleLiveThresholdMs = process.env.ENGRAM_GATEWAY_EXECUTION_STALE_LIVE_THRESHOLD_MS;
const originalIssueAuditArtifactRetentionRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_RETENTION_RUNS;
const originalIssueAuditArtifactHistoryRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_HISTORY_RUNS;
const originalIssueAuditColdHistoryReconcileRetentionRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_RETENTION_RUNS;
const originalIssueAuditColdHistoryReconcileHistoryRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_HISTORY_RUNS;
const originalIssueAuditColdHistoryReconcileDryRunRetentionRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_RETENTION_RUNS;
const originalIssueAuditColdHistoryReconcileDryRunHistoryRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_HISTORY_RUNS;
const originalIssueAuditProvenanceTrailEntries = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_TRAIL_ENTRIES;
const originalIssueAuditProvenanceRollupBuckets = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_BUCKETS;
const originalIssueAuditProvenanceRollupHistorySegments = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_HISTORY_SEGMENTS;
process.env.ENGRAM_GATEWAY_EXECUTION_FIRST_LIVE_GRACE_MS = "150";
process.env.ENGRAM_GATEWAY_EXECUTION_STALE_LIVE_THRESHOLD_MS = "350";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_RETENTION_RUNS = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_HISTORY_RUNS = "2";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_RETENTION_RUNS = "2";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_HISTORY_RUNS = "3";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_RETENTION_RUNS = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_HISTORY_RUNS = "2";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_TRAIL_ENTRIES = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_BUCKETS = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_HISTORY_SEGMENTS = "2";

const handle = await startGatewayDiagnosticServer({
  port: 0,
  bootstrapSample: true
});

const learningRecords = handle.sample ? [
  {
    id: "learning_reflection_pending",
    kind: "reflection_record",
    status: "pending_approval",
    title: "Capture operator-visible reflection record",
    summary: "Promote repeated cold-history repair guidance into a reviewed learning path.",
    source: "issue_audit",
    approval: {
      status: "pending"
    },
    workspaceId: handle.sample.workspaceId,
    sessionId: handle.sample.analysisSessionId,
    taskId: handle.sample.analysisTaskId,
    artifactIds: [],
    tags: ["reflection", "operator"],
    createdAt: "2026-04-20T00:00:00.000Z",
    updatedAt: "2026-04-20T00:05:00.000Z"
  },
  {
    id: "learning_skill_candidate_approved",
    kind: "skill_crystallization_outcome",
    status: "approved",
    title: "Promote issue-audit recovery heuristic",
    summary: "A previously reviewed learning candidate has been approved for operator reuse.",
    source: "task_result",
    approvalStatus: "approved",
    workspaceId: handle.sample.workspaceId,
    sessionId: handle.sample.hybridSessionId,
    taskId: handle.sample.hybridTaskId,
    artifactIds: [],
    tags: ["promotion"],
    content: {
      outcome: "proposed",
      reason: "Repeated issue-audit recovery guidance can be reused as an operator skill.",
      sourceLearningRecordIds: ["learning_reflection_pending"],
      proposedSkill: {
        id: "skill/issue-audit/recovery-heuristic",
        name: "Issue Audit Recovery Heuristic",
        description: "Operator-reviewed recovery heuristic for issue-audit remediation.",
        version: "1.0.0",
        tags: ["issue-audit", "recovery"],
        enabled: false,
        loadedAt: "2026-04-20T00:10:00.000Z"
      },
      blockers: []
    },
    createdAt: "2026-04-19T23:55:00.000Z",
    updatedAt: "2026-04-20T00:10:00.000Z"
  }
] : [];

(handle.env.services as Record<string, unknown>).learningStore = {
  async list() {
    return learningRecords;
  },
  async listRecords() {
    return learningRecords;
  },
  async get(id: string) {
    return learningRecords.find((record) => record.id === id);
  },
  async getRecord(id: string) {
    return learningRecords.find((record) => record.id === id);
  }
};

const clearIssueLevelRepairSummary = async (taskId: string, issueId: string, options: {
  dropReconcileDetails?: boolean;
} = {}) => {
  const task = await handle.env.sessionStore.getTask(taskId);
  if (!task) {
    throw new Error("Expected task state to exist while downgrading repair summaries");
  }
  const metadata = JSON.parse(JSON.stringify(task.metadata ?? {})) as JsonObject;
  const observations = (
    typeof metadata.gatewayIssueObservations === "object"
    && metadata.gatewayIssueObservations !== null
  ) ? metadata.gatewayIssueObservations as Record<string, Record<string, unknown>> : {};
  const observation = (
    typeof observations[issueId] === "object"
    && observations[issueId] !== null
  ) ? observations[issueId]! : undefined;
  if (observation && "repairSummary" in observation) {
    delete observation.repairSummary;
  }
  metadata.gatewayIssueObservations = observations as unknown as JsonObject;
  await (handle.env.issueAuditor as unknown as {
    persistTaskState: (task: unknown) => Promise<void>;
  }).persistTaskState({
    ...task,
    metadata,
    updatedAt: handle.env.clock.now()
  });

  const ledger = await readGatewayIssueAuditLedger(handle.env);
  if (!ledger) {
    return;
  }

  const removedReconcileIds = new Set<string>();
  const reconcileDetails = Object.fromEntries(
    Object.entries(ledger.reconcileDetails ?? {}).filter(([reconcileId, detail]) => {
      const remove = options.dropReconcileDetails === true
        && detail.result.mutations.some((mutation) =>
          mutation.kind === "rebuild_issue_artifact" && mutation.issue.issueId === issueId
        );
      if (remove) {
        removedReconcileIds.add(reconcileId);
      }
      return !remove;
    })
  );

  await writeGatewayIssueAuditLedger(handle.env, {
    ...ledger,
    summary: {
      ...ledger.summary,
      repairSummary: {
        issueCount: 0,
        repairCount: 0,
        applyCount: 0,
        dryRunCount: 0,
        links: ledger.summary.repairSummary.links
      }
    },
    recentReconciles: (ledger.recentReconciles ?? []).filter((entry) => !removedReconcileIds.has(entry.reconcileId)),
    reconcileDetails
  });
};

const restoreIssueReconcileDetail = async (detail: {
  operation: { reconcileId: string };
  result: unknown;
}) => {
  const ledger = await readGatewayIssueAuditLedger(handle.env);
  if (!ledger) {
    throw new Error("Expected issue-audit ledger to exist while restoring reconcile details");
  }

  await writeGatewayIssueAuditLedger(handle.env, {
    ...ledger,
    reconcileDetails: {
      ...(ledger.reconcileDetails ?? {}),
      [detail.operation.reconcileId]: detail as never
    }
  });
};

try {
  const baseUrl = `http://127.0.0.1:${handle.port}`;
  const fetchJson = async (
    path: string,
    init?: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
    }
  ) => {
    const response = await fetch(`${baseUrl}${path}`, init);
    assert(response.headers.get("x-request-id"), `Expected ${path} responses to expose x-request-id`);
    return {
      status: response.status,
      body: await response.json()
    };
  };
  const pollTask = async (
    taskId: string,
    predicate: (task: { status: string; result?: { status: string } }) => boolean,
    description: string
  ) => {
    for (let attempt = 0; attempt < 800; attempt += 1) {
      const response = await fetchJson(`/api/tasks/${taskId}`);
      const task = response.body as {
        status: string;
        result?: { status: string };
      };
      if (predicate(task)) {
        return task;
      }
      await sleep(25);
    }

    throw new Error(`Timed out waiting for ${description}`);
  };
  const pollExecutionRun = async <T>(
    taskId: string,
    select: (body: unknown) => T | undefined,
    description: string
  ) => {
    for (let attempt = 0; attempt < 800; attempt += 1) {
      const response = await fetchJson(`/api/execution-runs?taskId=${taskId}`);
      const selected = select(response.body);
      if (selected !== undefined) {
        return selected;
      }
      await sleep(25);
    }

    throw new Error(`Timed out waiting for ${description}`);
  };
  const pollJsonPath = async <T>(
    path: string,
    select: (body: unknown) => T | undefined,
    description: string
  ) => {
    for (let attempt = 0; attempt < 800; attempt += 1) {
      const response = await fetchJson(path);
      const selected = select(response.body);
      if (selected !== undefined) {
        return selected;
      }
      await sleep(25);
    }

    throw new Error(`Timed out waiting for ${description}`);
  };

  const healthResponse = await fetch(`${baseUrl}/health`);
  assert(healthResponse.headers.get("x-request-id"), "Expected health responses to expose x-request-id");
  const health = await healthResponse.json();
  assert.equal(health.status, "healthy", "Expected diagnostic server health endpoint to report healthy");

  const readyResponse = await fetch(`${baseUrl}/ready`);
  assert(readyResponse.headers.get("x-request-id"), "Expected ready responses to expose x-request-id");
  const ready = await readyResponse.json() as {
    status: string;
    readiness: {
      status: string;
      checks: Array<{ name: string; status: string }>;
    };
  };
  assert.equal(readyResponse.status, 200, "Expected readiness endpoint to report ready status for the default development path");
  assert.equal(ready.status, "ready", "Expected readiness payload to report ready status");
  assert(ready.readiness.checks.some((check) => check.name === "memory"), "Expected readiness payload to expose memory checks");

  const adminPageResponse = await fetch(`${baseUrl}/admin`);
  assert(adminPageResponse.headers.get("x-request-id"), "Expected operator-shell responses to expose x-request-id");
  assert(adminPageResponse.headers.get("content-type")?.includes("text/html"), "Expected operator-shell responses to return HTML");
  const adminPageHtml = await adminPageResponse.text();
  assert(adminPageHtml.includes("Engram Operator Console"), "Expected operator shell HTML to expose the operator console title");
  assert(adminPageHtml.includes("/api/admin/overview"), "Expected operator shell HTML to reference the admin overview data source");
  assert(adminPageHtml.includes("Action Workspace"), "Expected operator shell HTML to expose the action workspace");
  assert(adminPageHtml.includes("Audit Operations"), "Expected operator shell HTML to expose audit operations");
  assert(adminPageHtml.includes("Execution Run Inspection"), "Expected operator shell HTML to expose execution run inspection");
  assert(adminPageHtml.includes("Artifact Detail"), "Expected operator shell HTML to expose artifact detail inspection");
  assert(adminPageHtml.includes("Learning Record Detail"), "Expected operator shell HTML to expose learning detail inspection");

  const authMeResponse = await fetch(`${baseUrl}/api/auth/me`);
  assert(authMeResponse.headers.get("x-request-id"), "Expected auth-self responses to expose x-request-id");
  const authMe = await authMeResponse.json() as {
    auth: { enabled: boolean; mode: string };
    principal: { id: string; roles: string[] };
  };
  assert.equal(authMe.auth.enabled, false, "Expected auth-self endpoint to report disabled auth mode");
  assert.equal(authMe.auth.mode, "disabled", "Expected auth-self endpoint to report disabled auth mode");
  assert.equal(authMe.principal.id, "gateway-development", "Expected auth-self endpoint to expose the dev principal");
  assert(authMe.principal.roles.includes("admin"), "Expected dev principal to retain admin capabilities");

  const stateResponse = await fetch(`${baseUrl}/api/state`);
  assert(stateResponse.headers.get("x-request-id"), "Expected state responses to expose x-request-id");
  const state = await stateResponse.json() as {
    workspaceIds: string[];
    taskCount: number;
    auth: {
      enabled: boolean;
      principalCount: number;
    };
    memory: {
      backend: string;
      mode: string;
      status: string;
      available: boolean;
      degradedOperations: {
        readCount: number;
        writeCount: number;
        syncCount: number;
      };
    };
    runtime: {
      deploymentPreference: string;
      composeRole: string;
      sandbox: {
        defaultBackend: string;
        strongIsolation: boolean;
      };
    };
    operations: {
      readiness: {
        status: string;
      };
      release: {
        installMode: string;
      };
      logs: {
        level: string;
      };
    };
    visibility: {
      scope: string;
    };
    execution?: {
      total: number;
      completed: number;
      liveTracked: number;
      healthyActive: number;
      waitingForLiveActive: number;
      staleActive: number;
      runningWithoutLive: number;
      healthPolicy: {
        firstLiveEventGraceMs: number;
        staleLiveEventThresholdMs: number;
      };
    };
    taskControl: {
      processingEnabled: boolean;
      concurrency: number;
      asyncTaskCount: number;
    };
    taskEventStreams: {
      trackedTaskCount: number;
      activeSubscriberCount: number;
    };
    activeExecutionRuns?: Array<{ runId: string }>;
    learning?: {
      availability: string;
      total: number;
      pendingApprovalCount: number;
      approvedCount: number;
      linkedTaskCount: number;
    };
    issueAudit?: {
      enabled: boolean;
      runCount: number;
      currentlyDetectedCount: number;
      historicalCount: number;
      artifactRetentionRuns: number;
      artifactHistoryRuns: number;
      reconcileArtifactRetentionRuns: number;
      reconcileArtifactHistoryRuns: number;
      reconcileDryRunArtifactRetentionRuns: number;
      reconcileDryRunArtifactHistoryRuns: number;
      provenanceRollupBuckets: number;
      provenanceRollupHistorySegments: number;
      retainedArtifactCount: number;
      archivedArtifactCount: number;
      prunedArtifactCount: number;
      reconcileCount: number;
      reconcileApplyCount: number;
      reconcileDryRunCount: number;
      reconcileRetainedArtifactCount: number;
      reconcileArchivedArtifactCount: number;
      reconcilePrunedArtifactCount: number;
      reconcileApplyRetainedArtifactCount: number;
      reconcileApplyArchivedArtifactCount: number;
      reconcileApplyPrunedArtifactCount: number;
      reconcileDryRunRetainedArtifactCount: number;
      reconcileDryRunArchivedArtifactCount: number;
      reconcileDryRunPrunedArtifactCount: number;
      coldHistory: {
        status: string;
        issueCount: number;
        artifactCount: number;
        orphanArtifactCount: number;
        missingArtifactCount: number;
        mismatchedArtifactCount: number;
        archivedSegmentCount: number;
        archivedEntryCount: number;
        sampleIssues: Array<unknown>;
        sampleArtifacts: Array<unknown>;
        links?: {
          integrity?: string;
          integrityV1?: string;
          reconciles?: string;
          reconcilesV1?: string;
          reconcileMutations?: string;
          reconcileMutationsV1?: string;
        };
      };
      lastReconcileId?: string;
      lastReconcileDryRun?: boolean;
      lastReconcileArtifactId?: string;
      lastReconcileLinks?: {
        self: string;
        artifact: string;
        list: string;
        listV1: string;
      };
      lastAppliedReconcileId?: string;
      lastAppliedReconcileArtifactId?: string;
      lastAppliedReconcileLinks?: {
        self: string;
        artifact: string;
      };
      lastRunId?: string;
      lastRunArtifactId?: string;
      lastRunLinks?: {
        self: string;
        artifact: string;
      };
    };
    sample?: {
      workspaceId: string;
      analysisSessionId: string;
      analysisTaskId: string;
      hybridTaskId: string;
    };
  };
  assert(state.workspaceIds.includes("workspace_main"), "Expected state endpoint to include workspace_main");
  assert((state.taskCount ?? 0) >= 4, "Expected state endpoint to expose the bootstrapped task count");
  assert.equal(state.auth.enabled, false, "Expected state endpoint to expose disabled auth mode");
  assert.equal(state.auth.principalCount, 0, "Expected state endpoint to hide configured principals when auth is disabled");
  assert.equal(state.visibility.scope, "all", "Expected disabled-auth state responses to expose all-visible scope");
  assert((state.execution?.total ?? 0) >= 2, "Expected state endpoint to expose execution-run summary counts");
  assert((state.execution?.completed ?? 0) >= 2, "Expected state endpoint to expose completed execution-run counts");
  assert((state.execution?.liveTracked ?? 0) >= 2, "Expected state endpoint to expose persisted live execution audit counts");
  assert.equal(state.execution?.healthPolicy.firstLiveEventGraceMs, 150, "Expected state execution summaries to expose configured first-live grace thresholds");
  assert.equal(state.execution?.healthPolicy.staleLiveEventThresholdMs, 350, "Expected state execution summaries to expose configured stale-live thresholds");
  assert.equal(state.execution?.healthyActive ?? 0, 0, "Expected bootstrapped state endpoint to expose zero healthy active execution runs");
  assert.equal(state.execution?.waitingForLiveActive ?? 0, 0, "Expected bootstrapped state endpoint to expose zero waiting-for-live execution runs");
  assert.equal(state.execution?.staleActive ?? 0, 0, "Expected bootstrapped state endpoint to expose zero stale active execution runs");
  assert.equal(state.execution?.runningWithoutLive ?? 0, 0, "Expected bootstrapped state endpoint to expose zero active runs without live telemetry");
  assert.equal(state.activeExecutionRuns?.length ?? 0, 0, "Expected bootstrapped state endpoint to expose zero active execution runs");
  assert.equal(state.issueAudit?.enabled, true, "Expected state endpoint to expose enabled issue auditing");
  assert((state.issueAudit?.runCount ?? 0) >= 1, "Expected state endpoint to expose issue auditor run counts");
  assert.equal(state.issueAudit?.currentlyDetectedCount ?? 0, 0, "Expected bootstrapped state endpoint to expose zero currently detected issues");
  assert.equal(state.issueAudit?.artifactRetentionRuns, 1, "Expected state endpoint to expose the configured issue-audit artifact retention window");
  assert.equal(state.issueAudit?.artifactHistoryRuns, 2, "Expected state endpoint to expose the configured issue-audit artifact history window");
  assert.equal(state.issueAudit?.reconcileArtifactRetentionRuns, 2, "Expected state endpoint to expose the configured cold-history reconcile retention window");
  assert.equal(state.issueAudit?.reconcileArtifactHistoryRuns, 3, "Expected state endpoint to expose the configured cold-history reconcile history window");
  assert.equal(state.issueAudit?.reconcileDryRunArtifactRetentionRuns, 1, "Expected state endpoint to expose the configured cold-history dry-run reconcile retention window");
  assert.equal(state.issueAudit?.reconcileDryRunArtifactHistoryRuns, 2, "Expected state endpoint to expose the configured cold-history dry-run reconcile history window");
  assert.equal(state.issueAudit?.provenanceRollupBuckets, 1, "Expected state endpoint to expose the configured issue-audit rollup retention window");
  assert.equal(state.issueAudit?.provenanceRollupHistorySegments, 2, "Expected state endpoint to expose the configured issue-audit rollup-history retention window");
  assert.equal(state.issueAudit?.retainedArtifactCount, 1, "Expected state endpoint to retain exactly one latest issue-audit artifact under retention=1");
  assert((state.issueAudit?.archivedArtifactCount ?? 0) >= 0, "Expected bootstrapped state endpoint to expose archived issue-audit artifact counts");
  assert.equal(state.issueAudit?.prunedArtifactCount, 0, "Expected bootstrapped state endpoint to expose zero pruned issue-audit artifacts before additional runs");
  assert.equal(state.issueAudit?.reconcileCount, 0, "Expected bootstrapped state endpoint to start without recorded reconcile operations");
  assert.equal(state.issueAudit?.reconcileApplyCount, 0, "Expected bootstrapped state endpoint to start without applied reconcile operations");
  assert.equal(state.issueAudit?.reconcileDryRunCount, 0, "Expected bootstrapped state endpoint to start without dry-run reconcile operations");
  assert.equal(state.issueAudit?.reconcileRetainedArtifactCount, 0, "Expected bootstrapped state endpoint to start without retained reconcile artifacts");
  assert.equal(state.issueAudit?.reconcileArchivedArtifactCount, 0, "Expected bootstrapped state endpoint to start without archived reconcile artifacts");
  assert.equal(state.issueAudit?.reconcilePrunedArtifactCount, 0, "Expected bootstrapped state endpoint to start without pruned reconcile artifacts");
  assert.equal(state.issueAudit?.reconcileApplyRetainedArtifactCount, 0, "Expected bootstrapped state endpoint to start without retained applied reconcile artifacts");
  assert.equal(state.issueAudit?.reconcileDryRunRetainedArtifactCount, 0, "Expected bootstrapped state endpoint to start without retained dry-run reconcile artifacts");
  assert.equal(state.issueAudit?.coldHistory.issueCount, 0, "Expected bootstrapped state endpoint to expose zero cold-history issues before compaction occurs");
  assert.equal(state.issueAudit?.coldHistory.artifactCount, 0, "Expected bootstrapped state endpoint to expose zero cold-history artifacts before compaction occurs");
  assert.equal(state.issueAudit?.coldHistory.missingArtifactCount, 0, "Expected bootstrapped state endpoint to expose zero missing cold-history artifacts");
  assert.equal(state.issueAudit?.coldHistory.mismatchedArtifactCount, 0, "Expected bootstrapped state endpoint to expose zero mismatched cold-history artifacts");
  assert.equal(state.issueAudit?.coldHistory.status, "idle", "Expected bootstrapped state endpoint to mark cold-history telemetry idle");
  assert.equal(state.issueAudit?.coldHistory.sampleIssues.length, 0, "Expected bootstrapped state endpoint to expose zero sampled cold-history issues");
  assert.equal(state.issueAudit?.coldHistory.sampleArtifacts.length, 0, "Expected bootstrapped state endpoint to expose zero sampled cold-history artifacts");
  assert.equal(state.issueAudit?.coldHistory.links?.integrity, "/api/admin/issue-audit/cold-history/integrity", "Expected bootstrapped state endpoint to expose a cold-history integrity drill-down link");
  assert.equal(state.issueAudit?.coldHistory.links?.integrityV1, "/api/v1/admin/issue-audit/cold-history/integrity", "Expected bootstrapped state endpoint to expose a v1 cold-history integrity drill-down link");
  assert.equal(state.issueAudit?.coldHistory.links?.reconciles, "/api/admin/issue-audit/cold-history/reconciles", "Expected bootstrapped state endpoint to expose a cold-history reconcile-history link");
  assert.equal(state.issueAudit?.coldHistory.links?.reconcilesV1, "/api/v1/admin/issue-audit/cold-history/reconciles", "Expected bootstrapped state endpoint to expose a v1 cold-history reconcile-history link");
  const idleColdHistoryIntegrityResponse = await fetchJson(state.issueAudit!.coldHistory.links!.integrity!);
  const idleColdHistoryIntegrity = idleColdHistoryIntegrityResponse.body as {
    query: { kind?: string };
    page: { total: number };
    summary: { status: string; links?: { integrityV1?: string } };
    items: Array<unknown>;
  };
  assert.equal(idleColdHistoryIntegrityResponse.status, 200, "Expected bootstrapped cold-history integrity drill-down requests to succeed");
  assert.equal(idleColdHistoryIntegrity.summary.status, "idle", "Expected bootstrapped cold-history integrity drill-down requests to retain idle status");
  assert.equal(idleColdHistoryIntegrity.page.total, 0, "Expected bootstrapped cold-history integrity drill-down requests to expose zero anomaly rows");
  const idleColdHistoryIntegrityV1Response = await fetchJson(`${idleColdHistoryIntegrity.summary.links!.integrityV1!}?kind=artifact`);
  const idleColdHistoryIntegrityV1 = idleColdHistoryIntegrityV1Response.body as {
    query: { kind?: string };
    page: { total: number };
  };
  assert.equal(idleColdHistoryIntegrityV1Response.status, 200, "Expected bootstrapped v1 cold-history integrity drill-down requests to succeed");
  assert.equal(idleColdHistoryIntegrityV1.query.kind, "artifact", "Expected bootstrapped v1 cold-history integrity drill-down requests to retain kind filters");
  assert.equal(idleColdHistoryIntegrityV1.page.total, 0, "Expected bootstrapped v1 cold-history integrity drill-down requests to expose zero anomaly rows");
  const idleColdHistoryReconcileResponse = await fetchJson("/api/admin/issue-audit/cold-history/reconcile", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      dryRun: true
    })
  });
  const idleColdHistoryReconcile = idleColdHistoryReconcileResponse.body as {
    operation: {
      reconcileId: string;
      dryRun: boolean;
      artifactId?: string;
      result: { mutationCount: number };
      links: {
        self: string;
        artifact: string;
        list: string;
        listV1: string;
        integrity: string;
        integrityV1: string;
      };
    };
    request: { dryRun: boolean };
    before: { status: string };
    after: { status: string };
    result: { rebuiltIssueArtifacts: number; deletedOrphanArtifacts: number; mutations: Array<unknown> };
    artifact?: { artifactId: string; createdAt: string };
    links: {
      self: string;
      artifact: string;
      list: string;
      listV1: string;
      integrity: string;
      integrityV1: string;
    };
  };
  assert.equal(idleColdHistoryReconcileResponse.status, 200, "Expected bootstrapped cold-history reconcile dry-runs to succeed");
  assert(idleColdHistoryReconcile.operation.reconcileId, "Expected bootstrapped cold-history reconcile dry-runs to expose an operation id");
  assert.equal(idleColdHistoryReconcile.request.dryRun, true, "Expected bootstrapped cold-history reconcile dry-runs to retain the dryRun flag");
  assert.equal(idleColdHistoryReconcile.operation.dryRun, true, "Expected bootstrapped cold-history reconcile dry-runs to retain dryRun on the operation record");
  assert.equal(idleColdHistoryReconcile.before.status, "idle", "Expected bootstrapped cold-history reconcile dry-runs to expose idle pre-state");
  assert.equal(idleColdHistoryReconcile.after.status, "idle", "Expected bootstrapped cold-history reconcile dry-runs to expose idle post-state");
  assert.equal(idleColdHistoryReconcile.result.rebuiltIssueArtifacts, 0, "Expected bootstrapped cold-history reconcile dry-runs to rebuild no artifacts");
  assert.equal(idleColdHistoryReconcile.result.deletedOrphanArtifacts, 0, "Expected bootstrapped cold-history reconcile dry-runs to delete no orphan artifacts");
  assert.equal(idleColdHistoryReconcile.result.mutations.length, 0, "Expected bootstrapped cold-history reconcile dry-runs to report zero mutations");
  assert.equal(idleColdHistoryReconcile.operation.result.mutationCount, 0, "Expected bootstrapped cold-history reconcile dry-runs to expose zero mutation counts on operation records");
  assert.equal(idleColdHistoryReconcile.links.integrity, "/api/admin/issue-audit/cold-history/integrity", "Expected bootstrapped cold-history reconcile responses to expose integrity links");
  assert.equal(idleColdHistoryReconcile.links.list, "/api/admin/issue-audit/cold-history/reconciles", "Expected bootstrapped cold-history reconcile responses to expose reconcile-history links");
  assert.equal(idleColdHistoryReconcile.links.self, idleColdHistoryReconcile.operation.links.self, "Expected bootstrapped cold-history reconcile responses to align detail links with operation links");
  assert.equal(idleColdHistoryReconcile.artifact?.artifactId, idleColdHistoryReconcile.operation.artifactId, "Expected bootstrapped cold-history reconcile responses to expose artifact metadata");
  const idleColdHistoryReconcileListResponse = await fetchJson(`${idleColdHistoryReconcile.links.list}?dryRun=true`);
  const idleColdHistoryReconcileList = idleColdHistoryReconcileListResponse.body as {
    query: { dryRun?: boolean };
    page: { total: number };
    summary: { links?: { reconcilesV1?: string; reconcileMutationsV1?: string } };
    items: Array<{
      reconcileId: string;
      dryRun: boolean;
      result: { mutationCount: number };
      links: { self: string; artifact: string };
    }>;
  };
  assert.equal(idleColdHistoryReconcileListResponse.status, 200, "Expected bootstrapped cold-history reconcile-history requests to succeed");
  assert.equal(idleColdHistoryReconcileList.query.dryRun, true, "Expected bootstrapped cold-history reconcile-history requests to retain dryRun filters");
  assert(idleColdHistoryReconcileList.items.some((entry) => entry.reconcileId === idleColdHistoryReconcile.operation.reconcileId && entry.result.mutationCount === 0), "Expected bootstrapped cold-history reconcile-history requests to include the dry-run operation");
  assert.equal(idleColdHistoryReconcileList.summary.links?.reconcilesV1, "/api/v1/admin/issue-audit/cold-history/reconciles", "Expected bootstrapped cold-history reconcile-history summaries to expose v1 list links");
  const idleColdHistoryReconcileDetailResponse = await fetchJson(`/api/admin/issue-audit/cold-history/reconciles/${encodeURIComponent(idleColdHistoryReconcile.operation.reconcileId)}`);
  const idleColdHistoryReconcileDetail = idleColdHistoryReconcileDetailResponse.body as {
    operation: { reconcileId: string; dryRun: boolean; artifactId?: string };
    artifact?: { artifactId: string };
    links: { artifact: string; list: string };
    result: { mutations: Array<unknown> };
  };
  assert.equal(idleColdHistoryReconcileDetailResponse.status, 200, "Expected bootstrapped cold-history reconcile detail requests to succeed");
  assert.equal(idleColdHistoryReconcileDetail.operation.reconcileId, idleColdHistoryReconcile.operation.reconcileId, "Expected bootstrapped cold-history reconcile detail requests to retain the operation id");
  assert.equal(idleColdHistoryReconcileDetail.operation.dryRun, true, "Expected bootstrapped cold-history reconcile detail requests to retain the dryRun flag");
  assert.equal(idleColdHistoryReconcileDetail.artifact?.artifactId, idleColdHistoryReconcile.operation.artifactId, "Expected bootstrapped cold-history reconcile detail requests to expose the report artifact id");
  assert.equal(idleColdHistoryReconcileDetail.links.list, idleColdHistoryReconcile.links.list, "Expected bootstrapped cold-history reconcile detail requests to reuse reconcile-history links");
  const idleColdHistoryReconcileArtifactResponse = await fetchJson(idleColdHistoryReconcile.links.artifact);
  const idleColdHistoryReconcileArtifact = idleColdHistoryReconcileArtifactResponse.body as {
    artifact: {
      id: string;
      metadata?: {
        gatewayIssueAuditColdHistoryReconcile?: boolean;
        reconcileId?: string;
      };
      content?: string;
    };
  };
  assert.equal(idleColdHistoryReconcileArtifactResponse.status, 200, "Expected bootstrapped cold-history reconcile artifact detail requests to succeed");
  assert.equal(idleColdHistoryReconcileArtifact.artifact.id, idleColdHistoryReconcile.operation.artifactId, "Expected bootstrapped cold-history reconcile artifact detail requests to return the referenced artifact");
  assert.equal(idleColdHistoryReconcileArtifact.artifact.metadata?.gatewayIssueAuditColdHistoryReconcile, true, "Expected bootstrapped cold-history reconcile artifacts to be explicitly marked");
  assert.equal(idleColdHistoryReconcileArtifact.artifact.metadata?.reconcileId, idleColdHistoryReconcile.operation.reconcileId, "Expected bootstrapped cold-history reconcile artifacts to retain the operation id");
  assert(idleColdHistoryReconcileArtifact.artifact.content?.includes(idleColdHistoryReconcile.operation.reconcileId), "Expected bootstrapped cold-history reconcile artifact payloads to include the operation id");
  assert(state.issueAudit?.lastRunId, "Expected state endpoint to expose the latest issue-audit run id");
  assert(state.issueAudit?.lastRunArtifactId, "Expected state endpoint to expose the latest issue-audit artifact id");
  assert.equal(state.issueAudit?.lastRunLinks?.self, `/api/v1/admin/issue-audit/runs/${encodeURIComponent(state.issueAudit!.lastRunId!)}`, "Expected state endpoint to expose a latest issue-audit detail link");
  assert.equal(state.issueAudit?.lastRunLinks?.artifact, `/api/v1/artifacts/${encodeURIComponent(state.issueAudit!.lastRunArtifactId!)}`, "Expected state endpoint to expose a latest issue-audit artifact link");
  assert(state.sample, "Expected state endpoint to expose bootstrapped sample metadata");
  assert.equal(state.memory.backend, "memory", "Expected state endpoint to expose the in-memory backend in default diagnostics mode");
  assert.equal(state.memory.mode, "in_memory", "Expected state endpoint to describe the in-memory memory mode");
  assert.equal(state.memory.status, "healthy", "Expected state endpoint to report healthy memory status for the in-memory backend");
  assert.equal(state.memory.available, true, "Expected state endpoint to mark the in-memory backend as available");
  assert.equal(state.memory.degradedOperations.readCount, 0, "Expected state endpoint to start with zero degraded memory reads");
  assert.equal(state.memory.degradedOperations.writeCount, 0, "Expected state endpoint to start with zero degraded memory writes");
  assert.equal(state.memory.degradedOperations.syncCount, 0, "Expected state endpoint to start with zero degraded memory sync operations");
  assert.equal(state.taskControl.processingEnabled, true, "Expected state endpoint to expose task control status");
  assert.equal(state.taskControl.concurrency, 1, "Expected default task control concurrency to be 1");
  assert(
    state.taskEventStreams.trackedTaskCount >= 2,
    "Expected bootstrapped execution tasks to pre-register live task event streams"
  );
  assert.equal(state.taskEventStreams.activeSubscriberCount, 0, "Expected bootstrapped state to start without active task stream subscribers");
  assert.equal(state.learning?.availability, "available", "Expected state endpoint to expose the mock learning store availability");
  assert.equal(state.learning?.total, 2, "Expected state endpoint to expose two visible learning records");
  assert.equal(state.learning?.pendingApprovalCount, 1, "Expected state endpoint to count one pending learning approval");
  assert.equal(state.learning?.approvedCount, 1, "Expected state endpoint to count one approved learning record");
  assert.equal(state.learning?.linkedTaskCount, 2, "Expected state endpoint to count task-linked learning records");
  assert.equal(state.operations.readiness.status, "ready", "Expected state endpoint to expose readiness status");
  assert.equal(state.operations.release.installMode, "linked", "Expected state endpoint to expose linked install mode");
  assert.equal(state.operations.logs.level, "info", "Expected state endpoint to expose log level");

  const adminOverviewResponse = await fetch(`${baseUrl}/api/admin/overview`);
  assert(
    adminOverviewResponse.headers.get("x-request-id"),
    "Expected admin-overview responses to expose x-request-id"
  );
  const adminOverview = await adminOverviewResponse.json() as any;
  assert.equal(adminOverview.auth.enabled, false, "Expected admin overview to report disabled auth mode");
  assert.equal(adminOverview.auth.principalCount, 0, "Expected admin overview to expose zero configured principals");
  assert.equal(adminOverview.memory.backend, "memory", "Expected admin overview to expose the in-memory backend in default diagnostics mode");
  assert.equal(adminOverview.memory.mode, "in_memory", "Expected admin overview to describe the in-memory memory mode");
  assert.equal(adminOverview.memory.status, "healthy", "Expected admin overview to report healthy memory status for the in-memory backend");
  assert.equal(adminOverview.memory.available, true, "Expected admin overview to mark the in-memory backend as available");
  assert.equal(adminOverview.memory.degradedOperations.readCount, 0, "Expected admin overview to start with zero degraded memory reads");
  assert.equal(adminOverview.memory.degradedOperations.writeCount, 0, "Expected admin overview to start with zero degraded memory writes");
  assert.equal(adminOverview.memory.degradedOperations.syncCount, 0, "Expected admin overview to start with zero degraded memory sync operations");
  assert.equal(adminOverview.runtime.deploymentPreference, "bare_metal_gateway", "Expected admin overview to declare bare-metal gateway as the default deploy path");
  assert.equal(adminOverview.runtime.composeRole, "optional_full_stack_regression", "Expected admin overview to describe compose as an optional regression path");
  assert.equal(adminOverview.runtime.sandbox.defaultBackend, "local", "Expected admin overview to expose local as the default sandbox backend");
  assert.equal(adminOverview.runtime.sandbox.strongIsolation, false, "Expected admin overview to expose that the default local sandbox is not strong isolation");
  assert.equal(adminOverview.operations.readiness.status, "ready", "Expected admin overview to expose readiness status");
  assert.equal(adminOverview.operations.release.installMode, "linked", "Expected admin overview to expose linked install mode");
  assert.equal(adminOverview.operations.recovery.recoveredTaskCount, 0, "Expected bootstrapped admin overview to start without recovered tasks");
  assert(
    adminOverview.execution.total >= 2,
    "Expected admin overview to expose execution-run summary counts"
  );
  assert(
    adminOverview.execution.liveTracked >= 2,
    "Expected admin overview to expose persisted live execution audit counts"
  );
  assert.equal(adminOverview.execution.healthPolicy.firstLiveEventGraceMs, 150, "Expected admin overview to expose configured first-live grace thresholds");
  assert.equal(adminOverview.execution.healthPolicy.staleLiveEventThresholdMs, 350, "Expected admin overview to expose configured stale-live thresholds");
  assert.equal(adminOverview.execution.healthyActive, 0, "Expected bootstrapped admin overview to expose zero healthy active execution runs");
  assert.equal(adminOverview.execution.waitingForLiveActive, 0, "Expected bootstrapped admin overview to expose zero waiting-for-live execution runs");
  assert.equal(adminOverview.execution.staleActive, 0, "Expected bootstrapped admin overview to expose zero stale active execution runs");
  assert.equal(adminOverview.activeExecutionRuns.length, 0, "Expected bootstrapped admin overview to expose zero active execution runs");
  assert.equal(adminOverview.issues.total, 0, "Expected healthy bootstrapped sample to expose zero debug issues");
  assert.equal(adminOverview.learning.availability, "available", "Expected admin overview to expose the mock learning store availability");
  assert.equal(adminOverview.learning.total, 2, "Expected admin overview to expose two visible learning records");
  assert.equal(adminOverview.learning.pendingApprovalCount, 1, "Expected admin overview to expose one pending learning approval");
  assert.equal(adminOverview.learning.approvedCount, 1, "Expected admin overview to expose one approved learning record");
  assert.equal(adminOverview.learning.linkedTaskCount, 2, "Expected admin overview to count task-linked learning records");
  assert.equal(adminOverview.learning.links.list, "/api/admin/learning", "Expected admin overview to expose the learning list drilldown path");
  assert.equal(adminOverview.issueAudit?.enabled, true, "Expected admin overview to expose enabled issue auditing");
  assert((adminOverview.issueAudit?.runCount ?? 0) >= 1, "Expected admin overview to expose issue auditor run counts");
  assert.equal(adminOverview.issueAudit?.artifactRetentionRuns, 1, "Expected admin overview to expose the configured issue-audit artifact retention window");
  assert.equal(adminOverview.issueAudit?.artifactHistoryRuns, 2, "Expected admin overview to expose the configured issue-audit artifact history window");
  assert.equal(adminOverview.issueAudit?.reconcileArtifactRetentionRuns, 2, "Expected admin overview to expose the configured cold-history reconcile retention window");
  assert.equal(adminOverview.issueAudit?.reconcileArtifactHistoryRuns, 3, "Expected admin overview to expose the configured cold-history reconcile history window");
  assert.equal(adminOverview.issueAudit?.reconcileDryRunArtifactRetentionRuns, 1, "Expected admin overview to expose the configured cold-history dry-run reconcile retention window");
  assert.equal(adminOverview.issueAudit?.reconcileDryRunArtifactHistoryRuns, 2, "Expected admin overview to expose the configured cold-history dry-run reconcile history window");
  assert.equal(adminOverview.issueAudit?.provenanceRollupBuckets, 1, "Expected admin overview to expose the configured issue-audit rollup retention window");
  assert.equal(adminOverview.issueAudit?.provenanceRollupHistorySegments, 2, "Expected admin overview to expose the configured issue-audit rollup-history retention window");
  assert.equal(adminOverview.issueAudit?.retainedArtifactCount, 1, "Expected admin overview to retain exactly one latest issue-audit artifact under retention=1");
  assert.equal(adminOverview.issueAudit?.prunedArtifactCount, 0, "Expected bootstrapped admin overview to expose zero pruned issue-audit artifacts before additional runs");
  assert.equal(adminOverview.issueAudit?.reconcileCount, 1, "Expected admin overview to count the initial bootstrapped reconcile operation");
  assert.equal(adminOverview.issueAudit?.reconcileApplyCount, 0, "Expected admin overview to start without applied reconcile operations during bootstrapped dry-run coverage");
  assert.equal(adminOverview.issueAudit?.reconcileDryRunCount, 1, "Expected admin overview to count the bootstrapped dry-run reconcile operation");
  assert.equal(adminOverview.issueAudit?.reconcileRetainedArtifactCount, 1, "Expected admin overview to retain the latest reconcile report artifact");
  assert.equal(adminOverview.issueAudit?.reconcileArchivedArtifactCount, 0, "Expected bootstrapped admin overview to expose zero archived reconcile artifacts before overflow");
  assert.equal(adminOverview.issueAudit?.reconcilePrunedArtifactCount, 0, "Expected bootstrapped admin overview to expose zero pruned reconcile artifacts before overflow");
  assert.equal(adminOverview.issueAudit?.reconcileApplyRetainedArtifactCount, 0, "Expected admin overview to expose zero retained applied reconcile artifacts before any apply operations");
  assert.equal(adminOverview.issueAudit?.reconcileDryRunRetainedArtifactCount, 1, "Expected admin overview to expose the retained dry-run reconcile artifact");
  assert.equal(adminOverview.issueAudit?.coldHistory.issueCount, 0, "Expected bootstrapped admin overview to expose zero cold-history issues before compaction occurs");
  assert.equal(adminOverview.issueAudit?.coldHistory.artifactCount, 0, "Expected bootstrapped admin overview to expose zero cold-history artifacts before compaction occurs");
  assert.equal(adminOverview.issueAudit?.coldHistory.missingArtifactCount, 0, "Expected bootstrapped admin overview to expose zero missing cold-history artifacts");
  assert.equal(adminOverview.issueAudit?.coldHistory.mismatchedArtifactCount, 0, "Expected bootstrapped admin overview to expose zero mismatched cold-history artifacts");
  assert.equal(adminOverview.issueAudit?.coldHistory.status, "idle", "Expected bootstrapped admin overview to mark cold-history telemetry idle");
  assert.equal(adminOverview.issueAudit?.coldHistory.sampleIssues.length, 0, "Expected bootstrapped admin overview to expose zero sampled cold-history issues");
  assert.equal(adminOverview.issueAudit?.coldHistory.sampleArtifacts.length, 0, "Expected bootstrapped admin overview to expose zero sampled cold-history artifacts");
  assert.equal(adminOverview.issueAudit?.coldHistory.links?.integrity, "/api/admin/issue-audit/cold-history/integrity", "Expected bootstrapped admin overview to expose a cold-history integrity drill-down link");
  assert(adminOverview.issueAudit?.lastRunId, "Expected admin overview to expose the latest issue-audit run id");
  assert(adminOverview.issueAudit?.lastRunArtifactId, "Expected admin overview to expose the latest issue-audit artifact id");
  assert.equal(adminOverview.issueAudit?.lastRunLinks?.self, `/api/v1/admin/issue-audit/runs/${encodeURIComponent(adminOverview.issueAudit!.lastRunId!)}`, "Expected admin overview to expose a latest issue-audit detail link");
  assert.equal(adminOverview.issueAudit?.lastRunLinks?.artifact, `/api/v1/artifacts/${encodeURIComponent(adminOverview.issueAudit!.lastRunArtifactId!)}`, "Expected admin overview to expose a latest issue-audit artifact link");
  assert.equal(adminOverview.issueAudit?.lastReconcileId, idleColdHistoryReconcile.operation.reconcileId, "Expected admin overview to expose the latest cold-history reconcile operation id");
  assert.equal(adminOverview.issueAudit?.lastReconcileDryRun, true, "Expected admin overview to expose the latest cold-history reconcile dryRun flag");
  assert.equal(adminOverview.issueAudit?.lastReconcileArtifactId, idleColdHistoryReconcile.operation.artifactId, "Expected admin overview to expose the latest cold-history reconcile artifact id");
  assert.equal(adminOverview.issueAudit?.lastReconcileLinks?.self, idleColdHistoryReconcile.operation.links.self, "Expected admin overview to expose the latest cold-history reconcile detail link");
  assert.equal(adminOverview.issueAudit?.lastAppliedReconcileId, undefined, "Expected admin overview to omit last-applied reconcile links before any apply operations run");
  assert(
    adminOverview.summary.taskCount >= 4,
    "Expected admin overview to expose the bootstrapped task count"
  );
  assert(
    adminOverview.summary.unattributedTaskCount >= 4,
    "Expected unauthenticated sample tasks to be counted as unattributed in admin overview"
  );
  assert(adminOverview.recentTasks.length > 0, "Expected admin overview to expose recent tasks");
  assert(
    adminOverview.recentTasks.some((task: any) => typeof (task as { orchestrationMode?: unknown }).orchestrationMode === "string"),
    "Expected admin overview recent tasks to expose orchestration summaries"
  );
  assert(
    (adminOverview.orchestration?.planThenExecuteCount ?? 0) >= 1,
    "Expected admin overview to expose orchestration fleet counts"
  );
  assert(
    adminOverview.recentTasks.some((task: any) => typeof (task as { orchestrationSummary?: unknown }).orchestrationSummary === "string"),
    "Expected admin overview recent tasks to expose orchestration narrative summaries"
  );
  assert(adminOverview.recentExecutionRuns.length > 0, "Expected admin overview to expose recent execution runs");
  assert.equal(adminOverview.recentIssues.length, 0, "Expected healthy bootstrapped sample to expose zero recent issues");
  assert.equal(adminOverview.recentLearnings.length, 2, "Expected admin overview to expose recent learning records");
  assert.equal(adminOverview.recentLearnings[0]?.id, "learning_skill_candidate_approved", "Expected admin overview to sort recent learnings by latest update");

  const learningListResponse = await fetchJson("/api/admin/learning?limit=10");
  const learningList = learningListResponse.body as {
    summary: {
      availability: string;
      total: number;
      pendingApprovalCount: number;
      approvedCount: number;
    };
    page: {
      returned: number;
    };
    items: Array<{
      id: string;
      taskId?: string;
      approvalStatus: string;
    }>;
  };
  assert.equal(learningListResponse.status, 200, "Expected admin learning list requests to succeed");
  assert.equal(learningList.summary.availability, "available", "Expected admin learning list requests to expose the mock learning store availability");
  assert.equal(learningList.summary.total, 2, "Expected admin learning list requests to expose two records");
  assert.equal(learningList.summary.pendingApprovalCount, 1, "Expected admin learning list requests to count one pending approval");
  assert.equal(learningList.summary.approvedCount, 1, "Expected admin learning list requests to count one approved record");
  assert.equal(learningList.page.returned, 2, "Expected admin learning list requests to return both records");
  assert.equal(learningList.items[0]?.id, "learning_skill_candidate_approved", "Expected admin learning list requests to order records by latest update");
  assert.equal(learningList.items[1]?.approvalStatus, "pending", "Expected admin learning list requests to normalize approval status");

  const learningDetailResponse = await fetchJson("/api/admin/learning/learning_reflection_pending");
  const learningDetail = learningDetailResponse.body as {
    learning: {
      id: string;
      taskId?: string;
      approvalStatus: string;
    };
    related: {
      task?: {
        id: string;
      };
      artifacts: Array<unknown>;
    };
    raw?: {
      title?: string;
    };
  };
  assert.equal(learningDetailResponse.status, 200, "Expected admin learning detail requests to succeed");
  assert.equal(learningDetail.learning.id, "learning_reflection_pending", "Expected admin learning detail requests to retain the requested learning id");
  assert.equal(learningDetail.learning.taskId, state.sample!.analysisTaskId, "Expected admin learning detail requests to expose the linked task id");
  assert.equal(learningDetail.learning.approvalStatus, "pending", "Expected admin learning detail requests to normalize pending approval");
  assert.equal(learningDetail.related.task?.id, state.sample!.analysisTaskId, "Expected admin learning detail requests to expose the related task link");
  assert.equal(learningDetail.related.artifacts.length, 0, "Expected admin learning detail requests to expose zero related artifacts for the mock record");
  assert.equal(learningDetail.raw?.title, "Capture operator-visible reflection record", "Expected admin learning detail requests to retain the raw learning payload");

  const skillLearningDetailResponse = await fetchJson("/api/admin/learning/learning_skill_candidate_approved");
  const skillLearningDetail = skillLearningDetailResponse.body as {
    skill?: {
      lifecycle: string;
      proposed?: {
        id: string;
        enabled: boolean;
      };
      sourceLearningRecordIds: string[];
      blockers: string[];
    };
    availableActions?: string[];
  };
  assert.equal(skillLearningDetailResponse.status, 200, "Expected admin skill learning detail requests to succeed");
  assert.equal(skillLearningDetail.skill?.lifecycle, "approved", "Expected admin skill learning detail to expose normalized skill lifecycle");
  assert.equal(skillLearningDetail.skill?.proposed?.id, "skill/issue-audit/recovery-heuristic", "Expected admin skill learning detail to expose the proposed skill id");
  assert.equal(skillLearningDetail.skill?.proposed?.enabled, false, "Expected admin skill learning detail to expose proposed skill enabled state");
  assert.deepEqual(skillLearningDetail.skill?.sourceLearningRecordIds, ["learning_reflection_pending"], "Expected admin skill learning detail to expose source learning links");
  assert.deepEqual(skillLearningDetail.skill?.blockers, [], "Expected admin skill learning detail to expose blockers");
  assert(skillLearningDetail.availableActions?.includes("apply"), "Expected approved skill learning records to expose the promote action");

  const taskControlResponse = await fetch(`${baseUrl}/api/control/state`);
  assert(
    taskControlResponse.headers.get("x-request-id"),
    "Expected control-state responses to expose x-request-id"
  );
  const taskControl = await taskControlResponse.json() as {
    visibility?: {
      scope?: string;
    };
    summary: {
      processingEnabled: boolean;
      concurrency: number;
      asyncTaskCount: number;
    };
    eventStreams: {
      trackedTaskCount: number;
      activeSubscriberCount?: number;
    };
    execution: {
      summary: {
        total: number;
        liveTracked: number;
        runningWithoutLive: number;
        healthyActive: number;
        waitingForLiveActive: number;
        staleActive: number;
        healthPolicy: {
          firstLiveEventGraceMs: number;
          staleLiveEventThresholdMs: number;
        };
      };
      activeRuns: Array<{ runId: string }>;
    };
    issueAudit?: {
      enabled: boolean;
      runCount: number;
      currentlyDetectedCount: number;
      historicalCount: number;
      artifactRetentionRuns: number;
      artifactHistoryRuns: number;
      reconcileArtifactRetentionRuns: number;
      reconcileArtifactHistoryRuns: number;
      reconcileDryRunArtifactRetentionRuns: number;
      reconcileDryRunArtifactHistoryRuns: number;
      provenanceRollupBuckets: number;
      provenanceRollupHistorySegments: number;
      retainedArtifactCount: number;
      archivedArtifactCount: number;
      prunedArtifactCount: number;
      reconcileCount: number;
      reconcileApplyCount: number;
      reconcileDryRunCount: number;
      reconcileRetainedArtifactCount: number;
      reconcileArchivedArtifactCount: number;
      reconcilePrunedArtifactCount: number;
      reconcileApplyRetainedArtifactCount: number;
      reconcileApplyArchivedArtifactCount: number;
      reconcileApplyPrunedArtifactCount: number;
      reconcileDryRunRetainedArtifactCount: number;
      reconcileDryRunArchivedArtifactCount: number;
      reconcileDryRunPrunedArtifactCount: number;
      coldHistory: {
        status: string;
        issueCount: number;
        artifactCount: number;
        missingArtifactCount: number;
        mismatchedArtifactCount: number;
        sampleIssues: Array<unknown>;
        sampleArtifacts: Array<unknown>;
        links?: {
          integrity?: string;
          integrityV1?: string;
        };
      };
      lastReconcileId?: string;
      lastReconcileDryRun?: boolean;
      lastReconcileArtifactId?: string;
      lastReconcileLinks?: {
        self: string;
        artifact: string;
        list: string;
        listV1: string;
      };
      lastAppliedReconcileId?: string;
      lastAppliedReconcileArtifactId?: string;
      lastAppliedReconcileLinks?: {
        self: string;
        artifact: string;
      };
      lastRunId?: string;
      lastRunArtifactId?: string;
      lastRunLinks?: {
        self: string;
        artifact: string;
      };
    };
  };
  assert.equal(taskControl.summary.processingEnabled, true, "Expected control-state endpoint to report processing enabled");
  assert.equal(taskControl.summary.asyncTaskCount, 0, "Expected bootstrapped sync sample tasks to not count as async tasks");
  assert(
    taskControl.eventStreams.trackedTaskCount >= 2,
    "Expected control-state event summary to expose pre-captured execution task streams"
  );
  assert(taskControl.execution.summary.total >= 2, "Expected control-state execution telemetry to expose execution summary totals");
  assert(taskControl.execution.summary.liveTracked >= 2, "Expected control-state execution telemetry to expose persisted live capture counts");
  assert.equal(taskControl.execution.summary.healthPolicy.firstLiveEventGraceMs, 150, "Expected control-state execution telemetry to expose configured first-live grace thresholds");
  assert.equal(taskControl.execution.summary.healthPolicy.staleLiveEventThresholdMs, 350, "Expected control-state execution telemetry to expose configured stale-live thresholds");
  assert.equal(taskControl.execution.summary.healthyActive, 0, "Expected bootstrapped control-state to expose zero healthy active execution runs");
  assert.equal(taskControl.execution.summary.waitingForLiveActive, 0, "Expected bootstrapped control-state to expose zero waiting-for-live execution runs");
  assert.equal(taskControl.execution.summary.staleActive, 0, "Expected bootstrapped control-state to expose zero stale active execution runs");
  assert.equal(taskControl.execution.summary.runningWithoutLive, 0, "Expected bootstrapped control-state to expose zero active runs without live capture");
  assert.equal(taskControl.execution.activeRuns.length, 0, "Expected bootstrapped control-state to expose zero active execution runs");
  assert.equal(taskControl.visibility?.scope, "all", "Expected disabled-auth control-state responses to expose all-visible scope");
  assert.equal(taskControl.issueAudit?.enabled, true, "Expected control-state to expose enabled issue auditing");
  assert((taskControl.issueAudit?.runCount ?? 0) >= 1, "Expected control-state to expose issue auditor run counts");
  assert.equal(taskControl.issueAudit?.artifactRetentionRuns, 1, "Expected control-state to expose the configured issue-audit artifact retention window");
  assert.equal(taskControl.issueAudit?.artifactHistoryRuns, 2, "Expected control-state to expose the configured issue-audit artifact history window");
  assert.equal(taskControl.issueAudit?.reconcileArtifactRetentionRuns, 2, "Expected control-state to expose the configured cold-history reconcile retention window");
  assert.equal(taskControl.issueAudit?.reconcileArtifactHistoryRuns, 3, "Expected control-state to expose the configured cold-history reconcile history window");
  assert.equal(taskControl.issueAudit?.reconcileDryRunArtifactRetentionRuns, 1, "Expected control-state to expose the configured cold-history dry-run reconcile retention window");
  assert.equal(taskControl.issueAudit?.reconcileDryRunArtifactHistoryRuns, 2, "Expected control-state to expose the configured cold-history dry-run reconcile history window");
  assert.equal(taskControl.issueAudit?.provenanceRollupBuckets, 1, "Expected control-state to expose the configured issue-audit rollup retention window");
  assert.equal(taskControl.issueAudit?.provenanceRollupHistorySegments, 2, "Expected control-state to expose the configured issue-audit rollup-history retention window");
  assert.equal(taskControl.issueAudit?.retainedArtifactCount, 1, "Expected control-state to retain exactly one latest issue-audit artifact under retention=1");
  assert.equal(taskControl.issueAudit?.prunedArtifactCount, 0, "Expected bootstrapped control-state to expose zero pruned issue-audit artifacts before additional runs");
  assert.equal(taskControl.issueAudit?.reconcileCount, 1, "Expected control-state to count the initial cold-history reconcile operation");
  assert.equal(taskControl.issueAudit?.reconcileApplyCount, 0, "Expected control-state to start without applied reconcile operations during bootstrapped dry-run coverage");
  assert.equal(taskControl.issueAudit?.reconcileDryRunCount, 1, "Expected control-state to count the bootstrapped dry-run reconcile operation");
  assert.equal(taskControl.issueAudit?.reconcileRetainedArtifactCount, 1, "Expected control-state to retain the latest reconcile report artifact");
  assert.equal(taskControl.issueAudit?.reconcileArchivedArtifactCount, 0, "Expected bootstrapped control-state to expose zero archived reconcile artifacts before overflow");
  assert.equal(taskControl.issueAudit?.reconcilePrunedArtifactCount, 0, "Expected bootstrapped control-state to expose zero pruned reconcile artifacts before overflow");
  assert.equal(taskControl.issueAudit?.reconcileApplyRetainedArtifactCount, 0, "Expected control-state to expose zero retained applied reconcile artifacts before any apply operations");
  assert.equal(taskControl.issueAudit?.reconcileDryRunRetainedArtifactCount, 1, "Expected control-state to expose the retained dry-run reconcile artifact");
  assert.equal(taskControl.issueAudit?.coldHistory.issueCount, 0, "Expected bootstrapped control-state to expose zero cold-history issues before compaction occurs");
  assert.equal(taskControl.issueAudit?.coldHistory.artifactCount, 0, "Expected bootstrapped control-state to expose zero cold-history artifacts before compaction occurs");
  assert.equal(taskControl.issueAudit?.coldHistory.missingArtifactCount, 0, "Expected bootstrapped control-state to expose zero missing cold-history artifacts");
  assert.equal(taskControl.issueAudit?.coldHistory.mismatchedArtifactCount, 0, "Expected bootstrapped control-state to expose zero mismatched cold-history artifacts");
  assert.equal(taskControl.issueAudit?.coldHistory.status, "idle", "Expected bootstrapped control-state to mark cold-history telemetry idle");
  assert.equal(taskControl.issueAudit?.coldHistory.sampleIssues.length, 0, "Expected bootstrapped control-state to expose zero sampled cold-history issues");
  assert.equal(taskControl.issueAudit?.coldHistory.sampleArtifacts.length, 0, "Expected bootstrapped control-state to expose zero sampled cold-history artifacts");
  assert.equal(taskControl.issueAudit?.coldHistory.links?.integrity, "/api/admin/issue-audit/cold-history/integrity", "Expected bootstrapped control-state to expose a cold-history integrity drill-down link");
  assert(taskControl.issueAudit?.lastRunId, "Expected control-state to expose the latest issue-audit run id");
  assert(taskControl.issueAudit?.lastRunArtifactId, "Expected control-state to expose the latest issue-audit artifact id");
  assert.equal(taskControl.issueAudit?.lastRunLinks?.self, `/api/v1/admin/issue-audit/runs/${encodeURIComponent(taskControl.issueAudit!.lastRunId!)}`, "Expected control-state to expose a latest issue-audit detail link");
  assert.equal(taskControl.issueAudit?.lastReconcileId, idleColdHistoryReconcile.operation.reconcileId, "Expected control-state to expose the latest cold-history reconcile operation id");
  assert.equal(taskControl.issueAudit?.lastReconcileDryRun, true, "Expected control-state to expose the latest cold-history reconcile dryRun flag");
  assert.equal(taskControl.issueAudit?.lastReconcileArtifactId, idleColdHistoryReconcile.operation.artifactId, "Expected control-state to expose the latest cold-history reconcile artifact id");
  assert.equal(taskControl.issueAudit?.lastReconcileLinks?.self, idleColdHistoryReconcile.operation.links.self, "Expected control-state to expose the latest cold-history reconcile detail link");
  assert.equal(taskControl.issueAudit?.lastAppliedReconcileId, undefined, "Expected control-state to omit last-applied reconcile links before any apply operations run");
  assert.equal(taskControl.issueAudit?.lastRunLinks?.artifact, `/api/v1/artifacts/${encodeURIComponent(taskControl.issueAudit!.lastRunArtifactId!)}`, "Expected control-state to expose a latest issue-audit artifact link");
  const initialIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
  const initialIssueAuditSnapshot = initialIssueAuditSnapshotResponse.body as {
    summary: { enabled: boolean; runCount: number };
    recentRuns: Array<{ runId: string }>;
  };
  assert.equal(initialIssueAuditSnapshotResponse.status, 200, "Expected diagnostic issue-audit snapshot requests to succeed");
  assert.equal(initialIssueAuditSnapshot.summary.enabled, true, "Expected diagnostic issue-audit snapshots to expose enabled auditing");
  assert((initialIssueAuditSnapshot.summary.runCount ?? 0) >= 1, "Expected diagnostic issue-audit snapshots to expose run counts");
  const initialIssueAuditRunsResponse = await fetchJson("/api/v1/admin/issue-audit/runs?limit=5");
  const initialIssueAuditRuns = initialIssueAuditRunsResponse.body as {
    page: { returned: number; total: number };
    items: Array<{ runId: string }>;
  };
  assert.equal(initialIssueAuditRunsResponse.status, 200, "Expected diagnostic issue-audit run-list requests to succeed");
  assert((initialIssueAuditRuns.page.returned ?? 0) >= 1, "Expected diagnostic issue-audit run-list requests to return recent runs");
  let latestIdleColdHistoryReconcile = idleColdHistoryReconcile;
  for (let extraReconcileIndex = 0; extraReconcileIndex < 3; extraReconcileIndex += 1) {
    const extraIdleColdHistoryReconcileResponse = await fetchJson("/api/admin/issue-audit/cold-history/reconcile", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        dryRun: true
      })
    });
    assert.equal(extraIdleColdHistoryReconcileResponse.status, 200, "Expected additional bootstrapped cold-history reconcile dry-runs to succeed for retention coverage");
    latestIdleColdHistoryReconcile = extraIdleColdHistoryReconcileResponse.body as typeof idleColdHistoryReconcile;
  }
  const retainedReconcileStateResponse = await fetchJson("/api/state");
  const retainedReconcileState = retainedReconcileStateResponse.body as typeof state;
  assert.equal(retainedReconcileState.issueAudit?.reconcileCount, 4, "Expected state endpoint to count bootstrapped cold-history reconcile history");
  assert.equal(retainedReconcileState.issueAudit?.reconcileApplyCount, 0, "Expected state endpoint to keep bootstrapped reconcile history entirely in dry-run mode");
  assert.equal(retainedReconcileState.issueAudit?.reconcileDryRunCount, 4, "Expected state endpoint to count bootstrapped dry-run reconcile history");
  assert.equal(retainedReconcileState.issueAudit?.reconcileRetainedArtifactCount, 1, "Expected state endpoint to retain only the configured dry-run reconcile artifact count");
  assert.equal(retainedReconcileState.issueAudit?.reconcileArchivedArtifactCount, 1, "Expected state endpoint to archive one dry-run reconcile artifact inside the dry-run history window");
  assert.equal(retainedReconcileState.issueAudit?.reconcilePrunedArtifactCount, 2, "Expected state endpoint to prune dry-run reconcile artifacts beyond the configured dry-run history window");
  assert.equal(retainedReconcileState.issueAudit?.reconcileDryRunRetainedArtifactCount, 1, "Expected state endpoint to expose retained dry-run reconcile artifact counts");
  assert.equal(retainedReconcileState.issueAudit?.reconcileDryRunArchivedArtifactCount, 1, "Expected state endpoint to expose archived dry-run reconcile artifact counts");
  assert.equal(retainedReconcileState.issueAudit?.reconcileDryRunPrunedArtifactCount, 2, "Expected state endpoint to expose pruned dry-run reconcile artifact counts");
  assert.equal(retainedReconcileState.issueAudit?.lastReconcileId, latestIdleColdHistoryReconcile.operation.reconcileId, "Expected state endpoint to expose the latest reconcile operation after retention overflow");
  assert.equal(retainedReconcileState.issueAudit?.lastReconcileArtifactId, latestIdleColdHistoryReconcile.operation.artifactId, "Expected state endpoint to expose the latest reconcile artifact after retention overflow");
  assert.equal(retainedReconcileState.issueAudit?.lastReconcileLinks?.self, latestIdleColdHistoryReconcile.operation.links.self, "Expected state endpoint to expose the latest reconcile detail link after retention overflow");
  assert.equal(retainedReconcileState.issueAudit?.lastAppliedReconcileId, undefined, "Expected state endpoint to keep last-applied reconcile absent when only dry-run operations execute");
  const retainedReconcileAdminOverviewResponse = await fetchJson("/api/admin/overview");
  const retainedReconcileAdminOverview = retainedReconcileAdminOverviewResponse.body as typeof adminOverview;
  assert.equal(retainedReconcileAdminOverview.issueAudit?.reconcileCount, 4, "Expected admin overview to count bootstrapped cold-history reconcile history");
  assert.equal(retainedReconcileAdminOverview.issueAudit?.reconcileDryRunCount, 4, "Expected admin overview to count bootstrapped dry-run reconcile history");
  assert.equal(retainedReconcileAdminOverview.issueAudit?.reconcileRetainedArtifactCount, 1, "Expected admin overview to retain only the configured dry-run reconcile artifact count");
  assert.equal(retainedReconcileAdminOverview.issueAudit?.reconcileArchivedArtifactCount, 1, "Expected admin overview to archive one dry-run reconcile artifact inside the dry-run history window");
  assert.equal(retainedReconcileAdminOverview.issueAudit?.reconcilePrunedArtifactCount, 2, "Expected admin overview to prune dry-run reconcile artifacts beyond the configured dry-run history window");
  assert.equal(retainedReconcileAdminOverview.issueAudit?.lastReconcileId, latestIdleColdHistoryReconcile.operation.reconcileId, "Expected admin overview to expose the latest reconcile operation after retention overflow");
  assert.equal(retainedReconcileAdminOverview.issueAudit?.lastAppliedReconcileId, undefined, "Expected admin overview to keep last-applied reconcile absent when only dry-run operations execute");
  const retainedReconcileControlStateResponse = await fetchJson("/api/control/state");
  const retainedReconcileControlState = retainedReconcileControlStateResponse.body as typeof taskControl;
  assert.equal(retainedReconcileControlState.issueAudit?.reconcileCount, 4, "Expected control-state to count bootstrapped cold-history reconcile history");
  assert.equal(retainedReconcileControlState.issueAudit?.reconcileDryRunCount, 4, "Expected control-state to count bootstrapped dry-run reconcile history");
  assert.equal(retainedReconcileControlState.issueAudit?.reconcileRetainedArtifactCount, 1, "Expected control-state to retain only the configured dry-run reconcile artifact count");
  assert.equal(retainedReconcileControlState.issueAudit?.reconcileArchivedArtifactCount, 1, "Expected control-state to archive one dry-run reconcile artifact inside the dry-run history window");
  assert.equal(retainedReconcileControlState.issueAudit?.reconcilePrunedArtifactCount, 2, "Expected control-state to prune dry-run reconcile artifacts beyond the configured dry-run history window");
  assert.equal(retainedReconcileControlState.issueAudit?.lastReconcileId, latestIdleColdHistoryReconcile.operation.reconcileId, "Expected control-state to expose the latest reconcile operation after retention overflow");
  assert.equal(retainedReconcileControlState.issueAudit?.lastAppliedReconcileId, undefined, "Expected control-state to keep last-applied reconcile absent when only dry-run operations execute");
  const manualIssueAuditRunResponse = await fetchJson("/api/admin/issue-audit/run", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      scope: "all",
      reason: "diagnostic-api manual issue audit"
    })
  });
  const manualIssueAuditRun = manualIssueAuditRunResponse.body as {
    run: {
      runId: string;
      trigger: string;
      scope: string;
      artifactId?: string;
      durationMs: number;
      scannedTaskCount: number;
      introducedIssueCount: number;
      archivedIssueCount: number;
      topIssueCodes: Array<{ code: string; count: number }>;
      links: {
        self: string;
        artifact: string;
      };
    };
    summary: { total: number };
    tasks: Array<{ taskId: string }>;
    codes: Array<{ code: string; count: number }>;
    artifact?: { artifactId: string; createdAt: string };
    links: { self: string; artifact: string };
  };
  assert.equal(manualIssueAuditRunResponse.status, 201, "Expected legacy manual issue-audit run creation to succeed");
  assert.equal(manualIssueAuditRun.run.trigger, "manual", "Expected legacy manual issue-audit runs to record a manual trigger");
  assert.equal(manualIssueAuditRun.run.scope, "all", "Expected legacy manual issue-audit runs to retain all-task scope");
  assert(manualIssueAuditRun.run.artifactId, "Expected legacy manual issue-audit runs to expose a dossier artifact id");
  assert((manualIssueAuditRun.run.durationMs ?? 0) >= 0, "Expected legacy manual issue-audit runs to expose duration");
  assert((manualIssueAuditRun.run.scannedTaskCount ?? 0) >= 4, "Expected legacy manual issue-audit runs to rescan the bootstrapped tasks");
  assert.equal(manualIssueAuditRun.run.introducedIssueCount, 0, "Expected healthy manual issue-audit runs to introduce no issues");
  assert.equal(manualIssueAuditRun.run.archivedIssueCount, 0, "Expected healthy manual issue-audit runs to archive no issues");
  assert.equal(manualIssueAuditRun.summary.total, 0, "Expected healthy manual issue-audit runs to report zero issues");
  assert((manualIssueAuditRun.tasks.length ?? 0) >= 4, "Expected legacy manual issue-audit runs to expose scanned task records");
  assert.equal(manualIssueAuditRun.codes.length, 0, "Expected healthy manual issue-audit runs to expose no issue-code breakdown");
  assert.equal(manualIssueAuditRun.run.topIssueCodes.length, 0, "Expected healthy manual issue-audit runs to expose no top issue codes");
  assert.equal(manualIssueAuditRun.run.links.self, `/api/v1/admin/issue-audit/runs/${encodeURIComponent(manualIssueAuditRun.run.runId)}`, "Expected legacy manual issue-audit runs to expose a self link");
  assert.equal(manualIssueAuditRun.run.links.artifact, `/api/v1/artifacts/${encodeURIComponent(manualIssueAuditRun.run.artifactId!)}`, "Expected legacy manual issue-audit runs to expose an artifact link");
  assert.equal(manualIssueAuditRun.links.self, manualIssueAuditRun.run.links.self, "Expected legacy manual issue-audit detail payloads to align their self links");
  assert.equal(manualIssueAuditRun.links.artifact, manualIssueAuditRun.run.links.artifact, "Expected legacy manual issue-audit detail payloads to align their artifact links");
  assert.equal(manualIssueAuditRun.artifact?.artifactId, manualIssueAuditRun.run.artifactId, "Expected legacy manual issue-audit detail payloads to expose artifact metadata");
  const manualIssueAuditArtifactResponse = await fetchJson(manualIssueAuditRun.links.artifact);
  const manualIssueAuditArtifact = manualIssueAuditArtifactResponse.body as {
    artifact: {
      id: string;
      metadata?: {
        gatewayIssueAuditRunDossier?: boolean;
        runId?: string;
      };
      content?: string;
    };
  };
  assert.equal(manualIssueAuditArtifactResponse.status, 200, "Expected legacy issue-audit dossier artifact detail requests to succeed");
  assert.equal(manualIssueAuditArtifact.artifact.id, manualIssueAuditRun.artifact?.artifactId, "Expected legacy issue-audit dossier artifact detail requests to return the referenced artifact");
  assert.equal(manualIssueAuditArtifact.artifact.metadata?.gatewayIssueAuditRunDossier, true, "Expected legacy issue-audit dossier artifacts to be explicitly marked");
  assert.equal(manualIssueAuditArtifact.artifact.metadata?.runId, manualIssueAuditRun.run.runId, "Expected legacy issue-audit dossier artifacts to retain the run id");
  assert(manualIssueAuditArtifact.artifact.content?.includes(manualIssueAuditRun.run.runId), "Expected legacy issue-audit dossier artifact payloads to include the run id");
  const manualIssueAuditRunDetailResponse = await fetchJson(`/api/admin/issue-audit/runs/${encodeURIComponent(manualIssueAuditRun.run.runId)}`);
  const manualIssueAuditRunDetail = manualIssueAuditRunDetailResponse.body as {
    run: { runId: string; trigger: string; scope: string; artifactId?: string; links: { self: string; artifact: string } };
    summary: { total: number };
    tasks: Array<{ taskId: string }>;
    artifact?: { artifactId: string };
    links: { self: string; artifact: string };
  };
  assert.equal(manualIssueAuditRunDetailResponse.status, 200, "Expected legacy issue-audit run detail requests to succeed");
  assert.equal(manualIssueAuditRunDetail.run.runId, manualIssueAuditRun.run.runId, "Expected legacy issue-audit run detail to retain the manual run id");
  assert.equal(manualIssueAuditRunDetail.run.trigger, "manual", "Expected legacy issue-audit run detail to retain the manual trigger");
  assert.equal(manualIssueAuditRunDetail.run.scope, "all", "Expected legacy issue-audit run detail to retain all-task scope");
  assert.equal(manualIssueAuditRunDetail.run.artifactId, manualIssueAuditRun.run.artifactId, "Expected legacy issue-audit run detail to retain the artifact id");
  assert.equal(manualIssueAuditRunDetail.summary.total, 0, "Expected legacy issue-audit run detail to report zero healthy issues");
  assert.equal(manualIssueAuditRunDetail.tasks.length, manualIssueAuditRun.tasks.length, "Expected legacy issue-audit run detail to retain the scanned task set");
  assert.equal(manualIssueAuditRunDetail.artifact?.artifactId, manualIssueAuditRun.run.artifactId, "Expected legacy issue-audit run detail to expose artifact metadata");
  assert.equal(manualIssueAuditRunDetail.links.self, manualIssueAuditRun.run.links.self, "Expected legacy issue-audit run detail to retain the self link");
  assert.equal(manualIssueAuditRunDetail.links.artifact, manualIssueAuditRun.run.links.artifact, "Expected legacy issue-audit run detail to retain the artifact link");

  const workspaceSnapshotResponse = await fetch(`${baseUrl}/api/workspaces/${state.sample!.workspaceId}`);
  assert(
    workspaceSnapshotResponse.headers.get("x-request-id"),
    "Expected workspace snapshot responses to expose x-request-id"
  );
  const workspaceSnapshot = await workspaceSnapshotResponse.json() as {
    summary: { taskCount: number; artifactCount: number; timelineEventCount: number };
    visibility?: { scope?: string };
  };
  assert(
    workspaceSnapshot.summary.taskCount >= 4,
    "Expected workspace snapshot endpoint to expose bootstrapped tasks"
  );
  assert(
    workspaceSnapshot.summary.artifactCount > 0,
    "Expected workspace snapshot endpoint to expose persisted artifacts"
  );
  assert.equal(workspaceSnapshot.visibility?.scope, "all", "Expected workspace snapshots to expose all-visible scope in disabled auth mode");

  const sessionSnapshotResponse = await fetch(`${baseUrl}/api/sessions/${state.sample!.analysisSessionId}`);
  assert(
    sessionSnapshotResponse.headers.get("x-request-id"),
    "Expected session snapshot responses to expose x-request-id"
  );
  const sessionSnapshot = await sessionSnapshotResponse.json() as {
    taskTree: Array<{ children: unknown[] }>;
    summary: { taskCount: number };
    visibility?: { scope?: string };
  };
  assert.equal(sessionSnapshot.summary.taskCount, 2, "Expected analysis session snapshot to include parent and child");
  assert.equal(sessionSnapshot.taskTree[0]?.children.length, 1, "Expected analysis session task tree to show one child");
  assert.equal(sessionSnapshot.visibility?.scope, "all", "Expected session snapshots to expose all-visible scope in disabled auth mode");

  const taskResponse = await fetch(`${baseUrl}/api/tasks/${state.sample!.analysisTaskId}`);
  assert(taskResponse.headers.get("x-request-id"), "Expected task detail responses to expose x-request-id");
  const task = await taskResponse.json() as {
    id: string;
    status: string;
  };
  assert.equal(task.id, state.sample!.analysisTaskId, "Expected task endpoint to return the requested task");
  assert.equal(task.status, "completed", "Expected task endpoint to return a completed analysis task");

  const analysisEventsResponse = await fetch(`${baseUrl}/api/tasks/${state.sample!.analysisTaskId}/events`);
  assert(
    analysisEventsResponse.headers.get("x-request-id"),
    "Expected task-events responses to expose x-request-id"
  );
  const analysisEvents = await analysisEventsResponse.json() as {
    terminal: boolean;
    persisted: boolean;
    artifactId?: string;
    events: Array<{ source: string; type: string }>;
  };
  assert.equal(analysisEvents.terminal, true, "Expected completed analysis task event log to be terminal");
  assert.equal(analysisEvents.persisted, true, "Expected task-events endpoint to persist a task event log");
  assert(analysisEvents.artifactId, "Expected task-events endpoint to expose a persisted log artifact id");
  assert(
    analysisEvents.events.some((event) => event.source === "timeline" && event.type === "timeline.task_created"),
    "Expected task-events endpoint to replay timeline task_created events"
  );
  assert(
    analysisEvents.events.some((event) => event.source === "task_result" && event.type === "task.result"),
    "Expected task-events endpoint to replay task result events"
  );

  const analysisTimeline = await fetch(`${baseUrl}/api/tasks/${state.sample!.analysisTaskId}/timeline`).then((response) =>
    response.json()
  ) as Array<{ eventType: string }>;
  assert(
    analysisTimeline.some((event) => event.eventType === "planner_completed"),
    "Expected analysis timeline endpoint to expose planner_completed"
  );

  const hybridArtifacts = await fetch(`${baseUrl}/api/tasks/${state.sample!.hybridTaskId}/artifacts`).then((response) =>
    response.json()
  ) as Array<{ kind: string }>;
  assert(
    hybridArtifacts.some((artifact) => artifact.kind === "file"),
    "Expected hybrid artifacts endpoint to expose execution file artifacts"
  );
  assert(
    hybridArtifacts.some((artifact) => artifact.kind === "report"),
    "Expected hybrid artifacts endpoint to expose report artifacts"
  );

  const hybridTaskDetail = await fetch(`${baseUrl}/api/tasks/${state.sample!.hybridTaskId}`).then((response) =>
    response.json()
  ) as {
    executionRuns?: Array<{ id: string }>;
  };
  const hybridRunId = hybridTaskDetail.executionRuns?.[0]?.id;
  assert(hybridRunId, "Expected hybrid task detail to expose an execution run id");

  const executionRunListResponse = await fetch(`${baseUrl}/api/execution-runs?taskId=${state.sample!.hybridTaskId}`);
  assert(
    executionRunListResponse.headers.get("x-request-id"),
    "Expected execution-run list responses to expose x-request-id"
  );
  const executionRunList = await executionRunListResponse.json() as {
    visibility?: { scope?: string };
    summary: { total: number; liveTracked: number };
    runs: Array<{
      runId: string;
      target: { kind: string };
      eventSource: string;
      live?: { artifactId: string; capturedEventCount: number };
    }>;
  };
  assert.equal(executionRunList.visibility?.scope, "all", "Expected execution-run lists to expose all-visible scope in disabled auth mode");
  assert.equal(executionRunList.summary.total, 1, "Expected hybrid task execution-run list to contain exactly one run");
  assert.equal(executionRunList.summary.liveTracked, 1, "Expected hybrid execution-run summary to expose one persisted live capture");
  assert.equal(executionRunList.runs[0]?.runId, hybridRunId, "Expected execution-run list to expose the hybrid run");
  assert.equal(executionRunList.runs[0]?.target.kind, "opencode", "Expected execution-run list to expose the opencode target");
  assert.equal(executionRunList.runs[0]?.eventSource, "result", "Expected completed execution-run lists to expose result-backed event sources");
  assert(
    (executionRunList.runs[0]?.live?.capturedEventCount ?? 0) > 0,
    "Expected execution-run lists to expose persisted live execution capture summaries"
  );
  const filteredExecutionRunListResponse = await fetch(`${baseUrl}/api/execution-runs?taskId=${state.sample!.hybridTaskId}&health=terminal&eventSource=result&activeOnly=false`);
  const filteredExecutionRunList = await filteredExecutionRunListResponse.json() as {
    summary: { total: number };
    runs: Array<{ runId: string; health: string; eventSource: string }>;
  };
  assert.equal(filteredExecutionRunList.summary.total, 1, "Expected execution-run filtering by health/eventSource/activeOnly to retain the completed hybrid run");
  assert.equal(filteredExecutionRunList.runs[0]?.runId, hybridRunId, "Expected filtered execution-run lists to expose the hybrid run id");
  assert.equal(filteredExecutionRunList.runs[0]?.health, "terminal", "Expected filtered execution-run lists to expose terminal health");
  assert.equal(filteredExecutionRunList.runs[0]?.eventSource, "result", "Expected filtered execution-run lists to expose result-backed event sources");

  const v1TasksResponse = await fetch(`${baseUrl}/api/v1/tasks?limit=1`);
  assert(v1TasksResponse.headers.get("x-request-id"), "Expected v1 task-list responses to expose x-request-id");
  const v1Tasks = await v1TasksResponse.json() as {
    page: { returned: number; total: number; nextCursor?: string };
    items: Array<{ id: string }>;
    visibility?: { scope?: string };
  };
  assert.equal(v1Tasks.visibility?.scope, "all", "Expected v1 task lists to expose all-visible scope in disabled auth mode");
  assert.equal(v1Tasks.page.returned, 1, "Expected v1 task lists to honor limit");
  assert(v1Tasks.page.total >= 4, "Expected v1 task lists to expose total counts");
  assert(v1Tasks.page.nextCursor, "Expected v1 task lists to expose nextCursor when more results remain");
  const v1TasksNext = await fetch(`${baseUrl}/api/v1/tasks?limit=1&cursor=${encodeURIComponent(v1Tasks.page.nextCursor!)}`).then((response) =>
    response.json()
  ) as {
    items: Array<{ id: string }>;
  };
  assert.notEqual(v1TasksNext.items[0]?.id, v1Tasks.items[0]?.id, "Expected v1 task-list cursor pagination to advance");

  const v1SessionsResponse = await fetch(`${baseUrl}/api/v1/sessions?limit=1`);
  const v1Sessions = await v1SessionsResponse.json() as {
    page: { returned: number; total: number; nextCursor?: string };
    items: Array<{ id: string }>;
  };
  assert.equal(v1Sessions.page.returned, 1, "Expected v1 session lists to honor limit");
  assert(v1Sessions.page.total >= 3, "Expected v1 session lists to expose total counts");

  const v1ArtifactsResponse = await fetch(`${baseUrl}/api/v1/artifacts?taskId=${state.sample!.hybridTaskId}&limit=2`);
  const v1Artifacts = await v1ArtifactsResponse.json() as {
    page: { returned: number; total: number; nextCursor?: string };
    items: Array<{ kind: string }>;
  };
  assert.equal(v1Artifacts.page.returned, 2, "Expected v1 artifact lists to honor limit");
  assert(v1Artifacts.page.total >= 2, "Expected v1 artifact lists to expose total counts");
  assert(v1Artifacts.items.some((artifact) => artifact.kind === "report" || artifact.kind === "file"), "Expected v1 artifact lists to expose persisted artifacts");

  const v1ExecutionRunListResponse = await fetch(`${baseUrl}/api/v1/execution-runs?taskId=${state.sample!.hybridTaskId}&limit=1`);
  const v1ExecutionRunList = await v1ExecutionRunListResponse.json() as {
    page: { returned: number; total: number };
    summary: { total: number };
    items: Array<{ runId: string }>;
  };
  assert.equal(v1ExecutionRunList.page.returned, 1, "Expected v1 execution-run lists to honor limit");
  assert.equal(v1ExecutionRunList.summary.total, 1, "Expected v1 execution-run lists to expose summary totals");
  assert.equal(v1ExecutionRunList.items[0]?.runId, hybridRunId, "Expected v1 execution-run lists to expose the hybrid run id");

  const v1AdminIssuesResponse = await fetch(`${baseUrl}/api/v1/admin/issues?limit=10`);
  const v1AdminIssues = await v1AdminIssuesResponse.json() as {
    page: { returned: number; total: number };
    summary: { total: number };
    items: Array<{ id: string }>;
  };
  assert.equal(v1AdminIssues.page.returned, 0, "Expected healthy v1 admin issues to return zero items");
  assert.equal(v1AdminIssues.summary.total, 0, "Expected healthy v1 admin issues to expose zero summary total");
  const filteredV1AdminIssuesResponse = await fetch(`${baseUrl}/api/v1/admin/issues?code=execution_run_active_stale&activeOnly=true&limit=10`);
  const filteredV1AdminIssues = await filteredV1AdminIssuesResponse.json() as {
    page: { returned: number; total: number };
    summary: { total: number };
    items: Array<{ id: string }>;
  };
  assert.equal(filteredV1AdminIssues.page.returned, 0, "Expected healthy filtered v1 admin issues to return zero items");
  assert.equal(filteredV1AdminIssues.summary.total, 0, "Expected healthy filtered v1 admin issues to expose zero summary totals");

  const invalidCursorResponse = await fetch(`${baseUrl}/api/v1/tasks?cursor=not-a-valid-cursor`);
  assert.equal(invalidCursorResponse.status, 400, "Expected invalid v1 cursor values to be rejected");

  const executionRunDetailResponse = await fetch(`${baseUrl}/api/execution-runs/${hybridRunId}`);
  assert(
    executionRunDetailResponse.headers.get("x-request-id"),
    "Expected execution-run detail responses to expose x-request-id"
  );
  const executionRunDetail = await executionRunDetailResponse.json() as {
    visibility?: { scope?: string };
    run: { runId: string; artifactCount: number };
    execution: {
      events: Array<{ type: string }>;
      eventSource: string;
      live?: { artifactId: string; capturedEventCount: number; events: Array<{ type: string }> };
    };
    artifacts: Array<{ kind: string }>;
    timeline: Array<{ eventType: string }>;
  };
  assert.equal(executionRunDetail.visibility?.scope, "all", "Expected execution-run detail to expose all-visible scope in disabled auth mode");
  assert.equal(executionRunDetail.run.runId, hybridRunId, "Expected execution-run detail to return the requested run");
  assert(
    executionRunDetail.run.artifactCount >= 1,
    "Expected execution-run detail to expose persisted artifact counts"
  );
  assert(
    executionRunDetail.execution.events.length > 0,
    "Expected execution-run detail to expose execution events"
  );
  assert.equal(executionRunDetail.execution.eventSource, "result", "Expected completed execution-run detail to expose result-backed events");
  assert(
    (executionRunDetail.execution.live?.capturedEventCount ?? 0) > 0,
    "Expected execution-run detail to expose persisted live execution capture summaries"
  );
  assert(
    (executionRunDetail.execution.live?.events.length ?? 0) > 0,
    "Expected execution-run detail to expose persisted live execution events"
  );
  assert(
    executionRunDetail.artifacts.some((artifact) => artifact.kind === "file"),
    "Expected execution-run detail to expose run-scoped file artifacts"
  );
  assert(
    executionRunDetail.timeline.some((event) => event.eventType === "execution_started"),
    "Expected execution-run detail to expose execution_started timeline entries"
  );
  assert(
    executionRunDetail.timeline.some((event) => event.eventType === "execution_completed"),
    "Expected execution-run detail to expose execution_completed timeline entries"
  );

  const taskDebugResponse = await fetch(`${baseUrl}/api/tasks/${state.sample!.hybridTaskId}/debug`);
  assert(taskDebugResponse.headers.get("x-request-id"), "Expected task-debug responses to expose x-request-id");
  const taskDebug = await taskDebugResponse.json() as {
    visibility?: { scope?: string };
    orchestration?: {
      plannerUsed?: string;
      executionMode?: string;
      memorySignals?: string[];
      middlewareMessages?: string[];
      subagentRequests?: Array<{ title?: string }>;
    };
    executionRuns: Array<{ runId: string }>;
    anomalies: Array<{ code: string }>;
    related: {
      session: { taskCount: number };
      workspace?: { taskCount: number };
    };
  };
  assert.equal(taskDebug.visibility?.scope, "all", "Expected task-debug snapshots to expose all-visible scope in disabled auth mode");
  assert(
    typeof taskDebug.orchestration?.plannerUsed === "string",
    "Expected task-debug snapshots to expose orchestration planner summaries"
  );
  assert(
    Array.isArray(taskDebug.orchestration?.memorySignals),
    "Expected task-debug snapshots to expose orchestration memory signals"
  );
  assert(
    Array.isArray(taskDebug.orchestration?.middlewareMessages),
    "Expected task-debug snapshots to expose orchestration middleware messages"
  );
  assert(
    taskDebug.executionRuns.some((run) => run.runId === hybridRunId),
    "Expected task-debug snapshots to include the hybrid execution run"
  );
  assert.equal(taskDebug.anomalies.length, 0, "Expected healthy hybrid task debug snapshots to expose zero anomalies");
  assert(
    (taskDebug.related.session.taskCount ?? 0) >= 1,
    "Expected task-debug snapshots to expose related session counts"
  );

  const runDebugResponse = await fetch(`${baseUrl}/api/execution-runs/${hybridRunId}/debug`);
  assert(runDebugResponse.headers.get("x-request-id"), "Expected execution-run debug responses to expose x-request-id");
  const runDebug = await runDebugResponse.json() as {
    visibility?: { scope?: string };
    detail: {
      run: { runId: string; live?: { artifactId: string; capturedEventCount: number } };
      execution: { live?: { artifactId: string; capturedEventCount: number } };
    };
    anomalies: Array<{ code: string }>;
    eventLog: { latestSequence: number };
  };
  assert.equal(runDebug.visibility?.scope, "all", "Expected execution-run debug snapshots to expose all-visible scope in disabled auth mode");
  assert.equal(runDebug.detail.run.runId, hybridRunId, "Expected execution-run debug snapshots to return the requested run");
  assert.equal(runDebug.anomalies.length, 0, "Expected healthy execution-run debug snapshots to expose zero anomalies");
  assert(
    (runDebug.detail.execution.live?.capturedEventCount ?? 0) > 0,
    "Expected execution-run debug snapshots to expose persisted live execution capture summaries"
  );
  assert(
    runDebug.eventLog.latestSequence >= 1,
    "Expected execution-run debug snapshots to expose linked task event-log state"
  );

  const triageTaskResponse = await fetchJson("/api/tasks", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      submissionMode: "async",
      taskTypeHint: "coding",
      sessionId: "session_gateway_diagnostic_issue_triage",
      threadId: "thread_gateway_diagnostic_issue_triage",
      suffix: "diagnostic-issue-triage",
      title: "Diagnostic issue triage task",
      instruction: "Run an async coding task to exercise diagnostic issue triage.",
      objective: "Exercise no-auth issue triage over the diagnostic HTTP API.",
      metadata: {
        opencodeLocal: {
          execution: {
            initialDelayMs: 100,
            perFileDelayMs: 1800,
            finalDelayMs: 100,
            reasoning: "Emit execution progress before the diagnostic triage task completes.",
            todo: {
              content: "Persist the diagnostic issue triage marker file",
              priority: "high"
            }
          }
        }
      }
    })
  });
  const triageTask = triageTaskResponse.body as {
    task: { id: string };
    control: { status: string };
  };
  assert.equal(triageTaskResponse.status, 202, "Expected diagnostic issue triage task submissions to be accepted");
  assert.equal(triageTask.control.status, "queued", "Expected diagnostic issue triage tasks to start queued");
  const runningTriageRun = await pollExecutionRun(
    triageTask.task.id,
    (body) => {
      const payload = body as {
        runs?: Array<{
          runId: string;
          status: string;
          eventSource?: string;
          live?: { capturedEventCount?: number };
        }>;
      };
      const run = payload.runs?.[0];
      if (
        run
        && run.status === "running"
        && run.eventSource === "live"
        && (run.live?.capturedEventCount ?? 0) > 0
      ) {
        return run;
      }

      return undefined;
    },
    "diagnostic issue triage run to expose live execution state"
  );
  const staleTriageRun = await pollExecutionRun(
    triageTask.task.id,
    (body) => {
      const payload = body as {
        summary?: { staleActive?: number };
        runs?: Array<{
          runId: string;
          health?: string;
          healthReason?: string;
          liveLagMs?: number;
        }>;
      };
      const run = payload.runs?.[0];
      if (
        run
        && run.runId === runningTriageRun.runId
        && run.health === "stale"
        && run.healthReason === "live_event_stale"
        && (run.liveLagMs ?? 0) > 0
        && (payload.summary?.staleActive ?? 0) >= 1
      ) {
        return run;
      }

      return undefined;
    },
    "diagnostic issue triage run to become stale"
  );
  assert.equal(staleTriageRun.runId, runningTriageRun.runId, "Expected diagnostic stale issue polling to retain the same run");
  const runningIssueAudit = await pollJsonPath(
    "/api/control/state",
    (body) => {
      const payload = body as {
        issueAudit?: {
          currentlyDetectedCount: number;
          runCount: number;
          retainedArtifactCount: number;
          archivedArtifactCount: number;
          prunedArtifactCount: number;
          coldHistory?: {
            status: string;
          };
          lastRunId?: string;
        };
      };
      if ((payload.issueAudit?.currentlyDetectedCount ?? 0) >= 1
        && (payload.issueAudit?.runCount ?? 0) >= 1
        && payload.issueAudit?.lastRunId
        && (payload.issueAudit?.archivedArtifactCount ?? 0) >= 1
        && (payload.issueAudit?.prunedArtifactCount ?? 0) >= 1
        && (payload.issueAudit?.retainedArtifactCount ?? 0) === 1) {
        return payload.issueAudit;
      }
      return undefined;
    },
    "diagnostic issue auditor to register the active stale execution issue"
  );
  assert((runningIssueAudit.currentlyDetectedCount ?? 0) >= 1, "Expected diagnostic issue-auditor telemetry to expose active stale issue counts");
  assert((runningIssueAudit.archivedArtifactCount ?? 0) >= 1, "Expected diagnostic issue-auditor telemetry to archive older issue-audit artifacts once retention is exceeded");
  assert((runningIssueAudit.prunedArtifactCount ?? 0) >= 1, "Expected diagnostic issue-auditor telemetry to physically prune old issue-audit artifacts once history is exceeded");
  const runningIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
  const runningIssueAuditSnapshot = runningIssueAuditSnapshotResponse.body as {
    summary: {
      currentlyDetectedCount: number;
      runCount: number;
      coldHistory: {
        status: string;
        issueCount: number;
        artifactCount: number;
        missingArtifactCount: number;
        mismatchedArtifactCount: number;
        sampleIssues: Array<unknown>;
        sampleArtifacts: Array<unknown>;
        links?: {
          integrity?: string;
          integrityV1?: string;
        };
      };
    };
    recentRuns: Array<{ runId: string; currentlyDetectedCount: number }>;
  };
  assert.equal(runningIssueAuditSnapshotResponse.status, 200, "Expected diagnostic issue-audit snapshot requests to succeed while issues are active");
  assert((runningIssueAuditSnapshot.summary.currentlyDetectedCount ?? 0) >= 1, "Expected diagnostic issue-audit snapshots to expose active issue counts");
  assert((runningIssueAuditSnapshot.recentRuns[0]?.currentlyDetectedCount ?? 0) >= 0, "Expected diagnostic issue-audit snapshots to expose recent run summaries");
  const runningIssueAuditRunsResponse = await fetchJson("/api/v1/admin/issue-audit/runs?limit=5");
  const runningIssueAuditRuns = runningIssueAuditRunsResponse.body as {
    page: { returned: number; total: number };
    items: Array<{ runId: string; currentlyDetectedCount: number }>;
  };
  assert.equal(runningIssueAuditRunsResponse.status, 200, "Expected diagnostic issue-audit run-list requests to succeed while issues are active");
  assert((runningIssueAuditRuns.page.returned ?? 0) >= 1, "Expected diagnostic issue-audit run-list requests to return recent runs");
  const manualDiagnosticIssueAuditRunResponse = await fetchJson("/api/admin/issue-audit/run", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      scope: "task",
      taskId: triageTask.task.id,
      reason: "diagnostic-api targeted stale-run audit"
    })
  });
  const manualDiagnosticIssueAuditRun = manualDiagnosticIssueAuditRunResponse.body as {
    run: {
      runId: string;
      trigger: string;
      scope: string;
      requestedTaskId?: string;
      artifactId?: string;
      coldHistory: {
        affectedIssueCount: number;
        artifactUpsertCount: number;
        archivedSegmentCount: number;
        archivedEntryCount: number;
        integrityStatus: string;
        links: {
          integrity: string;
          integrityV1: string;
          requestedTaskIntegrity?: string;
          requestedTaskIntegrityV1?: string;
        };
      };
      links: {
        self: string;
        artifact: string;
        requestedTask?: string;
        coldHistoryIntegrity: string;
        coldHistoryIntegrityV1: string;
        requestedTaskColdHistoryIntegrity?: string;
      };
    };
    summary: { total: number; currentlyDetectedCount: number };
    tasks: Array<{ taskId: string; issueCount: number; coldHistory: { links: { integrity: string; integrityV1: string } } }>;
    artifact?: { artifactId: string };
    links: { self: string; artifact: string };
  };
  assert.equal(manualDiagnosticIssueAuditRunResponse.status, 201, "Expected diagnostic manual issue-audit run creation to succeed");
  assert.equal(manualDiagnosticIssueAuditRun.run.trigger, "manual", "Expected diagnostic manual issue-audit runs to record a manual trigger");
  assert.equal(manualDiagnosticIssueAuditRun.run.scope, "task", "Expected diagnostic manual issue-audit runs to retain task scope");
  assert.equal(manualDiagnosticIssueAuditRun.run.requestedTaskId, triageTask.task.id, "Expected diagnostic manual issue-audit runs to retain the requested task id");
  assert(manualDiagnosticIssueAuditRun.run.artifactId, "Expected diagnostic manual issue-audit runs to expose a dossier artifact id");
  assert((manualDiagnosticIssueAuditRun.summary.total ?? 0) >= 1, "Expected diagnostic manual issue-audit runs to report the stale issue");
  assert.equal(manualDiagnosticIssueAuditRun.tasks[0]?.taskId, triageTask.task.id, "Expected diagnostic manual issue-audit runs to retain the scanned task id");
  assert.equal(manualDiagnosticIssueAuditRun.run.coldHistory.links.integrity, "/api/admin/issue-audit/cold-history/integrity", "Expected diagnostic manual issue-audit runs to expose a cold-history integrity link");
  assert.equal(manualDiagnosticIssueAuditRun.run.coldHistory.links.requestedTaskIntegrity, `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(triageTask.task.id)}`, "Expected diagnostic manual issue-audit runs to expose a requested-task cold-history integrity link");
  assert.equal(manualDiagnosticIssueAuditRun.tasks[0]?.coldHistory.links.integrity, `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(triageTask.task.id)}`, "Expected diagnostic manual issue-audit task records to expose task-scoped cold-history integrity links");
  assert.equal(manualDiagnosticIssueAuditRun.run.links.self, `/api/v1/admin/issue-audit/runs/${encodeURIComponent(manualDiagnosticIssueAuditRun.run.runId)}`, "Expected diagnostic manual issue-audit runs to expose a self link");
  assert.equal(manualDiagnosticIssueAuditRun.run.links.artifact, `/api/v1/artifacts/${encodeURIComponent(manualDiagnosticIssueAuditRun.run.artifactId!)}`, "Expected diagnostic manual issue-audit runs to expose an artifact link");
  assert.equal(manualDiagnosticIssueAuditRun.run.links.coldHistoryIntegrity, "/api/admin/issue-audit/cold-history/integrity", "Expected diagnostic manual issue-audit runs to expose a cold-history integrity link in run links");
  assert.equal(manualDiagnosticIssueAuditRun.run.links.requestedTask, `/api/tasks/${triageTask.task.id}`, "Expected diagnostic manual issue-audit runs to expose a requested-task link");
  assert.equal(manualDiagnosticIssueAuditRun.links.artifact, manualDiagnosticIssueAuditRun.run.links.artifact, "Expected diagnostic manual issue-audit detail payloads to align their artifact links");
  const manualDiagnosticIssueAuditArtifactResponse = await fetchJson(manualDiagnosticIssueAuditRun.links.artifact);
  const manualDiagnosticIssueAuditArtifact = manualDiagnosticIssueAuditArtifactResponse.body as {
    artifact: {
      id: string;
      metadata?: {
        gatewayIssueAuditRunDossier?: boolean;
        runId?: string;
      };
      content?: string;
    };
  };
  assert.equal(manualDiagnosticIssueAuditArtifactResponse.status, 200, "Expected diagnostic issue-audit dossier artifact detail requests to succeed");
  assert.equal(manualDiagnosticIssueAuditArtifact.artifact.id, manualDiagnosticIssueAuditRun.artifact?.artifactId, "Expected diagnostic issue-audit dossier artifact detail requests to return the referenced artifact");
  assert.equal(manualDiagnosticIssueAuditArtifact.artifact.metadata?.gatewayIssueAuditRunDossier, true, "Expected diagnostic issue-audit dossier artifacts to be explicitly marked");
  assert.equal(manualDiagnosticIssueAuditArtifact.artifact.metadata?.runId, manualDiagnosticIssueAuditRun.run.runId, "Expected diagnostic issue-audit dossier artifacts to retain the run id");
  for (let extraAuditIndex = 0; extraAuditIndex < 6; extraAuditIndex += 1) {
    const extraDiagnosticIssueAuditResponse = await fetchJson("/api/admin/issue-audit/run", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        scope: "task",
        taskId: triageTask.task.id,
        reason: `diagnostic-api rollup overflow ${extraAuditIndex + 1}`
      })
    });
    assert.equal(extraDiagnosticIssueAuditResponse.status, 201, "Expected additional diagnostic issue-audit runs to succeed for rollup coverage");
  }
  const staleIssuesResponse = await fetchJson(`/api/admin/issues?runId=${encodeURIComponent(runningTriageRun.runId)}&code=execution_run_active_stale`);
  const staleIssues = staleIssuesResponse.body as {
    summary: { total: number; openCount: number };
    issues: Array<{ id: string; triage: { status: string } }>;
  };
  assert.equal(staleIssues.summary.total, 1, "Expected diagnostic admin issues to expose the stale execution run issue");
  assert.equal(staleIssues.summary.openCount, 1, "Expected diagnostic stale issues to start open");
  const diagnosticIssueId = staleIssues.issues[0]?.id;
  assert(diagnosticIssueId, "Expected diagnostic stale issues to expose an issue id");
  assert.equal(staleIssues.issues[0]?.triage.status, "open", "Expected diagnostic stale issues to default to open triage");
  const acknowledgedDiagnosticIssueResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}/triage`, {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      status: "acknowledged",
      note: "Diagnostic API triage in progress"
    })
  });
  const acknowledgedDiagnosticIssue = acknowledgedDiagnosticIssueResponse.body as {
    issue: {
      id: string;
      triage: {
        status: string;
        note?: string;
        actorPrincipalId?: string;
      };
    };
  };
  assert.equal(acknowledgedDiagnosticIssueResponse.status, 200, "Expected diagnostic issue triage requests to succeed");
  assert.equal(acknowledgedDiagnosticIssue.issue.id, diagnosticIssueId, "Expected diagnostic issue triage to retain the issue id");
  assert.equal(acknowledgedDiagnosticIssue.issue.triage.status, "acknowledged", "Expected diagnostic issue triage to mark the issue acknowledged");
  assert.equal(acknowledgedDiagnosticIssue.issue.triage.note, "Diagnostic API triage in progress", "Expected diagnostic issue triage to persist notes");
  assert.equal(acknowledgedDiagnosticIssue.issue.triage.actorPrincipalId, "gateway-development", "Expected disabled-auth diagnostic triage to record the dev principal");
  const resolvedDiagnosticIssueResponse = await fetchJson(`/api/v1/admin/issues/${encodeURIComponent(diagnosticIssueId!)}/triage`, {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      status: "resolved",
      note: "Diagnostic API triage resolved"
    })
  });
  const resolvedDiagnosticIssue = resolvedDiagnosticIssueResponse.body as {
    issue: {
      id: string;
      triage: {
        status: string;
        note?: string;
        actorPrincipalId?: string;
      };
    };
  };
  assert.equal(resolvedDiagnosticIssueResponse.status, 200, "Expected diagnostic v1 issue triage requests to succeed");
  assert.equal(resolvedDiagnosticIssue.issue.id, diagnosticIssueId, "Expected diagnostic v1 issue triage to retain the issue id");
  assert.equal(resolvedDiagnosticIssue.issue.triage.status, "resolved", "Expected diagnostic v1 issue triage to mark the issue resolved");
  assert.equal(resolvedDiagnosticIssue.issue.triage.note, "Diagnostic API triage resolved", "Expected diagnostic v1 issue triage to persist the latest note");
  assert.equal(resolvedDiagnosticIssue.issue.triage.actorPrincipalId, "gateway-development", "Expected diagnostic v1 triage to record the dev principal");
  const resolvedDiagnosticIssuesResponse = await fetchJson(`/api/v1/admin/issues?runId=${encodeURIComponent(runningTriageRun.runId)}&status=resolved&limit=10`);
  const resolvedDiagnosticIssues = resolvedDiagnosticIssuesResponse.body as {
    page: { returned: number; total: number };
    summary: { total: number; resolvedCount: number; actionableCount: number };
    items: Array<{ id: string; triage: { status: string } }>;
  };
  assert.equal(resolvedDiagnosticIssues.page.returned, 1, "Expected diagnostic v1 status filtering to retain the resolved issue");
  assert.equal(resolvedDiagnosticIssues.summary.resolvedCount, 1, "Expected diagnostic v1 issue summaries to count resolved issues");
  assert.equal(resolvedDiagnosticIssues.summary.actionableCount, 0, "Expected diagnostic resolved issues to drop actionable counts");
  assert.equal(resolvedDiagnosticIssues.items[0]?.id, diagnosticIssueId, "Expected diagnostic resolved filtering to retain the issue id");
  assert.equal(resolvedDiagnosticIssues.items[0]?.triage.status, "resolved", "Expected diagnostic resolved filtering to expose resolved triage");
  const activeDiagnosticIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  const activeDiagnosticIssueDetail = activeDiagnosticIssueDetailResponse.body as {
    currentlyDetected: boolean;
    issue: { id: string; triage: { status: string } };
    history: Array<{ type: string; status: string }>;
    task: { id: string; status: string; async: boolean };
    executionRun?: { runId: string; status: string; health?: string };
    audit?: {
      lastAuditRunId?: string;
      lastAuditTrigger?: string;
      lastAuditScope?: string;
      lastDetectedByRunId?: string;
      firstDetected?: { runId: string; artifactRetentionState: string; links: { run?: string; artifact?: string } };
      lastDetected?: { runId: string; artifactRetentionState: string; links: { run?: string; artifact?: string } };
      lastAudit?: { runId: string; artifactRetentionState: string; links: { run?: string; artifact?: string } };
      trail: Array<{ runId: string; event: string; artifactRetentionState: string; links: { run?: string; artifact?: string } }>;
      trailSummary?: { totalEntries: number; detectedEntries: number; archivedEntries: number; droppedEntries: number; firstRunId: string; lastRunId: string };
      rollupSummary?: { totalRollups: number; totalEntries: number; detectedEntries: number; archivedEntries: number; firstRunId: string; lastRunId: string };
      rollupHistorySummary?: { totalRollups: number; totalEntries: number; detectedEntries: number; archivedEntries: number; firstRunId: string; lastRunId: string };
      rollupHistoryCompactedSummary?: { totalRollups: number; totalEntries: number; detectedEntries: number; archivedEntries: number; firstRunId: string; lastRunId: string };
      coldHistory?: {
        summary?: { totalRollups: number; totalEntries: number };
        retention: {
          visibleRollupLimit?: number;
          visibleRollupSegments: number;
          retainedHistorySegments: number;
          archivedSegments: number;
          totalSegments: number;
          totalEntries: number;
        };
        artifact?: {
          artifactId: string;
          generatedAt?: string;
          segmentCount: number;
          totalEntries: number;
          visibleRollupLimit?: number;
          visibleHistoryLimit?: number;
          reconcile?: {
            reconcileId: string;
            mode: string;
            reason?: string;
            reconciledAt?: string;
            links: { self: string; artifact: string };
          };
          repair?: {
            count: number;
            lastReason?: string;
            lastReconcileId: string;
          };
        };
        links: { query: string; artifact?: string; reconcile?: string; reconcileArtifact?: string; reconciles?: string; reconcilesV1?: string; reconcileMutations?: string; reconcileMutationsV1?: string };
      };
      rollupHistoryLimit?: number;
      rollupLimit?: number;
      trailDroppedCount?: number;
      links: {
        lastAuditRun?: string;
        lastAuditArtifact?: string;
        lastDetectedByRun?: string;
      };
    };
    evidence: {
      taskEventLog: { recentEvents: Array<{ type: string }> };
      timeline: { recentEvents: Array<{ eventType: string }> };
      dossierArtifact?: { artifactId: string };
    };
    actions: Array<{ id: string; enabled: boolean }>;
    links: { auditTrail?: string; auditTrailRollups?: string; auditTrailRollupHistory?: string; auditTrailRollupColdHistory?: string; auditTrailRollupColdHistoryArtifact?: string; dossierArtifact?: string };
  };
  assert.equal(activeDiagnosticIssueDetailResponse.status, 200, "Expected diagnostic issue detail requests to succeed while the issue is active");
  assert.equal(activeDiagnosticIssueDetail.currentlyDetected, true, "Expected diagnostic issue detail to report current detection");
  assert.equal(activeDiagnosticIssueDetail.issue.id, diagnosticIssueId, "Expected diagnostic issue detail to retain the issue id");
  assert.equal(activeDiagnosticIssueDetail.issue.triage.status, "resolved", "Expected diagnostic issue detail to expose resolved triage");
  assert(activeDiagnosticIssueDetail.history.length >= 3, "Expected diagnostic issue detail to expose observation and triage history");
  assert.equal(activeDiagnosticIssueDetail.task.id, triageTask.task.id, "Expected diagnostic issue detail to retain the task id");
  assert.equal(activeDiagnosticIssueDetail.task.status, "running", "Expected diagnostic issue detail to retain the active task status");
  assert.equal(activeDiagnosticIssueDetail.task.async, true, "Expected diagnostic issue detail to identify async gateway tasks");
  assert.equal(activeDiagnosticIssueDetail.executionRun?.runId, runningTriageRun.runId, "Expected diagnostic issue detail to retain the execution run id");
  assert.equal(activeDiagnosticIssueDetail.executionRun?.status, "running", "Expected diagnostic issue detail to retain the running execution status");
  assert.equal(activeDiagnosticIssueDetail.executionRun?.health, "stale", "Expected diagnostic issue detail to expose stale run health");
  assert(activeDiagnosticIssueDetail.audit?.lastAuditRunId, "Expected diagnostic issue detail to expose the latest audit run id");
  assert(activeDiagnosticIssueDetail.audit?.lastDetectedByRunId, "Expected diagnostic issue detail to expose detection audit provenance");
  assert(activeDiagnosticIssueDetail.audit?.firstDetected?.runId, "Expected diagnostic issue detail to expose first-detected audit snapshots");
  assert(activeDiagnosticIssueDetail.audit?.lastDetected?.runId, "Expected diagnostic issue detail to expose last-detected audit snapshots");
  assert.equal(activeDiagnosticIssueDetail.audit?.lastAudit?.runId, activeDiagnosticIssueDetail.audit?.lastAuditRunId, "Expected diagnostic issue detail to align latest audit snapshots with top-level provenance");
  assert((activeDiagnosticIssueDetail.audit?.trail.length ?? 0) >= 1, "Expected diagnostic issue detail to expose compact audit trail entries");
  assert((activeDiagnosticIssueDetail.audit?.trailDroppedCount ?? 0) >= 0, "Expected diagnostic issue detail to expose compact audit trail drop counts");
  assert(activeDiagnosticIssueDetail.audit?.trail.some((entry) => entry.runId === activeDiagnosticIssueDetail.audit?.lastAuditRunId), "Expected diagnostic issue detail compact audit trail to include the latest audit run");
  assert((activeDiagnosticIssueDetail.audit?.trailSummary?.totalEntries ?? 0) >= (activeDiagnosticIssueDetail.audit?.trail.length ?? 0), "Expected diagnostic issue detail trail summaries to cover at least the visible compact trail");
  assert((activeDiagnosticIssueDetail.audit?.rollupSummary?.totalEntries ?? 0) >= 1, "Expected diagnostic issue detail to expose compact audit trail rollup summaries once the visible window overflows");
  assert((activeDiagnosticIssueDetail.audit?.rollupHistorySummary?.totalEntries ?? 0) >= 1, "Expected diagnostic issue detail to expose compacted rollup history once visible rollup retention is exceeded");
  assert((activeDiagnosticIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries ?? 0) >= 1, "Expected diagnostic issue detail to expose further-compacted rollup history once history segments overflow");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.summary?.totalEntries, activeDiagnosticIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries, "Expected diagnostic issue detail cold-history summaries to align with compacted history totals");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.artifact?.segmentCount, activeDiagnosticIssueDetail.audit?.coldHistory?.summary?.totalRollups, "Expected diagnostic issue detail cold-history archive metadata to expose archived segment counts");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.artifact?.totalEntries, activeDiagnosticIssueDetail.audit?.coldHistory?.summary?.totalEntries, "Expected diagnostic issue detail cold-history archive metadata to expose archived entry totals");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.retention.visibleRollupLimit, 1, "Expected diagnostic issue detail cold-history retention to expose the visible rollup limit");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.artifact?.visibleRollupLimit, 1, "Expected diagnostic issue detail cold-history archive metadata to retain the visible rollup limit");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.artifact?.visibleHistoryLimit, 2, "Expected diagnostic issue detail cold-history archive metadata to retain the visible history limit");
  assert((activeDiagnosticIssueDetail.audit?.coldHistory?.retention.archivedSegments ?? 0) >= 1, "Expected diagnostic issue detail cold-history retention to expose archived segment counts");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.retention.totalEntries, activeDiagnosticIssueDetail.audit?.rollupSummary?.totalEntries, "Expected diagnostic issue detail cold-history retention totals to align with total rollup entries");
  assert.equal(activeDiagnosticIssueDetail.audit?.rollupLimit, 1, "Expected diagnostic issue detail to expose the configured visible rollup retention window");
  assert.equal(activeDiagnosticIssueDetail.audit?.rollupHistoryLimit, 2, "Expected diagnostic issue detail to expose the configured rollup-history retention window");
  assert.equal(activeDiagnosticIssueDetail.audit?.rollupSummary?.totalEntries, activeDiagnosticIssueDetail.audit?.trailSummary?.droppedEntries, "Expected diagnostic issue detail rollup summaries to mirror dropped trail counts");
  assert.equal(activeDiagnosticIssueDetail.audit?.trailSummary?.lastRunId, activeDiagnosticIssueDetail.audit?.lastAuditRunId, "Expected diagnostic issue detail trail summaries to end at the latest audit run");
  assert(activeDiagnosticIssueDetail.audit?.lastAuditTrigger, "Expected diagnostic issue detail to expose the latest audit trigger");
  assert(activeDiagnosticIssueDetail.audit?.lastAuditScope, "Expected diagnostic issue detail to expose the latest audit scope");
  assert.equal(activeDiagnosticIssueDetail.audit?.links.lastAuditRun, `/api/v1/admin/issue-audit/runs/${encodeURIComponent(activeDiagnosticIssueDetail.audit!.lastAuditRunId!)}`, "Expected diagnostic issue detail to expose a last-audit run link");
  assert.equal(activeDiagnosticIssueDetail.audit?.links.lastAuditArtifact, `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditRunArtifactId(activeDiagnosticIssueDetail.audit!.lastAuditRunId!))}`, "Expected diagnostic issue detail to expose a last-audit artifact link");
  assert.equal(activeDiagnosticIssueDetail.audit?.links.lastDetectedByRun, `/api/v1/admin/issue-audit/runs/${encodeURIComponent(activeDiagnosticIssueDetail.audit!.lastDetectedByRunId!)}`, "Expected diagnostic issue detail to expose a last-detected audit run link");
  if (activeDiagnosticIssueDetail.audit?.firstDetected?.artifactRetentionState === "pruned") {
    assert.equal(activeDiagnosticIssueDetail.audit.firstDetected.links.run, undefined, "Expected pruned diagnostic first-detected audit snapshots to drop run links");
    assert.equal(activeDiagnosticIssueDetail.audit.firstDetected.links.artifact, undefined, "Expected pruned diagnostic first-detected audit snapshots to drop artifact links");
  } else {
    assert(activeDiagnosticIssueDetail.audit?.firstDetected?.links.run, "Expected retained/archived diagnostic first-detected audit snapshots to expose run links");
  }
  const linkedDiagnosticAuditRunResponse = await fetchJson(activeDiagnosticIssueDetail.audit!.links.lastAuditRun!);
  const linkedDiagnosticAuditRun = linkedDiagnosticAuditRunResponse.body as {
    run: { runId: string };
    summary: { total: number };
    codes: Array<{ code: string }>;
  };
  assert.equal(linkedDiagnosticAuditRunResponse.status, 200, "Expected diagnostic issue detail audit links to resolve");
  assert.equal(linkedDiagnosticAuditRun.run.runId, activeDiagnosticIssueDetail.audit!.lastAuditRunId, "Expected diagnostic issue detail audit links to retain the referenced run id");
  assert((linkedDiagnosticAuditRun.summary.total ?? 0) >= 1, "Expected linked diagnostic issue-audit runs to retain issue evidence");
  assert(linkedDiagnosticAuditRun.codes.some((code) => code.code === "execution_run_active_stale"), "Expected linked diagnostic issue-audit runs to expose the stale issue code");
  assert(
    activeDiagnosticIssueDetail.evidence.taskEventLog.recentEvents.some((event) => event.type === "task.issue_triaged"),
    "Expected diagnostic issue detail to expose recent triage task events"
  );
  assert(
    activeDiagnosticIssueDetail.evidence.timeline.recentEvents.some((event) => event.eventType === "issue_triaged"),
    "Expected diagnostic issue detail to expose recent triage timeline entries"
  );
  assert(
    activeDiagnosticIssueDetail.actions.some((action) => action.id === "task.cancel" && action.enabled),
    "Expected diagnostic issue detail to expose live cancellation actions"
  );
  assert(activeDiagnosticIssueDetail.evidence.dossierArtifact?.artifactId, "Expected diagnostic issue detail to expose a dossier artifact id");
  assert.equal(activeDiagnosticIssueDetail.links.dossierArtifact, `/api/v1/artifacts/${encodeURIComponent(activeDiagnosticIssueDetail.evidence.dossierArtifact!.artifactId)}`, "Expected diagnostic issue detail to expose a direct dossier artifact link");
  assert.equal(activeDiagnosticIssueDetail.links.auditTrailRollups, `/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}/audit-trail/rollups`, "Expected diagnostic issue detail to expose an audit-trail rollup link");
  assert.equal(activeDiagnosticIssueDetail.links.auditTrailRollupHistory, `/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}/audit-trail/rollups/history`, "Expected diagnostic issue detail to expose an audit-trail rollup-history link");
  assert.equal(activeDiagnosticIssueDetail.links.auditTrailRollupColdHistory, `/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}/audit-trail/rollups/cold-history`, "Expected diagnostic issue detail to expose an audit-trail cold-history link");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.links.query, activeDiagnosticIssueDetail.links.auditTrailRollupColdHistory, "Expected diagnostic issue detail cold-history links to reuse the cold-history query link");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.links.artifact, activeDiagnosticIssueDetail.links.auditTrailRollupColdHistoryArtifact, "Expected diagnostic issue detail cold-history links to reuse the cold-history artifact link");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.links.reconcile, undefined, "Expected diagnostic issue detail to omit cold-history reconcile links before any rebuild occurs");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.artifact?.repair, undefined, "Expected diagnostic issue detail to omit cold-history repair summaries before any rebuild occurs");
  assert.equal(activeDiagnosticIssueDetail.audit?.coldHistory?.links.reconciles, `/api/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(diagnosticIssueId!)}`, "Expected diagnostic issue detail cold-history links to expose issue-scoped reconcile history links");
  const activeDiagnosticDossierArtifactResponse = await fetchJson(activeDiagnosticIssueDetail.links.dossierArtifact!);
  const activeDiagnosticDossierArtifact = activeDiagnosticDossierArtifactResponse.body as {
    artifact: {
      id: string;
      kind: string;
      metadata?: {
        gatewayIssueDossier?: boolean;
        issueId?: string;
        currentlyDetected?: boolean;
        coldHistoryArtifactId?: string;
        coldHistoryReconcileId?: string;
        coldHistoryReconcileArtifactId?: string;
        coldHistoryRepairCount?: number;
        coldHistoryLastReconcileReason?: string;
        coldHistorySegmentCount?: number;
        coldHistoryEntryCount?: number;
      };
      content?: string;
    };
  };
  assert.equal(activeDiagnosticDossierArtifactResponse.status, 200, "Expected diagnostic dossier artifact detail requests to succeed");
  assert.equal(activeDiagnosticDossierArtifact.artifact.id, activeDiagnosticIssueDetail.evidence.dossierArtifact!.artifactId, "Expected diagnostic dossier artifact detail requests to return the referenced artifact");
  assert.equal(activeDiagnosticDossierArtifact.artifact.kind, "structured_output", "Expected diagnostic dossier artifacts to use kind=structured_output");
  assert.equal(activeDiagnosticDossierArtifact.artifact.metadata?.gatewayIssueDossier, true, "Expected diagnostic dossier artifacts to be explicitly marked");
  assert.equal(activeDiagnosticDossierArtifact.artifact.metadata?.issueId, diagnosticIssueId, "Expected diagnostic dossier artifacts to retain the issue id");
  assert.equal(activeDiagnosticDossierArtifact.artifact.metadata?.currentlyDetected, true, "Expected active diagnostic dossier artifacts to retain current-detection state");
  assert.equal(activeDiagnosticDossierArtifact.artifact.metadata?.coldHistoryArtifactId, activeDiagnosticIssueDetail.audit?.coldHistory?.artifact?.artifactId, "Expected active diagnostic dossier artifacts to retain the cold-history artifact id");
  assert.equal(activeDiagnosticDossierArtifact.artifact.metadata?.coldHistoryReconcileId, undefined, "Expected active diagnostic dossier artifacts to omit cold-history reconcile ids before any rebuild occurs");
  assert.equal(activeDiagnosticDossierArtifact.artifact.metadata?.coldHistoryRepairCount, undefined, "Expected active diagnostic dossier artifacts to omit cold-history repair counts before any rebuild occurs");
  assert.equal(activeDiagnosticDossierArtifact.artifact.metadata?.coldHistorySegmentCount, activeDiagnosticIssueDetail.audit?.coldHistory?.summary?.totalRollups, "Expected active diagnostic dossier artifacts to retain archived segment counts");
  assert.equal(activeDiagnosticDossierArtifact.artifact.metadata?.coldHistoryEntryCount, activeDiagnosticIssueDetail.audit?.coldHistory?.summary?.totalEntries, "Expected active diagnostic dossier artifacts to retain archived entry counts");
  assert(activeDiagnosticDossierArtifact.artifact.content?.includes(diagnosticIssueId!), "Expected diagnostic dossier artifact payloads to include the issue id");
  assert(activeDiagnosticDossierArtifact.artifact.content?.includes(`\"lastAuditRunId\": \"${activeDiagnosticIssueDetail.audit?.lastAuditRunId}\"`), "Expected diagnostic dossier artifact payloads to retain issue-audit provenance");
  assert(activeDiagnosticDossierArtifact.artifact.content?.includes(activeDiagnosticIssueDetail.links.auditTrailRollupColdHistoryArtifact!), "Expected diagnostic dossier artifact payloads to retain the cold-history artifact link");
  const activeDiagnosticTrailResponse = await fetchJson(activeDiagnosticIssueDetail.links.auditTrail!);
  const activeDiagnosticTrail = activeDiagnosticTrailResponse.body as {
    issue: { id: string; currentlyDetected: boolean; triageStatus: string };
    page: { returned: number; total: number };
    items: Array<{ runId: string; event: string }>;
    summary?: { totalEntries: number; lastRunId: string };
    rollups?: { totalRollups: number; totalEntries: number };
  };
  assert.equal(activeDiagnosticTrailResponse.status, 200, "Expected diagnostic issue audit-trail requests to succeed");
  assert.equal(activeDiagnosticTrail.issue.id, diagnosticIssueId, "Expected diagnostic issue audit-trail requests to retain the issue id");
  assert.equal(activeDiagnosticTrail.issue.currentlyDetected, true, "Expected diagnostic issue audit-trail requests to retain current-detection state");
  assert((activeDiagnosticTrail.page.returned ?? 0) >= 1, "Expected diagnostic issue audit-trail requests to return compact trail entries");
  assert.equal(activeDiagnosticTrail.summary?.lastRunId, activeDiagnosticIssueDetail.audit?.lastAuditRunId, "Expected diagnostic issue audit-trail summaries to end at the latest audit run");
  assert((activeDiagnosticTrail.rollups?.totalEntries ?? 0) >= 1, "Expected diagnostic issue audit-trail requests to advertise compacted history rollups");
  const activeDiagnosticTrailRollupsResponse = await fetchJson(activeDiagnosticIssueDetail.links.auditTrailRollups!);
  const activeDiagnosticTrailRollups = activeDiagnosticTrailRollupsResponse.body as {
    issue: { id: string; currentlyDetected: boolean };
    page: { returned: number; total: number; nextCursor?: string };
    items: Array<{ totalEntries: number }>;
    summary?: { totalEntries: number; lastRunId: string };
    historySummary?: { totalEntries: number; lastRunId: string };
    compactedSummary?: { totalEntries: number; lastRunId: string };
    trailSummary?: { droppedEntries: number; lastRunId: string };
  };
  assert.equal(activeDiagnosticTrailRollupsResponse.status, 200, "Expected diagnostic issue audit-trail rollup requests to succeed");
  assert.equal(activeDiagnosticTrailRollups.issue.id, diagnosticIssueId, "Expected diagnostic issue audit-trail rollup requests to retain the issue id");
  assert.equal(activeDiagnosticTrailRollups.issue.currentlyDetected, true, "Expected diagnostic issue audit-trail rollup requests to retain current-detection state");
  assert((activeDiagnosticTrailRollups.page.returned ?? 0) >= 1, "Expected diagnostic issue audit-trail rollup requests to return compacted history buckets");
  assert.equal(activeDiagnosticTrailRollups.page.total, 1, "Expected diagnostic issue audit-trail rollup requests to retain only the configured visible rollup bucket window");
  assert.equal(activeDiagnosticTrailRollups.summary?.totalEntries, activeDiagnosticTrailRollups.trailSummary?.droppedEntries, "Expected diagnostic issue audit-trail rollup summaries to mirror dropped trail counts");
  assert(activeDiagnosticTrailRollups.summary?.lastRunId, "Expected diagnostic issue audit-trail rollup summaries to expose the last compacted run id");
  assert((activeDiagnosticTrailRollups.historySummary?.totalEntries ?? 0) >= 1, "Expected diagnostic issue audit-trail rollup requests to expose further-compacted rollup history");
  assert((activeDiagnosticTrailRollups.compactedSummary?.totalEntries ?? 0) >= 1, "Expected diagnostic issue audit-trail rollup requests to expose aggregate history beyond retained history segments");
  const activeDiagnosticTrailRollupHistoryResponse = await fetchJson(activeDiagnosticIssueDetail.links.auditTrailRollupHistory!);
  const activeDiagnosticTrailRollupHistory = activeDiagnosticTrailRollupHistoryResponse.body as {
    issue: { id: string; currentlyDetected: boolean };
    page: { returned: number; total: number; nextCursor?: string };
    items: Array<{ totalEntries: number }>;
    summary?: { totalEntries: number };
    compactedSummary?: { totalEntries: number };
    rollupSummary?: { totalEntries: number };
  };
  assert.equal(activeDiagnosticTrailRollupHistoryResponse.status, 200, "Expected diagnostic issue audit-trail rollup-history requests to succeed");
  assert.equal(activeDiagnosticTrailRollupHistory.page.total, 2, "Expected diagnostic issue audit-trail rollup-history requests to retain the configured visible history segment window");
  assert((activeDiagnosticTrailRollupHistory.compactedSummary?.totalEntries ?? 0) >= 1, "Expected diagnostic issue audit-trail rollup-history requests to expose aggregate history beyond retained history segments");
  const activeDiagnosticTrailRollupColdHistoryResponse = await fetchJson(activeDiagnosticIssueDetail.links.auditTrailRollupColdHistory!);
  const activeDiagnosticTrailRollupColdHistory = activeDiagnosticTrailRollupColdHistoryResponse.body as {
    issue: { id: string; currentlyDetected: boolean };
    page: { returned: number; total: number; offset?: number; nextCursor?: string; previousCursor?: string };
    items: Array<{ totalEntries: number }>;
    summary?: { totalEntries: number };
    archive?: {
      summary?: { totalRollups: number; totalEntries: number };
      retention: { archivedSegments: number; totalEntries: number };
      artifact?: { artifactId: string; generatedAt?: string; segmentCount: number; totalEntries: number };
      links: { query: string; artifact?: string };
    };
    artifact?: { artifactId: string; generatedAt?: string; segmentCount: number; totalEntries: number };
  };
  assert.equal(activeDiagnosticTrailRollupColdHistoryResponse.status, 200, "Expected diagnostic issue audit-trail cold-history requests to succeed");
  assert.equal(activeDiagnosticTrailRollupColdHistory.summary?.totalEntries, activeDiagnosticIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries, "Expected diagnostic issue audit-trail cold-history responses to align with compacted history totals");
  assert((activeDiagnosticTrailRollupColdHistory.page.returned ?? 0) >= 1, "Expected diagnostic issue audit-trail cold-history requests to return archived cold-history buckets");
  assert.equal(activeDiagnosticTrailRollupColdHistory.page.offset, 0, "Expected diagnostic issue audit-trail cold-history requests to expose a page offset");
  assert.equal(activeDiagnosticTrailRollupColdHistory.page.previousCursor, undefined, "Expected the first diagnostic issue audit-trail cold-history page to omit previousCursor");
  assert.equal(activeDiagnosticTrailRollupColdHistory.archive?.summary?.totalEntries, activeDiagnosticTrailRollupColdHistory.summary?.totalEntries, "Expected diagnostic issue audit-trail cold-history archive views to reuse the top-level summary");
  assert.equal(activeDiagnosticTrailRollupColdHistory.archive?.retention.totalEntries, activeDiagnosticIssueDetail.audit?.rollupSummary?.totalEntries, "Expected diagnostic issue audit-trail cold-history archive views to expose full retention totals");
  assert.equal(activeDiagnosticTrailRollupColdHistory.archive?.artifact?.artifactId, activeDiagnosticTrailRollupColdHistory.artifact?.artifactId, "Expected diagnostic issue audit-trail cold-history archive views to reuse the artifact metadata");
  assert(activeDiagnosticTrailRollupColdHistory.artifact?.artifactId, "Expected diagnostic issue audit-trail cold-history responses to expose a persisted archive artifact id");
  const activeDiagnosticColdHistoryArtifactResponse = await fetchJson(activeDiagnosticIssueDetail.links.auditTrailRollupColdHistoryArtifact!);
  const activeDiagnosticColdHistoryArtifact = activeDiagnosticColdHistoryArtifactResponse.body as {
    artifact: {
      id: string;
      metadata?: {
        gatewayIssueAuditColdHistory?: boolean;
        segmentCount?: number;
        totalEntries?: number;
        visibleRollupLimit?: number;
        visibleHistoryLimit?: number;
      };
    };
  };
  assert.equal(activeDiagnosticColdHistoryArtifactResponse.status, 200, "Expected diagnostic cold-history artifact detail requests to succeed");
  assert.equal(activeDiagnosticColdHistoryArtifact.artifact.id, activeDiagnosticTrailRollupColdHistory.artifact?.artifactId, "Expected diagnostic cold-history artifact detail requests to return the referenced artifact");
  assert.equal(activeDiagnosticColdHistoryArtifact.artifact.metadata?.gatewayIssueAuditColdHistory, true, "Expected diagnostic cold-history artifacts to be explicitly marked");
  assert.equal(activeDiagnosticColdHistoryArtifact.artifact.metadata?.segmentCount, activeDiagnosticIssueDetail.audit?.coldHistory?.summary?.totalRollups, "Expected diagnostic cold-history artifacts to retain archived segment counts");
  assert.equal(activeDiagnosticColdHistoryArtifact.artifact.metadata?.totalEntries, activeDiagnosticIssueDetail.audit?.coldHistory?.summary?.totalEntries, "Expected diagnostic cold-history artifacts to retain archived entry counts");
  const activeDiagnosticTrailV1Response = await fetchJson(`/api/v1/admin/issues/${encodeURIComponent(diagnosticIssueId!)}/audit-trail?limit=1`);
  const activeDiagnosticTrailV1 = activeDiagnosticTrailV1Response.body as {
    page: { returned: number; total: number; nextCursor?: string };
    items: Array<{ runId: string }>;
    summary?: { totalEntries: number };
  };
  assert.equal(activeDiagnosticTrailV1Response.status, 200, "Expected diagnostic v1 issue audit-trail requests to succeed");
  assert.equal(activeDiagnosticTrailV1.page.returned, 1, "Expected diagnostic v1 issue audit-trail requests to honor limit");
  assert((activeDiagnosticTrailV1.summary?.totalEntries ?? 0) >= 1, "Expected diagnostic v1 issue audit-trail requests to expose trail summaries");
  const activeDiagnosticIssueDetailV1Response = await fetchJson(`/api/v1/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  const activeDiagnosticIssueDetailV1 = activeDiagnosticIssueDetailV1Response.body as {
    currentlyDetected: boolean;
    issue: { id: string; triage: { status: string } };
    history: Array<{ status: string }>;
    audit?: { lastAuditRunId?: string; lastDetectedByRunId?: string };
  };
  assert.equal(activeDiagnosticIssueDetailV1Response.status, 200, "Expected diagnostic v1 issue detail requests to succeed while the issue is active");
  assert.equal(activeDiagnosticIssueDetailV1.currentlyDetected, true, "Expected diagnostic v1 issue detail to report current detection");
  assert.equal(activeDiagnosticIssueDetailV1.issue.id, diagnosticIssueId, "Expected diagnostic v1 issue detail to retain the issue id");
  assert.equal(activeDiagnosticIssueDetailV1.issue.triage.status, "resolved", "Expected diagnostic v1 issue detail to expose resolved triage");
  assert(activeDiagnosticIssueDetailV1.history.length >= 3, "Expected diagnostic v1 issue detail to expose triage history");
  assert.equal(activeDiagnosticIssueDetailV1.audit?.lastAuditRunId, activeDiagnosticIssueDetail.audit?.lastAuditRunId, "Expected diagnostic v1 issue detail to retain issue-audit provenance");
  assert.equal(activeDiagnosticIssueDetailV1.audit?.lastDetectedByRunId, activeDiagnosticIssueDetail.audit?.lastDetectedByRunId, "Expected diagnostic v1 issue detail to retain last-detected audit provenance");
  const triagedDiagnosticTaskDebugResponse = await fetchJson(`/api/tasks/${triageTask.task.id}/debug`);
  const triagedDiagnosticTaskDebug = triagedDiagnosticTaskDebugResponse.body as {
    anomalies: Array<{ id: string; triage: { status: string; actorPrincipalId?: string } }>;
  };
  assert(
    triagedDiagnosticTaskDebug.anomalies.some((issue) =>
      issue.id === diagnosticIssueId
      && issue.triage.status === "resolved"
      && issue.triage.actorPrincipalId === "gateway-development"
    ),
    "Expected diagnostic task-debug snapshots to expose triaged anomalies"
  );
  const triagedDiagnosticEventsResponse = await fetchJson(`/api/tasks/${triageTask.task.id}/events`);
  const triagedDiagnosticEvents = triagedDiagnosticEventsResponse.body as {
    events: Array<{ source: string; type: string; data?: { actorPrincipalId?: string; issueStatus?: string } }>;
  };
  assert(
    triagedDiagnosticEvents.events.some((event) =>
      event.source === "gateway"
      && event.type === "task.issue_triaged"
      && event.data?.actorPrincipalId === "gateway-development"
      && event.data?.issueStatus === "resolved"
    ),
    "Expected diagnostic task events to persist issue triage audit events"
  );
  const triagedDiagnosticTimelineResponse = await fetchJson(`/api/tasks/${triageTask.task.id}/timeline`);
  const triagedDiagnosticTimeline = triagedDiagnosticTimelineResponse.body as Array<{ eventType: string }>;
  assert(
    triagedDiagnosticTimeline.some((event) => event.eventType === "issue_triaged"),
    "Expected diagnostic task timelines to record issue triage actions"
  );
  const completedTriageTask = await pollTask(
    triageTask.task.id,
    (task) => task.status === "completed",
    "diagnostic issue triage task completion"
  );
  assert.equal(completedTriageTask.result?.status, "success", "Expected diagnostic issue triage task to complete successfully");
  const historicalIssueAudit = await pollJsonPath(
    "/api/control/state",
    (body) => {
      const payload = body as {
        issueAudit?: {
          currentlyDetectedCount: number;
          historicalCount: number;
        };
      };
      if ((payload.issueAudit?.historicalCount ?? 0) >= 1) {
        return payload.issueAudit;
      }
      return undefined;
    },
    "diagnostic issue auditor to archive the resolved stale execution issue"
  );
  assert((historicalIssueAudit.historicalCount ?? 0) >= 1, "Expected diagnostic issue-auditor telemetry to retain archived stale issue counts");
  const storedDiagnosticIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  const storedDiagnosticIssueDetail = storedDiagnosticIssueDetailResponse.body as {
    currentlyDetected: boolean;
    issue: { id: string; triage: { status: string } };
    task: { status: string };
    executionRun?: { status: string };
    audit?: {
      lastAuditRunId?: string;
      lastDetectedByRunId?: string;
      lastArchivedByRunId?: string;
      firstDetected?: { runId: string; artifactRetentionState: string; links: { run?: string; artifact?: string } };
      lastDetected?: { runId: string; artifactRetentionState: string; links: { run?: string; artifact?: string } };
      lastArchived?: { runId: string; artifactRetentionState: string; links: { run?: string; artifact?: string } };
      lastAudit?: { runId: string; artifactRetentionState: string; links: { run?: string; artifact?: string } };
      trail: Array<{ runId: string; event: string; artifactRetentionState: string; links: { run?: string; artifact?: string } }>;
      trailSummary?: { totalEntries: number; detectedEntries: number; archivedEntries: number; droppedEntries: number; firstRunId: string; lastRunId: string };
      rollupSummary?: { totalRollups: number; totalEntries: number; detectedEntries: number; archivedEntries: number; firstRunId: string; lastRunId: string };
      rollupHistorySummary?: { totalRollups: number; totalEntries: number; detectedEntries: number; archivedEntries: number; firstRunId: string; lastRunId: string };
      rollupHistoryCompactedSummary?: { totalRollups: number; totalEntries: number; detectedEntries: number; archivedEntries: number; firstRunId: string; lastRunId: string };
      coldHistory?: {
        summary?: { totalRollups: number; totalEntries: number };
        artifact?: {
          artifactId: string;
          reconcile?: {
            reconcileId: string;
            mode: string;
            reason?: string;
            reconciledAt?: string;
            links: { self: string; artifact: string };
          };
          repair?: {
            count: number;
            applyCount: number;
            dryRunCount: number;
            lastReason?: string;
            lastReconcileId: string;
            lastReconcileArtifactId?: string;
          };
        };
        links: { query: string; artifact?: string; reconcile?: string; reconcileArtifact?: string; reconciles?: string; reconcilesV1?: string; reconcileMutations?: string; reconcileMutationsV1?: string };
      };
      repair?: {
        count: number;
        applyCount: number;
        dryRunCount: number;
        lastReason?: string;
        lastReconcileId: string;
        lastReconcileArtifactId?: string;
        lastReconciledAt?: string;
        links: { reconcile: string; reconcileArtifact?: string; reconciles: string; reconcilesV1: string; reconcileMutations: string; reconcileMutationsV1: string };
      };
      trailDroppedCount?: number;
    };
    evidence: { dossierArtifact?: { artifactId: string } };
    links: { auditTrail?: string; auditTrailRollups?: string; auditTrailRollupHistory?: string; auditTrailRollupColdHistory?: string; auditTrailRollupColdHistoryArtifact?: string; dossierArtifact?: string };
    actions: Array<{ id: string; enabled: boolean }>;
  };
  assert.equal(storedDiagnosticIssueDetailResponse.status, 200, "Expected diagnostic issue detail to remain available after the live issue clears");
  assert.equal(storedDiagnosticIssueDetail.currentlyDetected, false, "Expected diagnostic stored issue detail to report historical issues after completion");
  assert.equal(storedDiagnosticIssueDetail.issue.id, diagnosticIssueId, "Expected diagnostic stored issue detail to retain the issue id");
  assert.equal(storedDiagnosticIssueDetail.issue.triage.status, "resolved", "Expected diagnostic stored issue detail to retain resolved triage");
  assert.equal(storedDiagnosticIssueDetail.task.status, "completed", "Expected diagnostic stored issue detail to retain the completed task status");
  assert.equal(storedDiagnosticIssueDetail.executionRun?.status, "completed", "Expected diagnostic stored issue detail to expose terminal execution status");
  assert(storedDiagnosticIssueDetail.audit?.lastDetectedByRunId, "Expected diagnostic stored issue detail to preserve last-detected audit provenance");
  assert(storedDiagnosticIssueDetail.audit?.lastArchivedByRunId, "Expected diagnostic stored issue detail to preserve archive audit provenance");
  assert.equal(storedDiagnosticIssueDetail.audit?.lastAuditRunId, storedDiagnosticIssueDetail.audit?.lastArchivedByRunId, "Expected diagnostic stored issue detail to treat the archiving audit as the latest audit");
  assert(storedDiagnosticIssueDetail.audit?.firstDetected?.runId, "Expected diagnostic stored issue detail to preserve first-detected audit snapshots");
  assert(storedDiagnosticIssueDetail.audit?.lastArchived?.runId, "Expected diagnostic stored issue detail to preserve archived audit snapshots");
  assert.equal(storedDiagnosticIssueDetail.audit?.lastAudit?.runId, storedDiagnosticIssueDetail.audit?.lastArchived?.runId, "Expected diagnostic stored issue detail to align latest audit snapshots with archived provenance");
  assert((storedDiagnosticIssueDetail.audit?.trail.length ?? 0) >= 1, "Expected diagnostic stored issue detail to preserve compact audit trail entries");
  assert(storedDiagnosticIssueDetail.audit?.trail.some((entry) => entry.runId === storedDiagnosticIssueDetail.audit?.lastAuditRunId), "Expected diagnostic stored issue detail compact audit trail to include the latest audit run");
  assert((storedDiagnosticIssueDetail.audit?.trailSummary?.totalEntries ?? 0) >= (storedDiagnosticIssueDetail.audit?.trail.length ?? 0), "Expected diagnostic stored issue detail trail summaries to cover at least the visible compact trail");
  assert((storedDiagnosticIssueDetail.audit?.rollupSummary?.totalEntries ?? 0) >= 1, "Expected diagnostic stored issue detail to preserve compact audit trail rollup summaries");
  assert((storedDiagnosticIssueDetail.audit?.rollupHistorySummary?.totalEntries ?? 0) >= 1, "Expected diagnostic stored issue detail to preserve compacted rollup history summaries");
  assert((storedDiagnosticIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries ?? 0) >= 1, "Expected diagnostic stored issue detail to preserve further-compacted rollup history summaries");
  assert.equal(storedDiagnosticIssueDetail.audit?.coldHistory?.summary?.totalEntries, storedDiagnosticIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries, "Expected diagnostic stored issue detail cold-history summaries to align with compacted history totals");
  assert.equal(storedDiagnosticIssueDetail.audit?.coldHistory?.artifact?.artifactId, activeDiagnosticIssueDetail.audit?.coldHistory?.artifact?.artifactId, "Expected diagnostic stored issue detail to retain the same cold-history artifact id");
  assert.equal(storedDiagnosticIssueDetail.audit?.coldHistory?.links.query, storedDiagnosticIssueDetail.links.auditTrailRollupColdHistory, "Expected diagnostic stored issue detail cold-history links to reuse the cold-history query link");
  assert.equal(storedDiagnosticIssueDetail.audit?.coldHistory?.links.artifact, storedDiagnosticIssueDetail.links.auditTrailRollupColdHistoryArtifact, "Expected diagnostic stored issue detail cold-history links to reuse the cold-history artifact link");
  assert.equal(storedDiagnosticIssueDetail.audit?.repair, undefined, "Expected diagnostic stored issue detail to omit issue-level repair summaries before any rebuild occurs");
  assert.equal(storedDiagnosticIssueDetail.audit?.rollupSummary?.totalEntries, storedDiagnosticIssueDetail.audit?.trailSummary?.droppedEntries, "Expected diagnostic stored issue detail rollup summaries to mirror dropped trail counts");
  assert.equal(storedDiagnosticIssueDetail.audit?.trailSummary?.lastRunId, storedDiagnosticIssueDetail.audit?.lastAuditRunId, "Expected diagnostic stored issue detail trail summaries to end at the latest audit run");
  const storedDiagnosticTrailResponse = await fetchJson(storedDiagnosticIssueDetail.links.auditTrail!);
  const storedDiagnosticTrail = storedDiagnosticTrailResponse.body as {
    issue: { id: string; currentlyDetected: boolean };
    items: Array<{ event: string }>;
    summary?: { archivedEntries: number; totalEntries: number };
    rollups?: { totalEntries: number };
  };
  assert.equal(storedDiagnosticTrailResponse.status, 200, "Expected diagnostic stored issue audit-trail requests to remain available after live issues clear");
  assert.equal(storedDiagnosticTrail.issue.currentlyDetected, false, "Expected diagnostic stored issue audit-trail requests to report historical issue state");
  assert((storedDiagnosticTrail.summary?.totalEntries ?? 0) >= 1, "Expected diagnostic stored issue audit-trail summaries to expose compact history counts");
  assert((storedDiagnosticTrail.rollups?.totalEntries ?? 0) >= 1, "Expected diagnostic stored issue audit-trail requests to expose compacted history rollups");
  const storedDiagnosticTrailRollupsResponse = await fetchJson(storedDiagnosticIssueDetail.links.auditTrailRollups!);
  const storedDiagnosticTrailRollups = storedDiagnosticTrailRollupsResponse.body as {
    issue: { id: string; currentlyDetected: boolean };
    page: { returned: number; total: number };
    items: Array<{ totalEntries: number }>;
    summary?: { totalEntries: number };
    historySummary?: { totalEntries: number };
    compactedSummary?: { totalEntries: number };
    trailSummary?: { droppedEntries: number };
  };
  assert.equal(storedDiagnosticTrailRollupsResponse.status, 200, "Expected diagnostic stored issue audit-trail rollup requests to remain available after live issues clear");
  assert.equal(storedDiagnosticTrailRollups.issue.currentlyDetected, false, "Expected diagnostic stored issue audit-trail rollup requests to report historical issue state");
  assert((storedDiagnosticTrailRollups.page.returned ?? 0) >= 1, "Expected diagnostic stored issue audit-trail rollup requests to retain compacted history buckets");
  assert.equal(storedDiagnosticTrailRollups.page.total, 1, "Expected diagnostic stored issue audit-trail rollup requests to retain only the configured visible rollup bucket window");
  assert.equal(storedDiagnosticTrailRollups.summary?.totalEntries, storedDiagnosticTrailRollups.trailSummary?.droppedEntries, "Expected diagnostic stored issue audit-trail rollup summaries to mirror dropped trail counts");
  assert((storedDiagnosticTrailRollups.historySummary?.totalEntries ?? 0) >= 1, "Expected diagnostic stored issue audit-trail rollup requests to preserve further-compacted rollup history");
  assert((storedDiagnosticTrailRollups.compactedSummary?.totalEntries ?? 0) >= 1, "Expected diagnostic stored issue audit-trail rollup requests to expose aggregate history beyond retained history segments");
  const storedDiagnosticTrailRollupHistoryResponse = await fetchJson(storedDiagnosticIssueDetail.links.auditTrailRollupHistory!);
  const storedDiagnosticTrailRollupHistory = storedDiagnosticTrailRollupHistoryResponse.body as {
    issue: { id: string; currentlyDetected: boolean };
    page: { returned: number; total: number };
    items: Array<{ totalEntries: number }>;
    summary?: { totalEntries: number };
    compactedSummary?: { totalEntries: number };
  };
  assert.equal(storedDiagnosticTrailRollupHistoryResponse.status, 200, "Expected diagnostic stored issue audit-trail rollup-history requests to remain available after live issues clear");
  assert.equal(storedDiagnosticTrailRollupHistory.page.total, 2, "Expected diagnostic stored issue audit-trail rollup-history requests to retain the configured visible history segment window");
  assert((storedDiagnosticTrailRollupHistory.compactedSummary?.totalEntries ?? 0) >= 1, "Expected diagnostic stored issue audit-trail rollup-history requests to preserve aggregate history beyond retained history segments");
  const storedDiagnosticTrailRollupColdHistoryResponse = await fetchJson(storedDiagnosticIssueDetail.links.auditTrailRollupColdHistory!);
  const storedDiagnosticTrailRollupColdHistory = storedDiagnosticTrailRollupColdHistoryResponse.body as {
    issue: { id: string; currentlyDetected: boolean };
    page: { returned: number; total: number };
    items: Array<{ totalEntries: number }>;
    summary?: { totalEntries: number };
    archive?: { artifact?: { artifactId: string } };
    artifact?: { artifactId: string };
  };
  assert.equal(storedDiagnosticTrailRollupColdHistoryResponse.status, 200, "Expected diagnostic stored issue audit-trail cold-history requests to remain available after live issues clear");
  assert.equal(storedDiagnosticTrailRollupColdHistory.summary?.totalEntries, storedDiagnosticIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries, "Expected diagnostic stored issue audit-trail cold-history responses to align with compacted history totals");
  assert((storedDiagnosticTrailRollupColdHistory.page.returned ?? 0) >= 1, "Expected diagnostic stored issue audit-trail cold-history requests to preserve archived cold-history buckets");
  assert.equal(storedDiagnosticTrailRollupColdHistory.artifact?.artifactId, activeDiagnosticTrailRollupColdHistory.artifact?.artifactId, "Expected diagnostic stored issue audit-trail cold-history responses to retain the same archive artifact id");
  assert.equal(storedDiagnosticTrailRollupColdHistory.archive?.artifact?.artifactId, storedDiagnosticTrailRollupColdHistory.artifact?.artifactId, "Expected diagnostic stored issue audit-trail cold-history archive views to retain the same archive artifact id");
  if (storedDiagnosticIssueDetail.audit?.firstDetected?.artifactRetentionState === "pruned") {
    assert.equal(storedDiagnosticIssueDetail.audit.firstDetected.links.run, undefined, "Expected pruned diagnostic stored first-detected audit snapshots to drop run links");
    assert.equal(storedDiagnosticIssueDetail.audit.firstDetected.links.artifact, undefined, "Expected pruned diagnostic stored first-detected audit snapshots to drop artifact links");
  }
  assert.equal(storedDiagnosticIssueDetail.evidence.dossierArtifact?.artifactId, activeDiagnosticIssueDetail.evidence.dossierArtifact?.artifactId, "Expected diagnostic stored issue detail to retain the same dossier artifact id");
  assert(
    storedDiagnosticIssueDetail.actions.some((action) => action.id === "task.retry" && action.enabled),
    "Expected diagnostic stored issue detail to expose retry as an enabled remediation"
  );
  const storedDiagnosticDossierArtifactResponse = await fetchJson(storedDiagnosticIssueDetail.links.dossierArtifact!);
  const storedDiagnosticDossierArtifact = storedDiagnosticDossierArtifactResponse.body as {
    artifact: {
      id: string;
      metadata?: { currentlyDetected?: boolean; coldHistoryArtifactId?: string; coldHistoryReconcileId?: string; coldHistoryReconcileArtifactId?: string; coldHistoryRepairCount?: number; coldHistoryLastReconcileReason?: string };
      content?: string;
    };
  };
  assert.equal(storedDiagnosticDossierArtifactResponse.status, 200, "Expected stored diagnostic dossier artifact detail requests to succeed");
  assert.equal(storedDiagnosticDossierArtifact.artifact.id, storedDiagnosticIssueDetail.evidence.dossierArtifact!.artifactId, "Expected stored diagnostic dossier artifact detail requests to return the referenced artifact");
  assert.equal(storedDiagnosticDossierArtifact.artifact.metadata?.currentlyDetected, false, "Expected stored diagnostic dossier artifacts to reflect archived issue state");
  assert.equal(storedDiagnosticDossierArtifact.artifact.metadata?.coldHistoryArtifactId, storedDiagnosticIssueDetail.audit?.coldHistory?.artifact?.artifactId, "Expected stored diagnostic dossier artifacts to retain the cold-history artifact id");
  assert.equal(storedDiagnosticDossierArtifact.artifact.metadata?.coldHistoryReconcileId, undefined, "Expected stored diagnostic dossier artifacts to omit cold-history reconcile ids before any rebuild occurs");
  assert.equal(storedDiagnosticDossierArtifact.artifact.metadata?.coldHistoryRepairCount, undefined, "Expected stored diagnostic dossier artifacts to omit cold-history repair counts before any rebuild occurs");
  assert(storedDiagnosticDossierArtifact.artifact.content?.includes("\"currentlyDetected\": false"), "Expected stored diagnostic dossier artifact payloads to reflect archived issue state");
  const deletedDiagnosticColdHistoryArtifact = await handle.env.artifactStore.delete(storedDiagnosticIssueDetail.audit!.coldHistory!.artifact!.artifactId);
  assert.equal(deletedDiagnosticColdHistoryArtifact.status, "deleted", "Expected diagnostic rebuild coverage to delete the stored cold-history artifact");
  const rebuiltDiagnosticColdHistoryReconcileResponse = await fetchJson("/api/admin/issue-audit/cold-history/reconcile", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      taskId: triageTask.task.id
    })
  });
  const rebuiltDiagnosticColdHistoryReconcile = rebuiltDiagnosticColdHistoryReconcileResponse.body as {
    operation: {
      reconcileId: string;
      dryRun: boolean;
      artifactId?: string;
      links: { self: string; artifact: string };
    };
    result: { rebuiltIssueArtifacts: number };
  };
  assert.equal(rebuiltDiagnosticColdHistoryReconcileResponse.status, 200, "Expected diagnostic cold-history reconcile rebuild requests to succeed");
  assert.equal(rebuiltDiagnosticColdHistoryReconcile.operation.dryRun, false, "Expected diagnostic cold-history reconcile rebuild requests to record apply mode");
  assert.equal(rebuiltDiagnosticColdHistoryReconcile.result.rebuiltIssueArtifacts, 1, "Expected diagnostic cold-history reconcile rebuild requests to rebuild the missing issue artifact");
  const rebuiltStoredDiagnosticIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  const rebuiltStoredDiagnosticIssueDetail = rebuiltStoredDiagnosticIssueDetailResponse.body as typeof storedDiagnosticIssueDetail;
  assert.equal(rebuiltStoredDiagnosticIssueDetailResponse.status, 200, "Expected diagnostic stored issue detail requests to remain available after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.artifact?.artifactId, storedDiagnosticIssueDetail.audit?.coldHistory?.artifact?.artifactId, "Expected diagnostic rebuild coverage to preserve the cold-history artifact id");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.artifact?.reconcile?.reconcileId, rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId, "Expected diagnostic stored issue detail to expose cold-history reconcile provenance after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.artifact?.reconcile?.mode, "summary_rebuild", "Expected diagnostic stored issue detail to label rebuilt cold-history provenance");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.artifact?.repair?.count, 1, "Expected diagnostic stored issue detail to expose cold-history repair counts after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.artifact?.repair?.applyCount, 1, "Expected diagnostic stored issue detail cold-history artifact repair summaries to expose apply-mode counts after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.artifact?.repair?.dryRunCount, 0, "Expected diagnostic stored issue detail cold-history artifact repair summaries to expose zero dry-run counts after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.artifact?.repair?.lastReason, "missing_artifact", "Expected diagnostic stored issue detail to expose the latest cold-history repair reason after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.artifact?.repair?.lastReconcileArtifactId, rebuiltDiagnosticColdHistoryReconcile.operation.artifactId, "Expected diagnostic stored issue detail cold-history artifact repair summaries to expose reconcile artifact ids after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.repair?.count, 1, "Expected diagnostic stored issue detail to expose issue-level repair counts after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.repair?.applyCount, 1, "Expected diagnostic stored issue detail to expose issue-level apply repair counts after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.repair?.dryRunCount, 0, "Expected diagnostic stored issue detail to expose zero issue-level dry-run repair counts after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.repair?.lastReconcileId, rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId, "Expected diagnostic stored issue detail to expose issue-level reconcile ids after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.repair?.lastReconcileArtifactId, rebuiltDiagnosticColdHistoryReconcile.operation.artifactId, "Expected diagnostic stored issue detail to expose issue-level reconcile artifact ids after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.repair?.lastReason, "missing_artifact", "Expected diagnostic stored issue detail to expose issue-level repair reasons after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.repair?.links.reconcile, rebuiltDiagnosticColdHistoryReconcile.operation.links.self, "Expected diagnostic stored issue detail to expose issue-level reconcile detail links after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.repair?.links.reconcileArtifact, rebuiltDiagnosticColdHistoryReconcile.operation.links.artifact, "Expected diagnostic stored issue detail to expose issue-level reconcile artifact links after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.repair?.links.reconciles, `/api/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(diagnosticIssueId!)}`, "Expected diagnostic stored issue detail to expose issue-level reconcile history links after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.repair?.links.reconcileMutations, `/api/admin/issue-audit/cold-history/reconciles/mutations?issueId=${encodeURIComponent(diagnosticIssueId!)}`, "Expected diagnostic stored issue detail to expose issue-level reconcile mutation links after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.links.reconcile, rebuiltDiagnosticColdHistoryReconcile.operation.links.self, "Expected diagnostic stored issue detail cold-history links to expose reconcile detail links after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.links.reconcileArtifact, rebuiltDiagnosticColdHistoryReconcile.operation.links.artifact, "Expected diagnostic stored issue detail cold-history links to expose reconcile artifact links after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.links.reconciles, `/api/admin/issue-audit/cold-history/reconciles?issueId=${encodeURIComponent(diagnosticIssueId!)}`, "Expected diagnostic stored issue detail cold-history links to expose issue-scoped reconcile history links after rebuild");
  assert.equal(rebuiltStoredDiagnosticIssueDetail.audit?.coldHistory?.links.reconcileMutations, `/api/admin/issue-audit/cold-history/reconciles/mutations?issueId=${encodeURIComponent(diagnosticIssueId!)}`, "Expected diagnostic stored issue detail cold-history links to expose issue-scoped reconcile mutation history links after rebuild");
  const rebuiltDiagnosticIssueScopedReconcileListResponse = await fetchJson(rebuiltStoredDiagnosticIssueDetail.audit!.coldHistory!.links.reconciles!);
  const rebuiltDiagnosticIssueScopedReconcileList = rebuiltDiagnosticIssueScopedReconcileListResponse.body as {
    query: { issueId?: string };
    items: Array<{ reconcileId: string; dryRun: boolean }>;
  };
  assert.equal(rebuiltDiagnosticIssueScopedReconcileListResponse.status, 200, "Expected diagnostic issue-scoped reconcile history requests to succeed after rebuild");
  assert.equal(rebuiltDiagnosticIssueScopedReconcileList.query.issueId, diagnosticIssueId, "Expected diagnostic issue-scoped reconcile history requests to retain issue filters");
  assert(rebuiltDiagnosticIssueScopedReconcileList.items.some((entry) => entry.reconcileId === rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId && entry.dryRun === false), "Expected diagnostic issue-scoped reconcile history requests to include the applied rebuild operation");
  const rebuiltDiagnosticIssueScopedMutationListResponse = await fetchJson(rebuiltStoredDiagnosticIssueDetail.audit!.coldHistory!.links.reconcileMutations!);
  const rebuiltDiagnosticIssueScopedMutationList = rebuiltDiagnosticIssueScopedMutationListResponse.body as {
    query: { issueId?: string };
    summary: { totalMutations: number; rebuildIssueArtifactCount: number };
    items: Array<{
      reconcileId: string;
      dryRun: boolean;
      kind: string;
      reason: string;
      issue?: { issueId: string };
      links: { reconcile: string; reconcileArtifact: string };
    }>;
  };
  assert.equal(rebuiltDiagnosticIssueScopedMutationListResponse.status, 200, "Expected diagnostic issue-scoped reconcile mutation history requests to succeed after rebuild");
  assert.equal(rebuiltDiagnosticIssueScopedMutationList.query.issueId, diagnosticIssueId, "Expected diagnostic issue-scoped reconcile mutation history requests to retain issue filters");
  assert.equal(rebuiltDiagnosticIssueScopedMutationList.summary.totalMutations, 1, "Expected diagnostic issue-scoped reconcile mutation history requests to expose one rebuild mutation");
  assert.equal(rebuiltDiagnosticIssueScopedMutationList.summary.rebuildIssueArtifactCount, 1, "Expected diagnostic issue-scoped reconcile mutation history requests to count rebuild mutations");
  assert(rebuiltDiagnosticIssueScopedMutationList.items.some((entry) =>
    entry.reconcileId === rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId
    && entry.dryRun === false
    && entry.kind === "rebuild_issue_artifact"
    && entry.reason === "missing_artifact"
    && entry.issue?.issueId === diagnosticIssueId
    && entry.links.reconcile === rebuiltDiagnosticColdHistoryReconcile.operation.links.self
    && entry.links.reconcileArtifact === rebuiltDiagnosticColdHistoryReconcile.operation.links.artifact
  ), "Expected diagnostic issue-scoped reconcile mutation history requests to include the applied rebuild mutation");
  const rebuiltStoredDiagnosticDossierArtifactResponse = await fetchJson(rebuiltStoredDiagnosticIssueDetail.links.dossierArtifact!);
  const rebuiltStoredDiagnosticDossierArtifact = rebuiltStoredDiagnosticDossierArtifactResponse.body as typeof storedDiagnosticDossierArtifact;
  assert.equal(rebuiltStoredDiagnosticDossierArtifactResponse.status, 200, "Expected rebuilt stored diagnostic dossier artifact detail requests to succeed");
  assert.equal(rebuiltStoredDiagnosticDossierArtifact.artifact.metadata?.coldHistoryReconcileId, rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId, "Expected rebuilt stored diagnostic dossier artifacts to retain cold-history reconcile ids");
  assert.equal(rebuiltStoredDiagnosticDossierArtifact.artifact.metadata?.coldHistoryReconcileArtifactId, rebuiltDiagnosticColdHistoryReconcile.operation.artifactId, "Expected rebuilt stored diagnostic dossier artifacts to retain cold-history reconcile artifact ids");
  assert.equal(rebuiltStoredDiagnosticDossierArtifact.artifact.metadata?.coldHistoryRepairCount, 1, "Expected rebuilt stored diagnostic dossier artifacts to retain cold-history repair counts");
  assert.equal(rebuiltStoredDiagnosticDossierArtifact.artifact.metadata?.coldHistoryLastReconcileReason, "missing_artifact", "Expected rebuilt stored diagnostic dossier artifacts to retain the latest cold-history repair reason");
  assert(rebuiltStoredDiagnosticDossierArtifact.artifact.content?.includes(rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId), "Expected rebuilt stored diagnostic dossier artifact payloads to retain cold-history reconcile provenance");
  const rebuiltStoredDiagnosticColdHistoryArtifactResponse = await fetchJson(rebuiltStoredDiagnosticIssueDetail.links.auditTrailRollupColdHistoryArtifact!);
  const rebuiltStoredDiagnosticColdHistoryArtifact = rebuiltStoredDiagnosticColdHistoryArtifactResponse.body as {
    artifact: {
      id: string;
      metadata?: {
        reconcileId?: string;
        reconcileArtifactId?: string;
        reconciledFromSummary?: boolean;
      };
    };
  };
  assert.equal(rebuiltStoredDiagnosticColdHistoryArtifactResponse.status, 200, "Expected rebuilt stored diagnostic cold-history artifact detail requests to succeed");
  assert.equal(rebuiltStoredDiagnosticColdHistoryArtifact.artifact.metadata?.reconcileId, rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId, "Expected rebuilt stored diagnostic cold-history artifacts to retain reconcile ids");
  assert.equal(rebuiltStoredDiagnosticColdHistoryArtifact.artifact.metadata?.reconcileArtifactId, rebuiltDiagnosticColdHistoryReconcile.operation.artifactId, "Expected rebuilt stored diagnostic cold-history artifacts to retain reconcile artifact ids");
  assert.equal(rebuiltStoredDiagnosticColdHistoryArtifact.artifact.metadata?.reconciledFromSummary, true, "Expected rebuilt stored diagnostic cold-history artifacts to remain marked as summary rebuilds");
  const repairedDiagnosticStateResponse = await fetchJson("/api/state");
  const repairedDiagnosticState = repairedDiagnosticStateResponse.body as {
    issueAudit?: {
      repairSummary?: {
        issueCount: number;
        repairCount: number;
        applyCount: number;
        dryRunCount: number;
        lastIssueId?: string;
        lastReconcileId?: string;
        lastReconcileArtifactId?: string;
        links: { issues: string; issuesV1: string; reconciles: string; reconcileMutations: string };
      };
      repairCoverage?: {
        status: string;
        durableIssueCount: number;
        backfillPendingIssueCount: number;
        absentIssueCount: number;
        degradedIssueCount: number;
        criticalIssueCount: number;
        sampleLimit: number;
        backfillPendingSamples: Array<{ issueId: string; health: string; sources: string[]; links: { issue: string; task: string } }>;
        degradedSamples: Array<{ issueId: string; health: string; sources: string[]; links: { issue: string; task: string } }>;
        criticalSamples: Array<{ issueId: string; health: string; sources: string[]; links: { issue: string; task: string } }>;
        absentSamples: Array<{ issueId: string; sources: string[]; links: { issue: string; task: string } }>;
        preservation: {
          runCount: number;
          hydratedIssueCount: number;
          lastCriticalIssueCount: number;
          lastDegradedIssueCount: number;
          lastHydratedIssueCount: number;
          sampleLimit: number;
          lastRunAt?: string;
          lastHydratedAt?: string;
          lastHydratedSamples: Array<{
            issueId: string;
            health: string;
            sources: string[];
            preservation?: { policy: string; trigger: string; coverageHealth: string; sources: string[] };
            links: { issue: string; task: string };
          }>;
          policyCounts: { criticalSingleSourceCount: number; degradedMultiSourceCount: number };
          triggerCounts: { issueAuditCycleCount: number; sourceLossGuardCount: number };
          sourceCounts: { coldHistoryArtifactCount: number; issueDossierCount: number; reconcileLedgerCount: number };
          links: { degradedPolicyIssues: string; issueAuditCycleIssues: string };
        };
        links: { healthyIssues: string; criticalIssues: string; backfillPendingIssues: string; backfillPendingFromIssueDossierIssues: string; absentIssues: string };
      };
    };
  };
  assert.equal(repairedDiagnosticStateResponse.status, 200, "Expected state requests to remain available after diagnostic rebuilds");
  assert.equal(repairedDiagnosticState.issueAudit?.repairSummary?.issueCount, 1, "Expected state issue-audit summaries to expose one repaired issue after rebuild");
  assert.equal(repairedDiagnosticState.issueAudit?.repairSummary?.repairCount, 1, "Expected state issue-audit summaries to expose one total repair after rebuild");
  assert.equal(repairedDiagnosticState.issueAudit?.repairSummary?.applyCount, 1, "Expected state issue-audit summaries to expose one applied repair after rebuild");
  assert.equal(repairedDiagnosticState.issueAudit?.repairSummary?.dryRunCount, 0, "Expected state issue-audit summaries to expose zero dry-run repairs after rebuild");
  assert.equal(repairedDiagnosticState.issueAudit?.repairSummary?.lastIssueId, diagnosticIssueId, "Expected state issue-audit summaries to retain the repaired issue id after rebuild");
  assert.equal(repairedDiagnosticState.issueAudit?.repairSummary?.lastReconcileId, rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId, "Expected state issue-audit summaries to retain the latest repair reconcile id after rebuild");
  assert.equal(repairedDiagnosticState.issueAudit?.repairSummary?.lastReconcileArtifactId, rebuiltDiagnosticColdHistoryReconcile.operation.artifactId, "Expected state issue-audit summaries to retain the latest repair reconcile artifact id after rebuild");
  assert.equal(repairedDiagnosticState.issueAudit?.repairSummary?.links.issues, "/api/admin/issues?repaired=true", "Expected state issue-audit summaries to expose repaired-issue list links");
  assert.equal(repairedDiagnosticState.issueAudit?.repairCoverage?.durableIssueCount, 1, "Expected state issue-audit summaries to expose one durable repair summary after rebuild");
  assert.equal(repairedDiagnosticState.issueAudit?.repairCoverage?.backfillPendingIssueCount, 0, "Expected state issue-audit summaries to expose zero pending repair backfills after rebuild");
  assert.equal(repairedDiagnosticState.issueAudit?.repairCoverage?.status, "healthy", "Expected state issue-audit summaries to expose healthy repair-coverage state after rebuild");
  assert.equal(repairedDiagnosticState.issueAudit?.repairCoverage?.sampleLimit, 5, "Expected state issue-audit summaries to expose the repair-coverage sample cap");
  assert.equal(repairedDiagnosticState.issueAudit?.repairCoverage?.links.healthyIssues, "/api/admin/issues?repairCoverageHealth=healthy", "Expected state issue-audit summaries to expose healthy repair-coverage issue links");
  const repairedDiagnosticArtifactSourceInventory = (repairedDiagnosticState as {
    issueAudit?: {
      artifactSourceInventory?: {
        status?: string;
      };
    };
  }).issueAudit?.artifactSourceInventory;
  assert.equal(repairedDiagnosticArtifactSourceInventory?.status, "healthy", "Expected diagnostic state issue-audit summaries to expose healthy artifact source inventory status");
  const repairedDiagnosticIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
  const repairedDiagnosticIssueAuditSnapshot = repairedDiagnosticIssueAuditSnapshotResponse.body as {
    summary: {
      repairSummary?: {
        issueCount: number;
        repairCount: number;
        applyCount: number;
        dryRunCount: number;
        lastIssueId?: string;
        lastReconcileId?: string;
        lastReconcileArtifactId?: string;
        links: { issues: string; lastIssue?: string; lastReconcile?: string; lastReconcileArtifact?: string };
      };
      repairCoverage?: {
        status: string;
        durableIssueCount: number;
        backfillPendingIssueCount: number;
        absentIssueCount: number;
        degradedIssueCount: number;
        criticalIssueCount: number;
        sampleLimit: number;
        backfillPendingSamples: Array<{ issueId: string; health: string; sources: string[]; links: { issue: string; task: string } }>;
        degradedSamples: Array<{ issueId: string; health: string; sources: string[]; links: { issue: string; task: string } }>;
        criticalSamples: Array<{ issueId: string; health: string; sources: string[]; links: { issue: string; task: string } }>;
        absentSamples: Array<{ issueId: string; sources: string[]; links: { issue: string; task: string } }>;
        preservation: {
          runCount: number;
          hydratedIssueCount: number;
          lastCriticalIssueCount: number;
          lastDegradedIssueCount: number;
          lastHydratedIssueCount: number;
          sampleLimit: number;
          lastRunAt?: string;
          lastHydratedAt?: string;
          lastHydratedSamples: Array<{
            issueId: string;
            health: string;
            sources: string[];
            preservation?: { policy: string; trigger: string; coverageHealth: string; sources: string[] };
            links: { issue: string; task: string };
          }>;
          policyCounts: { criticalSingleSourceCount: number; degradedMultiSourceCount: number };
          triggerCounts: { issueAuditCycleCount: number; sourceLossGuardCount: number };
          sourceCounts: { coldHistoryArtifactCount: number; issueDossierCount: number; reconcileLedgerCount: number };
          links: { degradedPolicyIssues: string; issueAuditCycleIssues: string };
        };
        links: { healthyIssues: string; criticalIssues: string; backfillPendingIssues: string; backfillPendingFromIssueDossierIssues: string; absentIssues: string };
      };
    };
  };
  assert.equal(repairedDiagnosticIssueAuditSnapshotResponse.status, 200, "Expected diagnostic issue-audit snapshot requests to remain available after rebuild");
  assert.equal(repairedDiagnosticIssueAuditSnapshot.summary.repairSummary?.issueCount, 1, "Expected diagnostic issue-audit snapshots to expose one repaired issue after rebuild");
  assert.equal(repairedDiagnosticIssueAuditSnapshot.summary.repairSummary?.repairCount, 1, "Expected diagnostic issue-audit snapshots to expose one total repair after rebuild");
  assert.equal(repairedDiagnosticIssueAuditSnapshot.summary.repairSummary?.lastIssueId, diagnosticIssueId, "Expected diagnostic issue-audit snapshots to retain the repaired issue id after rebuild");
  assert.equal(repairedDiagnosticIssueAuditSnapshot.summary.repairSummary?.lastReconcileId, rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId, "Expected diagnostic issue-audit snapshots to retain the latest repair reconcile id after rebuild");
  assert.equal(repairedDiagnosticIssueAuditSnapshot.summary.repairSummary?.links.issues, "/api/admin/issues?repaired=true", "Expected diagnostic issue-audit snapshots to expose repaired-issue list links");
  assert.equal(repairedDiagnosticIssueAuditSnapshot.summary.repairSummary?.links.lastIssue, `/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`, "Expected diagnostic issue-audit snapshots to expose last repaired issue links");
  assert.equal(repairedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.durableIssueCount, 1, "Expected diagnostic issue-audit snapshots to expose one durable repair summary after rebuild");
  assert.equal(repairedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.backfillPendingIssueCount, 0, "Expected diagnostic issue-audit snapshots to expose zero pending repair backfills after rebuild");
  assert.equal(repairedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.status, "healthy", "Expected diagnostic issue-audit snapshots to expose healthy repair-coverage state after rebuild");
  assert.equal(repairedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.backfillPendingSamples.length, 0, "Expected diagnostic issue-audit snapshots to expose zero pending repair samples after rebuild");
  const repairedDiagnosticIssuesResponse = await fetchJson("/api/admin/issues?repaired=true");
  const repairedDiagnosticIssues = repairedDiagnosticIssuesResponse.body as {
    summary: { total: number; historicalCount: number };
    issues: Array<{ id: string; currentlyDetected: boolean; triage: { status: string } }>;
  };
  assert.equal(repairedDiagnosticIssuesResponse.status, 200, "Expected repaired diagnostic issue list requests to succeed");
  assert.equal(repairedDiagnosticIssues.summary.total, 1, "Expected repaired diagnostic issue list requests to expose one repaired issue");
  assert.equal(repairedDiagnosticIssues.summary.historicalCount, 1, "Expected repaired diagnostic issue list requests to retain historical repaired issue counts");
  assert.equal(repairedDiagnosticIssues.issues[0]?.id, diagnosticIssueId, "Expected repaired diagnostic issue list requests to retain the repaired issue id");
  assert.equal(repairedDiagnosticIssues.issues[0]?.currentlyDetected, false, "Expected repaired diagnostic issue list requests to expose archived issue state");
  const deletedRebuiltDiagnosticColdHistoryArtifact = await handle.env.artifactStore.delete(rebuiltStoredDiagnosticIssueDetail.audit!.coldHistory!.artifact!.artifactId);
  assert.equal(deletedRebuiltDiagnosticColdHistoryArtifact.status, "deleted", "Expected diagnostic post-rebuild coverage to delete the rebuilt cold-history artifact");
  const postPruneStoredDiagnosticIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  const postPruneStoredDiagnosticIssueDetail = postPruneStoredDiagnosticIssueDetailResponse.body as typeof storedDiagnosticIssueDetail;
  assert.equal(postPruneStoredDiagnosticIssueDetailResponse.status, 200, "Expected diagnostic stored issue detail requests to remain available after pruning rebuilt cold-history artifacts");
  assert.equal(postPruneStoredDiagnosticIssueDetail.audit?.coldHistory, undefined, "Expected diagnostic stored issue detail to drop cold-history archive views once rebuilt artifacts are pruned again");
  assert.equal(postPruneStoredDiagnosticIssueDetail.audit?.repair?.count, 1, "Expected diagnostic stored issue detail to retain issue-level repair counts after pruning rebuilt artifacts");
  assert.equal(postPruneStoredDiagnosticIssueDetail.audit?.repair?.applyCount, 1, "Expected diagnostic stored issue detail to retain issue-level apply repair counts after pruning rebuilt artifacts");
  assert.equal(postPruneStoredDiagnosticIssueDetail.audit?.repair?.dryRunCount, 0, "Expected diagnostic stored issue detail to retain zero issue-level dry-run repair counts after pruning rebuilt artifacts");
  assert.equal(postPruneStoredDiagnosticIssueDetail.audit?.repair?.lastReconcileId, rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId, "Expected diagnostic stored issue detail to retain issue-level reconcile ids after pruning rebuilt artifacts");
  assert.equal(postPruneStoredDiagnosticIssueDetail.audit?.repair?.lastReconcileArtifactId, rebuiltDiagnosticColdHistoryReconcile.operation.artifactId, "Expected diagnostic stored issue detail to retain issue-level reconcile artifact ids after pruning rebuilt artifacts");
  assert.equal(postPruneStoredDiagnosticIssueDetail.audit?.repair?.lastReason, "missing_artifact", "Expected diagnostic stored issue detail to retain issue-level repair reasons after pruning rebuilt artifacts");
  assert.equal(postPruneStoredDiagnosticIssueDetail.audit?.repair?.links.reconcile, rebuiltDiagnosticColdHistoryReconcile.operation.links.self, "Expected diagnostic stored issue detail to retain issue-level reconcile detail links after pruning rebuilt artifacts");
  await clearIssueLevelRepairSummary(triageTask.task.id, diagnosticIssueId!, {
    dropReconcileDetails: true
  });
  const downgradedDiagnosticIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  await (handle.env.issueAuditor as unknown as {
    refreshSummaryCounts: () => Promise<void>;
  }).refreshSummaryCounts();
  const downgradedDiagnosticIssueDetail = downgradedDiagnosticIssueDetailResponse.body as typeof storedDiagnosticIssueDetail & {
    audit?: {
      repairCoverage?: {
        status: string;
        health: string;
        hasRepairHistory: boolean;
        sources: string[];
      };
    };
  };
  assert.equal(downgradedDiagnosticIssueDetailResponse.status, 200, "Expected downgraded diagnostic issue detail requests to remain available");
  assert.equal(downgradedDiagnosticIssueDetail.audit?.repair, undefined, "Expected downgraded diagnostic issue detail to drop issue-level repair summaries before legacy hydration");
  assert.equal(downgradedDiagnosticIssueDetail.audit?.repairCoverage?.status, "backfill_pending", "Expected downgraded diagnostic issue detail to expose pending repair backfills before legacy hydration");
  assert.equal(downgradedDiagnosticIssueDetail.audit?.repairCoverage?.health, "critical", "Expected downgraded diagnostic issue detail to classify single-source repair recovery as critical");
  assert.equal(downgradedDiagnosticIssueDetail.audit?.repairCoverage?.hasRepairHistory, true, "Expected downgraded diagnostic issue detail to retain repair-history evidence before legacy hydration");
  assert.deepEqual(downgradedDiagnosticIssueDetail.audit?.repairCoverage?.sources, ["issue_dossier"], "Expected downgraded diagnostic issue detail to identify dossier-backed legacy repair recovery");
  const pendingDiagnosticIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
  const pendingDiagnosticIssueAuditSnapshot = pendingDiagnosticIssueAuditSnapshotResponse.body as typeof repairedDiagnosticIssueAuditSnapshot;
  assert.equal(pendingDiagnosticIssueAuditSnapshotResponse.status, 200, "Expected diagnostic issue-audit snapshots to remain available while repair backfill is pending");
  assert.equal(pendingDiagnosticIssueAuditSnapshot.summary.repairCoverage?.durableIssueCount, 0, "Expected diagnostic issue-audit snapshots to clear durable repair counts while repair backfill is pending");
  assert.equal(pendingDiagnosticIssueAuditSnapshot.summary.repairCoverage?.backfillPendingIssueCount, 1, "Expected diagnostic issue-audit snapshots to expose one pending repair backfill");
  assert.equal(pendingDiagnosticIssueAuditSnapshot.summary.repairCoverage?.status, "critical", "Expected diagnostic issue-audit snapshots to escalate single-source pending repair coverage to critical");
  assert.equal(pendingDiagnosticIssueAuditSnapshot.summary.repairCoverage?.criticalIssueCount, 1, "Expected diagnostic issue-audit snapshots to expose one critical pending repair issue");
  assert.equal(pendingDiagnosticIssueAuditSnapshot.summary.repairCoverage?.backfillPendingSamples[0]?.issueId, diagnosticIssueId, "Expected diagnostic issue-audit snapshots to expose the pending repair sample issue id");
  assert.deepEqual(pendingDiagnosticIssueAuditSnapshot.summary.repairCoverage?.backfillPendingSamples[0]?.sources, ["issue_dossier"], "Expected diagnostic issue-audit snapshots to expose dossier-backed pending repair sources");
  assert.equal(pendingDiagnosticIssueAuditSnapshot.summary.repairCoverage?.criticalSamples[0]?.health, "critical", "Expected diagnostic issue-audit snapshots to expose critical health on pending repair samples");
  assert.equal(pendingDiagnosticIssueAuditSnapshot.summary.repairCoverage?.backfillPendingSamples[0]?.links.issue, `/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`, "Expected diagnostic issue-audit snapshots to expose pending repair sample issue links");
  assert.equal(pendingDiagnosticIssueAuditSnapshot.summary.repairCoverage?.links.criticalIssues, "/api/admin/issues?repairCoverageHealth=critical", "Expected diagnostic issue-audit snapshots to expose critical repair-coverage issue links");
  assert.equal(pendingDiagnosticIssueAuditSnapshot.summary.repairCoverage?.links.backfillPendingFromIssueDossierIssues, "/api/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=issue_dossier", "Expected diagnostic issue-audit snapshots to expose source-filtered pending repair issue links");
  const pendingDiagnosticIssuesResponse = await fetchJson("/api/admin/issues?repairCoverageHealth=critical&repairCoverageSource=issue_dossier");
  const pendingDiagnosticIssues = pendingDiagnosticIssuesResponse.body as {
    summary: { total: number; historicalCount: number };
    issues: Array<{ id: string; currentlyDetected: boolean }>;
  };
  assert.equal(pendingDiagnosticIssuesResponse.status, 200, "Expected repair-coverage filtered diagnostic issue list requests to succeed");
  assert.equal(pendingDiagnosticIssues.summary.total, 1, "Expected repair-coverage filtered diagnostic issue list requests to expose one pending backfill issue");
  assert.equal(pendingDiagnosticIssues.issues[0]?.id, diagnosticIssueId, "Expected repair-coverage filtered diagnostic issue list requests to retain the downgraded issue id");
  const pendingDiagnosticPreservationRunCount = pendingDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.runCount ?? 0;
  await handle.env.issueAuditor.stop();
  await handle.env.issueAuditor.runManual({
    reason: "preserve_critical_repair_coverage"
  });
  const preservedDiagnosticIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
  const preservedDiagnosticIssueAuditSnapshot = preservedDiagnosticIssueAuditSnapshotResponse.body as typeof repairedDiagnosticIssueAuditSnapshot;
  assert.equal(preservedDiagnosticIssueAuditSnapshotResponse.status, 200, "Expected diagnostic issue-audit snapshots to remain available after automatic critical repair preservation");
  assert.equal(preservedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.status, "healthy", "Expected diagnostic issue-audit snapshots to restore healthy repair coverage after automatic critical preservation");
  assert.equal(preservedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.durableIssueCount, 1, "Expected diagnostic issue-audit snapshots to restore durable repair coverage after automatic critical preservation");
  assert((preservedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.runCount ?? 0) >= pendingDiagnosticPreservationRunCount + 1, "Expected diagnostic issue-audit snapshots to record automatic critical repair preservation runs");
  assert.equal(preservedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.lastCriticalIssueCount, 1, "Expected diagnostic issue-audit snapshots to record one critical issue in the last automatic preservation run");
  assert.equal(preservedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedIssueCount, 1, "Expected diagnostic issue-audit snapshots to record one hydrated issue in the last automatic preservation run");
  assert.equal(preservedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedSamples[0]?.issueId, diagnosticIssueId, "Expected diagnostic issue-audit snapshots to record the preserved issue id");
  assert.deepEqual(preservedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedSamples[0]?.sources, ["issue_dossier"], "Expected diagnostic issue-audit snapshots to record dossier-backed preservation inputs");
  assert((preservedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.sourceCounts.issueDossierCount ?? 0) >= 1, "Expected diagnostic issue-audit snapshots to accumulate dossier-backed automatic preservation counts");
  const hydratedLegacyDiagnosticIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  const hydratedLegacyDiagnosticIssueDetail = hydratedLegacyDiagnosticIssueDetailResponse.body as typeof storedDiagnosticIssueDetail & {
    audit?: {
      repairCoverage?: {
        status: string;
        health: string;
        hasRepairHistory: boolean;
        sources: string[];
      };
    };
  };
  assert.equal(hydratedLegacyDiagnosticIssueDetailResponse.status, 200, "Expected diagnostic issue detail requests to remain available after legacy repair hydration");
  assert.equal(hydratedLegacyDiagnosticIssueDetail.audit?.coldHistory, undefined, "Expected legacy-hydrated diagnostic issue detail to keep cold-history archive views pruned");
  assert.equal(hydratedLegacyDiagnosticIssueDetail.audit?.repair?.count, 1, "Expected legacy-hydrated diagnostic issue detail to restore issue-level repair counts from legacy dossier data");
  assert.equal(hydratedLegacyDiagnosticIssueDetail.audit?.repair?.lastReconcileId, rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId, "Expected legacy-hydrated diagnostic issue detail to restore issue-level reconcile ids from legacy dossier data");
  assert.equal(hydratedLegacyDiagnosticIssueDetail.audit?.repair?.lastReconcileArtifactId, rebuiltDiagnosticColdHistoryReconcile.operation.artifactId, "Expected legacy-hydrated diagnostic issue detail to restore issue-level reconcile artifact ids from legacy dossier data");
  assert.equal(hydratedLegacyDiagnosticIssueDetail.audit?.repairCoverage?.status, "durable", "Expected legacy-hydrated diagnostic issue detail to restore durable repair coverage");
  assert.equal(hydratedLegacyDiagnosticIssueDetail.audit?.repairCoverage?.health, "healthy", "Expected legacy-hydrated diagnostic issue detail to restore healthy repair-coverage state");
  assert.deepEqual(hydratedLegacyDiagnosticIssueDetail.audit?.repairCoverage?.sources, ["issue_observation"], "Expected legacy-hydrated diagnostic issue detail to switch repair coverage back to issue-level durable state");
  const durableDiagnosticIssuesResponse = await fetchJson("/api/admin/issues?repairCoverageHealth=healthy&repairCoverageSource=issue_observation");
  const durableDiagnosticIssues = durableDiagnosticIssuesResponse.body as {
    summary: { total: number };
    issues: Array<{ id: string }>;
  };
  assert.equal(durableDiagnosticIssuesResponse.status, 200, "Expected source-filtered durable diagnostic issue list requests to succeed after hydration");
  assert.equal(durableDiagnosticIssues.summary.total, 1, "Expected source-filtered durable diagnostic issue list requests to expose one hydrated durable issue");
  assert.equal(durableDiagnosticIssues.issues[0]?.id, diagnosticIssueId, "Expected source-filtered durable diagnostic issue list requests to retain the hydrated issue id");
  const hydratedLegacyDiagnosticDossierArtifactResponse = await fetchJson(hydratedLegacyDiagnosticIssueDetail.links.dossierArtifact!);
  const hydratedLegacyDiagnosticDossierArtifact = hydratedLegacyDiagnosticDossierArtifactResponse.body as typeof storedDiagnosticDossierArtifact;
  assert.equal(hydratedLegacyDiagnosticDossierArtifactResponse.status, 200, "Expected legacy-hydrated diagnostic dossier artifact detail requests to succeed");
  assert.equal(hydratedLegacyDiagnosticDossierArtifact.artifact.metadata?.coldHistoryRepairCount, 1, "Expected legacy-hydrated diagnostic dossier artifacts to restore repair counts from legacy data");
  assert.equal(hydratedLegacyDiagnosticDossierArtifact.artifact.metadata?.coldHistoryReconcileId, rebuiltDiagnosticColdHistoryReconcile.operation.reconcileId, "Expected legacy-hydrated diagnostic dossier artifacts to restore reconcile ids from legacy data");
  await restoreIssueReconcileDetail(rebuiltDiagnosticColdHistoryReconcile);
  await clearIssueLevelRepairSummary(triageTask.task.id, diagnosticIssueId!);
  await (handle.env.issueAuditor as unknown as {
    refreshSummaryCounts: () => Promise<void>;
  }).refreshSummaryCounts();
  const degradedDiagnosticIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  const degradedDiagnosticIssueDetail = degradedDiagnosticIssueDetailResponse.body as typeof storedDiagnosticIssueDetail & {
    audit?: {
      repairCoverage?: {
        status: string;
        health: string;
        hasRepairHistory: boolean;
        sources: string[];
        preservation?: {
          policy: string;
          trigger: string;
          coverageHealth: string;
          sources: string[];
        };
      };
    };
  };
  assert.equal(degradedDiagnosticIssueDetailResponse.status, 200, "Expected degraded multi-source diagnostic issue detail requests to remain available");
  assert.equal(degradedDiagnosticIssueDetail.audit?.repair, undefined, "Expected degraded multi-source diagnostic issue detail to clear issue-level repair summaries before proactive preservation");
  assert.equal(degradedDiagnosticIssueDetail.audit?.repairCoverage?.status, "backfill_pending", "Expected degraded multi-source diagnostic issue detail to expose pending repair backfills before proactive preservation");
  assert.equal(degradedDiagnosticIssueDetail.audit?.repairCoverage?.health, "degraded", "Expected degraded multi-source diagnostic issue detail to classify multi-source repair recovery as degraded");
  assert.equal(degradedDiagnosticIssueDetail.audit?.repairCoverage?.hasRepairHistory, true, "Expected degraded multi-source diagnostic issue detail to retain repair-history evidence before proactive preservation");
  assert.deepEqual([...(degradedDiagnosticIssueDetail.audit?.repairCoverage?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected degraded multi-source diagnostic issue detail to retain dossier and reconcile-ledger repair sources");
  const degradedDiagnosticIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
  const degradedDiagnosticIssueAuditSnapshot = degradedDiagnosticIssueAuditSnapshotResponse.body as typeof repairedDiagnosticIssueAuditSnapshot;
  assert.equal(degradedDiagnosticIssueAuditSnapshotResponse.status, 200, "Expected degraded multi-source diagnostic issue-audit snapshots to remain available");
  assert.equal(degradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.durableIssueCount, 0, "Expected degraded multi-source diagnostic issue-audit snapshots to clear durable repair coverage while proactive preservation is pending");
  assert.equal(degradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.backfillPendingIssueCount, 1, "Expected degraded multi-source diagnostic issue-audit snapshots to expose one pending repair backfill");
  assert.equal(degradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.status, "degraded", "Expected degraded multi-source diagnostic issue-audit snapshots to classify fleet repair coverage as degraded");
  assert.equal(degradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.degradedIssueCount, 1, "Expected degraded multi-source diagnostic issue-audit snapshots to expose one degraded pending repair issue");
  assert.equal(degradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.criticalIssueCount, 0, "Expected degraded multi-source diagnostic issue-audit snapshots to expose zero critical pending repair issues");
  assert.equal(degradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.degradedSamples[0]?.health, "degraded", "Expected degraded multi-source diagnostic issue-audit snapshots to expose degraded health on pending repair samples");
  assert.deepEqual([...(degradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.degradedSamples[0]?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected degraded multi-source diagnostic issue-audit snapshots to expose both legacy repair sources");
  const degradedDiagnosticIssuesResponse = await fetchJson("/api/admin/issues?repairCoverageHealth=degraded&repairCoverageSource=issue_dossier");
  const degradedDiagnosticIssues = degradedDiagnosticIssuesResponse.body as {
    summary: { total: number };
    issues: Array<{ id: string }>;
  };
  assert.equal(degradedDiagnosticIssuesResponse.status, 200, "Expected degraded multi-source diagnostic issue list requests to support repair-coverage health filtering");
  assert.equal(degradedDiagnosticIssues.summary.total, 1, "Expected degraded multi-source diagnostic issue list requests to expose one degraded pending repair issue");
  assert.equal(degradedDiagnosticIssues.issues[0]?.id, diagnosticIssueId, "Expected degraded multi-source diagnostic issue list requests to retain the degraded issue id");
  const degradedDiagnosticPreservationRunCount = degradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.runCount ?? 0;
  await handle.env.issueAuditor.stop();
  await handle.env.issueAuditor.runManual({
    reason: "preserve_degraded_repair_coverage"
  });
  const preservedDegradedDiagnosticIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
  const preservedDegradedDiagnosticIssueAuditSnapshot = preservedDegradedDiagnosticIssueAuditSnapshotResponse.body as typeof repairedDiagnosticIssueAuditSnapshot;
  assert.equal(preservedDegradedDiagnosticIssueAuditSnapshotResponse.status, 200, "Expected degraded multi-source diagnostic issue-audit snapshots to remain available after proactive preservation");
  assert.equal(preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.status, "healthy", "Expected degraded multi-source diagnostic issue-audit snapshots to restore healthy repair coverage after proactive preservation");
  assert.equal(preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.durableIssueCount, 1, "Expected degraded multi-source diagnostic issue-audit snapshots to restore durable repair coverage after proactive preservation");
  assert((preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.runCount ?? 0) >= degradedDiagnosticPreservationRunCount + 1, "Expected degraded multi-source diagnostic issue-audit snapshots to record proactive preservation runs");
  assert.equal(preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.lastDegradedIssueCount, 1, "Expected degraded multi-source diagnostic issue-audit snapshots to record one degraded issue in the last proactive preservation run");
  assert.equal(preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedIssueCount, 1, "Expected degraded multi-source diagnostic issue-audit snapshots to record one hydrated issue in the last proactive preservation run");
  assert((preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.policyCounts.degradedMultiSourceCount ?? 0) >= 1, "Expected degraded multi-source diagnostic issue-audit snapshots to accumulate degraded proactive preservation policy counts");
  assert((preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.triggerCounts.issueAuditCycleCount ?? 0) >= 2, "Expected degraded multi-source diagnostic issue-audit snapshots to count issue-audit-cycle preservation triggers");
  assert.equal(preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.links.degradedPolicyIssues, "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationPolicy=degraded_multi_source_pending_repair", "Expected degraded multi-source diagnostic issue-audit snapshots to expose degraded proactive preservation drill-down links");
  assert.equal(preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.links.issueAuditCycleIssues, "/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=issue_audit_cycle", "Expected degraded multi-source diagnostic issue-audit snapshots to expose issue-audit-cycle drill-down links");
  assert.equal(preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedSamples[0]?.preservation?.policy, "degraded_multi_source_pending_repair", "Expected degraded multi-source diagnostic issue-audit snapshots to record the degraded preservation policy on samples");
  assert.equal(preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedSamples[0]?.preservation?.trigger, "issue_audit_cycle", "Expected degraded multi-source diagnostic issue-audit snapshots to record issue-audit-cycle preservation trigger metadata on samples");
  assert.equal(preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedSamples[0]?.preservation?.coverageHealth, "degraded", "Expected degraded multi-source diagnostic issue-audit snapshots to record degraded health on preserved samples");
  assert.deepEqual([...(preservedDegradedDiagnosticIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedSamples[0]?.preservation?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected degraded multi-source diagnostic issue-audit snapshots to record all preserved legacy sources");
  const preservedDegradedDiagnosticIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  const preservedDegradedDiagnosticIssueDetail = preservedDegradedDiagnosticIssueDetailResponse.body as typeof storedDiagnosticIssueDetail & {
    audit?: {
      repairCoverage?: {
        status: string;
        health: string;
        sources: string[];
        preservation?: {
          policy: string;
          trigger: string;
          coverageHealth: string;
          sources: string[];
        };
      };
    };
  };
  assert.equal(preservedDegradedDiagnosticIssueDetailResponse.status, 200, "Expected degraded multi-source diagnostic issue detail requests to remain available after proactive preservation");
  assert.equal(preservedDegradedDiagnosticIssueDetail.audit?.repairCoverage?.status, "durable", "Expected degraded multi-source diagnostic issue detail to restore durable repair coverage after proactive preservation");
  assert.equal(preservedDegradedDiagnosticIssueDetail.audit?.repairCoverage?.health, "healthy", "Expected degraded multi-source diagnostic issue detail to restore healthy repair coverage after proactive preservation");
  assert.equal(preservedDegradedDiagnosticIssueDetail.audit?.repairCoverage?.preservation?.policy, "degraded_multi_source_pending_repair", "Expected degraded multi-source diagnostic issue detail to expose the degraded preservation policy");
  assert.equal(preservedDegradedDiagnosticIssueDetail.audit?.repairCoverage?.preservation?.trigger, "issue_audit_cycle", "Expected degraded multi-source diagnostic issue detail to expose issue-audit-cycle preservation trigger metadata");
  assert.equal(preservedDegradedDiagnosticIssueDetail.audit?.repairCoverage?.preservation?.coverageHealth, "degraded", "Expected degraded multi-source diagnostic issue detail to retain the pre-preservation degraded health");
  assert.deepEqual([...(preservedDegradedDiagnosticIssueDetail.audit?.repairCoverage?.preservation?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected degraded multi-source diagnostic issue detail to retain the preserved legacy source snapshot");
  const preservedDegradedDiagnosticIssuesResponse = await fetchJson("/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationPolicy=degraded_multi_source_pending_repair&repairCoveragePreservationSource=reconcile_ledger");
  const preservedDegradedDiagnosticIssues = preservedDegradedDiagnosticIssuesResponse.body as {
    summary: { total: number };
    issues: Array<{ id: string }>;
  };
  assert.equal(preservedDegradedDiagnosticIssuesResponse.status, 200, "Expected degraded multi-source diagnostic issue list requests to support proactive preservation filters");
  assert.equal(preservedDegradedDiagnosticIssues.summary.total, 1, "Expected degraded multi-source diagnostic issue list requests to expose one proactively preserved issue");
  assert.equal(preservedDegradedDiagnosticIssues.issues[0]?.id, diagnosticIssueId, "Expected degraded multi-source diagnostic issue list requests to retain the proactively preserved issue id");
  const preservedDegradedDiagnosticTriggerIssuesResponse = await fetchJson("/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=issue_audit_cycle");
  const preservedDegradedDiagnosticTriggerIssues = preservedDegradedDiagnosticTriggerIssuesResponse.body as {
    summary: { total: number };
    issues: Array<{ id: string }>;
  };
  assert.equal(preservedDegradedDiagnosticTriggerIssuesResponse.status, 200, "Expected diagnostic issue list requests to support preservation-trigger filtering");
  assert.equal(preservedDegradedDiagnosticTriggerIssues.summary.total, 1, "Expected diagnostic preservation-trigger filtering to expose one issue-audit-cycle preserved issue");
  assert.equal(preservedDegradedDiagnosticTriggerIssues.issues[0]?.id, diagnosticIssueId, "Expected diagnostic preservation-trigger filtering to retain the proactively preserved issue id");
  await clearIssueLevelRepairSummary(triageTask.task.id, diagnosticIssueId!, {
    dropReconcileDetails: true
  });
  await (handle.env.issueAuditor as unknown as {
    refreshSummaryCounts: () => Promise<void>;
  }).refreshSummaryCounts();
  const sourceLossGuardPendingDiagnosticIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  const sourceLossGuardPendingDiagnosticIssueDetail = sourceLossGuardPendingDiagnosticIssueDetailResponse.body as typeof storedDiagnosticIssueDetail & {
    evidence: {
      dossierArtifact?: {
        artifactId: string;
      };
    };
    audit?: {
      repairCoverage?: {
        status: string;
        health: string;
        sources: string[];
      };
    };
  };
  assert.equal(sourceLossGuardPendingDiagnosticIssueDetailResponse.status, 200, "Expected diagnostic issue detail requests to remain available before source-loss-guard deletion");
  assert.equal(sourceLossGuardPendingDiagnosticIssueDetail.audit?.repairCoverage?.status, "backfill_pending", "Expected diagnostic issue detail to expose pending repair coverage before source-loss-guard deletion");
  assert.equal(sourceLossGuardPendingDiagnosticIssueDetail.audit?.repairCoverage?.health, "critical", "Expected diagnostic issue detail to classify dossier-only repair recovery as critical before source-loss-guard deletion");
  assert.deepEqual(sourceLossGuardPendingDiagnosticIssueDetail.audit?.repairCoverage?.sources, ["issue_dossier"], "Expected diagnostic issue detail to retain dossier-only repair recovery before source-loss-guard deletion");
  const sourceLossGuardPendingDiagnosticDossierArtifact = await handle.env.artifactStore.get(
    sourceLossGuardPendingDiagnosticIssueDetail.evidence.dossierArtifact!.artifactId
  );
  assert(sourceLossGuardPendingDiagnosticDossierArtifact, "Expected diagnostic source-loss-guard checks to start from a persisted dossier artifact");
  await handle.env.artifactStore.upsert({
    ...sourceLossGuardPendingDiagnosticDossierArtifact!,
    taskId: "",
    metadata: {},
    updatedAt: handle.env.clock.now()
  });
  const deletedCriticalDiagnosticDossierArtifact = await handle.env.artifactStore.delete(
    sourceLossGuardPendingDiagnosticIssueDetail.evidence.dossierArtifact!.artifactId
  );
  assert.equal(deletedCriticalDiagnosticDossierArtifact.status, "deleted", "Expected diagnostic dossier artifact deletion to succeed while exercising source-loss guard");
  const sourceLossGuardDiagnosticIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  const sourceLossGuardDiagnosticIssueDetail = sourceLossGuardDiagnosticIssueDetailResponse.body as typeof storedDiagnosticIssueDetail & {
    evidence: {
      dossierArtifact?: {
        artifactId: string;
      };
    };
    audit?: {
      repair?: {
        count: number;
      };
      repairCoverage?: {
        status: string;
        health: string;
        sources: string[];
        preservation?: {
          policy: string;
          trigger: string;
          fallbackSource?: string;
          coverageHealth: string;
          sources: string[];
        };
      };
    };
  };
  assert.equal(sourceLossGuardDiagnosticIssueDetailResponse.status, 200, "Expected diagnostic issue detail requests to remain available after source-loss-guard deletion");
  assert.equal(sourceLossGuardDiagnosticIssueDetail.evidence.dossierArtifact, undefined, "Expected diagnostic source-loss-guard deletion to keep the dossier artifact deleted");
  assert.equal(sourceLossGuardDiagnosticIssueDetail.audit?.repair?.count, 1, "Expected diagnostic source-loss-guard deletion to preserve issue-level repair counts before the last legacy source disappears");
  assert.equal(sourceLossGuardDiagnosticIssueDetail.audit?.repairCoverage?.status, "durable", "Expected diagnostic source-loss-guard deletion to restore durable repair coverage");
  assert.equal(sourceLossGuardDiagnosticIssueDetail.audit?.repairCoverage?.health, "healthy", "Expected diagnostic source-loss-guard deletion to restore healthy repair coverage");
  assert.equal(sourceLossGuardDiagnosticIssueDetail.audit?.repairCoverage?.preservation?.policy, "critical_single_source_pending_repair", "Expected diagnostic source-loss-guard deletion to record the critical preservation policy");
  assert.equal(sourceLossGuardDiagnosticIssueDetail.audit?.repairCoverage?.preservation?.trigger, "source_loss_guard", "Expected diagnostic source-loss-guard deletion to record source-loss-guard trigger metadata");
  assert.equal(sourceLossGuardDiagnosticIssueDetail.audit?.repairCoverage?.preservation?.fallbackSource, "artifact_registry", "Expected diagnostic source-loss-guard deletion to record artifact-registry fallback metadata");
  assert.equal(sourceLossGuardDiagnosticIssueDetail.audit?.repairCoverage?.preservation?.coverageHealth, "critical", "Expected diagnostic source-loss-guard deletion to retain the pre-deletion critical health");
  assert.deepEqual(sourceLossGuardDiagnosticIssueDetail.audit?.repairCoverage?.preservation?.sources, ["issue_dossier"], "Expected diagnostic source-loss-guard deletion to retain the deleted dossier source snapshot");
  const sourceLossGuardDiagnosticIssuesResponse = await fetchJson("/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=source_loss_guard&repairCoveragePreservationSource=issue_dossier");
  const sourceLossGuardDiagnosticIssues = sourceLossGuardDiagnosticIssuesResponse.body as {
    summary: { total: number };
    issues: Array<{ id: string }>;
  };
  assert.equal(sourceLossGuardDiagnosticIssuesResponse.status, 200, "Expected diagnostic issue list requests to support source-loss-guard trigger filtering");
  assert.equal(sourceLossGuardDiagnosticIssues.summary.total, 1, "Expected diagnostic source-loss-guard trigger filtering to expose one preserved issue");
  assert.equal(sourceLossGuardDiagnosticIssues.issues[0]?.id, diagnosticIssueId, "Expected diagnostic source-loss-guard trigger filtering to retain the preserved issue id");
  const sourceLossGuardDiagnosticFallbackIssuesResponse = await fetchJson("/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=artifact_registry");
  const sourceLossGuardDiagnosticFallbackIssues = sourceLossGuardDiagnosticFallbackIssuesResponse.body as {
    summary: { total: number };
    issues: Array<{ id: string }>;
  };
  assert.equal(sourceLossGuardDiagnosticFallbackIssuesResponse.status, 200, "Expected diagnostic issue list requests to support preservation fallback-source filtering");
  assert.equal(sourceLossGuardDiagnosticFallbackIssues.summary.total, 1, "Expected diagnostic preservation fallback-source filtering to expose one artifact-registry preserved issue");
  assert.equal(sourceLossGuardDiagnosticFallbackIssues.issues[0]?.id, diagnosticIssueId, "Expected diagnostic preservation fallback-source filtering to retain the preserved issue id");
  const historicalDiagnosticIssuesResponse = await fetchJson(`/api/admin/issues?runId=${encodeURIComponent(runningTriageRun.runId)}&currentlyDetected=false&status=resolved`);
  const historicalDiagnosticIssues = historicalDiagnosticIssuesResponse.body as {
    summary: { total: number; currentlyDetectedCount: number; historicalCount: number };
    issues: Array<{ id: string; currentlyDetected: boolean; triage: { status: string } }>;
  };
  assert.equal(historicalDiagnosticIssuesResponse.status, 200, "Expected diagnostic historical issue list requests to succeed");
  assert.equal(historicalDiagnosticIssues.summary.total, 1, "Expected diagnostic historical issue lists to retain the completed stale issue");
  assert.equal(historicalDiagnosticIssues.summary.currentlyDetectedCount, 0, "Expected diagnostic historical issue lists to expose zero current issues");
  assert.equal(historicalDiagnosticIssues.summary.historicalCount, 1, "Expected diagnostic historical issue lists to expose one archived issue");
  assert.equal(historicalDiagnosticIssues.issues[0]?.id, diagnosticIssueId, "Expected diagnostic historical issue lists to retain the issue id");
  assert.equal(historicalDiagnosticIssues.issues[0]?.currentlyDetected, false, "Expected diagnostic historical issue lists to expose archived issue state");
  assert.equal(historicalDiagnosticIssues.issues[0]?.triage.status, "resolved", "Expected diagnostic historical issue lists to retain triage state");
  const historicalDiagnosticV1IssuesResponse = await fetchJson(`/api/v1/admin/issues?runId=${encodeURIComponent(runningTriageRun.runId)}&currentlyDetected=false&status=resolved&limit=10`);
  const historicalDiagnosticV1Issues = historicalDiagnosticV1IssuesResponse.body as {
    page: { returned: number; total: number };
    summary: { total: number; historicalCount: number };
    items: Array<{ id: string; currentlyDetected: boolean }>;
  };
  assert.equal(historicalDiagnosticV1IssuesResponse.status, 200, "Expected diagnostic v1 historical issue list requests to succeed");
  assert.equal(historicalDiagnosticV1Issues.page.returned, 1, "Expected diagnostic v1 historical issue lists to retain the completed stale issue");
  assert.equal(historicalDiagnosticV1Issues.summary.historicalCount, 1, "Expected diagnostic v1 historical issue lists to expose historical counts");
  assert.equal(historicalDiagnosticV1Issues.items[0]?.id, diagnosticIssueId, "Expected diagnostic v1 historical issue lists to retain the issue id");
  assert.equal(historicalDiagnosticV1Issues.items[0]?.currentlyDetected, false, "Expected diagnostic v1 historical issue lists to expose archived issue state");
  const storedDiagnosticIssueDetailV1Response = await fetchJson(`/api/v1/admin/issues/${encodeURIComponent(diagnosticIssueId!)}`);
  const storedDiagnosticIssueDetailV1 = storedDiagnosticIssueDetailV1Response.body as {
    currentlyDetected: boolean;
    issue: { id: string; triage: { status: string } };
    executionRun?: { status: string };
  };
  assert.equal(storedDiagnosticIssueDetailV1Response.status, 200, "Expected diagnostic v1 issue detail to remain available after the live issue clears");
  assert.equal(storedDiagnosticIssueDetailV1.currentlyDetected, false, "Expected diagnostic v1 stored issue detail to report historical issues");
  assert.equal(storedDiagnosticIssueDetailV1.issue.id, diagnosticIssueId, "Expected diagnostic v1 stored issue detail to retain the issue id");
  assert.equal(storedDiagnosticIssueDetailV1.issue.triage.status, "resolved", "Expected diagnostic v1 stored issue detail to retain resolved triage");
  assert.equal(storedDiagnosticIssueDetailV1.executionRun?.status, "completed", "Expected diagnostic v1 stored issue detail to expose terminal execution status");

  const adminIssuesResponse = await fetch(`${baseUrl}/api/admin/issues`);
  assert(adminIssuesResponse.headers.get("x-request-id"), "Expected admin-issues responses to expose x-request-id");
  const adminIssues = await adminIssuesResponse.json() as {
    visibility?: { scope?: string };
    summary: { total: number };
    issues: Array<{ id: string }>;
  };
  assert.equal(adminIssues.visibility?.scope, "all", "Expected admin-issues responses to expose all-visible scope in disabled auth mode");
  assert.equal(adminIssues.summary.total, 0, "Expected healthy bootstrapped sample to expose zero admin issues");
  assert.equal(adminIssues.issues.length, 0, "Expected healthy bootstrapped sample to return zero admin issues");

  const streamResponse = await fetch(`${baseUrl}/api/tasks/${state.sample!.analysisTaskId}/stream`);
  assert(streamResponse.headers.get("x-request-id"), "Expected task-stream responses to expose x-request-id");
  const streamText = await streamResponse.text();
  assert(
    streamText.includes("event: task_event"),
    "Expected completed task stream endpoint to replay task events"
  );
  assert(
    streamText.includes("event: stream_terminal"),
    "Expected completed task stream endpoint to close with stream_terminal"
  );

  const updatedTaskControl = await fetch(`${baseUrl}/api/control/state`).then((response) => response.json()) as {
    eventStreams: {
      trackedTaskCount: number;
      persistedLogCount: number;
    };
  };
  assert(
    updatedTaskControl.eventStreams.trackedTaskCount >= 1,
    "Expected task event replay to register tracked task streams"
  );
  assert(
    updatedTaskControl.eventStreams.persistedLogCount >= 1,
    "Expected task event replay to persist at least one log artifact"
  );

  console.log(
    JSON.stringify(
      {
        verified: true,
        port: handle.port,
        workspaceTaskCount: workspaceSnapshot.summary.taskCount,
        workspaceArtifactCount: workspaceSnapshot.summary.artifactCount,
        authMode: authMe.auth.mode,
        taskControlSummary: taskControl.summary,
        taskEventStreamSummary: updatedTaskControl.eventStreams,
        analysisEventTypes: analysisEvents.events.map((event) => `${event.source}:${event.type}`),
        analysisTimelineEventTypes: analysisTimeline.map((event) => event.eventType),
        hybridArtifactKinds: hybridArtifacts.map((artifact) => artifact.kind)
      },
      null,
      2
    )
  );
} finally {
  await handle.close();
  if (originalFirstLiveGraceMs === undefined) {
    delete process.env.ENGRAM_GATEWAY_EXECUTION_FIRST_LIVE_GRACE_MS;
  } else {
    process.env.ENGRAM_GATEWAY_EXECUTION_FIRST_LIVE_GRACE_MS = originalFirstLiveGraceMs;
  }
  if (originalStaleLiveThresholdMs === undefined) {
    delete process.env.ENGRAM_GATEWAY_EXECUTION_STALE_LIVE_THRESHOLD_MS;
  } else {
    process.env.ENGRAM_GATEWAY_EXECUTION_STALE_LIVE_THRESHOLD_MS = originalStaleLiveThresholdMs;
  }
  if (originalIssueAuditArtifactRetentionRuns === undefined) {
    delete process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_RETENTION_RUNS;
  } else {
    process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_RETENTION_RUNS = originalIssueAuditArtifactRetentionRuns;
  }
  if (originalIssueAuditArtifactHistoryRuns === undefined) {
    delete process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_HISTORY_RUNS;
  } else {
    process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_HISTORY_RUNS = originalIssueAuditArtifactHistoryRuns;
  }
  if (originalIssueAuditColdHistoryReconcileRetentionRuns === undefined) {
    delete process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_RETENTION_RUNS;
  } else {
    process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_RETENTION_RUNS = originalIssueAuditColdHistoryReconcileRetentionRuns;
  }
  if (originalIssueAuditColdHistoryReconcileHistoryRuns === undefined) {
    delete process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_HISTORY_RUNS;
  } else {
    process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_HISTORY_RUNS = originalIssueAuditColdHistoryReconcileHistoryRuns;
  }
  if (originalIssueAuditColdHistoryReconcileDryRunRetentionRuns === undefined) {
    delete process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_RETENTION_RUNS;
  } else {
    process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_RETENTION_RUNS = originalIssueAuditColdHistoryReconcileDryRunRetentionRuns;
  }
  if (originalIssueAuditColdHistoryReconcileDryRunHistoryRuns === undefined) {
    delete process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_HISTORY_RUNS;
  } else {
    process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_HISTORY_RUNS = originalIssueAuditColdHistoryReconcileDryRunHistoryRuns;
  }
  if (originalIssueAuditProvenanceTrailEntries === undefined) {
    delete process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_TRAIL_ENTRIES;
  } else {
    process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_TRAIL_ENTRIES = originalIssueAuditProvenanceTrailEntries;
  }
  if (originalIssueAuditProvenanceRollupBuckets === undefined) {
    delete process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_BUCKETS;
  } else {
    process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_BUCKETS = originalIssueAuditProvenanceRollupBuckets;
  }
  if (originalIssueAuditProvenanceRollupHistorySegments === undefined) {
    delete process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_HISTORY_SEGMENTS;
  } else {
    process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_HISTORY_SEGMENTS = originalIssueAuditProvenanceRollupHistorySegments;
  }
}
