import type {
  EnsureOpencodeSessionInput,
  ExecutionOpencodeServiceConfig,
  OpencodeServiceHealthStatus,
  PromptOpencodeSessionInput,
  PromptOpencodeSessionOutput
} from "./types.js";

import { checkOpencodeServiceHealth } from "./health.js";
import { createOpencodeRuntimeClient } from "./factory.js";

export type OpencodeLocalSmokeInput = {
  config: ExecutionOpencodeServiceConfig;
  directory: string;
  prompt: string;
  sessionId?: string;
  title?: string;
};

export type OpencodeLocalSmokeResult = {
  health: OpencodeServiceHealthStatus;
  ensuredSession?: {
    id: string;
    directory: string;
    title?: string;
  };
  promptResult?: PromptOpencodeSessionOutput;
};

export async function runOpencodeLocalSmoke(
  input: OpencodeLocalSmokeInput
): Promise<OpencodeLocalSmokeResult> {
  const health = await checkOpencodeServiceHealth(input.config, input.directory);
  if (!health.ok) {
    return {
      health
    };
  }

  const client = createOpencodeRuntimeClient(input.config);
  const ensureSessionInput: EnsureOpencodeSessionInput = {
    directory: input.directory,
    strategy: input.config.options.sessionLifecycle?.strategy ?? "reuse_or_create"
  };

  if (input.sessionId) {
    ensureSessionInput.sessionId = input.sessionId;
  }

  const sessionTitle = input.title
    ?? input.config.options.sessionLifecycle?.defaultTitle
    ?? input.config.options.defaultSessionTitle;
  if (sessionTitle) {
    ensureSessionInput.title = sessionTitle;
  }

  const session = await client.ensureSession(ensureSessionInput);

  const promptInput: PromptOpencodeSessionInput = {
    sessionId: session.id,
    directory: input.directory,
    parts: [
      {
        type: "text",
        text: input.prompt
      }
    ]
  };

  if (input.config.options.agent) {
    promptInput.agent = input.config.options.agent;
  }

  if (input.config.options.model) {
    promptInput.model = input.config.options.model;
  }

  if (input.config.options.tools) {
    promptInput.tools = input.config.options.tools;
  }

  const promptResult = await client.prompt(promptInput);

  const ensuredSession: NonNullable<OpencodeLocalSmokeResult["ensuredSession"]> = {
    id: session.id,
    directory: session.directory
  };

  if (session.title) {
    ensuredSession.title = session.title;
  }

  return {
    health,
    ensuredSession,
    promptResult
  };
}
