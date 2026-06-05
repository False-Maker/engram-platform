import type {
  ExecutionAdapter,
  ExecutionDispatchInput
} from "@engram/core-execution";
import {
  createPlatformErrorEnvelope,
  toPlatformError,
  type PlatformErrorEnvelope
} from "@engram/core-platform";
import type { TaskTimelineEventType } from "@engram/core-sessions";
import { createRoutingDecision, resolveTaskType } from "@engram/core-routing";
import { createWorkspaceDescriptor } from "@engram/core-workspace";
import type {
  JsonObject,
  SessionContext,
  TaskRequest,
  TaskResult,
  TaskState
} from "@engram/shared-types";

import type {
  GatewayTaskAsyncAcceptedResponse,
  GatewayRequestAuditContext,
  GatewayTaskControlRecord,
  GatewayTaskControlStateSnapshot,
  GatewayTaskRetryInput
} from "./gateway-api-types.js";
import { installGatewayExecutionLiveCapture } from "./execution-live-capture.js";
import { mergeGatewayIssueMetadata } from "./gateway-issue-triage.js";
import { readGatewayRequestAuditContext } from "./gateway-auth.js";
import { GatewayTaskEventHub } from "./task-event-hub.js";
import {
  applyGatewayTaskControl,
  finalizeGatewayManagedTask,
  finalizeGatewayTask,
  finalizeRecoveredGatewayTask,
  markGatewayTaskCancellationRequested,
  markGatewayTaskDispatchStarted
} from "./task-lifecycle-coordinator.js";
import type { GatewayEnvironment } from "./main.js";
import { runGatewayTask } from "./main.js";

type GatewayTaskControlPlaneOptions = {
  autostart?: boolean;
  concurrency?: number;
  workerId?: string;
  eventHub?: GatewayTaskEventHub;
};

type GatewayAsyncControlInput = {
  dispatchDelayMs?: number;
};

type TaskQueueEntry = {
  request: TaskRequest;
  control: GatewayTaskControlRecord;
  cancelSignal: AbortController;
  cancelRequested: boolean;
  runtime?: {
    run: ExecutionDispatchInput["run"];
    adapter: ExecutionAdapter;
  };
};

type RetryBuildResult = {
  originalTask: TaskState;
  request: TaskRequest;
  attempt: number;
};

function buildSubmitAuditMetadata(
  request: Pick<TaskRequest, "metadata">
): Record<string, string> {
  const audit = readGatewayRequestAuditContext(request.metadata);
  if (!audit) {
    return {};
  }

  return {
    submitPrincipalId: audit.principal.id,
    submitPrincipalAuthMode: audit.principal.authMode,
    submitRequestId: audit.requestId,
    ...(audit.principal.displayName ? { submitPrincipalDisplayName: audit.principal.displayName } : {})
  };
}

function buildActorAuditMetadata(
  actor?: GatewayRequestAuditContext
): Record<string, string> {
  if (!actor) {
    return {};
  }

  return {
    actorPrincipalId: actor.principal.id,
    actorPrincipalAuthMode: actor.principal.authMode,
    actorRequestId: actor.requestId,
    ...(actor.principal.displayName ? { actorPrincipalDisplayName: actor.principal.displayName } : {})
  };
}

function withTimelineAuditMetadata(
  metadata: Record<string, string | number | boolean> | undefined,
  request: Pick<TaskRequest, "metadata">,
  actor?: GatewayRequestAuditContext
): Record<string, string | number | boolean> | undefined {
  const auditMetadata = {
    ...buildSubmitAuditMetadata(request),
    ...buildActorAuditMetadata(actor)
  };

  if (Object.keys(auditMetadata).length === 0) {
    return metadata;
  }

  return {
    ...auditMetadata,
    ...(metadata ?? {})
  };
}

function withEventAuditData(
  data: JsonObject | undefined,
  request: Pick<TaskRequest, "metadata">,
  actor?: GatewayRequestAuditContext
): JsonObject | undefined {
  const auditData = {
    ...buildSubmitAuditMetadata(request),
    ...buildActorAuditMetadata(actor)
  };

  if (Object.keys(auditData).length === 0) {
    return data;
  }

  return {
    ...auditData,
    ...(data ?? {})
  };
}

function withOptionalEventData(data: JsonObject | undefined): {
  data?: JsonObject;
} {
  return data ? { data } : {};
}

