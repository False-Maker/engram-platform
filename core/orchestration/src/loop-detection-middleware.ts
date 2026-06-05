import { detectLoopPattern } from "./loop-detection.js";
import type { MiddlewareContext, OrchestrationMiddleware } from "./middleware-pipeline.js";

export class LoopDetectionMiddleware implements OrchestrationMiddleware {
  readonly name = "loop-detection";
  readonly order = 10;

  async before(ctx: MiddlewareContext): Promise<MiddlewareContext> {
    const steps = ctx.task.plan?.steps ?? [];
    if (steps.length === 0) {
      return ctx;
    }

    const recentTitles = steps.map((s) => s.title);
    const decision = detectLoopPattern(recentTitles);

    if (decision.shouldStop) {
      const last = recentTitles[recentTitles.length - 1] ?? "unknown";
      return {
        ...ctx,
        metadata: {
          ...ctx.metadata,
          _abort: true,
          _abortReason: `Loop detected: step "${last}" repeated ${decision.repeatedCount} times`,
        },
      };
    }

    if (decision.shouldWarn) {
      const event = {
        type: "loop_warning",
        message: `Possible loop: a plan step has been repeated ${decision.repeatedCount} times`,
        timestamp: new Date().toISOString(),
      };
      return { ...ctx, events: [...ctx.events, event] };
    }

    return ctx;
  }
}
