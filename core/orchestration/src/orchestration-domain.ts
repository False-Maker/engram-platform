import type {
  ExecutionTarget,
  ExecutionTargetKind,
  HumanApprovalMode,
  JsonObject,
  MemoryBundle,
  SkillSnapshot,
  TaskPlan,
  TaskResultStatus,
  TaskState,
  Timestamp
} from "@engram/shared-types";

import type {
  PlannerAvailableTool,
  PlannerConversationMessage
} from "./task-planner.js";

export type OrchestrationPlannerKind = "heuristic" | "llm";

export type OrchestrationEvent = {
  type: string;
  message: string;
  timestamp: string;
  data?: JsonObject;
};

export type OrchestrationWorkspaceContext = {
  workspaceId?: string;
  rootDir?: string;
  cwd?: string;
  sandboxProfile?: string;
  readOnly: boolean;
  hasWritableRoot: boolean;
};

export type OrchestrationRuntimeContext = {
  availableExecutionTargets: ExecutionTarget[];
  preferredExecutionTarget?: ExecutionTargetKind | "none";
  approvalMode: HumanApprovalMode;
  maxPlanDepth: number;
  maxExecutionRuns: number;
  maxSiblingSubagents?: number;
  maxConcurrentExecutionRuns?: number;
  maxConcurrentMemoryJobs?: number;
  agentLoopAvailable: boolean;
};

export type OrchestrationRecallSummary = {
  matchedRecordIds: string[];
  recalledSkillIds: string[];
  learningHighlights: string[];
  learningWarnings: string[];
  recommendedActions: string[];
};

export type OrchestrationAdvisorySeverity = "info" | "warning" | "blocking";

export type OrchestrationAdvisory = {
  code: string;
  severity: OrchestrationAdvisorySeverity;
  message: string;
  source: "planner" | "memory" | "sandbox" | "subagent" | "middleware";
};

export type OrchestrationMemoryDecision = {
  readRequired: boolean;
  used: boolean;
  sourceRefCount: number;
  workspaceFactCount: number;
  relevantDecisionCount: number;
  openQuestionCount: number;
  recalledSkillCount: number;
  learningWarningCount: number;
  influences: string[];
};

export type OrchestrationSandboxDecisionMode =
  | "allow_execution"
  | "requires_approval"
  | "plan_only"
  | "blocked";

export type OrchestrationSandboxDecision = {
  profile: string;
  readOnly: boolean;
  hasWritableRoot: boolean;
  decision: OrchestrationSandboxDecisionMode;
  reasons: string[];
};

export type OrchestrationExecutionMode =
  | "none"
  | "agent_loop"
  | "execution_adapter";

export type OrchestrationExecutionDecision = {
  mode: OrchestrationExecutionMode;
  shouldExecute: boolean;
  targetKind?: ExecutionTargetKind | "none";
  maxExecutionRuns: number;
  maxConcurrentExecutionRuns?: number;
  maxConcurrentMemoryJobs?: number;
  requiresHumanApproval: boolean;
  reason: string;
};

export type OrchestrationSubagentMode = "serial" | "parallel";

export type OrchestrationSubagentDecision = {
  enabled: boolean;
  mode: OrchestrationSubagentMode;
  maxDepth: number;
  maxSiblingSubagents?: number;
  plannedCount: number;
  reason: string;
};

export type OrchestrationPlannerDecision = {
  requiresPlanner: boolean;
  routeMode: NonNullable<TaskState["routing"]["orchestrationMode"]> | "adaptive";
  reason: string;
};

export type OrchestrationDecision = {
  mode: "direct_response" | "planner_only" | "plan_then_execute";
  planner: OrchestrationPlannerDecision;
  memory: OrchestrationMemoryDecision;
  sandbox: OrchestrationSandboxDecision;
  execution: OrchestrationExecutionDecision;
  subagents: OrchestrationSubagentDecision;
  middleware: {
    applied: string[];
    advisories: OrchestrationAdvisory[];
  };
};

export type OrchestrationDiagnostics = {
  plannerUsed?: OrchestrationPlannerKind;
  middlewareEventCount: number;
  middlewareMessages: string[];
  memorySignals: string[];
  workspaceSignals: string[];
  recallSignals: string[];
  executionMode: OrchestrationExecutionMode;
  subagentRequestCount: number;
  planStepCount: number;
  compactedConversation: boolean;
};

export type OrchestrationSubagentRequest = {
  stepId: string;
  title: string;
  purpose: "analysis" | "coding" | "research" | "memory_job";
  mode: OrchestrationSubagentMode;
  reason: string;
  executionTarget?: ExecutionTargetKind | "none";
  metadata?: JsonObject;
};

export type TaskOrchestrationInput = {
  task: TaskState;
  memoryBundle?: MemoryBundle;
  conversationHistory?: PlannerConversationMessage[];
  availableSkills?: readonly SkillSnapshot[];
  availableTools?: readonly PlannerAvailableTool[];
  workspace: OrchestrationWorkspaceContext;
  runtime: OrchestrationRuntimeContext;
  recall?: OrchestrationRecallSummary;
  now: Timestamp;
  nextId(prefix: string): string;
};

