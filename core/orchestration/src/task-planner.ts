import type {
  ExecutionResultStatus,
  ExecutionTarget,
  MemoryBundle,
  SkillSnapshot,
  TaskPlan,
  TaskPlanStatus,
  TaskResultStatus,
  TaskState,
  TaskStep,
  TaskStepKind,
  TaskStepStatus,
  Timestamp
} from "@engram/shared-types";
import { compressContext, shouldCompress } from "@engram/core-sessions";
import { formatClarificationRequest } from "./clarification.js";
import { createDefaultPipeline } from "./middleware-pipeline.js";
import type {
  OrchestrationPlannerKind,
  OrchestrationRecallSummary,
  OrchestrationRuntimeContext,
  OrchestrationWorkspaceContext
} from "./orchestration-domain.js";
import type { PlannerPromptOutput } from "./planner-prompt.js";

/** Minimal tool descriptor used inside the planning layer. Avoids coupling to core/tools. */
export type PlannerAvailableTool = {
  name: string;
  description: string;
};

export type PlannerConversationMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tokenEstimate?: number;
};

export type TaskPlanningInput = {
  task: TaskState;
  memoryBundle?: MemoryBundle;
  conversationHistory?: PlannerConversationMessage[];
  availableExecutionTargets: ExecutionTarget[];
  /** Skills available in the current workspace, injected into the planner prompt. */
  availableSkills?: readonly SkillSnapshot[];
  /** Tools available for execution, injected into the planner prompt. */
  availableTools?: readonly PlannerAvailableTool[];
  workspace?: OrchestrationWorkspaceContext;
  runtime?: OrchestrationRuntimeContext;
  recall?: OrchestrationRecallSummary;
  pipelineMode?: "internal" | "external";
  now: Timestamp;
  nextId(prefix: string): string;
};

export type TaskPlanningResult = {
  plan: TaskPlan;
  summary: string;
  plannerUsed?: OrchestrationPlannerKind;
  finalResponse?: string;
  taskResultStatus?: TaskResultStatus;
};

export interface TaskPlanner {
  plan(input: TaskPlanningInput): Promise<TaskPlanningResult>;
}

function shouldRequestClarification(input: TaskPlanningInput): boolean {
  if (input.task.request.taskTypeHint) {
    return false;
  }

  if (input.task.taskType !== "analysis" && input.task.taskType !== "conversation") {
    return false;
  }

  if (input.task.request.workspace?.cwd || input.task.request.workspace?.rootDir || input.task.request.workspace?.workspaceId) {
    return false;
  }

  const text = (input.task.request.objective ?? input.task.request.instruction ?? "").trim();
  if (!text) {
    return true;
  }

  if (text.includes("```") || /\b(fix|build|test|patch|refactor|file|script|code)\b/i.test(text)) {
    return false;
  }

  return text.length < 18 || text.split(/\s+/).length < 3;
}

function buildClarificationPlan(input: TaskPlanningInput): TaskPlanningResult {
  const summary = `Clarification required for "${input.task.title}"`;
  const step = createPlanStep(
    input,
    "analysis",
    "Request clarification before generating a plan",
    "completed",
    [],
    input.now,
    input.now
  );

  const plan: TaskPlan = {
    id: input.nextId("plan"),
    taskId: input.task.id,
    status: "completed",
    mode: "planner",
    summary,
    steps: [step],
    version: 1,
    createdAt: input.now,
    updatedAt: input.now
  };

  return {
    plan,
    summary,
    plannerUsed: "heuristic",
    finalResponse: formatClarificationRequest({
      context: "The request is too short to route confidently into a concrete plan.",
      question: "Please clarify the goal, expected output, and any important constraints.",
      options: [
        "What should be changed or produced?",
        "Which files, services, or workspace should this affect?",
        "Are there constraints on scope, risk, or deadline?"
      ]
    }),
    taskResultStatus: "success"
  };
}

