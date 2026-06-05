import type {
  OpencodePromptHooks,
  OpencodeRuntimeResult,
  OpencodeTransport,
  OpencodePromptRequest
} from "@engram/adapter-execution-opencode";

import type {
  EnsureOpencodeSessionInput,
  ExecutionOpencodeServiceOptions,
  OpencodeRuntimeClient,
  PromptOpencodeSessionInput
} from "./types.js";

function buildPromptInput(
  request: OpencodePromptRequest,
  sessionId: string,
  options: ExecutionOpencodeServiceOptions
): PromptOpencodeSessionInput {
  const input: PromptOpencodeSessionInput = {
    sessionId,
    directory: request.directory!,
    parts: request.parts
  };

  if (request.messageId) {
    input.messageId = request.messageId;
  }

  if (request.system) {
    input.system = request.system;
  }

  if (request.context) {
    input.context = request.context;
  }

  if (typeof request.noReply === "boolean") {
    input.noReply = request.noReply;
  }

  if (options.agent) {
    input.agent = options.agent;
  }

  if (options.model) {
    input.model = options.model;
  }

  if (options.tools) {
    input.tools = options.tools;
  }

  return input;
}

export class ServiceOpencodeTransport implements OpencodeTransport {
  constructor(
    private readonly client: OpencodeRuntimeClient,
    private readonly options: ExecutionOpencodeServiceOptions = {}
  ) {}

  async prompt(
    request: OpencodePromptRequest,
    hooks: OpencodePromptHooks = {}
  ): Promise<OpencodeRuntimeResult> {
    if (!request.directory) {
      throw new Error("Opencode prompt requires a working directory");
    }

    const sessionLifecycle = this.options.sessionLifecycle;
    const ensureSessionInput: EnsureOpencodeSessionInput = {
      directory: request.directory,
    };

    if (request.sessionId) {
      ensureSessionInput.sessionId = request.sessionId;
    }

    const sessionTitle = sessionLifecycle?.defaultTitle ?? this.options.defaultSessionTitle;
    if (sessionTitle) {
      ensureSessionInput.title = sessionTitle;
    }

    if (sessionLifecycle?.strategy) {
      ensureSessionInput.strategy = sessionLifecycle.strategy;
    }

    const session = await this.client.ensureSession(ensureSessionInput);
    hooks.onSessionReady?.(session.id);
    let response;

    try {
      response = await this.client.prompt(
        buildPromptInput(request, session.id, this.options),
        {
          onEvent: hooks.onEvent
        }
      );
    } catch (error) {
      if (sessionLifecycle?.abortOnError && this.client.abortSession) {
        await this.client.abortSession(session.id, request.directory).catch(() => undefined);
      }
      throw error;
    }

    const result: OpencodeRuntimeResult = {
      sessionId: response.sessionId,
      events: response.events ?? [],
      completedAt: response.completedAt ?? new Date().toISOString()
    };

    if (response.assistantText) {
      result.assistantText = response.assistantText;
    }

    if (response.status) {
      result.status = response.status;
    }

    if (response.summary) {
      result.summary = response.summary;
    }

    if (response.diff) {
      result.diff = response.diff;
    }

    if (response.artifacts) {
      result.artifacts = response.artifacts;
    }

    if (typeof response.exitCode === "number") {
      result.exitCode = response.exitCode;
    }

    if (response.aggregatedOutput) {
      result.aggregatedOutput = response.aggregatedOutput;
    }

    if (response.usage) {
      result.usage = response.usage;
    }

    if (response.metadata) {
      result.metadata = response.metadata;
    }

    return result;
  }

  async cancelSession(sessionId: string, directory: string): Promise<void> {
    if (!this.client.abortSession) {
      throw new Error("Configured opencode runtime client does not support cancellation");
    }

    await this.client.abortSession(sessionId, directory);
  }
}
