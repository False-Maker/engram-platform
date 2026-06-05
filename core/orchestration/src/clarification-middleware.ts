import type { MiddlewareContext, OrchestrationMiddleware } from "./middleware-pipeline.js";

const MIN_PROMPT_LENGTH = 10;

export class ClarificationMiddleware implements OrchestrationMiddleware {
  readonly name = "clarification";
  readonly order = 30;

  async before(ctx: MiddlewareContext): Promise<MiddlewareContext> {
    // Only flag tasks that have no plan yet and a very short prompt.
    // Does not abort — the planner decides whether to ask.
    const hasNoPlan = ctx.task.plan === undefined;
    const prompt = ctx.task.title ?? "";
    const isTooShort = prompt.trim().length < MIN_PROMPT_LENGTH;

    if (hasNoPlan && isTooShort) {
      const event = {
        type: "clarification_suggested",
        message: `Task prompt is short (${prompt.trim().length} chars). Consider asking for clarification before planning.`,
        timestamp: new Date().toISOString(),
      };
      return { ...ctx, events: [...ctx.events, event] };
    }

    return ctx;
  }
}
