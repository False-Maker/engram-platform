import type {
  ExecutionTarget,
  ExecutionTargetKind,
  TaskState
} from "@engram/shared-types";

export type ExecutionRoutingInput = {
  task: TaskState;
  availableTargets: ExecutionTarget[];
  preferredTarget?: ExecutionTargetKind | "none";
};

export interface ExecutionRouter {
  resolveTarget(input: ExecutionRoutingInput): Promise<ExecutionTarget>;
}

export function selectExecutionTarget(input: ExecutionRoutingInput): ExecutionTarget {
  const { availableTargets, preferredTarget } = input;

  if (availableTargets.length === 0) {
    throw new Error("No execution targets are registered");
  }

  if (preferredTarget && preferredTarget !== "none") {
    const matched = availableTargets.find((target) => target.kind === preferredTarget);
    if (matched) {
      return matched;
    }
  }

  return availableTargets[0]!;
}
