import type { Artifact } from "./artifact.js";
import type { HumanApprovalMode, JsonObject, Timestamp } from "./common.js";

export type ExecutionTargetKind = "opencode" | "acp";

export type ExecutionCapability =
  | "shell"
  | "filesystem"
  | "patch"
  | "todo"
  | "mcp"
  | "streaming"
  | "resumable_session";

export type ExecutionTarget = {
  id: string;
  kind: ExecutionTargetKind;
  displayName: string;
  adapter: string;
  runtimeService?: string;
  capabilities: ExecutionCapability[];
  sandboxProfile?: string;
  approvalMode?: HumanApprovalMode;
  supportsStreaming: boolean;
  supportsResumableSessions: boolean;
};

export type ExecutionRunStatus =
  | "queued"
  | "starting"
  | "running"
  | "waiting_approval"
  | "completed"
  | "failed"
  | "cancelled"
  | "timed_out";

export type ExecutionResultStatus =
  | "success"
  | "partial"
  | "failed"
  | "cancelled"
  | "timed_out";

export type ExecutionFileChangeKind = "add" | "update" | "delete";

export type ExecutionFileChange = {
  path: string;
  kind: ExecutionFileChangeKind;
};

export type ExecutionEventType =
  | "status"
  | "stdout"
  | "stderr"
  | "reasoning"
  | "todo"
  | "tool"
  | "approval"
  | "diff";

export type ExecutionEvent = {
  type: ExecutionEventType;
  message: string;
  timestamp: Timestamp;
  data?: JsonObject;
};

export type ExecutionUsage = {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
};

export type ExecutionResult = {
  runId: string;
  status: ExecutionResultStatus;
  summary: string;
  finalResponse?: string;
  exitCode?: number;
  aggregatedOutput?: string;
  fileChanges: ExecutionFileChange[];
  artifacts: Artifact[];
  events: ExecutionEvent[];
  usage?: ExecutionUsage;
  startedAt?: Timestamp;
  completedAt: Timestamp;
};

export type ExecutionRunLiveState = {
  capturedEventCount: number;
  truncated: boolean;
  lastEventAt?: Timestamp;
  events: ExecutionEvent[];
};

export type ExecutionRunApprovalRequest = {
  mode: HumanApprovalMode;
  required: boolean;
  status: "pending" | "approved" | "rejected";
  requestedAt?: Timestamp;
  decidedAt?: Timestamp;
  reason?: string;
  requestedBy?: string;
};

export type ExecutionRunTimeoutPolicy = {
  timeoutMs?: number;
  startedAt?: Timestamp;
  deadlineAt?: Timestamp;
  timedOutAt?: Timestamp;
};

export type ExecutionRunCancellationState = {
  token?: string;
  requested: boolean;
  requestedAt?: Timestamp;
  requestedBy?: string;
  reason?: string;
 };

export type ExecutionRun = {
  id: string;
  taskId: string;
  sessionId: string;
  threadId?: string;
  planStepId?: string;
  target: ExecutionTarget;
  status: ExecutionRunStatus;
  runtimeSessionId?: string;
  runtimeRunId?: string;
  workingDirectory?: string;
  input: {
    prompt: string;
    inputArtifactIds: string[];
    modelId?: string;
    memoryBundleInjected?: boolean;
    timeoutMs?: number;
    cancellationToken?: string;
  };
  approvalMode: HumanApprovalMode;
  retryCount: number;
  metadata?: JsonObject;
  startedAt?: Timestamp;
  updatedAt: Timestamp;
  completedAt?: Timestamp;
  live?: ExecutionRunLiveState;
  approval?: ExecutionRunApprovalRequest;
  timeout?: ExecutionRunTimeoutPolicy;
  cancellation?: ExecutionRunCancellationState;
  result?: ExecutionResult;
};
