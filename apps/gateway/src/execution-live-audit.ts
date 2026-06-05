import type {
  Artifact,
  ExecutionRun,
  ExecutionRunLiveState,
  TaskState
} from "@engram/shared-types";

import type {
  GatewayExecutionRunEventSource,
  GatewayExecutionRunLiveState as GatewayExecutionRunLiveStateView,
  GatewayExecutionRunLiveSummary
} from "./gateway-api-types.js";

type GatewayExecutionLiveArtifactPayload = {
  version: 1;
  runId: string;
  taskId: string;
  sessionId: string;
  status: ExecutionRun["status"];
  live: GatewayExecutionRunLiveStateView;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function latestEvent(
  events: GatewayExecutionRunLiveStateView["events"]
): GatewayExecutionRunLiveSummary["latestEvent"] | undefined {
  const event = events.at(-1);
  if (!event) {
    return undefined;
  }

  return {
    type: event.type,
    message: event.message,
    timestamp: event.timestamp
  };
}

export function buildGatewayExecutionLiveArtifactId(runId: string): string {
  return `${runId}:execution-live-log`;
}

export function summarizeGatewayExecutionRunLiveState(
  runId: string,
  live: ExecutionRunLiveState,
  updatedAt: string
): GatewayExecutionRunLiveStateView {
  const events = cloneJson(live.events);

  return {
    artifactId: buildGatewayExecutionLiveArtifactId(runId),
    capturedEventCount: live.capturedEventCount,
    bufferedEventCount: events.length,
    truncated: live.truncated,
    ...(live.lastEventAt ? { lastEventAt: live.lastEventAt } : {}),
    ...(latestEvent(events) ? { latestEvent: latestEvent(events)! } : {}),
    updatedAt,
    events
  };
}

export function summarizeGatewayExecutionRunLiveSummary(
  live: GatewayExecutionRunLiveStateView | undefined
): GatewayExecutionRunLiveSummary | undefined {
  if (!live) {
    return undefined;
  }

  return {
    artifactId: live.artifactId,
    capturedEventCount: live.capturedEventCount,
    bufferedEventCount: live.bufferedEventCount,
    truncated: live.truncated,
    ...(live.lastEventAt ? { lastEventAt: live.lastEventAt } : {}),
    ...(live.latestEvent ? { latestEvent: live.latestEvent } : {})
  };
}

export function buildGatewayExecutionLiveArtifact(
  task: Pick<TaskState, "id" | "sessionId" | "threadId" | "workspaceId">,
  run: ExecutionRun
): Artifact | undefined {
  if (!run.live) {
    return undefined;
  }

  const updatedAt = run.live.lastEventAt ?? run.updatedAt ?? run.startedAt ?? new Date().toISOString();
  const live = summarizeGatewayExecutionRunLiveState(run.id, run.live, updatedAt);
  const payload: GatewayExecutionLiveArtifactPayload = {
    version: 1,
    runId: run.id,
    taskId: task.id,
    sessionId: task.sessionId,
    status: run.status,
    live
  };

  return {
    id: live.artifactId,
    kind: "log",
    scope: "task",
    label: `execution live event log (${run.id})`,
    description: "Persisted execution-live audit log for a single execution run.",
    taskId: task.id,
    sessionId: task.sessionId,
    ...(task.threadId ? { threadId: task.threadId } : {}),
    ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
    executionRunId: run.id,
    mimeType: "application/json",
    content: JSON.stringify(payload, null, 2),
    createdAt: run.startedAt ?? updatedAt,
    ...(updatedAt !== (run.startedAt ?? updatedAt) ? { updatedAt } : {})
  };
}

export function parseGatewayExecutionLiveArtifact(
  artifact: Pick<Artifact, "id" | "content"> | undefined
): GatewayExecutionRunLiveStateView | undefined {
  if (!artifact?.content) {
    return undefined;
  }

  const parsed = JSON.parse(artifact.content) as Partial<GatewayExecutionLiveArtifactPayload> | undefined;
  if (!isObject(parsed) || parsed.version !== 1 || !isObject(parsed.live)) {
    return undefined;
  }

  const live = parsed.live;
  if (
    typeof live.artifactId !== "string" ||
    asNumber(live.capturedEventCount) === undefined ||
    asNumber(live.bufferedEventCount) === undefined ||
    typeof live.truncated !== "boolean" ||
    typeof live.updatedAt !== "string" ||
    !Array.isArray(live.events)
  ) {
    return undefined;
  }

  const events = live.events.flatMap((event) => {
    if (
      !isObject(event) ||
      typeof event.type !== "string" ||
      typeof event.message !== "string" ||
      typeof event.timestamp !== "string"
    ) {
      return [];
    }

    const normalized = {
      type: event.type,
      message: event.message,
      timestamp: event.timestamp
    } as GatewayExecutionRunLiveStateView["events"][number];

    if (isObject(event.data)) {
      normalized.data = event.data as NonNullable<GatewayExecutionRunLiveStateView["events"][number]["data"]>;
    }

    return [normalized];
  });

  const latest = isObject(live.latestEvent)
    && typeof live.latestEvent.type === "string"
    && typeof live.latestEvent.message === "string"
    && typeof live.latestEvent.timestamp === "string"
    ? {
        type: live.latestEvent.type as GatewayExecutionRunLiveStateView["events"][number]["type"],
        message: live.latestEvent.message,
        timestamp: live.latestEvent.timestamp
      }
    : latestEvent(events);

  return {
    artifactId: live.artifactId,
    capturedEventCount: asNumber(live.capturedEventCount)!,
    bufferedEventCount: asNumber(live.bufferedEventCount)!,
    truncated: live.truncated,
    ...(asString(live.lastEventAt) ? { lastEventAt: asString(live.lastEventAt)! } : {}),
    ...(latest ? { latestEvent: latest } : {}),
    updatedAt: live.updatedAt,
    events
  };
}

export function resolveGatewayExecutionRunLiveState(
  run: ExecutionRun,
  artifacts: Array<Pick<Artifact, "id" | "content">> = []
): GatewayExecutionRunLiveStateView | undefined {
  if (run.live) {
    return summarizeGatewayExecutionRunLiveState(
      run.id,
      run.live,
      run.live.lastEventAt ?? run.updatedAt ?? run.startedAt ?? new Date().toISOString()
    );
  }

  const artifactId = buildGatewayExecutionLiveArtifactId(run.id);
  return parseGatewayExecutionLiveArtifact(
    artifacts.find((artifact) => artifact.id === artifactId)
  );
}

export function resolveGatewayExecutionEventSource(
  run: ExecutionRun,
  live: GatewayExecutionRunLiveStateView | undefined
): GatewayExecutionRunEventSource {
  if ((run.result?.events.length ?? 0) > 0) {
    return "result";
  }
  if (live) {
    return "live";
  }

  return "none";
}
