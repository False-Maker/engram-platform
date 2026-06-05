import type {
  GatewayOrchestrationOverviewSummary,
  GatewayTaskOrchestrationSubagentRequest,
  GatewayTaskOrchestrationSummary
} from "./gateway-api-types.js";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const strings = value.filter((entry): entry is string => typeof entry === "string");
  return strings.length > 0 ? strings : undefined;
}

function readSubagentRequests(value: unknown): GatewayTaskOrchestrationSubagentRequest[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const requests = value.flatMap((entry) => {
    if (!isObject(entry) || typeof entry.stepId !== "string" || typeof entry.title !== "string") {
      return [];
    }

    return [{
      stepId: entry.stepId,
      title: entry.title,
      purpose: typeof entry.purpose === "string" ? entry.purpose : "analysis",
      mode: typeof entry.mode === "string" ? entry.mode : "serial",
      reason: typeof entry.reason === "string" ? entry.reason : "No reason recorded",
      ...(typeof entry.executionTarget === "string" ? { executionTarget: entry.executionTarget } : {})
    }];
  });

  return requests.length > 0 ? requests : undefined;
}

export function readGatewayTaskOrchestrationSummary(task: {
  metadata?: Record<string, unknown>;
  result?: {
    outputs?: Record<string, unknown>;
  };
}): GatewayTaskOrchestrationSummary | undefined {
  const orchestrationMetadata = isObject(task.metadata?.orchestration)
    ? task.metadata?.orchestration as Record<string, unknown>
    : undefined;
  const orchestrationOutput = isObject(task.result?.outputs?.orchestration)
    ? task.result?.outputs?.orchestration as Record<string, unknown>
    : undefined;
  if (!orchestrationMetadata && !orchestrationOutput) {
    return undefined;
  }

  const decision = isObject(orchestrationMetadata?.decision)
    ? orchestrationMetadata?.decision as Record<string, unknown>
    : isObject(orchestrationOutput?.decision)
      ? orchestrationOutput?.decision as Record<string, unknown>
    : undefined;
  const execution = isObject(decision?.execution)
    ? decision.execution as Record<string, unknown>
    : undefined;
  const sandbox = isObject(decision?.sandbox)
    ? decision.sandbox as Record<string, unknown>
    : undefined;
  const subagents = isObject(decision?.subagents)
    ? decision.subagents as Record<string, unknown>
    : undefined;
  const memory = isObject(decision?.memory)
    ? decision.memory as Record<string, unknown>
    : undefined;
  const middleware = isObject(decision?.middleware)
    ? decision.middleware as Record<string, unknown>
    : undefined;
  const diagnostics = isObject(orchestrationMetadata?.diagnostics)
    ? orchestrationMetadata?.diagnostics as Record<string, unknown>
    : isObject(orchestrationOutput?.diagnostics)
      ? orchestrationOutput?.diagnostics as Record<string, unknown>
    : undefined;
  const subagentRequests = readSubagentRequests(orchestrationMetadata?.subagentRequests ?? orchestrationOutput?.subagentRequests);
  const memorySignals = readStringArray(diagnostics?.memorySignals);
  const recallSignals = readStringArray(diagnostics?.recallSignals);
  const workspaceSignals = readStringArray(diagnostics?.workspaceSignals);
  const middlewareMessages = readStringArray(diagnostics?.middlewareMessages);
  const sandboxReasons = readStringArray(sandbox?.reasons);

  return {
    ...(typeof orchestrationMetadata?.runId === "string"
      ? { runId: orchestrationMetadata.runId }
      : typeof orchestrationOutput?.runId === "string"
        ? { runId: orchestrationOutput.runId }
        : {}),
    ...(typeof orchestrationMetadata?.plannerUsed === "string"
      ? { plannerUsed: orchestrationMetadata.plannerUsed }
      : typeof orchestrationOutput?.plannerUsed === "string"
        ? { plannerUsed: orchestrationOutput.plannerUsed }
        : {}),
    ...(typeof orchestrationMetadata?.mode === "string" ? { mode: orchestrationMetadata.mode } : {}),
    ...(typeof execution?.mode === "string" ? { executionMode: execution.mode } : {}),
    ...(typeof execution?.reason === "string" ? { executionReason: execution.reason } : {}),
    ...(typeof execution?.maxExecutionRuns === "number" ? { maxExecutionRuns: execution.maxExecutionRuns } : {}),
    ...(typeof execution?.maxConcurrentExecutionRuns === "number" ? { maxConcurrentExecutionRuns: execution.maxConcurrentExecutionRuns } : {}),
    ...(typeof execution?.maxConcurrentMemoryJobs === "number" ? { maxConcurrentMemoryJobs: execution.maxConcurrentMemoryJobs } : {}),
    ...(typeof sandbox?.decision === "string" ? { sandboxDecision: sandbox.decision } : {}),
    ...(sandboxReasons ? { sandboxReasons } : {}),
    ...(typeof orchestrationMetadata?.summary === "string"
      ? { summary: orchestrationMetadata.summary }
      : typeof orchestrationOutput?.summary === "string"
        ? { summary: orchestrationOutput.summary }
        : {}),
    ...(typeof subagents?.mode === "string" ? { subagentMode: subagents.mode } : {}),
    ...(typeof subagents?.reason === "string" ? { subagentDecisionReason: subagents.reason } : {}),
    ...(typeof subagents?.maxDepth === "number" ? { maxSubagentDepth: subagents.maxDepth } : {}),
    ...(typeof subagents?.maxSiblingSubagents === "number" ? { maxSiblingSubagents: subagents.maxSiblingSubagents } : {}),
    ...(subagentRequests ? { subagentRequests, subagentRequestCount: subagentRequests.length } : {}),
    ...(typeof memory?.used === "boolean" ? { memoryUsed: memory.used } : {}),
    ...(Array.isArray(memory?.influences) ? { memoryInfluenceCount: memory.influences.length } : {}),
    ...(recallSignals ? { recallSignalCount: recallSignals.length } : {}),
    ...(workspaceSignals ? { workspaceSignalCount: workspaceSignals.length } : {}),
    ...(middlewareMessages ? { middlewareMessageCount: middlewareMessages.length } : {}),
    ...(Array.isArray(middleware?.advisories) ? { advisoryCount: middleware.advisories.length } : {}),
    ...(memorySignals ? { memorySignals } : {}),
    ...(recallSignals ? { recallSignals } : {}),
    ...(workspaceSignals ? { workspaceSignals } : {}),
    ...(middlewareMessages ? { middlewareMessages } : {})
  };
}