async function finalizePlanningResult(
  input: TaskPlanningInput,
  result: TaskPlanningResult
): Promise<TaskPlanningResult> {
  const pipeline = createDefaultPipeline();
  const pipelineResult = await pipeline.execute({
    task: {
      ...input.task,
      plan: result.plan
    },
    plan: result.plan,
    ...(input.memoryBundle ? { memoryBundle: input.memoryBundle } : {}),
    workspace: input.workspace ?? {
      readOnly: Boolean(input.task.request.constraints?.readOnly),
      hasWritableRoot: !input.task.request.constraints?.readOnly,
      ...(input.task.workspaceId ? { workspaceId: input.task.workspaceId } : {}),
      ...(input.task.request.workspace?.rootDir ? { rootDir: input.task.request.workspace.rootDir } : {}),
      ...(input.task.request.workspace?.cwd ? { cwd: input.task.request.workspace.cwd } : {}),
      ...(input.task.request.constraints?.sandboxProfile
        ? { sandboxProfile: input.task.request.constraints.sandboxProfile }
        : {})
    },
    runtime: input.runtime ?? {
      availableExecutionTargets: input.availableExecutionTargets,
      preferredExecutionTarget: input.task.routing.executionTarget ?? "none",
      approvalMode: input.task.request.constraints?.approvalMode ?? "inherit",
      maxPlanDepth: input.task.request.constraints?.maxPlanDepth ?? 1,
      maxExecutionRuns: input.task.request.constraints?.maxExecutionRuns ?? 1,
      ...(input.task.request.constraints?.maxSiblingSubagents !== undefined
        ? { maxSiblingSubagents: input.task.request.constraints.maxSiblingSubagents }
        : {}),
      ...(input.task.request.constraints?.maxConcurrentExecutionRuns !== undefined
        ? { maxConcurrentExecutionRuns: input.task.request.constraints.maxConcurrentExecutionRuns }
        : {}),
      ...(input.task.request.constraints?.maxConcurrentMemoryJobs !== undefined
        ? { maxConcurrentMemoryJobs: input.task.request.constraints.maxConcurrentMemoryJobs }
        : {}),
      agentLoopAvailable: false
    },
    decision: {
      mode: input.task.routing.executionTarget && input.task.routing.executionTarget !== "none"
        ? "plan_then_execute"
        : "planner_only",
      planner: {
        requiresPlanner: true,
        routeMode: input.task.routing.orchestrationMode ?? "planner",
        reason: "internal planner fallback pipeline"
      },
      memory: {
        readRequired: input.task.routing.requiresMemoryRead,
        used: Boolean(input.memoryBundle),
        sourceRefCount: input.memoryBundle?.sourceRefs.length ?? 0,
        workspaceFactCount: input.memoryBundle?.workspaceFacts.length ?? 0,
        relevantDecisionCount: input.memoryBundle?.relevantDecisions.length ?? 0,
        openQuestionCount: input.memoryBundle?.openQuestions.length ?? 0,
        recalledSkillCount: input.memoryBundle?.recalledSkills?.length ?? 0,
        learningWarningCount: input.memoryBundle?.learningWarnings?.length ?? 0,
        influences: []
      },
      sandbox: {
        profile: input.task.request.constraints?.sandboxProfile ?? "default",
        readOnly: Boolean(input.task.request.constraints?.readOnly),
        hasWritableRoot: !input.task.request.constraints?.readOnly,
        decision: input.task.request.constraints?.readOnly ? "blocked" : "allow_execution",
        reasons: input.task.request.constraints?.readOnly
          ? ["workspace is read-only"]
          : ["planner fallback pipeline allows execution"]
      },
      execution: {
        mode: input.task.routing.executionTarget && input.task.routing.executionTarget !== "none"
          ? "execution_adapter"
          : "none",
        shouldExecute: Boolean(input.task.routing.executionTarget && input.task.routing.executionTarget !== "none"),
        ...(input.task.routing.executionTarget ? { targetKind: input.task.routing.executionTarget } : {}),
        maxExecutionRuns: input.task.request.constraints?.maxExecutionRuns ?? 1,
        ...(input.task.request.constraints?.maxConcurrentExecutionRuns !== undefined
          ? { maxConcurrentExecutionRuns: input.task.request.constraints.maxConcurrentExecutionRuns }
          : {}),
        ...(input.task.request.constraints?.maxConcurrentMemoryJobs !== undefined
          ? { maxConcurrentMemoryJobs: input.task.request.constraints.maxConcurrentMemoryJobs }
          : {}),
        requiresHumanApproval: input.task.request.constraints?.approvalMode === "always",
        reason: "internal planner fallback pipeline"
      },
      subagents: {
        enabled: (input.task.request.constraints?.maxPlanDepth ?? 1) > 1,
        mode: "serial",
        maxDepth: input.task.request.constraints?.maxPlanDepth ?? 1,
        ...(input.task.request.constraints?.maxSiblingSubagents !== undefined
          ? { maxSiblingSubagents: input.task.request.constraints.maxSiblingSubagents }
          : {}),
        plannedCount: 0,
        reason: "internal planner fallback pipeline"
      },
      middleware: {
        applied: [],
        advisories: []
      }
    },
    diagnostics: {
      middlewareEventCount: 0,
      middlewareMessages: [],
      memorySignals: [],
      workspaceSignals: [],
      recallSignals: [],
      executionMode: input.task.routing.executionTarget && input.task.routing.executionTarget !== "none"
        ? "execution_adapter"
        : "none",
      subagentRequestCount: 0,
      planStepCount: result.plan.steps.length,
      compactedConversation: false
    },
    subagentRequests: [],
    events: [],
    ...(input.recall ? { recall: input.recall } : {}),
    metadata: {}
  });

  const plan: TaskPlan = {
    ...result.plan,
    steps: result.plan.steps.map((step) => ({
      ...step,
      dependsOn: [...step.dependsOn]
    })),
    updatedAt: input.now
  };

  const eventMessages = pipelineResult.context.events.map((event) => event.message.trim()).filter(Boolean);
  if (eventMessages.length > 0) {
    const lastStep = plan.steps[plan.steps.length - 1];
    if (lastStep) {
      lastStep.summary = [lastStep.summary, ...eventMessages].filter(Boolean).join("\n");
    }
  }

  if (pipelineResult.aborted) {
    const blockedStep = plan.steps.find((step) => step.status === "in_progress") ?? plan.steps[plan.steps.length - 1];
    if (blockedStep) {
      blockedStep.status = "blocked";
      blockedStep.error = pipelineResult.abortReason ?? "Planning pipeline aborted";
    }
    plan.status = "blocked";

    const abortReason = pipelineResult.abortReason ?? "Planning pipeline aborted";
    return {
      plan,
      summary: abortReason,
      finalResponse: result.finalResponse ?? abortReason,
      taskResultStatus: result.taskResultStatus ?? "partial"
    };
  }

  const finalized: TaskPlanningResult = {
    ...result,
    plan,
    plannerUsed: result.plannerUsed ?? "heuristic",
    summary: result.summary
  };

  if (eventMessages.length > 0 && finalized.finalResponse) {
    finalized.finalResponse = `${finalized.finalResponse}\n\nPlanner Notes:\n- ${eventMessages.join("\n- ")}`;
  }

  return finalized;
}

