import type { TaskStep } from "@engram/shared-types";
import type { MiddlewareContext, OrchestrationMiddleware } from "./middleware-pipeline.js";
import { createTodoTracker, renderTodoReminder } from "./todo-tracker.js";
import type { TodoItem, TodoStatus } from "./todo-tracker.js";

const METADATA_KEY = "_todoTracker";

function stepStatusToTodoStatus(step: TaskStep): TodoStatus {
  switch (step.status) {
    case "completed":
      return "completed";
    case "in_progress":
      return "in_progress";
    case "blocked":
      return "blocked";
    default:
      return "pending";
  }
}

function stepsToTodos(steps: readonly TaskStep[]): TodoItem[] {
  return steps.map((step) => ({
    id: step.id,
    content: step.title,
    status: stepStatusToTodoStatus(step),
  }));
}

export class TodoTrackerMiddleware implements OrchestrationMiddleware {
  readonly name = "todo-tracker";
  readonly order = 20;

  async before(ctx: MiddlewareContext): Promise<MiddlewareContext> {
    const steps = ctx.task.plan?.steps ?? [];
    const tracker = createTodoTracker(stepsToTodos(steps));
    return {
      ...ctx,
      metadata: { ...ctx.metadata, [METADATA_KEY]: tracker },
    };
  }

  async after(ctx: MiddlewareContext): Promise<MiddlewareContext> {
    const tracker = ctx.metadata[METADATA_KEY];
    if (!tracker || typeof tracker !== "object" || !("list" in tracker)) {
      return ctx;
    }

    const items = (tracker as ReturnType<typeof createTodoTracker>).list();
    const pending = items.filter((item) => item.status === "pending" || item.status === "in_progress");
    if (pending.length === 0) {
      return ctx;
    }

    const reminder = renderTodoReminder(pending);
    const event = {
      type: "todo_reminder",
      message: reminder,
      timestamp: new Date().toISOString(),
    };
    return { ...ctx, events: [...ctx.events, event] };
  }
}
