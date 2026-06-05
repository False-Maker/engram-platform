import type {
  JsonObject,
  TaskResult,
  TaskState
} from "@engram/shared-types";

import type {
  GatewayTaskControlRecord
} from "./gateway-api-types.js";

export type GatewayTaskDispatchStartedInput = {
  control: GatewayTaskControlRecord;
  startedAt: string;
  message: string;
};

export type GatewayTaskCancellationRequestedInput = {
  control: GatewayTaskControlRecord;
  now: string;
  reason: string;
};

export type GatewayTaskTerminalResultInput = {
  resultStatus: TaskResult["status"];
  summary: string;
  now: string;
  nextResultId: string;
};

export type GatewayTaskTerminalStateInput = GatewayTaskTerminalResultInput & {
  control: GatewayTaskControlRecord;
  status: TaskState["status"];
  error?: TaskState["error"];
};

export type GatewayManagedTaskFinalizationInput = {
  control: GatewayTaskControlRecord;
  finishedAt: string;
};

type GatewayTaskLifecyclePatch = {
  control: GatewayTaskControlRecord;
  updatedAt?: string;
  status?: TaskState["status"];
  completedAt?: string;
  result?: TaskResult;
  lastMessage?: string;
  error?: TaskState["error"];
  clearError?: boolean;
};

function mergeJsonObject(base?: JsonObject, override?: JsonObject): JsonObject | undefined {
  if (!base && !override) {
    return undefined;
  }

  return {
    ...(base ?? {}),
    ...(override ?? {})
  };
}

function applyGatewayTaskLifecyclePatch(
  task: TaskState,
  patch: GatewayTaskLifecyclePatch
): TaskState {
  const next = applyGatewayTaskControl(task, patch.control);

  if (patch.status) {
    next.status = patch.status;
  }
  if (patch.updatedAt) {
    next.updatedAt = patch.updatedAt;
  }
  if (patch.completedAt !== undefined) {
    next.completedAt = patch.completedAt;
  }
  if (patch.result) {
    next.result = patch.result;
  }
  if (patch.lastMessage !== undefined) {
    next.progress = {
      ...(next.progress ?? {}),
      lastMessage: patch.lastMessage
    };
  }
  if (patch.error) {
    next.error = patch.error;
  } else if (patch.clearError) {
    delete next.error;
  }

  return next;
}

export function applyGatewayTaskControl(
  task: TaskState,
  control: GatewayTaskControlRecord
): TaskState {
  const metadata = mergeJsonObject(task.metadata, {
    gatewayControl: control
  });

  const next: TaskState = {
    ...task
  };

  if (metadata) {
    next.metadata = metadata;
  }

  return next;
}

export function buildGatewayTaskTerminalResult(
  task: TaskState,
  input: GatewayTaskTerminalResultInput
): TaskResult {
  return {
    id: input.nextResultId,
    taskId: task.id,
    status: input.resultStatus,
    summary: input.summary,
    artifactIds: [],
    executionRunIds: [],
    memoryRecordIds: [],
    completedAt: input.now
  };
}

export function markGatewayTaskDispatchStarted(
  task: TaskState,
  input: GatewayTaskDispatchStartedInput
): TaskState {
  return applyGatewayTaskLifecyclePatch(task, {
    control: input.control,
    status: "running",
    updatedAt: input.startedAt,
    lastMessage: input.message
  });
}

export function markGatewayTaskCancellationRequested(
  task: TaskState,
  input: GatewayTaskCancellationRequestedInput
): TaskState {
  return applyGatewayTaskLifecyclePatch(task, {
    control: input.control,
    updatedAt: input.now,
    lastMessage: input.reason
  });
}

export function finalizeGatewayTask(
  task: TaskState,
  input: GatewayTaskTerminalStateInput
): TaskState {
  return applyGatewayTaskLifecyclePatch(task, {
    control: input.control,
    status: input.status,
    updatedAt: input.now,
    completedAt: input.now,
    result: buildGatewayTaskTerminalResult(task, input),
    lastMessage: input.summary,
    ...(input.error ? { error: input.error } : { clearError: true })
  });
}

export function finalizeRecoveredGatewayTask(
  task: TaskState,
  input: Omit<GatewayTaskTerminalStateInput, "status" | "resultStatus">
): TaskState {
  return finalizeGatewayTask(task, {
    ...input,
    status: "failed",
    resultStatus: "failed"
  });
}

export function finalizeGatewayManagedTask(
  task: TaskState,
  input: GatewayManagedTaskFinalizationInput
): TaskState {
  return applyGatewayTaskLifecyclePatch(task, {
    control: input.control,
    updatedAt: input.finishedAt,
    ...(!task.completedAt && (
      task.status === "completed"
      || task.status === "failed"
      || task.status === "cancelled"
    )
      ? { completedAt: input.finishedAt }
      : {})
  });
}
