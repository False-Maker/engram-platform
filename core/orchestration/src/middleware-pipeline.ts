import type { MemoryBundle, TaskPlan, TaskState } from "@engram/shared-types";
import { ClarificationMiddleware } from "./clarification-middleware.js";
import { LoopDetectionMiddleware } from "./loop-detection-middleware.js";
import { MemoryOrchestrationMiddleware } from "./memory-orchestration-middleware.js";
import type {
  OrchestrationDecision,
  OrchestrationDiagnostics,
  OrchestrationEvent,
  OrchestrationRecallSummary,
  OrchestrationSubagentRequest,
  OrchestrationRuntimeContext,
  OrchestrationWorkspaceContext
} from "./orchestration-domain.js";
import { SandboxOrchestrationMiddleware } from "./sandbox-orchestration-middleware.js";
import { SubagentOrchestrationMiddleware } from "./subagent-orchestration-middleware.js";
import { TodoTrackerMiddleware } from "./todo-tracker-middleware.js";

export type MiddlewareContext = {
  task: TaskState;
  plan?: TaskPlan;
  memoryBundle?: MemoryBundle;
  workspace: OrchestrationWorkspaceContext;
  runtime: OrchestrationRuntimeContext;
  recall?: OrchestrationRecallSummary;
  decision: OrchestrationDecision;
  diagnostics: OrchestrationDiagnostics;
  subagentRequests: OrchestrationSubagentRequest[];
  events: OrchestrationEvent[];
  metadata: Record<string, unknown>;
};

export interface OrchestrationMiddleware {
  readonly name: string;
  readonly order: number;
  before?(ctx: MiddlewareContext): Promise<MiddlewareContext>;
  after?(ctx: MiddlewareContext): Promise<MiddlewareContext>;
}

export type MiddlewarePipelineConfig = {
  middlewares: OrchestrationMiddleware[];
};

export type PipelineResult = {
  context: MiddlewareContext;
  aborted: boolean;
  abortReason?: string;
};

function readAbortReason(metadata: Record<string, unknown>): string | undefined {
  const value = metadata._abortReason;
  return typeof value === "string" ? value : undefined;
}

export function sortMiddlewares(middlewares: OrchestrationMiddleware[]): OrchestrationMiddleware[] {
  const sorted = [...middlewares].sort((left, right) => {
    if (left.order !== right.order) {
      return left.order - right.order;
    }

    return left.name.localeCompare(right.name);
  });

  const deduped = new Map<string, OrchestrationMiddleware>();
  for (const middleware of sorted) {
    if (!deduped.has(middleware.name)) {
      deduped.set(middleware.name, middleware);
    }
  }

  return [...deduped.values()];
}

export class MiddlewarePipeline {
  private readonly middlewares: OrchestrationMiddleware[];

  constructor(config: MiddlewarePipelineConfig) {
    this.middlewares = sortMiddlewares(config.middlewares);
  }

  async runBefore(initial: MiddlewareContext): Promise<PipelineResult> {
    let context = initial;

    for (const middleware of this.middlewares) {
      if (middleware.before) {
        context = await middleware.before(context);
      }

      if (context.metadata._abort === true) {
        const result: PipelineResult = { context, aborted: false };
        result.aborted = true;
        const reason = readAbortReason(context.metadata);
        if (reason !== undefined) {
          result.abortReason = reason;
        }
        return result;
      }
    }

    return {
      context,
      aborted: false
    };
  }

  async runAfter(initial: MiddlewareContext): Promise<PipelineResult> {
    let context = initial;

    for (const middleware of [...this.middlewares].reverse()) {
      if (middleware.after) {
        context = await middleware.after(context);
      }
    }

    return {
      context,
      aborted: false
    };
  }

  async execute(initial: MiddlewareContext): Promise<PipelineResult> {
    const before = await this.runBefore(initial);
    if (before.aborted) {
      return before;
    }

    return this.runAfter(before.context);
  }
}

export function createDefaultPipeline(
  options?: { enableLoopDetection?: boolean; enableTodoTracking?: boolean }
): MiddlewarePipeline {
  const middlewares: OrchestrationMiddleware[] = [new ClarificationMiddleware()];
  middlewares.push(new MemoryOrchestrationMiddleware());
  middlewares.push(new SandboxOrchestrationMiddleware());

  if (options?.enableLoopDetection !== false) {
    middlewares.push(new LoopDetectionMiddleware());
  }
  if (options?.enableTodoTracking !== false) {
    middlewares.push(new TodoTrackerMiddleware());
  }
  middlewares.push(new SubagentOrchestrationMiddleware());

  return new MiddlewarePipeline({ middlewares });
}
