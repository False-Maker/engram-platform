import type { TaskStep } from "@engram/shared-types";

import type { MiddlewareContext, OrchestrationMiddleware } from "./middleware-pipeline.js";

function cloneStep(step: TaskStep): TaskStep {
  return {
    ...step,
    dependsOn: [...step.dependsOn]
  };
}

export class SandboxOrchestrationMiddleware implements OrchestrationMiddleware {
  readonly name = "sandbox-orchestration";
  readonly order = 25;

  async after(ctx: MiddlewareContext): Promise<MiddlewareContext> {
    if (!ctx.plan) {
      return ctx;
    }

    if (ctx.decision.execution.shouldExecute) {
      return ctx;
    }

    const steps = ctx.plan.steps.map(cloneStep);
    let changed = false;
    for (const step of steps) {
      if (step.kind !== "execution") {
        continue;
      }

      step.status = "blocked";
      step.error = ctx.decision.sandbox.reasons[0] ?? ctx.decision.execution.reason;
      delete step.executionTarget;
      changed = true;
    }

    if (!changed) {
      return ctx;
    }

    return {
      ...ctx,
      plan: {
        ...ctx.plan,
        status: ctx.decision.sandbox.decision === "blocked" ? "blocked" : ctx.plan.status,
        steps,
        updatedAt: ctx.task.updatedAt
      },
      events: [
        ...ctx.events,
        {
          type: "sandbox_orchestration_blocked",
          message: `Sandbox-aware middleware changed the execution path: ${ctx.decision.execution.reason}`,
          timestamp: new Date().toISOString()
        }
      ]
    };
  }
}