function withRoutingErrorMetadata(
  metadata: JsonObject | undefined,
  routingError: PlatformErrorEnvelope | undefined
): JsonObject | undefined {
  if (!routingError) {
    return metadata;
  }

  return mergeJsonObject(metadata, {
    gatewayRoutingError: routingError.error
  });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizePositiveInteger(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.trunc(value);
  return normalized >= 0 ? normalized : undefined;
}

function cloneJsonObject(value: JsonObject | undefined): JsonObject | undefined {
  if (!value) {
    return undefined;
  }

  return JSON.parse(JSON.stringify(value)) as JsonObject;
}

function isTerminalTaskStatus(status: TaskState["status"]): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function taskStatusToControlStatus(task: TaskState): GatewayTaskControlRecord["status"] {
  switch (task.status) {
    case "queued":
      return "queued";
    case "running":
    case "routing":
    case "planning":
    case "waiting_approval":
    case "blocked":
      return "running";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
  }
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

function createTaskTitle(request: TaskRequest): string {
  return request.title ?? request.objective ?? request.instruction.slice(0, 80);
}

function mergeJsonObject(base?: JsonObject, override?: JsonObject): JsonObject | undefined {
  if (!base && !override) {
    return undefined;
  }

  return {
    ...(base ?? {}),
    ...(override ?? {})
  };
}

export function readGatewayControl(task: TaskState): GatewayTaskControlRecord | undefined {
  const raw = isObject(task.metadata) ? task.metadata.gatewayControl : undefined;
  if (!isObject(raw) || raw.mode !== "async") {
    return undefined;
  }

  const status = raw.status;
  if (
    status !== "queued" &&
    status !== "running" &&
    status !== "cancellation_requested" &&
    status !== "completed" &&
    status !== "failed" &&
    status !== "cancelled"
  ) {
    return undefined;
  }

  const attempt = normalizePositiveInteger(typeof raw.attempt === "number" ? raw.attempt : undefined);
  const enqueuedAt = typeof raw.enqueuedAt === "string" ? raw.enqueuedAt : undefined;
  const workerId = typeof raw.workerId === "string" ? raw.workerId : undefined;

  if (!attempt || !enqueuedAt || !workerId) {
    return undefined;
  }

  const record: GatewayTaskControlRecord = {
    mode: "async",
    workerId,
    attempt,
    status,
    enqueuedAt
  };

  if (typeof raw.startedAt === "string") {
    record.startedAt = raw.startedAt;
  }
  if (typeof raw.finishedAt === "string") {
    record.finishedAt = raw.finishedAt;
  }
  if (typeof raw.retryOfTaskId === "string") {
    record.retryOfTaskId = raw.retryOfTaskId;
  }
  if (typeof raw.cancellationRequestedAt === "string") {
    record.cancellationRequestedAt = raw.cancellationRequestedAt;
  }
  if (typeof raw.cancellationReason === "string") {
    record.cancellationReason = raw.cancellationReason;
  }
  if (typeof raw.recoveredAt === "string") {
    record.recoveredAt = raw.recoveredAt;
  }
  if (typeof raw.recoveryReason === "string") {
    record.recoveryReason = raw.recoveryReason;
  }

  return record;
}

function readGatewayAsyncInput(metadata: JsonObject | undefined): GatewayAsyncControlInput {
  const raw = isObject(metadata) ? metadata.gatewayAsync : undefined;
  if (!isObject(raw)) {
    return {};
  }

  const input: GatewayAsyncControlInput = {};
  const dispatchDelayMs = normalizePositiveInteger(
    typeof raw.dispatchDelayMs === "number" ? raw.dispatchDelayMs : undefined
  );
  if (typeof dispatchDelayMs === "number") {
    input.dispatchDelayMs = dispatchDelayMs;
  }

  return input;
}

function isAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  return error.name === "AbortError" || error.message === "Async task dispatch aborted";
}

async function waitForDispatchDelay(delayMs: number | undefined, signal: AbortSignal): Promise<void> {
  if (!delayMs || delayMs <= 0) {
    return;
  }

  if (signal.aborted) {
    throw new Error("Async task dispatch aborted");
  }

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);

    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      reject(new Error("Async task dispatch aborted"));
    };

    signal.addEventListener("abort", onAbort, {
      once: true
    });
  });
}

export class GatewayTaskControlPlane {
  private readonly concurrency: number;
  private readonly workerId: string;
  private readonly eventHub: GatewayTaskEventHub | undefined;
  private readonly queue: string[] = [];
  private readonly entries = new Map<string, TaskQueueEntry>();
  private readonly activePromises = new Map<string, Promise<void>>();
  private activeCount = 0;
  private processingEnabled: boolean;
  private initialized = false;
  private accepting = true;

