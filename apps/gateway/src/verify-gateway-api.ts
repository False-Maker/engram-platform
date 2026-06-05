import assert from "node:assert/strict";

import type { JsonObject } from "@engram/shared-types";

import { startGatewayDiagnosticServer } from "./diagnostic-server.js";
import { buildGatewayIssueAuditRunArtifactId } from "./gateway-issue-audit-run-artifact.js";
import {
  readGatewayIssueAuditLedger,
  writeGatewayIssueAuditLedger
} from "./gateway-issue-audit-ledger.js";

const originalIssueAuditArtifactRetentionRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_RETENTION_RUNS;
const originalIssueAuditArtifactHistoryRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_HISTORY_RUNS;
const originalIssueAuditColdHistoryReconcileRetentionRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_RETENTION_RUNS;
const originalIssueAuditColdHistoryReconcileHistoryRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_HISTORY_RUNS;
const originalIssueAuditColdHistoryReconcileDryRunRetentionRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_RETENTION_RUNS;
const originalIssueAuditColdHistoryReconcileDryRunHistoryRuns = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_HISTORY_RUNS;
const originalIssueAuditProvenanceTrailEntries = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_TRAIL_ENTRIES;
const originalIssueAuditProvenanceRollupBuckets = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_BUCKETS;
const originalIssueAuditProvenanceRollupHistorySegments = process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_HISTORY_SEGMENTS;
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_RETENTION_RUNS = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_HISTORY_RUNS = "2";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_RETENTION_RUNS = "2";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_HISTORY_RUNS = "3";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_RETENTION_RUNS = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_DRY_RUN_HISTORY_RUNS = "2";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_TRAIL_ENTRIES = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_BUCKETS = "1";
process.env.ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_ROLLUP_HISTORY_SEGMENTS = "2";

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function assertAsyncLifecycleMetadata(
  task: {
    status?: string;
    error?: {
      retryable?: boolean;
    };
    metadata?: {
      gatewayControl?: {
        mode?: string;
        status?: string;
        attempt?: number;
        finishedAt?: string;
        retryOfTaskId?: string;
        cancellationRequestedAt?: string;
      };
    };
  } | null | undefined,
  options: {
    label: string;
    status: "completed" | "failed" | "cancelled";
    retryable?: boolean;
    attempt?: number;
    retryOfTaskId?: string;
    requireCancellationRequestedAt?: boolean;
  }
) {
  assert(task, `Expected ${options.label} task to exist`);
  assert.equal(task?.status, options.status, `Expected ${options.label} task to have status ${options.status}`);
  const control = task?.metadata?.gatewayControl;
  assert(control, `Expected ${options.label} task to expose gatewayControl metadata`);
  assert.equal(control?.mode, "async", `Expected ${options.label} task to expose async gateway control mode`);
  assert.equal(control?.status, options.status, `Expected ${options.label} task to expose async gateway control status`);
  assert.equal(typeof control?.finishedAt, "string", `Expected ${options.label} task to expose gateway control finishedAt`);

  if (typeof options.retryable === "boolean") {
    assert.equal(
      task?.error?.retryable,
      options.retryable,
      `Expected ${options.label} task to expose retryable=${String(options.retryable)}`
    );
  }

  if (typeof options.attempt === "number") {
    assert.equal(control?.attempt, options.attempt, `Expected ${options.label} task to expose async attempt metadata`);
  }

  if (options.retryOfTaskId) {
    assert.equal(control?.retryOfTaskId, options.retryOfTaskId, `Expected ${options.label} task to expose retryOfTaskId`);
  }

  if (options.requireCancellationRequestedAt) {
    assert.equal(
      typeof control?.cancellationRequestedAt,
      "string",
      `Expected ${options.label} task to expose cancellationRequestedAt`
    );
  }
}

type TaskRoutingSnapshot = {
  taskType?: string;
  requiresPlanner?: boolean;
  requiresMemoryRead?: boolean;
  requiresMemoryWrite?: boolean;
  executionTarget?: string;
  orchestrationMode?: string;
  artifactPolicy?: string;
};

