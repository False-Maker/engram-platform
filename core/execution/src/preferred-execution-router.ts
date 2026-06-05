import type { ExecutionTarget } from "@engram/shared-types";

import { selectExecutionTarget, type ExecutionRouter, type ExecutionRoutingInput } from "./execution-router.js";

function scoreTarget(
  target: ExecutionTarget,
  input: ExecutionRoutingInput
): number {
  let score = 0;

  if (input.preferredTarget && input.preferredTarget !== "none" && target.kind === input.preferredTarget) {
    score += 100;
  }

  if (input.task.request.executionTargetHint && input.task.request.executionTargetHint !== "none"
    && target.kind === input.task.request.executionTargetHint) {
    score += 80;
  }

  if (input.task.routing.executionTarget && input.task.routing.executionTarget !== "none"
    && target.kind === input.task.routing.executionTarget) {
    score += 50;
  }

  if (target.supportsResumableSessions) {
    score += 10;
  }

  if (target.supportsStreaming) {
    score += 5;
  }

  return score;
}

export class PreferredExecutionRouter implements ExecutionRouter {
  async resolveTarget(input: ExecutionRoutingInput): Promise<ExecutionTarget> {
    if (input.availableTargets.length === 0) {
      return selectExecutionTarget(input);
    }

    const ranked = [...input.availableTargets]
      .sort((left, right) => scoreTarget(right, input) - scoreTarget(left, input));

    return ranked[0] ?? selectExecutionTarget(input);
  }
}