function createPlanStep(
  input: Pick<TaskPlanningInput, "nextId">,
  kind: TaskStepKind,
  title: string,
  status: TaskStepStatus,
  dependsOn: string[] = [],
  startedAt?: Timestamp,
  completedAt?: Timestamp
): TaskStep {
  const step: TaskStep = {
    id: input.nextId(`plan_step_${kind}`),
    title,
    kind,
    status,
    dependsOn
  };

  if (startedAt) {
    step.startedAt = startedAt;
  }

  if (completedAt) {
    step.completedAt = completedAt;
  }

  return step;
}

function summarizeMemoryBundle(memoryBundle?: MemoryBundle): string[] {
  if (!memoryBundle) {
    return [];
  }

  const lines: string[] = [];
  if (memoryBundle.objectiveSummary) {
    lines.push(`Objective Summary: ${memoryBundle.objectiveSummary}`);
  }
  if (memoryBundle.pinnedFacts.length > 0) {
    lines.push(`Pinned Facts: ${memoryBundle.pinnedFacts.join("; ")}`);
  }
  if (memoryBundle.workspaceFacts.length > 0) {
    lines.push(`Workspace Facts: ${memoryBundle.workspaceFacts.join("; ")}`);
  }
  if (memoryBundle.relevantDecisions.length > 0) {
    lines.push(`Relevant Decisions: ${memoryBundle.relevantDecisions.join("; ")}`);
  }
  if (memoryBundle.openQuestions.length > 0) {
    lines.push(`Open Questions: ${memoryBundle.openQuestions.join("; ")}`);
  }
  if (memoryBundle.learningHighlights && memoryBundle.learningHighlights.length > 0) {
    lines.push(`Learning Highlights: ${memoryBundle.learningHighlights.join("; ")}`);
  }
  if (memoryBundle.learningWarnings && memoryBundle.learningWarnings.length > 0) {
    lines.push(`Learning Warnings: ${memoryBundle.learningWarnings.join("; ")}`);
  }
  if (memoryBundle.recalledSkills && memoryBundle.recalledSkills.length > 0) {
    lines.push(`Recalled Skills: ${memoryBundle.recalledSkills.join("; ")}`);
  }

  return lines;
}

