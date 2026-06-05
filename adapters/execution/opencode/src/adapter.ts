import type {
  ExecutionAdapter,
  ExecutionDispatchInput
} from "@engram/core-execution";
import type { ExecutionResult, ExecutionTargetKind } from "@engram/shared-types";

import { OpencodeArtifactMapper } from "./artifact-map.js";
import { mapOpencodeEvent } from "./event-map.js";
import { toOpencodePromptRequest } from "./request-map.js";
import type { OpencodeEvent, OpencodeTransport } from "./types.js";

function createExecutionEventKey(event: ExecutionResult["events"][number]): string {
  return [
    event.type,
    event.timestamp,
    event.message,
    JSON.stringify(event.data ?? {})
  ].join("|");
}

type ExecutionDispatchInputWithHooks = ExecutionDispatchInput & {
  hooks?: {
    onExecutionEvent?(
      event: ExecutionResult["events"][number],
      context: {
        task: ExecutionDispatchInput["task"];
        run: ExecutionDispatchInput["run"];
      }
    ): Promise<void> | void;
  };
};

export class OpencodeExecutionAdapter implements ExecutionAdapter {
  readonly targetKind: ExecutionTargetKind = "opencode";

  constructor(
    private readonly transport: OpencodeTransport,
    private readonly artifactMapper = new OpencodeArtifactMapper()
  ) {}

  async execute(input: ExecutionDispatchInput): Promise<ExecutionResult> {
    const request = toOpencodePromptRequest(input);
    const hooks = (input as ExecutionDispatchInputWithHooks).hooks;
    const events: ExecutionResult["events"] = [];
    const seenKeys = new Set<string>();
    const appendEvent = async (event: OpencodeEvent) => {
      const mapped = mapOpencodeEvent(event);
      const key = createExecutionEventKey(mapped);
      if (seenKeys.has(key)) {
        return;
      }

      seenKeys.add(key);
      events.push(mapped);
      await hooks?.onExecutionEvent?.(mapped, {
        task: input.task,
        run: input.run
      });
    };
    const rawResult = await this.transport.prompt(request, {
      onSessionReady: (sessionId) => {
        input.run.runtimeSessionId = sessionId;
      },
      onEvent: appendEvent
    });

    input.run.runtimeSessionId = rawResult.sessionId;

    for (const event of rawResult.events) {
      await appendEvent(event);
    }

    const artifacts = this.artifactMapper.toArtifacts({
      run: input.run,
      rawResult
    });

    const result: ExecutionResult = {
      runId: input.run.id,
      status: rawResult.status ?? "success",
      summary: rawResult.summary ?? rawResult.assistantText ?? "opencode execution completed",
      fileChanges: (rawResult.diff ?? []).map((entry) => ({
        path: entry.file,
        kind: entry.kind ?? "update"
      })),
      artifacts,
      events,
      completedAt: rawResult.completedAt
    };

    if (rawResult.assistantText) {
      result.finalResponse = rawResult.assistantText;
    }

    if (typeof rawResult.exitCode === "number") {
      result.exitCode = rawResult.exitCode;
    }

    if (rawResult.aggregatedOutput) {
      result.aggregatedOutput = rawResult.aggregatedOutput;
    }

    if (rawResult.usage) {
      result.usage = rawResult.usage;
    }

    if (input.run.startedAt) {
      result.startedAt = input.run.startedAt;
    }

    return result;
  }

  async cancel(run: ExecutionDispatchInput["run"]): Promise<void> {
    if (!this.transport.cancelSession) {
      throw new Error("Opencode transport does not support cancellation");
    }

    if (!run.runtimeSessionId) {
      throw new Error("Execution run is not attached to an opencode runtime session yet");
    }

    if (!run.workingDirectory) {
      throw new Error("Execution run is missing a working directory");
    }

    await this.transport.cancelSession(run.runtimeSessionId, run.workingDirectory);
  }
}