export function summarizeGatewayOrchestrationFleet(tasks: Array<{ metadata?: Record<string, unknown> }>): GatewayOrchestrationOverviewSummary {
  const summary: GatewayOrchestrationOverviewSummary = {
    totalTasks: tasks.length,
    directResponseCount: 0,
    plannerOnlyCount: 0,
    planThenExecuteCount: 0,
    executionAdapterCount: 0,
    agentLoopCount: 0,
    heuristicPlannerCount: 0,
    llmPlannerCount: 0,
    memoryAwareTaskCount: 0,
    recallAwareTaskCount: 0,
    sandboxConstrainedTaskCount: 0,
    subagentTaskCount: 0,
    middlewareAdjustedTaskCount: 0
  };

  for (const task of tasks) {
    const orchestration = readGatewayTaskOrchestrationSummary(task);
    if (!orchestration) {
      continue;
    }

    switch (orchestration.mode) {
      case "direct_response":
        summary.directResponseCount += 1;
        break;
      case "planner_only":
        summary.plannerOnlyCount += 1;
        break;
      case "plan_then_execute":
        summary.planThenExecuteCount += 1;
        break;
    }

    switch (orchestration.executionMode) {
      case "execution_adapter":
        summary.executionAdapterCount += 1;
        break;
      case "agent_loop":
        summary.agentLoopCount += 1;
        break;
    }

    switch (orchestration.plannerUsed) {
      case "heuristic":
        summary.heuristicPlannerCount += 1;
        break;
      case "llm":
        summary.llmPlannerCount += 1;
        break;
    }

    if (orchestration.memoryUsed) {
      summary.memoryAwareTaskCount += 1;
    }
    if ((orchestration.recallSignalCount ?? 0) > 0) {
      summary.recallAwareTaskCount += 1;
    }
    if (orchestration.sandboxDecision && orchestration.sandboxDecision !== "allow_execution") {
      summary.sandboxConstrainedTaskCount += 1;
    }
    if ((orchestration.subagentRequestCount ?? 0) > 0) {
      summary.subagentTaskCount += 1;
    }
    if ((orchestration.middlewareMessageCount ?? 0) > 0 || (orchestration.advisoryCount ?? 0) > 0) {
      summary.middlewareAdjustedTaskCount += 1;
    }
  }

  return summary;
}