function renderAnalysisResponse(input: TaskPlanningInput, plan: TaskPlan): string {
  const lines = [
    `Analysis completed for "${input.task.title}".`,
    "",
    `Plan Summary: ${plan.summary ?? input.task.title}`
  ];

  const memoryLines = summarizeMemoryBundle(input.memoryBundle);
  if (memoryLines.length > 0) {
    lines.push("", ...memoryLines);
  }

  lines.push(
    "",
    "Plan Steps:",
    ...plan.steps.map((step, index) => `${index + 1}. ${step.title}`)
  );

  return lines.join("\n");
}

function resolveHybridExecutionTitle(targetName?: string): string {
  return targetName
    ? `Execute the approved coding slice with ${targetName}`
    : "Execute the approved coding slice";
}

function buildAnalysisPlan(input: TaskPlanningInput): TaskPlanningResult {
  const planSummary = `Analyze the request and synthesize a response for "${input.task.title}"`;
  const reviewStep = createPlanStep(
    input,
    "analysis",
    "Review the objective, constraints, and task scope",
    "completed",
    [],
    input.now,
    input.now
  );
  const memoryStep = createPlanStep(
    input,
    "memory",
    input.memoryBundle
      ? "Inspect retrieved memory context relevant to the request"
      : "Confirm whether reusable memory context is available",
    "completed",
    [reviewStep.id],
    input.now,
    input.now
  );
  const synthesisStep = createPlanStep(
    input,
    "review",
    "Synthesize the analysis response for the user",
    "completed",
    [memoryStep.id],
    input.now,
    input.now
  );

  const plan: TaskPlan = {
    id: input.nextId("plan"),
    taskId: input.task.id,
    status: "completed",
    mode: "planner",
    summary: planSummary,
    steps: [reviewStep, memoryStep, synthesisStep],
    version: 1,
    createdAt: input.now,
    updatedAt: input.now
  };

  return {
    plan,
    summary: planSummary,
    plannerUsed: "heuristic",
    finalResponse: renderAnalysisResponse(input, plan),
    taskResultStatus: "success"
  };
}

