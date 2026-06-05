import { MessageV2 } from "../session/message-v2.js";
import { Session } from "../session/session.js";
import type { LocalShellExecutionResult } from "./local-shell.js";
import type { PendingToolSeed } from "./pending-tool-builder.js";
import type { SessionExecutionObserver } from "./session-execution.js";
import { collectShellToolPartMetadata } from "./shell-tool-part-metadata.js";
import {
  createCompletedToolPartSeed,
  createErroredToolPartSeed,
  createRunningToolPartSeed
} from "./tool-part-seed.js";

export interface SessionShellPendingToolPersistenceInput {
  session: Session.Info;
  pendingTool: PendingToolSeed;
  observer?: SessionExecutionObserver;
}

export interface SessionShellPendingToolPersistence {
  persistPendingTool(input: SessionShellPendingToolPersistenceInput): Promise<void>;
}

export function createNoopSessionShellPendingToolPersistence(): SessionShellPendingToolPersistence {
  return {
    async persistPendingTool() {}
  };
}

export function createRunningLocalShellToolPart(input: {
  pendingTool: PendingToolSeed;
  startedAt: number;
  cwd: string;
}): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return createRunningToolPartSeed({
    callID: input.pendingTool.callID,
    tool: input.pendingTool.tool,
    toolInput: input.pendingTool.state.input,
    startedAt: input.startedAt,
    title: "Shell command running",
    metadata: collectShellToolPartMetadata(input.pendingTool, "runtime_resume", {
      shellStateStatus: "running",
      runtimeStateStatus: "continuing",
      backing: "active_execution",
      cwd: input.cwd
    })
  });
}

export function createCompletedLocalShellToolPart(input: {
  pendingTool: PendingToolSeed;
  result: LocalShellExecutionResult;
  cwd: string;
  output: string;
}): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return createCompletedToolPartSeed({
    callID: input.pendingTool.callID,
    tool: input.pendingTool.tool,
    toolInput: {
      ...input.pendingTool.state.input,
      shell: input.result.shell
    },
    title: "Shell command completed",
    metadata: collectShellToolPartMetadata(
      input.pendingTool,
      "runtime_resume",
      {
        shellStateStatus: "completed",
        runtimeStateStatus: "completed",
        backing: "terminal_record",
        cwd: input.cwd,
        shell: input.result.shell
      },
      {
        exitCode: input.result.exitCode,
        signal: input.result.signal,
        timedOut: input.result.timedOut,
        truncated: input.result.truncated
      }
    ),
    output: input.output,
    startedAt: input.result.startedAt,
    completedAt: input.result.finishedAt
  });
}

export function createErroredLocalShellToolPart(input: {
  pendingTool: PendingToolSeed;
  result: LocalShellExecutionResult;
  cwd: string;
  error: string;
}): Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> {
  return createErroredToolPartSeed({
    callID: input.pendingTool.callID,
    tool: input.pendingTool.tool,
    toolInput: {
      ...input.pendingTool.state.input,
      shell: input.result.shell
    },
    error: input.error,
    metadata: collectShellToolPartMetadata(
      input.pendingTool,
      "runtime_resume",
      {
        shellStateStatus: input.result.aborted ? "aborted" : "error",
        runtimeStateStatus: input.result.aborted ? "aborted" : "completed",
        backing: "terminal_record",
        cwd: input.cwd,
        shell: input.result.shell
      },
      {
        exitCode: input.result.exitCode,
        signal: input.result.signal,
        timedOut: input.result.timedOut,
        truncated: input.result.truncated
      }
    ),
    startedAt: input.result.startedAt,
    completedAt: input.result.finishedAt
  });
}
