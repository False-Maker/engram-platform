import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";

import { Command } from "../command/index.js";
import { ModelID, ProviderID } from "../provider/schema.js";
import { MessageV2 } from "../session/message-v2.js";
import { SessionPrompt } from "../session/prompt.js";
import { SessionID } from "../session/schema.js";
import { Session } from "../session/session.js";
import { Snapshot } from "../snapshot/index.js";
import { Bus } from "../bus/index.js";
import { resolveInlineCommand, type InlineResolvedCommand } from "./command-resolver.js";
import { Event } from "./event.js";
import {
  buildInlineShellReasoningText,
  buildInlineInitReasoningText,
  buildInlineInitText,
  buildInlineShellSummaryText,
  buildPreparedCommandNotes,
  buildPromptExecutionNotes,
  buildSessionContinuationNotes,
  formatCommandInvocation,
  summarizePromptPartInputs,
  truncateExecutionText
} from "./execution-copy.js";
import {
  createPendingLocalShellToolSeed
} from "./pending-tool-builder.js";
import { createPendingToolContinuationAdapter } from "./pending-tool-continuation.js";
import {
  createPendingShellContinuationAdapter,
  type PendingShellContinuationAdapter
} from "./pending-shell-continuation.js";
import {
  buildPendingShellRuntimeResumeState
} from "./pending-shell-runtime-resume-state.js";
import type { PendingShellRuntimeResumeResolver } from "./pending-shell-runtime-resume-resolver.js";
import type { PendingShellRuntimeResumeHandler } from "./pending-shell-runtime-resume.js";
import {
  createInMemorySessionLocalPendingShellRuntimeResumeStore,
  createSessionLocalPendingShellRuntimeActiveExecution,
  createSessionLocalPendingShellRuntimeResumeHandler,
  createSessionLocalPendingShellRuntimeResumeRecord,
  createSessionLocalPendingShellRuntimeResumeResolver,
  type SessionLocalPendingShellRuntimeResumeStore
} from "./pending-shell-runtime-resume-session-local.js";
import type { PendingShellRuntimeResumeState } from "./pending-shell-runtime-resume-state.js";
import { continueInlinePromptTurn, executeInlinePromptTurn } from "./inline-prompt-turn.js";
import { executeLocalShellCommand, type LocalShellExecutionProgress } from "./local-shell.js";
import type { PendingToolRuntimeResumeResolver } from "./pending-tool-runtime-resume-resolver.js";
import type { PendingToolRuntimeResumeHandler } from "./pending-tool-runtime-resume.js";
import {
  createInMemorySessionLocalPendingToolRuntimeResumeStore,
  createSessionLocalPendingToolRuntimeResumeResolver,
  type SessionLocalPendingToolRuntimeResumeStore
} from "./pending-tool-runtime-resume-session-local.js";
import {
  createCompletedLocalShellToolPart,
  createErroredLocalShellToolPart,
  createNoopSessionShellPendingToolPersistence,
  createRunningLocalShellToolPart,
  type SessionShellPendingToolPersistence
} from "./shell-pending-tool.js";

export interface SessionResolvedModel {
  providerID: ProviderID;
  modelID: ModelID;
}

export interface SessionExecutionResult {
  text: string;
  agent?: string;
  model?: SessionResolvedModel;
  mode?: string;
  finish?: string;
  variant?: string;
  parts?: SessionExecutionPartSeed[];
  diff?: Snapshot.FileDiff[];
  commandPrompt?: {
    agent: string;
    model: SessionResolvedModel;
    parts: SessionPrompt.PartInput[];
  };
  commandEvent?: {
    name: string;
    arguments: string;
  };
}