function buildHybridPlan(input: TaskPlanningInput): TaskPlanningResult {
  const planSummary = `Analyze then execute the requested coding work for "${input.task.title}"`;
  const target = input.availableExecutionTargets.find((entry) => entry.kind === input.task.routing.executionTarget);
  const analysisStep = createPlanStep(
    input,
    "analysis",
    "Clarify the change plan before touching the workspace",
    "completed",
    [],
    input.now,
    input.now
  );
  const executionStep = createPlanStep(
    input,
    "execution",
    resolveHybridExecutionTitle(target?.displayName),
    "in_progress",
    [analysisStep.id],
    input.now
  );

  if (input.task.routing.executionTarget && input.task.routing.executionTarget !== "none") {
    executionStep.executionTarget = input.task.routing.executionTarget;
  }

  const reviewStep = createPlanStep(
    input,
    "review",
    "Review execution output and prepare the final response",
    "pending",
    [executionStep.id]
  );

  const plan: TaskPlan = {
    id: input.nextId("plan"),
    taskId: input.task.id,
    status: "active",
    mode: "planner_then_execute",
    summary: planSummary,
    steps: [analysisStep, executionStep, reviewStep],
    version: 1,
    createdAt: input.now,
    updatedAt: input.now
  };

  return {
    plan,
    summary: planSummary,
    plannerUsed: "heuristic"
  };
}

function buildConversationLikePlan(input: TaskPlanningInput): TaskPlanningResult {
  const planSummary = `Resolve "${input.task.title}" without planner fan-out`;
  const reviewStep = createPlanStep(
    input,
    "analysis",
    "Review the request and determine the direct response",
    "completed",
    [],
    input.now,
    input.now
  );

  const plan: TaskPlan = {
    id: input.nextId("plan"),
    taskId: input.task.id,
    status: "completed",
    mode: "none",
    summary: planSummary,
    steps: [reviewStep],
    version: 1,
    createdAt: input.now,
    updatedAt: input.now
  };

  return {
    plan,
    summary: planSummary,
    plannerUsed: "heuristic",
    finalResponse: `Resolved "${input.task.title}" without a separate execution run.`,
    taskResultStatus: "success"
  };
}

export class HeuristicTaskPlanner implements TaskPlanner {
  async plan(input: TaskPlanningInput): Promise<TaskPlanningResult> {
    if (shouldRequestClarification(input)) {
      return buildClarificationPlan(input);
    }

    const result = (() => {
      switch (input.task.taskType) {
        case "analysis":
          return buildAnalysisPlan(input);
        case "hybrid":
          return buildHybridPlan(input);
        default:
          return buildConversationLikePlan(input);
      }
    })();

    if (input.pipelineMode === "external") {
      return result;
    }

    return finalizePlanningResult(input, result);
  }
}

function nextStatusForFailure(status: ExecutionResultStatus): TaskPlanStatus {
  switch (status) {
    case "cancelled":
      return "cancelled";
    case "failed":
    case "timed_out":
      return "failed";
    case "success":
    case "partial":
    default:
      return "completed";
  }
}

function cloneStep(step: TaskStep): TaskStep {
  return {
    ...step,
    dependsOn: [...step.dependsOn]
  };
}

export function activePlanStepId(plan: TaskPlan | undefined): string | undefined {
  return plan?.steps.find((step) => step.status === "in_progress")?.id;
}

export function countCompletedPlanSteps(plan: TaskPlan | undefined): number {
  if (!plan) {
    return 0;
  }

  return plan.steps.filter((step) => step.status === "completed").length;
}

export function finalizePlannedExecution(
  plan: TaskPlan,
  input: {
    now: Timestamp;
    executionStatus: ExecutionResultStatus;
    executionSummary?: string;
  }
): TaskPlan {
  const next = {
    ...plan,
    steps: plan.steps.map(cloneStep),
    updatedAt: input.now
  };

  const executionStep = next.steps.find((step) => step.kind === "execution");
  const reviewStep = next.steps.find((step) => step.kind === "review");

  if (input.executionStatus === "success" || input.executionStatus === "partial") {
    if (executionStep) {
      executionStep.status = "completed";
      executionStep.completedAt = input.now;
      if (input.executionSummary) {
        executionStep.summary = input.executionSummary;
      }
    }

    if (reviewStep) {
      reviewStep.status = "completed";
      reviewStep.startedAt = reviewStep.startedAt ?? input.now;
      reviewStep.completedAt = input.now;
      reviewStep.summary = input.executionSummary ?? "Execution output reviewed";
    }

    next.status = "completed";
    return next;
  }

  if (executionStep) {
    executionStep.status = input.executionStatus === "cancelled" ? "cancelled" : "failed";
    executionStep.completedAt = input.now;
    executionStep.error = input.executionSummary ?? `Execution ended with status ${input.executionStatus}`;
  }

  if (reviewStep) {
    reviewStep.status = input.executionStatus === "cancelled" ? "cancelled" : "blocked";
    reviewStep.error = input.executionSummary ?? `Execution ended with status ${input.executionStatus}`;
  }

  next.status = nextStatusForFailure(input.executionStatus);
  return next;
}

