import type {
  ExecutionTargetKind,
  TaskRequest,
  TaskRoutingDecision,
  TaskType
} from "@engram/shared-types";

export type TaskRoutingInput = {
  request: TaskRequest;
  availableExecutionTargets?: ExecutionTargetKind[];
};

export interface TaskRouter {
  route(input: TaskRoutingInput): Promise<TaskRoutingDecision>;
}

export function createRoutingDecision(taskType: TaskType): TaskRoutingDecision {
  switch (taskType) {
    case "analysis":
      return {
        taskType,
        requiresPlanner: true,
        requiresMemoryRead: true,
        requiresMemoryWrite: true,
        executionTarget: "none",
        orchestrationMode: "planner",
        artifactPolicy: "standard"
      };
    case "coding":
      return {
        taskType,
        requiresPlanner: false,
        requiresMemoryRead: true,
        requiresMemoryWrite: true,
        executionTarget: "opencode",
        orchestrationMode: "none",
        artifactPolicy: "full"
      };
    case "hybrid":
      return {
        taskType,
        requiresPlanner: true,
        requiresMemoryRead: true,
        requiresMemoryWrite: true,
        executionTarget: "opencode",
        orchestrationMode: "planner_then_execute",
        artifactPolicy: "full"
      };
    case "memory_maintenance":
      return {
        taskType,
        requiresPlanner: false,
        requiresMemoryRead: false,
        requiresMemoryWrite: true,
        executionTarget: "none",
        orchestrationMode: "none",
        artifactPolicy: "minimal"
      };
    case "conversation":
    default:
      return {
        taskType: "conversation",
        requiresPlanner: false,
        requiresMemoryRead: true,
        requiresMemoryWrite: false,
        executionTarget: "none",
        orchestrationMode: "none",
        artifactPolicy: "minimal"
      };
  }
}

export function resolveTaskType(request: TaskRequest): TaskType {
  return request.taskTypeHint ?? "conversation";
}
