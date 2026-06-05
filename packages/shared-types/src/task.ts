import type {
  HumanApprovalMode,
  JsonObject,
  TaskPriority,
  TaskResultStatus,
  TaskStatus,
  TaskType,
  Timestamp
} from "./common.js";
import type { ExecutionResult, ExecutionRun, ExecutionTargetKind } from "./execution.js";
import type { MemoryScope } from "./memory.js";

export type TaskOrchestrationMode = "none" | "planner" | "planner_then_execute";

export type TaskArtifactPolicy = "minimal" | "standard" | "full";

export type TaskRoutingDecision = {
  taskType: TaskType;
  requiresPlanner: boolean;
  requiresMemoryRead: boolean;
  requiresMemoryWrite: boolean;
  executionTarget?: ExecutionTargetKind | "none";
  orchestrationMode?: TaskOrchestrationMode;
  artifactPolicy: TaskArtifactPolicy;
};

export type TaskRequester = {
  source: "user" | "system" | "subagent" | "automation";
  userId?: string;
  agentId?: string;
  channelId?: string;
};

export type TaskRequest = {
  id: string;
  sessionId: string;
  threadId?: string;
  parentTaskId?: string;
  taskTypeHint?: TaskType;
  priority: TaskPriority;
  title?: string;
  instruction: string;
  objective?: string;
  requester: TaskRequester;
  workspace?: {
    workspaceId?: string;
    rootDir?: string;
    cwd?: string;
  };
  inputArtifactIds: string[];
  memoryScopeHints?: MemoryScope[];
  executionTargetHint?: ExecutionTargetKind | "none";
  constraints?: {
    approvalMode?: HumanApprovalMode;
    timeoutMs?: number;
    maxExecutionRuns?: number;
    maxPlanDepth?: number;
    maxSiblingSubagents?: number;
    maxConcurrentExecutionRuns?: number;
    maxConcurrentMemoryJobs?: number;
    sandboxProfile?: string;
    readOnly?: boolean;
  };
  metadata?: JsonObject;
  createdAt: Timestamp;
};

export type TaskStepStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "blocked"
  | "failed"
  | "cancelled";

export type TaskStepKind =
  | "analysis"
  | "execution"
  | "review"
  | "memory"
  | "handoff"
  | "subtask";

export type TaskStep = {
  id: string;
  title: string;
  kind: TaskStepKind;
  status: TaskStepStatus;
  summary?: string;
  dependsOn: string[];
  executionTarget?: ExecutionTargetKind;
  subtaskId?: string;
  startedAt?: Timestamp;
  completedAt?: Timestamp;
  error?: string;
};

export type TaskPlanStatus = "draft" | "active" | "completed" | "blocked" | "failed" | "cancelled";

export type TaskPlan = {
  id: string;
  taskId: string;
  status: TaskPlanStatus;
  mode: TaskOrchestrationMode;
  summary?: string;
  steps: TaskStep[];
  version: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
};

export type TaskResult = {
  id: string;
  taskId: string;
  status: TaskResultStatus;
  summary: string;
  finalResponse?: string;
  artifactIds: string[];
  executionRunIds: string[];
  memoryRecordIds: string[];
  outputs?: JsonObject;
  error?: {
    code?: string;
    message: string;
    retryable?: boolean;
  };
  completedAt: Timestamp;
};

export type TaskState = {
  id: string;
  sessionId: string;
  threadId?: string;
  workspaceId?: string;
  parentTaskId?: string;
  taskType: TaskType;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  request: TaskRequest;
  routing: TaskRoutingDecision;
  plan?: TaskPlan;
  activeStepId?: string;
  executionTarget?: ExecutionTargetKind;
  currentExecutionRunId?: string;
  lastExecutionResult?: ExecutionResult;
  executionRuns?: ExecutionRun[];
  artifactIds: string[];
  result?: TaskResult;
  progress?: {
    totalSteps?: number;
    completedSteps?: number;
    lastMessage?: string;
  };
  error?: {
    code?: string;
    message: string;
    retryable?: boolean;
  };
  metadata?: JsonObject;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  startedAt?: Timestamp;
  completedAt?: Timestamp;
};

export type SubagentPurpose = "analysis" | "coding" | "research" | "memory_job";

export type SubagentRunStatus = "pending" | "running" | "blocked" | "completed" | "failed" | "cancelled";

export type SubagentRun = {
  id: string;
  parentTaskId: string;
  ownerLayer: "platform" | "runtime_internal";
  purpose: SubagentPurpose;
  sessionId: string;
  threadId?: string;
  workspaceId?: string;
  executionTarget?: ExecutionTargetKind | "none";
  status: SubagentRunStatus;
  depth: number;
  metadata?: JsonObject;
  createdAt: Timestamp;
  updatedAt: Timestamp;
};