export type TaskOrchestrationResult = {
  runId: string;
  plannerUsed: OrchestrationPlannerKind;
  summary: string;
  plan: TaskPlan;
  decision: OrchestrationDecision;
  diagnostics: OrchestrationDiagnostics;
  subagentRequests: OrchestrationSubagentRequest[];
  events: OrchestrationEvent[];
  finalResponse?: string;
  taskResultStatus?: TaskResultStatus;
};

export function summarizeMemorySignals(
  memoryBundle: MemoryBundle | undefined,
  recall?: OrchestrationRecallSummary
): string[] {
  const signals: string[] = [];
  if (!memoryBundle && !recall) {
    return signals;
  }

  if (memoryBundle?.objectiveSummary) {
    signals.push(`objective: ${memoryBundle.objectiveSummary}`);
  }
  if (memoryBundle?.workspaceFacts.length) {
    signals.push(`workspace_facts: ${memoryBundle.workspaceFacts.slice(0, 3).join(" | ")}`);
  }
  if (memoryBundle?.relevantDecisions.length) {
    signals.push(`relevant_decisions: ${memoryBundle.relevantDecisions.slice(0, 3).join(" | ")}`);
  }
  if (memoryBundle?.openQuestions.length) {
    signals.push(`open_questions: ${memoryBundle.openQuestions.slice(0, 3).join(" | ")}`);
  }
  if (memoryBundle?.recalledSkills?.length) {
    signals.push(`recalled_skills: ${memoryBundle.recalledSkills.slice(0, 4).join(", ")}`);
  }
  if (recall?.learningHighlights.length) {
    signals.push(`learning_highlights: ${recall.learningHighlights.slice(0, 3).join(" | ")}`);
  }
  if (recall?.learningWarnings.length) {
    signals.push(`learning_warnings: ${recall.learningWarnings.slice(0, 3).join(" | ")}`);
  }
  if (recall?.recommendedActions.length) {
    signals.push(`recommended_actions: ${recall.recommendedActions.slice(0, 3).join(" | ")}`);
  }

  return signals;
}

export function summarizeWorkspaceSignals(
  workspace: OrchestrationWorkspaceContext,
  runtime: OrchestrationRuntimeContext
): string[] {
  const signals = [
    `sandbox=${workspace.sandboxProfile ?? "default"}`,
    `readOnly=${workspace.readOnly}`,
    `writableRoot=${workspace.hasWritableRoot}`,
    `approvalMode=${runtime.approvalMode}`,
    `preferredTarget=${runtime.preferredExecutionTarget ?? "none"}`,
    `agentLoopAvailable=${runtime.agentLoopAvailable}`
  ];

  if (workspace.rootDir) {
    signals.push(`rootDir=${workspace.rootDir}`);
  }
  if (workspace.cwd) {
    signals.push(`cwd=${workspace.cwd}`);
  }

  return signals;
}

export function summarizeRecallSignals(recall?: OrchestrationRecallSummary): string[] {
  if (!recall) {
    return [];
  }

  return [
    `matchedRecords=${recall.matchedRecordIds.length}`,
    `recalledSkills=${recall.recalledSkillIds.length}`,
    `learningHighlights=${recall.learningHighlights.length}`,
    `learningWarnings=${recall.learningWarnings.length}`,
    `recommendedActions=${recall.recommendedActions.length}`
  ];
}