export interface SessionExecutionObserver {
  appendPart(part: SessionExecutionPartSeed): Promise<void>;
  replaceToolPart(callID: string, part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">): Promise<void>;
}

export interface PreparedSessionCommandExecution {
  prompt: {
    agent: string;
    model: SessionResolvedModel;
    parts: SessionPrompt.PartInput[];
  };
  notes: string[];
  commandEvent: {
    name: string;
    arguments: string;
  };
  resolved?: Pick<InlineResolvedCommand, "name" | "description" | "sourcePath" | "hasShellInterpolation" | "subtask">;
}

export type SessionExecutionPartSeed =
  | Omit<MessageV2.TextPart, "id" | "sessionID" | "messageID">
  | Omit<MessageV2.ReasoningPart, "id" | "sessionID" | "messageID">
  | Omit<MessageV2.StepStartPart, "id" | "sessionID" | "messageID">
  | Omit<MessageV2.StepFinishPart, "id" | "sessionID" | "messageID">
  | Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">
  | Omit<MessageV2.PatchPart, "id" | "sessionID" | "messageID">;

export interface SessionCommandExecutionInput {
  session: Session.Info;
  input: Command.ExecuteInput;
  agent: string;
  model: SessionResolvedModel;
  observer?: SessionExecutionObserver;
  prepared?: PreparedSessionCommandExecution;
}

export interface SessionShellExecutionInput {
  session: Session.Info;
  input: Command.ShellInput;
  agent: string;
  model: SessionResolvedModel;
  observer?: SessionExecutionObserver;
  shellPendingToolPersistence?: SessionShellPendingToolPersistence;
}

export interface SessionPromptExecutionInput {
  session: Session.Info;
  input: SessionPrompt.PromptInput;
  agent: string;
  model: SessionResolvedModel;
  observer?: SessionExecutionObserver;
}

export type SessionToolContinuationStrategy =
  | "synthetic_complete"
  | "synthetic_error"
  | "runtime_resume";

export type SessionContinuationItem =
  | {
      kind: "subtask";
      subtask: MessageV2.SubtaskPart;
      tool?: MessageV2.ToolPart;
    }
  | {
      kind: "shell";
      tool: MessageV2.ToolPart;
      strategy: SessionToolContinuationStrategy;
      resumeState: PendingShellRuntimeResumeState;
      command?: string;
    }
  | {
      kind: "tool";
      tool: MessageV2.ToolPart;
      strategy: SessionToolContinuationStrategy;
    };

export interface SessionContinuationState {
  source: "prompt" | "command";
  lastUser: MessageV2.User;
  lastAssistant: MessageV2.Assistant;
  pending: SessionContinuationItem[];
}

export interface SessionContinueExecutionInput {
  session: Session.Info;
  history: SessionContinuationState;
  observer?: SessionExecutionObserver;
}

export interface SessionExecutionController {
  prompt(input: SessionPromptExecutionInput): Promise<SessionExecutionResult>;
  command(input: SessionCommandExecutionInput): Promise<SessionExecutionResult>;
  continue(input: SessionContinueExecutionInput): Promise<SessionExecutionResult>;
  shell(input: SessionShellExecutionInput): Promise<SessionExecutionResult>;
  abort?(sessionID: SessionID): Promise<boolean>;
}

export interface InlineSessionExecutionControllerOptions {
  runtimeResumeHandler?: PendingToolRuntimeResumeHandler;
  runtimeResumeResolver?: PendingToolRuntimeResumeResolver;
  pendingToolRuntimeResumeStore?: SessionLocalPendingToolRuntimeResumeStore;
  pendingShellContinuationAdapter?: PendingShellContinuationAdapter;
  pendingShellRuntimeResumeHandler?: PendingShellRuntimeResumeHandler;
  pendingShellRuntimeResumeResolver?: PendingShellRuntimeResumeResolver;
  pendingShellRuntimeResumeStore?: SessionLocalPendingShellRuntimeResumeStore;
  shellPendingToolPersistence?: SessionShellPendingToolPersistence;
}

export function createInlineSessionExecutionController(
  options: InlineSessionExecutionControllerOptions = {}
): SessionExecutionController {
  const activeSessions = new Map<SessionID, AbortController>();
  const pendingToolRuntimeResumeStore =
    options.pendingToolRuntimeResumeStore ?? createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const pendingShellRuntimeResumeStore =
    options.pendingShellRuntimeResumeStore ?? createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const pendingShellRuntimeResumeHandler =
    options.pendingShellRuntimeResumeHandler ??
    createSessionLocalPendingShellRuntimeResumeHandler({
      store: pendingShellRuntimeResumeStore
    });
  const pendingShellRuntimeResumeResolver =
    options.pendingShellRuntimeResumeResolver ??
    createSessionLocalPendingShellRuntimeResumeResolver({
      bashHandler: pendingShellRuntimeResumeHandler,
      fallbackHandler: pendingShellRuntimeResumeHandler
    });
  const pendingToolContinuationAdapter = createPendingToolContinuationAdapter({
    runtimeResumeHandler: options.runtimeResumeHandler,
    runtimeResumeResolver:
      options.runtimeResumeResolver ??
      createSessionLocalPendingToolRuntimeResumeResolver({
        store: pendingToolRuntimeResumeStore,
        fallbackHandler: options.runtimeResumeHandler
      }),
    pendingToolRuntimeResumeStore
  });
  const pendingShellContinuationAdapter =
    options.pendingShellContinuationAdapter ??
    createPendingShellContinuationAdapter({
      pendingToolContinuationAdapter,
      runtimeResumeHandler: pendingShellRuntimeResumeHandler,
      runtimeResumeResolver: pendingShellRuntimeResumeResolver
    });
  const defaultShellPendingToolPersistence = options.shellPendingToolPersistence ?? createNoopSessionShellPendingToolPersistence();

  const withSessionExecution = async <Result>(
    sessionID: SessionID,
    execute: (signal: AbortSignal) => Promise<Result>
  ) => {
    if (activeSessions.has(sessionID)) {
      throw new Session.BusyError(sessionID);
    }

    const controller = new AbortController();
    activeSessions.set(sessionID, controller);
    try {
      return await execute(controller.signal);
    } finally {
      activeSessions.delete(sessionID);
    }
  };

  return {
    async prompt(input) {
      return withSessionExecution(input.session.id, async (signal) => {
        if (input.input.noReply) {
          return {
            text: "",
            agent: input.agent,
            model: input.model,
            mode: input.agent,
            finish: "no_reply",
            variant: input.input.variant
          };
        }

        return executeInlinePromptTurn({
          session: input.session,
          agent: input.agent,
          model: input.model,
          parts: input.input.parts,
          observer: input.observer,
          signal,
          variant: input.input.variant,
          system: input.input.system,
          format: input.input.format,
          source: "prompt",
          notes: buildPromptExecutionNotes({
            directory: input.session.directory,
            partsSummary: summarizePromptPartInputs(input.input.parts),
            toolNames: input.input.tools ? Object.keys(input.input.tools) : undefined
          })
        });
      });
    },
    async command(input) {
      return withSessionExecution(input.session.id, async (signal) => {
        if (input.input.command === Command.Default.INIT) {
          return executeInlineInitCommand(input);
        }

        const prepared =
          input.prepared ??
          (await prepareSessionCommandExecution({
            directory: input.session.directory,
            commandName: input.input.command,
            argumentsText: input.input.arguments,
            fallbackAgent: input.agent,
            fallbackModel: input.model,
            attachments: input.input.parts
          }));
        const execution = await executeInlinePromptTurn({
          session: input.session,
          agent: prepared.prompt.agent,
          model: prepared.prompt.model,
          parts: prepared.prompt.parts,
          observer: input.observer,
          signal,
          variant: input.input.variant,
          source: "command",
          notes: prepared.notes
        });

        return {
          ...execution,
          variant: input.input.variant,
          commandPrompt: prepared.prompt,
          commandEvent: prepared.commandEvent
        };
      });
    },
    async continue(input) {
      return withSessionExecution(input.session.id, async (signal) => {
        return continueInlinePromptTurn({
          session: input.session,
          agent: input.history.lastAssistant.agent,
          model: {
            providerID: input.history.lastAssistant.providerID,
            modelID: input.history.lastAssistant.modelID
          },
          source: input.history.source,
          observer: input.observer,
          signal,
          variant: input.history.lastAssistant.variant ?? input.history.lastUser.variant,
          system: input.history.lastUser.system,
          format: input.history.lastUser.format,
          pending: input.history.pending,
          pendingToolContinuationAdapter,
          pendingShellContinuationAdapter,
          notes: buildSessionContinuationNotes({
            source: input.history.source,
            agent: input.history.lastAssistant.agent,
            pending: input.history.pending
          })
        });
      });
    },
    async shell(input) {
      return withSessionExecution(input.session.id, async (signal) => {
        const streamedParts: SessionExecutionPartSeed[] = [];
        const appendPart = async (part: SessionExecutionPartSeed) => {
          streamedParts.push(part);
          await input.observer?.appendPart(part);
        };
        const replaceToolPart = async (
          callID: string,
          part: Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">
        ) => {
          const index = streamedParts.findIndex((item) => item.type === "tool" && item.callID === callID);
          if (index >= 0) {
            streamedParts[index] = part;
          } else {
            streamedParts.push(part);
          }
          await input.observer?.replaceToolPart(callID, part);
        };
        const startedAt = Date.now();
        const callID = createCallID();
        const pendingShellTool = createPendingLocalShellToolSeed({
          command: input.input.command,
          callID,
          metadata: {
            cwd: input.session.directory
          }
        });
        writePendingShellRuntimeResumeRecord(
          pendingShellRuntimeResumeStore,
          input.session.id,
          pendingShellTool,
          {
            shellStateStatus: "pending",
            cwd: input.session.directory
          },
          {},
          input.session.directory
        );

        await appendPart({
          type: "step-start",
          snapshot: `inline:shell:${input.session.id}`
        });
        await appendPart({
          type: "reasoning",
          text: buildInlineShellReasoningText({
            agent: input.agent,
            directory: input.session.directory,
            command: input.input.command
          }),
          time: {
            start: startedAt,
            end: Date.now()
          }
        });
        await (input.shellPendingToolPersistence ?? defaultShellPendingToolPersistence).persistPendingTool({
          session: input.session,
          pendingTool: pendingShellTool,
          observer: input.observer
        });
        await appendPart(createRunningLocalShellToolPart({
          pendingTool: pendingShellTool,
          startedAt,
          cwd: input.session.directory
        }));
        let activeExecution: ReturnType<typeof createPendingShellRuntimeActiveExecution> | undefined;
        const pendingProgressUpdates: LocalShellExecutionProgress[] = [];
        const shellResultPromise = executeLocalShellCommand({
          cwd: input.session.directory,
          command: input.input.command,
          signal,
          onProgress: (progress) => {
            if (activeExecution) {
              activeExecution.updateProgress(progress);
              return;
            }

            pendingProgressUpdates.push(progress);
          }
        });
        const terminalRecordPromise = shellResultPromise.then((result) =>
          createTerminalShellRuntimeResumeRecord(input.session.id, pendingShellTool, input.session.directory, result)
        );
        activeExecution = createPendingShellRuntimeActiveExecution(
          input.session.id,
          pendingShellTool,
          startedAt,
          {
            cwd: input.session.directory
          },
          {
            wait: (waitSignal) => waitForPendingShellTerminalRecord(terminalRecordPromise, waitSignal)
          }
        );
        if (activeExecution) {
          pendingShellRuntimeResumeStore.setActive(activeExecution);
          for (const progress of pendingProgressUpdates) {
            activeExecution.updateProgress(progress);
          }
        }
        writePendingShellRuntimeResumeRecord(
          pendingShellRuntimeResumeStore,
          input.session.id,
          pendingShellTool,
          {
            shellStateStatus: "running",
            cwd: input.session.directory
          },
          {
            startedAt
          },
          input.session.directory
        );

        try {
          const result = await shellResultPromise;
          if (wasPendingShellExecutionCleanedUp(pendingShellRuntimeResumeStore, callID, activeExecution)) {
            return {
              text: "",
              agent: input.agent,
              model: input.model,
              mode: input.agent,
              finish: "abort",
              parts: streamedParts,
              diff: []
            };
          }

          const files = result.diff.map((item) => item.file);
          const output = result.output.trim();
          const summary = buildShellSummary(input.input.command, input.session.directory, result);
          const succeeded = result.exitCode === 0 && !result.timedOut && !result.aborted;
          writePendingShellRuntimeResumeRecord(
            pendingShellRuntimeResumeStore,
            input.session.id,
            pendingShellTool,
            {
              shellStateStatus: result.aborted ? "aborted" : succeeded ? "completed" : "error",
              cwd: input.session.directory,
              shell: result.shell
            },
            {
              startedAt: result.startedAt,
              completedAt: result.finishedAt,
              output: succeeded ? output : undefined,
              error: succeeded ? undefined : output || "Shell command did not complete successfully.",
              exitCode: result.exitCode,
              signal: result.signal,
              timedOut: result.timedOut,
              truncated: result.truncated
            },
            input.session.directory
          );
          await replaceToolPart(
            callID,
            succeeded
              ? createCompletedLocalShellToolPart({
                  pendingTool: pendingShellTool,
                  result,
                  cwd: input.session.directory,
                  output
                })
              : createErroredLocalShellToolPart({
                  pendingTool: pendingShellTool,
                  result,
                  cwd: input.session.directory,
                  error: output || "Shell command did not complete successfully."
                })
          );

          if (files.length > 0) {
            await appendPart({
            type: "patch",
            hash: createPatchHash(files, input.input.command),
            files
            });
          }

          const text = [summary, output ? truncateExecutionText(output, 4_000, { trim: true }) : ""].filter(Boolean).join("\n\n");
          await appendPart({
            type: "text",
            text,
            synthetic: true,
            time: {
              start: startedAt,
              end: Date.now()
            }
          });
          await appendPart({
            type: "step-finish",
            reason: result.aborted ? "abort" : result.timedOut ? "length" : "stop",
            snapshot: `inline:shell:${input.session.id}`,
            cost: 0,
            tokens: {
              input: 0,
              output: 0,
              reasoning: 0,
              cache: {
                read: 0,
                write: 0
              }
            }
          });

          return {
            text,
            agent: input.agent,
            model: input.model,
            mode: input.agent,
            finish: result.aborted ? "abort" : result.timedOut ? "length" : "stop",
            parts: streamedParts,
            diff: result.diff
          };
        } finally {
          pendingShellRuntimeResumeStore.deleteActive(callID);
        }
      });
    },
    async abort(sessionID) {
      const active = activeSessions.get(sessionID);
      if (!active) {
        return false;
      }

      active.abort();
      return true;
    }
  };
}

function createPendingShellRuntimeActiveExecution(
  sessionID: SessionID,
  tool: ReturnType<typeof createPendingLocalShellToolSeed>,
  startedAt: number,
  options: {
    cwd?: string;
    shell?: string;
  } = {},
  runtime: {
    wait(signal?: AbortSignal): Promise<ReturnType<typeof createSessionLocalPendingShellRuntimeResumeRecord>>;
  }
) {
  const state = buildPendingShellRuntimeResumeState(tool, {
    shellStateStatus: "running",
    cwd: options.cwd,
    shell: options.shell
  });
  if (!state) {
    return undefined;
  }

  return createSessionLocalPendingShellRuntimeActiveExecution({
    sessionID,
    state,
    startedAt,
    wait: runtime.wait
  });
}

function writePendingShellRuntimeResumeRecord(
  store: SessionLocalPendingShellRuntimeResumeStore,
  sessionID: SessionID,
  tool: ReturnType<typeof createPendingLocalShellToolSeed>,
  options: {
    shellStateStatus: PendingShellRuntimeResumeState["status"];
    cwd?: string;
    shell?: string;
  },
  recordOptions: {
    startedAt?: number;
    completedAt?: number;
    output?: string;
    error?: string;
    exitCode?: number | null;
    signal?: string | null;
    timedOut?: boolean;
    truncated?: boolean;
  } = {},
  directory?: string
) {
  const state = buildPendingShellRuntimeResumeState(tool, options);
  if (!state) {
    return false;
  }

  const wrote = store.write(
    createSessionLocalPendingShellRuntimeResumeRecord({
      sessionID,
      state,
      ...recordOptions
    })
  );
  if (!wrote) {
    void Bus.publish(
      Event.RuntimeWriteBlocked,
      {
        sessionID,
        callID: tool.callID,
        runtime: "shell",
        source: "shell_record",
        reason: "cleanup_tombstone"
      },
      {
        ...(directory ? { directory } : {})
      }
    );
  }

  return wrote;
}

function createTerminalShellRuntimeResumeRecord(
  sessionID: SessionID,
  tool: ReturnType<typeof createPendingLocalShellToolSeed>,
  cwd: string,
  result: Awaited<ReturnType<typeof executeLocalShellCommand>>
) {
  const succeeded = result.exitCode === 0 && !result.timedOut && !result.aborted;
  const output = result.output.trim();
  const state = buildPendingShellRuntimeResumeState(tool, {
    shellStateStatus: result.aborted ? "aborted" : succeeded ? "completed" : "error",
    cwd,
    shell: result.shell
  });
  if (!state) {
    throw new Error(`Unable to build terminal shell runtime state for call "${tool.callID}".`);
  }

  return createSessionLocalPendingShellRuntimeResumeRecord({
    sessionID,
    state,
    startedAt: result.startedAt,
    completedAt: result.finishedAt,
    output: succeeded ? output : undefined,
    error: succeeded ? undefined : output || "Shell command did not complete successfully.",
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: result.timedOut,
    truncated: result.truncated
  });
}

function waitForPendingShellTerminalRecord(
  promise: Promise<ReturnType<typeof createSessionLocalPendingShellRuntimeResumeRecord>>,
  signal?: AbortSignal
) {
  if (!signal) {
    return promise;
  }

  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<ReturnType<typeof createSessionLocalPendingShellRuntimeResumeRecord>>((resolve, reject) => {
    const abortHandler = () => {
      reject(createAbortError());
    };

    signal.addEventListener("abort", abortHandler, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", abortHandler);
    });
  });
}

