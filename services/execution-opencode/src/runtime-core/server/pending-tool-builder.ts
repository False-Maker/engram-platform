import { MessageV2 } from "../session/message-v2.js";
import { MessageID, SessionID } from "../session/schema.js";
import type { SessionToolContinuationStrategy } from "./session-execution.js";
import { collectPendingToolContinuationMetadata } from "./pending-tool-continuation.js";
import { collectPendingShellRuntimeResumeMetadata } from "./pending-shell-runtime-resume-state.js";
import {
  attachToolPartIdentity,
  createPendingToolPartSeed,
  type ToolPartSeed
} from "./tool-part-seed.js";

export type PendingToolSeed = ToolPartSeed;

export interface CreatePendingToolSeedInput {
  tool: string;
  input: Record<string, unknown>;
  raw: string;
  strategy?: SessionToolContinuationStrategy;
  callID?: string;
  metadata?: Record<string, unknown>;
}

export interface CreatePendingToolPartInput {
  sessionID: SessionID;
  messageID: MessageID;
  tool: string;
  input: Record<string, unknown>;
  raw: string;
  strategy?: SessionToolContinuationStrategy;
  callID?: string;
  metadata?: Record<string, unknown>;
}

export interface CreatePendingLocalShellToolSeedInput {
  command: string;
  shell?: string;
  strategy?: SessionToolContinuationStrategy;
  callID?: string;
  metadata?: Record<string, unknown>;
}

export interface CreatePendingLocalShellToolPartInput {
  sessionID: SessionID;
  messageID: MessageID;
  command: string;
  shell?: string;
  strategy?: SessionToolContinuationStrategy;
  callID?: string;
  metadata?: Record<string, unknown>;
}

export function createPendingToolSeed(input: CreatePendingToolSeedInput): PendingToolSeed {
  const strategy = input.strategy ?? "synthetic_complete";
  const pendingTool = createPendingToolPartSeed({
    callID: input.callID ?? createPendingToolCallID(input.tool),
    tool: input.tool,
    toolInput: input.input,
    raw: input.raw,
    metadata: input.metadata
  });

  return {
    ...pendingTool,
    metadata: collectPendingToolContinuationMetadata(pendingTool, strategy, {
      stateStatus: strategy === "runtime_resume" ? "pending" : undefined
    })
  };
}

export function createPendingToolPart(input: CreatePendingToolPartInput): MessageV2.ToolPart {
  const pendingTool = createPendingToolSeed({
    tool: input.tool,
    input: input.input,
    raw: input.raw,
    strategy: input.strategy,
    callID: input.callID,
    metadata: input.metadata
  });

  return attachToolPartIdentity(pendingTool, {
    sessionID: input.sessionID,
    messageID: input.messageID
  });
}

export function createPendingLocalShellToolSeed(input: CreatePendingLocalShellToolSeedInput) {
  const pendingTool = createPendingToolSeed({
    tool: "bash",
    input: {
      command: input.command,
      ...(input.shell ? { shell: input.shell } : {})
    },
    raw: input.command,
    strategy: input.strategy ?? "runtime_resume",
    callID: input.callID,
    metadata: input.metadata
  });

  return {
    ...pendingTool,
    metadata: collectPendingShellRuntimeResumeMetadata(pendingTool, "runtime_resume", {
      shellStateStatus: "pending",
      runtimeStateStatus: "pending",
      backing: "state_only",
      shell: input.shell
    })
  };
}

export function createPendingLocalShellToolPart(input: CreatePendingLocalShellToolPartInput) {
  const pendingTool = createPendingLocalShellToolSeed(input);
  return attachToolPartIdentity(pendingTool, {
    sessionID: input.sessionID,
    messageID: input.messageID
  });
}

function createPendingToolCallID(tool: string) {
  return `pending_${tool}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