export type TaskPlanningModelStep = {
  title: string;
  kind: TaskStepKind;
  executionTarget?: TaskStep["executionTarget"];
};

export type TaskPlanningModelResponse = {
  summary: string;
  steps: TaskPlanningModelStep[];
  finalResponse?: string;
  taskResultStatus?: TaskResultStatus;
};

export interface TaskPlanningModelAdapter {
  plan(input: TaskPlanningInput, prompt?: PlannerPromptOutput): Promise<TaskPlanningModelResponse | undefined>;
}

export class LlmBackedTaskPlanner implements TaskPlanner {
  constructor(
    private readonly model: TaskPlanningModelAdapter,
    private readonly fallback: TaskPlanner = new HeuristicTaskPlanner()
  ) {}

  async plan(input: TaskPlanningInput): Promise<TaskPlanningResult> {
    if (shouldRequestClarification(input)) {
      return buildClarificationPlan(input);
    }

    if (!this.model) {
      return this.fallback.plan(input);
    }

    let prompt: PlannerPromptOutput | undefined;
    try {
      const { buildPlannerPrompt } = await import("./planner-prompt.js");
      const promptInput: Parameters<typeof buildPlannerPrompt>[0] = {
        task: input.task,
        availableTargets: input.availableExecutionTargets
      };
      if (input.memoryBundle) {
        promptInput.memoryBundle = input.memoryBundle as MemoryBundle;
      }
      if (input.availableSkills) {
        promptInput.availableSkills = input.availableSkills;
      }
      if (input.availableTools) {
        promptInput.availableTools = input.availableTools;
      }
      if (input.conversationHistory) {
        const history = input.conversationHistory;
        if (shouldCompress(history)) {
          promptInput.conversationHistory = compressContext(history, "").messages;
        } else {
          promptInput.conversationHistory = history;
        }
      }
      prompt = buildPlannerPrompt(promptInput);
    } catch {
      // prompt assembly failed — continue without prompt
    }

    const response = await this.model.plan(input, prompt);
    if (!response || response.steps.length === 0) {
      return this.fallback.plan(input);
    }

    const lastIndex = response.steps.length - 1;
    const steps = response.steps.map((step, index) => {
      const isLast = index === lastIndex;
      const created = createPlanStep(
        input,
        step.kind,
        step.title,
        response.finalResponse ? "completed" : isLast ? "in_progress" : "completed",
        []
      );
      if (step.executionTarget) {
        created.executionTarget = step.executionTarget;
      }
      if (response.finalResponse) {
        created.startedAt = input.now;
        created.completedAt = input.now;
      }
      return created;
    });

    const plan: TaskPlan = {
      id: input.nextId("plan"),
      taskId: input.task.id,
      status: response.finalResponse ? "completed" : "active",
      mode: input.task.routing.orchestrationMode ?? "planner",
      summary: response.summary,
      steps,
      version: 1,
      createdAt: input.now,
      updatedAt: input.now
    };

    const result: TaskPlanningResult = {
      plan,
      summary: response.summary,
      plannerUsed: "llm"
    };
    if (response.finalResponse) {
      result.finalResponse = response.finalResponse;
    }
    if (response.taskResultStatus) {
      result.taskResultStatus = response.taskResultStatus;
    }
    if (input.pipelineMode === "external") {
      return result;
    }

    return finalizePlanningResult(input, result);
  }
}
