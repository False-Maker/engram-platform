import type {
  ExecutionAdapter,
  ExecutionDispatchInput
} from "@engram/core-execution";
import type {
  ExecutionEvent,
  ExecutionRun,
  JsonObject,
  TaskState
} from "@engram/shared-types";

import { buildGatewayExecutionLiveArtifact } from "./execution-live-audit.js";
import type { GatewayTaskEventHub } from "./task-event-hub.js";
import type { GatewayEnvironment } from "./main.js";

const MAX_LIVE_EXECUTION_EVENTS = 200;

type GatewayExecutionRunWithLive = ExecutionRun & {
  live?: {
    capturedEventCount: number;
    truncated: boolean;
    lastEventAt?: string;
    events: ExecutionEvent[];
  };
};

type GatewayDispatchInputWithHooks = ExecutionDispatchInput & {
  hooks?: {
    onExecutionEvent?(
      event: ExecutionEvent,
      context: {
        task: TaskState;
        run: ExecutionRun;
      }
    ): Promise<void> | void;
  };
};

type GatewayExecutionLiveCaptureState = {
  eventHub?: GatewayTaskEventHub;
  installed: boolean;
};

const captureStates = new WeakMap<GatewayEnvironment, GatewayExecutionLiveCaptureState>();

function cloneTaskState(task: TaskState): TaskState {
  return JSON.parse(JSON.stringify(task)) as TaskState;
}

function cloneExecutionRuns(runs: ExecutionRun[] | undefined): ExecutionRun[] | undefined {
  if (!runs) {
    return undefined;
  }

  return JSON.parse(JSON.stringify(runs)) as ExecutionRun[];
}

function cloneExecutionEvent(event: ExecutionEvent): ExecutionEvent {
  return JSON.parse(JSON.stringify(event)) as ExecutionEvent;
}

function withOptionalEventData(data: JsonObject | undefined): {
  data?: JsonObject;
} {
  return data ? { data } : {};
}

function buildExecutionEventHubKey(runId: string, event: ExecutionEvent): string {
  return [
    "execution",
    runId,
    event.timestamp,
    event.type,
    event.message
  ].join(":");
}

function appendLiveExecutionEvent(
  run: GatewayExecutionRunWithLive,
  event: ExecutionEvent
) {
  const live = run.live ?? {
    capturedEventCount: 0,
    truncated: false,
    events: []
  };

  live.capturedEventCount += 1;
  live.lastEventAt = event.timestamp;
  live.events.push(cloneExecutionEvent(event));

  const overflow = live.events.length - MAX_LIVE_EXECUTION_EVENTS;
  if (overflow > 0) {
    live.truncated = true;
    live.events.splice(0, overflow);
  }

  run.live = live;
}

async function syncLiveExecutionTaskState(
  env: GatewayEnvironment,
  liveTask: TaskState,
  lastMessage?: string
): Promise<void> {
  const stored = await env.sessionStore.getTask(liveTask.id);
  if (!stored) {
    return;
  }

  const next = cloneTaskState(stored);
  if (liveTask.executionTarget) {
    next.executionTarget = liveTask.executionTarget;
  } else {
    delete next.executionTarget;
  }
  if (liveTask.currentExecutionRunId) {
    next.currentExecutionRunId = liveTask.currentExecutionRunId;
  } else {
    delete next.currentExecutionRunId;
  }
  next.executionRuns = cloneExecutionRuns(liveTask.executionRuns) ?? [];
  if (liveTask.lastExecutionResult) {
    next.lastExecutionResult = liveTask.lastExecutionResult;
  }
  if (liveTask.startedAt) {
    next.startedAt = liveTask.startedAt;
  }

  const progress = {
    ...(next.progress ?? {})
  };
  if (typeof liveTask.progress?.totalSteps === "number") {
    progress.totalSteps = liveTask.progress.totalSteps;
  }
  if (typeof liveTask.progress?.completedSteps === "number") {
    progress.completedSteps = liveTask.progress.completedSteps;
  }
  if (lastMessage) {
    progress.lastMessage = lastMessage;
  } else if (liveTask.progress?.lastMessage) {
    progress.lastMessage = liveTask.progress.lastMessage;
  }
  if (Object.keys(progress).length > 0) {
    next.progress = progress;
  }

  next.updatedAt = env.clock.now();
  await env.sessionStore.attachTaskState(next);
}

function getCaptureState(env: GatewayEnvironment): GatewayExecutionLiveCaptureState {
  const existing = captureStates.get(env);
  if (existing) {
    return existing;
  }

  const created: GatewayExecutionLiveCaptureState = {
    installed: false
  };
  captureStates.set(env, created);
  return created;
}

async function publishExecutionActivation(
  env: GatewayEnvironment,
  task: TaskState
) {
  await syncLiveExecutionTaskState(env, task, task.progress?.lastMessage);
}

async function publishExecutionEvent(
  env: GatewayEnvironment,
  eventHub: GatewayTaskEventHub | undefined,
  task: TaskState,
  run: ExecutionRun,
  event: ExecutionEvent
) {
  appendLiveExecutionEvent(run as GatewayExecutionRunWithLive, event);
  task.progress = {
    ...(task.progress ?? {}),
    lastMessage: event.message
  };

  await syncLiveExecutionTaskState(env, task, event.message);
  const liveArtifact = buildGatewayExecutionLiveArtifact(task, run);
  if (liveArtifact) {
    await env.artifactStore.upsert(liveArtifact);
  }

  await eventHub?.emit({
    taskId: task.id,
    sessionId: task.sessionId,
    source: "execution",
    type: `execution.${event.type}`,
    message: event.message,
    createdAt: event.timestamp,
    key: buildExecutionEventHubKey(run.id, event),
    ...withOptionalEventData(event.data)
  });
}

export function installGatewayExecutionLiveCapture(
  env: GatewayEnvironment,
  options: {
    eventHub?: GatewayTaskEventHub;
  } = {}
) {
  const state = getCaptureState(env);
  if (options.eventHub) {
    state.eventHub = options.eventHub;
  }
  if (state.installed) {
    return;
  }

  state.installed = true;
  for (const [kind, adapter] of Object.entries(env.services.execution.adapters)) {
    const wrapped: ExecutionAdapter = {
      targetKind: adapter.targetKind,
      execute: async (input) => {
        const inputWithHooks = input as GatewayDispatchInputWithHooks;
        const nextInput = {
          ...input,
          hooks: {
            ...inputWithHooks.hooks,
            onExecutionEvent: async (event, context) => {
              await inputWithHooks.hooks?.onExecutionEvent?.(event, context);
              const latest = getCaptureState(env);
              await publishExecutionEvent(env, latest.eventHub, context.task, context.run, event);
            }
          }
        } as ExecutionDispatchInput;

        await publishExecutionActivation(env, input.task);
        try {
          return await adapter.execute(nextInput);
        } finally {
          delete (input.run as GatewayExecutionRunWithLive).live;
        }
      }
    };

    if (adapter.cancel) {
      wrapped.cancel = async (run) => adapter.cancel!(run);
    }

    if (adapter.resume) {
      wrapped.resume = async (input) => adapter.resume!(input);
    }

    env.services.execution.adapters[kind] = wrapped;
  }
}