const runGatewayApiFlow = async (options: {
  auth?: {
    enabled?: boolean;
    apiKey?: string;
    headerName?: string;
  };
}) => {
  const serverOptions: {
    port: number;
    bootstrapSample: false;
    auth?: {
      enabled?: boolean;
      apiKey?: string;
      headerName?: string;
    };
  } = {
    port: 0,
    bootstrapSample: false
  };

  if (options.auth) {
    serverOptions.auth = options.auth;
  }

  const handle = await startGatewayDiagnosticServer(serverOptions);

  const clearIssueLevelRepairSummary = async (taskId: string, issueId: string, options: {
    dropReconcileDetails?: boolean;
  } = {}) => {
    const task = await handle.env.sessionStore.getTask(taskId);
    if (!task) {
      throw new Error("Expected task state to exist while downgrading gateway repair summaries");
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
      throw new Error("Expected gateway issue-audit ledger to exist while restoring reconcile details");
    }

    await writeGatewayIssueAuditLedger(handle.env, {
      ...ledger,
      reconcileDetails: {
        ...(ledger.reconcileDetails ?? {}),
        [detail.operation.reconcileId]: detail as never
      }
    });
  };

  const removeArtifactSourceLedgerRecord = async (artifactId: string) => {
    const ledger = await readGatewayIssueAuditLedger(handle.env);
    if (!ledger?.artifactSources?.[artifactId]) {
      return;
    }

    const artifactSources = {
      ...ledger.artifactSources
    };
    delete artifactSources[artifactId];

    await writeGatewayIssueAuditLedger(handle.env, {
      version: 1,
      summary: ledger.summary,
      recentRuns: ledger.recentRuns,
      ...(ledger.runDetails ? { runDetails: ledger.runDetails } : {}),
      ...(ledger.recentReconciles ? { recentReconciles: ledger.recentReconciles } : {}),
      ...(ledger.reconcileDetails ? { reconcileDetails: ledger.reconcileDetails } : {}),
      ...(Object.keys(artifactSources).length > 0 ? { artifactSources } : {})
    });
  };

  try {
    const baseUrl = `http://127.0.0.1:${handle.port}`;
    const authHeaderName = options.auth?.headerName ?? "x-api-key";
    const authHeaders = options.auth?.enabled && options.auth.apiKey
      ? {
          [authHeaderName]: options.auth.apiKey
        }
      : {};

    if (options.auth?.enabled) {
      const unauthorized = await fetch(`${baseUrl}/api/state`);
      assert.equal(unauthorized.status, 401, "Expected missing API key to be rejected");
      assert(
        unauthorized.headers.get("x-request-id"),
        "Expected unauthorized responses to include x-request-id"
      );
      const unauthorizedBody = await unauthorized.json() as {
        error?: { code?: string };
      };
      assert.equal(unauthorizedBody.error?.code, "unauthorized", "Expected unauthorized error code");
    }

    const fetchJson = async (path: string, init?: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
    }) => {
      const response = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers: {
          ...authHeaders,
          ...(init?.headers ?? {})
        }
      });
      assert(response.headers.get("x-request-id"), `Expected ${path} responses to expose x-request-id`);
      return {
        status: response.status,
        body: await response.json()
      };
    };

    if (options.auth?.enabled) {
      const authSelf = await fetchJson("/api/auth/me");
      const authSelfBody = authSelf.body as {
        auth: { enabled: boolean; mode: string };
        principal: { id: string; roles: string[] };
      };
      assert.equal(authSelf.status, 200, "Expected auth-self endpoint to accept authenticated requests");
      assert.equal(authSelfBody.auth.enabled, true, "Expected auth-self endpoint to report enabled auth");
      assert.equal(authSelfBody.auth.mode, "api_key", "Expected auth-self endpoint to report api_key mode");
      assert.equal(authSelfBody.principal.id, "gateway-default", "Expected single-key auth to map to gateway-default");
      assert(authSelfBody.principal.roles.includes("admin"), "Expected single-key auth to retain admin role");
    }

    const submitTask = async (
      body: Record<string, unknown>,
      expectedStatus: number
    ) => {
      const response = await fetchJson("/api/tasks", {
        method: "POST",
        headers: {
          "content-type": "application/json"
        },
        body: JSON.stringify(body)
      });
      assert.equal(response.status, expectedStatus, `Expected task submission to return ${expectedStatus}`);
      return response.body;
    };

    type PolledTask = {
      status: string;
      taskType?: string;
      routing?: TaskRoutingSnapshot;
      result?: { status: string };
      error?: { retryable?: boolean };
      metadata?: {
        gatewayControl?: {
          mode?: string;
          status?: string;
          attempt?: number;
          finishedAt?: string;
          retryOfTaskId?: string;
          cancellationRequestedAt?: string;
        };
      };
    };

    const pollTask = async (
      taskId: string,
      predicate: (task: PolledTask) => boolean,
      description: string
    ) => {
      for (let attempt = 0; attempt < 320; attempt += 1) {
        const response = await fetchJson(`/api/tasks/${taskId}`);
        const task = response.body as PolledTask;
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
      for (let attempt = 0; attempt < 320; attempt += 1) {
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
      for (let attempt = 0; attempt < 320; attempt += 1) {
        const response = await fetchJson(path);
        const selected = select(response.body);
        if (selected !== undefined) {
          return selected;
        }
        await sleep(25);
      }

      throw new Error(`Timed out waiting for ${description}`);
    };

    const analysis = await submitTask({
      submissionMode: "sync",
      taskTypeHint: "analysis",
      sessionId: "session_gateway_http_analysis",
      threadId: "thread_gateway_http_analysis",
      title: "HTTP analysis task",
      instruction: "Analyze the gateway HTTP task submission path and summarize the planner flow.",
      objective: "Exercise planner-only submission over HTTP."
    }, 200) as {
      task: {
        id: string;
        request?: {
          metadata?: {
            gatewayRequest?: {
              principal?: {
                id?: string;
              };
            };
          };
        };
        result: { artifactIds: string[]; memoryRecordIds: string[] };
      };
    };
    assert(analysis.task.result.artifactIds.length >= 3, "Expected analysis HTTP submission to emit planner artifacts");
    assert(analysis.task.result.memoryRecordIds.length >= 3, "Expected analysis HTTP submission to persist memory records");
    if (options.auth?.enabled) {
      assert.equal(
        analysis.task.request?.metadata?.gatewayRequest?.principal?.id,
        "gateway-default",
        "Expected authenticated submissions to persist the gateway principal on the task request"
      );
    }

    const childAnalysis = await submitTask({
      submissionMode: "sync",
      taskTypeHint: "analysis",
      sessionId: "session_gateway_http_analysis",
      threadId: "thread_gateway_http_analysis_child",
      parentTaskId: analysis.task.id,
      title: "HTTP child analysis task",
      instruction: "Summarize the parent HTTP analysis task in one shorter follow-up plan.",
      objective: "Exercise parent-child task submission over HTTP."
    }, 200) as {
      task: { id: string; parentTaskId?: string };
    };
    assert.equal(childAnalysis.task.parentTaskId, analysis.task.id, "Expected child HTTP task to retain parentTaskId");

    const hybrid = await submitTask({
      submissionMode: "sync",
      taskTypeHint: "hybrid",
      sessionId: "session_gateway_http_hybrid",
      threadId: "thread_gateway_http_hybrid",
      suffix: "http-hybrid",
      title: "HTTP hybrid task",
      instruction: "Analyze then execute a hybrid gateway task and persist the execution report.",
      objective: "Exercise planner_then_execute submission over HTTP."
    }, 200) as {
      task: { id: string; executionRuns?: Array<{ id: string }> };
    };
    assert((hybrid.task.executionRuns?.length ?? 0) === 1, "Expected hybrid HTTP submission to execute exactly one run");
    const hybridRunId = hybrid.task.executionRuns?.[0]?.id;
    assert(hybridRunId, "Expected hybrid HTTP submission to expose an execution run id");

    const asyncRunning = await submitTask({
      submissionMode: "async",
      taskTypeHint: "coding",
      sessionId: "session_gateway_http_async_running",
      threadId: "thread_gateway_http_async_running",
      suffix: "http-async-running",
      title: "HTTP async running task",
      instruction: "Queue an async task and keep it in dispatch long enough to cancel.",
      objective: "Exercise running-task cancellation over HTTP.",
      control: {
        dispatchDelayMs: 250
      }
    }, 202) as {
      task: { id: string };
      control: { status: string };
    };
    assert.equal(asyncRunning.control.status, "queued", "Expected async submission to start queued");
    const runningStreamPromise = fetch(`${baseUrl}/api/tasks/${asyncRunning.task.id}/stream`, {
      headers: authHeaders
    }).then(async (response) => {
      assert.equal(response.status, 200, "Expected task stream endpoint to accept async task subscriptions");
      assert(response.headers.get("x-request-id"), "Expected task stream responses to expose x-request-id");
      assert(
        (response.headers.get("content-type") ?? "").includes("text/event-stream"),
        "Expected task stream endpoint to use SSE content type"
      );
      return response.text();
    });

    const runningTask = await pollTask(
      asyncRunning.task.id,
      (task) => task.status === "running",
      "async running task to enter running state"
    );
    assert.equal(runningTask.status, "running", "Expected async running task to reach running state");

    const asyncQueued = await submitTask({
      submissionMode: "async",
      taskTypeHint: "analysis",
      sessionId: "session_gateway_http_async_queued",
      threadId: "thread_gateway_http_async_queued",
      title: "HTTP async queued task",
      instruction: "Queue a second async task behind the running task.",
      objective: "Exercise queued cancellation and retry."
    }, 202) as {
      task: { id: string };
      queuePosition: number;
    };
    assert(asyncQueued.queuePosition >= 1, "Expected second async task to expose a queue position");

    const controlStateDuringQueue = await fetchJson("/api/control/state");
    const controlSummaryDuringQueue = controlStateDuringQueue.body as {
      summary: {
        asyncTaskCount: number;
        queued: number;
        running: number;
      };
    };
    assert(
      controlSummaryDuringQueue.summary.asyncTaskCount >= 2,
      "Expected control-state endpoint to report both async tasks"
    );
    assert(
      controlSummaryDuringQueue.summary.running >= 1,
      "Expected control-state endpoint to report the running async task"
    );
    assert(
      controlSummaryDuringQueue.summary.queued >= 1,
      "Expected control-state endpoint to report the queued async task"
    );

    const cancelQueued = await fetchJson(`/api/tasks/${asyncQueued.task.id}/cancel`, {
      method: "POST"
    });
    assert.equal(cancelQueued.status, 200, "Expected queued cancellation to succeed");

    const cancelledQueuedTask = await pollTask(
      asyncQueued.task.id,
      (task) => task.status === "cancelled",
      "queued async task cancellation"
    );
    assert.equal(cancelledQueuedTask.result?.status, "cancelled", "Expected queued task result to report cancelled");
    assert.equal(cancelledQueuedTask.taskType, "analysis", "Expected queued async cancellation to preserve taskType");
    assert.equal(cancelledQueuedTask.routing?.executionTarget, "none", "Expected queued async cancellation to preserve execution target");
    assertAsyncLifecycleMetadata(cancelledQueuedTask, {
      label: "cancelled queued async",
      status: "cancelled",
      attempt: 1,
      retryable: true,
      requireCancellationRequestedAt: true
    });

    const cancelRunning = await fetchJson(`/api/tasks/${asyncRunning.task.id}/cancel`, {
      method: "POST"
    });
    assert.equal(cancelRunning.status, 200, "Expected running cancellation request to succeed");

    const cancelledRunningTask = await pollTask(
      asyncRunning.task.id,
      (task) => task.status === "cancelled",
      "running async task cancellation"
    );
    assert.equal(cancelledRunningTask.result?.status, "cancelled", "Expected running task result to report cancelled");
    assert.equal(cancelledRunningTask.taskType, "coding", "Expected running async cancellation to preserve taskType");
    assert.equal(cancelledRunningTask.routing?.executionTarget, "opencode", "Expected running async cancellation to preserve execution target");
    assertAsyncLifecycleMetadata(cancelledRunningTask, {
      label: "cancelled running async",
      status: "cancelled",
      attempt: 1,
      retryable: true,
      requireCancellationRequestedAt: true
    });

    const retryQueued = await fetchJson(`/api/tasks/${asyncQueued.task.id}/retry`, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        submissionMode: "async"
      })
    });
    assert.equal(retryQueued.status, 202, "Expected retry submission to be accepted");
    const retryAccepted = retryQueued.body as {
      task: { id: string; parentTaskId?: string };
      control: { attempt: number; retryOfTaskId?: string };
    };
    assert.equal(retryAccepted.control.retryOfTaskId, asyncQueued.task.id, "Expected retry to reference the cancelled task");
    assert.equal(retryAccepted.control.attempt, 2, "Expected retry attempt number to increment");

    const retriedTask = await pollTask(
      retryAccepted.task.id,
      (task) => task.status === "completed",
      "retried async task completion"
    );
    assert.equal(retriedTask.result?.status, "success", "Expected retried async task to complete successfully");
    assert.equal(retriedTask.taskType, "analysis", "Expected retried async task to preserve taskType");
    assert.equal(retriedTask.routing?.executionTarget, "none", "Expected retried async task to preserve execution target");
    assertAsyncLifecycleMetadata(retriedTask, {
      label: "retried async",
      status: "completed",
      attempt: 2,
      retryOfTaskId: asyncQueued.task.id
    });

    const asyncExecution = await submitTask({
      submissionMode: "async",
      taskTypeHint: "coding",
      sessionId: "session_gateway_http_async_execution",
      threadId: "thread_gateway_http_async_execution",
      suffix: "http-async-execution",
      title: "HTTP async execution task",
      instruction: "Run an async coding task to exercise live execution event capture.",
      objective: "Exercise running execution replay and execution audit convergence over HTTP.",
      metadata: {
        opencodeLocal: {
          execution: {
            initialDelayMs: 100,
            perFileDelayMs: 1800,
            finalDelayMs: 100,
            reasoning: "Emit execution progress before the local workspace edit completes.",
            todo: {
              content: "Persist the async execution marker file",
              priority: "high"
            }
          }
        }
      }
    }, 202) as {
      task: {
        id: string;
        status: string;
        taskType?: string;
        routing?: TaskRoutingSnapshot;
      };
      control: { status: string };
    };
    assert.equal(asyncExecution.control.status, "queued", "Expected async execution submission to start queued");
    assert.equal(asyncExecution.task.status, "queued", "Expected async execution task payload to remain queued before dispatch");
    assert.equal(asyncExecution.task.taskType, "coding", "Expected async execution task payload to retain coding taskType while queued");
    assert(asyncExecution.task.routing, "Expected async execution task payload to expose routing while queued");
    assert.equal(asyncExecution.task.routing?.taskType, "coding", "Expected async execution queued routing to retain coding taskType");
    const asyncExecutionQueuedRouting = asyncExecution.task.routing;
    const asyncExecutionStreamPromise = fetch(`${baseUrl}/api/tasks/${asyncExecution.task.id}/stream`, {
      headers: authHeaders
    }).then(async (response) => {
      assert.equal(response.status, 200, "Expected async execution stream subscriptions to succeed");
      return response.text();
    });
    const runningExecutionTask = await pollTask(
      asyncExecution.task.id,
      (task) => task.status === "running",
      "async execution task to enter running state"
    );
    assert.equal(runningExecutionTask.taskType, asyncExecution.task.taskType, "Expected async execution taskType to stay stable after dispatch starts");
    assert.equal(runningExecutionTask.routing?.taskType, runningExecutionTask.taskType, "Expected async execution running routing to agree with taskType");
    assert.deepEqual(runningExecutionTask.routing, asyncExecutionQueuedRouting, "Expected async execution routing to stay stable after dispatch starts");
    const runningExecutionRun = await pollExecutionRun(
      asyncExecution.task.id,
      (body) => {
        const payload = body as {
          runs?: Array<{
            runId: string;
            status: string;
            eventSource?: string;
            health?: string;
            healthReason?: string;
            healthThresholdMs?: number;
            liveLagMs?: number;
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
      "async execution run to expose live running state"
    );
    const staleExecutionRun = await pollExecutionRun(
      asyncExecution.task.id,
      (body) => {
        const payload = body as {
          summary?: { staleActive?: number };
          runs?: Array<{
            runId: string;
            health?: string;
            healthReason?: string;
            healthThresholdMs?: number;
            liveLagMs?: number;
            live?: { capturedEventCount?: number };
          }>;
        };
        const run = payload.runs?.[0];
        if (
          run
          && run.runId === runningExecutionRun.runId
          && run.health === "stale"
          && run.healthReason === "live_event_stale"
          && (run.healthThresholdMs ?? 0) > 0
          && (run.liveLagMs ?? 0) > 0
          && (payload.summary?.staleActive ?? 0) >= 1
        ) {
          return run;
        }

        return undefined;
      },
      "async execution run to become stale while still active"
    );
    const runningExecutionRunDetailResponse = await fetchJson(`/api/execution-runs/${runningExecutionRun.runId}`);
    const runningExecutionRunDetail = runningExecutionRunDetailResponse.body as {
      run: {
        runId: string;
        status: string;
        health: string;
        healthReason: string;
        healthObservedAt: string;
        healthThresholdMs?: number;
        liveLagMs?: number;
      };
      execution: {
        eventSource: string;
        live?: { capturedEventCount: number; events: Array<{ type: string }> };
        events: Array<{ type: string }>;
      };
    };
    assert.equal(runningExecutionRunDetail.run.runId, runningExecutionRun.runId, "Expected running execution-run detail to return the running run");
    assert.equal(runningExecutionRunDetail.run.status, "running", "Expected running execution-run detail to retain running status");
    assert.equal(runningExecutionRunDetail.run.health, "stale", "Expected running execution-run detail to surface stale health after telemetry stalls");
    assert.equal(runningExecutionRunDetail.run.healthReason, "live_event_stale", "Expected running execution-run detail to explain stale health via live-event lag");
    assert((runningExecutionRunDetail.run.healthThresholdMs ?? 0) > 0, "Expected running execution-run detail to expose the stale threshold in milliseconds");
    assert(runningExecutionRunDetail.run.healthObservedAt.length > 0, "Expected running execution-run detail to expose the health observation timestamp");
    assert((runningExecutionRunDetail.run.liveLagMs ?? 0) >= (staleExecutionRun.liveLagMs ?? 0), "Expected running execution-run detail to surface live lag measurements");
    assert.equal(runningExecutionRunDetail.execution.eventSource, "live", "Expected running execution-run detail to expose live-backed events");
    assert(
      (runningExecutionRunDetail.execution.live?.capturedEventCount ?? 0) > 0,
      "Expected running execution-run detail to expose captured live execution events"
    );
    assert(
      runningExecutionRunDetail.execution.events.some((event) => event.type === "reasoning" || event.type === "tool"),
      "Expected running execution-run detail to expose in-flight execution events"
    );
    const runningExecutionEventLogResponse = await fetchJson(`/api/tasks/${asyncExecution.task.id}/events`);
    const runningExecutionEventLog = runningExecutionEventLogResponse.body as {
      terminal: boolean;
      events: Array<{ source: string; type: string }>;
    };
    assert.equal(runningExecutionEventLog.terminal, false, "Expected running execution event logs to stay non-terminal before completion");
    assert(
      runningExecutionEventLog.events.some((event) => event.source === "execution" && event.type === "execution.reasoning"),
      "Expected running execution event logs to expose reasoning events before completion"
    );
    const runningStateResponse = await fetchJson("/api/state");
    const runningState = runningStateResponse.body as {
      execution?: { staleActive?: number; maxActiveLiveLagMs?: number };
      activeExecutionRuns?: Array<{ runId: string; eventSource?: string; health?: string; healthReason?: string; healthThresholdMs?: number; liveLagMs?: number; live?: { capturedEventCount?: number } }>;
    };
    assert(
      runningState.activeExecutionRuns?.some((run) =>
        run.runId === runningExecutionRun.runId
        && run.eventSource === "live"
        && run.health === "stale"
        && run.healthReason === "live_event_stale"
        && (run.healthThresholdMs ?? 0) > 0
        && (run.liveLagMs ?? 0) > 0
        && (run.live?.capturedEventCount ?? 0) > 0
      ),
      "Expected state endpoint to expose the running execution run with live capture"
    );
    assert((runningState.execution?.staleActive ?? 0) >= 1, "Expected state endpoint execution summary to report stale active runs");
    const runningControlStateResponse = await fetchJson("/api/control/state");
    const runningControlState = runningControlStateResponse.body as {
      execution: {
        summary: {
          running: number;
          runningWithoutLive: number;
          staleActive: number;
          maxActiveLiveLagMs?: number;
          healthPolicy: { firstLiveEventGraceMs: number; staleLiveEventThresholdMs: number };
        };
        activeRuns: Array<{ runId: string; eventSource?: string; health?: string; healthReason?: string; healthThresholdMs?: number; liveLagMs?: number; live?: { capturedEventCount?: number } }>;
      };
    };
    assert(
      runningControlState.execution.summary.running >= 1,
      "Expected control-state execution telemetry to report a running execution run"
    );
    assert.equal(
      runningControlState.execution.summary.runningWithoutLive,
      0,
      "Expected control-state execution telemetry to avoid active runs without live capture"
    );
    assert(
      runningControlState.execution.summary.staleActive >= 1,
      "Expected control-state execution telemetry to report stale active runs"
    );
    assert((runningControlState.execution.summary.healthPolicy.staleLiveEventThresholdMs ?? 0) > 0, "Expected control-state execution telemetry to expose stale-live thresholds");
    assert(
      runningControlState.execution.activeRuns.some((run) =>
        run.runId === runningExecutionRun.runId
        && run.eventSource === "live"
        && run.health === "stale"
        && run.healthReason === "live_event_stale"
        && (run.healthThresholdMs ?? 0) > 0
        && (run.liveLagMs ?? 0) > 0
        && (run.live?.capturedEventCount ?? 0) > 0
      ),
      "Expected control-state execution telemetry to expose the running execution run"
    );
    let runningAdminOverview: any;
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const runningAdminOverviewResponse = await fetchJson("/api/admin/overview");
      const overview = runningAdminOverviewResponse.body as any;
      if (overview.activeExecutionRuns?.some((run: any) =>
        run.runId === runningExecutionRun.runId
        && run.eventSource === "live"
        && run.health === "stale"
        && run.healthReason === "live_event_stale"
        && (run.healthThresholdMs ?? 0) > 0
        && (run.liveLagMs ?? 0) > 0
        && (run.live?.capturedEventCount ?? 0) > 0
      )) {
        runningAdminOverview = overview;
        break;
      }
      await sleep(25);
    }
    assert(runningAdminOverview, "Expected admin overview to expose the running execution run");
    assert(runningAdminOverview.execution.staleActive >= 1, "Expected admin overview execution summary to report stale active runs");
    assert((runningAdminOverview.execution.healthPolicy.staleLiveEventThresholdMs ?? 0) > 0, "Expected admin overview execution summary to expose stale-live thresholds");
    assert.equal(runningAdminOverview.issueAudit?.enabled, true, "Expected admin overview to expose enabled issue auditing");
    assert((runningAdminOverview.issueAudit?.runCount ?? 0) >= 1, "Expected admin overview to expose issue-auditor run counts");
    assert.equal(runningAdminOverview.issueAudit?.artifactRetentionRuns, 1, "Expected admin overview to expose the configured issue-audit artifact retention window");
    assert.equal(runningAdminOverview.issueAudit?.artifactHistoryRuns, 2, "Expected admin overview to expose the configured issue-audit artifact history window");
    assert.equal(runningAdminOverview.issueAudit?.reconcileArtifactRetentionRuns, 2, "Expected admin overview to expose the configured cold-history reconcile retention window");
    assert.equal(runningAdminOverview.issueAudit?.reconcileArtifactHistoryRuns, 3, "Expected admin overview to expose the configured cold-history reconcile history window");
    assert.equal(runningAdminOverview.issueAudit?.reconcileDryRunArtifactRetentionRuns, 1, "Expected admin overview to expose the configured cold-history dry-run reconcile retention window");
    assert.equal(runningAdminOverview.issueAudit?.reconcileDryRunArtifactHistoryRuns, 2, "Expected admin overview to expose the configured cold-history dry-run reconcile history window");
    assert.equal(runningAdminOverview.issueAudit?.provenanceRollupBuckets, 1, "Expected admin overview to expose the configured issue-audit rollup retention window");
    assert.equal(runningAdminOverview.issueAudit?.provenanceRollupHistorySegments, 2, "Expected admin overview to expose the configured issue-audit rollup-history retention window");
    assert.equal(runningAdminOverview.runtime.deploymentPreference, "bare_metal_gateway", "Expected admin overview to expose bare-metal gateway as the default deployment path");
    assert.equal(runningAdminOverview.runtime.sandbox.defaultBackend, "local", "Expected admin overview to expose the local sandbox as the default execution backend");
    assert.equal(runningAdminOverview.runtime.sandbox.strongIsolation, false, "Expected admin overview to expose local sandbox as host-constrained rather than strongly isolated");
    assert.equal(runningAdminOverview.issueAudit?.retainedArtifactCount, 1, "Expected admin overview to retain exactly one latest issue-audit artifact under retention=1");
    assert.equal(runningAdminOverview.issueAudit?.reconcileCount, 0, "Expected admin overview to start without cold-history reconcile operations before explicit reconcile calls");
    assert.equal(runningAdminOverview.issueAudit?.reconcileApplyCount, 0, "Expected admin overview to start without applied cold-history reconcile operations before explicit reconcile calls");
    assert.equal(runningAdminOverview.issueAudit?.reconcileDryRunCount, 0, "Expected admin overview to start without dry-run cold-history reconcile operations before explicit reconcile calls");
    assert.equal(runningAdminOverview.issueAudit?.reconcileRetainedArtifactCount, 0, "Expected admin overview to start without retained cold-history reconcile artifacts before explicit reconcile calls");
    assert.equal(runningAdminOverview.issueAudit?.reconcileDryRunRetainedArtifactCount, 0, "Expected admin overview to start without retained dry-run cold-history reconcile artifacts before explicit reconcile calls");
    assert(runningAdminOverview.issueAudit?.lastRunId, "Expected admin overview to expose the latest issue-audit run id");
    assert(runningAdminOverview.issueAudit?.lastRunArtifactId, "Expected admin overview to expose the latest issue-audit artifact id");
    assert.equal(runningAdminOverview.issueAudit?.lastRunLinks?.self, `/api/v1/admin/issue-audit/runs/${encodeURIComponent(runningAdminOverview.issueAudit!.lastRunId!)}`, "Expected admin overview to expose a latest issue-audit detail link");
    assert.equal(runningAdminOverview.issueAudit?.lastRunLinks?.artifact, `/api/v1/artifacts/${encodeURIComponent(runningAdminOverview.issueAudit!.lastRunArtifactId!)}`, "Expected admin overview to expose a latest issue-audit artifact link");
    const runningIssueAudit = await pollJsonPath(
      "/api/control/state",
      (body) => {
        const payload = body as {
      issueAudit?: {
        currentlyDetectedCount: number;
        runCount: number;
        coldHistory?: {
          status: string;
        };
      };
        };
        if ((payload.issueAudit?.currentlyDetectedCount ?? 0) >= 1
          && (payload.issueAudit?.runCount ?? 0) >= 1) {
          return payload.issueAudit;
        }
        return undefined;
      },
      "issue auditor to register the active stale execution issue"
    );
    assert((runningIssueAudit.currentlyDetectedCount ?? 0) >= 1, "Expected control-state issue audit telemetry to report the active stale issue");
    const runningIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
    const runningIssueAuditSnapshotTyped = runningIssueAuditSnapshotResponse.body as {
      summary: {
        enabled: boolean;
        runCount: number;
        currentlyDetectedCount: number;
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
      recentRuns: Array<{
        runId: string;
        scannedTaskCount: number;
      }>;
    };
    assert.equal(runningIssueAuditSnapshotResponse.status, 200, "Expected admin issue-audit snapshot requests to succeed");
    assert.equal(runningIssueAuditSnapshotTyped.summary.enabled, true, "Expected admin issue-audit snapshots to expose enabled auditing");
    assert((runningIssueAuditSnapshotTyped.summary.runCount ?? 0) >= 1, "Expected admin issue-audit snapshots to expose run counts");
    assert((runningIssueAuditSnapshotTyped.summary.currentlyDetectedCount ?? 0) >= 1, "Expected admin issue-audit snapshots to expose active issue counts");
    assert((runningIssueAuditSnapshotTyped.recentRuns[0]?.scannedTaskCount ?? 0) >= 1, "Expected admin issue-audit snapshots to expose recent run details");
    const runningIssueAuditRunsResponse = await fetchJson("/api/v1/admin/issue-audit/runs?limit=5");
    const runningIssueAuditRuns = runningIssueAuditRunsResponse.body as {
      page: { returned: number; total: number };
      items: Array<{
        runId: string;
        scannedTaskCount: number;
        currentlyDetectedCount: number;
      }>;
    };
    assert.equal(runningIssueAuditRunsResponse.status, 200, "Expected admin issue-audit run-list requests to succeed");
    assert((runningIssueAuditRuns.page.returned ?? 0) >= 1, "Expected admin issue-audit run-list requests to return recent runs");
    assert((runningIssueAuditRuns.items[0]?.currentlyDetectedCount ?? 0) >= 0, "Expected admin issue-audit run-list requests to expose issue counts");
    const manualIssueAuditRunResponse = await fetchJson("/api/v1/admin/issue-audit/runs", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        scope: "task",
        taskId: asyncExecution.task.id,
        reason: "gateway-api targeted stale-run audit"
      })
    });
    const manualIssueAuditRun = manualIssueAuditRunResponse.body as {
      run: {
        runId: string;
        trigger: string;
        scope: string;
        requestedTaskId?: string;
        artifactId?: string;
        scannedTaskCount: number;
        scannedIssueCount: number;
        durationMs: number;
        topIssueCodes: Array<{ code: string; count: number }>;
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
          coldHistoryIntegrity: string;
          coldHistoryIntegrityV1: string;
          requestedTask?: string;
          requestedTaskDebug?: string;
          requestedTaskColdHistoryIntegrity?: string;
          requestedTaskColdHistoryIntegrityV1?: string;
        };
      };
      summary: { total: number; currentlyDetectedCount: number };
      tasks: Array<{ taskId: string; issueCount: number; coldHistory: { affectedIssueCount: number; artifactUpsertCount: number; archivedSegmentCount: number; archivedEntryCount: number; links: { integrity: string; integrityV1: string } } }>;
      artifact?: { artifactId: string; createdAt: string };
      links: {
        self: string;
        artifact: string;
      };
      changes: {
        introduced: Array<{ issueId: string }>;
        archived: Array<{ issueId: string }>;
      };
      codes: Array<{ code: string; count: number }>;
    };
    assert.equal(manualIssueAuditRunResponse.status, 201, "Expected v1 manual issue-audit run creation to succeed");
    assert.equal(manualIssueAuditRun.run.trigger, "manual", "Expected v1 manual issue-audit runs to record a manual trigger");
    assert.equal(manualIssueAuditRun.run.scope, "task", "Expected v1 manual issue-audit runs to retain task scope");
    assert.equal(manualIssueAuditRun.run.requestedTaskId, asyncExecution.task.id, "Expected v1 manual issue-audit runs to retain the requested task id");
    assert(manualIssueAuditRun.run.artifactId, "Expected targeted manual issue-audit runs to expose a dossier artifact id");
    assert.equal(manualIssueAuditRun.run.scannedTaskCount, 1, "Expected targeted manual issue-audit runs to scan exactly one task");
    assert((manualIssueAuditRun.run.scannedIssueCount ?? 0) >= 1, "Expected targeted manual issue-audit runs to expose scanned issue counts");
    assert((manualIssueAuditRun.run.durationMs ?? 0) >= 0, "Expected targeted manual issue-audit runs to expose duration");
    assert((manualIssueAuditRun.summary.total ?? 0) >= 1, "Expected targeted manual issue-audit runs to report the stale issue");
    assert((manualIssueAuditRun.summary.currentlyDetectedCount ?? 0) >= 1, "Expected targeted manual issue-audit runs to report a current stale issue");
    assert.equal(manualIssueAuditRun.tasks.length, 1, "Expected targeted manual issue-audit runs to expose one scanned task");
    assert.equal(manualIssueAuditRun.tasks[0]?.taskId, asyncExecution.task.id, "Expected targeted manual issue-audit runs to retain the scanned task id");
    assert((manualIssueAuditRun.tasks[0]?.issueCount ?? 0) >= 1, "Expected targeted manual issue-audit runs to retain task-level issue counts");
    assert.equal(manualIssueAuditRun.run.coldHistory.links.integrity, "/api/admin/issue-audit/cold-history/integrity", "Expected targeted manual issue-audit runs to expose a cold-history integrity link");
    assert.equal(manualIssueAuditRun.run.coldHistory.links.requestedTaskIntegrity, `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(asyncExecution.task.id)}`, "Expected targeted manual issue-audit runs to expose a requested-task cold-history integrity link");
    assert.equal(manualIssueAuditRun.run.links.coldHistoryIntegrity, manualIssueAuditRun.run.coldHistory.links.integrity, "Expected targeted manual issue-audit run links to align with cold-history integrity links");
    assert.equal(manualIssueAuditRun.tasks[0]?.coldHistory.links.integrity, `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(asyncExecution.task.id)}`, "Expected targeted manual issue-audit task records to expose task-scoped cold-history integrity links");
    assert(
      manualIssueAuditRun.codes.some((code) => code.code === "execution_run_active_stale"),
      "Expected targeted manual issue-audit runs to expose the stale issue code breakdown"
    );
    assert(
      manualIssueAuditRun.run.topIssueCodes.some((code) => code.code === "execution_run_active_stale"),
      "Expected targeted manual issue-audit runs to expose stale issue codes in the run summary"
    );
    assert.equal(manualIssueAuditRun.run.links.self, `/api/v1/admin/issue-audit/runs/${encodeURIComponent(manualIssueAuditRun.run.runId)}`, "Expected targeted manual issue-audit runs to expose a self link");
    assert.equal(manualIssueAuditRun.run.links.artifact, `/api/v1/artifacts/${encodeURIComponent(manualIssueAuditRun.run.artifactId!)}`, "Expected targeted manual issue-audit runs to expose an artifact link");
    assert.equal(manualIssueAuditRun.run.links.requestedTask, `/api/tasks/${asyncExecution.task.id}`, "Expected targeted manual issue-audit runs to expose a requested-task link");
    assert.equal(manualIssueAuditRun.run.links.requestedTaskDebug, `/api/tasks/${asyncExecution.task.id}/debug`, "Expected targeted manual issue-audit runs to expose a requested-task debug link");
    assert.equal(manualIssueAuditRun.links.self, manualIssueAuditRun.run.links.self, "Expected manual issue-audit detail payloads to align their self links");
    assert.equal(manualIssueAuditRun.links.artifact, manualIssueAuditRun.run.links.artifact, "Expected manual issue-audit detail payloads to align their artifact links");
    assert.equal(manualIssueAuditRun.artifact?.artifactId, manualIssueAuditRun.run.artifactId, "Expected manual issue-audit detail payloads to expose artifact metadata");
    assert((manualIssueAuditRun.changes.introduced.length ?? 0) >= 0, "Expected targeted manual issue-audit runs to expose introduced issue deltas");
    assert((manualIssueAuditRun.changes.archived.length ?? 0) >= 0, "Expected targeted manual issue-audit runs to expose archived issue deltas");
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
    assert.equal(manualIssueAuditArtifactResponse.status, 200, "Expected issue-audit dossier artifact detail requests to succeed");
    assert.equal(manualIssueAuditArtifact.artifact.id, manualIssueAuditRun.artifact?.artifactId, "Expected issue-audit dossier artifact detail requests to return the referenced artifact");
    assert.equal(manualIssueAuditArtifact.artifact.metadata?.gatewayIssueAuditRunDossier, true, "Expected issue-audit dossier artifacts to be explicitly marked");
    assert.equal(manualIssueAuditArtifact.artifact.metadata?.runId, manualIssueAuditRun.run.runId, "Expected issue-audit dossier artifacts to retain the run id");
    assert(manualIssueAuditArtifact.artifact.content?.includes(manualIssueAuditRun.run.runId), "Expected issue-audit dossier artifact payloads to include the run id");
    const manualIssueAuditRunDetailResponse = await fetchJson(`/api/v1/admin/issue-audit/runs/${encodeURIComponent(manualIssueAuditRun.run.runId)}`);
    const manualIssueAuditRunDetail = manualIssueAuditRunDetailResponse.body as {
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
          links: { integrity: string; integrityV1: string; requestedTaskIntegrity?: string };
        };
        links: { self: string; artifact: string; coldHistoryIntegrity: string; coldHistoryIntegrityV1: string; requestedTaskColdHistoryIntegrity?: string };
      };
      summary: { total: number; currentlyDetectedCount: number };
      tasks: Array<{ taskId: string; issueCount: number; coldHistory: { links: { integrity: string; integrityV1: string } } }>;
      codes: Array<{ code: string }>;
      artifact?: { artifactId: string };
      links: { self: string; artifact: string };
    };
    assert.equal(manualIssueAuditRunDetailResponse.status, 200, "Expected v1 issue-audit run detail requests to succeed");
    assert.equal(manualIssueAuditRunDetail.run.runId, manualIssueAuditRun.run.runId, "Expected v1 issue-audit run detail to retain the manual run id");
    assert.equal(manualIssueAuditRunDetail.run.trigger, "manual", "Expected v1 issue-audit run detail to retain the manual trigger");
    assert.equal(manualIssueAuditRunDetail.run.scope, "task", "Expected v1 issue-audit run detail to retain task scope");
    assert.equal(manualIssueAuditRunDetail.run.requestedTaskId, asyncExecution.task.id, "Expected v1 issue-audit run detail to retain the requested task id");
    assert.equal(manualIssueAuditRunDetail.run.artifactId, manualIssueAuditRun.run.artifactId, "Expected v1 issue-audit run detail to retain the artifact id");
    assert.equal(manualIssueAuditRunDetail.run.links.coldHistoryIntegrity, "/api/admin/issue-audit/cold-history/integrity", "Expected v1 issue-audit run detail to retain the cold-history integrity link");
    assert.equal(manualIssueAuditRunDetail.run.links.requestedTaskColdHistoryIntegrity, `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(asyncExecution.task.id)}`, "Expected v1 issue-audit run detail to retain the requested-task cold-history integrity link");
    assert.equal(manualIssueAuditRunDetail.run.coldHistory.links.requestedTaskIntegrity, `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(asyncExecution.task.id)}`, "Expected v1 issue-audit run detail to retain task-scoped cold-history integrity links");
    assert((manualIssueAuditRunDetail.summary.total ?? 0) >= 1, "Expected v1 issue-audit run detail to expose the stale issue summary");
    assert((manualIssueAuditRunDetail.summary.currentlyDetectedCount ?? 0) >= 1, "Expected v1 issue-audit run detail to retain current issue counts");
    assert.equal(manualIssueAuditRunDetail.tasks[0]?.taskId, asyncExecution.task.id, "Expected v1 issue-audit run detail to retain the scanned task id");
    assert((manualIssueAuditRunDetail.tasks[0]?.issueCount ?? 0) >= 1, "Expected v1 issue-audit run detail to retain task-level issue counts");
    assert.equal(manualIssueAuditRunDetail.tasks[0]?.coldHistory.links.integrity, `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(asyncExecution.task.id)}`, "Expected v1 issue-audit run detail task records to retain task-scoped cold-history integrity links");
    assert.equal(manualIssueAuditRunDetail.artifact?.artifactId, manualIssueAuditRun.run.artifactId, "Expected v1 issue-audit run detail to expose artifact metadata");
    assert.equal(manualIssueAuditRunDetail.links.self, manualIssueAuditRun.run.links.self, "Expected v1 issue-audit run detail to retain the self link");
    assert.equal(manualIssueAuditRunDetail.links.artifact, manualIssueAuditRun.run.links.artifact, "Expected v1 issue-audit run detail to retain the artifact link");
    assert.equal(manualIssueAuditRunDetail.run.links.self, manualIssueAuditRun.run.links.self, "Expected v1 issue-audit run detail run records to retain the self link");
    assert(
      manualIssueAuditRunDetail.codes.some((code) => code.code === "execution_run_active_stale"),
      "Expected v1 issue-audit run detail to expose the stale issue code breakdown"
    );
    const manualColdHistoryReconcileResponse = await fetchJson("/api/v1/admin/issue-audit/cold-history/reconcile", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        taskId: asyncExecution.task.id,
        dryRun: true
      })
    });
    const manualColdHistoryReconcile = manualColdHistoryReconcileResponse.body as {
      operation: {
        reconcileId: string;
        taskId?: string;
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
          requestedTaskIntegrity?: string;
          requestedTaskIntegrityV1?: string;
        };
      };
      request: { taskId?: string; dryRun: boolean };
      before: { links?: { reconcilesV1?: string; reconcileMutationsV1?: string } };
      after: { status: string };
      result: { mutations: Array<unknown> };
      artifact?: { artifactId: string };
      links: {
        self: string;
        artifact: string;
        list: string;
        listV1: string;
      };
    };
    assert.equal(manualColdHistoryReconcileResponse.status, 200, "Expected v1 cold-history reconcile requests to succeed");
    assert.equal(manualColdHistoryReconcile.request.taskId, asyncExecution.task.id, "Expected v1 cold-history reconcile requests to retain the requested task id");
    assert.equal(manualColdHistoryReconcile.request.dryRun, true, "Expected v1 cold-history reconcile requests to retain the dryRun flag");
    assert.equal(manualColdHistoryReconcile.operation.taskId, asyncExecution.task.id, "Expected v1 cold-history reconcile operation records to retain the requested task id");
    assert.equal(manualColdHistoryReconcile.operation.dryRun, true, "Expected v1 cold-history reconcile operation records to retain the dryRun flag");
    assert.equal(manualColdHistoryReconcile.operation.result.mutationCount, 0, "Expected v1 cold-history reconcile dry-runs to expose zero mutation counts");
    assert.equal(manualColdHistoryReconcile.result.mutations.length, 0, "Expected v1 cold-history reconcile dry-runs to report zero mutations");
    assert.equal(manualColdHistoryReconcile.operation.links.requestedTaskIntegrity, `/api/admin/issue-audit/cold-history/integrity?taskId=${encodeURIComponent(asyncExecution.task.id)}`, "Expected v1 cold-history reconcile operation records to expose task-scoped integrity links");
    assert.equal(manualColdHistoryReconcile.links.self, manualColdHistoryReconcile.operation.links.self, "Expected v1 cold-history reconcile responses to align detail links with operation links");
    assert.equal(manualColdHistoryReconcile.artifact?.artifactId, manualColdHistoryReconcile.operation.artifactId, "Expected v1 cold-history reconcile responses to expose artifact metadata");
    assert.equal(manualColdHistoryReconcile.before.links?.reconcilesV1, "/api/v1/admin/issue-audit/cold-history/reconciles", "Expected v1 cold-history reconcile responses to retain reconcile-history links on summary snapshots");
    assert.equal(manualColdHistoryReconcile.before.links?.reconcileMutationsV1, "/api/v1/admin/issue-audit/cold-history/reconciles/mutations", "Expected v1 cold-history reconcile responses to retain reconcile-mutation-history links on summary snapshots");
    const manualColdHistoryReconcileListResponse = await fetchJson(`/api/v1/admin/issue-audit/cold-history/reconciles?taskId=${encodeURIComponent(asyncExecution.task.id)}&dryRun=true`);
    const manualColdHistoryReconcileList = manualColdHistoryReconcileListResponse.body as {
      query: { taskId?: string; dryRun?: boolean };
      items: Array<{
        reconcileId: string;
        taskId?: string;
        dryRun: boolean;
        links: { self: string; artifact: string };
      }>;
    };
    assert.equal(manualColdHistoryReconcileListResponse.status, 200, "Expected v1 cold-history reconcile-history requests to succeed");
    assert.equal(manualColdHistoryReconcileList.query.taskId, asyncExecution.task.id, "Expected v1 cold-history reconcile-history requests to retain task filters");
    assert.equal(manualColdHistoryReconcileList.query.dryRun, true, "Expected v1 cold-history reconcile-history requests to retain dryRun filters");
    assert(manualColdHistoryReconcileList.items.some((entry) => entry.reconcileId === manualColdHistoryReconcile.operation.reconcileId && entry.taskId === asyncExecution.task.id && entry.dryRun === true), "Expected v1 cold-history reconcile-history requests to include the dry-run task-scoped operation");
    const manualColdHistoryReconcileMutationListResponse = await fetchJson(`/api/v1/admin/issue-audit/cold-history/reconciles/mutations?taskId=${encodeURIComponent(asyncExecution.task.id)}`);
    const manualColdHistoryReconcileMutationList = manualColdHistoryReconcileMutationListResponse.body as {
      query: { taskId?: string };
      summary: { totalMutations: number };
      items: Array<unknown>;
    };
    assert.equal(manualColdHistoryReconcileMutationListResponse.status, 200, "Expected v1 cold-history reconcile mutation-history requests to succeed");
    assert.equal(manualColdHistoryReconcileMutationList.query.taskId, asyncExecution.task.id, "Expected v1 cold-history reconcile mutation-history requests to retain task filters");
    assert.equal(manualColdHistoryReconcileMutationList.summary.totalMutations, 0, "Expected healthy v1 cold-history reconcile mutation-history requests to expose zero mutations");
    assert.equal(manualColdHistoryReconcileMutationList.items.length, 0, "Expected healthy v1 cold-history reconcile mutation-history requests to return zero rows");
    const manualColdHistoryReconcileDetailResponse = await fetchJson(`/api/v1/admin/issue-audit/cold-history/reconciles/${encodeURIComponent(manualColdHistoryReconcile.operation.reconcileId)}`);
    const manualColdHistoryReconcileDetail = manualColdHistoryReconcileDetailResponse.body as {
      operation: {
        reconcileId: string;
        taskId?: string;
        dryRun: boolean;
        artifactId?: string;
      };
      artifact?: { artifactId: string };
      links: { artifact: string; listV1: string };
    };
    assert.equal(manualColdHistoryReconcileDetailResponse.status, 200, "Expected v1 cold-history reconcile detail requests to succeed");
    assert.equal(manualColdHistoryReconcileDetail.operation.reconcileId, manualColdHistoryReconcile.operation.reconcileId, "Expected v1 cold-history reconcile detail requests to retain the operation id");
    assert.equal(manualColdHistoryReconcileDetail.operation.taskId, asyncExecution.task.id, "Expected v1 cold-history reconcile detail requests to retain the task id");
    assert.equal(manualColdHistoryReconcileDetail.operation.dryRun, true, "Expected v1 cold-history reconcile detail requests to retain the dryRun flag");
    assert.equal(manualColdHistoryReconcileDetail.artifact?.artifactId, manualColdHistoryReconcile.operation.artifactId, "Expected v1 cold-history reconcile detail requests to expose artifact metadata");
    assert.equal(manualColdHistoryReconcileDetail.links.listV1, "/api/v1/admin/issue-audit/cold-history/reconciles", "Expected v1 cold-history reconcile detail requests to expose v1 reconcile-history links");
    const manualColdHistoryReconcileArtifactResponse = await fetchJson(manualColdHistoryReconcile.links.artifact);
    const manualColdHistoryReconcileArtifact = manualColdHistoryReconcileArtifactResponse.body as {
      artifact: {
        id: string;
        metadata?: {
          gatewayIssueAuditColdHistoryReconcile?: boolean;
          reconcileId?: string;
          taskId?: string;
          dryRun?: boolean;
        };
        content?: string;
      };
    };
    assert.equal(manualColdHistoryReconcileArtifactResponse.status, 200, "Expected v1 cold-history reconcile artifact detail requests to succeed");
    assert.equal(manualColdHistoryReconcileArtifact.artifact.id, manualColdHistoryReconcile.operation.artifactId, "Expected v1 cold-history reconcile artifact detail requests to return the referenced artifact");
    assert.equal(manualColdHistoryReconcileArtifact.artifact.metadata?.gatewayIssueAuditColdHistoryReconcile, true, "Expected v1 cold-history reconcile artifacts to be explicitly marked");
    assert.equal(manualColdHistoryReconcileArtifact.artifact.metadata?.reconcileId, manualColdHistoryReconcile.operation.reconcileId, "Expected v1 cold-history reconcile artifacts to retain the operation id");
    assert.equal(manualColdHistoryReconcileArtifact.artifact.metadata?.taskId, asyncExecution.task.id, "Expected v1 cold-history reconcile artifacts to retain the task id");
    assert.equal(manualColdHistoryReconcileArtifact.artifact.metadata?.dryRun, true, "Expected v1 cold-history reconcile artifacts to retain the dryRun flag");
    assert(manualColdHistoryReconcileArtifact.artifact.content?.includes(manualColdHistoryReconcile.operation.reconcileId), "Expected v1 cold-history reconcile artifact payloads to include the operation id");
    const appliedColdHistoryReconcileResponse = await fetchJson("/api/v1/admin/issue-audit/cold-history/reconcile", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        taskId: asyncExecution.task.id,
        dryRun: false
      })
    });
    const appliedColdHistoryReconcile = appliedColdHistoryReconcileResponse.body as {
      operation: {
        reconcileId: string;
        taskId?: string;
        dryRun: boolean;
        artifactId?: string;
        links: {
          self: string;
          artifact: string;
          listV1: string;
        };
      };
      request: { taskId?: string; dryRun: boolean };
      result: { mutations: Array<unknown> };
      artifact?: { artifactId: string };
    };
    assert.equal(appliedColdHistoryReconcileResponse.status, 200, "Expected v1 applied cold-history reconcile requests to succeed");
    assert.equal(appliedColdHistoryReconcile.request.taskId, asyncExecution.task.id, "Expected v1 applied cold-history reconcile requests to retain the requested task id");
    assert.equal(appliedColdHistoryReconcile.request.dryRun, false, "Expected v1 applied cold-history reconcile requests to clear the dryRun flag");
    assert.equal(appliedColdHistoryReconcile.operation.dryRun, false, "Expected v1 applied cold-history reconcile operation records to retain apply mode");
    assert.equal(appliedColdHistoryReconcile.result.mutations.length, 0, "Expected healthy v1 applied cold-history reconcile requests to perform zero mutations");
    assert.equal(appliedColdHistoryReconcile.artifact?.artifactId, appliedColdHistoryReconcile.operation.artifactId, "Expected v1 applied cold-history reconcile responses to expose artifact metadata");
    for (let extraDryRunIndex = 0; extraDryRunIndex < 2; extraDryRunIndex += 1) {
      const extraDryRunColdHistoryReconcileResponse = await fetchJson("/api/v1/admin/issue-audit/cold-history/reconcile", {
        method: "POST",
        headers: {
          "content-type": "application/json"
        },
        body: JSON.stringify({
          taskId: asyncExecution.task.id,
          dryRun: true
        })
      });
      assert.equal(extraDryRunColdHistoryReconcileResponse.status, 200, "Expected additional v1 dry-run cold-history reconcile requests to succeed for mode-aware retention coverage");
    }
    const appliedColdHistoryReconcileListResponse = await fetchJson(`/api/v1/admin/issue-audit/cold-history/reconciles?taskId=${encodeURIComponent(asyncExecution.task.id)}&dryRun=false`);
    const appliedColdHistoryReconcileList = appliedColdHistoryReconcileListResponse.body as {
      query: { taskId?: string; dryRun?: boolean };
      items: Array<{
        reconcileId: string;
        dryRun: boolean;
        artifactId?: string;
        links: { self: string };
      }>;
    };
    assert.equal(appliedColdHistoryReconcileListResponse.status, 200, "Expected v1 applied cold-history reconcile-history requests to succeed");
    assert.equal(appliedColdHistoryReconcileList.query.dryRun, false, "Expected v1 applied cold-history reconcile-history requests to retain apply-mode filters");
    assert(appliedColdHistoryReconcileList.items.some((entry) => entry.reconcileId === appliedColdHistoryReconcile.operation.reconcileId && entry.dryRun === false), "Expected v1 applied cold-history reconcile-history requests to retain the applied reconcile operation after dry-run overflow");
    const appliedColdHistoryReconcileDetailAfterOverflowResponse = await fetchJson(`/api/v1/admin/issue-audit/cold-history/reconciles/${encodeURIComponent(appliedColdHistoryReconcile.operation.reconcileId)}`);
    const appliedColdHistoryReconcileDetailAfterOverflow = appliedColdHistoryReconcileDetailAfterOverflowResponse.body as {
      operation: {
        reconcileId: string;
        dryRun: boolean;
        artifactId?: string;
      };
      artifact?: { artifactId: string };
      links: { self: string; artifact: string };
    };
    assert.equal(appliedColdHistoryReconcileDetailAfterOverflowResponse.status, 200, "Expected v1 applied cold-history reconcile detail requests to remain available after dry-run overflow");
    assert.equal(appliedColdHistoryReconcileDetailAfterOverflow.operation.reconcileId, appliedColdHistoryReconcile.operation.reconcileId, "Expected v1 applied cold-history reconcile detail requests to retain the applied operation id after dry-run overflow");
    assert.equal(appliedColdHistoryReconcileDetailAfterOverflow.operation.dryRun, false, "Expected v1 applied cold-history reconcile detail requests to retain apply mode after dry-run overflow");
    assert.equal(appliedColdHistoryReconcileDetailAfterOverflow.artifact?.artifactId, appliedColdHistoryReconcile.operation.artifactId, "Expected v1 applied cold-history reconcile detail requests to retain report artifacts after dry-run overflow");
    const updatedAdminOverviewResponse = await fetchJson("/api/admin/overview");
    const updatedAdminOverview = updatedAdminOverviewResponse.body as typeof runningAdminOverview;
    assert.equal(updatedAdminOverview.issueAudit?.reconcileCount, 4, "Expected admin overview to count explicit cold-history reconcile operations across apply and dry-run modes");
    assert.equal(updatedAdminOverview.issueAudit?.reconcileApplyCount, 1, "Expected admin overview to count the applied cold-history reconcile operation");
    assert.equal(updatedAdminOverview.issueAudit?.reconcileDryRunCount, 3, "Expected admin overview to count dry-run cold-history reconcile operations separately");
    assert.equal(updatedAdminOverview.issueAudit?.reconcileRetainedArtifactCount, 2, "Expected admin overview to retain both the applied reconcile artifact and the latest dry-run reconcile artifact");
    assert.equal(updatedAdminOverview.issueAudit?.reconcileArchivedArtifactCount, 1, "Expected admin overview to archive one dry-run reconcile artifact inside the dry-run history window");
    assert.equal(updatedAdminOverview.issueAudit?.reconcilePrunedArtifactCount, 1, "Expected admin overview to prune one dry-run reconcile artifact beyond the dry-run history window");
    assert.equal(updatedAdminOverview.issueAudit?.reconcileApplyRetainedArtifactCount, 1, "Expected admin overview to retain the applied reconcile artifact after dry-run overflow");
    assert.equal(updatedAdminOverview.issueAudit?.reconcileDryRunRetainedArtifactCount, 1, "Expected admin overview to retain the latest dry-run reconcile artifact after overflow");
    assert.equal(updatedAdminOverview.issueAudit?.reconcileDryRunArchivedArtifactCount, 1, "Expected admin overview to archive one dry-run reconcile artifact after overflow");
    assert.equal(updatedAdminOverview.issueAudit?.reconcileDryRunPrunedArtifactCount, 1, "Expected admin overview to prune one dry-run reconcile artifact after overflow");
    assert.equal(updatedAdminOverview.issueAudit?.lastReconcileDryRun, true, "Expected admin overview to expose the latest cold-history reconcile as a dry-run after overflow");
    assert.equal(updatedAdminOverview.issueAudit?.lastAppliedReconcileId, appliedColdHistoryReconcile.operation.reconcileId, "Expected admin overview to retain the latest applied cold-history reconcile separately from later dry-runs");
    assert.equal(updatedAdminOverview.issueAudit?.lastAppliedReconcileArtifactId, appliedColdHistoryReconcile.operation.artifactId, "Expected admin overview to retain the latest applied cold-history reconcile artifact id after dry-run overflow");
    assert.equal(updatedAdminOverview.issueAudit?.lastAppliedReconcileLinks?.self, appliedColdHistoryReconcile.operation.links.self, "Expected admin overview to retain the latest applied cold-history reconcile detail link after dry-run overflow");
    for (let extraAuditIndex = 0; extraAuditIndex < 6; extraAuditIndex += 1) {
      const extraManualIssueAuditRunResponse = await fetchJson("/api/v1/admin/issue-audit/runs", {
        method: "POST",
        headers: {
          "content-type": "application/json"
        },
        body: JSON.stringify({
          scope: "task",
          taskId: asyncExecution.task.id,
          reason: `gateway-api rollup overflow ${extraAuditIndex + 1}`
        })
      });
      assert.equal(extraManualIssueAuditRunResponse.status, 201, "Expected additional targeted manual issue-audit runs to succeed for rollup coverage");
    }
    const runningAdminIssuesResponse = await fetchJson("/api/admin/issues");
    const runningAdminIssues = runningAdminIssuesResponse.body as {
      summary: { total: number; openCount: number };
      issues: Array<{ id: string; code: string; runId?: string; triage: { status: string } }>;
    };
    assert(
      runningAdminIssues.issues.some((issue) => issue.code === "execution_run_active_stale" && issue.runId === runningExecutionRun.runId),
      "Expected admin issues to report stale active execution runs"
    );
    assert.equal(runningAdminIssues.summary.openCount, runningAdminIssues.summary.total, "Expected fresh admin issues to start open");
    const filteredRunningAdminIssuesResponse = await fetchJson(`/api/admin/issues?code=execution_run_active_stale&runId=${encodeURIComponent(runningExecutionRun.runId)}&activeOnly=true`);
    const filteredRunningAdminIssues = filteredRunningAdminIssuesResponse.body as {
      summary: { total: number };
      issues: Array<{ id: string; code: string; runId?: string; triage: { status: string } }>;
    };
    assert.equal(filteredRunningAdminIssues.summary.total, 1, "Expected admin issue filtering by code/runId/activeOnly to retain the stale active execution run issue");
    assert.equal(filteredRunningAdminIssues.issues[0]?.code, "execution_run_active_stale", "Expected filtered admin issues to expose the stale active run code");
    assert.equal(filteredRunningAdminIssues.issues[0]?.runId, runningExecutionRun.runId, "Expected filtered admin issues to retain the running execution run id");
    assert.equal(filteredRunningAdminIssues.issues[0]?.triage.status, "open", "Expected stale admin issues to default to open triage");
    const runningIssueId = filteredRunningAdminIssues.issues[0]?.id;
    assert(runningIssueId, "Expected stale admin issues to expose a stable issue id");
    const expectedTriageActorId = options.auth?.enabled ? "gateway-default" : "gateway-development";
    const acknowledgedIssueResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(runningIssueId!)}/triage`, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        status: "acknowledged",
        note: "Investigating stale live telemetry"
      })
    });
    const acknowledgedIssue = acknowledgedIssueResponse.body as {
      issue: {
        id: string;
        code: string;
        triage: {
          status: string;
          note?: string;
          actorPrincipalId?: string;
        };
      };
    };
    assert.equal(acknowledgedIssueResponse.status, 200, "Expected admin issue triage updates to succeed");
    assert.equal(acknowledgedIssue.issue.id, runningIssueId, "Expected issue triage updates to retain the stale issue id");
    assert.equal(acknowledgedIssue.issue.code, "execution_run_active_stale", "Expected issue triage updates to retain the issue code");
    assert.equal(acknowledgedIssue.issue.triage.status, "acknowledged", "Expected issue triage updates to mark the issue acknowledged");
    assert.equal(acknowledgedIssue.issue.triage.note, "Investigating stale live telemetry", "Expected issue triage updates to persist notes");
    assert.equal(acknowledgedIssue.issue.triage.actorPrincipalId, expectedTriageActorId, "Expected issue triage updates to record the acting principal");
    const acknowledgedIssuesResponse = await fetchJson(`/api/admin/issues?runId=${encodeURIComponent(runningExecutionRun.runId)}&status=acknowledged`);
    const acknowledgedIssues = acknowledgedIssuesResponse.body as {
      summary: { total: number; acknowledgedCount: number; actionableCount: number };
      issues: Array<{ id: string; triage: { status: string } }>;
    };
    assert.equal(acknowledgedIssues.summary.total, 1, "Expected triage status filtering to retain the acknowledged issue");
    assert.equal(acknowledgedIssues.summary.acknowledgedCount, 1, "Expected triage summary to count acknowledged issues");
    assert.equal(acknowledgedIssues.summary.actionableCount, 1, "Expected acknowledged issues to remain actionable");
    assert.equal(acknowledgedIssues.issues[0]?.id, runningIssueId, "Expected acknowledged issue filtering to retain the stale issue id");
    assert.equal(acknowledgedIssues.issues[0]?.triage.status, "acknowledged", "Expected acknowledged issue filtering to expose acknowledged triage");
    const resolvedIssueResponse = await fetchJson(`/api/v1/admin/issues/${encodeURIComponent(runningIssueId!)}/triage`, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        status: "resolved",
        note: "Accepted during active maintenance"
      })
    });
    const resolvedIssue = resolvedIssueResponse.body as {
      issue: {
        id: string;
        triage: {
          status: string;
          note?: string;
          actorPrincipalId?: string;
        };
      };
    };
    assert.equal(resolvedIssueResponse.status, 200, "Expected v1 issue triage updates to succeed");
    assert.equal(resolvedIssue.issue.id, runningIssueId, "Expected v1 issue triage updates to retain the stale issue id");
    assert.equal(resolvedIssue.issue.triage.status, "resolved", "Expected v1 issue triage updates to mark the issue resolved");
    assert.equal(resolvedIssue.issue.triage.note, "Accepted during active maintenance", "Expected v1 issue triage updates to persist the latest note");
    assert.equal(resolvedIssue.issue.triage.actorPrincipalId, expectedTriageActorId, "Expected v1 issue triage updates to record the acting principal");
    const resolvedIssuesResponse = await fetchJson(`/api/admin/issues?runId=${encodeURIComponent(runningExecutionRun.runId)}&status=resolved`);
    const resolvedIssues = resolvedIssuesResponse.body as {
      summary: { total: number; resolvedCount: number; actionableCount: number };
      issues: Array<{ id: string; triage: { status: string } }>;
    };
    assert.equal(resolvedIssues.summary.total, 1, "Expected resolved issue filtering to retain the triaged stale issue");
    assert.equal(resolvedIssues.summary.resolvedCount, 1, "Expected resolved issue filtering to expose resolved summary counts");
    assert.equal(resolvedIssues.summary.actionableCount, 0, "Expected resolved issue filtering to drop actionable counts");
    assert.equal(resolvedIssues.issues[0]?.id, runningIssueId, "Expected resolved issue filtering to retain the stale issue id");
    assert.equal(resolvedIssues.issues[0]?.triage.status, "resolved", "Expected resolved issue filtering to expose resolved triage");
    const resolvedV1IssuesResponse = await fetchJson(`/api/v1/admin/issues?runId=${encodeURIComponent(runningExecutionRun.runId)}&status=resolved&limit=10`);
    const resolvedV1Issues = resolvedV1IssuesResponse.body as {
      page: { returned: number; total: number };
      summary: { total: number; resolvedCount: number };
      items: Array<{ id: string; triage: { status: string } }>;
    };
    assert.equal(resolvedV1Issues.page.returned, 1, "Expected v1 resolved issue filtering to retain the stale issue");
    assert.equal(resolvedV1Issues.summary.resolvedCount, 1, "Expected v1 resolved issue filtering to expose resolved summary counts");
    assert.equal(resolvedV1Issues.items[0]?.id, runningIssueId, "Expected v1 resolved issue filtering to retain the stale issue id");
    assert.equal(resolvedV1Issues.items[0]?.triage.status, "resolved", "Expected v1 resolved issue filtering to expose resolved triage");
    const activeIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    const activeIssueDetail = activeIssueDetailResponse.body as {
      currentlyDetected: boolean;
      issue: { id: string; triage: { status: string } };
      history: Array<{ type: string; status: string }>;
      task: { id: string; status: string; async: boolean };
      executionRun?: { runId: string; status: string; health?: string; eventSource?: string };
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
          artifact?: { artifactId: string; generatedAt?: string; segmentCount: number; totalEntries: number; visibleRollupLimit?: number; visibleHistoryLimit?: number };
          links: { query: string; artifact?: string };
        };
        rollupLimit?: number;
        rollupHistoryLimit?: number;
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
        artifacts: { executionScoped: number };
        dossierArtifact?: { artifactId: string };
      };
      actions: Array<{ id: string; enabled: boolean; path: string }>;
      links: { issue: string; auditTrail?: string; auditTrailRollups?: string; auditTrailRollupHistory?: string; auditTrailRollupColdHistory?: string; auditTrailRollupColdHistoryArtifact?: string; triage: string; task: string; dossierArtifact?: string; executionRun?: string };
    };
    assert.equal(activeIssueDetailResponse.status, 200, "Expected issue detail requests to succeed while the issue is active");
    assert.equal(activeIssueDetail.currentlyDetected, true, "Expected active issue detail to report current detection");
    assert.equal(activeIssueDetail.issue.id, runningIssueId, "Expected active issue detail to retain the issue id");
    assert.equal(activeIssueDetail.issue.triage.status, "resolved", "Expected active issue detail to expose resolved triage state");
    assert(activeIssueDetail.history.length >= 3, "Expected active issue detail to expose observation and triage history");
    assert.equal(activeIssueDetail.task.id, asyncExecution.task.id, "Expected active issue detail to retain the task id");
    assert.equal(activeIssueDetail.task.status, "running", "Expected active issue detail to retain the active task status");
    assert.equal(activeIssueDetail.task.async, true, "Expected active issue detail to identify async gateway tasks");
    assert.equal(activeIssueDetail.executionRun?.runId, runningExecutionRun.runId, "Expected active issue detail to retain the execution run id");
    assert.equal(activeIssueDetail.executionRun?.status, "running", "Expected active issue detail to retain the running execution status");
    assert(
      activeIssueDetail.executionRun?.health === "stale" || activeIssueDetail.executionRun?.health === "healthy",
      "Expected active issue detail to expose a live-derived run health"
    );
    assert.equal(activeIssueDetail.executionRun?.eventSource, "live", "Expected active issue detail to expose live-backed event sources");
    assert(activeIssueDetail.audit?.lastAuditRunId, "Expected active issue detail to expose the latest audit run id");
    assert(activeIssueDetail.audit?.lastDetectedByRunId, "Expected active issue detail to expose detection audit provenance");
    assert(activeIssueDetail.audit?.firstDetected?.runId, "Expected active issue detail to expose first-detected audit snapshots");
    assert(activeIssueDetail.audit?.lastDetected?.runId, "Expected active issue detail to expose last-detected audit snapshots");
    assert.equal(activeIssueDetail.audit?.lastAudit?.runId, activeIssueDetail.audit?.lastAuditRunId, "Expected active issue detail to align latest audit snapshots with top-level provenance");
    assert((activeIssueDetail.audit?.trail.length ?? 0) >= 1, "Expected active issue detail to expose compact audit trail entries");
    assert((activeIssueDetail.audit?.trailDroppedCount ?? 0) >= 0, "Expected active issue detail to expose compact audit trail drop counts");
    assert(activeIssueDetail.audit?.trail.some((entry) => entry.runId === activeIssueDetail.audit?.lastAuditRunId), "Expected active issue detail compact audit trail to include the latest audit run");
    assert((activeIssueDetail.audit?.trailSummary?.totalEntries ?? 0) >= (activeIssueDetail.audit?.trail.length ?? 0), "Expected active issue detail trail summaries to cover at least the visible compact trail");
    assert((activeIssueDetail.audit?.rollupSummary?.totalEntries ?? 0) >= 1, "Expected active issue detail to expose compact audit trail rollup summaries once the visible window overflows");
    assert((activeIssueDetail.audit?.rollupHistorySummary?.totalEntries ?? 0) >= 1, "Expected active issue detail to expose compacted rollup history once visible rollup retention is exceeded");
    assert((activeIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries ?? 0) >= 1, "Expected active issue detail to expose further-compacted rollup history summaries once history segments overflow");
    assert.equal(activeIssueDetail.audit?.coldHistory?.summary?.totalEntries, activeIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries, "Expected active issue detail cold-history summaries to align with compacted history totals");
    assert.equal(activeIssueDetail.audit?.coldHistory?.artifact?.segmentCount, activeIssueDetail.audit?.coldHistory?.summary?.totalRollups, "Expected active issue detail cold-history archive metadata to expose archived segment counts");
    assert.equal(activeIssueDetail.audit?.coldHistory?.artifact?.totalEntries, activeIssueDetail.audit?.coldHistory?.summary?.totalEntries, "Expected active issue detail cold-history archive metadata to expose archived entry totals");
    assert.equal(activeIssueDetail.audit?.coldHistory?.retention.visibleRollupLimit, 1, "Expected active issue detail cold-history retention to expose the visible rollup limit");
    assert.equal(activeIssueDetail.audit?.coldHistory?.artifact?.visibleRollupLimit, 1, "Expected active issue detail cold-history archive metadata to retain the visible rollup limit");
    assert.equal(activeIssueDetail.audit?.coldHistory?.artifact?.visibleHistoryLimit, 2, "Expected active issue detail cold-history archive metadata to retain the visible history limit");
    assert((activeIssueDetail.audit?.coldHistory?.retention.archivedSegments ?? 0) >= 1, "Expected active issue detail cold-history retention to expose archived segment counts");
    assert.equal(activeIssueDetail.audit?.coldHistory?.retention.totalEntries, activeIssueDetail.audit?.rollupSummary?.totalEntries, "Expected active issue detail cold-history retention totals to align with total rollup entries");
    assert.equal(
      activeIssueDetail.audit?.coldHistory?.retention.totalSegments,
      (activeIssueDetail.audit?.coldHistory?.retention.visibleRollupSegments ?? 0)
        + (activeIssueDetail.audit?.coldHistory?.retention.retainedHistorySegments ?? 0)
        + (activeIssueDetail.audit?.coldHistory?.retention.archivedSegments ?? 0),
      "Expected active issue detail cold-history retention totals to equal visible+history+archived segments"
    );
    assert.equal(activeIssueDetail.audit?.rollupLimit, 1, "Expected active issue detail to expose the configured visible rollup retention window");
    assert.equal(activeIssueDetail.audit?.rollupHistoryLimit, 2, "Expected active issue detail to expose the configured rollup-history retention window");
    assert.equal(activeIssueDetail.audit?.trailSummary?.lastRunId, activeIssueDetail.audit?.lastAuditRunId, "Expected active issue detail trail summaries to end at the latest audit run");
    assert.equal(activeIssueDetail.audit?.rollupSummary?.totalEntries, activeIssueDetail.audit?.trailSummary?.droppedEntries, "Expected active issue detail rollup summaries to account for every dropped compact trail entry");
    assert(activeIssueDetail.audit?.lastAuditTrigger, "Expected active issue detail to expose the latest audit trigger");
    assert(activeIssueDetail.audit?.lastAuditScope, "Expected active issue detail to expose the latest audit scope");
    assert.equal(activeIssueDetail.audit?.links.lastAuditRun, `/api/v1/admin/issue-audit/runs/${encodeURIComponent(activeIssueDetail.audit!.lastAuditRunId!)}`, "Expected active issue detail to expose a last-audit run link");
    assert.equal(activeIssueDetail.audit?.links.lastAuditArtifact, `/api/v1/artifacts/${encodeURIComponent(buildGatewayIssueAuditRunArtifactId(activeIssueDetail.audit!.lastAuditRunId!))}`, "Expected active issue detail to expose a last-audit artifact link");
    assert.equal(activeIssueDetail.audit?.links.lastDetectedByRun, `/api/v1/admin/issue-audit/runs/${encodeURIComponent(activeIssueDetail.audit!.lastDetectedByRunId!)}`, "Expected active issue detail to expose a last-detected audit run link");
    if (activeIssueDetail.audit?.firstDetected?.artifactRetentionState === "pruned") {
      assert.equal(activeIssueDetail.audit.firstDetected.links.run, undefined, "Expected pruned first-detected audit snapshots to drop run links");
      assert.equal(activeIssueDetail.audit.firstDetected.links.artifact, undefined, "Expected pruned first-detected audit snapshots to drop artifact links");
    } else {
      assert(activeIssueDetail.audit?.firstDetected?.links.run, "Expected retained/archived first-detected audit snapshots to expose run links");
    }
    const linkedAuditRunResponse = await fetchJson(activeIssueDetail.audit!.links.lastAuditRun!);
    const linkedAuditRun = linkedAuditRunResponse.body as {
      run: { runId: string };
      summary: { total: number };
      codes: Array<{ code: string }>;
    };
    assert.equal(linkedAuditRunResponse.status, 200, "Expected active issue detail audit links to resolve");
    assert.equal(linkedAuditRun.run.runId, activeIssueDetail.audit!.lastAuditRunId, "Expected active issue detail audit links to retain the referenced run id");
    assert((linkedAuditRun.summary.total ?? 0) >= 1, "Expected linked issue-audit runs to retain issue evidence");
    assert(linkedAuditRun.codes.some((code) => code.code === "execution_run_active_stale"), "Expected linked issue-audit runs to expose the stale issue code");
    assert(
      activeIssueDetail.evidence.taskEventLog.recentEvents.some((event) => event.type === "task.issue_triaged"),
      "Expected active issue detail to expose recent triage events in task-event evidence"
    );
    assert(
      activeIssueDetail.evidence.timeline.recentEvents.some((event) => event.eventType === "issue_triaged"),
      "Expected active issue detail to expose recent triage entries in timeline evidence"
    );
    assert(activeIssueDetail.evidence.artifacts.executionScoped >= 1, "Expected active issue detail to expose execution-scoped artifact counts");
    assert(
      activeIssueDetail.actions.some((action) => action.id === "task.cancel" && action.enabled),
      "Expected active issue detail to surface a live cancellation action"
    );
    assert(
      activeIssueDetail.actions.some((action) => action.id === "task.retry" && !action.enabled),
      "Expected active issue detail to keep retry disabled for running tasks"
    );
    assert.equal(activeIssueDetail.links.issue, `/api/admin/issues/${encodeURIComponent(runningIssueId!)}`, "Expected active issue detail to expose a stable self link");
    assert.equal(activeIssueDetail.links.auditTrail, `/api/admin/issues/${encodeURIComponent(runningIssueId!)}/audit-trail`, "Expected active issue detail to expose an audit-trail link");
    assert.equal(activeIssueDetail.links.auditTrailRollups, `/api/admin/issues/${encodeURIComponent(runningIssueId!)}/audit-trail/rollups`, "Expected active issue detail to expose an audit-trail rollup link");
    assert.equal(activeIssueDetail.links.auditTrailRollupHistory, `/api/admin/issues/${encodeURIComponent(runningIssueId!)}/audit-trail/rollups/history`, "Expected active issue detail to expose an audit-trail rollup-history link");
    assert.equal(activeIssueDetail.links.auditTrailRollupColdHistory, `/api/admin/issues/${encodeURIComponent(runningIssueId!)}/audit-trail/rollups/cold-history`, "Expected active issue detail to expose an audit-trail cold-history link");
    assert.equal(activeIssueDetail.audit?.coldHistory?.links.query, activeIssueDetail.links.auditTrailRollupColdHistory, "Expected active issue detail cold-history links to reuse the cold-history query link");
    assert.equal(activeIssueDetail.audit?.coldHistory?.links.artifact, activeIssueDetail.links.auditTrailRollupColdHistoryArtifact, "Expected active issue detail cold-history links to reuse the cold-history artifact link");
    assert.equal(activeIssueDetail.links.triage, `/api/admin/issues/${encodeURIComponent(runningIssueId!)}/triage`, "Expected active issue detail to expose a stable triage link");
    assert.equal(activeIssueDetail.links.task, `/api/tasks/${asyncExecution.task.id}`, "Expected active issue detail to expose a task link");
    assert(activeIssueDetail.evidence.dossierArtifact?.artifactId, "Expected active issue detail to expose a dossier artifact id");
    assert.equal(activeIssueDetail.links.dossierArtifact, `/api/v1/artifacts/${encodeURIComponent(activeIssueDetail.evidence.dossierArtifact!.artifactId)}`, "Expected active issue detail to expose a direct dossier artifact link");
    assert.equal(activeIssueDetail.links.executionRun, `/api/execution-runs/${runningExecutionRun.runId}`, "Expected active issue detail to expose an execution-run link");
    const activeDossierArtifactResponse = await fetchJson(activeIssueDetail.links.dossierArtifact!);
    const activeDossierArtifact = activeDossierArtifactResponse.body as {
      artifact: {
        id: string;
        kind: string;
        metadata?: {
          gatewayIssueDossier?: boolean;
          issueId?: string;
          currentlyDetected?: boolean;
          coldHistoryArtifactId?: string;
          coldHistorySegmentCount?: number;
          coldHistoryEntryCount?: number;
        };
        content?: string;
      };
    };
    assert.equal(activeDossierArtifactResponse.status, 200, "Expected dossier artifact detail requests to succeed");
    assert.equal(activeDossierArtifact.artifact.id, activeIssueDetail.evidence.dossierArtifact!.artifactId, "Expected dossier artifact detail requests to return the referenced artifact");
    assert.equal(activeDossierArtifact.artifact.kind, "structured_output", "Expected dossier artifacts to use kind=structured_output");
    assert.equal(activeDossierArtifact.artifact.metadata?.gatewayIssueDossier, true, "Expected dossier artifacts to be explicitly marked");
    assert.equal(activeDossierArtifact.artifact.metadata?.issueId, runningIssueId, "Expected dossier artifacts to retain the issue id");
    assert.equal(activeDossierArtifact.artifact.metadata?.currentlyDetected, true, "Expected active dossier artifacts to retain current-detection state");
    assert.equal(activeDossierArtifact.artifact.metadata?.coldHistoryArtifactId, activeIssueDetail.audit?.coldHistory?.artifact?.artifactId, "Expected active dossier artifacts to retain the cold-history artifact id");
    assert.equal(activeDossierArtifact.artifact.metadata?.coldHistorySegmentCount, activeIssueDetail.audit?.coldHistory?.summary?.totalRollups, "Expected active dossier artifacts to retain archived cold-history segment counts");
    assert.equal(activeDossierArtifact.artifact.metadata?.coldHistoryEntryCount, activeIssueDetail.audit?.coldHistory?.summary?.totalEntries, "Expected active dossier artifacts to retain archived cold-history entry counts");
    assert(activeDossierArtifact.artifact.content?.includes(runningIssueId!), "Expected dossier artifact payloads to include the issue id");
    assert(activeDossierArtifact.artifact.content?.includes(`\"lastAuditRunId\": \"${activeIssueDetail.audit?.lastAuditRunId}\"`), "Expected dossier artifact payloads to retain issue-audit provenance");
    assert(activeDossierArtifact.artifact.content?.includes(activeIssueDetail.links.auditTrailRollupColdHistoryArtifact!), "Expected dossier artifact payloads to retain the cold-history artifact link");
    const activeIssueTrailResponse = await fetchJson(activeIssueDetail.links.auditTrail!);
    const activeIssueTrail = activeIssueTrailResponse.body as {
      issue: { id: string; code: string; currentlyDetected: boolean; triageStatus: string };
      page: { returned: number; total: number; nextCursor?: string };
      items: Array<{ runId: string; event: string }>;
      summary?: { totalEntries: number; lastRunId: string };
      rollups?: { totalRollups: number; totalEntries: number };
      links: { issue: string; auditTrail?: string; auditTrailRollups?: string };
    };
    assert.equal(activeIssueTrailResponse.status, 200, "Expected active issue audit-trail requests to succeed");
    assert.equal(activeIssueTrail.issue.id, runningIssueId, "Expected active issue audit-trail responses to retain the issue id");
    assert.equal(activeIssueTrail.issue.currentlyDetected, true, "Expected active issue audit-trail responses to retain current-detection state");
    assert((activeIssueTrail.page.returned ?? 0) >= 1, "Expected active issue audit-trail responses to return compact trail entries");
    assert((activeIssueTrail.summary?.totalEntries ?? 0) >= (activeIssueTrail.items.length ?? 0), "Expected active issue audit-trail summaries to cover at least the visible entries");
    assert((activeIssueTrail.rollups?.totalEntries ?? 0) >= 1, "Expected active issue audit-trail responses to advertise compacted history rollups");
    assert.equal(activeIssueTrail.links.auditTrailRollups, activeIssueDetail.links.auditTrailRollups, "Expected active issue audit-trail responses to expose the rollup link");
    assert(activeIssueTrail.items.some((entry) => entry.runId === activeIssueDetail.audit?.lastAuditRunId), "Expected active issue audit-trail responses to include the latest audit run");
    const activeIssueTrailRollupsResponse = await fetchJson(activeIssueDetail.links.auditTrailRollups!);
    const activeIssueTrailRollups = activeIssueTrailRollupsResponse.body as {
      issue: { id: string; currentlyDetected: boolean };
      page: { returned: number; total: number; nextCursor?: string };
      items: Array<{ totalEntries: number; firstRunId: string; lastRunId: string; links: { firstRun?: string; lastRun?: string } }>;
      summary?: { totalRollups: number; totalEntries: number; lastRunId: string };
      historySummary?: { totalRollups: number; totalEntries: number; lastRunId: string };
      compactedSummary?: { totalRollups: number; totalEntries: number; lastRunId: string };
      trailSummary?: { droppedEntries: number; lastRunId: string };
      links: { auditTrailRollups?: string };
    };
    assert.equal(activeIssueTrailRollupsResponse.status, 200, "Expected active issue audit-trail rollup requests to succeed");
    assert.equal(activeIssueTrailRollups.issue.id, runningIssueId, "Expected active issue audit-trail rollup responses to retain the issue id");
    assert.equal(activeIssueTrailRollups.issue.currentlyDetected, true, "Expected active issue audit-trail rollup responses to retain current-detection state");
    assert((activeIssueTrailRollups.page.returned ?? 0) >= 1, "Expected active issue audit-trail rollup responses to return compacted history buckets");
    assert.equal(activeIssueTrailRollups.page.total, 1, "Expected active issue audit-trail rollup responses to retain only the configured visible rollup bucket window");
    assert((activeIssueTrailRollups.summary?.totalEntries ?? 0) >= (activeIssueTrailRollups.items[0]?.totalEntries ?? 0), "Expected active issue audit-trail rollup summaries to cover returned buckets");
    assert.equal(activeIssueTrailRollups.trailSummary?.droppedEntries, activeIssueTrailRollups.summary?.totalEntries, "Expected active issue audit-trail rollup summaries to mirror dropped trail counts");
    assert(activeIssueTrailRollups.summary?.lastRunId, "Expected active issue audit-trail rollup summaries to expose the last compacted run id");
    assert((activeIssueTrailRollups.historySummary?.totalEntries ?? 0) >= 1, "Expected active issue audit-trail rollup responses to expose further-compacted rollup history");
    assert((activeIssueTrailRollups.compactedSummary?.totalEntries ?? 0) >= 1, "Expected active issue audit-trail rollup responses to expose aggregate history beyond retained history segments");
    assert.equal(activeIssueTrailRollups.links.auditTrailRollups, activeIssueDetail.links.auditTrailRollups, "Expected active issue audit-trail rollup responses to retain their self link");
    const activeIssueTrailRollupHistoryResponse = await fetchJson(activeIssueDetail.links.auditTrailRollupHistory!);
    const activeIssueTrailRollupHistory = activeIssueTrailRollupHistoryResponse.body as {
      issue: { id: string; currentlyDetected: boolean };
      page: { returned: number; total: number; nextCursor?: string };
      items: Array<{ totalEntries: number; firstRunId: string; lastRunId: string }>;
      summary?: { totalEntries: number };
      compactedSummary?: { totalEntries: number };
      rollupSummary?: { totalEntries: number };
      trailSummary?: { droppedEntries: number };
    };
    assert.equal(activeIssueTrailRollupHistoryResponse.status, 200, "Expected active issue audit-trail rollup-history requests to succeed");
    assert.equal(activeIssueTrailRollupHistory.issue.id, runningIssueId, "Expected active issue audit-trail rollup-history responses to retain the issue id");
    assert.equal(activeIssueTrailRollupHistory.page.total, 2, "Expected active issue audit-trail rollup-history responses to retain the configured visible history segment window");
    assert((activeIssueTrailRollupHistory.summary?.totalEntries ?? 0) >= (activeIssueTrailRollupHistory.items[0]?.totalEntries ?? 0), "Expected active issue audit-trail rollup-history responses to expose retained history summaries");
    assert((activeIssueTrailRollupHistory.compactedSummary?.totalEntries ?? 0) >= 1, "Expected active issue audit-trail rollup-history responses to expose further-compacted history");
    assert.equal(activeIssueTrailRollupHistory.rollupSummary?.totalEntries, activeIssueTrailRollups.summary?.totalEntries, "Expected active issue audit-trail rollup-history responses to align with total rollup counts");
    const activeIssueTrailRollupColdHistoryResponse = await fetchJson(activeIssueDetail.links.auditTrailRollupColdHistory!);
    const activeIssueTrailRollupColdHistory = activeIssueTrailRollupColdHistoryResponse.body as {
      issue: { id: string; currentlyDetected: boolean };
      page: { returned: number; total: number; offset?: number; nextCursor?: string; previousCursor?: string };
      items: Array<{ totalEntries: number; firstRunId: string; lastRunId: string }>;
      summary?: { totalEntries: number };
      rollupSummary?: { totalEntries: number };
      rollupHistorySummary?: { totalEntries: number };
      archive?: {
        summary?: { totalRollups: number; totalEntries: number };
        retention: { archivedSegments: number; totalEntries: number; totalSegments: number };
        artifact?: { artifactId: string; generatedAt?: string; segmentCount: number; totalEntries: number };
        links: { query: string; artifact?: string };
      };
      artifact?: { artifactId: string; generatedAt?: string; segmentCount: number; totalEntries: number };
      links: { auditTrailRollupColdHistoryArtifact?: string };
    };
    assert.equal(activeIssueTrailRollupColdHistoryResponse.status, 200, "Expected active issue audit-trail cold-history requests to succeed");
    assert.equal(activeIssueTrailRollupColdHistory.issue.id, runningIssueId, "Expected active issue audit-trail cold-history responses to retain the issue id");
    assert((activeIssueTrailRollupColdHistory.page.returned ?? 0) >= 1, "Expected active issue audit-trail cold-history requests to return archived cold-history buckets");
    assert.equal(activeIssueTrailRollupColdHistory.page.offset, 0, "Expected active issue audit-trail cold-history requests to expose a page offset");
    assert.equal(activeIssueTrailRollupColdHistory.page.previousCursor, undefined, "Expected the first active issue audit-trail cold-history page to omit previousCursor");
    assert.equal(activeIssueTrailRollupColdHistory.summary?.totalEntries, activeIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries, "Expected active issue audit-trail cold-history summaries to align with compacted history totals");
    assert.equal(activeIssueTrailRollupColdHistory.rollupHistorySummary?.totalEntries, activeIssueDetail.audit?.rollupHistorySummary?.totalEntries, "Expected active issue audit-trail cold-history responses to expose retained history totals for context");
    assert(activeIssueTrailRollupColdHistory.artifact?.artifactId, "Expected active issue audit-trail cold-history responses to expose a persisted archive artifact id");
    assert.equal(activeIssueTrailRollupColdHistory.archive?.summary?.totalEntries, activeIssueTrailRollupColdHistory.summary?.totalEntries, "Expected active issue audit-trail cold-history archive views to reuse the top-level summary");
    assert.equal(activeIssueTrailRollupColdHistory.archive?.retention.totalEntries, activeIssueDetail.audit?.rollupSummary?.totalEntries, "Expected active issue audit-trail cold-history archive views to expose full retention totals");
    assert.equal(activeIssueTrailRollupColdHistory.archive?.artifact?.artifactId, activeIssueTrailRollupColdHistory.artifact?.artifactId, "Expected active issue audit-trail cold-history archive views to reuse the artifact metadata");
    assert.equal(activeIssueTrailRollupColdHistory.archive?.links.query, activeIssueDetail.links.auditTrailRollupColdHistory, "Expected active issue audit-trail cold-history archive views to expose the query link");
    assert.equal(activeIssueTrailRollupColdHistory.archive?.links.artifact, activeIssueDetail.links.auditTrailRollupColdHistoryArtifact, "Expected active issue audit-trail cold-history archive views to expose the artifact link");
    assert.equal(activeIssueTrailRollupColdHistory.links.auditTrailRollupColdHistoryArtifact, activeIssueDetail.links.auditTrailRollupColdHistoryArtifact, "Expected active issue audit-trail cold-history responses to expose the cold-history artifact link");
    const activeColdHistoryArtifactResponse = await fetchJson(activeIssueDetail.links.auditTrailRollupColdHistoryArtifact!);
    const activeColdHistoryArtifact = activeColdHistoryArtifactResponse.body as {
      artifact: {
        id: string;
        metadata?: {
          gatewayIssueAuditColdHistory?: boolean;
          generatedAt?: string;
          segmentCount?: number;
          totalEntries?: number;
          visibleRollupLimit?: number;
          visibleHistoryLimit?: number;
        };
        content?: string;
      };
    };
    assert.equal(activeColdHistoryArtifactResponse.status, 200, "Expected active issue cold-history artifact detail requests to succeed");
    assert.equal(activeColdHistoryArtifact.artifact.id, activeIssueTrailRollupColdHistory.artifact?.artifactId, "Expected active issue cold-history artifact detail requests to return the referenced artifact");
    assert.equal(activeColdHistoryArtifact.artifact.metadata?.gatewayIssueAuditColdHistory, true, "Expected active issue cold-history artifacts to be explicitly marked");
    assert((activeColdHistoryArtifact.artifact.metadata?.segmentCount ?? 0) >= (activeIssueDetail.audit?.coldHistory?.summary?.totalRollups ?? 0), "Expected active issue cold-history artifacts to retain at least the archived segment counts exposed by issue detail");
    assert((activeColdHistoryArtifact.artifact.metadata?.totalEntries ?? 0) >= (activeIssueDetail.audit?.coldHistory?.summary?.totalEntries ?? 0), "Expected active issue cold-history artifacts to retain at least the archived entry counts exposed by issue detail");
    assert.equal(activeColdHistoryArtifact.artifact.metadata?.visibleRollupLimit, 1, "Expected active issue cold-history artifacts to retain the visible rollup limit");
    assert.equal(activeColdHistoryArtifact.artifact.metadata?.visibleHistoryLimit, 2, "Expected active issue cold-history artifacts to retain the visible history limit");
    assert(activeColdHistoryArtifact.artifact.content?.includes(`\"issueId\": \"${runningIssueId}\"`), "Expected active issue cold-history artifact payloads to retain the issue id");
    const activeIssueTrailRollupsV1Response = await fetchJson(`/api/v1/admin/issues/${encodeURIComponent(runningIssueId!)}/audit-trail/rollups?limit=1`);
    const activeIssueTrailRollupsV1 = activeIssueTrailRollupsV1Response.body as {
      page: { returned: number; total: number; nextCursor?: string };
      items: Array<{ totalEntries: number }>;
      summary?: { totalEntries: number };
    };
    assert.equal(activeIssueTrailRollupsV1Response.status, 200, "Expected v1 active issue audit-trail rollup requests to succeed");
    assert.equal(activeIssueTrailRollupsV1.page.returned, 1, "Expected v1 active issue audit-trail rollup requests to honor limit");
    assert((activeIssueTrailRollupsV1.summary?.totalEntries ?? 0) >= (activeIssueTrailRollupsV1.items[0]?.totalEntries ?? 0), "Expected v1 active issue audit-trail rollup requests to expose rollup summaries");
    const activeIssueTrailV1Response = await fetchJson(`/api/v1/admin/issues/${encodeURIComponent(runningIssueId!)}/audit-trail?limit=1`);
    const activeIssueTrailV1 = activeIssueTrailV1Response.body as {
      page: { returned: number; total: number; nextCursor?: string };
      items: Array<{ runId: string }>;
      summary?: { totalEntries: number };
    };
    assert.equal(activeIssueTrailV1Response.status, 200, "Expected v1 active issue audit-trail requests to succeed");
    assert.equal(activeIssueTrailV1.page.returned, 1, "Expected v1 active issue audit-trail requests to honor limit");
    assert((activeIssueTrailV1.summary?.totalEntries ?? 0) >= 1, "Expected v1 active issue audit-trail requests to expose trail summaries");
    const activeIssueDetailV1Response = await fetchJson(`/api/v1/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    const activeIssueDetailV1 = activeIssueDetailV1Response.body as {
      currentlyDetected: boolean;
      issue: { id: string; triage: { status: string } };
      history: Array<{ status: string }>;
      audit?: { lastAuditRunId?: string; lastDetectedByRunId?: string };
    };
    assert.equal(activeIssueDetailV1Response.status, 200, "Expected v1 issue detail requests to succeed while the issue is active");
    assert.equal(activeIssueDetailV1.currentlyDetected, true, "Expected v1 issue detail to report current detection");
    assert.equal(activeIssueDetailV1.issue.id, runningIssueId, "Expected v1 issue detail to retain the issue id");
    assert.equal(activeIssueDetailV1.issue.triage.status, "resolved", "Expected v1 issue detail to expose resolved triage");
    assert(activeIssueDetailV1.history.length >= 3, "Expected v1 issue detail to expose triage history");
    assert(typeof activeIssueDetailV1.audit?.lastAuditRunId === "string" && activeIssueDetailV1.audit.lastAuditRunId.length > 0, "Expected v1 issue detail to expose issue-audit provenance");
    assert(typeof activeIssueDetailV1.audit?.lastDetectedByRunId === "string" && activeIssueDetailV1.audit.lastDetectedByRunId.length > 0, "Expected v1 issue detail to expose last-detected audit provenance");
    const triagedTaskTimelineResponse = await fetchJson(`/api/tasks/${asyncExecution.task.id}/timeline`);
    const triagedTaskTimeline = triagedTaskTimelineResponse.body as Array<{ eventType: string }>;
    assert(
      triagedTaskTimeline.some((event) => event.eventType === "issue_triaged"),
      "Expected task timelines to record issue triage actions"
    );
    const triagedTaskDebugResponse = await fetchJson(`/api/tasks/${asyncExecution.task.id}/debug`);
    const triagedTaskDebug = triagedTaskDebugResponse.body as {
      anomalies: Array<{ id: string; code: string; triage: { status: string; actorPrincipalId?: string } }>;
    };
    assert(
      triagedTaskDebug.anomalies.some((issue) =>
        issue.id === runningIssueId
        && issue.code === "execution_run_active_stale"
        && issue.triage.status === "resolved"
        && issue.triage.actorPrincipalId === expectedTriageActorId
      ),
      "Expected task-debug snapshots to expose triaged execution anomalies"
    );
    const staleFilteredRunListResponse = await fetchJson(`/api/execution-runs?taskId=${asyncExecution.task.id}&activeOnly=true&health=stale&eventSource=live`);
    const staleFilteredRunList = staleFilteredRunListResponse.body as {
      summary: { total: number; staleActive: number };
      runs: Array<{ runId: string; health: string; eventSource: string }>;
    };
    assert.equal(staleFilteredRunList.summary.total, 1, "Expected stale/live/active execution-run filters to retain the running execution run");
    assert.equal(staleFilteredRunList.summary.staleActive, 1, "Expected stale/live/active execution-run filters to preserve stale-active summary counts");
    assert.equal(staleFilteredRunList.runs[0]?.runId, runningExecutionRun.runId, "Expected stale/live/active execution-run filters to expose the running execution run");
    assert.equal(staleFilteredRunList.runs[0]?.health, "stale", "Expected stale/live/active execution-run filters to expose stale health");
    assert.equal(staleFilteredRunList.runs[0]?.eventSource, "live", "Expected stale/live/active execution-run filters to expose live-backed runs");
    const completedExecutionTask = await pollTask(
      asyncExecution.task.id,
      (task) => task.status === "completed",
      "async execution task completion"
    );
    assert.equal(completedExecutionTask.result?.status, "success", "Expected async execution task to complete successfully");
    assert.equal(completedExecutionTask.taskType, asyncExecution.task.taskType, "Expected completed async execution task to retain queued taskType");
    assert.equal(completedExecutionTask.routing?.taskType, completedExecutionTask.taskType, "Expected completed async execution routing to agree with taskType");
    assert.deepEqual(completedExecutionTask.routing, asyncExecutionQueuedRouting, "Expected completed async execution task to retain queued routing");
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
      "issue auditor to archive the resolved stale execution issue"
    );
    assert((historicalIssueAudit.historicalCount ?? 0) >= 1, "Expected issue-auditor telemetry to retain archived stale issue counts after completion");
    const storedIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    const storedIssueDetail = storedIssueDetailResponse.body as {
      currentlyDetected: boolean;
      issue: { id: string; triage: { status: string } };
      history: Array<{ type: string; status: string }>;
      task: { status: string };
      executionRun?: { runId: string; status: string; eventSource?: string };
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
            reconcile?: { reconcileId: string; mode: string; links: { self: string; artifact: string } };
            repair?: { count: number; applyCount: number; dryRunCount: number; lastReason?: string; lastReconcileId: string; lastReconcileArtifactId?: string };
          };
          links: { query: string; artifact?: string };
        };
        repair?: {
          count: number;
          applyCount: number;
          dryRunCount: number;
          lastReason?: string;
          lastReconcileId: string;
          lastReconcileArtifactId?: string;
          links: { reconcile: string; reconcileArtifact?: string; reconciles: string; reconcileMutations: string };
        };
        trailDroppedCount?: number;
      };
      evidence: { dossierArtifact?: { artifactId: string } };
      links: { auditTrail?: string; auditTrailRollups?: string; auditTrailRollupHistory?: string; auditTrailRollupColdHistory?: string; auditTrailRollupColdHistoryArtifact?: string; dossierArtifact?: string };
      actions: Array<{ id: string; enabled: boolean }>;
    };
    assert.equal(storedIssueDetailResponse.status, 200, "Expected issue detail requests to survive after the live issue clears");
    assert.equal(storedIssueDetail.currentlyDetected, false, "Expected stored issue detail to report historical issues after completion");
    assert.equal(storedIssueDetail.issue.id, runningIssueId, "Expected stored issue detail to retain the issue id");
    assert.equal(storedIssueDetail.issue.triage.status, "resolved", "Expected stored issue detail to retain resolved triage state");
    assert(activeIssueDetail.history.length === storedIssueDetail.history.length, "Expected stored issue detail to preserve triage history entries");
    assert.equal(storedIssueDetail.task.status, "completed", "Expected stored issue detail to retain the terminal task status");
    assert.equal(storedIssueDetail.executionRun?.runId, runningExecutionRun.runId, "Expected stored issue detail to retain the execution run id");
    assert.equal(storedIssueDetail.executionRun?.status, "completed", "Expected stored issue detail to expose the terminal execution status");
    assert.equal(storedIssueDetail.executionRun?.eventSource, "result", "Expected stored issue detail to expose result-backed terminal events");
    assert(storedIssueDetail.audit?.lastDetectedByRunId, "Expected stored issue detail to preserve last-detected audit provenance");
    assert(storedIssueDetail.audit?.lastArchivedByRunId, "Expected stored issue detail to preserve archive audit provenance");
    assert.equal(storedIssueDetail.audit?.lastAuditRunId, storedIssueDetail.audit?.lastArchivedByRunId, "Expected stored issue detail to treat the archiving audit as the latest audit");
    assert(storedIssueDetail.audit?.firstDetected?.runId, "Expected stored issue detail to preserve first-detected audit snapshots");
    assert(storedIssueDetail.audit?.lastArchived?.runId, "Expected stored issue detail to preserve archived audit snapshots");
    assert.equal(storedIssueDetail.audit?.lastAudit?.runId, storedIssueDetail.audit?.lastArchived?.runId, "Expected stored issue detail to align latest audit snapshots with archived provenance");
    assert((storedIssueDetail.audit?.trail.length ?? 0) >= 1, "Expected stored issue detail to preserve compact audit trail entries");
    assert(storedIssueDetail.audit?.trail.some((entry) => entry.runId === storedIssueDetail.audit?.lastAuditRunId), "Expected stored issue detail compact audit trail to include the latest audit run");
    assert((storedIssueDetail.audit?.trailSummary?.totalEntries ?? 0) >= (storedIssueDetail.audit?.trail.length ?? 0), "Expected stored issue detail trail summaries to cover at least the visible compact trail");
    assert((storedIssueDetail.audit?.rollupSummary?.totalEntries ?? 0) >= 1, "Expected stored issue detail to preserve compact audit trail rollup summaries");
    assert((storedIssueDetail.audit?.rollupHistorySummary?.totalEntries ?? 0) >= 1, "Expected stored issue detail to preserve compacted rollup history summaries");
    assert((storedIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries ?? 0) >= 1, "Expected stored issue detail to preserve further-compacted rollup history summaries");
    assert.equal(storedIssueDetail.audit?.coldHistory?.summary?.totalEntries, storedIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries, "Expected stored issue detail cold-history summaries to align with compacted history totals");
    assert.equal(storedIssueDetail.audit?.coldHistory?.artifact?.artifactId, activeIssueDetail.audit?.coldHistory?.artifact?.artifactId, "Expected stored issue detail to retain the same cold-history artifact id");
    assert.equal(storedIssueDetail.audit?.coldHistory?.links.query, storedIssueDetail.links.auditTrailRollupColdHistory, "Expected stored issue detail cold-history links to reuse the cold-history query link");
    assert.equal(storedIssueDetail.audit?.coldHistory?.links.artifact, storedIssueDetail.links.auditTrailRollupColdHistoryArtifact, "Expected stored issue detail cold-history links to reuse the cold-history artifact link");
    assert.equal(storedIssueDetail.audit?.rollupSummary?.totalEntries, storedIssueDetail.audit?.trailSummary?.droppedEntries, "Expected stored issue detail rollup summaries to mirror dropped trail counts");
    assert.equal(storedIssueDetail.audit?.trailSummary?.lastRunId, storedIssueDetail.audit?.lastAuditRunId, "Expected stored issue detail trail summaries to end at the latest audit run");
    const storedIssueTrailResponse = await fetchJson(storedIssueDetail.links.auditTrail!);
    const storedIssueTrail = storedIssueTrailResponse.body as {
      issue: { id: string; currentlyDetected: boolean; triageStatus: string };
      items: Array<{ event: string }>;
      summary?: { archivedEntries: number; totalEntries: number };
      rollups?: { totalRollups: number; totalEntries: number };
    };
    assert.equal(storedIssueTrailResponse.status, 200, "Expected stored issue audit-trail requests to survive after live issues clear");
    assert.equal(storedIssueTrail.issue.currentlyDetected, false, "Expected stored issue audit-trail requests to report historical issue state");
    assert((storedIssueTrail.summary?.totalEntries ?? 0) >= 1, "Expected stored issue audit-trail summaries to expose compact history counts");
    assert((storedIssueTrail.rollups?.totalEntries ?? 0) >= 1, "Expected stored issue audit-trail requests to expose compacted history rollups");
    const storedIssueTrailRollupsResponse = await fetchJson(storedIssueDetail.links.auditTrailRollups!);
    const storedIssueTrailRollups = storedIssueTrailRollupsResponse.body as {
      issue: { id: string; currentlyDetected: boolean };
      page: { returned: number; total: number };
      items: Array<{ totalEntries: number }>;
      summary?: { totalEntries: number };
      historySummary?: { totalEntries: number };
      compactedSummary?: { totalEntries: number };
      trailSummary?: { droppedEntries: number };
    };
    assert.equal(storedIssueTrailRollupsResponse.status, 200, "Expected stored issue audit-trail rollup requests to survive after live issues clear");
    assert.equal(storedIssueTrailRollups.issue.currentlyDetected, false, "Expected stored issue audit-trail rollup requests to report historical issue state");
    assert((storedIssueTrailRollups.page.returned ?? 0) >= 1, "Expected stored issue audit-trail rollup requests to retain compacted history buckets");
    assert.equal(storedIssueTrailRollups.page.total, 1, "Expected stored issue audit-trail rollup requests to retain only the configured visible rollup bucket window");
    assert.equal(storedIssueTrailRollups.summary?.totalEntries, storedIssueTrailRollups.trailSummary?.droppedEntries, "Expected stored issue audit-trail rollup summaries to mirror dropped trail counts");
    assert((storedIssueTrailRollups.historySummary?.totalEntries ?? 0) >= 1, "Expected stored issue audit-trail rollup requests to preserve further-compacted rollup history");
    assert((storedIssueTrailRollups.compactedSummary?.totalEntries ?? 0) >= 1, "Expected stored issue audit-trail rollup requests to expose aggregate history beyond retained history segments");
    const storedIssueTrailRollupHistoryResponse = await fetchJson(storedIssueDetail.links.auditTrailRollupHistory!);
    const storedIssueTrailRollupHistory = storedIssueTrailRollupHistoryResponse.body as {
      issue: { id: string; currentlyDetected: boolean };
      page: { returned: number; total: number };
      items: Array<{ totalEntries: number }>;
      summary?: { totalEntries: number };
      compactedSummary?: { totalEntries: number };
    };
    assert.equal(storedIssueTrailRollupHistoryResponse.status, 200, "Expected stored issue audit-trail rollup-history requests to survive after live issues clear");
    assert.equal(storedIssueTrailRollupHistory.page.total, 2, "Expected stored issue audit-trail rollup-history requests to retain the configured visible history segment window");
    assert((storedIssueTrailRollupHistory.compactedSummary?.totalEntries ?? 0) >= 1, "Expected stored issue audit-trail rollup-history requests to preserve aggregate history beyond retained history segments");
    const storedIssueTrailRollupColdHistoryResponse = await fetchJson(storedIssueDetail.links.auditTrailRollupColdHistory!);
    const storedIssueTrailRollupColdHistory = storedIssueTrailRollupColdHistoryResponse.body as {
      issue: { id: string; currentlyDetected: boolean };
      page: { returned: number; total: number };
      items: Array<{ totalEntries: number }>;
      summary?: { totalEntries: number };
      archive?: { artifact?: { artifactId: string } };
      artifact?: { artifactId: string };
    };
    assert.equal(storedIssueTrailRollupColdHistoryResponse.status, 200, "Expected stored issue audit-trail cold-history requests to survive after live issues clear");
    assert.equal(storedIssueTrailRollupColdHistory.summary?.totalEntries, storedIssueDetail.audit?.rollupHistoryCompactedSummary?.totalEntries, "Expected stored issue audit-trail cold-history responses to align with compacted history totals");
    assert((storedIssueTrailRollupColdHistory.page.returned ?? 0) >= 1, "Expected stored issue audit-trail cold-history requests to preserve archived cold-history buckets");
    assert.equal(storedIssueTrailRollupColdHistory.artifact?.artifactId, activeIssueTrailRollupColdHistory.artifact?.artifactId, "Expected stored issue audit-trail cold-history responses to retain the same archive artifact id");
    assert.equal(storedIssueTrailRollupColdHistory.archive?.artifact?.artifactId, storedIssueTrailRollupColdHistory.artifact?.artifactId, "Expected stored issue audit-trail cold-history archive views to retain the same archive artifact id");
    if (storedIssueDetail.audit?.firstDetected?.artifactRetentionState === "pruned") {
      assert.equal(storedIssueDetail.audit.firstDetected.links.run, undefined, "Expected pruned stored first-detected audit snapshots to drop run links");
      assert.equal(storedIssueDetail.audit.firstDetected.links.artifact, undefined, "Expected pruned stored first-detected audit snapshots to drop artifact links");
    }
    assert.equal(storedIssueDetail.evidence.dossierArtifact?.artifactId, activeIssueDetail.evidence.dossierArtifact?.artifactId, "Expected stored issue detail to retain the same dossier artifact id");
    assert(
      storedIssueDetail.actions.some((action) => action.id === "task.retry" && action.enabled),
      "Expected stored issue detail to surface retry as an enabled remediation"
    );
    const storedDossierArtifactResponse = await fetchJson(storedIssueDetail.links.dossierArtifact!);
    const storedDossierArtifact = storedDossierArtifactResponse.body as {
      artifact: {
        id: string;
        metadata?: {
          currentlyDetected?: boolean;
          coldHistoryArtifactId?: string;
          coldHistoryReconcileId?: string;
          coldHistoryReconcileArtifactId?: string;
          coldHistoryRepairCount?: number;
          coldHistoryLastReconcileReason?: string;
        };
        content?: string;
      };
    };
    assert.equal(storedDossierArtifactResponse.status, 200, "Expected stored dossier artifact detail requests to succeed");
    assert.equal(storedDossierArtifact.artifact.id, storedIssueDetail.evidence.dossierArtifact!.artifactId, "Expected stored dossier artifact detail requests to return the referenced artifact");
    assert.equal(storedDossierArtifact.artifact.metadata?.currentlyDetected, false, "Expected stored dossier artifacts to reflect archived issue state");
    assert.equal(storedDossierArtifact.artifact.metadata?.coldHistoryArtifactId, storedIssueDetail.audit?.coldHistory?.artifact?.artifactId, "Expected stored dossier artifacts to retain the cold-history artifact id");
    assert.equal(storedIssueDetail.audit?.repair, undefined, "Expected stored issue detail to omit issue-level repair summaries before any rebuild occurs");
    assert.equal(storedDossierArtifact.artifact.metadata?.coldHistoryReconcileId, undefined, "Expected stored dossier artifacts to omit cold-history reconcile ids before any rebuild occurs");
    assert.equal(storedDossierArtifact.artifact.metadata?.coldHistoryRepairCount, undefined, "Expected stored dossier artifacts to omit cold-history repair counts before any rebuild occurs");
    assert(storedDossierArtifact.artifact.content?.includes("\"currentlyDetected\": false"), "Expected stored dossier artifact payloads to reflect archived issue state");
    const deletedGatewayColdHistoryArtifact = await handle.env.artifactStore.delete(storedIssueDetail.audit!.coldHistory!.artifact!.artifactId);
    assert.equal(deletedGatewayColdHistoryArtifact.status, "deleted", "Expected gateway API rebuild coverage to delete the stored cold-history artifact");
    const rebuiltGatewayColdHistoryReconcileResponse = await fetchJson("/api/v1/admin/issue-audit/cold-history/reconcile", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        taskId: asyncExecution.task.id,
        dryRun: false
      })
    });
    const rebuiltGatewayColdHistoryReconcile = rebuiltGatewayColdHistoryReconcileResponse.body as {
      operation: {
        reconcileId: string;
        artifactId?: string;
        dryRun: boolean;
        links: { self: string; artifact: string };
      };
      result: { rebuiltIssueArtifacts: number };
    };
    assert.equal(rebuiltGatewayColdHistoryReconcileResponse.status, 200, "Expected v1 gateway cold-history rebuild requests to succeed");
    assert.equal(rebuiltGatewayColdHistoryReconcile.operation.dryRun, false, "Expected v1 gateway cold-history rebuild requests to run in apply mode");
    assert.equal(rebuiltGatewayColdHistoryReconcile.result.rebuiltIssueArtifacts, 1, "Expected v1 gateway cold-history rebuild requests to rebuild the missing issue artifact");
    const rebuiltStoredIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    const rebuiltStoredIssueDetail = rebuiltStoredIssueDetailResponse.body as typeof storedIssueDetail;
    assert.equal(rebuiltStoredIssueDetailResponse.status, 200, "Expected gateway stored issue detail requests to remain available after rebuild");
    assert.equal(rebuiltStoredIssueDetail.audit?.coldHistory?.artifact?.reconcile?.reconcileId, rebuiltGatewayColdHistoryReconcile.operation.reconcileId, "Expected gateway stored issue detail to expose cold-history reconcile provenance after rebuild");
    assert.equal(rebuiltStoredIssueDetail.audit?.coldHistory?.artifact?.repair?.count, 1, "Expected gateway stored issue detail to expose cold-history repair counts after rebuild");
    assert.equal(rebuiltStoredIssueDetail.audit?.coldHistory?.artifact?.repair?.applyCount, 1, "Expected gateway stored issue detail to expose cold-history apply repair counts after rebuild");
    assert.equal(rebuiltStoredIssueDetail.audit?.coldHistory?.artifact?.repair?.dryRunCount, 0, "Expected gateway stored issue detail to expose zero cold-history dry-run repair counts after rebuild");
    assert.equal(rebuiltStoredIssueDetail.audit?.coldHistory?.artifact?.repair?.lastReconcileArtifactId, rebuiltGatewayColdHistoryReconcile.operation.artifactId, "Expected gateway stored issue detail to expose cold-history reconcile artifact ids after rebuild");
    assert.equal(rebuiltStoredIssueDetail.audit?.repair?.count, 1, "Expected gateway stored issue detail to expose issue-level repair counts after rebuild");
    assert.equal(rebuiltStoredIssueDetail.audit?.repair?.applyCount, 1, "Expected gateway stored issue detail to expose issue-level apply repair counts after rebuild");
    assert.equal(rebuiltStoredIssueDetail.audit?.repair?.dryRunCount, 0, "Expected gateway stored issue detail to expose zero issue-level dry-run repair counts after rebuild");
    assert.equal(rebuiltStoredIssueDetail.audit?.repair?.lastReconcileId, rebuiltGatewayColdHistoryReconcile.operation.reconcileId, "Expected gateway stored issue detail to expose issue-level reconcile ids after rebuild");
    assert.equal(rebuiltStoredIssueDetail.audit?.repair?.lastReconcileArtifactId, rebuiltGatewayColdHistoryReconcile.operation.artifactId, "Expected gateway stored issue detail to expose issue-level reconcile artifact ids after rebuild");
    assert.equal(rebuiltStoredIssueDetail.audit?.repair?.links.reconcile, rebuiltGatewayColdHistoryReconcile.operation.links.self, "Expected gateway stored issue detail to expose issue-level reconcile detail links after rebuild");
    const rebuiltGatewayIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
    const rebuiltGatewayIssueAuditSnapshot = rebuiltGatewayIssueAuditSnapshotResponse.body as {
      summary: {
        repairSummary?: {
          issueCount: number;
          repairCount: number;
          lastIssueId?: string;
          lastReconcileId?: string;
          lastReconcileArtifactId?: string;
          links: { issues: string; lastIssue?: string; lastReconcile?: string };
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
          };
          links: { healthyIssues: string; criticalIssues: string; backfillPendingIssues: string; backfillPendingFromIssueDossierIssues: string; absentIssues: string };
        };
      };
    };
    assert.equal(rebuiltGatewayIssueAuditSnapshotResponse.status, 200, "Expected gateway issue-audit snapshot requests to remain available after rebuild");
    assert.equal(rebuiltGatewayIssueAuditSnapshot.summary.repairSummary?.issueCount, 1, "Expected gateway issue-audit snapshots to expose one repaired issue after rebuild");
    assert.equal(rebuiltGatewayIssueAuditSnapshot.summary.repairSummary?.repairCount, 1, "Expected gateway issue-audit snapshots to expose one total repair after rebuild");
    assert.equal(rebuiltGatewayIssueAuditSnapshot.summary.repairSummary?.lastIssueId, runningIssueId, "Expected gateway issue-audit snapshots to retain the repaired issue id after rebuild");
    assert.equal(rebuiltGatewayIssueAuditSnapshot.summary.repairSummary?.lastReconcileId, rebuiltGatewayColdHistoryReconcile.operation.reconcileId, "Expected gateway issue-audit snapshots to retain the latest repair reconcile id after rebuild");
    assert.equal(rebuiltGatewayIssueAuditSnapshot.summary.repairCoverage?.durableIssueCount, 1, "Expected gateway issue-audit snapshots to expose one durable repair summary after rebuild");
    assert.equal(rebuiltGatewayIssueAuditSnapshot.summary.repairCoverage?.backfillPendingIssueCount, 0, "Expected gateway issue-audit snapshots to expose zero pending repair backfills after rebuild");
    assert.equal(rebuiltGatewayIssueAuditSnapshot.summary.repairCoverage?.status, "healthy", "Expected gateway issue-audit snapshots to expose healthy repair-coverage state after rebuild");
    assert.equal(rebuiltGatewayIssueAuditSnapshot.summary.repairCoverage?.sampleLimit, 5, "Expected gateway issue-audit snapshots to expose the repair-coverage sample cap");
    const rebuiltGatewayArtifactSourceInventory = (rebuiltGatewayIssueAuditSnapshot as {
      summary?: {
        artifactSourceInventory?: {
          status?: string;
        };
      };
    }).summary?.artifactSourceInventory;
    assert.equal(rebuiltGatewayArtifactSourceInventory?.status, "healthy", "Expected gateway issue-audit snapshots to expose healthy artifact source inventory status after rebuild");
    const repairedGatewayIssuesResponse = await fetchJson("/api/admin/issues?repaired=true");
    const repairedGatewayIssues = repairedGatewayIssuesResponse.body as {
      summary: { total: number; historicalCount: number };
      issues: Array<{ id: string; currentlyDetected: boolean }>;
    };
    assert.equal(repairedGatewayIssuesResponse.status, 200, "Expected repaired gateway issue list requests to succeed");
    assert.equal(repairedGatewayIssues.summary.total, 1, "Expected repaired gateway issue list requests to expose one repaired issue");
    assert.equal(repairedGatewayIssues.summary.historicalCount, 1, "Expected repaired gateway issue list requests to expose archived repaired issue counts");
    assert.equal(repairedGatewayIssues.issues[0]?.id, runningIssueId, "Expected repaired gateway issue list requests to retain the repaired issue id");
    const deletedRebuiltGatewayColdHistoryArtifact = await handle.env.artifactStore.delete(rebuiltStoredIssueDetail.audit!.coldHistory!.artifact!.artifactId);
    assert.equal(deletedRebuiltGatewayColdHistoryArtifact.status, "deleted", "Expected gateway API post-rebuild coverage to delete rebuilt cold-history artifacts");
    const postPruneStoredIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    const postPruneStoredIssueDetail = postPruneStoredIssueDetailResponse.body as typeof storedIssueDetail;
    assert.equal(postPruneStoredIssueDetailResponse.status, 200, "Expected gateway stored issue detail requests to remain available after pruning rebuilt cold-history artifacts");
    assert.equal(postPruneStoredIssueDetail.audit?.coldHistory, undefined, "Expected gateway stored issue detail to drop cold-history archive views once rebuilt artifacts are pruned again");
    assert.equal(postPruneStoredIssueDetail.audit?.repair?.count, 1, "Expected gateway stored issue detail to retain issue-level repair counts after pruning rebuilt artifacts");
    assert.equal(postPruneStoredIssueDetail.audit?.repair?.applyCount, 1, "Expected gateway stored issue detail to retain issue-level apply repair counts after pruning rebuilt artifacts");
    assert.equal(postPruneStoredIssueDetail.audit?.repair?.dryRunCount, 0, "Expected gateway stored issue detail to retain zero issue-level dry-run repair counts after pruning rebuilt artifacts");
    assert.equal(postPruneStoredIssueDetail.audit?.repair?.lastReconcileId, rebuiltGatewayColdHistoryReconcile.operation.reconcileId, "Expected gateway stored issue detail to retain issue-level reconcile ids after pruning rebuilt artifacts");
    assert.equal(postPruneStoredIssueDetail.audit?.repair?.lastReconcileArtifactId, rebuiltGatewayColdHistoryReconcile.operation.artifactId, "Expected gateway stored issue detail to retain issue-level reconcile artifact ids after pruning rebuilt artifacts");
    await clearIssueLevelRepairSummary(asyncExecution.task.id, runningIssueId!, {
      dropReconcileDetails: true
    });
    const downgradedGatewayIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    await (handle.env.issueAuditor as unknown as {
      refreshSummaryCounts: () => Promise<void>;
    }).refreshSummaryCounts();
    const downgradedGatewayIssueDetail = downgradedGatewayIssueDetailResponse.body as typeof storedIssueDetail & {
      audit?: {
        repairCoverage?: {
          status: string;
          health: string;
          hasRepairHistory: boolean;
          sources: string[];
        };
      };
    };
    assert.equal(downgradedGatewayIssueDetailResponse.status, 200, "Expected downgraded gateway issue detail requests to remain available");
    assert.equal(downgradedGatewayIssueDetail.audit?.repair, undefined, "Expected downgraded gateway issue detail to drop issue-level repair summaries before legacy hydration");
    assert.equal(downgradedGatewayIssueDetail.audit?.repairCoverage?.status, "backfill_pending", "Expected downgraded gateway issue detail to expose pending repair backfills before legacy hydration");
    assert.equal(downgradedGatewayIssueDetail.audit?.repairCoverage?.health, "critical", "Expected downgraded gateway issue detail to classify single-source repair recovery as critical");
    assert.deepEqual(downgradedGatewayIssueDetail.audit?.repairCoverage?.sources, ["issue_dossier"], "Expected downgraded gateway issue detail to identify dossier-backed repair recovery before legacy hydration");
    const pendingGatewayIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
    const pendingGatewayIssueAuditSnapshot = pendingGatewayIssueAuditSnapshotResponse.body as typeof rebuiltGatewayIssueAuditSnapshot;
    assert.equal(pendingGatewayIssueAuditSnapshotResponse.status, 200, "Expected gateway issue-audit snapshots to remain available while repair backfill is pending");
    assert.equal(pendingGatewayIssueAuditSnapshot.summary.repairCoverage?.durableIssueCount, 0, "Expected gateway issue-audit snapshots to clear durable repair counts while repair backfill is pending");
    assert.equal(pendingGatewayIssueAuditSnapshot.summary.repairCoverage?.backfillPendingIssueCount, 1, "Expected gateway issue-audit snapshots to expose one pending repair backfill");
    assert.equal(pendingGatewayIssueAuditSnapshot.summary.repairCoverage?.status, "critical", "Expected gateway issue-audit snapshots to escalate single-source pending repair coverage to critical");
    assert.equal(pendingGatewayIssueAuditSnapshot.summary.repairCoverage?.criticalIssueCount, 1, "Expected gateway issue-audit snapshots to expose one critical pending repair issue");
    assert.equal(pendingGatewayIssueAuditSnapshot.summary.repairCoverage?.backfillPendingSamples[0]?.issueId, runningIssueId, "Expected gateway issue-audit snapshots to expose the pending repair sample issue id");
    assert.deepEqual(pendingGatewayIssueAuditSnapshot.summary.repairCoverage?.backfillPendingSamples[0]?.sources, ["issue_dossier"], "Expected gateway issue-audit snapshots to expose dossier-backed pending repair sources");
    assert.equal(pendingGatewayIssueAuditSnapshot.summary.repairCoverage?.criticalSamples[0]?.health, "critical", "Expected gateway issue-audit snapshots to expose critical health on pending repair samples");
    assert.equal(pendingGatewayIssueAuditSnapshot.summary.repairCoverage?.backfillPendingSamples[0]?.links.issue, `/api/admin/issues/${encodeURIComponent(runningIssueId!)}`, "Expected gateway issue-audit snapshots to expose pending repair sample issue links");
    assert.equal(pendingGatewayIssueAuditSnapshot.summary.repairCoverage?.links.criticalIssues, "/api/admin/issues?repairCoverageHealth=critical", "Expected gateway issue-audit snapshots to expose critical repair-coverage issue links");
    assert.equal(pendingGatewayIssueAuditSnapshot.summary.repairCoverage?.links.backfillPendingFromIssueDossierIssues, "/api/admin/issues?repairCoverage=backfill_pending&repairCoverageSource=issue_dossier", "Expected gateway issue-audit snapshots to expose source-filtered pending repair issue links");
    const pendingGatewayIssuesResponse = await fetchJson("/api/admin/issues?repairCoverageHealth=critical&repairCoverageSource=issue_dossier");
    const pendingGatewayIssues = pendingGatewayIssuesResponse.body as {
      summary: { total: number; historicalCount: number };
      issues: Array<{ id: string; currentlyDetected: boolean }>;
    };
    assert.equal(pendingGatewayIssuesResponse.status, 200, "Expected repair-coverage filtered gateway issue list requests to succeed");
    assert.equal(pendingGatewayIssues.summary.total, 1, "Expected repair-coverage filtered gateway issue list requests to expose one pending backfill issue");
    assert.equal(pendingGatewayIssues.issues[0]?.id, runningIssueId, "Expected repair-coverage filtered gateway issue list requests to retain the downgraded issue id");
    const pendingGatewayPreservationRunCount = pendingGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.runCount ?? 0;
    await handle.env.issueAuditor.stop();
    await handle.env.issueAuditor.runManual({
      reason: "preserve_critical_repair_coverage"
    });
    const preservedGatewayIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
    const preservedGatewayIssueAuditSnapshot = preservedGatewayIssueAuditSnapshotResponse.body as typeof rebuiltGatewayIssueAuditSnapshot;
    assert.equal(preservedGatewayIssueAuditSnapshotResponse.status, 200, "Expected gateway issue-audit snapshots to remain available after automatic critical repair preservation");
    assert.equal(preservedGatewayIssueAuditSnapshot.summary.repairCoverage?.status, "healthy", "Expected gateway issue-audit snapshots to restore healthy repair coverage after automatic critical preservation");
    assert.equal(preservedGatewayIssueAuditSnapshot.summary.repairCoverage?.durableIssueCount, 1, "Expected gateway issue-audit snapshots to restore durable repair coverage after automatic critical preservation");
    assert((preservedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.runCount ?? 0) >= pendingGatewayPreservationRunCount + 1, "Expected gateway issue-audit snapshots to record automatic critical repair preservation runs");
    assert.equal(preservedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.lastCriticalIssueCount, 1, "Expected gateway issue-audit snapshots to record one critical issue in the last automatic preservation run");
    assert.equal(preservedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedIssueCount, 1, "Expected gateway issue-audit snapshots to record one hydrated issue in the last automatic preservation run");
    assert.equal(preservedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedSamples[0]?.issueId, runningIssueId, "Expected gateway issue-audit snapshots to record the preserved issue id");
    assert.deepEqual(preservedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedSamples[0]?.sources, ["issue_dossier"], "Expected gateway issue-audit snapshots to record dossier-backed preservation inputs");
    assert((preservedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.sourceCounts.issueDossierCount ?? 0) >= 1, "Expected gateway issue-audit snapshots to accumulate dossier-backed automatic preservation counts");
    const hydratedLegacyGatewayIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    const hydratedLegacyGatewayIssueDetail = hydratedLegacyGatewayIssueDetailResponse.body as typeof storedIssueDetail & {
      audit?: {
        repairCoverage?: {
          status: string;
          health: string;
          hasRepairHistory: boolean;
          sources: string[];
        };
      };
    };
    assert.equal(hydratedLegacyGatewayIssueDetailResponse.status, 200, "Expected gateway issue detail requests to remain available after legacy repair hydration");
    assert.equal(hydratedLegacyGatewayIssueDetail.audit?.coldHistory, undefined, "Expected legacy-hydrated gateway issue detail to keep cold-history archive views pruned");
    assert.equal(hydratedLegacyGatewayIssueDetail.audit?.repair?.count, 1, "Expected legacy-hydrated gateway issue detail to restore issue-level repair counts from legacy dossier data");
    assert.equal(hydratedLegacyGatewayIssueDetail.audit?.repair?.lastReconcileId, rebuiltGatewayColdHistoryReconcile.operation.reconcileId, "Expected legacy-hydrated gateway issue detail to restore issue-level reconcile ids from legacy dossier data");
    assert.equal(hydratedLegacyGatewayIssueDetail.audit?.repair?.lastReconcileArtifactId, rebuiltGatewayColdHistoryReconcile.operation.artifactId, "Expected legacy-hydrated gateway issue detail to restore issue-level reconcile artifact ids from legacy dossier data");
    assert.equal(hydratedLegacyGatewayIssueDetail.audit?.repairCoverage?.status, "durable", "Expected legacy-hydrated gateway issue detail to restore durable repair coverage");
    assert.equal(hydratedLegacyGatewayIssueDetail.audit?.repairCoverage?.health, "healthy", "Expected legacy-hydrated gateway issue detail to restore healthy repair-coverage state");
    assert.deepEqual(hydratedLegacyGatewayIssueDetail.audit?.repairCoverage?.sources, ["issue_observation"], "Expected legacy-hydrated gateway issue detail to switch repair coverage back to issue-level durable state");
    const durableGatewayIssuesResponse = await fetchJson("/api/admin/issues?repairCoverageHealth=healthy&repairCoverageSource=issue_observation");
    const durableGatewayIssues = durableGatewayIssuesResponse.body as {
      summary: { total: number };
      issues: Array<{ id: string }>;
    };
    assert.equal(durableGatewayIssuesResponse.status, 200, "Expected source-filtered durable gateway issue list requests to succeed after hydration");
    assert.equal(durableGatewayIssues.summary.total, 1, "Expected source-filtered durable gateway issue list requests to expose one hydrated durable issue");
    assert.equal(durableGatewayIssues.issues[0]?.id, runningIssueId, "Expected source-filtered durable gateway issue list requests to retain the hydrated issue id");
    await restoreIssueReconcileDetail(rebuiltGatewayColdHistoryReconcile);
    await clearIssueLevelRepairSummary(asyncExecution.task.id, runningIssueId!);
    await (handle.env.issueAuditor as unknown as {
      refreshSummaryCounts: () => Promise<void>;
    }).refreshSummaryCounts();
    const degradedGatewayIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    const degradedGatewayIssueDetail = degradedGatewayIssueDetailResponse.body as typeof storedIssueDetail & {
      audit?: {
        repairCoverage?: {
          status: string;
          health: string;
          hasRepairHistory: boolean;
          sources: string[];
          preservation?: {
            policy: string;
            coverageHealth: string;
            sources: string[];
          };
        };
      };
    };
    assert.equal(degradedGatewayIssueDetailResponse.status, 200, "Expected degraded multi-source gateway issue detail requests to remain available");
    assert.equal(degradedGatewayIssueDetail.audit?.repair, undefined, "Expected degraded multi-source gateway issue detail to clear issue-level repair summaries before proactive preservation");
    assert.equal(degradedGatewayIssueDetail.audit?.repairCoverage?.status, "backfill_pending", "Expected degraded multi-source gateway issue detail to expose pending repair backfills before proactive preservation");
    assert.equal(degradedGatewayIssueDetail.audit?.repairCoverage?.health, "degraded", "Expected degraded multi-source gateway issue detail to classify multi-source repair recovery as degraded");
    assert.deepEqual([...(degradedGatewayIssueDetail.audit?.repairCoverage?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected degraded multi-source gateway issue detail to retain dossier and reconcile-ledger repair sources");
    const degradedGatewayIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
    const degradedGatewayIssueAuditSnapshot = degradedGatewayIssueAuditSnapshotResponse.body as typeof rebuiltGatewayIssueAuditSnapshot;
    assert.equal(degradedGatewayIssueAuditSnapshotResponse.status, 200, "Expected degraded multi-source gateway issue-audit snapshots to remain available");
    assert.equal(degradedGatewayIssueAuditSnapshot.summary.repairCoverage?.status, "degraded", "Expected degraded multi-source gateway issue-audit snapshots to classify fleet repair coverage as degraded");
    assert.equal(degradedGatewayIssueAuditSnapshot.summary.repairCoverage?.degradedIssueCount, 1, "Expected degraded multi-source gateway issue-audit snapshots to expose one degraded pending repair issue");
    assert.equal(degradedGatewayIssueAuditSnapshot.summary.repairCoverage?.criticalIssueCount, 0, "Expected degraded multi-source gateway issue-audit snapshots to expose zero critical pending repair issues");
    assert.equal(degradedGatewayIssueAuditSnapshot.summary.repairCoverage?.degradedSamples[0]?.health, "degraded", "Expected degraded multi-source gateway issue-audit snapshots to expose degraded health on pending repair samples");
    assert.deepEqual([...(degradedGatewayIssueAuditSnapshot.summary.repairCoverage?.degradedSamples[0]?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected degraded multi-source gateway issue-audit snapshots to expose both legacy repair sources");
    const degradedGatewayIssuesResponse = await fetchJson("/api/admin/issues?repairCoverageHealth=degraded&repairCoverageSource=reconcile_ledger");
    const degradedGatewayIssues = degradedGatewayIssuesResponse.body as {
      summary: { total: number };
      issues: Array<{ id: string }>;
    };
    assert.equal(degradedGatewayIssuesResponse.status, 200, "Expected degraded multi-source gateway issue list requests to support repair-coverage health filtering");
    assert.equal(degradedGatewayIssues.summary.total, 1, "Expected degraded multi-source gateway issue list requests to expose one degraded pending repair issue");
    assert.equal(degradedGatewayIssues.issues[0]?.id, runningIssueId, "Expected degraded multi-source gateway issue list requests to retain the degraded issue id");
    const degradedGatewayPreservationRunCount = degradedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.runCount ?? 0;
    await handle.env.issueAuditor.stop();
    await handle.env.issueAuditor.runManual({
      reason: "preserve_degraded_repair_coverage"
    });
    const preservedDegradedGatewayIssueAuditSnapshotResponse = await fetchJson("/api/admin/issue-audit");
    const preservedDegradedGatewayIssueAuditSnapshot = preservedDegradedGatewayIssueAuditSnapshotResponse.body as typeof rebuiltGatewayIssueAuditSnapshot;
    assert.equal(preservedDegradedGatewayIssueAuditSnapshotResponse.status, 200, "Expected degraded multi-source gateway issue-audit snapshots to remain available after proactive preservation");
    assert.equal(preservedDegradedGatewayIssueAuditSnapshot.summary.repairCoverage?.status, "healthy", "Expected degraded multi-source gateway issue-audit snapshots to restore healthy repair coverage after proactive preservation");
    assert.equal(preservedDegradedGatewayIssueAuditSnapshot.summary.repairCoverage?.durableIssueCount, 1, "Expected degraded multi-source gateway issue-audit snapshots to restore durable repair coverage after proactive preservation");
    assert((preservedDegradedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.runCount ?? 0) >= degradedGatewayPreservationRunCount + 1, "Expected degraded multi-source gateway issue-audit snapshots to record proactive preservation runs");
    assert.equal(preservedDegradedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.lastDegradedIssueCount, 1, "Expected degraded multi-source gateway issue-audit snapshots to record one degraded issue in the last proactive preservation run");
    assert((preservedDegradedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.policyCounts.degradedMultiSourceCount ?? 0) >= 1, "Expected degraded multi-source gateway issue-audit snapshots to accumulate degraded proactive preservation policy counts");
    assert((preservedDegradedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.triggerCounts.issueAuditCycleCount ?? 0) >= 2, "Expected degraded multi-source gateway issue-audit snapshots to count issue-audit-cycle preservation triggers");
    assert.equal(preservedDegradedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedSamples[0]?.preservation?.policy, "degraded_multi_source_pending_repair", "Expected degraded multi-source gateway issue-audit snapshots to record the degraded preservation policy on samples");
    assert.equal(preservedDegradedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedSamples[0]?.preservation?.trigger, "issue_audit_cycle", "Expected degraded multi-source gateway issue-audit snapshots to record issue-audit-cycle preservation trigger metadata on samples");
    assert.deepEqual([...(preservedDegradedGatewayIssueAuditSnapshot.summary.repairCoverage?.preservation.lastHydratedSamples[0]?.preservation?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected degraded multi-source gateway issue-audit snapshots to record all preserved legacy sources");
    const preservedDegradedGatewayIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    const preservedDegradedGatewayIssueDetail = preservedDegradedGatewayIssueDetailResponse.body as typeof storedIssueDetail & {
      audit?: {
        repairCoverage?: {
          status: string;
          health: string;
          preservation?: {
            policy: string;
            trigger: string;
            coverageHealth: string;
            sources: string[];
          };
        };
      };
    };
    assert.equal(preservedDegradedGatewayIssueDetailResponse.status, 200, "Expected degraded multi-source gateway issue detail requests to remain available after proactive preservation");
    assert.equal(preservedDegradedGatewayIssueDetail.audit?.repairCoverage?.status, "durable", "Expected degraded multi-source gateway issue detail to restore durable repair coverage after proactive preservation");
    assert.equal(preservedDegradedGatewayIssueDetail.audit?.repairCoverage?.preservation?.policy, "degraded_multi_source_pending_repair", "Expected degraded multi-source gateway issue detail to expose the degraded preservation policy");
    assert.equal(preservedDegradedGatewayIssueDetail.audit?.repairCoverage?.preservation?.trigger, "issue_audit_cycle", "Expected degraded multi-source gateway issue detail to expose issue-audit-cycle preservation trigger metadata");
    assert.equal(preservedDegradedGatewayIssueDetail.audit?.repairCoverage?.preservation?.coverageHealth, "degraded", "Expected degraded multi-source gateway issue detail to retain the pre-preservation degraded health");
    assert.deepEqual([...(preservedDegradedGatewayIssueDetail.audit?.repairCoverage?.preservation?.sources ?? [])].sort(), ["issue_dossier", "reconcile_ledger"], "Expected degraded multi-source gateway issue detail to retain the preserved legacy source snapshot");
    const preservedDegradedGatewayIssuesResponse = await fetchJson("/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationPolicy=degraded_multi_source_pending_repair&repairCoveragePreservationSource=issue_dossier");
    const preservedDegradedGatewayIssues = preservedDegradedGatewayIssuesResponse.body as {
      summary: { total: number };
      issues: Array<{ id: string }>;
    };
    assert.equal(preservedDegradedGatewayIssuesResponse.status, 200, "Expected degraded multi-source gateway issue list requests to support proactive preservation filters");
    assert.equal(preservedDegradedGatewayIssues.summary.total, 1, "Expected degraded multi-source gateway issue list requests to expose one proactively preserved issue");
    assert.equal(preservedDegradedGatewayIssues.issues[0]?.id, runningIssueId, "Expected degraded multi-source gateway issue list requests to retain the proactively preserved issue id");
    const preservedDegradedGatewayTriggerIssuesResponse = await fetchJson("/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=issue_audit_cycle");
    const preservedDegradedGatewayTriggerIssues = preservedDegradedGatewayTriggerIssuesResponse.body as {
      summary: { total: number };
      issues: Array<{ id: string }>;
    };
    assert.equal(preservedDegradedGatewayTriggerIssuesResponse.status, 200, "Expected gateway issue list requests to support preservation-trigger filtering");
    assert.equal(preservedDegradedGatewayTriggerIssues.summary.total, 1, "Expected gateway preservation-trigger filtering to expose one issue-audit-cycle preserved issue");
    assert.equal(preservedDegradedGatewayTriggerIssues.issues[0]?.id, runningIssueId, "Expected gateway preservation-trigger filtering to retain the proactively preserved issue id");
    const hydratedLegacyGatewayDossierArtifactResponse = await fetchJson(hydratedLegacyGatewayIssueDetail.links.dossierArtifact!);
    const hydratedLegacyGatewayDossierArtifact = hydratedLegacyGatewayDossierArtifactResponse.body as typeof storedDossierArtifact;
    assert.equal(hydratedLegacyGatewayDossierArtifactResponse.status, 200, "Expected legacy-hydrated gateway dossier artifact detail requests to succeed");
    assert.equal(hydratedLegacyGatewayDossierArtifact.artifact.metadata?.coldHistoryRepairCount, 1, "Expected legacy-hydrated gateway dossier artifacts to restore repair counts from legacy data");
    assert.equal(hydratedLegacyGatewayDossierArtifact.artifact.metadata?.coldHistoryReconcileId, rebuiltGatewayColdHistoryReconcile.operation.reconcileId, "Expected legacy-hydrated gateway dossier artifacts to restore reconcile ids from legacy data");
    await clearIssueLevelRepairSummary(asyncExecution.task.id, runningIssueId!, {
      dropReconcileDetails: true
    });
    await (handle.env.issueAuditor as unknown as {
      refreshSummaryCounts: () => Promise<void>;
    }).refreshSummaryCounts();
    const sourceLossGuardPendingGatewayIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    const sourceLossGuardPendingGatewayIssueDetail = sourceLossGuardPendingGatewayIssueDetailResponse.body as typeof storedIssueDetail & {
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
    assert.equal(sourceLossGuardPendingGatewayIssueDetailResponse.status, 200, "Expected gateway issue detail requests to remain available before source-loss-guard deletion");
    assert.equal(sourceLossGuardPendingGatewayIssueDetail.audit?.repairCoverage?.status, "backfill_pending", "Expected gateway issue detail to expose pending repair coverage before source-loss-guard deletion");
    assert.equal(sourceLossGuardPendingGatewayIssueDetail.audit?.repairCoverage?.health, "critical", "Expected gateway issue detail to classify dossier-only repair recovery as critical before source-loss-guard deletion");
    assert.deepEqual(sourceLossGuardPendingGatewayIssueDetail.audit?.repairCoverage?.sources, ["issue_dossier"], "Expected gateway issue detail to retain dossier-only repair recovery before source-loss-guard deletion");
    const sourceLossGuardPendingGatewayDossierArtifact = await handle.env.artifactStore.get(
      sourceLossGuardPendingGatewayIssueDetail.evidence.dossierArtifact!.artifactId
    );
    assert(sourceLossGuardPendingGatewayDossierArtifact, "Expected gateway source-loss-guard checks to start from a persisted dossier artifact");
    await handle.env.artifactStore.upsert({
      ...sourceLossGuardPendingGatewayDossierArtifact!,
      taskId: "",
      metadata: {},
      updatedAt: handle.env.clock.now()
    });
    await removeArtifactSourceLedgerRecord(sourceLossGuardPendingGatewayIssueDetail.evidence.dossierArtifact!.artifactId);
    const deletedCriticalGatewayDossierArtifact = await handle.env.artifactStore.delete(
      sourceLossGuardPendingGatewayIssueDetail.evidence.dossierArtifact!.artifactId
    );
    assert.equal(deletedCriticalGatewayDossierArtifact.status, "deleted", "Expected gateway dossier artifact deletion to succeed while exercising source-loss guard");
    const sourceLossGuardGatewayIssueDetailResponse = await fetchJson(`/api/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    const sourceLossGuardGatewayIssueDetail = sourceLossGuardGatewayIssueDetailResponse.body as typeof storedIssueDetail & {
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
    assert.equal(sourceLossGuardGatewayIssueDetailResponse.status, 200, "Expected gateway issue detail requests to remain available after source-loss-guard deletion");
    assert.equal(sourceLossGuardGatewayIssueDetail.evidence.dossierArtifact, undefined, "Expected gateway source-loss-guard deletion to keep the dossier artifact deleted");
    assert.equal(sourceLossGuardGatewayIssueDetail.audit?.repair?.count, 1, "Expected gateway source-loss-guard deletion to preserve issue-level repair counts before the last legacy source disappears");
    assert.equal(sourceLossGuardGatewayIssueDetail.audit?.repairCoverage?.status, "durable", "Expected gateway source-loss-guard deletion to restore durable repair coverage");
    assert.equal(sourceLossGuardGatewayIssueDetail.audit?.repairCoverage?.health, "healthy", "Expected gateway source-loss-guard deletion to restore healthy repair coverage");
    assert.equal(sourceLossGuardGatewayIssueDetail.audit?.repairCoverage?.preservation?.policy, "critical_single_source_pending_repair", "Expected gateway source-loss-guard deletion to record the critical preservation policy");
    assert.equal(sourceLossGuardGatewayIssueDetail.audit?.repairCoverage?.preservation?.trigger, "source_loss_guard", "Expected gateway source-loss-guard deletion to record source-loss-guard trigger metadata");
    assert.equal(sourceLossGuardGatewayIssueDetail.audit?.repairCoverage?.preservation?.fallbackSource, "task_metadata_shadow", "Expected gateway source-loss-guard deletion to record task-metadata-shadow fallback metadata");
    assert.equal(sourceLossGuardGatewayIssueDetail.audit?.repairCoverage?.preservation?.coverageHealth, "critical", "Expected gateway source-loss-guard deletion to retain the pre-deletion critical health");
    assert.deepEqual(sourceLossGuardGatewayIssueDetail.audit?.repairCoverage?.preservation?.sources, ["issue_dossier"], "Expected gateway source-loss-guard deletion to retain the deleted dossier source snapshot");
    const sourceLossGuardGatewayIssuesResponse = await fetchJson("/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationTrigger=source_loss_guard&repairCoveragePreservationSource=issue_dossier");
    const sourceLossGuardGatewayIssues = sourceLossGuardGatewayIssuesResponse.body as {
      summary: { total: number };
      issues: Array<{ id: string }>;
    };
    assert.equal(sourceLossGuardGatewayIssuesResponse.status, 200, "Expected gateway issue list requests to support source-loss-guard trigger filtering");
    assert.equal(sourceLossGuardGatewayIssues.summary.total, 1, "Expected gateway source-loss-guard trigger filtering to expose one preserved issue");
    assert.equal(sourceLossGuardGatewayIssues.issues[0]?.id, runningIssueId, "Expected gateway source-loss-guard trigger filtering to retain the preserved issue id");
    const sourceLossGuardGatewayFallbackIssuesResponse = await fetchJson("/api/admin/issues?repairCoveragePreserved=true&repairCoveragePreservationFallbackSource=task_metadata_shadow");
    const sourceLossGuardGatewayFallbackIssues = sourceLossGuardGatewayFallbackIssuesResponse.body as {
      summary: { total: number };
      issues: Array<{ id: string }>;
    };
    assert.equal(sourceLossGuardGatewayFallbackIssuesResponse.status, 200, "Expected gateway issue list requests to support preservation fallback-source filtering");
    assert.equal(sourceLossGuardGatewayFallbackIssues.summary.total, 1, "Expected gateway preservation fallback-source filtering to expose one task-metadata-shadow preserved issue");
    assert.equal(sourceLossGuardGatewayFallbackIssues.issues[0]?.id, runningIssueId, "Expected gateway preservation fallback-source filtering to retain the preserved issue id");
    const historicalIssuesResponse = await fetchJson(`/api/admin/issues?runId=${encodeURIComponent(runningExecutionRun.runId)}&currentlyDetected=false&status=resolved`);
    const historicalIssues = historicalIssuesResponse.body as {
      summary: { total: number; currentlyDetectedCount: number; historicalCount: number; resolvedCount: number };
      issues: Array<{ id: string; currentlyDetected: boolean; triage: { status: string } }>;
    };
    assert.equal(historicalIssuesResponse.status, 200, "Expected historical issue list requests to succeed");
    assert.equal(historicalIssues.summary.total, 1, "Expected historical issue lists to retain the completed stale issue");
    assert.equal(historicalIssues.summary.currentlyDetectedCount, 0, "Expected historical issue lists to expose zero currently detected issues");
    assert.equal(historicalIssues.summary.historicalCount, 1, "Expected historical issue lists to expose one historical issue");
    assert.equal(historicalIssues.summary.resolvedCount, 1, "Expected historical issue lists to retain resolved summary counts");
    assert.equal(historicalIssues.issues[0]?.id, runningIssueId, "Expected historical issue lists to retain the stale issue id");
    assert.equal(historicalIssues.issues[0]?.currentlyDetected, false, "Expected historical issue lists to expose archived issue state");
    assert.equal(historicalIssues.issues[0]?.triage.status, "resolved", "Expected historical issue lists to retain triage state");
    const historicalV1IssuesResponse = await fetchJson(`/api/v1/admin/issues?runId=${encodeURIComponent(runningExecutionRun.runId)}&currentlyDetected=false&status=resolved&limit=10`);
    const historicalV1Issues = historicalV1IssuesResponse.body as {
      page: { returned: number; total: number };
      summary: { total: number; historicalCount: number };
      items: Array<{ id: string; currentlyDetected: boolean }>;
    };
    assert.equal(historicalV1IssuesResponse.status, 200, "Expected v1 historical issue list requests to succeed");
    assert.equal(historicalV1Issues.page.returned, 1, "Expected v1 historical issue lists to retain the completed stale issue");
    assert.equal(historicalV1Issues.summary.historicalCount, 1, "Expected v1 historical issue lists to expose historical counts");
    assert.equal(historicalV1Issues.items[0]?.id, runningIssueId, "Expected v1 historical issue lists to retain the stale issue id");
    assert.equal(historicalV1Issues.items[0]?.currentlyDetected, false, "Expected v1 historical issue lists to expose archived issue state");
    const storedIssueDetailV1Response = await fetchJson(`/api/v1/admin/issues/${encodeURIComponent(runningIssueId!)}`);
    const storedIssueDetailV1 = storedIssueDetailV1Response.body as {
      currentlyDetected: boolean;
      issue: { id: string; triage: { status: string } };
      executionRun?: { status: string };
    };
    assert.equal(storedIssueDetailV1Response.status, 200, "Expected v1 issue detail requests to survive after the live issue clears");
    assert.equal(storedIssueDetailV1.currentlyDetected, false, "Expected v1 stored issue detail to report historical issues after completion");
    assert.equal(storedIssueDetailV1.issue.id, runningIssueId, "Expected v1 stored issue detail to retain the issue id");
    assert.equal(storedIssueDetailV1.issue.triage.status, "resolved", "Expected v1 stored issue detail to retain resolved triage");
    assert.equal(storedIssueDetailV1.executionRun?.status, "completed", "Expected v1 stored issue detail to expose terminal execution status");
    const asyncExecutionStreamText = await asyncExecutionStreamPromise;
    assert(
      asyncExecutionStreamText.includes("\"type\":\"timeline.task_created\""),
      "Expected async execution task stream to include timeline.task_created"
    );
    assert(
      asyncExecutionStreamText.includes("\"type\":\"timeline.execution_started\""),
      "Expected async execution task stream to include execution_started timeline events"
    );
    assert(
      asyncExecutionStreamText.includes("\"type\":\"timeline.execution_completed\""),
      "Expected async execution task stream to include execution_completed timeline events"
    );
    assert(
      asyncExecutionStreamText.includes("\"source\":\"execution\""),
      "Expected async execution task stream to include live execution events"
    );
    assert(
      asyncExecutionStreamText.includes("\"type\":\"execution.status\""),
      "Expected async execution task stream to include execution status events"
    );
    assert(
      asyncExecutionStreamText.includes("\"type\":\"execution.diff\""),
      "Expected async execution task stream to include execution diff events"
    );

    const asyncExecutionEventLogResponse = await fetchJson(`/api/tasks/${asyncExecution.task.id}/events`);
    const asyncExecutionEventLog = asyncExecutionEventLogResponse.body as {
      events: Array<{ source: string; type: string; data?: { actorPrincipalId?: string; issueStatus?: string } }>;
    };
    assert(
      asyncExecutionEventLog.events.some((event) => event.source === "execution" && event.type === "execution.tool"),
      "Expected async execution task event log to persist execution tool events"
    );
    assert(
      asyncExecutionEventLog.events.some((event) =>
        event.source === "gateway"
        && event.type === "task.issue_triaged"
        && event.data?.actorPrincipalId === expectedTriageActorId
        && event.data?.issueStatus === "resolved"
      ),
      "Expected async execution task event logs to persist issue triage audit events"
    );
    const asyncExecutionRunListResponse = await fetchJson(`/api/execution-runs?taskId=${asyncExecution.task.id}`);
    const asyncExecutionRunList = asyncExecutionRunListResponse.body as {
      summary: { liveTracked: number };
      runs: Array<{
        runId: string;
        eventCount: number;
        eventSource: string;
        live?: { artifactId: string; capturedEventCount: number };
      }>;
    };
    assert(
      (asyncExecutionRunList.runs[0]?.eventCount ?? 0) > 0,
      "Expected execution-run list to expose captured execution event counts for async execution tasks"
    );
    assert.equal(asyncExecutionRunList.summary.liveTracked, 1, "Expected async execution-run lists to expose one persisted live capture");
    assert.equal(asyncExecutionRunList.runs[0]?.eventSource, "result", "Expected completed async execution runs to expose result-backed event sources");
    assert(
      (asyncExecutionRunList.runs[0]?.live?.capturedEventCount ?? 0) > 0,
      "Expected completed async execution runs to expose persisted live execution capture summaries"
    );

    const runningStreamText = await runningStreamPromise;
    assert(
      runningStreamText.includes("\"type\":\"timeline.task_created\""),
      "Expected running task stream to replay timeline.task_created"
    );
    assert(
      runningStreamText.includes("\"type\":\"task.queued\""),
      "Expected running task stream to replay task.queued"
    );
    assert(
      runningStreamText.includes("\"type\":\"task.dispatch_started\""),
      "Expected running task stream to expose task.dispatch_started"
    );
    assert(
      runningStreamText.includes("\"type\":\"task.cancel_requested\""),
      "Expected running task stream to expose task.cancel_requested"
    );
    assert(
      runningStreamText.includes("\"type\":\"task.cancelled\""),
      "Expected running task stream to expose task.cancelled"
    );
    assert(
      runningStreamText.includes("\"type\":\"timeline.task_completed\""),
      "Expected running task stream to include timeline.task_completed before termination"
    );
    assert(
      runningStreamText.includes("\"type\":\"task.result\""),
      "Expected running task stream to include task.result before termination"
    );
    assert(
      runningStreamText.includes("event: stream_terminal"),
      "Expected running task stream to terminate after cancellation"
    );

    const runningEventLogResponse = await fetchJson(`/api/tasks/${asyncRunning.task.id}/events`);
    const runningEventLog = runningEventLogResponse.body as {
      terminal: boolean;
      persisted: boolean;
      artifactId?: string;
      events: Array<{ source: string; type: string }>;
    };
    assert.equal(runningEventLog.terminal, true, "Expected cancelled running task event log to be terminal");
    assert.equal(runningEventLog.persisted, true, "Expected running task event log to be persisted");
    assert(runningEventLog.artifactId, "Expected running task event log to expose a log artifact id");
    assert(
      runningEventLog.events.some((event) => event.source === "gateway" && event.type === "task.dispatch_started"),
      "Expected running task event log to expose gateway dispatch events"
    );
    assert(
      runningEventLog.events.some((event) => event.source === "timeline" && event.type === "timeline.task_cancelled"),
      "Expected running task event log to expose timeline cancellation events"
    );

    const retryEventLogResponse = await fetchJson(`/api/tasks/${retryAccepted.task.id}/events`);
    const retryEventLog = retryEventLogResponse.body as {
      terminal: boolean;
      events: Array<{ source: string; type: string }>;
    };
    assert.equal(retryEventLog.terminal, true, "Expected retried task event log to be terminal after completion");
    assert(
      retryEventLog.events.some((event) => event.source === "task_result" && event.type === "task.result"),
      "Expected retried task event log to expose final task result events"
    );

    const analysisTasksResponse = await fetchJson("/api/tasks?sessionId=session_gateway_http_analysis");
    const analysisTasks = analysisTasksResponse.body as Array<{ id: string }>;
    assert.equal(analysisTasks.length, 2, "Expected task list API to return both analysis tasks");

    const v1AnalysisTasksResponse = await fetchJson("/api/v1/tasks?sessionId=session_gateway_http_analysis&limit=1");
    const v1AnalysisTasks = v1AnalysisTasksResponse.body as {
      page: { returned: number; total: number; nextCursor?: string };
      items: Array<{ id: string }>;
    };
    assert.equal(v1AnalysisTasks.page.returned, 1, "Expected v1 task lists to honor limit");
    assert.equal(v1AnalysisTasks.page.total, 2, "Expected v1 task lists to expose total task counts");
    assert(v1AnalysisTasks.page.nextCursor, "Expected v1 task lists to expose nextCursor");
    const v1AnalysisTasksNextResponse = await fetchJson(`/api/v1/tasks?sessionId=session_gateway_http_analysis&limit=1&cursor=${encodeURIComponent(v1AnalysisTasks.page.nextCursor!)}`);
    const v1AnalysisTasksNext = v1AnalysisTasksNextResponse.body as {
      items: Array<{ id: string }>;
    };
    assert.notEqual(
      v1AnalysisTasks.items[0]?.id,
      v1AnalysisTasksNext.items[0]?.id,
      "Expected v1 task-list cursor pagination to advance"
    );

    const childTasksResponse = await fetchJson(`/api/tasks?parentTaskId=${analysis.task.id}`);
    const childTasks = childTasksResponse.body as Array<{ id: string }>;
    assert.equal(childTasks.length, 1, "Expected task list API to filter by parentTaskId");
    assert.equal(childTasks[0]?.id, childAnalysis.task.id, "Expected parent filter to return the child analysis task");

    const retrySessionTasksResponse = await fetchJson("/api/tasks?sessionId=session_gateway_http_async_queued");
    const retrySessionTasks = retrySessionTasksResponse.body as Array<{ id: string; status: string }>;
    assert.equal(retrySessionTasks.length, 2, "Expected retry session to contain the original and retried task");
    assert(
      retrySessionTasks.some((task) => task.id === retryAccepted.task.id && task.status === "completed"),
      "Expected retry session to expose the completed retry task"
    );

    const sessionsResponse = await fetchJson("/api/sessions?workspaceId=workspace_main");
    const sessions = sessionsResponse.body as Array<{ id: string }>;
    assert(
      sessions.some((session) => session.id === "session_gateway_http_analysis"),
      "Expected session list API to return the HTTP analysis session"
    );
    assert(
      sessions.some((session) => session.id === "session_gateway_http_hybrid"),
      "Expected session list API to return the HTTP hybrid session"
    );
    assert(
      sessions.some((session) => session.id === "session_gateway_http_async_queued"),
      "Expected session list API to return the async retry session"
    );

    const v1SessionsResponse = await fetchJson("/api/v1/sessions?workspaceId=workspace_main&limit=2");
    const v1Sessions = v1SessionsResponse.body as {
      page: { returned: number; total: number };
      items: Array<{ id: string }>;
    };
    assert.equal(v1Sessions.page.returned, 2, "Expected v1 session lists to honor limit");
    assert(v1Sessions.page.total >= 4, "Expected v1 session lists to expose total counts");

    const hybridArtifactsResponse = await fetchJson(`/api/artifacts?taskId=${hybrid.task.id}`);
    const hybridArtifacts = hybridArtifactsResponse.body as Array<{ kind: string }>;
    assert(
      hybridArtifacts.some((artifact) => artifact.kind === "file"),
      "Expected artifact list API to expose execution file artifacts"
    );
    assert(
      hybridArtifacts.some((artifact) => artifact.kind === "structured_output"),
      "Expected artifact list API to expose planner artifacts"
    );

    const v1HybridArtifactsResponse = await fetchJson(`/api/v1/artifacts?taskId=${hybrid.task.id}&limit=2`);
    const v1HybridArtifacts = v1HybridArtifactsResponse.body as {
      page: { returned: number; total: number };
      items: Array<{ kind: string }>;
    };
    assert.equal(v1HybridArtifacts.page.returned, 2, "Expected v1 artifact lists to honor limit");
    assert(v1HybridArtifacts.page.total >= 2, "Expected v1 artifact lists to expose total counts");

    const executionRunListResponse = await fetchJson(`/api/execution-runs?taskId=${hybrid.task.id}`);
    const executionRunList = executionRunListResponse.body as {
      summary: { total: number; liveTracked: number };
      runs: Array<{
        runId: string;
        target: { kind: string };
        eventSource: string;
        live?: { artifactId: string; capturedEventCount: number };
      }>;
    };
    assert.equal(executionRunList.summary.total, 1, "Expected execution-run list API to return the hybrid run");
    assert.equal(executionRunList.summary.liveTracked, 1, "Expected execution-run list API to expose one persisted live capture");
    assert.equal(executionRunList.runs[0]?.runId, hybridRunId, "Expected execution-run list API to expose the hybrid run id");
    assert.equal(executionRunList.runs[0]?.target.kind, "opencode", "Expected execution-run list API to expose the opencode target");
    assert.equal(executionRunList.runs[0]?.eventSource, "result", "Expected completed hybrid execution runs to expose result-backed event sources");
    assert(
      (executionRunList.runs[0]?.live?.capturedEventCount ?? 0) > 0,
      "Expected completed hybrid execution runs to expose persisted live execution capture summaries"
    );

    const v1ExecutionRunListResponse = await fetchJson(`/api/v1/execution-runs?taskId=${hybrid.task.id}&limit=1`);
    const v1ExecutionRunList = v1ExecutionRunListResponse.body as {
      page: { returned: number; total: number };
      summary: { total: number };
      items: Array<{ runId: string }>;
    };
    assert.equal(v1ExecutionRunList.page.returned, 1, "Expected v1 execution-run lists to honor limit");
    assert.equal(v1ExecutionRunList.summary.total, 1, "Expected v1 execution-run lists to expose summary totals");
    assert.equal(v1ExecutionRunList.items[0]?.runId, hybridRunId, "Expected v1 execution-run lists to expose the hybrid run id");

    const executionRunDetailResponse = await fetchJson(`/api/execution-runs/${hybridRunId}`);
    const executionRunDetail = executionRunDetailResponse.body as {
      run: { runId: string; artifactCount: number };
      execution: {
        events: Array<{ type: string }>;
        eventSource: string;
        live?: { artifactId: string; capturedEventCount: number; events: Array<{ type: string }> };
      };
      timeline: Array<{ eventType: string }>;
    };
    assert.equal(executionRunDetail.run.runId, hybridRunId, "Expected execution-run detail API to return the requested run");
    assert(
      executionRunDetail.run.artifactCount >= 1,
      "Expected execution-run detail API to expose persisted artifact counts"
    );
    assert(
      executionRunDetail.execution.events.length > 0,
      "Expected execution-run detail API to expose execution events"
    );
    assert.equal(executionRunDetail.execution.eventSource, "result", "Expected completed execution-run detail to expose result-backed events");
    assert(
      (executionRunDetail.execution.live?.capturedEventCount ?? 0) > 0,
      "Expected execution-run detail API to expose persisted live execution capture summaries"
    );
    assert(
      (executionRunDetail.execution.live?.events.length ?? 0) > 0,
      "Expected execution-run detail API to expose persisted live execution events"
    );
    assert(
      executionRunDetail.timeline.some((event) => event.eventType === "execution_completed"),
      "Expected execution-run detail API to expose execution_completed timeline entries"
    );

    const taskDebugResponse = await fetchJson(`/api/tasks/${hybrid.task.id}/debug`);
    const taskDebug = taskDebugResponse.body as {
      executionRuns: Array<{ runId: string }>;
      anomalies: Array<{ code: string }>;
    };
    assert(
      taskDebug.executionRuns.some((run) => run.runId === hybridRunId),
      "Expected task-debug API to include the hybrid execution run"
    );
    assert.equal(taskDebug.anomalies.length, 0, "Expected healthy task-debug API to expose zero anomalies");

    const executionRunDebugResponse = await fetchJson(`/api/execution-runs/${hybridRunId}/debug`);
    const executionRunDebug = executionRunDebugResponse.body as {
      detail: {
        run: { runId: string; live?: { artifactId: string; capturedEventCount: number } };
        execution: { live?: { artifactId: string; capturedEventCount: number } };
      };
      anomalies: Array<{ code: string }>;
    };
    assert.equal(
      executionRunDebug.detail.run.runId,
      hybridRunId,
      "Expected execution-run debug API to return the requested run"
    );
    assert(
      (executionRunDebug.detail.execution.live?.capturedEventCount ?? 0) > 0,
      "Expected execution-run debug API to expose persisted live execution capture summaries"
    );
    assert.equal(
      executionRunDebug.anomalies.length,
      0,
      "Expected healthy execution-run debug API to expose zero anomalies"
    );

    const analysisTimelineResponse = await fetchJson(`/api/tasks/${analysis.task.id}/timeline`);
    const analysisTimeline = analysisTimelineResponse.body as Array<{ eventType: string }>;
    assert(
      analysisTimeline.some((event) => event.eventType === "planner_completed"),
      "Expected analysis HTTP timeline to include planner_completed"
    );

    const queuedTimelineResponse = await fetchJson(`/api/tasks/${asyncQueued.task.id}/timeline`);
    const queuedTimeline = queuedTimelineResponse.body as Array<{ eventType: string }>;
    assert(
      queuedTimeline.some((event) => event.eventType === "task_created"),
      "Expected queued async task timeline to include task_created"
    );
    assert(
      queuedTimeline.some((event) => event.eventType === "task_queued"),
      "Expected queued async task timeline to include task_queued"
    );
    assert(
      queuedTimeline.some((event) => event.eventType === "task_cancelled"),
      "Expected queued async task timeline to include task_cancelled"
    );

    const runningTimelineResponse = await fetchJson(`/api/tasks/${asyncRunning.task.id}/timeline`);
    const runningTimeline = runningTimelineResponse.body as Array<{ eventType: string }>;
    assert(
      runningTimeline.some((event) => event.eventType === "task_created"),
      "Expected running async task timeline to include task_created"
    );
    assert(
      runningTimeline.some((event) => event.eventType === "task_dispatch_started"),
      "Expected running async task timeline to include task_dispatch_started"
    );
    assert(
      runningTimeline.some((event) => event.eventType === "task_cancel_requested"),
      "Expected running async task timeline to include task_cancel_requested"
    );

    const finalControlStateResponse = await fetchJson("/api/control/state");
    const finalControlState = finalControlStateResponse.body as {
      summary: {
        asyncTaskCount: number;
        cancelled: number;
        completed: number;
        recovered: number;
      };
      eventStreams: {
        trackedTaskCount: number;
        persistedLogCount: number;
      };
    };
    assert(
      finalControlState.summary.cancelled >= 2,
      "Expected control-state endpoint to report both cancelled async tasks"
    );
    assert(
      finalControlState.summary.completed >= 1,
      "Expected control-state endpoint to report the completed retry task"
    );
    assert.equal(finalControlState.summary.recovered, 0, "Expected gateway API flow to not trigger recovery");
    assert(
      finalControlState.eventStreams.trackedTaskCount >= 2,
      "Expected control-state endpoint to report tracked task event streams"
    );
    assert(
      finalControlState.eventStreams.persistedLogCount >= 2,
      "Expected control-state endpoint to report persisted task event logs"
    );

    const adminIssuesResponse = await fetchJson("/api/admin/issues");
    const adminIssues = adminIssuesResponse.body as {
      summary: { total: number };
      issues: Array<{ id: string }>;
    };
    assert.equal(adminIssues.summary.total, 0, "Expected healthy default gateway flow to expose zero admin issues");
    assert.equal(adminIssues.issues.length, 0, "Expected healthy default gateway flow to return zero admin issues");

    const v1AdminIssuesResponse = await fetchJson("/api/v1/admin/issues?limit=10");
    const v1AdminIssues = v1AdminIssuesResponse.body as {
      page: { returned: number; total: number };
      summary: { total: number };
      items: Array<{ id: string }>;
    };
    assert.equal(v1AdminIssues.page.returned, 0, "Expected healthy v1 admin issues to return zero items");
    assert.equal(v1AdminIssues.summary.total, 0, "Expected healthy v1 admin issues to expose zero summary totals");

    const invalidCursorResponse = await fetchJson("/api/v1/tasks?cursor=invalid");
    const invalidCursorBody = invalidCursorResponse.body as {
      error?: { code?: string };
    };
    assert.equal(invalidCursorResponse.status, 400, "Expected invalid v1 cursor values to be rejected");
    assert.equal(invalidCursorBody.error?.code, "bad_request", "Expected invalid v1 cursor responses to return bad_request");

    return {
      port: handle.port,
      analysisTaskIds: analysisTasks.map((task) => task.id),
      childTaskId: childTasks[0]?.id,
      retryTaskIds: retrySessionTasks.map((task) => task.id),
      sessionIds: sessions.map((session) => session.id),
      hybridArtifactKinds: hybridArtifacts.map((artifact) => artifact.kind),
      hybridRunId,
      analysisTimelineEventTypes: analysisTimeline.map((event) => event.eventType),
      queuedTimelineEventTypes: queuedTimeline.map((event) => event.eventType),
      runningTimelineEventTypes: runningTimeline.map((event) => event.eventType),
      runningEventTypes: runningEventLog.events.map((event) => `${event.source}:${event.type}`),
      retryEventTypes: retryEventLog.events.map((event) => `${event.source}:${event.type}`),
      finalControlSummary: finalControlState.summary
    };
  } finally {
    await handle.close();
  }
};

