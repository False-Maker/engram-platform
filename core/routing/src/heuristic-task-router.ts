import type {
  ExecutionTargetKind,
  TaskRequest,
  TaskRoutingDecision,
  TaskType
} from "@engram/shared-types";

import { createRoutingDecision, type TaskRouter, type TaskRoutingInput } from "./task-router.js";

const ANALYSIS_PREFIXES = [
  "why ",
  "what ",
  "how ",
  "explain ",
  "compare ",
  "review ",
  "analyze ",
  "summarize "
];

const CODING_KEYWORDS = new Set([
  "bug",
  "build",
  "code",
  "compile",
  "component",
  "debug",
  "deploy",
  "edit",
  "error",
  "file",
  "fix",
  "function",
  "implement",
  "patch",
  "refactor",
  "script",
  "shell",
  "stacktrace",
  "test",
  "typescript"
]);

const PLANNING_KEYWORDS = new Set([
  "analyze",
  "architecture",
  "breakdown",
  "design",
  "investigate",
  "migrate",
  "plan",
  "research",
  "review",
  "strategy"
]);

function normalizeText(request: TaskRequest): string {
  return [
    request.title,
    request.objective,
    request.instruction
  ]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join("\n")
    .trim()
    .toLowerCase();
}

function hasCodeSignal(request: TaskRequest, text: string): boolean {
  if (request.executionTargetHint === "opencode") {
    return true;
  }

  if (request.workspace?.cwd || request.workspace?.rootDir || request.workspace?.workspaceId) {
    return true;
  }

  if (request.inputArtifactIds.length > 0) {
    return true;
  }

  if (text.includes("```")) {
    return true;
  }

  return text.split(/\s+/).some((word) => CODING_KEYWORDS.has(word));
}

function wantsPlanning(text: string): boolean {
  return text.split(/\s+/).some((word) => PLANNING_KEYWORDS.has(word))
    || text.length >= 280
    || text.includes("step by step")
    || text.includes("first ")
    || text.includes("then ");
}

function inferTaskType(
  request: TaskRequest,
  availableExecutionTargets: readonly ExecutionTargetKind[]
): TaskType {
  if (request.taskTypeHint) {
    return request.taskTypeHint;
  }

  const text = normalizeText(request);
  if (!text) {
    return "conversation";
  }

  const hasExecutionTarget = availableExecutionTargets.includes("opencode");
  const codeLike = hasCodeSignal(request, text);

  if (text.includes("memory maintenance") || text.includes("prune memory") || text.includes("sync memory")) {
    return "memory_maintenance";
  }

  if (codeLike) {
    if (!hasExecutionTarget) {
      return "analysis";
    }

    return wantsPlanning(text) ? "hybrid" : "coding";
  }

  if (ANALYSIS_PREFIXES.some((prefix) => text.startsWith(prefix)) || text.endsWith("?")) {
    return "analysis";
  }

  if (text.includes("summary") || text.includes("root cause") || text.includes("tradeoff")) {
    return "analysis";
  }

  return "conversation";
}

function resolveExecutionTarget(
  request: TaskRequest,
  availableExecutionTargets: readonly ExecutionTargetKind[],
  taskType: TaskType
): TaskRoutingDecision["executionTarget"] {
  const hint = request.executionTargetHint;
  if (hint === "none") {
    return "none";
  }

  if (hint && availableExecutionTargets.includes(hint)) {
    return hint;
  }

  if ((taskType === "coding" || taskType === "hybrid") && availableExecutionTargets.includes("opencode")) {
    return "opencode";
  }

  return "none";
}

export class HeuristicTaskRouter implements TaskRouter {
  async route(input: TaskRoutingInput): Promise<TaskRoutingDecision> {
    const availableExecutionTargets = input.availableExecutionTargets ?? [];
    const taskType = inferTaskType(input.request, availableExecutionTargets);
    const base = createRoutingDecision(taskType);
    const executionTarget = resolveExecutionTarget(input.request, availableExecutionTargets, taskType);

    if (executionTarget === "none" && (taskType === "coding" || taskType === "hybrid")) {
      return createRoutingDecision("analysis");
    }

    if (executionTarget === base.executionTarget) {
      return base;
    }

    return executionTarget === undefined
      ? { ...base }
      : {
          ...base,
          executionTarget
        };
  }
}
