import type { TaskPlan, TaskStep } from "@engram/shared-types";

import {
  createInitialOrchestrationDecision,
  createInitialOrchestrationDiagnostics,
  type OrchestrationPlannerKind,
  type TaskOrchestrationInput,
  type TaskOrchestrationResult
} from "./orchestration-domain.js";
import { createDefaultPipeline } from "./middleware-pipeline.js";
import {
  HeuristicTaskPlanner,
  type TaskPlanner
} from "./task-planner.js";

function cloneStep(step: TaskStep): TaskStep {
  return {
    ...step,
    dependsOn: [...step.dependsOn]
  };
}

function clonePlan(plan: TaskPlan): TaskPlan {
  return {
    ...plan,
    steps: plan.steps.map(cloneStep)
  };
}

function buildBlockedFinalResponse(result: {
  decision: TaskOrchestrationResult["decision"];
  finalResponse?: string;
}): string | undefined {
  if (result.finalResponse) {
    return result.finalResponse;
  }

  if (result.decision.execution.shouldExecute) {
    return undefined;
  }

  const reason = result.decision.sandbox.reasons[0] ?? result.decision.execution.reason;
  return `Execution was not started because ${reason}.`;
}

export interface TaskOrchestrator {
  orchestrate(input: TaskOrchestrationInput): Promise<TaskOrchestrationResult>;
}

export class PlatformTaskOrchestrator implements TaskOrchestrator {
  private readonly planner: TaskPlanner;

  constructor(
    planner?: TaskPlanner
  ) {
    this.planner = planner ?? new HeuristicTaskPlanner();
  }

  async orchestrate(input: TaskOrchestrationInput): Promise<TaskOrchestrationResult> {
    const pipeline = createDefaultPipeline();
    const decision = createInitialOrchestrationDecision(input);
    const diagnostics = createInitialOrchestrationDiagnostics(input);
    diagnostics.executionMode = decision.execution.mode;

    const preflight = await pipeline.runBefore({
      task: input.task,
      ...(input.memoryBundle ? { memoryBundle: input.memoryBundle } : {}),
      workspace: input.workspace,
      runtime: input.runtime,
      ...(input.recall ? { recall: input.recall } : {}),
      decision,
      diagnostics,
      subagentRequests: [],
      events: [],
      metadata: {}
    });
    if (preflight.aborted) {
      throw new Error(preflight.abortReason ?? "orchestration preflight aborted");
    }

    const plannerResult = await this.planner.plan({
      task: input.task,
      ...(input.memoryBundle ? { memoryBundle: input.memoryBundle } : {}),
      ...(input.conversationHistory ? { conversationHistory: input.conversationHistory } : {}),
      availableExecutionTargets: input.runtime.availableExecutionTargets,
      ...(input.availableSkills ? { availableSkills: input.availableSkills } : {}),
      ...(input.availableTools ? { availableTools: input.availableTools } : {}),
      workspace: input.workspace,
      runtime: input.runtime,
      ...(input.recall ? { recall: input.recall } : {}),
      pipelineMode: "external",
      now: input.now,
      nextId: input.nextId
    });

    const plannerUsed = plannerResult.plannerUsed ?? "heuristic";
    const post = await pipeline.runAfter({
      ...preflight.context,
      plan: clonePlan(plannerResult.plan)
    });
    const postContext = post.context;
    const plan = postContext.plan ?? clonePlan(plannerResult.plan);
    const eventMessages = postContext.events.map((event) => event.message);
    const finalResponse = buildBlockedFinalResponse({
      decision: postContext.decision,
      ...(plannerResult.finalResponse ? { finalResponse: plannerResult.finalResponse } : {})
    });

    const taskResultStatus = (!postContext.decision.execution.shouldExecute && !plannerResult.taskResultStatus)
      ? "partial"
      : plannerResult.taskResultStatus;
    const result: TaskOrchestrationResult = {
      runId: input.nextId("orchestration"),
      plannerUsed: plannerUsed satisfies OrchestrationPlannerKind,
      summary: plannerResult.summary,
      plan,
      decision: postContext.decision,
      diagnostics: {
        ...postContext.diagnostics,
        plannerUsed,
        middlewareEventCount: postContext.events.length,
        middlewareMessages: eventMessages,
        executionMode: postContext.decision.execution.mode,
        subagentRequestCount: postContext.subagentRequests.length,
        planStepCount: plan.steps.length
      },
      subagentRequests: postContext.subagentRequests,
      events: postContext.events
    };

    if (finalResponse) {
      result.finalResponse = finalResponse;
    }
    if (taskResultStatus) {
      result.taskResultStatus = taskResultStatus;
    }

    return result;
  }
}