export function createInitialOrchestrationDecision(
  input: TaskOrchestrationInput
): OrchestrationDecision {
  const requestedTarget = input.runtime.preferredExecutionTarget
    ?? input.task.routing.executionTarget
    ?? input.runtime.availableExecutionTargets[0]?.kind
    ?? "none";
  const requestedTargetAvailable = requestedTarget === "none"
    || input.runtime.availableExecutionTargets.some((target) => target.kind === requestedTarget);
  const memorySignals = summarizeMemorySignals(input.memoryBundle, input.recall);
  const readOnly = input.workspace.readOnly;
  const maxExecutionRuns = Math.max(0, input.runtime.maxExecutionRuns);
  const maxConcurrentExecutionRuns = input.runtime.maxConcurrentExecutionRuns === undefined
    ? undefined
    : Math.max(0, input.runtime.maxConcurrentExecutionRuns);
  const maxConcurrentMemoryJobs = input.runtime.maxConcurrentMemoryJobs === undefined
    ? undefined
    : Math.max(0, input.runtime.maxConcurrentMemoryJobs);
  const maxPlanDepth = Math.max(0, input.runtime.maxPlanDepth);
  const maxSiblingSubagents = input.runtime.maxSiblingSubagents === undefined
    ? undefined
    : Math.max(0, input.runtime.maxSiblingSubagents);
  const sandboxReasons: string[] = [];
  let sandboxDecision: OrchestrationSandboxDecisionMode = "allow_execution";

  if (readOnly) {
    sandboxDecision = "blocked";
    sandboxReasons.push("workspace is read-only");
  }
  if (!input.workspace.hasWritableRoot && requestedTarget !== "none") {
    sandboxDecision = "plan_only";
    sandboxReasons.push("workspace has no writable root");
  }
  if (!requestedTargetAvailable) {
    sandboxDecision = "blocked";
    sandboxReasons.push(`execution target ${requestedTarget} is unavailable`);
  }
  if (input.runtime.approvalMode === "always" && sandboxDecision === "allow_execution") {
    sandboxDecision = "requires_approval";
    sandboxReasons.push("approval mode requires confirmation before execution");
  }
  if (maxExecutionRuns <= 0 && sandboxDecision !== "blocked") {
    sandboxDecision = "plan_only";
    sandboxReasons.push("execution run budget is zero");
  }
  if ((maxConcurrentExecutionRuns ?? 1) <= 0 && sandboxDecision !== "blocked") {
    sandboxDecision = "plan_only";
    sandboxReasons.push("concurrent execution run budget is zero");
  }
  if (sandboxReasons.length === 0) {
    sandboxReasons.push("workspace and runtime allow execution");
  }

  const plannerRequired = input.task.routing.requiresPlanner
    || input.task.taskType === "coding"
    || input.task.taskType === "hybrid"
    || input.task.taskType === "analysis";
  const shouldExecute = requestedTarget !== "none" && sandboxDecision !== "blocked" && sandboxDecision !== "plan_only";
  const agentLoopEligible = shouldExecute
    && input.runtime.agentLoopAvailable
    && plannerRequired
    && (input.task.taskType === "coding" || input.task.taskType === "hybrid" || input.task.taskType === "analysis")
    && maxExecutionRuns > 0
    && (maxConcurrentExecutionRuns ?? 1) > 0;
  const executionMode: OrchestrationExecutionMode = shouldExecute
    ? agentLoopEligible ? "agent_loop" : "execution_adapter"
    : "none";

  return {
    mode: shouldExecute ? "plan_then_execute" : "planner_only",
    planner: {
      requiresPlanner: plannerRequired,
      routeMode: input.task.routing.orchestrationMode ?? "adaptive",
      reason: plannerRequired
        ? "platform orchestration owns planning for analysis, coding, and hybrid tasks"
        : "direct-response conversation task"
    },
    memory: {
      readRequired: input.task.routing.requiresMemoryRead,
      used: memorySignals.length > 0,
      sourceRefCount: input.memoryBundle?.sourceRefs.length ?? 0,
      workspaceFactCount: input.memoryBundle?.workspaceFacts.length ?? 0,
      relevantDecisionCount: input.memoryBundle?.relevantDecisions.length ?? 0,
      openQuestionCount: input.memoryBundle?.openQuestions.length ?? 0,
      recalledSkillCount: input.recall?.recalledSkillIds.length ?? input.memoryBundle?.recalledSkills?.length ?? 0,
      learningWarningCount: input.recall?.learningWarnings.length ?? input.memoryBundle?.learningWarnings?.length ?? 0,
      influences: memorySignals
    },
    sandbox: {
      profile: input.workspace.sandboxProfile ?? "default",
      readOnly,
      hasWritableRoot: input.workspace.hasWritableRoot,
      decision: sandboxDecision,
      reasons: sandboxReasons
    },
    execution: {
      mode: executionMode,
      shouldExecute,
      ...(requestedTarget ? { targetKind: requestedTarget } : {}),
      maxExecutionRuns,
      ...(maxConcurrentExecutionRuns !== undefined
        ? { maxConcurrentExecutionRuns }
        : {}),
      ...(maxConcurrentMemoryJobs !== undefined
        ? { maxConcurrentMemoryJobs }
        : {}),
      requiresHumanApproval: input.runtime.approvalMode === "always",
      reason: shouldExecute
        ? executionMode === "agent_loop"
          ? "dispatch through platform agent loop"
          : `dispatch through ${requestedTarget}`
        : sandboxReasons[0] ?? "planner-only path selected"
    },
    subagents: {
      enabled: maxPlanDepth > 1,
      mode: "serial",
      maxDepth: maxPlanDepth,
      ...(maxSiblingSubagents !== undefined
        ? { maxSiblingSubagents }
        : {}),
      plannedCount: 0,
      reason: maxPlanDepth > 1
        ? "subagents allowed within platform orchestration depth budget"
        : "subagents disabled by orchestration depth budget"
    },
    middleware: {
      applied: [],
      advisories: []
    }
  };
}

export function createInitialOrchestrationDiagnostics(
  input: TaskOrchestrationInput
): OrchestrationDiagnostics {
  return {
    middlewareEventCount: 0,
    middlewareMessages: [],
    memorySignals: summarizeMemorySignals(input.memoryBundle, input.recall),
    workspaceSignals: summarizeWorkspaceSignals(input.workspace, input.runtime),
    recallSignals: summarizeRecallSignals(input.recall),
    executionMode: "none",
    subagentRequestCount: 0,
    planStepCount: 0,
    compactedConversation: false
  };
}
