import type { ArtifactStore } from "@engram/core-artifacts";
import type { ExecutionAdapter, ExecutionRouter } from "@engram/core-execution";
import type { LearningStore } from "@engram/core-learning";
import type { MemoryStore } from "@engram/core-memory";
import type { ModelRegistry } from "@engram/core-models";
import type {
  SubagentConfigRegistry,
  SubagentRegistry,
  TaskOrchestrator,
  TaskPlanner
} from "@engram/core-orchestration";
import type { ApprovalContext, ApprovalDecision, ApprovalRule, RedactPattern } from "@engram/core-policies";
import type { TaskRouter } from "@engram/core-routing";
import type { SessionStore } from "@engram/core-sessions";
import type { SkillStore } from "@engram/core-skills";
import type { ToolExecutionContext, ToolRegistry } from "@engram/core-tools";
import type { WorkspaceDescriptor, WorkspaceResolver } from "@engram/core-workspace";
import type {
  ExecutionTarget,
  JsonObject,
  SessionContext,
  TaskRequest,
  TaskState,
  Timestamp
} from "@engram/shared-types";

import type { AgentLoopLLMClient } from "./agent-loop.js";

export type PolicyEngine = {
  evaluateApproval(
    context: ApprovalContext,
    extraRules?: ApprovalRule[]
  ): { decision: ApprovalDecision; matchedRule?: ApprovalRule };
  redactSensitive(
    text: string,
    extraPatterns?: RedactPattern[]
  ): { redacted: string; redactedCount: number };
};

export type PlatformClock = {
  now(): Timestamp;
};

export type PlatformIdGenerator = {
  next(prefix: string): string;
};

export type PlatformExecutionRegistry = {
  targets: ExecutionTarget[];
  adapters: Record<string, ExecutionAdapter>;
};

export type PlatformOrchestrationRegistry = {
  taskPlanner?: TaskPlanner;
  taskOrchestrator?: TaskOrchestrator;
};

export type PlatformServices = {
  clock: PlatformClock;
  ids: PlatformIdGenerator;
  taskRouter: TaskRouter;
  executionRouter: ExecutionRouter;
  execution: PlatformExecutionRegistry;
  orchestration?: PlatformOrchestrationRegistry;
  artifactStore?: ArtifactStore;
  sessionStore: SessionStore;
  learningStore?: LearningStore;
  workspaceResolver: WorkspaceResolver;
  memoryStore?: MemoryStore;
  skillStore?: SkillStore;
  toolRegistry?: ToolRegistry;
  modelRegistry?: ModelRegistry;
  policyEngine?: PolicyEngine;
  subagentRegistry?: SubagentRegistry;
  subagentConfigRegistry?: SubagentConfigRegistry;
  agentLoopClient?: AgentLoopLLMClient;
  toolContextResolver?: (input: {
    task: TaskState;
    session: SessionContext;
    workspace: WorkspaceDescriptor;
  }) => ToolExecutionContext;
  metadata?: JsonObject;
};

export type PlatformHandleTaskInput = {
  request: TaskRequest;
  depth?: number;
  lifecycleOwner?: "kernel" | "external";
  existingTask?: TaskState;
  existingSession?: SessionContext;
  existingRouting?: TaskState["routing"];
};

export type PlatformRunResult = {
  session: SessionContext;
  task: TaskState;
};
