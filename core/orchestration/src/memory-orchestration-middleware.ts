import type { TaskStep } from "@engram/shared-types";

import type { MiddlewareContext, OrchestrationMiddleware } from "./middleware-pipeline.js";

function cloneStep(step: TaskStep): TaskStep {
  return {
    ...step,
    dependsOn: [...step.dependsOn]
  };
}

export class MemoryOrchestrationMiddleware implements OrchestrationMiddleware {
  readonly name = "memory-orchestration";
  readonly order = 15;

  async before(ctx: MiddlewareContext): Promise<MiddlewareContext> {
    const influences = ctx.decision.memory.influences;
    if (influences.length === 0) {
      return ctx;
    }

    return {
      ...ctx,
      diagnostics: {
        ...ctx.diagnostics,
        memorySignals: [...new Set([...ctx.diagnostics.memorySignals, ...influences])]
      }
    };
  }

  async after(ctx: MiddlewareContext): Promise<MiddlewareContext> {
    if (!ctx.plan) {
      return ctx;
    }

    const shouldInjectMemoryStep = ctx.decision.memory.influences.length > 0
      && !ctx.plan.steps.some((step) => step.kind === "memory");
    if (!shouldInjectMemoryStep) {
      return ctx;
    }

    const steps = ctx.plan.steps.map(cloneStep);
    const anchorIndex = steps.findIndex((step) => step.kind === "execution" || step.kind === "subtask" || step.kind === "review");
    const memoryStep: TaskStep = {
      id: `${ctx.plan.id}:memory:${steps.length + 1}`,
      title: "Apply recalled memory, workspace facts, and learning signals before execution",
      kind: "memory",
      status: "completed",
      dependsOn: anchorIndex > 0 ? [steps[anchorIndex - 1]!.id] : [],
      summary: ctx.decision.memory.influences.slice(0, 3).join(" | "),
      startedAt: ctx.task.updatedAt,
      completedAt: ctx.task.updatedAt
    };

    if (anchorIndex >= 0) {
      const anchor = steps[anchorIndex]!;
      anchor.dependsOn = [...new Set([memoryStep.id, ...anchor.dependsOn])];
      steps.splice(anchorIndex, 0, memoryStep);
    } else {
      steps.push(memoryStep);
    }

    return {
      ...ctx,
      plan: {
        ...ctx.plan,
        steps,
        updatedAt: ctx.task.updatedAt
      },
      events: [
        ...ctx.events,
        {
          type: "memory_step_injected",
          message: "Memory-aware middleware injected a dedicated memory step into the orchestration plan.",
          timestamp: new Date().toISOString()
        }
      ]
    };
  }
}