function wasPendingShellExecutionCleanedUp(
  store: SessionLocalPendingShellRuntimeResumeStore,
  callID: string,
  activeExecution: ReturnType<typeof createPendingShellRuntimeActiveExecution> | undefined
) {
  return Boolean(activeExecution) && store.getActive(callID) !== activeExecution;
}

function createAbortError() {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

export function createSyntheticSessionExecutionController(
  options: InlineSessionExecutionControllerOptions = {}
): SessionExecutionController {
  return createInlineSessionExecutionController(options);
}

export async function prepareSessionCommandExecution(input: {
  directory: string;
  commandName: string;
  argumentsText: string;
  fallbackAgent: string;
  fallbackModel: SessionResolvedModel;
  attachments?: Command.PartInput;
}): Promise<PreparedSessionCommandExecution> {
  const resolved = await resolveInlineCommand({
    directory: input.directory,
    commandName: input.commandName,
    argumentsText: input.argumentsText,
    fallbackAgent: input.fallbackAgent,
    fallbackModel: input.fallbackModel,
    attachments: input.attachments
  });
  const prompt = resolved?.prompt ?? createFallbackCommandPromptInput({
    command: input.commandName,
    argumentsText: input.argumentsText,
    agent: input.fallbackAgent,
    model: input.fallbackModel,
    attachments: input.attachments
  });

  return {
    prompt,
    notes: buildPreparedCommandNotes({
      commandName: input.commandName,
      partTypes: prompt.parts.map((part) => part.type),
      resolvedSourcePath: resolved?.sourcePath,
      resolvedName: resolved?.name,
      hasShellInterpolation: resolved?.hasShellInterpolation
    }),
    commandEvent: {
      name: input.commandName,
      arguments: input.argumentsText
    },
    resolved: resolved
      ? {
          name: resolved.name,
          description: resolved.description,
          sourcePath: resolved.sourcePath,
          hasShellInterpolation: resolved.hasShellInterpolation,
          subtask: resolved.subtask
        }
      : undefined
  };
}

async function inspectSessionDirectory(directory: string) {
  const entries = await readdir(directory, {
    withFileTypes: true
  }).catch(() => []);

  return {
    entries: entries
      .map((entry: { name: string; isDirectory(): boolean }) => `${entry.name}${entry.isDirectory() ? "/" : ""}`)
      .sort()
      .slice(0, 12)
  };
}

async function executeInlineInitCommand(input: SessionCommandExecutionInput): Promise<SessionExecutionResult> {
  const inspection = await inspectSessionDirectory(input.session.directory);
  const startedAt = Date.now();
  const detected = inspection.entries.length > 0 ? inspection.entries.join(", ") : "(empty directory)";
  const agentsStatus = inspection.entries.includes("AGENTS.md") ? "found" : "missing";
  const text = buildInlineInitText({
    directory: input.session.directory,
    detected,
    agentsStatus
  });
  const reasoning = buildInlineInitReasoningText({
    directory: input.session.directory,
    detected,
    agentsStatus
  });
  const parts: SessionExecutionPartSeed[] = [];
  const appendPart = async (part: SessionExecutionPartSeed) => {
    parts.push(part);
    await input.observer?.appendPart(part);
  };

  await appendPart({
    type: "step-start",
    snapshot: `inline:command:${input.session.id}`
  });
  await appendPart({
    type: "reasoning",
    text: reasoning,
    time: {
      start: startedAt,
      end: Date.now()
    }
  });
  await appendPart({
    type: "text",
    text,
    synthetic: true,
    metadata: {
      source: "command",
      command: input.input.command
    },
    time: {
      start: startedAt,
      end: Date.now()
    }
  });
  await appendPart({
    type: "step-finish",
    reason: "stop",
    snapshot: `inline:command:${input.session.id}`,
    cost: 0,
    tokens: {
      input: 0,
      output: 0,
      reasoning: 0,
      cache: {
        read: 0,
        write: 0
      }
    }
  });

  return {
    text,
    agent: input.agent,
    model: input.model,
    mode: input.agent,
    finish: "stop",
    variant: input.input.variant,
    parts,
    commandEvent: {
      name: input.input.command,
      arguments: input.input.arguments
    }
  };
}

function createFallbackCommandPromptInput(input: {
  command: string;
  argumentsText: string;
  agent: string;
  model: SessionResolvedModel;
  attachments?: Command.PartInput;
}) {
  const text = formatCommandInvocation(input.command, input.argumentsText);
  return {
    agent: input.agent,
    model: input.model,
    parts: [
      {
        type: "text" as const,
        text,
        metadata: {
          source: "command"
        }
      },
      ...((input.attachments ?? []).map((part) => ({
        ...part
      })) as SessionPrompt.PartInput[])
    ]
  };
}

function buildShellSummary(
  command: string,
  directory: string,
  result: Awaited<ReturnType<typeof executeLocalShellCommand>>
) {
  const status =
    result.timedOut
      ? "timed out"
      : result.exitCode === 0
        ? "completed"
        : `exited with code ${result.exitCode ?? "unknown"}`;
  return buildInlineShellSummaryText({
    command,
    directory,
    status,
    diffFiles: result.diff.map((item) => item.file)
  });
}

function createCallID() {
  return `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function createPatchHash(files: string[], command: string) {
  return createHash("sha1")
    .update(command)
    .update("\n")
    .update(files.join("\n"))
    .digest("hex");
}