const runGatewayRbacFlow = async () => {
  const handle = await startGatewayDiagnosticServer({
    port: 0,
    bootstrapSample: false,
    auth: {
      enabled: true,
      headerName: "x-api-key",
      principals: [
        {
          id: "gateway-admin",
          displayName: "Gateway Admin",
          apiKey: "rbac-admin-secret",
          roles: ["admin"]
        },
        {
          id: "gateway-operator",
          displayName: "Gateway Operator",
          apiKey: "rbac-operator-secret",
          roles: ["operator"]
        },
        {
          id: "gateway-viewer",
          displayName: "Gateway Viewer",
          apiKey: "rbac-viewer-secret",
          roles: ["viewer"]
        }
      ]
    }
  });

  try {
    const baseUrl = `http://127.0.0.1:${handle.port}`;
    const headersFor = (apiKey: string) => ({
      "x-api-key": apiKey
    });

    const fetchJson = async (
      path: string,
      apiKey: string,
      init?: {
        method?: string;
        headers?: Record<string, string>;
        body?: string;
      }
    ) => {
      const response = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers: {
          ...headersFor(apiKey),
          ...(init?.headers ?? {})
        }
      });
      assert(response.headers.get("x-request-id"), `Expected ${path} responses to expose x-request-id`);
      return {
        status: response.status,
        body: await response.json()
      };
    };

    const unauthorized = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(unauthorized.status, 401, "Expected missing RBAC API key to be rejected");

    const viewerSelf = await fetchJson("/api/auth/me", "rbac-viewer-secret");
    const viewerSelfBody = viewerSelf.body as {
      principal: { id: string; roles: string[] };
    };
    assert.equal(viewerSelf.status, 200, "Expected viewer auth-self request to succeed");
    assert.equal(viewerSelfBody.principal.id, "gateway-viewer", "Expected viewer credentials to resolve to gateway-viewer");
    assert(viewerSelfBody.principal.roles.includes("viewer"), "Expected viewer credentials to retain viewer role");

    const sharedSessionId = "session_gateway_http_rbac_shared";
    const viewerSubmit = await fetchJson("/api/tasks", "rbac-viewer-secret", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        submissionMode: "sync",
        taskTypeHint: "analysis",
        instruction: "This should be rejected for a viewer principal."
      })
    });
    const viewerSubmitBody = viewerSubmit.body as {
      error?: { code?: string };
    };
    assert.equal(viewerSubmit.status, 403, "Expected viewer task submissions to be forbidden");
    assert.equal(viewerSubmitBody.error?.code, "forbidden", "Expected viewer task submission to return forbidden");

    const operatorSync = await fetchJson("/api/tasks", "rbac-operator-secret", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        submissionMode: "sync",
        taskTypeHint: "hybrid",
        sessionId: sharedSessionId,
        threadId: "thread_gateway_http_rbac_operator_shared",
        suffix: "rbac-operator-shared-hybrid",
        title: "RBAC operator shared-session hybrid task",
        instruction: "Create an operator-owned hybrid task in a shared session.",
        objective: "Verify shared-session ownership filtering and execution audit for operator principals."
      })
    });
    const operatorSyncBody = operatorSync.body as {
      task: {
        id: string;
        executionRuns?: Array<{ id: string }>;
        request?: {
          metadata?: {
            gatewayRequest?: {
              principal?: { id?: string };
            };
          };
        };
      };
    };
    assert.equal(operatorSync.status, 200, "Expected operator sync submissions to succeed");
    assert.equal(
      operatorSyncBody.task.request?.metadata?.gatewayRequest?.principal?.id,
      "gateway-operator",
      "Expected operator submissions to persist the gateway principal"
    );
    const operatorRunId = operatorSyncBody.task.executionRuns?.[0]?.id;
    assert(operatorRunId, "Expected operator hybrid submission to expose an execution run id");

    const adminSync = await fetchJson("/api/tasks", "rbac-admin-secret", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        submissionMode: "sync",
        taskTypeHint: "analysis",
        sessionId: sharedSessionId,
        threadId: "thread_gateway_http_rbac_admin_shared",
        title: "RBAC admin shared-session task",
        instruction: "Create an admin-owned analysis task in the same shared session.",
        objective: "Verify shared-session ownership filtering for admin principals."
      })
    });
    const adminSyncBody = adminSync.body as {
      task: {
        id: string;
        request?: {
          metadata?: {
            gatewayRequest?: {
              principal?: { id?: string };
            };
          };
        };
      };
    };
    assert.equal(adminSync.status, 200, "Expected admin sync submissions to succeed");
    assert.equal(
      adminSyncBody.task.request?.metadata?.gatewayRequest?.principal?.id,
      "gateway-admin",
      "Expected admin submissions to persist the gateway principal"
    );

    const operatorAsync = await fetchJson("/api/tasks", "rbac-operator-secret", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        submissionMode: "async",
        taskTypeHint: "coding",
        sessionId: "session_gateway_http_rbac_operator_async",
        threadId: "thread_gateway_http_rbac_operator_async",
        suffix: "http-rbac-operator-async",
        title: "RBAC operator async task",
        instruction: "Queue a cancellable operator-owned async task.",
        objective: "Verify operator control permissions and actor audit metadata.",
        control: {
          dispatchDelayMs: 250
        }
      })
    });
    const operatorAsyncBody = operatorAsync.body as {
      task: { id: string };
    };
    assert.equal(operatorAsync.status, 202, "Expected operator async submissions to be accepted");

    let operatorRunningSeen = false;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const taskResponse = await fetchJson(`/api/tasks/${operatorAsyncBody.task.id}`, "rbac-operator-secret");
      const task = taskResponse.body as {
        status: string;
      };
      if (task.status === "running") {
        operatorRunningSeen = true;
        break;
      }
      await sleep(25);
    }
    assert.equal(operatorRunningSeen, true, "Expected RBAC operator async task to reach running state before cancellation");

    const operatorCancel = await fetchJson(`/api/tasks/${operatorAsyncBody.task.id}/cancel`, "rbac-operator-secret", {
      method: "POST"
    });
    assert.equal(operatorCancel.status, 200, "Expected operator cancellations to succeed");

    for (let attempt = 0; attempt < 80; attempt += 1) {
      const taskResponse = await fetchJson(`/api/tasks/${operatorAsyncBody.task.id}`, "rbac-operator-secret");
      const task = taskResponse.body as {
        status: string;
        result?: { status: string };
      };
      if (task.status === "cancelled") {
        assert.equal(task.result?.status, "cancelled", "Expected operator-cancelled task to report cancelled");
        break;
      }
      await sleep(25);
    }

    const operatorEvents = await fetchJson(`/api/tasks/${operatorAsyncBody.task.id}/events`, "rbac-operator-secret");
    const operatorEventLog = operatorEvents.body as {
      events: Array<{
        type: string;
        data?: {
          actorPrincipalId?: string;
        };
      }>;
    };
    assert(
      operatorEventLog.events.some((event) => event.type === "task.cancel_requested" && event.data?.actorPrincipalId === "gateway-operator"),
      "Expected operator cancellation events to record the acting principal"
    );

    const operatorRunList = await fetchJson("/api/execution-runs", "rbac-operator-secret");
    const operatorRunListBody = operatorRunList.body as {
      visibility?: { scope?: string; principalId?: string };
      summary: { total: number };
      runs: Array<{ runId: string }>;
    };
    assert.equal(operatorRunList.status, 200, "Expected operator execution-run lists to succeed");
    assert.equal(operatorRunListBody.visibility?.scope, "owned", "Expected operator execution-run lists to be ownership-scoped");
    assert.equal(operatorRunListBody.visibility?.principalId, "gateway-operator", "Expected operator execution-run lists to expose the operator principal");
    assert.equal(operatorRunListBody.summary.total, 1, "Expected operator execution-run lists to only include operator-owned runs");
    assert.equal(operatorRunListBody.runs[0]?.runId, operatorRunId, "Expected operator execution-run lists to expose the operator run");

    const operatorRunDetail = await fetchJson(`/api/execution-runs/${operatorRunId}`, "rbac-operator-secret");
    const operatorRunDetailBody = operatorRunDetail.body as {
      visibility?: { scope?: string; principalId?: string };
      run: { runId: string };
      task: { principalId?: string };
    };
    assert.equal(operatorRunDetail.status, 200, "Expected operator execution-run detail requests to succeed");
    assert.equal(operatorRunDetailBody.visibility?.scope, "owned", "Expected operator execution-run detail to be ownership-scoped");
    assert.equal(operatorRunDetailBody.run.runId, operatorRunId, "Expected operator execution-run detail to return the requested run");
    assert.equal(operatorRunDetailBody.task.principalId, "gateway-operator", "Expected operator execution-run detail to retain operator ownership");

    const operatorState = await fetchJson("/api/state", "rbac-operator-secret");
    const operatorStateBody = operatorState.body as {
      visibility: { scope: string; principalId?: string };
      taskCount: number;
      workspaceIds: string[];
      sessions: Array<{ id: string }>;
      taskControl: { asyncTaskCount: number };
      execution?: { total: number; completed: number };
    };
    assert.equal(operatorState.status, 200, "Expected operator state requests to succeed");
    assert.equal(operatorStateBody.visibility.scope, "owned", "Expected operator state to be ownership-scoped");
    assert.equal(operatorStateBody.visibility.principalId, "gateway-operator", "Expected operator state to expose the operator principal id");
    assert.equal(operatorStateBody.taskCount, 2, "Expected operator state to only include operator-owned tasks");
    assert.equal(operatorStateBody.taskControl.asyncTaskCount, 1, "Expected operator state to only include operator-owned async tasks");
    assert.equal(operatorStateBody.execution?.total, 1, "Expected operator state to only count operator-owned execution runs");
    assert.equal(operatorStateBody.execution?.completed, 1, "Expected operator state to expose the completed operator execution run");
    assert(
      operatorStateBody.sessions.some((session) => session.id === sharedSessionId),
      "Expected operator state to retain the shared session because it includes an operator-owned task"
    );
    assert(
      operatorStateBody.sessions.some((session) => session.id === "session_gateway_http_rbac_operator_async"),
      "Expected operator state to retain the operator-owned async session"
    );
    assert.equal(
      operatorStateBody.sessions.length,
      2,
      "Expected operator state session list to remain bounded to operator-owned sessions"
    );

    const viewerState = await fetchJson("/api/state", "rbac-viewer-secret");
    const viewerStateBody = viewerState.body as {
      visibility: { scope: string; principalId?: string };
      taskCount: number;
      sessions: Array<{ id: string }>;
      workspaceIds: string[];
      execution?: { total: number };
    };
    assert.equal(viewerState.status, 200, "Expected viewer state requests to succeed");
    assert.equal(viewerStateBody.visibility.scope, "owned", "Expected viewer state to be ownership-scoped");
    assert.equal(viewerStateBody.visibility.principalId, "gateway-viewer", "Expected viewer state to expose the viewer principal id");
    assert.equal(viewerStateBody.taskCount, 0, "Expected viewer state to exclude tasks owned by other principals");
    assert.equal(viewerStateBody.sessions.length, 0, "Expected viewer state to exclude sessions owned by other principals");
    assert.equal(viewerStateBody.workspaceIds.length, 0, "Expected viewer state to exclude workspaces owned by other principals");
    assert.equal(viewerStateBody.execution?.total, 0, "Expected viewer state to exclude execution runs owned by other principals");

    const operatorSharedSession = await fetchJson(`/api/sessions/${sharedSessionId}`, "rbac-operator-secret");
    const operatorSharedSessionBody = operatorSharedSession.body as {
      summary: { taskCount: number };
      tasks: Array<{ id: string }>;
      visibility?: { scope?: string; principalId?: string };
    };
    assert.equal(operatorSharedSession.status, 200, "Expected operator to inspect the shared session");
    assert.equal(operatorSharedSessionBody.summary.taskCount, 1, "Expected operator shared-session view to filter out admin-owned tasks");
    assert(
      operatorSharedSessionBody.tasks.every((task) => task.id !== adminSyncBody.task.id),
      "Expected operator shared-session snapshot to exclude admin-owned tasks"
    );
    assert.equal(
      operatorSharedSessionBody.visibility?.scope,
      "owned",
      "Expected filtered session snapshots to expose ownership-scoped visibility"
    );

    const operatorTaskDebug = await fetchJson(`/api/tasks/${operatorSyncBody.task.id}/debug`, "rbac-operator-secret");
    const operatorTaskDebugBody = operatorTaskDebug.body as {
      visibility?: { scope?: string; principalId?: string };
      executionRuns: Array<{ runId: string }>;
      anomalies: Array<{ code: string }>;
    };
    assert.equal(operatorTaskDebug.status, 200, "Expected operator task-debug requests to succeed");
    assert.equal(operatorTaskDebugBody.visibility?.scope, "owned", "Expected operator task-debug to be ownership-scoped");
    assert.equal(operatorTaskDebugBody.visibility?.principalId, "gateway-operator", "Expected operator task-debug to expose operator visibility");
    assert(
      operatorTaskDebugBody.executionRuns.some((run) => run.runId === operatorRunId),
      "Expected operator task-debug to retain the operator execution run"
    );
    assert.equal(operatorTaskDebugBody.anomalies.length, 0, "Expected healthy operator task-debug snapshots to expose zero anomalies");

    const adminSharedSession = await fetchJson(`/api/sessions/${sharedSessionId}`, "rbac-admin-secret");
    const adminSharedSessionBody = adminSharedSession.body as {
      summary: { taskCount: number };
      tasks: Array<{ id: string }>;
    };
    assert.equal(adminSharedSession.status, 200, "Expected admin to inspect the shared session");
    assert.equal(adminSharedSessionBody.summary.taskCount, 2, "Expected admin shared-session view to include both tasks");
    assert(
      adminSharedSessionBody.tasks.some((task) => task.id === adminSyncBody.task.id),
      "Expected admin shared-session snapshot to retain the admin-owned task"
    );

    const operatorWorkspace = await fetchJson("/api/workspaces/workspace_main", "rbac-operator-secret");
    const operatorWorkspaceBody = operatorWorkspace.body as {
      summary: { taskCount: number };
      tasks: Array<{ id: string }>;
      visibility?: { scope?: string; principalId?: string };
    };
    assert.equal(operatorWorkspace.status, 200, "Expected operator workspace requests to succeed");
    assert.equal(operatorWorkspaceBody.summary.taskCount, 2, "Expected operator workspace snapshots to only expose operator-owned tasks");
    assert(
      operatorWorkspaceBody.tasks.every((task) => task.id !== adminSyncBody.task.id),
      "Expected operator workspace snapshot to exclude admin-owned tasks"
    );
    assert.equal(
      operatorWorkspaceBody.visibility?.scope,
      "owned",
      "Expected filtered workspace snapshots to expose ownership-scoped visibility"
    );

    const viewerWorkspace = await fetchJson("/api/workspaces/workspace_main", "rbac-viewer-secret");
    const viewerWorkspaceBody = viewerWorkspace.body as {
      error?: { code?: string };
    };
    assert.equal(viewerWorkspace.status, 403, "Expected viewer workspace requests to be forbidden without owned resources");
    assert.equal(viewerWorkspaceBody.error?.code, "forbidden", "Expected viewer workspace denial to be forbidden");

    const viewerTaskDetail = await fetchJson(`/api/tasks/${operatorSyncBody.task.id}`, "rbac-viewer-secret");
    const viewerTaskDetailBody = viewerTaskDetail.body as {
      error?: { code?: string };
    };
    assert.equal(viewerTaskDetail.status, 403, "Expected viewer task-detail requests to be forbidden");
    assert.equal(viewerTaskDetailBody.error?.code, "forbidden", "Expected viewer task-detail denial to be forbidden");

    const operatorAdminTaskDetail = await fetchJson(`/api/tasks/${adminSyncBody.task.id}`, "rbac-operator-secret");
    const operatorAdminTaskDetailBody = operatorAdminTaskDetail.body as {
      error?: { code?: string };
    };
    assert.equal(operatorAdminTaskDetail.status, 403, "Expected operator task-detail requests for admin-owned tasks to be forbidden");
    assert.equal(operatorAdminTaskDetailBody.error?.code, "forbidden", "Expected operator admin-task denial to be forbidden");

    const viewerOperatorEvents = await fetchJson(`/api/tasks/${operatorAsyncBody.task.id}/events`, "rbac-viewer-secret");
    const viewerOperatorEventsBody = viewerOperatorEvents.body as {
      error?: { code?: string };
    };
    assert.equal(viewerOperatorEvents.status, 403, "Expected viewer task-event requests to be forbidden");
    assert.equal(viewerOperatorEventsBody.error?.code, "forbidden", "Expected viewer task-event denial to be forbidden");

    const viewerOperatorRun = await fetchJson(`/api/execution-runs/${operatorRunId}`, "rbac-viewer-secret");
    const viewerOperatorRunBody = viewerOperatorRun.body as {
      error?: { code?: string };
    };
    assert.equal(viewerOperatorRun.status, 403, "Expected viewer execution-run detail requests to be forbidden");
    assert.equal(viewerOperatorRunBody.error?.code, "forbidden", "Expected viewer execution-run denial to be forbidden");

    const viewerOperatorTaskDebug = await fetchJson(`/api/tasks/${operatorSyncBody.task.id}/debug`, "rbac-viewer-secret");
    const viewerOperatorTaskDebugBody = viewerOperatorTaskDebug.body as {
      error?: { code?: string };
    };
    assert.equal(viewerOperatorTaskDebug.status, 403, "Expected viewer task-debug requests to be forbidden");
    assert.equal(viewerOperatorTaskDebugBody.error?.code, "forbidden", "Expected viewer task-debug denial to be forbidden");

    const viewerOperatorRunDebug = await fetchJson(`/api/execution-runs/${operatorRunId}/debug`, "rbac-viewer-secret");
    const viewerOperatorRunDebugBody = viewerOperatorRunDebug.body as {
      error?: { code?: string };
    };
    assert.equal(viewerOperatorRunDebug.status, 403, "Expected viewer execution-run debug requests to be forbidden");
    assert.equal(viewerOperatorRunDebugBody.error?.code, "forbidden", "Expected viewer execution-run debug denial to be forbidden");

    const viewerFilteredTasks = await fetchJson("/api/tasks?principalId=gateway-operator", "rbac-viewer-secret");
    const viewerFilteredTaskList = viewerFilteredTasks.body as {
      error?: { code?: string };
    };
    assert.equal(viewerFilteredTasks.status, 403, "Expected viewer principalId filtering for another principal to be forbidden");
    assert.equal(viewerFilteredTaskList.error?.code, "forbidden", "Expected viewer principalId denial to be forbidden");

    const viewerV1FilteredTasks = await fetchJson("/api/v1/tasks?principalId=gateway-operator", "rbac-viewer-secret");
    const viewerV1FilteredTaskList = viewerV1FilteredTasks.body as {
      error?: { code?: string };
    };
    assert.equal(viewerV1FilteredTasks.status, 403, "Expected viewer v1 principalId filtering for another principal to be forbidden");
    assert.equal(viewerV1FilteredTaskList.error?.code, "forbidden", "Expected viewer v1 principalId denial to be forbidden");

    const operatorTasks = await fetchJson("/api/tasks", "rbac-operator-secret");
    const operatorTaskList = operatorTasks.body as Array<{ id: string }>;
    assert.equal(operatorTasks.status, 200, "Expected operator task-list requests to succeed");
    assert.equal(operatorTaskList.length, 2, "Expected operator task-list requests to only return operator-owned tasks");
    assert(
      operatorTaskList.every((task) => task.id !== adminSyncBody.task.id),
      "Expected operator task lists to exclude admin-owned tasks"
    );

    const operatorV1Tasks = await fetchJson("/api/v1/tasks?limit=1", "rbac-operator-secret");
    const operatorV1TaskList = operatorV1Tasks.body as {
      visibility?: { scope?: string; principalId?: string };
      page: { returned: number; total: number; nextCursor?: string };
      items: Array<{ id: string }>;
    };
    assert.equal(operatorV1Tasks.status, 200, "Expected operator v1 task-list requests to succeed");
    assert.equal(operatorV1TaskList.visibility?.scope, "owned", "Expected operator v1 task-list requests to be ownership-scoped");
    assert.equal(operatorV1TaskList.visibility?.principalId, "gateway-operator", "Expected operator v1 task-list requests to expose operator visibility");
    assert.equal(operatorV1TaskList.page.returned, 1, "Expected operator v1 task-list requests to honor limit");
    assert.equal(operatorV1TaskList.page.total, 2, "Expected operator v1 task-list requests to expose total counts");
    assert(operatorV1TaskList.page.nextCursor, "Expected operator v1 task-list requests to expose nextCursor");

    const operatorV1Sessions = await fetchJson("/api/v1/sessions?limit=1", "rbac-operator-secret");
    const operatorV1SessionList = operatorV1Sessions.body as {
      visibility?: { scope?: string };
      page: { returned: number; total: number };
      items: Array<{ id: string }>;
    };
    assert.equal(operatorV1Sessions.status, 200, "Expected operator v1 session-list requests to succeed");
    assert.equal(operatorV1SessionList.visibility?.scope, "owned", "Expected operator v1 session-list requests to be ownership-scoped");
    assert.equal(operatorV1SessionList.page.returned, 1, "Expected operator v1 session-list requests to honor limit");
    assert.equal(operatorV1SessionList.page.total, 2, "Expected operator v1 session-list requests to expose total counts");

    const adminFilteredTasks = await fetchJson("/api/tasks?principalId=gateway-operator", "rbac-admin-secret");
    const adminFilteredTaskList = adminFilteredTasks.body as Array<{ id: string }>;
    assert.equal(adminFilteredTasks.status, 200, "Expected admin principalId filtering to succeed");
    assert.equal(adminFilteredTaskList.length, 2, "Expected admin principalId filtering to return both operator-owned tasks");
    assert(
      adminFilteredTaskList.some((task) => task.id === operatorSyncBody.task.id),
      "Expected admin principalId filtering to retain the operator shared-session task"
    );

    const adminV1FilteredTasks = await fetchJson("/api/v1/tasks?principalId=gateway-operator&limit=1", "rbac-admin-secret");
    const adminV1FilteredTaskList = adminV1FilteredTasks.body as {
      page: { returned: number; total: number; nextCursor?: string };
      items: Array<{ id: string }>;
    };
    assert.equal(adminV1FilteredTasks.status, 200, "Expected admin v1 principalId task filtering to succeed");
    assert.equal(adminV1FilteredTaskList.page.returned, 1, "Expected admin v1 principalId task filtering to honor limit");
    assert.equal(adminV1FilteredTaskList.page.total, 2, "Expected admin v1 principalId task filtering to expose total counts");
    assert(adminV1FilteredTaskList.page.nextCursor, "Expected admin v1 principalId task filtering to expose nextCursor");

    const adminFilteredRuns = await fetchJson("/api/execution-runs?principalId=gateway-operator", "rbac-admin-secret");
    const adminFilteredRunsBody = adminFilteredRuns.body as {
      summary: { total: number };
      runs: Array<{ runId: string }>;
    };
    assert.equal(adminFilteredRuns.status, 200, "Expected admin execution-run principal filtering to succeed");
    assert.equal(adminFilteredRunsBody.summary.total, 1, "Expected admin execution-run principal filtering to return the operator run");
    assert.equal(adminFilteredRunsBody.runs[0]?.runId, operatorRunId, "Expected admin execution-run principal filtering to retain the operator run");

    const adminV1FilteredRuns = await fetchJson("/api/v1/execution-runs?principalId=gateway-operator&limit=1", "rbac-admin-secret");
    const adminV1FilteredRunsBody = adminV1FilteredRuns.body as {
      page: { returned: number; total: number };
      summary: { total: number };
      items: Array<{ runId: string }>;
    };
    assert.equal(adminV1FilteredRuns.status, 200, "Expected admin v1 execution-run principal filtering to succeed");
    assert.equal(adminV1FilteredRunsBody.page.returned, 1, "Expected admin v1 execution-run principal filtering to honor limit");
    assert.equal(adminV1FilteredRunsBody.summary.total, 1, "Expected admin v1 execution-run principal filtering to expose summary totals");
    assert.equal(adminV1FilteredRunsBody.items[0]?.runId, operatorRunId, "Expected admin v1 execution-run principal filtering to retain the operator run");

    const missingIssueId = encodeURIComponent("execution_run:missing-task:none:missing_issue");
    const operatorTriageDenied = await fetchJson(`/api/admin/issues/${missingIssueId}/triage`, "rbac-operator-secret", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        status: "acknowledged",
        note: "Operator should not be allowed to triage admin issues."
      })
    });
    const operatorTriageDeniedBody = operatorTriageDenied.body as {
      error?: { code?: string };
    };
    assert.equal(operatorTriageDenied.status, 403, "Expected operator issue triage requests to be forbidden");
    assert.equal(operatorTriageDeniedBody.error?.code, "forbidden", "Expected operator issue triage denials to be forbidden");
    const viewerTriageDenied = await fetchJson(`/api/admin/issues/${missingIssueId}/triage`, "rbac-viewer-secret", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        status: "acknowledged"
      })
    });
    const viewerTriageDeniedBody = viewerTriageDenied.body as {
      error?: { code?: string };
    };
    assert.equal(viewerTriageDenied.status, 403, "Expected viewer issue triage requests to be forbidden");
    assert.equal(viewerTriageDeniedBody.error?.code, "forbidden", "Expected viewer issue triage denials to be forbidden");
    const adminTriageMissing = await fetchJson(`/api/v1/admin/issues/${missingIssueId}/triage`, "rbac-admin-secret", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        status: "acknowledged",
        note: "Admin reaches the route and receives not_found for missing issues."
      })
    });
    const adminTriageMissingBody = adminTriageMissing.body as {
      error?: { code?: string };
    };
    assert.equal(adminTriageMissing.status, 404, "Expected admin issue triage requests for missing issues to reach the route");
    assert.equal(adminTriageMissingBody.error?.code, "not_found", "Expected missing admin issue triage requests to return not_found");

    const adminIssues = await fetchJson("/api/admin/issues", "rbac-admin-secret");
    const adminIssuesBody = adminIssues.body as {
      summary: { total: number };
      issues: Array<{ id: string }>;
    };
    assert.equal(adminIssues.status, 200, "Expected admin issue-list requests to succeed");
    assert.equal(adminIssuesBody.summary.total, 0, "Expected healthy RBAC flow to expose zero admin issues");
    assert.equal(adminIssuesBody.issues.length, 0, "Expected healthy RBAC flow to return zero admin issues");

    const adminV1Issues = await fetchJson("/api/v1/admin/issues?limit=5", "rbac-admin-secret");
    const adminV1IssuesBody = adminV1Issues.body as {
      page: { returned: number; total: number };
      summary: { total: number };
      items: Array<{ id: string }>;
    };
    assert.equal(adminV1Issues.status, 200, "Expected admin v1 issue-list requests to succeed");
    assert.equal(adminV1IssuesBody.page.returned, 0, "Expected healthy admin v1 issue-list requests to return zero items");
    assert.equal(adminV1IssuesBody.summary.total, 0, "Expected healthy admin v1 issue-list requests to expose zero summary totals");

    const operatorSessions = await fetchJson("/api/sessions", "rbac-operator-secret");
    const operatorSessionList = operatorSessions.body as Array<{ id: string }>;
    assert.equal(operatorSessions.status, 200, "Expected operator session-list requests to succeed");
    assert.equal(operatorSessionList.length, 2, "Expected operator session lists to include the shared and async sessions only");
    assert(
      operatorSessionList.some((session) => session.id === sharedSessionId) &&
      operatorSessionList.some((session) => session.id === "session_gateway_http_rbac_operator_async"),
      "Expected operator session lists to include the shared and async operator sessions"
    );

    const operatorControlState = await fetchJson("/api/control/state", "rbac-operator-secret");
    const operatorControlStateBody = operatorControlState.body as {
      visibility?: { scope?: string; principalId?: string };
      summary: { asyncTaskCount: number; cancelled: number };
    };
    assert.equal(operatorControlState.status, 200, "Expected operator control-state requests to succeed");
    assert.equal(operatorControlStateBody.visibility?.scope, "owned", "Expected operator control-state to be ownership-scoped");
    assert.equal(operatorControlStateBody.visibility?.principalId, "gateway-operator", "Expected operator control-state to expose the operator principal id");
    assert.equal(operatorControlStateBody.summary.asyncTaskCount, 1, "Expected operator control-state to only count operator-owned async tasks");
    assert(
      operatorControlStateBody.summary.cancelled >= 1,
      "Expected operator control-state to report the cancelled operator-owned async task"
    );

    const viewerAdminOverview = await fetchJson("/api/admin/overview", "rbac-viewer-secret");
    const viewerAdminOverviewBody = viewerAdminOverview.body as {
      error?: { code?: string };
    };
    assert.equal(viewerAdminOverview.status, 403, "Expected admin overview to reject viewer principals");
    assert.equal(viewerAdminOverviewBody.error?.code, "forbidden", "Expected viewer admin-overview denial to be forbidden");
    const viewerIssueAudit = await fetchJson("/api/admin/issue-audit", "rbac-viewer-secret");
    const viewerIssueAuditBody = viewerIssueAudit.body as {
      error?: { code?: string };
    };
    assert.equal(viewerIssueAudit.status, 403, "Expected issue-audit snapshots to reject viewer principals");
    assert.equal(viewerIssueAuditBody.error?.code, "forbidden", "Expected viewer issue-audit denials to be forbidden");
    const operatorIssueAudit = await fetchJson("/api/v1/admin/issue-audit/runs?limit=5", "rbac-operator-secret");
    const operatorIssueAuditBody = operatorIssueAudit.body as {
      error?: { code?: string };
    };
    assert.equal(operatorIssueAudit.status, 403, "Expected issue-audit run lists to reject operator principals");
    assert.equal(operatorIssueAuditBody.error?.code, "forbidden", "Expected operator issue-audit denials to be forbidden");

    const adminOverview = await fetchJson("/api/admin/overview", "rbac-admin-secret");
    const adminOverviewBody = adminOverview.body as {
      auth: { principalCount: number };
      principals: Array<{
        principal: { id: string };
        taskCount: number;
      }>;
    };
    assert.equal(adminOverview.status, 200, "Expected admin overview to accept admin principals");
    assert.equal(adminOverviewBody.auth.principalCount, 3, "Expected admin overview to expose all configured principals");
    assert(
      adminOverviewBody.principals.some((entry) => entry.principal.id === "gateway-operator" && entry.taskCount >= 2),
      "Expected admin overview to aggregate operator-attributed tasks"
    );
    assert(
      adminOverviewBody.principals.some((entry) => entry.principal.id === "gateway-admin" && entry.taskCount >= 1),
      "Expected admin overview to aggregate admin-attributed tasks"
    );

    return {
      operatorTaskId: operatorSyncBody.task.id,
      adminTaskId: adminSyncBody.task.id,
      operatorAsyncTaskId: operatorAsyncBody.task.id,
      operatorVisibleTaskCount: operatorTaskList.length,
      adminPrincipalCount: adminOverviewBody.auth.principalCount,
      operatorActivity: adminOverviewBody.principals.find((entry) => entry.principal.id === "gateway-operator")?.taskCount ?? 0,
      adminActivity: adminOverviewBody.principals.find((entry) => entry.principal.id === "gateway-admin")?.taskCount ?? 0
    };
  } finally {
    await handle.close();
  }
};

try {
  const defaultResult = await runGatewayApiFlow({});
  const authResult = await runGatewayApiFlow({
    auth: {
      enabled: true,
      apiKey: "engram-secret",
      headerName: "x-api-key"
    }
  });
  const rbacResult = await runGatewayRbacFlow();

  console.log(
    JSON.stringify(
      {
        verified: true,
        defaultResult,
        authResult,
        rbacResult
      },
      null,
      2
    )
  );
} finally {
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