  constructor(
    private readonly env: GatewayEnvironment,
    options: GatewayTaskControlPlaneOptions = {}
  ) {
    this.concurrency = options.concurrency ?? 1;
    this.workerId = options.workerId ?? env.ids.next("gateway_worker");
    this.eventHub = options.eventHub;
    this.processingEnabled = options.autostart !== false;
    installGatewayExecutionLiveCapture(env, {
      ...(this.eventHub ? { eventHub: this.eventHub } : {})
    });
    this.wrapExecutionAdapters();
  }

  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    this.initialized = true;
    await this.recoverOrphanedTasks();
    await this.env.issueAuditor.hydrateLegacyRepairSummaries();
    if (this.processingEnabled) {
      this.kick();
    }
  }

  resumeProcessing() {
    this.processingEnabled = true;
    this.kick();
  }

  async shutdown(): Promise<void> {
    this.accepting = false;
    this.processingEnabled = false;

    const managedTaskIds = [...this.entries.keys()];
    await Promise.allSettled(managedTaskIds.map((taskId) => this.cancelTask(taskId, "Gateway server shutting down")));
    await Promise.allSettled([...this.activePromises.values()]);
  }

  async submitTask(request: TaskRequest, options: {
    attempt?: number;
    retryOfTaskId?: string;
    actor?: GatewayRequestAuditContext;
  } = {}): Promise<GatewayTaskAsyncAcceptedResponse> {
    await this.initialize();

    if (!this.accepting) {
      throw new Error("Gateway task control plane is not accepting new tasks");
    }

    const control: GatewayTaskControlRecord = {
      mode: "async",
      workerId: this.workerId,
      attempt: options.attempt ?? 1,
      status: "queued",
      enqueuedAt: this.env.clock.now(),
      ...(options.retryOfTaskId ? { retryOfTaskId: options.retryOfTaskId } : {})
    };

    const task = await this.persistQueuedTask(request, control, options.actor);
    const entry: TaskQueueEntry = {
      request,
      control,
      cancelSignal: new AbortController(),
      cancelRequested: false
    };

    this.entries.set(request.id, entry);
    this.queue.push(request.id);
    await this.eventHub?.emit({
      taskId: task.id,
      sessionId: task.sessionId,
      source: "gateway",
      type: "task.accepted",
      message: `Accepted "${task.title}" into the async gateway queue`,
      ...withOptionalEventData(withEventAuditData({
        queuePosition: this.resolveQueuePosition(task.id),
        attempt: control.attempt
      }, request, options.actor))
    });
    if (this.processingEnabled) {
      this.kick();
    }

    return this.buildAcceptedResponse(task, control);
  }

  async buildRetryRequest(taskId: string, input: GatewayTaskRetryInput = {}): Promise<RetryBuildResult> {
    await this.initialize();

    const originalTask = await this.env.sessionStore.getTask(taskId);
    if (!originalTask) {
      throw new Error(`Task ${taskId} not found`);
    }

    if (!isTerminalTaskStatus(originalTask.status)) {
      throw new Error(`Task ${taskId} is not in a terminal state`);
    }

    const currentControl = readGatewayControl(originalTask);
    const attempt = (currentControl?.attempt ?? 1) + 1;
    const createdAt = this.env.clock.now();
    const request = JSON.parse(JSON.stringify(originalTask.request)) as TaskRequest;
    request.id = this.env.ids.next("task");
    request.createdAt = createdAt;
    request.parentTaskId = originalTask.id;

    const metadata = cloneJsonObject(request.metadata);
    const asyncInput = readGatewayAsyncInput(metadata);
    if (input.control?.dispatchDelayMs !== undefined) {
      asyncInput.dispatchDelayMs = input.control.dispatchDelayMs;
    }

    const nextMetadata = mergeJsonObject(metadata, {
      gatewayAsync: asyncInput
    });
    if (nextMetadata) {
      request.metadata = nextMetadata;
    } else {
      delete request.metadata;
    }

    request.title = `Retry ${attempt}: ${createTaskTitle(originalTask.request)}`;

    return {
      originalTask,
      request,
      attempt
    };
  }

  async retryTask(
    taskId: string,
    input: GatewayTaskRetryInput = {},
    actor?: GatewayRequestAuditContext
  ): Promise<GatewayTaskAsyncAcceptedResponse> {
    const retry = await this.buildRetryRequest(taskId, input);
    await this.appendTimeline(
      retry.originalTask,
      "task_retried",
      `Queued retry task ${retry.request.id} for "${retry.originalTask.title}"`,
      {
        retryTaskId: retry.request.id,
        attempt: retry.attempt
      },
      actor
    );
    await this.eventHub?.emit({
      taskId: retry.originalTask.id,
      sessionId: retry.originalTask.sessionId,
      source: "gateway",
      type: "task.retry_queued",
      message: `Queued retry task ${retry.request.id} for "${retry.originalTask.title}"`,
      ...withOptionalEventData(withEventAuditData({
        retryTaskId: retry.request.id,
        attempt: retry.attempt
      }, retry.originalTask.request, actor))
    });

    return this.submitTask(retry.request, {
      attempt: retry.attempt,
      retryOfTaskId: retry.originalTask.id,
      ...(actor ? { actor } : {})
    });
  }

  async cancelTask(
    taskId: string,
    reason = "Cancellation requested",
    actor?: GatewayRequestAuditContext
  ): Promise<TaskState> {
    await this.initialize();

    const task = await this.env.sessionStore.getTask(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }

    const control = readGatewayControl(task);
    if (!control) {
      throw new Error(`Task ${taskId} is not managed by the async control plane`);
    }

    if (isTerminalTaskStatus(task.status)) {
      return task;
    }

    const entry = this.entries.get(taskId);
    if (!entry) {
      throw new Error(`Task ${taskId} is not owned by the active gateway worker`);
    }

    const now = this.env.clock.now();
    entry.cancelRequested = true;

    if (control.status === "queued") {
      entry.cancelSignal.abort(reason);
      this.removeFromQueue(taskId);
      const cancelled = this.finalizeTask(task, {
        control: {
          ...control,
          status: "cancelled",
          finishedAt: now,
          cancellationRequestedAt: now,
          cancellationReason: reason
        },
        status: "cancelled",
        resultStatus: "cancelled",
        summary: "Task cancelled before dispatch.",
        error: {
          code: "task_cancelled",
          message: reason,
          retryable: true
        }
      });
      await this.persistTerminalTask(cancelled, {
        timelineEventType: "task_cancelled",
        timelineMessage: reason,
        timelineMetadata: {
          phase: "queued"
        },
        gatewayEventType: "task.cancelled",
        gatewayMessage: reason,
        gatewayEventData: {
          phase: "queued"
        },
        ...(actor ? { actor } : {})
      });
      return cancelled;
    }

    const updated = markGatewayTaskCancellationRequested(task, {
      control: {
        ...control,
        status: "cancellation_requested",
        cancellationRequestedAt: now,
        cancellationReason: reason
      },
      now,
      reason
    });

    await this.env.sessionStore.attachTaskState(updated);
    await this.publishLifecycleTransition(updated, {
      timelineEventType: "task_cancel_requested",
      timelineMessage: reason,
      timelineMetadata: {
        phase: entry.runtime ? "execution" : "dispatch"
      },
      gatewayEventType: "task.cancel_requested",
      gatewayMessage: reason,
      gatewayEventData: {
        phase: entry.runtime ? "execution" : "dispatch"
      },
      ...(actor ? { actor } : {})
    });

    if (!entry.runtime) {
      entry.cancelSignal.abort(reason);
      return updated;
    }

    if (!entry.runtime.adapter.cancel) {
      throw new Error(`Task ${taskId} is running on a non-cancellable execution adapter`);
    }

    await entry.runtime.adapter.cancel(entry.runtime.run);
    return updated;
  }

  async inspect(): Promise<GatewayTaskControlStateSnapshot> {
    await this.initialize();

    const tasks = await this.env.sessionStore.listTasks();
    const asyncTasks = tasks
      .map((task) => ({
        task,
        control: readGatewayControl(task)
      }))
      .filter((entry): entry is { task: TaskState; control: GatewayTaskControlRecord } => Boolean(entry.control));

    const summary = {
      processingEnabled: this.processingEnabled,
      concurrency: this.concurrency,
      queued: 0,
      running: 0,
      cancellationRequested: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      recovered: 0,
      asyncTaskCount: asyncTasks.length
    };

    const activeTasks: GatewayTaskControlStateSnapshot["activeTasks"] = [];
    const recentlyRecovered: GatewayTaskControlStateSnapshot["recentlyRecovered"] = [];

    for (const entry of asyncTasks) {
      switch (entry.control.status) {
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

      if (entry.control.recoveredAt) {
        summary.recovered += 1;
        recentlyRecovered.push({
          taskId: entry.task.id,
          title: entry.task.title,
          sessionId: entry.task.sessionId,
          recoveredAt: entry.control.recoveredAt,
          status: entry.control.status,
          ...(entry.control.recoveryReason ? { recoveryReason: entry.control.recoveryReason } : {})
        });
      }

      if (!isTerminalTaskStatus(entry.task.status)) {
        const queuePosition = this.queue.indexOf(entry.task.id);
        activeTasks.push({
          taskId: entry.task.id,
          title: entry.task.title,
          sessionId: entry.task.sessionId,
          ...(entry.task.workspaceId ? { workspaceId: entry.task.workspaceId } : {}),
          status: entry.control.status,
          attempt: entry.control.attempt,
          ...(entry.control.retryOfTaskId ? { retryOfTaskId: entry.control.retryOfTaskId } : {}),
          ...(queuePosition >= 0 ? { queuePosition: queuePosition + 1 } : {}),
          enqueuedAt: entry.control.enqueuedAt,
          ...(entry.control.startedAt ? { startedAt: entry.control.startedAt } : {}),
          ...(entry.control.cancellationRequestedAt
            ? { cancellationRequestedAt: entry.control.cancellationRequestedAt }
            : {}),
          updatedAt: entry.task.updatedAt
        });
      }
    }

    recentlyRecovered.sort((left, right) => right.recoveredAt.localeCompare(left.recoveredAt));

    return {
      summary,
      activeTasks,
      recentlyRecovered: recentlyRecovered.slice(0, 10)
    };
  }

  private buildAcceptedResponse(
    task: TaskState,
    control: GatewayTaskControlRecord
  ): GatewayTaskAsyncAcceptedResponse {
    return {
      accepted: true,
      mode: "async",
      task,
      control,
      queuePosition: this.resolveQueuePosition(task.id),
      links: {
        task: `/api/tasks/${task.id}`,
        cancel: `/api/tasks/${task.id}/cancel`,
        retry: `/api/tasks/${task.id}/retry`,
        timeline: `/api/tasks/${task.id}/timeline`,
        artifacts: `/api/tasks/${task.id}/artifacts`
      }
    };
  }

  private resolveQueuePosition(taskId: string): number {
    const index = this.queue.indexOf(taskId);
    return index >= 0 ? index + 1 : 0;
  }

  private removeFromQueue(taskId: string) {
    const index = this.queue.indexOf(taskId);
    if (index >= 0) {
      this.queue.splice(index, 1);
    }
  }

  private kick() {
    queueMicrotask(() => {
      void this.pumpQueue();
    });
  }

  private async pumpQueue(): Promise<void> {
    if (!this.processingEnabled) {
      return;
    }

    while (this.activeCount < this.concurrency) {
      const taskId = this.queue.shift();
      if (!taskId) {
        return;
      }

      const entry = this.entries.get(taskId);
      if (!entry) {
        continue;
      }

      this.activeCount += 1;
      const promise = this.executeEntry(entry).finally(() => {
        this.activeCount -= 1;
        this.entries.delete(taskId);
        this.activePromises.delete(taskId);
        if (this.processingEnabled) {
          this.kick();
        }
      });
      this.activePromises.set(taskId, promise);
    }
  }

  private async executeEntry(entry: TaskQueueEntry): Promise<void> {
    const taskId = entry.request.id;
    const existing = await this.env.sessionStore.getTask(taskId);
    if (!existing) {
      return;
    }

    const dispatchDelayMs = readGatewayAsyncInput(entry.request.metadata).dispatchDelayMs;
    const startedAt = this.env.clock.now();
    const runningTask = markGatewayTaskDispatchStarted(existing, {
      control: {
        ...entry.control,
        status: "running",
        startedAt
      },
      startedAt,
      message: "Task accepted by the async gateway worker"
    });

    await this.env.sessionStore.attachTaskState(runningTask);
    await this.publishLifecycleTransition(runningTask, {
      timelineEventType: "task_dispatch_started",
      timelineMessage: `Async worker ${this.workerId} started dispatch for "${runningTask.title}"`,
      timelineMetadata: {
        workerId: this.workerId,
        ...(dispatchDelayMs ? { dispatchDelayMs } : {})
      },
      gatewayEventType: "task.dispatch_started",
      gatewayMessage: `Async worker ${this.workerId} started dispatch for "${runningTask.title}"`,
      gatewayEventData: {
        workerId: this.workerId,
        ...(dispatchDelayMs ? { dispatchDelayMs } : {})
      }
    });

    try {
      await waitForDispatchDelay(dispatchDelayMs, entry.cancelSignal.signal);
      const result = await runGatewayTask(this.env, entry.request, {
        lifecycleOwner: "external",
        existingTask: runningTask
      });
      const current = (await this.env.sessionStore.getTask(taskId)) ?? result.task;
      const currentControl = readGatewayControl(current) ?? {
        ...entry.control,
        status: taskStatusToControlStatus(result.task),
        enqueuedAt: entry.control.enqueuedAt,
        startedAt
      };
      const finishedAt = this.env.clock.now();
      const merged = finalizeGatewayManagedTask(result.task, {
        control: {
          ...currentControl,
          status: taskStatusToControlStatus(result.task),
          finishedAt
        },
        finishedAt
      });
      const preserved = mergeGatewayIssueMetadata(current, merged);

      await this.env.sessionStore.attachTaskState(preserved);
      await this.eventHub?.ingestTask(preserved);
    } catch (error) {
      const stored = await this.env.sessionStore.getTask(taskId);
      if (!stored) {
        return;
      }

      if (entry.cancelRequested || isAbortError(error)) {
        const cancelled = this.finalizeTask(stored, {
          control: {
            ...(readGatewayControl(stored) ?? entry.control),
            status: "cancelled",
            finishedAt: this.env.clock.now(),
            cancellationRequestedAt: readGatewayControl(stored)?.cancellationRequestedAt ?? this.env.clock.now(),
            cancellationReason: readGatewayControl(stored)?.cancellationReason ?? "Task cancellation completed"
          },
          status: "cancelled",
          resultStatus: "cancelled",
          summary: "Task cancelled before execution completed.",
          error: {
            code: "task_cancelled",
            message: error instanceof Error ? error.message : "Task cancelled",
            retryable: true
          }
        });
        await this.persistTerminalTask(cancelled, {
          timelineEventType: "task_cancelled",
          timelineMessage: cancelled.result?.summary ?? "Task cancelled",
          timelineMetadata: {
            phase: stored.currentExecutionRunId ? "execution" : "dispatch"
          },
          gatewayEventType: "task.cancelled",
          gatewayMessage: cancelled.result?.summary ?? "Task cancelled",
          gatewayEventData: {
            phase: stored.currentExecutionRunId ? "execution" : "dispatch"
          }
        });
        return;
      }

      const platformError = toPlatformError(error, {
        code: stored.currentExecutionRunId ? "EXECUTION_FAILED" : "INTERNAL_ERROR",
        message: "Async gateway task dispatch failed"
      });

      const failed = this.finalizeTask(stored, {
        control: {
          ...(readGatewayControl(stored) ?? entry.control),
          status: "failed",
          finishedAt: this.env.clock.now()
        },
        status: "failed",
        resultStatus: "failed",
        summary: platformError.message,
        error: {
          code: platformError.code,
          message: platformError.message,
          retryable: true
        }
      });
      await this.persistTerminalTask(failed, {
        timelineEventType: "task_failed",
        timelineMessage: failed.result?.summary ?? "Task failed",
        timelineMetadata: {
          phase: stored.currentExecutionRunId ? "execution" : "dispatch"
        },
        gatewayEventType: "task.failed",
        gatewayMessage: failed.result?.summary ?? "Task failed",
        gatewayEventData: {
          phase: stored.currentExecutionRunId ? "execution" : "dispatch"
        }
      });
    }
  }

  private finalizeTask(
    task: TaskState,
    input: {
      control: GatewayTaskControlRecord;
      status: TaskState["status"];
      resultStatus: TaskResult["status"];
      summary: string;
      error?: TaskState["error"];
    }
  ): TaskState {
    const now = this.env.clock.now();
    return finalizeGatewayTask(task, {
      control: input.control,
      status: input.status,
      resultStatus: input.resultStatus,
      summary: input.summary,
      now,
      nextResultId: this.env.ids.next("task_result"),
      ...(input.error ? { error: input.error } : {})
    });
  }

  private async recoverOrphanedTasks(): Promise<void> {
    const tasks = await this.env.sessionStore.listTasks();
    for (const task of tasks) {
      const control = readGatewayControl(task);
      if (!control || isTerminalTaskStatus(task.status)) {
        continue;
      }

      const recoveredAt = this.env.clock.now();
      const recovered = finalizeRecoveredGatewayTask(task, {
        control: {
          ...control,
          status: "failed",
          finishedAt: recoveredAt,
          recoveredAt,
          recoveryReason: "gateway_worker_restart"
        },
        summary: "Async task was left in progress when the gateway worker restarted.",
        now: recoveredAt,
        nextResultId: this.env.ids.next("task_result"),
        error: {
          code: "async_task_recovered",
          message: "Async task was left in progress when the gateway worker restarted.",
          retryable: true
        }
      });
      await this.persistTerminalTask(recovered, {
        timelineEventType: "task_recovered",
        timelineMessage: `Recovered in-flight async task "${recovered.title}" after worker restart`,
        timelineMetadata: {
          previousStatus: control.status
        },
        gatewayEventType: "task.recovered",
        gatewayMessage: `Recovered in-flight async task "${recovered.title}" after worker restart`,
        gatewayEventData: {
          previousStatus: control.status
        },
        additionalTimelineEvents: [
          {
            eventType: "task_failed",
            message: recovered.result?.summary ?? "Task failed",
            metadata: {
              phase: "recovery"
            }
          }
        ]
      });
    }
  }

  private async persistQueuedTask(
    request: TaskRequest,
    control: GatewayTaskControlRecord,
    actor?: GatewayRequestAuditContext
  ): Promise<TaskState> {
    const workspaceInput = createWorkspaceDescriptor({});
    if (request.workspace?.workspaceId) {
      workspaceInput.workspaceId = request.workspace.workspaceId;
    }
    if (request.workspace?.rootDir) {
      workspaceInput.rootDir = request.workspace.rootDir;
    }
    if (request.workspace?.cwd) {
      workspaceInput.cwd = request.workspace.cwd;
    }
    if (request.constraints?.sandboxProfile) {
      workspaceInput.sandboxProfile = request.constraints.sandboxProfile;
    }

    const workspace = await this.env.services.workspaceResolver.resolve(workspaceInput);
    const existingSession = await this.env.sessionStore.get(request.sessionId);
    const session: SessionContext = existingSession ?? {
      id: request.sessionId,
      threadId: request.threadId ?? this.env.ids.next("thread"),
      source: toSessionSource(request),
      memoryScopeOrder: request.memoryScopeHints ?? ["task", "session", "workspace", "user"],
      approvalMode: request.constraints?.approvalMode ?? "inherit",
      createdAt: this.env.clock.now(),
      updatedAt: this.env.clock.now()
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

    session.activeTaskId = request.id;
    session.updatedAt = this.env.clock.now();
    await this.env.sessionStore.upsert(session);

    const taskType = resolveTaskType(request);
    const requestAudit = readGatewayRequestAuditContext(request.metadata);
    let routingError: PlatformErrorEnvelope | undefined;
    const routing = await this.env.services.taskRouter.route({
      request,
      availableExecutionTargets: this.env.services.execution.targets.map((target) => target.kind)
    }).catch((error: unknown) => {
      const platformError = toPlatformError(error, {
        code: "ROUTING_FAILED",
        message: `Failed to route task ${request.id}`
      });
      routingError = createPlatformErrorEnvelope(
        platformError.code,
        platformError.message,
        requestAudit?.requestId
      );
      return createRoutingDecision(taskType);
    });

    const task: TaskState = {
      id: request.id,
      sessionId: session.id,
      threadId: session.threadId,
      taskType,
      title: createTaskTitle(request),
      status: "queued",
      priority: request.priority,
      request,
      routing,
      artifactIds: [],
      executionRuns: [],
      createdAt: request.createdAt,
      updatedAt: this.env.clock.now(),
      progress: {
        totalSteps: routing.executionTarget && routing.executionTarget !== "none" ? 1 : 0,
        completedSteps: 0,
        lastMessage: "Task queued for asynchronous dispatch"
      },
      ...(withRoutingErrorMetadata(undefined, routingError)
        ? { metadata: withRoutingErrorMetadata(undefined, routingError)! }
        : {})
    };

    if (request.parentTaskId) {
      task.parentTaskId = request.parentTaskId;
    }
    if (workspace.workspaceId) {
      task.workspaceId = workspace.workspaceId;
    }

    const queuedTask = applyGatewayTaskControl(task, control);

    await this.env.sessionStore.bindTask({
      sessionId: session.id,
      taskId: queuedTask.id,
      ...(queuedTask.threadId ? { threadId: queuedTask.threadId } : {})
    });
    await this.env.sessionStore.attachTaskState(queuedTask);
    await this.appendTimeline(
      queuedTask,
      "task_created",
      `Task "${queuedTask.title}" created with routing mode ${routing.orchestrationMode ?? "none"}`,
      {
        taskType,
        requiresPlanner: routing.requiresPlanner,
        executionTarget: routing.executionTarget ?? "none"
      },
      actor
    );
    await this.appendTimeline(
      queuedTask,
      "task_queued",
      `Queued "${queuedTask.title}" for asynchronous dispatch`,
      {
        attempt: control.attempt,
        ...(control.retryOfTaskId ? { retryOfTaskId: control.retryOfTaskId } : {})
      },
      actor
    );
    await this.eventHub?.emit({
      taskId: queuedTask.id,
      sessionId: queuedTask.sessionId,
      source: "gateway",
      type: "task.queued",
      message: `Queued "${queuedTask.title}" for asynchronous dispatch`,
      ...withOptionalEventData(withEventAuditData({
        attempt: control.attempt,
        ...(control.retryOfTaskId ? { retryOfTaskId: control.retryOfTaskId } : {})
      }, request, actor))
    });

    return queuedTask;
  }

  private async appendTimeline(
    task: Pick<TaskState, "id" | "sessionId" | "threadId" | "workspaceId" | "title" | "request">,
    eventType: TaskTimelineEventType,
    message: string,
    metadata?: Record<string, string | number | boolean>,
    actor?: GatewayRequestAuditContext
  ): Promise<void> {
    const nextMetadata = withTimelineAuditMetadata(metadata, task.request, actor);
    const timelineEvent = {
      id: this.env.ids.next("timeline"),
      taskId: task.id,
      sessionId: task.sessionId,
      eventType,
      message,
      createdAt: this.env.clock.now(),
      ...(task.threadId ? { threadId: task.threadId } : {}),
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {})
    };

    await this.env.sessionStore.appendTimeline({
      ...timelineEvent,
      ...(nextMetadata ? { metadata: nextMetadata } : {})
    });
  }

  private buildTaskCompletedMetadata(task: TaskState): Record<string, string | number | boolean> {
    return {
      status: task.result?.status ?? task.status,
      artifactCount: task.result?.artifactIds.length ?? 0,
      memoryRecordCount: task.result?.memoryRecordIds.length ?? 0
    };
  }

  private async publishLifecycleTransition(
    task: Pick<TaskState, "id" | "sessionId" | "threadId" | "workspaceId" | "title" | "request">,
    input: {
      timelineEventType: TaskTimelineEventType;
      timelineMessage: string;
      timelineMetadata?: Record<string, string | number | boolean>;
      gatewayEventType: string;
      gatewayMessage: string;
      gatewayEventData?: JsonObject;
      terminal?: boolean;
      actor?: GatewayRequestAuditContext;
    }
  ): Promise<void> {
    await this.appendTimeline(
      task,
      input.timelineEventType,
      input.timelineMessage,
      input.timelineMetadata,
      input.actor
    );
    await this.eventHub?.emit({
      taskId: task.id,
      sessionId: task.sessionId,
      source: "gateway",
      type: input.gatewayEventType,
      message: input.gatewayMessage,
      ...(typeof input.terminal === "boolean" ? { terminal: input.terminal } : {}),
      ...withOptionalEventData(withEventAuditData(input.gatewayEventData, task.request, input.actor))
    });
  }

  private async persistTerminalTask(
    task: TaskState,
    input: {
      timelineEventType: TaskTimelineEventType;
      timelineMessage: string;
      timelineMetadata?: Record<string, string | number | boolean>;
      gatewayEventType: string;
      gatewayMessage: string;
      gatewayEventData?: JsonObject;
      additionalTimelineEvents?: Array<{
        eventType: TaskTimelineEventType;
        message: string;
        metadata?: Record<string, string | number | boolean>;
      }>;
      actor?: GatewayRequestAuditContext;
    }
  ): Promise<void> {
    await this.env.sessionStore.attachTaskState(task);
    await this.appendTimeline(
      task,
      input.timelineEventType,
      input.timelineMessage,
      input.timelineMetadata,
      input.actor
    );
    for (const event of input.additionalTimelineEvents ?? []) {
      await this.appendTimeline(
        task,
        event.eventType,
        event.message,
        event.metadata,
        input.actor
      );
    }
    await this.appendTimeline(
      task,
      "task_completed",
      `Task "${task.title}" completed with status ${task.result?.status ?? task.status}`,
      this.buildTaskCompletedMetadata(task),
      input.actor
    );
    await this.eventHub?.emit({
      taskId: task.id,
      sessionId: task.sessionId,
      source: "gateway",
      type: input.gatewayEventType,
      message: input.gatewayMessage,
      ...withOptionalEventData(withEventAuditData(input.gatewayEventData, task.request, input.actor))
    });
    await this.eventHub?.ingestTask(task);
  }

  private wrapExecutionAdapters() {
    for (const [kind, adapter] of Object.entries(this.env.services.execution.adapters)) {
      const wrapped: ExecutionAdapter = {
        targetKind: adapter.targetKind,
        execute: async (input) => {
          const entry = this.entries.get(input.task.id);

          if (entry) {
            entry.runtime = {
              run: input.run,
              adapter
            };
          }

          try {
            return await adapter.execute(input);
          } finally {
            if (entry) {
              delete entry.runtime;
            }
          }
        }
      };

      if (adapter.cancel) {
        wrapped.cancel = async (run) => adapter.cancel!(run);
      }

      if (adapter.resume) {
        wrapped.resume = async (input) => adapter.resume!(input);
      }

      this.env.services.execution.adapters[kind] = wrapped;
    }
  }
}
