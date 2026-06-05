import { Bus } from "../bus/index.js";
import { Command } from "../command/index.js";
import { ProjectID } from "../project/schema.js";
import { ModelID, ProviderID } from "../provider/schema.js";
import { MessageV2 } from "../session/message-v2.js";
import { MessageID, PartID, SessionID } from "../session/schema.js";
import { Session } from "../session/session.js";
import {
  createPendingLocalShellToolPart,
  createPendingToolPart as createPendingToolPartFromBuilder
} from "./pending-tool-builder.js";
import { createPendingShellContinuationAdapter } from "./pending-shell-continuation.js";
import { createCompletedPendingToolPart, createPendingToolContinuationAdapter } from "./pending-tool-continuation.js";
import { PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY } from "./pending-tool-runtime-resume-metadata.js";
import {
  createPendingToolRuntimeResumeResolver,
  PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY
} from "./pending-tool-runtime-resume-resolver.js";
import {
  createInMemorySessionLocalPendingToolRuntimeResumeStore,
  createSessionLocalPendingToolRuntimeActiveExecution,
  createSessionLocalPendingToolRuntimeResumeRecord,
  createSessionLocalPendingToolRuntimeResumeResolver,
  SessionLocalPendingToolRuntimeResumeHandlerName,
  type SessionLocalPendingToolRuntimeResumeStore
} from "./pending-tool-runtime-resume-session-local.js";
import type { PendingShellRuntimeResumeState } from "./pending-shell-runtime-resume-state.js";
import { createPendingShellRuntimeResumeResolver } from "./pending-shell-runtime-resume-resolver.js";
import {
  createInMemorySessionLocalPendingShellRuntimeResumeStore,
  createSessionLocalPendingShellRuntimeActiveExecution,
  createSessionLocalPendingShellRuntimeResumeHandler,
  createSessionLocalPendingShellRuntimeResumeRecord,
  type SessionLocalPendingShellRuntimeResumeStore
} from "./pending-shell-runtime-resume-session-local.js";
import {
  PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY,
  resolvePendingShellRuntimeResumeState
} from "./pending-shell-runtime-resume-state.js";
import {
  createInlineSessionExecutionController,
  type SessionExecutionController,
  type SessionToolContinuationStrategy
} from "./session-execution.js";
import { createJsonServerApp } from "./hono/app.js";
import { createSessionRouteModule } from "./session-module.js";
import { createSessionRouteHandlersFromService } from "./session-service.js";
import { continueInlinePromptTurn } from "./inline-prompt-turn.js";
import { Event } from "./event.js";
import {
  InMemorySessionRouteService,
  InMemoryShellPendingToolPersistenceMode
} from "./session-memory.js";
import { createCompletedLocalShellToolPart } from "./shell-pending-tool.js";

const DEFAULT_AGENT = "engram-platform";
const DEFAULT_DIRECTORY = "/home/elucid/projects/web/engram-platform";
const DEFAULT_MODEL = {
  providerID: ProviderID.openai,
  modelID: ModelID.make("gpt-5")
} as const;
interface ExpectedToolOutcome {
  status: "completed" | "error";
  errorIncludes?: string;
}

interface PendingToolSeed {
  tool: string;
  raw: string;
  strategy: SessionToolContinuationStrategy;
  expected: ExpectedToolOutcome;
  metadata?: Record<string, unknown>;
  expectedRuntimeResume?: {
    handler?: string;
    source?: "metadata" | "session_local_default";
    status?: "pending" | "continuing" | "completed" | "error" | "aborted";
    backing?: "state_only" | "active_execution" | "runtime_record" | "terminal_record";
    resolution?: "active_execution" | "terminal_record" | "missing_record" | "running_record" | "pending_record";
  };
}

interface SeededScenario {
  service: InMemorySessionRouteService;
  session: Session.Info;
  assistantMessageID: MessageID;
  seeds: PendingToolSeed[];
  initialCallOrder: string[];
}

interface GenericRuntimeProducerHooks {
  signal?: AbortSignal;
  onProgress?(progress: {
    output: string;
    stage?: "starting" | "running";
    event?: {
      type: "status" | "log";
      text: string;
    };
  }): void;
}

await runPendingToolContinuationSmoke();

async function runPendingToolContinuationSmoke() {
  await runResumeScenario("synthetic-complete-plus-synthetic-error", [
    {
      tool: "grep",
      raw: "grep -n TODO README.md",
      strategy: "synthetic_complete",
      expected: {
        status: "completed"
      }
    },
    {
      tool: "bash",
      raw: "rm -rf /tmp/engram-smoke",
      strategy: "synthetic_error",
      expected: {
        status: "error",
        errorIncludes: "synthetic error continuation"
      }
    }
  ]);

  await runResumeScenario("runtime-resume-plus-synthetic-complete", [
    {
      tool: "mcp",
      raw: "{\"resume\":true}",
      strategy: "runtime_resume",
      expected: {
        status: "error",
        errorIncludes: "still running in the session-local mcp runtime store"
      },
      expectedRuntimeResume: {
        handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
        source: "session_local_default",
        status: "error",
        backing: "runtime_record",
        resolution: "running_record"
      }
    },
    {
      tool: "bash",
      raw: "echo smoke-ok",
      strategy: "synthetic_complete",
      expected: {
        status: "completed"
      }
    }
  ]);

  runPendingLocalShellBuilderScenario();
  await runShellPendingPersistenceScenario();
  await runAssistantMessageShellPendingPersistenceScenario();
  await runShellRuntimeStoreTrackingScenario();
  await runShellRuntimeActiveResumeScenario();
  await runShellRuntimeQueryScenario();
  await runShellRuntimeRouteQueryScenario();
  await runShellRuntimeHonoQueryScenario();
  await runShellRuntimeActiveEventIDStabilityScenario();
  await runShellRuntimePromptSessionResumeScenario();
  await runShellRuntimeMultiPromptSessionResumeScenario();
  await runShellRuntimeMixedPromptSessionResumeScenario();
  await runShellRuntimeMixedAbortPromptSessionResumeScenario();
  await runShellRuntimeAbortRemainingPromptSessionResumeScenario();
  await runMixedPendingAbortRemainingScenario();
  await runMixedSubtaskShellToolAbortRemainingScenario();
  await runInlineInitCommandScenario();
  await runInlineFallbackCommandReasoningScenario();
  await runInlineCommandPendingRuntimeToolScenario();
  await runInlineCommandLiveRuntimeToolScenario();
  await runInlineCommandLiveRuntimeToolActiveResumeScenario();
  await runInlineCommandLiveRuntimeToolActiveConsumerPathScenario();
  await runInlineCommandLiveRuntimeToolRouteScenario();
  await runInlineCommandLiveRuntimeToolHonoRouteScenario();
  await runGenericRuntimeActiveEventIDStabilityScenario();
  await runInlineShellSummaryScenario();
  await runInlinePromptReasoningScenario();
  await runInlinePromptPendingRuntimeToolScenario();
  await runEmptyContinuationReasoningScenario();
  await runCompressedContinuationSummaryScenario();
  await runNormalizedContinuationSummaryScenario();
  await runLongMixedContinueOrderScenario();
  await runLongMixedAbortOrderScenario();
  await runShellRuntimeSessionGuardScenario();
  await runShellRuntimeRunningRecordScenario();
  await runShellRuntimeResumeFromStoreScenario();
  runShellRuntimeTerminalEvictionScenario();
  await runShellSpecificContinuationItemScenario();
  await runInjectedShellRuntimeResumeResolverScenario();
  await runInjectedShellRuntimeResumeHandlerScenario();
  await runShellAbortRuntimeResumeStateScenario();
  await runInjectedShellContinuationAdapterScenario();
  await runShellRuntimeHydrationThroughServiceScenario();
  await runShellRuntimeUpdatePartSyncScenario();
  await runShellRuntimeDeletePartCleanupScenario();
  await runShellRuntimeRevertCleanupScenario();
  await runShellRuntimeDeleteSessionCleanupScenario();
  await runShellRuntimeLiveDeletePartLateWritebackGuardScenario();
  await runShellRuntimeLiveRevertLateWritebackGuardScenario();
  await runShellRuntimeLiveDeleteMessageLateWritebackGuardScenario();
  await runShellRuntimeLiveDeleteMessageCleanupCancelsProcessScenario();
  await runShellRuntimeLiveDeleteSessionCleanupCancelsProcessScenario();
  await runGenericRuntimeMissingRecordScenario();
  await runInjectedRuntimeResumeByToolScenario();
  await runInjectedRuntimeResumeByMetadataScenario();
  await runInjectedRuntimeResumeThroughControllerScenario();
  await runGenericRuntimeSeedHydrationScenario();
  await runGenericRuntimeHydrationThroughServiceScenario();
  await runGenericRuntimeTerminalWritebackScenario();
  await runGenericRuntimeConsumerTerminalCompletedScenario();
  await runDefaultSessionLocalResolverScenario();
  await runGenericRuntimeResumeFromStoreScenario();
  await runGenericRuntimeRunningRecordScenario();
  await runGenericRuntimeUpdatePartSyncScenario();
  await runGenericRuntimeDeletePartCleanupScenario();
  await runGenericRuntimeRevertCleanupScenario();
  await runGenericRuntimeDeleteSessionCleanupScenario();
  await runRuntimeCleanupObservabilityScenario();
  await runRuntimeToolQueryContractFreezeScenario();
  await runForkSessionRuntimeIdentityScenario();
  await runForkDeletePartCleanupIsolationScenario();
  await runForkDeleteMessageCleanupIsolationScenario();
  await runForkRevertCleanupIsolationScenario();
  await runForkDeleteSessionCleanupIsolationScenario();
  await runGenericRuntimeServiceUpdateScenario();
  await runAbortFallbackScenario();
  console.log("pending-tool-continuation smoke passed");
}

async function runResumeScenario(name: string, seeds: PendingToolSeed[]) {
  const scenario = createScenario(name, seeds);
  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  assertEqual(resumed.info.finish, "stop", `${name}: assistant finish should be stop`);
  assertEqual(getLatestStepFinish(resumed).reason, "stop", `${name}: step-finish reason should be stop`);
  assertToolOrder(resumed, scenario.initialCallOrder, name);
  assertResumedTools(resumed, seeds, name);

  const statuses = await scenario.service.getSessionStatus();
  assertEqual(statuses[scenario.session.id]?.type, "idle", `${name}: session should return to idle`);
  console.log(`${name}: ok`);
}

async function runAbortFallbackScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const scenario = createScenario("abort-fallback", [
    {
      tool: "mcp",
      raw: "{\"resume\":true}",
      strategy: "runtime_resume",
      expected: {
        status: "error",
        errorIncludes: "aborted during resume"
      },
      expectedRuntimeResume: {
        handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
        source: "session_local_default",
        status: "aborted"
      }
    },
    {
      tool: "bash",
      raw: "echo abort-path",
      strategy: "synthetic_complete",
      expected: {
        status: "error",
        errorIncludes: "aborted during resume"
      }
    }
  ], {
    pendingToolRuntimeResumeStore: store
  });

  const aborted = await scenario.service.abortSession(scenario.session.id);
  assertEqual(aborted, true, "abort-fallback: abort should report true");

  const message = expectAssistant(
    await scenario.service.getMessage({
      sessionID: scenario.session.id,
      messageID: scenario.assistantMessageID
    }),
    "abort-fallback"
  );

  assertEqual(message.info.finish, "abort", "abort-fallback: assistant finish should be abort");
  assertEqual(getLatestStepFinish(message).reason, "abort", "abort-fallback: step-finish reason should be abort");
  assertToolOrder(message, scenario.initialCallOrder, "abort-fallback");
  assertResumedTools(message, scenario.seeds, "abort-fallback");
  assert(
    message.parts.some((part) => part.type === "text" && part.text.includes("Execution aborted.")),
    "abort-fallback: expected synthetic abort text part"
  );
  const runtimeRecord = store.get(scenario.initialCallOrder[0]!);
  assert(runtimeRecord !== undefined, "abort-fallback: expected generic runtime record writeback");
  assertEqual(runtimeRecord.status, "aborted", "abort-fallback: generic runtime record should be marked aborted");

  const statuses = await scenario.service.getSessionStatus();
  assertEqual(statuses[scenario.session.id]?.type, "idle", "abort-fallback: session should return to idle");
  console.log("abort-fallback: ok");
}

function runPendingLocalShellBuilderScenario() {
  const sessionID = SessionID.descending();
  const messageID = MessageID.ascending();
  const pending = createPendingLocalShellToolPart({
    sessionID,
    messageID,
    command: "pnpm test",
    shell: "/bin/bash"
  });

  assertEqual(pending.tool, "bash", "pending-local-shell-builder: expected bash tool");
  assertEqual(pending.state.status, "pending", "pending-local-shell-builder: expected pending state");
  assertEqual(
    pending.metadata?.continuation_strategy,
    "runtime_resume",
    "pending-local-shell-builder: expected runtime_resume continuation strategy"
  );
  assertEqual(
    pending.metadata?.[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY],
    SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
    "pending-local-shell-builder: expected session-local bash handler"
  );
  const runtimeResumeState = pending.metadata?.[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(runtimeResumeState !== undefined, "pending-local-shell-builder: expected runtime_resume_state");
  assert(typeof runtimeResumeState === "object", "pending-local-shell-builder: runtime_resume_state should be an object");
  const pendingState = runtimeResumeState as Record<string, unknown>;
  assertEqual(pendingState.scope, "session_local", "pending-local-shell-builder: expected session_local scope");
  assertEqual(pendingState.tool, "bash", "pending-local-shell-builder: expected bash runtime_resume_state tool");
  assertEqual(
    pendingState.handler,
    SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
    "pending-local-shell-builder: expected bash runtime_resume_state handler"
  );
  assertEqual(
    pendingState.source,
    "session_local_default",
    "pending-local-shell-builder: expected session-local default source"
  );
  assertEqual(pendingState.status, "pending", "pending-local-shell-builder: expected pending runtime_resume_state status");
  assertEqual(
    pending.state.input.shell,
    "/bin/bash",
    "pending-local-shell-builder: shell input should be preserved"
  );
  const shellResumeState = pending.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(shellResumeState !== undefined, "pending-local-shell-builder: expected shell_runtime_resume_state");
  assert(typeof shellResumeState === "object", "pending-local-shell-builder: shell_runtime_resume_state should be an object");
  const shellState = shellResumeState as Record<string, unknown>;
  assertEqual(shellState.kind, "shell", "pending-local-shell-builder: expected shell-specific kind");
  assertEqual(shellState.command, "pnpm test", "pending-local-shell-builder: expected shell command in shell-specific state");
  assertEqual(shellState.shell, "/bin/bash", "pending-local-shell-builder: expected shell binary in shell-specific state");
  assertEqual(shellState.callID, pending.callID, "pending-local-shell-builder: expected callID in shell-specific state");
  assertEqual(shellState.status, "pending", "pending-local-shell-builder: expected pending shell-specific state status");
  assertEqual(shellState.backing, "state_only", "pending-local-shell-builder: expected state_only shell backing");
  console.log("pending-local-shell-builder: ok");
}

async function runShellPendingPersistenceScenario() {
  const persisted: MessageV2.ToolPart[] = [];
  const observerEvents: string[] = [];
  const controller = createInlineSessionExecutionController({
    shellPendingToolPersistence: {
      async persistPendingTool(input) {
        persisted.push({
          id: PartID.ascending(),
          sessionID: input.session.id,
          messageID: MessageID.ascending(),
          ...input.pendingTool
        });
      }
    }
  });
  const session = createSessionInfo("shell-pending-persistence");

  const execution = await controller.shell({
    session,
    input: {
      sessionID: session.id,
      agent: DEFAULT_AGENT,
      command: "printf shell-pending-smoke"
    },
    agent: DEFAULT_AGENT,
    model: DEFAULT_MODEL,
    observer: {
      appendPart: async (part) => {
        observerEvents.push(
          part.type === "tool" ? `append:${part.type}:${part.state.status}` : `append:${part.type}`
        );
      },
      replaceToolPart: async (_callID, part) => {
        observerEvents.push(`replace:${part.type}:${part.state.status}`);
      }
    }
  });

  assertEqual(persisted.length, 1, "shell-pending-persistence: expected one persisted pending tool");
  const pendingTool = persisted[0];
  assert(pendingTool !== undefined, "shell-pending-persistence: missing persisted pending tool");
  assertEqual(pendingTool.tool, "bash", "shell-pending-persistence: expected bash pending tool");
  assertEqual(pendingTool.state.status, "pending", "shell-pending-persistence: expected pending status at persistence seam");
  assertEqual(
    pendingTool.metadata?.continuation_strategy,
    "runtime_resume",
    "shell-pending-persistence: expected runtime_resume strategy on persisted pending tool"
  );
  assertEqual(
    pendingTool.metadata?.[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY],
    SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
    "shell-pending-persistence: expected session-local bash handler on persisted pending tool"
  );
  const persistedShellState = pendingTool.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(persistedShellState !== undefined, "shell-pending-persistence: expected persisted shell_runtime_resume_state");
  assert(typeof persistedShellState === "object", "shell-pending-persistence: shell_runtime_resume_state should be object");
  const pendingShellState = persistedShellState as Record<string, unknown>;
  assertEqual(pendingShellState.command, "printf shell-pending-smoke", "shell-pending-persistence: pending shell command should persist");
  assertEqual(pendingShellState.status, "pending", "shell-pending-persistence: pending shell-specific state should remain pending at seam");

  assert(
    observerEvents.includes("append:tool:running"),
    "shell-pending-persistence: observer should still receive running shell tool"
  );
  assert(
    observerEvents.includes("replace:tool:completed"),
    "shell-pending-persistence: observer should still receive completed shell replacement"
  );
  assert(
    !observerEvents.some((event) => event.includes(":pending")),
    "shell-pending-persistence: default observer timing should not emit pending shell tool parts"
  );
  assertEqual(execution.finish, "stop", "shell-pending-persistence: shell execution should finish with stop");
  const finalTool = execution.parts?.find((part): part is Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> => part.type === "tool");
  assert(finalTool !== undefined, "shell-pending-persistence: expected final shell tool part");
  assertEqual(finalTool.state.status, "completed", "shell-pending-persistence: final shell tool part should be completed");
  assert(finalTool.state.status === "completed", "shell-pending-persistence: completed shell state expected");
  assertEqual(
    finalTool.state.metadata[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY],
    SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
    "shell-pending-persistence: final shell tool should preserve bash handler metadata"
  );
  const runtimeResumeState = finalTool.state.metadata[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(runtimeResumeState !== undefined, "shell-pending-persistence: expected final runtime_resume_state");
  assert(typeof runtimeResumeState === "object", "shell-pending-persistence: final runtime_resume_state should be an object");
  const value = runtimeResumeState as Record<string, unknown>;
  assertEqual(value.status, "completed", "shell-pending-persistence: final shell runtime_resume_state should be completed");
  const finalShellState = finalTool.state.metadata[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(finalShellState !== undefined, "shell-pending-persistence: expected final shell_runtime_resume_state");
  assert(typeof finalShellState === "object", "shell-pending-persistence: final shell_runtime_resume_state should be object");
  const finalShellValue = finalShellState as Record<string, unknown>;
  assertEqual(finalShellValue.status, "completed", "shell-pending-persistence: final shell-specific state should be completed");
  assertEqual(finalShellValue.backing, "terminal_record", "shell-pending-persistence: final shell-specific state should be terminal_record");
  assertEqual(finalShellValue.cwd, DEFAULT_DIRECTORY, "shell-pending-persistence: final shell-specific state should preserve cwd");
  assertEqual(finalTool.state.metadata.exitCode, 0, "shell-pending-persistence: final shell tool should preserve exitCode");
  assertEqual(finalTool.state.metadata.signal, null, "shell-pending-persistence: final shell tool should preserve signal");
  assertEqual(finalTool.state.metadata.timedOut, false, "shell-pending-persistence: final shell tool should preserve timedOut");
  assertEqual(finalTool.state.metadata.truncated, false, "shell-pending-persistence: final shell tool should preserve truncated");
  console.log("shell-pending-persistence: ok");
}

async function runAssistantMessageShellPendingPersistenceScenario() {
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    shellPendingToolPersistenceMode: InMemoryShellPendingToolPersistenceMode.AssistantMessage
  });
  const session = await service.createSession({
    title: "Smoke assistant-message shell persistence"
  });
  const toolStatuses: string[] = [];
  const unsubscribe = Bus.subscribe(
    MessageV2.Event.PartUpdated,
    (event) => {
      const part = event.properties.part;
      if (part.type === "tool" && part.tool === "bash") {
        toolStatuses.push(part.state.status);
      }
    },
    {
      directory: session.directory
    }
  );

  const assistant = await service.runShell(session.id, {
    agent: DEFAULT_AGENT,
    command: "printf assistant-message-shell-smoke"
  });
  unsubscribe();

  assertEqual(
    toolStatuses.join(","),
    "pending,running,completed",
    "assistant-message-shell-persistence: expected pending -> running -> completed part updates"
  );
  const stored = expectAssistant(
    await service.getMessage({
      sessionID: session.id,
      messageID: assistant.id
    }),
    "assistant-message-shell-persistence"
  );
  const tools = getToolParts(stored);
  assertEqual(tools.length, 1, "assistant-message-shell-persistence: expected single shell tool after in-place upgrades");
  const finalTool = tools[0];
  assert(finalTool !== undefined, "assistant-message-shell-persistence: expected final shell tool");
  assert(finalTool.state.status === "completed", "assistant-message-shell-persistence: expected completed final shell tool");
  assertEqual(
    finalTool.state.metadata[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY],
    SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
    "assistant-message-shell-persistence: expected bash runtime handler metadata"
  );
  const runtimeResumeState = finalTool.state.metadata[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(runtimeResumeState !== undefined, "assistant-message-shell-persistence: expected final runtime_resume_state");
  assert(typeof runtimeResumeState === "object", "assistant-message-shell-persistence: runtime_resume_state should be object");
  const value = runtimeResumeState as Record<string, unknown>;
  assertEqual(
    value.status,
    "completed",
    "assistant-message-shell-persistence: expected completed runtime_resume_state after shell finish"
  );
  const shellResumeState = finalTool.state.metadata[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(shellResumeState !== undefined, "assistant-message-shell-persistence: expected final shell_runtime_resume_state");
  assert(typeof shellResumeState === "object", "assistant-message-shell-persistence: shell_runtime_resume_state should be object");
  const shellValue = shellResumeState as Record<string, unknown>;
  assertEqual(
    shellValue.status,
    "completed",
    "assistant-message-shell-persistence: expected completed shell-specific state after shell finish"
  );
  assertEqual(
    shellValue.backing,
    "terminal_record",
    "assistant-message-shell-persistence: expected terminal_record backing after shell finish"
  );
  assertEqual(finalTool.state.metadata.exitCode, 0, "assistant-message-shell-persistence: final shell tool should preserve exitCode");
  assertEqual(finalTool.state.metadata.signal, null, "assistant-message-shell-persistence: final shell tool should preserve signal");
  assertEqual(finalTool.state.metadata.timedOut, false, "assistant-message-shell-persistence: final shell tool should preserve timedOut");
  assertEqual(finalTool.state.metadata.truncated, false, "assistant-message-shell-persistence: final shell tool should preserve truncated");
  console.log("assistant-message-shell-persistence: ok");
}

async function runShellSpecificContinuationItemScenario() {
  const scenario = createScenario("shell-specific-continuation-item", [
    {
      tool: "bash",
      raw: "printf shell-specific-continuation",
      strategy: "runtime_resume",
      expected: {
        status: "error",
        errorIncludes: "Pending shell command"
      },
      expectedRuntimeResume: {
        handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
        source: "session_local_default",
        status: "error"
      }
    }
  ]);

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });
  assertResumedTools(resumed, scenario.seeds, "shell-specific-continuation-item");
  const reasoning = getLatestReasoningText(resumed);
  const shellCallID = scenario.initialCallOrder[0];
  assert(shellCallID !== undefined, "shell-specific-continuation-item: expected shell callID");
  assert(
    reasoning.includes("Pending shell tools queued: 1."),
    "shell-specific-continuation-item: reasoning should count pending shell tools separately"
  );
  assert(
    reasoning.includes(`Pending kinds: shells=bash[state_only]#${shellCallID}`),
    "shell-specific-continuation-item: pending kind notes should classify bash with shell runtime backing"
  );
  assert(
    !reasoning.includes("Pending non-task tools queued: 1."),
    "shell-specific-continuation-item: shell-specific item should not be counted as generic non-task tool"
  );
  assert(
    reasoning.includes(`Pending shell runtime states: bash{callID=${shellCallID},status=pending,backing=state_only}.`),
    "shell-specific-continuation-item: reasoning should expose shell runtime state summary"
  );
  const finalTool = getToolParts(resumed)[0];
  assert(finalTool !== undefined, "shell-specific-continuation-item: expected final shell tool");
  assert(finalTool.state.status === "error", "shell-specific-continuation-item: expected errored shell tool");
  const shellState = finalTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(shellState !== undefined, "shell-specific-continuation-item: expected shell-specific state");
  assert(typeof shellState === "object", "shell-specific-continuation-item: shell-specific state should be object");
  const shellValue = shellState as Record<string, unknown>;
  assertEqual(shellValue.backing, "runtime_record", "shell-specific-continuation-item: hydrated shell should advance to runtime_record backing");
  assertEqual(shellValue.resolution, "running_record", "shell-specific-continuation-item: hydrated shell should expose running_record resolution");
  console.log("shell-specific-continuation-item: ok");
}

async function runShellRuntimeStoreTrackingScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: store
  });
  const session = createSessionInfo("shell-runtime-store-tracking");

  const execution = await controller.shell({
    session,
    input: {
      sessionID: session.id,
      agent: DEFAULT_AGENT,
      command: "printf shell-runtime-store"
    },
    agent: DEFAULT_AGENT,
    model: DEFAULT_MODEL
  });

  const finalTool = execution.parts?.find((part): part is Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID"> => part.type === "tool");
  assert(finalTool !== undefined, "shell-runtime-store-tracking: expected final shell tool part");
  const record = store.get(finalTool.callID);
  assert(record !== undefined, "shell-runtime-store-tracking: expected session-local shell runtime record");
  assertEqual(
    store.getActive(finalTool.callID),
    undefined,
    "shell-runtime-store-tracking: active execution should be cleaned after shell finish"
  );
  assertEqual(record.status, "completed", "shell-runtime-store-tracking: runtime record should be completed");
  assertEqual(record.command, "printf shell-runtime-store", "shell-runtime-store-tracking: runtime record command mismatch");
  assertEqual(record.cwd, DEFAULT_DIRECTORY, "shell-runtime-store-tracking: runtime record cwd mismatch");
  assertEqual(record.sessionID, session.id, "shell-runtime-store-tracking: runtime record session mismatch");
  assertEqual(record.output, "shell-runtime-store", "shell-runtime-store-tracking: runtime record output mismatch");
  console.log("shell-runtime-store-tracking: ok");
}

async function runShellRuntimeActiveResumeScenario() {
  const baseStore = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  let activeExecution = baseStore.getActive("missing");
  const store = {
    get: (callID: string) => baseStore.get(callID),
    set: (record: Parameters<typeof baseStore.set>[0]) => baseStore.set(record),
    write: (record: Parameters<typeof baseStore.write>[0]) => baseStore.write(record),
    delete: (callID: string) => baseStore.delete(callID),
    getActive: (callID: string) => baseStore.getActive(callID),
    setActive: (execution: NonNullable<ReturnType<typeof baseStore.getActive>>) => {
      activeExecution = execution;
      baseStore.setActive(execution);
    },
    deleteActive: (callID: string) => baseStore.deleteActive(callID)
  };
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: store
  });
  const session = createSessionInfo("shell-runtime-active-resume");
  const command = "printf active && sleep 0.05 && printf -- -resume";
  const shellPromise = controller.shell({
    session,
    input: {
      sessionID: session.id,
      agent: DEFAULT_AGENT,
      command
    },
    agent: DEFAULT_AGENT,
    model: DEFAULT_MODEL
  });
  const active = await waitForValue(
    () => activeExecution,
    "shell-runtime-active-resume: expected active shell execution handle"
  );
  const snapshot = await waitForValue(
    () => {
      const current = active.peek();
      return current.output.includes("active") ? current : undefined;
    },
    "shell-runtime-active-resume: peek should expose running shell output snapshot"
  );
  assert(
    snapshot.output.includes("active"),
    "shell-runtime-active-resume: peek should expose running shell output snapshot"
  );

  const tool = createPendingLocalShellToolPart({
    sessionID: session.id,
    messageID: MessageID.ascending(),
    command,
    callID: active.callID,
    metadata: {
      cwd: DEFAULT_DIRECTORY
    }
  });
  const resumeState = resolvePendingShellRuntimeResumeState(tool);
  assert(resumeState !== undefined, "shell-runtime-active-resume: expected shell-specific resume state");
  const handler = createSessionLocalPendingShellRuntimeResumeHandler({
    store
  });

  const [resumeResult, execution] = await Promise.all([
    handler.resume({
      item: {
        kind: "shell",
        tool,
        strategy: "runtime_resume",
        resumeState,
        command: resumeState.command
      },
      state: resumeState,
      startedAt: Date.now()
    }),
    shellPromise
  ]);

  assertEqual(resumeResult.outcome, "completed", "shell-runtime-active-resume: active wait should complete");
  assertEqual(resumeResult.output, "active-resume", "shell-runtime-active-resume: active wait should return shell output");
  assertEqual(
    resumeResult.shellStateBacking,
    "terminal_record",
    "shell-runtime-active-resume: active wait should resolve to terminal_record backing"
  );
  assertEqual(
    resumeResult.runtimeResolution,
    "active_execution",
    "shell-runtime-active-resume: active wait should be marked as active_execution resolution"
  );
  assertEqual(execution.finish, "stop", "shell-runtime-active-resume: direct shell execution should still finish");
  assertEqual(
    store.getActive(active.callID),
    undefined,
    "shell-runtime-active-resume: active execution should be cleaned after shell completion"
  );
  console.log("shell-runtime-active-resume: ok");
}

async function runShellRuntimeQueryScenario() {
  const baseStore = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  let activeExecution = baseStore.getActive("missing");
  const sharedStore = {
    get: (callID: string) => baseStore.get(callID),
    set: (record: Parameters<typeof baseStore.set>[0]) => baseStore.set(record),
    write: (record: Parameters<typeof baseStore.write>[0]) => baseStore.write(record),
    delete: (callID: string) => baseStore.delete(callID),
    getActive: (callID: string) => baseStore.getActive(callID),
    setActive: (execution: NonNullable<ReturnType<typeof baseStore.getActive>>) => {
      activeExecution = execution;
      baseStore.setActive(execution);
    },
    deleteActive: (callID: string) => baseStore.deleteActive(callID)
  };
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingShellRuntimeResumeStore: sharedStore
  });
  const session = await service.createSession({
    title: "Smoke shell runtime query"
  });
  const command = "printf shell-query && sleep 0.05 && printf -- -done";

  const shellPromise = service.runShell(session.id, {
    agent: DEFAULT_AGENT,
    command
  });
  const active = await waitForValue(
    () => activeExecution,
    "shell-runtime-query: expected active shell execution handle"
  );
  const activeState = await waitForAsync(
    async () => {
      const state = await service.getPendingRuntimeToolState({
        sessionID: session.id,
        callID: active.callID
      });
      return state?.kind === "shell" &&
        state.stateKind === "active_execution" &&
        state.view.output?.includes("shell-query")
        ? state
        : undefined;
    },
    "shell-runtime-query: expected active shell query response"
  );
  assertEqual(activeState.kind, "shell", "shell-runtime-query: query should expose shell kind");
  if (activeState.kind !== "shell" || activeState.stateKind !== "active_execution") {
    throw new Error("shell-runtime-query: expected active shell query result");
  }
  assertEqual(activeState.view.kind, "shell", "shell-runtime-query: normalized view should report shell");
  assertEqual(activeState.view.command, command, "shell-runtime-query: normalized view should preserve command");
  assertEqual(
    activeState.view.progress?.latestEvent?.category,
    "log",
    "shell-runtime-query: normalized view should expose live shell output as log event"
  );
  assert(
    activeState.view.progress?.latestEvent?.text.includes("shell-query"),
    "shell-runtime-query: latest event should carry shell output"
  );

  await shellPromise;
  const terminalState = await waitForAsync(
    async () => {
      const state = await service.getPendingRuntimeToolState({
        sessionID: session.id,
        callID: active.callID
      });
      return state?.kind === "shell" &&
        state.stateKind === "runtime_record" &&
        state.status === "completed"
        ? state
        : undefined;
    },
    "shell-runtime-query: expected terminal shell query response"
  );
  assertEqual(terminalState.kind, "shell", "shell-runtime-query: terminal query should stay shell");
  if (terminalState.kind !== "shell" || terminalState.stateKind !== "runtime_record") {
    throw new Error("shell-runtime-query: expected terminal shell runtime record");
  }
  assertEqual(terminalState.exitCode, 0, "shell-runtime-query: terminal shell exitCode mismatch");
  assertEqual(
    terminalState.view.events[0]?.category,
    "status",
    "shell-runtime-query: terminal shell query should expose status event"
  );
  assertEqual(
    terminalState.view.events.at(-1)?.category,
    "log",
    "shell-runtime-query: terminal shell query should expose log event"
  );
  assertEqual(
    terminalState.view.progress?.latestEvent?.text,
    "shell-query-done",
    "shell-runtime-query: terminal shell latestEvent should point at final output"
  );
  console.log("shell-runtime-query: ok");
}

async function runShellRuntimeRouteQueryScenario() {
  const baseStore = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  let activeExecution = baseStore.getActive("missing");
  const sharedStore = {
    get: (callID: string) => baseStore.get(callID),
    set: (record: Parameters<typeof baseStore.set>[0]) => baseStore.set(record),
    write: (record: Parameters<typeof baseStore.write>[0]) => baseStore.write(record),
    delete: (callID: string) => baseStore.delete(callID),
    getActive: (callID: string) => baseStore.getActive(callID),
    setActive: (execution: NonNullable<ReturnType<typeof baseStore.getActive>>) => {
      activeExecution = execution;
      baseStore.setActive(execution);
    },
    deleteActive: (callID: string) => baseStore.deleteActive(callID)
  };
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingShellRuntimeResumeStore: sharedStore
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke shell runtime route query"
  });
  const command = "printf shell-route && sleep 0.05 && printf -- -done";

  const shellPromise = service.runShell(session.id, {
    agent: DEFAULT_AGENT,
    command
  });
  const active = await waitForValue(
    () => activeExecution,
    "shell-runtime-route-query: expected active shell execution handle"
  );
  const activeResult = await waitForAsync(
    async () => {
      const result = await routes.RuntimeToolState.execute({
        params: {
          sessionID: session.id,
          callID: active.callID
        }
      });
      return result.body?.kind === "shell" &&
        result.body.stateKind === "active_execution" &&
        result.body.view.output?.includes("shell-route")
        ? result
        : undefined;
    },
    "shell-runtime-route-query: expected active shell route response"
  );
  assertEqual(activeResult.body?.view.kind, "shell", "shell-runtime-route-query: normalized route view should report shell");
  assertEqual(activeResult.body?.view.command, command, "shell-runtime-route-query: route view should preserve command");
  assertEqual(
    activeResult.body?.view.progress?.latestEvent?.category,
    "log",
    "shell-runtime-route-query: route view should expose live shell output as log event"
  );

  await shellPromise;
  const terminalResult = await waitForAsync(
    async () => {
      const result = await routes.RuntimeToolState.execute({
        params: {
          sessionID: session.id,
          callID: active.callID
        }
      });
      return result.body?.kind === "shell" &&
        result.body.stateKind === "runtime_record" &&
        result.body.status === "completed"
        ? result
        : undefined;
    },
    "shell-runtime-route-query: expected terminal shell route response"
  );
  assertEqual(terminalResult.body?.view.kind, "shell", "shell-runtime-route-query: terminal route view should report shell");
  assertEqual(
    terminalResult.body?.view.progress?.latestEvent?.text,
    "shell-route-done",
    "shell-runtime-route-query: terminal route latestEvent should point at final shell output"
  );
  console.log("shell-runtime-route-query: ok");
}

async function runShellRuntimeHonoQueryScenario() {
  const baseStore = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  let activeExecution = baseStore.getActive("missing");
  const sharedStore = {
    get: (callID: string) => baseStore.get(callID),
    set: (record: Parameters<typeof baseStore.set>[0]) => baseStore.set(record),
    write: (record: Parameters<typeof baseStore.write>[0]) => baseStore.write(record),
    delete: (callID: string) => baseStore.delete(callID),
    getActive: (callID: string) => baseStore.getActive(callID),
    setActive: (execution: NonNullable<ReturnType<typeof baseStore.getActive>>) => {
      activeExecution = execution;
      baseStore.setActive(execution);
    },
    deleteActive: (callID: string) => baseStore.deleteActive(callID)
  };
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingShellRuntimeResumeStore: sharedStore
  });
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke shell runtime hono query"
  });
  const command = "printf shell-hono && sleep 0.05 && printf -- -done";

  const shellPromise = service.runShell(session.id, {
    agent: DEFAULT_AGENT,
    command
  });
  const active = await waitForValue(
    () => activeExecution,
    "shell-runtime-hono-query: expected active shell execution handle"
  );
  const activeBody = await waitForAsync(
    async () => {
      const response = await app.request(
        `http://localhost/session/${session.id}/runtime/tool/${active.callID}`
      );
      const body = await response.json();
      return body?.kind === "shell" &&
        body.stateKind === "active_execution" &&
        body.view.output?.includes("shell-hono")
        ? body
        : undefined;
    },
    "shell-runtime-hono-query: expected active shell hono response"
  );
  assertEqual(activeBody.view.kind, "shell", "shell-runtime-hono-query: hono view should report shell");
  assertEqual(activeBody.view.command, command, "shell-runtime-hono-query: hono view should preserve command");

  await shellPromise;
  const terminalBody = await waitForAsync(
    async () => {
      const response = await app.request(
        `http://localhost/session/${session.id}/runtime/tool/${active.callID}`
      );
      const body = await response.json();
      return body?.kind === "shell" &&
        body.stateKind === "runtime_record" &&
        body.status === "completed"
        ? body
        : undefined;
    },
    "shell-runtime-hono-query: expected terminal shell hono response"
  );
  assertEqual(
    terminalBody.view.progress?.latestEvent?.text,
    "shell-hono-done",
    "shell-runtime-hono-query: terminal hono latestEvent should point at final shell output"
  );
  console.log("shell-runtime-hono-query: ok");
}

async function runShellRuntimeActiveEventIDStabilityScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    pendingShellRuntimeResumeStore: store
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke shell runtime active event id stability"
  });
  const callID = `call_${PartID.ascending()}`;
  const command = "printf shell-active-event-id";
  const startedAt = Date.now() - 100;
  const activeExecution = createSessionLocalPendingShellRuntimeActiveExecution({
    sessionID: session.id,
    state: {
      scope: "session_local",
      kind: "shell",
      tool: "bash",
      callID,
      command,
      cwd: DEFAULT_DIRECTORY,
      shell: "/bin/bash",
      handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
      source: "session_local_default",
      status: "running",
      backing: "active_execution",
      resolution: "active_execution"
    } satisfies PendingShellRuntimeResumeState,
    startedAt,
    wait: async () =>
      createSessionLocalPendingShellRuntimeResumeRecord({
        sessionID: session.id,
        state: {
          scope: "session_local",
          kind: "shell",
          tool: "bash",
          callID,
          command,
          cwd: DEFAULT_DIRECTORY,
          shell: "/bin/bash",
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
          source: "session_local_default",
          status: "error",
          backing: "terminal_record",
          resolution: "terminal_record"
        } satisfies PendingShellRuntimeResumeState,
        startedAt,
        completedAt: Date.now(),
        error: "not-used"
      })
  });
  store.setActive(activeExecution);

  let output = "";
  for (let index = 1; index <= 9; index += 1) {
    output += `chunk-${index}|`;
    activeExecution.updateProgress({
      cwd: DEFAULT_DIRECTORY,
      command,
      shell: "/bin/bash",
      output,
      timedOut: false,
      truncated: false,
      aborted: false,
      startedAt
    });
  }

  const firstState = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID
  });
  assert(firstState?.stateKind === "active_execution", "shell-runtime-active-event-id-stability: expected first active query");
  if (!firstState || firstState.stateKind !== "active_execution") {
    throw new Error("shell-runtime-active-event-id-stability: expected first active_execution state");
  }
  assertEqual(firstState.view.events.length, 9, "shell-runtime-active-event-id-stability: first poll should expose status plus the last eight log events");
  assertEqual(
    firstState.view.events[0]?.id,
    `active_execution:${callID}:0`,
    "shell-runtime-active-event-id-stability: first poll should use stable status event id"
  );
  const firstLogEvents = firstState.view.events.filter((event) => event.category === "log");
  assertEqual(firstLogEvents.length, 8, "shell-runtime-active-event-id-stability: first poll should retain the last eight log events");
  assertEqual(firstLogEvents[0]?.text, "chunk-2|", "shell-runtime-active-event-id-stability: first poll should drop the oldest log event after rollover");
  const firstIdentityByText = new Map(
    firstLogEvents.map((event) => [event.text, { id: event.id, sequence: event.sequence }])
  );

  output += "chunk-10|";
  activeExecution.updateProgress({
    cwd: DEFAULT_DIRECTORY,
    command,
    shell: "/bin/bash",
    output,
    timedOut: false,
    truncated: false,
    aborted: false,
    startedAt
  });

  const secondState = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID
  });
  assert(secondState?.stateKind === "active_execution", "shell-runtime-active-event-id-stability: expected second active query");
  if (!secondState || secondState.stateKind !== "active_execution") {
    throw new Error("shell-runtime-active-event-id-stability: expected second active_execution state");
  }
  assertEqual(secondState.view.events.length, 9, "shell-runtime-active-event-id-stability: second poll should still expose status plus the last eight log events");
  const secondStatusEvent = secondState.view.events.find((event) => event.category === "status");
  const secondLogEvents = secondState.view.events.filter((event) => event.category === "log");
  assert(secondStatusEvent !== undefined, "shell-runtime-active-event-id-stability: expected second status event");
  assertEqual(
    secondStatusEvent.id,
    `active_execution:${callID}:0`,
    "shell-runtime-active-event-id-stability: status event id should stay stable across active polls"
  );
  assertEqual(secondLogEvents.length, 8, "shell-runtime-active-event-id-stability: second poll should retain the last eight log events");
  assertEqual(secondLogEvents[0]?.text, "chunk-3|", "shell-runtime-active-event-id-stability: second poll should advance the retained window");
  for (const text of ["chunk-3|", "chunk-4|", "chunk-5|", "chunk-6|", "chunk-7|", "chunk-8|", "chunk-9|"]) {
    const previous = firstIdentityByText.get(text);
    const current = secondLogEvents.find((event) => event.text === text);
    assert(previous !== undefined && current !== undefined, `shell-runtime-active-event-id-stability: expected overlapping event ${text}`);
    assertEqual(current.id, previous.id, `shell-runtime-active-event-id-stability: event id should stay stable for ${text}`);
    assertEqual(current.sequence, previous.sequence, `shell-runtime-active-event-id-stability: event sequence should stay stable for ${text}`);
  }
  assertEqual(
    secondLogEvents.at(-1)?.id,
    `active_execution:${callID}:10`,
    "shell-runtime-active-event-id-stability: newest event id should encode the stable active sequence"
  );
  assert(
    secondState.view.events[1]!.sequence > secondState.view.events[0]!.sequence,
    "shell-runtime-active-event-id-stability: shell active event sequences should remain monotonic"
  );

  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: session.id,
      callID
    }
  });
  assert(routeResult.body?.stateKind === "active_execution", "shell-runtime-active-event-id-stability: expected active route body");
  if (!routeResult.body || routeResult.body.stateKind !== "active_execution") {
    throw new Error("shell-runtime-active-event-id-stability: expected active_execution route body");
  }
  assertEqual(
    routeResult.body.view.events.map((event) => event.id).join(","),
    secondState.view.events.map((event) => event.id).join(","),
    "shell-runtime-active-event-id-stability: route should preserve stable active event ids"
  );

  const honoResponse = await app.request(
    `http://localhost/session/${session.id}/runtime/tool/${callID}`
  );
  const honoBody = await honoResponse.json();
  assert(honoBody?.stateKind === "active_execution", "shell-runtime-active-event-id-stability: expected active hono body");
  assertEqual(
    honoBody.view.events.map((event: { id: string }) => event.id).join(","),
    secondState.view.events.map((event) => event.id).join(","),
    "shell-runtime-active-event-id-stability: hono should preserve stable active event ids"
  );
  store.deleteActive(callID);
  console.log("shell-runtime-active-event-id-stability: ok");
}

async function runShellRuntimePromptSessionResumeScenario() {
  const baseStore = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  let activeExecution = baseStore.getActive("missing");
  const sharedStore = {
    get: (callID: string) => baseStore.get(callID),
    set: (record: Parameters<typeof baseStore.set>[0]) => baseStore.set(record),
    write: (record: Parameters<typeof baseStore.write>[0]) => baseStore.write(record),
    delete: (callID: string) => baseStore.delete(callID),
    getActive: (callID: string) => baseStore.getActive(callID),
    setActive: (execution: NonNullable<ReturnType<typeof baseStore.getActive>>) => {
      activeExecution = execution;
      baseStore.setActive(execution);
    },
    deleteActive: (callID: string) => baseStore.deleteActive(callID)
  };
  const shellController = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore
  });
  let activeResumeEntered = false;
  let activeCallID: string | undefined;
  const wrappedResumeHandler = createSessionLocalPendingShellRuntimeResumeHandler({
    store: sharedStore
  });
  const resumeController = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore,
    pendingShellRuntimeResumeHandler: {
      async resume(input) {
        if (activeCallID && input.item.tool.callID === activeCallID) {
          activeResumeEntered = true;
        }
        return wrappedResumeHandler.resume(input);
      }
    }
  });
  const session = createSessionInfo("shell-runtime-prompt-session-resume");
  const command = "printf prompt-session && sleep 0.05 && printf -- -resume";

  const shellPromise = shellController.shell({
    session,
    input: {
      sessionID: session.id,
      agent: DEFAULT_AGENT,
      command
    },
    agent: DEFAULT_AGENT,
    model: DEFAULT_MODEL
  });
  const active = await waitForValue(
    () => activeExecution,
    "shell-runtime-prompt-session-resume: expected active shell execution handle"
  );

  const seeded = createSeededShellResumeService({
    name: "shell-runtime-prompt-session-resume",
    session,
    callID: active.callID,
    command,
    executionController: resumeController
  });

  const [resumed, shellExecution] = await Promise.all([
    seeded.service.promptSession(seeded.session.id, {
      parts: []
    }),
    shellPromise
  ]);

  const reasoning = getLatestReasoningText(resumed);
  assert(
    reasoning.includes(`Pending kinds: shells=bash[state_only]#${active.callID}`),
    "shell-runtime-prompt-session-resume: promptSession reasoning should expose shell backing"
  );
  assert(
    reasoning.includes(
      `Pending shell runtime states: bash{callID=${active.callID},status=pending,backing=state_only}.`
    ),
    "shell-runtime-prompt-session-resume: promptSession reasoning should expose shell runtime state summary"
  );
  const finalTool = getToolParts(resumed)[0];
  assert(finalTool !== undefined, "shell-runtime-prompt-session-resume: expected resumed shell tool");
  assertEqual(finalTool.state.status, "completed", "shell-runtime-prompt-session-resume: resumed shell should complete");
  assert(finalTool.state.status === "completed", "shell-runtime-prompt-session-resume: completed state expected");
  assertEqual(
    finalTool.state.output,
    "prompt-session-resume",
    "shell-runtime-prompt-session-resume: resumed shell should use active execution output"
  );
  const shellState = finalTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(shellState !== undefined, "shell-runtime-prompt-session-resume: expected shell-specific runtime state");
  assert(typeof shellState === "object", "shell-runtime-prompt-session-resume: shell-specific runtime state should be object");
  const shellValue = shellState as Record<string, unknown>;
  assertEqual(shellValue.backing, "terminal_record", "shell-runtime-prompt-session-resume: expected terminal_record backing");
  assertEqual(shellValue.resolution, "active_execution", "shell-runtime-prompt-session-resume: expected active_execution resolution");
  assertEqual(shellExecution.finish, "stop", "shell-runtime-prompt-session-resume: direct shell execution should finish");
  assertEqual(
    sharedStore.getActive(active.callID),
    undefined,
    "shell-runtime-prompt-session-resume: active execution should be cleaned after promptSession resume"
  );
  const statuses = await seeded.service.getSessionStatus();
  assertEqual(
    statuses[seeded.session.id]?.type,
    "idle",
    "shell-runtime-prompt-session-resume: seeded promptSession service should return idle"
  );
  console.log("shell-runtime-prompt-session-resume: ok");
}

async function runShellRuntimeMultiPromptSessionResumeScenario() {
  const baseStore = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const activeExecutions = new Map<string, NonNullable<ReturnType<typeof baseStore.getActive>>>();
  const sharedStore = {
    get: (callID: string) => baseStore.get(callID),
    set: (record: Parameters<typeof baseStore.set>[0]) => baseStore.set(record),
    write: (record: Parameters<typeof baseStore.write>[0]) => baseStore.write(record),
    delete: (callID: string) => {
      activeExecutions.delete(callID);
      baseStore.delete(callID);
    },
    getActive: (callID: string) => baseStore.getActive(callID),
    setActive: (execution: NonNullable<ReturnType<typeof baseStore.getActive>>) => {
      activeExecutions.set(execution.callID, execution);
      baseStore.setActive(execution);
    },
    deleteActive: (callID: string) => {
      activeExecutions.delete(callID);
      baseStore.deleteActive(callID);
    }
  };
  const shellControllerA = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore
  });
  const shellControllerB = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore
  });
  const resumeController = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore
  });
  const session = createSessionInfo("shell-runtime-multi-prompt-session-resume");
  const firstCommand = "printf multi-one && sleep 0.05 && printf -- -done";
  const secondCommand = "printf multi-two && sleep 0.03 && printf -- -done";

  const firstShellPromise = shellControllerA.shell({
    session,
    input: {
      sessionID: session.id,
      agent: DEFAULT_AGENT,
      command: firstCommand
    },
    agent: DEFAULT_AGENT,
    model: DEFAULT_MODEL
  });
  const secondShellPromise = shellControllerB.shell({
    session,
    input: {
      sessionID: session.id,
      agent: DEFAULT_AGENT,
      command: secondCommand
    },
    agent: DEFAULT_AGENT,
    model: DEFAULT_MODEL
  });

  const firstActive = await waitForValue(
    () =>
      Array.from(activeExecutions.values()).find((execution) => execution.command === firstCommand),
    "shell-runtime-multi-prompt-session-resume: expected first active shell handle"
  );
  const secondActive = await waitForValue(
    () =>
      Array.from(activeExecutions.values()).find((execution) => execution.command === secondCommand),
    "shell-runtime-multi-prompt-session-resume: expected second active shell handle"
  );

  const seeded = createSeededShellResumeServiceFromCalls({
    name: "shell-runtime-multi-prompt-session-resume",
    session,
    pendingCalls: [
      {
        callID: firstActive.callID,
        command: firstCommand
      },
      {
        callID: secondActive.callID,
        command: secondCommand
      }
    ],
    executionController: resumeController
  });

  const [resumed, firstExecution, secondExecution] = await Promise.all([
    seeded.service.promptSession(seeded.session.id, {
      parts: []
    }),
    firstShellPromise,
    secondShellPromise
  ]);

  const reasoning = getLatestReasoningText(resumed);
  assert(
    reasoning.includes("Pending shell tools queued: 2."),
    "shell-runtime-multi-prompt-session-resume: reasoning should count both pending shells"
  );
  assert(
    reasoning.includes("Pending kinds: shells=") &&
      reasoning.includes(`bash[state_only]#${firstActive.callID}`) &&
      reasoning.includes(`bash[state_only]#${secondActive.callID}`),
    "shell-runtime-multi-prompt-session-resume: reasoning should expose both shell callIDs"
  );
  assert(
    reasoning.includes(`bash{callID=${firstActive.callID},status=pending,backing=state_only}`) &&
      reasoning.includes(`bash{callID=${secondActive.callID},status=pending,backing=state_only}`),
    "shell-runtime-multi-prompt-session-resume: reasoning should expose both shell runtime states"
  );

  const tools = getToolParts(resumed);
  assertEqual(tools.length, 2, "shell-runtime-multi-prompt-session-resume: expected two resumed shell tools");
  const firstTool = tools[0];
  const secondTool = tools[1];
  assert(firstTool !== undefined && secondTool !== undefined, "shell-runtime-multi-prompt-session-resume: expected ordered shell tools");
  assert(firstTool.state.status === "completed", "shell-runtime-multi-prompt-session-resume: first shell should complete");
  assert(secondTool.state.status === "completed", "shell-runtime-multi-prompt-session-resume: second shell should complete");
  assertEqual(firstTool.callID, firstActive.callID, "shell-runtime-multi-prompt-session-resume: first shell call order should remain stable");
  assertEqual(secondTool.callID, secondActive.callID, "shell-runtime-multi-prompt-session-resume: second shell call order should remain stable");
  assertEqual(firstTool.state.output, "multi-one-done", "shell-runtime-multi-prompt-session-resume: first shell output mismatch");
  assertEqual(secondTool.state.output, "multi-two-done", "shell-runtime-multi-prompt-session-resume: second shell output mismatch");
  assertEqual(firstExecution.finish, "stop", "shell-runtime-multi-prompt-session-resume: first direct shell should finish");
  assertEqual(secondExecution.finish, "stop", "shell-runtime-multi-prompt-session-resume: second direct shell should finish");
  assertEqual(
    sharedStore.getActive(firstActive.callID),
    undefined,
    "shell-runtime-multi-prompt-session-resume: first active handle should be cleaned"
  );
  assertEqual(
    sharedStore.getActive(secondActive.callID),
    undefined,
    "shell-runtime-multi-prompt-session-resume: second active handle should be cleaned"
  );
  console.log("shell-runtime-multi-prompt-session-resume: ok");
}

async function runShellRuntimeMixedPromptSessionResumeScenario() {
  const baseStore = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const activeExecutions = new Map<string, NonNullable<ReturnType<typeof baseStore.getActive>>>();
  const sharedStore = {
    get: (callID: string) => baseStore.get(callID),
    set: (record: Parameters<typeof baseStore.set>[0]) => baseStore.set(record),
    write: (record: Parameters<typeof baseStore.write>[0]) => baseStore.write(record),
    delete: (callID: string) => {
      activeExecutions.delete(callID);
      baseStore.delete(callID);
    },
    getActive: (callID: string) => baseStore.getActive(callID),
    setActive: (execution: NonNullable<ReturnType<typeof baseStore.getActive>>) => {
      activeExecutions.set(execution.callID, execution);
      baseStore.setActive(execution);
    },
    deleteActive: (callID: string) => {
      activeExecutions.delete(callID);
      baseStore.deleteActive(callID);
    }
  };
  const shellController = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore
  });
  const resumeController = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore
  });
  const session = createSessionInfo("shell-runtime-mixed-prompt-session-resume");
  const activeCommand = "printf mixed-active && sleep 0.05 && printf -- -done";
  const terminalCommand = "printf mixed-terminal";
  const missingCommand = "printf mixed-missing";

  const activeShellPromise = shellController.shell({
    session,
    input: {
      sessionID: session.id,
      agent: DEFAULT_AGENT,
      command: activeCommand
    },
    agent: DEFAULT_AGENT,
    model: DEFAULT_MODEL
  });
  const active = await waitForValue(
    () =>
      Array.from(activeExecutions.values()).find((execution) => execution.command === activeCommand),
    "shell-runtime-mixed-prompt-session-resume: expected active shell handle"
  );
  const terminalCallID = `call_${PartID.ascending()}`;
  const missingCallID = `call_${PartID.ascending()}`;
  storeTerminalShellRuntimeRecord(sharedStore, session.id, terminalCallID, terminalCommand, "mixed-terminal");

  const seeded = createSeededShellResumeServiceFromCalls({
    name: "shell-runtime-mixed-prompt-session-resume",
    session,
    pendingCalls: [
      {
        callID: active.callID,
        command: activeCommand
      },
      {
        callID: terminalCallID,
        command: terminalCommand
      },
      {
        callID: missingCallID,
        command: missingCommand
      }
    ],
    executionController: resumeController
  });

  const [resumed, activeExecution] = await Promise.all([
    seeded.service.promptSession(seeded.session.id, {
      parts: []
    }),
    activeShellPromise
  ]);

  const reasoning = getLatestReasoningText(resumed);
  assert(
    reasoning.includes("Pending shell tools queued: 3."),
    "shell-runtime-mixed-prompt-session-resume: reasoning should count all pending shells"
  );
  assert(
    reasoning.includes("Pending kinds: shells=") &&
      reasoning.includes(`bash[state_only]#${active.callID}`) &&
      reasoning.includes(`bash[state_only]#${terminalCallID}`) &&
      reasoning.includes(`bash[state_only]#${missingCallID}`),
    "shell-runtime-mixed-prompt-session-resume: reasoning should expose all shell callIDs"
  );
  assert(
    reasoning.includes(`bash{callID=${active.callID},status=pending,backing=state_only}`) &&
      reasoning.includes(`bash{callID=${terminalCallID},status=pending,backing=state_only}`) &&
      reasoning.includes(`bash{callID=${missingCallID},status=pending,backing=state_only}`),
    "shell-runtime-mixed-prompt-session-resume: reasoning should expose all shell runtime states"
  );

  const tools = getToolParts(resumed);
  assertEqual(tools.length, 3, "shell-runtime-mixed-prompt-session-resume: expected three resumed shell tools");
  const [activeTool, terminalTool, missingTool] = tools;
  assert(activeTool !== undefined && terminalTool !== undefined && missingTool !== undefined, "shell-runtime-mixed-prompt-session-resume: expected ordered shell tools");
  assert(activeTool.state.status === "completed", "shell-runtime-mixed-prompt-session-resume: active shell should complete");
  assert(terminalTool.state.status === "completed", "shell-runtime-mixed-prompt-session-resume: terminal shell should complete");
  assert(missingTool.state.status === "error", "shell-runtime-mixed-prompt-session-resume: missing shell should error");
  assertEqual(activeTool.callID, active.callID, "shell-runtime-mixed-prompt-session-resume: active shell order mismatch");
  assertEqual(terminalTool.callID, terminalCallID, "shell-runtime-mixed-prompt-session-resume: terminal shell order mismatch");
  assertEqual(missingTool.callID, missingCallID, "shell-runtime-mixed-prompt-session-resume: missing shell order mismatch");
  assertEqual(activeTool.state.output, "mixed-active-done", "shell-runtime-mixed-prompt-session-resume: active shell output mismatch");
  assertEqual(terminalTool.state.output, "mixed-terminal", "shell-runtime-mixed-prompt-session-resume: terminal shell output mismatch");
  assert(
    missingTool.state.error.includes("No session-local shell runtime record exists"),
    "shell-runtime-mixed-prompt-session-resume: missing shell should use missing-record path"
  );

  const activeState = activeTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  const terminalState = terminalTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  const missingState = missingTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(activeState !== undefined && terminalState !== undefined && missingState !== undefined, "shell-runtime-mixed-prompt-session-resume: expected shell runtime states");
  assert(typeof activeState === "object" && typeof terminalState === "object" && typeof missingState === "object", "shell-runtime-mixed-prompt-session-resume: shell runtime states should be objects");
  const activeValue = activeState as Record<string, unknown>;
  const terminalValue = terminalState as Record<string, unknown>;
  const missingValue = missingState as Record<string, unknown>;
  assertEqual(activeValue.resolution, "active_execution", "shell-runtime-mixed-prompt-session-resume: active shell resolution mismatch");
  assertEqual(terminalValue.resolution, "terminal_record", "shell-runtime-mixed-prompt-session-resume: terminal shell resolution mismatch");
  assertEqual(missingValue.resolution, "missing_record", "shell-runtime-mixed-prompt-session-resume: missing shell resolution mismatch");

  const resumedText = getLatestText(resumed);
  assertContinuationSummaryLine(
    resumedText,
    {
      kind: "shell",
      label: activeCommand,
      resolution: "active_execution",
      outcome: "completed",
      backing: "terminal_record",
      detail: "Resolved from the session-local shell runtime store."
    },
    "shell-runtime-mixed-prompt-session-resume"
  );
  assertContinuationSummaryLine(
    resumedText,
    {
      kind: "shell",
      label: terminalCommand,
      resolution: "terminal_record",
      outcome: "completed",
      backing: "terminal_record",
      detail: "Resolved from the session-local shell runtime store."
    },
    "shell-runtime-mixed-prompt-session-resume"
  );
  assertContinuationSummaryLine(
    resumedText,
    {
      kind: "shell",
      label: missingCommand,
      resolution: "missing_record",
      outcome: "error",
      backing: "state_only",
      detail: "Matched the session-local shell runtime store, but no tracked shell execution record was found."
    },
    "shell-runtime-mixed-prompt-session-resume"
  );
  assertEqual(activeExecution.finish, "stop", "shell-runtime-mixed-prompt-session-resume: active direct shell should finish");
  console.log("shell-runtime-mixed-prompt-session-resume: ok");
}

async function runShellRuntimeMixedAbortPromptSessionResumeScenario() {
  const baseStore = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const activeExecutions = new Map<string, NonNullable<ReturnType<typeof baseStore.getActive>>>();
  let activeResumeEntered = false;
  let activeCallID: string | undefined;
  const sharedStore = {
    get: (callID: string) => baseStore.get(callID),
    set: (record: Parameters<typeof baseStore.set>[0]) => baseStore.set(record),
    write: (record: Parameters<typeof baseStore.write>[0]) => baseStore.write(record),
    delete: (callID: string) => {
      activeExecutions.delete(callID);
      baseStore.delete(callID);
    },
    getActive: (callID: string) => baseStore.getActive(callID),
    setActive: (execution: NonNullable<ReturnType<typeof baseStore.getActive>>) => {
      activeExecutions.set(execution.callID, execution);
      baseStore.setActive(execution);
    },
    deleteActive: (callID: string) => {
      activeExecutions.delete(callID);
      baseStore.deleteActive(callID);
    }
  };
  const shellController = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore
  });
  const wrappedResumeHandler = createSessionLocalPendingShellRuntimeResumeHandler({
    store: sharedStore
  });
  const resumeController = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore,
    pendingShellRuntimeResumeHandler: {
      async resume(input) {
        if (activeCallID && input.item.tool.callID === activeCallID) {
          activeResumeEntered = true;
        }
        return wrappedResumeHandler.resume(input);
      }
    }
  });
  const session = createSessionInfo("shell-runtime-mixed-abort-prompt-session-resume");
  const activeCommand = "printf mixed-abort-active && sleep 0.2 && printf -- -done";
  const terminalCommand = "printf mixed-abort-terminal";
  const missingCommand = "printf mixed-abort-missing";

  const activeShellPromise = shellController.shell({
    session,
    input: {
      sessionID: session.id,
      agent: DEFAULT_AGENT,
      command: activeCommand
    },
    agent: DEFAULT_AGENT,
    model: DEFAULT_MODEL
  });
  const active = await waitForValue(
    () =>
      Array.from(activeExecutions.values()).find((execution) => execution.command === activeCommand),
    "shell-runtime-mixed-abort-prompt-session-resume: expected active shell handle"
  );
  activeCallID = active.callID;
  const terminalCallID = `call_${PartID.ascending()}`;
  const missingCallID = `call_${PartID.ascending()}`;
  storeTerminalShellRuntimeRecord(sharedStore, session.id, terminalCallID, terminalCommand, "mixed-abort-terminal");

  const seeded = createSeededShellResumeServiceFromCalls({
    name: "shell-runtime-mixed-abort-prompt-session-resume",
    session,
    pendingCalls: [
      {
        callID: terminalCallID,
        command: terminalCommand
      },
      {
        callID: missingCallID,
        command: missingCommand
      },
      {
        callID: active.callID,
        command: activeCommand
      }
    ],
    executionController: resumeController
  });

  await seeded.service.promptSessionAsync(seeded.session.id, {
    parts: []
  });

  await waitForAsync(async () => {
    const message = expectAssistant(
      await seeded.service.getMessage({
        sessionID: seeded.session.id,
        messageID: seeded.assistantMessageID
      }),
      "shell-runtime-mixed-abort-prompt-session-resume"
    );
    const tools = getToolParts(message);
    if (tools.length !== 3) {
      return undefined;
    }

    const terminalTool = tools[0];
    const missingTool = tools[1];
    const activeTool = tools[2];
    if (
      terminalTool?.state.status === "completed" &&
      missingTool?.state.status === "error" &&
      activeTool?.state.status === "running"
    ) {
      return message;
    }

    return undefined;
  }, "shell-runtime-mixed-abort-prompt-session-resume: expected mixed shell statuses before abort");
  await waitForValue(
    () => (activeResumeEntered ? true : undefined),
    "shell-runtime-mixed-abort-prompt-session-resume: expected active shell to enter runtime resume handler"
  );

  const aborted = await seeded.service.abortSession(seeded.session.id);
  assertEqual(aborted, true, "shell-runtime-mixed-abort-prompt-session-resume: abort should report true");

  await activeShellPromise;

  const finalMessage = expectAssistant(
    await waitForAsync(async () => {
      const message = expectAssistant(
        await seeded.service.getMessage({
          sessionID: seeded.session.id,
          messageID: seeded.assistantMessageID
        }),
        "shell-runtime-mixed-abort-prompt-session-resume"
      );
      return message.info.finish === "abort" ? message : undefined;
    }, "shell-runtime-mixed-abort-prompt-session-resume: expected aborted assistant message"),
    "shell-runtime-mixed-abort-prompt-session-resume"
  );

  const tools = getToolParts(finalMessage);
  assertEqual(tools.length, 3, "shell-runtime-mixed-abort-prompt-session-resume: expected three final shell tools");
  const [terminalTool, missingTool, activeTool] = tools;
  assert(terminalTool !== undefined && missingTool !== undefined && activeTool !== undefined, "shell-runtime-mixed-abort-prompt-session-resume: expected ordered final shell tools");
  assert(terminalTool.state.status === "completed", "shell-runtime-mixed-abort-prompt-session-resume: terminal shell should stay completed");
  assert(missingTool.state.status === "error", "shell-runtime-mixed-abort-prompt-session-resume: missing shell should stay error");
  assert(activeTool.state.status === "error", "shell-runtime-mixed-abort-prompt-session-resume: active shell should abort into error");

  const terminalState = terminalTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  const missingState = missingTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  const activeState = activeTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(terminalState !== undefined && missingState !== undefined && activeState !== undefined, "shell-runtime-mixed-abort-prompt-session-resume: expected shell runtime states");
  assert(typeof terminalState === "object" && typeof missingState === "object" && typeof activeState === "object", "shell-runtime-mixed-abort-prompt-session-resume: runtime states should be objects");
  const terminalValue = terminalState as Record<string, unknown>;
  const missingValue = missingState as Record<string, unknown>;
  const activeValue = activeState as Record<string, unknown>;
  assertEqual(terminalValue.resolution, "terminal_record", "shell-runtime-mixed-abort-prompt-session-resume: terminal shell resolution mismatch");
  assertEqual(missingValue.resolution, "missing_record", "shell-runtime-mixed-abort-prompt-session-resume: missing shell resolution mismatch");
  assertEqual(activeValue.status, "aborted", "shell-runtime-mixed-abort-prompt-session-resume: active shell status should be aborted");
  assertEqual(activeValue.resolution, "active_execution", "shell-runtime-mixed-abort-prompt-session-resume: active shell resolution mismatch");

  const finalText = getLatestText(finalMessage);
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "shell",
      label: terminalCommand,
      resolution: "terminal_record",
      outcome: "completed",
      backing: "terminal_record",
      detail: "Resolved from the session-local shell runtime store."
    },
    "shell-runtime-mixed-abort-prompt-session-resume"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "shell",
      label: missingCommand,
      resolution: "missing_record",
      outcome: "error",
      backing: "state_only",
      detail: "Matched the session-local shell runtime store, but no tracked shell execution record was found."
    },
    "shell-runtime-mixed-abort-prompt-session-resume"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "shell",
      label: activeCommand,
      resolution: "active_execution",
      outcome: "error",
      backing: "terminal_record",
      detail: "Waiting on the session-local shell runtime handle was aborted."
    },
    "shell-runtime-mixed-abort-prompt-session-resume"
  );
  assertEqual(finalMessage.info.finish, "abort", "shell-runtime-mixed-abort-prompt-session-resume: assistant finish should be abort");
  assertEqual(getLatestStepFinish(finalMessage).reason, "abort", "shell-runtime-mixed-abort-prompt-session-resume: step-finish should be abort");
  const statuses = await seeded.service.getSessionStatus();
  assertEqual(
    statuses[seeded.session.id]?.type,
    "idle",
    "shell-runtime-mixed-abort-prompt-session-resume: session should return to idle after abort"
  );
  console.log("shell-runtime-mixed-abort-prompt-session-resume: ok");
}

async function runShellRuntimeAbortRemainingPromptSessionResumeScenario() {
  const baseStore = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const activeExecutions = new Map<string, NonNullable<ReturnType<typeof baseStore.getActive>>>();
  let activeResumeEntered = false;
  let activeCallID: string | undefined;
  const sharedStore = {
    get: (callID: string) => baseStore.get(callID),
    set: (record: Parameters<typeof baseStore.set>[0]) => baseStore.set(record),
    write: (record: Parameters<typeof baseStore.write>[0]) => baseStore.write(record),
    delete: (callID: string) => {
      activeExecutions.delete(callID);
      baseStore.delete(callID);
    },
    getActive: (callID: string) => baseStore.getActive(callID),
    setActive: (execution: NonNullable<ReturnType<typeof baseStore.getActive>>) => {
      activeExecutions.set(execution.callID, execution);
      baseStore.setActive(execution);
    },
    deleteActive: (callID: string) => {
      activeExecutions.delete(callID);
      baseStore.deleteActive(callID);
    }
  };
  const shellController = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore
  });
  const wrappedResumeHandler = createSessionLocalPendingShellRuntimeResumeHandler({
    store: sharedStore
  });
  const resumeController = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: sharedStore,
    pendingShellRuntimeResumeHandler: {
      async resume(input) {
        if (activeCallID && input.item.tool.callID === activeCallID) {
          activeResumeEntered = true;
        }
        return wrappedResumeHandler.resume(input);
      }
    }
  });
  const session = createSessionInfo("shell-runtime-abort-remaining-prompt-session-resume");
  const activeCommand = "printf abort-remaining-active && sleep 0.2 && printf -- -done";
  const terminalCommand = "printf abort-remaining-terminal";
  const missingCommand = "printf abort-remaining-missing";

  const activeShellPromise = shellController.shell({
    session,
    input: {
      sessionID: session.id,
      agent: DEFAULT_AGENT,
      command: activeCommand
    },
    agent: DEFAULT_AGENT,
    model: DEFAULT_MODEL
  });
  const active = await waitForValue(
    () =>
      Array.from(activeExecutions.values()).find((execution) => execution.command === activeCommand),
    "shell-runtime-abort-remaining-prompt-session-resume: expected active shell handle"
  );
  activeCallID = active.callID;
  const terminalCallID = `call_${PartID.ascending()}`;
  const missingCallID = `call_${PartID.ascending()}`;
  storeTerminalShellRuntimeRecord(sharedStore, session.id, terminalCallID, terminalCommand, "abort-remaining-terminal");

  const seeded = createSeededShellResumeServiceFromCalls({
    name: "shell-runtime-abort-remaining-prompt-session-resume",
    session,
    pendingCalls: [
      {
        callID: active.callID,
        command: activeCommand
      },
      {
        callID: terminalCallID,
        command: terminalCommand
      },
      {
        callID: missingCallID,
        command: missingCommand
      }
    ],
    executionController: resumeController
  });

  await seeded.service.promptSessionAsync(seeded.session.id, {
    parts: []
  });

  await waitForAsync(async () => {
    const message = expectAssistant(
      await seeded.service.getMessage({
        sessionID: seeded.session.id,
        messageID: seeded.assistantMessageID
      }),
      "shell-runtime-abort-remaining-prompt-session-resume"
    );
    const tools = getToolParts(message);
    if (tools.length !== 3) {
      return undefined;
    }

    const [activeTool, terminalTool, missingTool] = tools;
    if (
      activeTool?.state.status === "running" &&
      terminalTool?.state.status === "pending" &&
      missingTool?.state.status === "pending"
    ) {
      return message;
    }

    return undefined;
  }, "shell-runtime-abort-remaining-prompt-session-resume: expected active-first shell ordering before abort");
  await waitForValue(
    () => (activeResumeEntered ? true : undefined),
    "shell-runtime-abort-remaining-prompt-session-resume: expected active shell to enter runtime resume handler"
  );

  const aborted = await seeded.service.abortSession(seeded.session.id);
  assertEqual(aborted, true, "shell-runtime-abort-remaining-prompt-session-resume: abort should report true");

  await activeShellPromise;

  const finalMessage = expectAssistant(
    await waitForAsync(async () => {
      const message = expectAssistant(
        await seeded.service.getMessage({
          sessionID: seeded.session.id,
          messageID: seeded.assistantMessageID
        }),
        "shell-runtime-abort-remaining-prompt-session-resume"
      );
      const tools = getToolParts(message);
      return message.info.finish === "abort" && tools.length === 3 ? message : undefined;
    }, "shell-runtime-abort-remaining-prompt-session-resume: expected aborted assistant with three shell tools"),
    "shell-runtime-abort-remaining-prompt-session-resume"
  );

  const tools = getToolParts(finalMessage);
  const [activeTool, terminalTool, missingTool] = tools;
  assert(activeTool !== undefined && terminalTool !== undefined && missingTool !== undefined, "shell-runtime-abort-remaining-prompt-session-resume: expected ordered final shell tools");
  assert(activeTool.state.status === "error", "shell-runtime-abort-remaining-prompt-session-resume: active shell should abort into error");
  assert(terminalTool.state.status === "error", "shell-runtime-abort-remaining-prompt-session-resume: terminal shell should be force-aborted");
  assert(missingTool.state.status === "error", "shell-runtime-abort-remaining-prompt-session-resume: missing shell should be force-aborted");

  const activeState = activeTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  const terminalState = terminalTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  const missingState = missingTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(activeState !== undefined && terminalState !== undefined && missingState !== undefined, "shell-runtime-abort-remaining-prompt-session-resume: expected shell runtime states");
  assert(typeof activeState === "object" && typeof terminalState === "object" && typeof missingState === "object", "shell-runtime-abort-remaining-prompt-session-resume: shell runtime states should be objects");
  const activeValue = activeState as Record<string, unknown>;
  const terminalValue = terminalState as Record<string, unknown>;
  const missingValue = missingState as Record<string, unknown>;
  assertEqual(activeValue.status, "aborted", "shell-runtime-abort-remaining-prompt-session-resume: active shell status mismatch");
  assertEqual(activeValue.resolution, "active_execution", "shell-runtime-abort-remaining-prompt-session-resume: active shell resolution mismatch");
  assertEqual(terminalValue.status, "aborted", "shell-runtime-abort-remaining-prompt-session-resume: terminal shell should be marked aborted");
  assertEqual(terminalValue.backing, "state_only", "shell-runtime-abort-remaining-prompt-session-resume: terminal shell should keep pre-resume backing");
  assertEqual(missingValue.status, "aborted", "shell-runtime-abort-remaining-prompt-session-resume: missing shell should be marked aborted");
  assertEqual(missingValue.backing, "state_only", "shell-runtime-abort-remaining-prompt-session-resume: missing shell should keep pre-resume backing");

  const finalText = getLatestText(finalMessage);
  assert(
    finalText.includes(`call "${active.callID}") resolution=active_execution outcome=error`) &&
      finalText.includes(`call "${terminalCallID}") resolution=abort_remaining outcome=error`) &&
      finalText.includes(`call "${missingCallID}") resolution=abort_remaining outcome=error`),
    "shell-runtime-abort-remaining-prompt-session-resume: final summary should expose abort_remaining for skipped shells"
  );
  assertEqual(finalMessage.info.finish, "abort", "shell-runtime-abort-remaining-prompt-session-resume: assistant finish should be abort");
  assertEqual(getLatestStepFinish(finalMessage).reason, "abort", "shell-runtime-abort-remaining-prompt-session-resume: step-finish should be abort");
  const statuses = await seeded.service.getSessionStatus();
  assertEqual(
    statuses[seeded.session.id]?.type,
    "idle",
    "shell-runtime-abort-remaining-prompt-session-resume: session should return to idle after abort"
  );
  console.log("shell-runtime-abort-remaining-prompt-session-resume: ok");
}

async function runMixedPendingAbortRemainingScenario() {
  const controller = createInlineSessionExecutionController();
  const session = createSessionInfo("mixed-pending-abort-remaining");
  const now = Date.now();
  const userMessageID = MessageID.ascending();
  const assistantMessageID = MessageID.ascending();
  const subtaskPartID = PartID.ascending();
  const subtaskPrompt = "Inspect mixed pending abort remaining path.";
  const subtaskDescription = "Mixed pending abort remaining subtask";

  const userMessage: MessageV2.WithParts = {
    info: {
      id: userMessageID,
      sessionID: session.id,
      role: "user",
      time: {
        created: now
      },
      agent: DEFAULT_AGENT,
      model: {
        providerID: DEFAULT_MODEL.providerID,
        modelID: DEFAULT_MODEL.modelID
      }
    },
    parts: [
      {
        id: PartID.ascending(),
        sessionID: session.id,
        messageID: userMessageID,
        type: "text",
        text: "Resume mixed pending queue",
        synthetic: true,
        time: {
          start: now,
          end: now
        }
      },
      {
        id: subtaskPartID,
        sessionID: session.id,
        messageID: userMessageID,
        type: "subtask",
        prompt: subtaskPrompt,
        description: subtaskDescription,
        agent: DEFAULT_AGENT
      }
    ]
  };

  const pendingTaskCallID = `call_${PartID.ascending()}`;
  const pendingShellCallID = `call_${PartID.ascending()}`;
  const pendingToolCallID = `call_${PartID.ascending()}`;
  const assistantMessage: MessageV2.AssistantWithParts = {
    info: {
      id: assistantMessageID,
      sessionID: session.id,
      role: "assistant",
      time: {
        created: now + 1
      },
      parentID: userMessageID,
      modelID: DEFAULT_MODEL.modelID,
      providerID: DEFAULT_MODEL.providerID,
      mode: DEFAULT_AGENT,
      agent: DEFAULT_AGENT,
      path: {
        cwd: DEFAULT_DIRECTORY,
        root: DEFAULT_DIRECTORY
      },
      cost: 0,
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cache: {
          read: 0,
          write: 0
        }
      },
      finish: "tool-calls"
    },
    parts: [
      {
        id: PartID.ascending(),
        sessionID: session.id,
        messageID: assistantMessageID,
        type: "tool",
        callID: pendingTaskCallID,
        tool: "task",
        state: {
          status: "pending",
          input: {
            prompt: subtaskPrompt,
            description: subtaskDescription,
            subagent_type: DEFAULT_AGENT,
            subtask_part_id: subtaskPartID
          },
          raw: subtaskPrompt
        }
      },
      createPendingLocalShellToolPart({
        sessionID: session.id,
        messageID: assistantMessageID,
        command: "printf mixed-pending-shell",
        strategy: "runtime_resume",
        callID: pendingShellCallID,
        metadata: {
          cwd: DEFAULT_DIRECTORY,
          seed: "bash"
        }
      }),
      createPendingToolPartFromBuilder({
        sessionID: session.id,
        messageID: assistantMessageID,
        callID: pendingToolCallID,
        tool: "grep",
        input: {
          command: "grep -n TODO README.md"
        },
        raw: "grep -n TODO README.md",
        strategy: "synthetic_complete",
        metadata: {
          seed: "grep"
        }
      })
    ]
  };

  const service = new InMemorySessionRouteService({
    executionController: controller,
    seeds: [
      {
        session: cloneSessionInfo(session),
        messages: [userMessage, assistantMessage]
      }
    ]
  });

  await service.promptSessionAsync(session.id, {
    parts: []
  });

  await waitForAsync(async () => {
    const message = expectAssistant(
      await service.getMessage({
        sessionID: session.id,
        messageID: assistantMessageID
      }),
      "mixed-pending-abort-remaining"
    );
    const tools = getToolParts(message);
    if (tools.length !== 3) {
      return undefined;
    }

    const [subtaskTool, shellTool, genericTool] = tools;
    if (
      subtaskTool?.state.status === "running" &&
      shellTool?.state.status === "pending" &&
      genericTool?.state.status === "pending"
    ) {
      return message;
    }

    return undefined;
  }, "mixed-pending-abort-remaining: expected running subtask with pending shell/tool before abort");

  const aborted = await service.abortSession(session.id);
  assertEqual(aborted, true, "mixed-pending-abort-remaining: abort should report true");

  const finalMessage = expectAssistant(
    await waitForAsync(async () => {
      const message = expectAssistant(
        await service.getMessage({
          sessionID: session.id,
          messageID: assistantMessageID
        }),
        "mixed-pending-abort-remaining"
      );
      return message.info.finish === "abort" ? message : undefined;
    }, "mixed-pending-abort-remaining: expected aborted assistant message"),
    "mixed-pending-abort-remaining"
  );

  const tools = getToolParts(finalMessage);
  assertEqual(tools.length, 3, "mixed-pending-abort-remaining: expected three final tools");
  const [subtaskTool, shellTool, genericTool] = tools;
  assert(subtaskTool !== undefined && shellTool !== undefined && genericTool !== undefined, "mixed-pending-abort-remaining: expected ordered tools");
  assert(subtaskTool.state.status === "error", "mixed-pending-abort-remaining: subtask should abort into error");
  assert(shellTool.state.status === "error", "mixed-pending-abort-remaining: shell should abort into error");
  assert(genericTool.state.status === "error", "mixed-pending-abort-remaining: generic tool should abort into error");

  const shellState = shellTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(shellState !== undefined, "mixed-pending-abort-remaining: expected shell runtime state");
  assert(typeof shellState === "object", "mixed-pending-abort-remaining: shell runtime state should be object");
  const shellValue = shellState as Record<string, unknown>;
  assertEqual(shellValue.status, "aborted", "mixed-pending-abort-remaining: shell should be marked aborted");
  assertEqual(shellValue.backing, "state_only", "mixed-pending-abort-remaining: shell should keep state_only backing");

  assert(
    genericTool.state.error.includes("aborted during resume"),
    "mixed-pending-abort-remaining: generic tool should use abort error"
  );
  const finalText = getLatestText(finalMessage);
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "subtask",
      label: subtaskDescription,
      outcome: "error",
      detail: "Aborted during resume."
    },
    "mixed-pending-abort-remaining"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "shell",
      label: "printf mixed-pending-shell",
      resolution: "abort_remaining",
      outcome: "error",
      detail: "Aborted before resume reached it."
    },
    "mixed-pending-abort-remaining"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "tool",
      label: "grep",
      outcome: "error",
      detail: "Aborted before resume reached it."
    },
    "mixed-pending-abort-remaining"
  );
  assertEqual(finalMessage.info.finish, "abort", "mixed-pending-abort-remaining: assistant finish should be abort");
  assertEqual(getLatestStepFinish(finalMessage).reason, "abort", "mixed-pending-abort-remaining: step-finish should be abort");
  const statuses = await service.getSessionStatus();
  assertEqual(statuses[session.id]?.type, "idle", "mixed-pending-abort-remaining: session should return idle");
  console.log("mixed-pending-abort-remaining: ok");
}

async function runMixedSubtaskShellToolAbortRemainingScenario() {
  const controller = createInlineSessionExecutionController();
  const session = createSessionInfo("mixed-subtask-shell-tool-abort-remaining");
  const now = Date.now();
  const userMessageID = MessageID.ascending();
  const assistantMessageID = MessageID.ascending();

  const subtaskOne = createSubtaskSeed({
    sessionID: session.id,
    messageID: userMessageID,
    prompt: "Inspect the first mixed subtask path.",
    description: "Mixed subtask one",
    agent: DEFAULT_AGENT
  });
  const subtaskTwo = createSubtaskSeed({
    sessionID: session.id,
    messageID: userMessageID,
    prompt: "Inspect the second mixed subtask path.",
    description: "Mixed subtask two",
    agent: DEFAULT_AGENT
  });

  const userMessage: MessageV2.WithParts = {
    info: {
      id: userMessageID,
      sessionID: session.id,
      role: "user",
      time: {
        created: now
      },
      agent: DEFAULT_AGENT,
      model: {
        providerID: DEFAULT_MODEL.providerID,
        modelID: DEFAULT_MODEL.modelID
      }
    },
    parts: [
      {
        id: PartID.ascending(),
        sessionID: session.id,
        messageID: userMessageID,
        type: "text",
        text: "Resume mixed subtask + shell + tool queue",
        synthetic: true,
        time: {
          start: now,
          end: now
        }
      },
      subtaskOne,
      subtaskTwo
    ]
  };

  const taskCallIDOne = `call_${PartID.ascending()}`;
  const taskCallIDTwo = `call_${PartID.ascending()}`;
  const shellCallID = `call_${PartID.ascending()}`;
  const genericToolCallID = `call_${PartID.ascending()}`;

  const assistantMessage: MessageV2.AssistantWithParts = {
    info: {
      id: assistantMessageID,
      sessionID: session.id,
      role: "assistant",
      time: {
        created: now + 1
      },
      parentID: userMessageID,
      modelID: DEFAULT_MODEL.modelID,
      providerID: DEFAULT_MODEL.providerID,
      mode: DEFAULT_AGENT,
      agent: DEFAULT_AGENT,
      path: {
        cwd: DEFAULT_DIRECTORY,
        root: DEFAULT_DIRECTORY
      },
      cost: 0,
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cache: {
          read: 0,
          write: 0
        }
      },
      finish: "tool-calls"
    },
    parts: [
      createPendingTaskToolPart({
        sessionID: session.id,
        messageID: assistantMessageID,
        callID: taskCallIDOne,
        subtask: subtaskOne
      }),
      createPendingTaskToolPart({
        sessionID: session.id,
        messageID: assistantMessageID,
        callID: taskCallIDTwo,
        subtask: subtaskTwo
      }),
      createPendingLocalShellToolPart({
        sessionID: session.id,
        messageID: assistantMessageID,
        command: "printf mixed-subtask-shell",
        strategy: "runtime_resume",
        callID: shellCallID,
        metadata: {
          cwd: DEFAULT_DIRECTORY,
          seed: "bash"
        }
      }),
      createPendingToolPartFromBuilder({
        sessionID: session.id,
        messageID: assistantMessageID,
        callID: genericToolCallID,
        tool: "grep",
        input: {
          command: "grep -n FIXME README.md"
        },
        raw: "grep -n FIXME README.md",
        strategy: "synthetic_complete",
        metadata: {
          seed: "grep"
        }
      })
    ]
  };

  const service = new InMemorySessionRouteService({
    executionController: controller,
    seeds: [
      {
        session: cloneSessionInfo(session),
        messages: [userMessage, assistantMessage]
      }
    ]
  });

  await service.promptSessionAsync(session.id, {
    parts: []
  });

  await waitForAsync(async () => {
    const message = expectAssistant(
      await service.getMessage({
        sessionID: session.id,
        messageID: assistantMessageID
      }),
      "mixed-subtask-shell-tool-abort-remaining"
    );
    const tools = getToolParts(message);
    if (tools.length !== 4) {
      return undefined;
    }

    const [firstSubtaskTool, secondSubtaskTool, shellTool, genericTool] = tools;
    if (
      firstSubtaskTool?.state.status === "running" &&
      secondSubtaskTool?.state.status === "pending" &&
      shellTool?.state.status === "pending" &&
      genericTool?.state.status === "pending"
    ) {
      return message;
    }

    return undefined;
  }, "mixed-subtask-shell-tool-abort-remaining: expected first subtask running with remaining queue pending");

  const aborted = await service.abortSession(session.id);
  assertEqual(aborted, true, "mixed-subtask-shell-tool-abort-remaining: abort should report true");

  const finalMessage = expectAssistant(
    await waitForAsync(async () => {
      const message = expectAssistant(
        await service.getMessage({
          sessionID: session.id,
          messageID: assistantMessageID
        }),
        "mixed-subtask-shell-tool-abort-remaining"
      );
      return message.info.finish === "abort" ? message : undefined;
    }, "mixed-subtask-shell-tool-abort-remaining: expected aborted assistant message"),
    "mixed-subtask-shell-tool-abort-remaining"
  );

  const tools = getToolParts(finalMessage);
  assertEqual(tools.length, 4, "mixed-subtask-shell-tool-abort-remaining: expected four final tools");
  assertToolOrder(
    finalMessage,
    [taskCallIDOne, taskCallIDTwo, shellCallID, genericToolCallID],
    "mixed-subtask-shell-tool-abort-remaining"
  );

  const [firstSubtaskTool, secondSubtaskTool, shellTool, genericTool] = tools;
  assert(firstSubtaskTool !== undefined && secondSubtaskTool !== undefined && shellTool !== undefined && genericTool !== undefined, "mixed-subtask-shell-tool-abort-remaining: expected ordered tools");
  assert(firstSubtaskTool.state.status === "error", "mixed-subtask-shell-tool-abort-remaining: first subtask should abort into error");
  assert(secondSubtaskTool.state.status === "error", "mixed-subtask-shell-tool-abort-remaining: second subtask should abort into error");
  assert(shellTool.state.status === "error", "mixed-subtask-shell-tool-abort-remaining: shell should abort into error");
  assert(genericTool.state.status === "error", "mixed-subtask-shell-tool-abort-remaining: generic tool should abort into error");

  const shellState = shellTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(shellState !== undefined, "mixed-subtask-shell-tool-abort-remaining: expected shell runtime state");
  assert(typeof shellState === "object", "mixed-subtask-shell-tool-abort-remaining: shell runtime state should be object");
  const shellValue = shellState as Record<string, unknown>;
  assertEqual(shellValue.status, "aborted", "mixed-subtask-shell-tool-abort-remaining: shell should be marked aborted");
  assertEqual(shellValue.backing, "state_only", "mixed-subtask-shell-tool-abort-remaining: shell should keep state_only backing");

  const finalText = getLatestText(finalMessage);
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "subtask",
      label: subtaskOne.description,
      outcome: "error",
      detail: "Aborted during resume."
    },
    "mixed-subtask-shell-tool-abort-remaining"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "subtask",
      label: subtaskTwo.description,
      outcome: "error",
      detail: "Aborted before resume reached it."
    },
    "mixed-subtask-shell-tool-abort-remaining"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "shell",
      label: "printf mixed-subtask-shell",
      resolution: "abort_remaining",
      outcome: "error",
      detail: "Aborted before resume reached it."
    },
    "mixed-subtask-shell-tool-abort-remaining"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "tool",
      label: "grep",
      outcome: "error",
      detail: "Aborted before resume reached it."
    },
    "mixed-subtask-shell-tool-abort-remaining"
  );
  assertEqual(finalMessage.info.finish, "abort", "mixed-subtask-shell-tool-abort-remaining: assistant finish should be abort");
  assertEqual(getLatestStepFinish(finalMessage).reason, "abort", "mixed-subtask-shell-tool-abort-remaining: step-finish should be abort");
  const statuses = await service.getSessionStatus();
  assertEqual(
    statuses[session.id]?.type,
    "idle",
    "mixed-subtask-shell-tool-abort-remaining: session should return idle"
  );
  console.log("mixed-subtask-shell-tool-abort-remaining: ok");
}

async function runCompressedContinuationSummaryScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: store
  });
  const scenario = createScenario(
    "compressed-continuation-summary",
    [
      {
        tool: "bash",
        raw: "printf compressed-shell",
        strategy: "runtime_resume",
        expected: {
          status: "completed"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
          source: "session_local_default",
          status: "completed"
        }
      },
      {
        tool: "grep",
        raw: "grep -n TODO package.json",
        strategy: "synthetic_complete",
        expected: {
          status: "completed"
        }
      },
      {
        tool: "grep",
        raw: "grep -n TODO tsconfig.json",
        strategy: "synthetic_complete",
        expected: {
          status: "completed"
        }
      },
      {
        tool: "grep",
        raw: "grep -n TODO README.md",
        strategy: "synthetic_complete",
        expected: {
          status: "completed"
        }
      },
      {
        tool: "grep",
        raw: "grep -n TODO src/index.ts",
        strategy: "synthetic_complete",
        expected: {
          status: "completed"
        }
      },
      {
        tool: "grep",
        raw: "grep -n TODO src/main.ts",
        strategy: "synthetic_complete",
        expected: {
          status: "completed"
        }
      },
      {
        tool: "grep",
        raw: "grep -n TODO src/app.ts",
        strategy: "synthetic_complete",
        expected: {
          status: "completed"
        }
      },
      {
        tool: "grep",
        raw: "grep -n TODO src/lib.ts",
        strategy: "synthetic_complete",
        expected: {
          status: "completed"
        }
      }
    ],
    {
      executionController: controller
    }
  );
  const shellCallID = scenario.initialCallOrder[0];
  assert(shellCallID !== undefined, "compressed-continuation-summary: expected shell callID");
  storeTerminalShellRuntimeRecord(store, scenario.session.id, shellCallID, "printf compressed-shell", "compressed-shell");

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  const tools = getToolParts(resumed);
  assertEqual(tools.length, scenario.seeds.length, "compressed-continuation-summary: expected all tools to remain");
  const shellTool = tools[0];
  assert(shellTool !== undefined, "compressed-continuation-summary: expected shell tool");
  assertEqual(shellTool.callID, shellCallID, "compressed-continuation-summary: shell callID should remain stable");
  assert(shellTool.state.status === "completed", "compressed-continuation-summary: shell should complete");
  assertEqual(shellTool.state.output, "compressed-shell", "compressed-continuation-summary: shell output should come from terminal record");
  tools.slice(1).forEach((tool, index) => {
    assert(tool !== undefined, `compressed-continuation-summary: missing tool at index ${index + 1}`);
    assert(tool.state.status === "completed", `compressed-continuation-summary: tool ${index + 1} should complete`);
  });
  const reasoning = getLatestReasoningText(resumed);
  assert(
    reasoning.includes(`Pending kinds: shells=bash[state_only]#${shellCallID}; tools=grep, grep, grep, grep, +3 more`),
    "compressed-continuation-summary: grouped pending kinds should compress long tool list"
  );
  const finalText = getLatestText(resumed);
  assert(
    finalText.includes(`call "${shellCallID}") resolution=terminal_record outcome=completed`) &&
      finalText.includes("...2 more continuation item(s) folded after 6 shown."),
    "compressed-continuation-summary: final text should retain shell detail and compress overflow summaries"
  );
  console.log("compressed-continuation-summary: ok");
}

async function runEmptyContinuationReasoningScenario() {
  const session = createSessionInfo("empty-continuation-reasoning");
  const resumed = await continueInlinePromptTurn({
    session,
    agent: DEFAULT_AGENT,
    model: DEFAULT_MODEL,
    source: "prompt",
    pending: [],
    notes: ["No-pending smoke note."]
  });

  assertEqual(resumed.finish, "stop", "empty-continuation-reasoning: finish should be stop");
  const reasoningPart = [...(resumed.parts ?? [])]
    .reverse()
    .find((part): part is Extract<NonNullable<typeof resumed.parts>[number], { type: "reasoning" }> => part.type === "reasoning");
  assert(reasoningPart !== undefined, "empty-continuation-reasoning: expected no-pending reasoning part");
  assertEqual(
    reasoningPart.text,
    "No pending tool or subtask remained; the continue-loop skeleton only finalized assistant completion.",
    "empty-continuation-reasoning: no-pending reasoning should stay normalized"
  );
  assertEqual(
    resumed.text,
    `Inline prompt loop resumed for agent "${DEFAULT_AGENT}".\nNo pending tool work remained; finalized the unfinished assistant turn.`,
    "empty-continuation-reasoning: final text should stay normalized"
  );
  console.log("empty-continuation-reasoning: ok");
}

async function runInlineInitCommandScenario() {
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY
  });
  const session = await service.createSession({
    title: "Smoke inline init command"
  });

  const assistant = await service.executeCommand(session.id, {
    command: Command.Default.INIT,
    arguments: "",
    parts: []
  });

  const reasoning = getLatestReasoningText(assistant);
  assert(
    reasoning.includes("Prepared inline command turn for /init.") &&
      reasoning.includes(`Directory: ${session.directory}`) &&
      reasoning.includes("Detected entries:") &&
      reasoning.includes("AGENTS.md status:"),
    "inline-init-command: reasoning should expose normalized init inspection details"
  );
  const finalText = getLatestText(assistant);
  assert(
    finalText.includes(`Inline /init inspected ${session.directory}.`) &&
      finalText.includes("Detected:") &&
      finalText.includes("AGENTS.md:") &&
      finalText.includes("This path now runs through the main-repo inline controller; upstream command-template resolution is still pending."),
    "inline-init-command: final text should expose normalized init summary"
  );
  console.log("inline-init-command: ok");
}

async function runInlineFallbackCommandReasoningScenario() {
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY
  });
  const session = await service.createSession({
    title: "Smoke inline fallback command"
  });

  const assistant = await service.executeCommand(session.id, {
    command: "missing-smoke-command",
    arguments: "--flag",
    parts: [
      {
        type: "file",
        mime: "text/plain",
        filename: "fallback-command.txt",
        url: "https://example.test/fallback-command.txt"
      }
    ]
  });

  const reasoning = getLatestReasoningText(assistant);
  assert(
    reasoning.includes(`Prepared inline command turn for agent "${DEFAULT_AGENT}".`) &&
      reasoning.includes("Prompt parts: text=1, file=1, agent=0, subtask=0") &&
      reasoning.includes(`No workspace command markdown was found for /missing-smoke-command; using inline fallback prompt parts.`) &&
      reasoning.includes("Parts: text, file"),
    "inline-fallback-command: reasoning should expose normalized fallback command notes"
  );
  const finalText = getLatestText(assistant);
  assert(
    finalText.includes(`No workspace command markdown was found for /missing-smoke-command; using inline fallback prompt parts.`) &&
      finalText.includes("Parts: text, file") &&
      finalText.includes("Preview:\n/missing-smoke-command --flag"),
    "inline-fallback-command: final text should preserve normalized fallback command notes"
  );
  console.log("inline-fallback-command: ok");
}

async function runInlineCommandPendingRuntimeToolScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke inline command pending runtime tool"
  });
  const initial = await service.executeCommand(session.id, {
    command: "smoke-runtime-tool",
    arguments: "",
    parts: []
  });

  assertEqual(initial.info.finish, "tool-calls", "inline-command-pending-runtime-tool: assistant should await tool continuation");
  assertEqual(
    getLatestStepFinish(initial).reason,
    "tool-calls",
    "inline-command-pending-runtime-tool: step-finish should report tool-calls"
  );
  const pendingTool = getToolParts(initial)[0];
  assert(pendingTool !== undefined, "inline-command-pending-runtime-tool: expected pending runtime tool");
  assertEqual(pendingTool.tool, "mcp", "inline-command-pending-runtime-tool: expected pending mcp tool");
  assertEqual(pendingTool.state.status, "pending", "inline-command-pending-runtime-tool: pending tool state mismatch");
  assert(store.get(pendingTool.callID) !== undefined, "inline-command-pending-runtime-tool: pending tool should hydrate runtime store");

  const resumed = await service.promptSession(session.id, {
    parts: []
  });

  assertEqual(resumed.info.finish, "stop", "inline-command-pending-runtime-tool: resumed assistant should stop");
  const resumedTool = getToolParts(resumed)[0];
  assert(resumedTool !== undefined, "inline-command-pending-runtime-tool: expected resumed runtime tool");
  assertEqual(resumedTool.state.status, "error", "inline-command-pending-runtime-tool: resumed runtime tool should error");
  if (resumedTool.state.status !== "error") {
    throw new Error("inline-command-pending-runtime-tool: expected errored tool state after continue");
  }
  assert(
    resumedTool.state.error.includes("still running in the session-local mcp runtime store"),
    "inline-command-pending-runtime-tool: command producer should enter generic running_record path"
  );
  const runtimeState = resumedTool.state.metadata?.[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(runtimeState !== undefined, "inline-command-pending-runtime-tool: expected runtime state metadata");
  assert(typeof runtimeState === "object", "inline-command-pending-runtime-tool: runtime state metadata should be object");
  assertEqual(
    (runtimeState as Record<string, unknown>).resolution,
    "running_record",
    "inline-command-pending-runtime-tool: runtime resolution should be running_record"
  );
  console.log("inline-command-pending-runtime-tool: ok");
}

async function runInlineCommandLiveRuntimeToolScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });
  const session = await service.createSession({
    title: "Smoke inline command live runtime tool"
  });

  const initial = await service.executeCommand(session.id, {
    command: "smoke-runtime-tool-live",
    arguments: "",
    parts: []
  });

  assertEqual(initial.info.finish, "tool-calls", "inline-command-live-runtime-tool: assistant should start in tool-calls state");
  const pendingTool = getToolParts(initial)[0];
  assert(pendingTool !== undefined, "inline-command-live-runtime-tool: expected pending runtime tool");
  assertEqual(pendingTool.tool, "mcp", "inline-command-live-runtime-tool: expected pending mcp tool");
  const activeState = await waitForAsync(
    async () => {
      const state = await service.getPendingRuntimeToolState({
        sessionID: session.id,
        callID: pendingTool.callID
      });
      return state?.kind === "tool" && state.stateKind === "active_execution" ? state : undefined;
    },
    "inline-command-live-runtime-tool: expected active execution handle"
  );
  const runningAssistant = expectAssistant(
    await waitForAsync(
      async () => {
        const message = expectAssistant(
          await service.getMessage({
            sessionID: session.id,
            messageID: initial.info.id
          }),
          "inline-command-live-runtime-tool"
        );
        const tool = getToolParts(message)[0];
        return tool?.state.status === "running" ? message : undefined;
      },
      "inline-command-live-runtime-tool: expected running tool part from live producer",
      40,
      2
    ),
    "inline-command-live-runtime-tool"
  );
  const runningTool = getToolParts(runningAssistant)[0];
  assert(runningTool !== undefined, "inline-command-live-runtime-tool: expected running tool part");
  assertEqual(runningTool.state.status, "running", "inline-command-live-runtime-tool: live producer should move tool to running");
  if (runningTool.state.status !== "running") {
    throw new Error("inline-command-live-runtime-tool: expected running tool state");
  }
  const activeSnapshot = activeState;
  assertEqual(
    activeSnapshot.stage,
    "running",
    "inline-command-live-runtime-tool: active execution snapshot should advance to running stage"
  );
  assert(
    activeSnapshot.updates.length >= 2,
    "inline-command-live-runtime-tool: active execution snapshot should retain progress events"
  );
  assertEqual(
    activeSnapshot.updates.at(-1)?.type,
    "status",
    "inline-command-live-runtime-tool: latest progress event should be status"
  );
  assertEqual(
    activeSnapshot.updates.at(-1)?.text,
    `running:${pendingTool.callID}`,
    "inline-command-live-runtime-tool: latest progress event should track running stage"
  );
  assert(
    activeSnapshot.output.includes(`tool call "${pendingTool.callID}"`),
    "inline-command-live-runtime-tool: active execution snapshot should mention tool call"
  );
  assertEqual(
    activeSnapshot.view.events.at(-1)?.category,
    "status",
    "inline-command-live-runtime-tool: normalized view should classify active runtime event"
  );
  assertEqual(
    activeSnapshot.view.events.at(-1)?.stage,
    "running",
    "inline-command-live-runtime-tool: normalized view should preserve active runtime stage"
  );
  assertEqual(
    activeSnapshot.view.progress?.eventCount,
    activeSnapshot.view.events.length,
    "inline-command-live-runtime-tool: normalized progress should count unified runtime events"
  );
  const runningState = runningTool.state.metadata?.[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(runningState !== undefined, "inline-command-live-runtime-tool: expected running runtime state metadata");
  assert(typeof runningState === "object", "inline-command-live-runtime-tool: running runtime state should be object");
  assertEqual(
    (runningState as Record<string, unknown>).resolution,
    "active_execution",
    "inline-command-live-runtime-tool: running state should expose active_execution resolution"
  );
  assertEqual(
    (runningState as Record<string, unknown>).backing,
    "active_execution",
    "inline-command-live-runtime-tool: running state should expose active_execution backing"
  );
  await scheduleGenericRuntimeTerminalWriteback({
    store,
    sessionID: session.id,
    tool: pendingTool,
    context: "inline-command-live-runtime-tool"
  });

  const terminalRecord = await waitForAsync(
    async () => {
      const state = await service.getPendingRuntimeToolState({
        sessionID: session.id,
        callID: pendingTool.callID
      });
      return state?.stateKind === "runtime_record" && state.status === "completed" ? state : undefined;
    },
    "inline-command-live-runtime-tool: expected terminal runtime record from live producer"
  );
  assertEqual(terminalRecord.status, "completed", "inline-command-live-runtime-tool: live producer should end in terminal completion");
  assert(
    typeof terminalRecord.output === "string" && terminalRecord.output.length > 0,
    "inline-command-live-runtime-tool: live producer should write normalized terminal output"
  );
  assertEqual(
    terminalRecord.view.events[0]?.category,
    "status",
    "inline-command-live-runtime-tool: terminal query should expose normalized status event"
  );
  assertEqual(
    terminalRecord.view.events.at(-1)?.category,
    "log",
    "inline-command-live-runtime-tool: terminal query should expose normalized completion log event"
  );
  assertEqual(
    terminalRecord.view.progress?.latestEvent?.text,
    terminalRecord.output,
    "inline-command-live-runtime-tool: terminal query should point latestEvent at terminal output"
  );

  const updatedAssistant = expectAssistant(
    await waitForAsync(
      async () => {
        const message = expectAssistant(
          await service.getMessage({
            sessionID: session.id,
            messageID: initial.info.id
          }),
          "inline-command-live-runtime-tool"
        );
        const tool = getToolParts(message)[0];
        return tool?.state.status === "completed" ? message : undefined;
      },
      "inline-command-live-runtime-tool: expected assistant tool part to reach terminal completion"
    ),
    "inline-command-live-runtime-tool"
  );
  const terminalTool = getToolParts(updatedAssistant)[0];
  assert(terminalTool !== undefined, "inline-command-live-runtime-tool: expected terminal tool part");
  assertEqual(terminalTool.state.status, "completed", "inline-command-live-runtime-tool: tool part should be terminal completed");
  if (terminalTool.state.status !== "completed") {
    throw new Error("inline-command-live-runtime-tool: expected completed tool state");
  }
  assert(
    terminalTool.state.output.length > 0,
    "inline-command-live-runtime-tool: tool part should surface live producer terminal output"
  );
  const runtimeState = terminalTool.state.metadata?.[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(runtimeState !== undefined, "inline-command-live-runtime-tool: expected runtime state metadata");
  assert(typeof runtimeState === "object", "inline-command-live-runtime-tool: runtime state metadata should be object");
  assertEqual(
    (runtimeState as Record<string, unknown>).resolution,
    "terminal_record",
    "inline-command-live-runtime-tool: live producer should mark terminal_record resolution"
  );

  const resumed = await service.promptSession(session.id, {
    parts: []
  });
  assertEqual(resumed.info.finish, "stop", "inline-command-live-runtime-tool: continue should finalize assistant after live producer");
  const reasoning = getLatestReasoningText(resumed);
  assertEqual(
    reasoning,
    "No pending tool or subtask remained; the continue-loop skeleton only finalized assistant completion.",
    "inline-command-live-runtime-tool: continue should only finalize after live producer completed"
  );
  console.log("inline-command-live-runtime-tool: ok");
}

async function runInlineCommandLiveRuntimeToolActiveResumeScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });
  const session = await service.createSession({
    title: "Smoke inline command live runtime tool active resume"
  });

  const initial = await service.executeCommand(session.id, {
    command: "smoke-runtime-tool-live",
    arguments: "",
    parts: []
  });

  const pendingTool = getToolParts(initial)[0];
  assert(pendingTool !== undefined, "inline-command-live-runtime-tool-active-resume: expected pending runtime tool");
  await waitForAsync(
    async () => {
      const state = await service.getPendingRuntimeToolState({
        sessionID: session.id,
        callID: pendingTool.callID
      });
      return state?.kind === "tool" && state.stateKind === "active_execution" ? state : undefined;
    },
    "inline-command-live-runtime-tool-active-resume: expected active execution handle"
  );
  const terminalWriteback = scheduleGenericRuntimeTerminalWriteback({
    store,
    sessionID: session.id,
    tool: pendingTool,
    context: "inline-command-live-runtime-tool-active-resume",
    delayMs: 25
  });

  const resumed = await service.promptSession(session.id, {
    parts: []
  });
  await terminalWriteback;

  assertEqual(
    resumed.info.finish,
    "tool-calls",
    "inline-command-live-runtime-tool-active-resume: resumed assistant should stay pending while active execution is still live"
  );
  const resumedTool = getToolParts(resumed)[0];
  assert(resumedTool !== undefined, "inline-command-live-runtime-tool-active-resume: expected resumed runtime tool");
  assertEqual(
    resumedTool.state.status,
    "running",
    "inline-command-live-runtime-tool-active-resume: resumed runtime tool should stay running while active execution is still live"
  );
  if (resumedTool.state.status !== "running") {
    throw new Error("inline-command-live-runtime-tool-active-resume: expected running tool state");
  }
  const runtimeState = resumedTool.state.metadata?.[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(runtimeState !== undefined, "inline-command-live-runtime-tool-active-resume: expected runtime state metadata");
  assert(typeof runtimeState === "object", "inline-command-live-runtime-tool-active-resume: runtime state metadata should be object");
  const runtimeValue = runtimeState as Record<string, unknown>;
  assertEqual(
    runtimeValue.resolution,
    "active_execution",
    "inline-command-live-runtime-tool-active-resume: continue should resolve through active_execution"
  );
  assertEqual(
    runtimeValue.backing,
    "active_execution",
    "inline-command-live-runtime-tool-active-resume: active execution should keep active_execution backing"
  );
  assertEqual(
    runtimeValue.status,
    "continuing",
    "inline-command-live-runtime-tool-active-resume: active execution should keep continuing runtime state"
  );
  const activeState = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID: pendingTool.callID
  });
  assert(activeState !== undefined, "inline-command-live-runtime-tool-active-resume: expected active runtime query");
  assertEqual(
    activeState?.stateKind,
    "active_execution",
    "inline-command-live-runtime-tool-active-resume: runtime query should remain active_execution immediately after continue"
  );

  const terminalRecord = await waitForAsync(
    async () => {
      const state = await service.getPendingRuntimeToolState({
        sessionID: session.id,
        callID: pendingTool.callID
      });
      return state?.stateKind === "runtime_record" && state.status === "completed" ? state : undefined;
    },
    "inline-command-live-runtime-tool-active-resume: expected terminal runtime record after active execution settles"
  );
  assertEqual(
    terminalRecord.stateKind,
    "runtime_record",
    "inline-command-live-runtime-tool-active-resume: active execution should eventually clear to runtime_record query"
  );
  if (terminalRecord.stateKind !== "runtime_record") {
    throw new Error("inline-command-live-runtime-tool-active-resume: expected runtime_record query result");
  }
  assertEqual(terminalRecord.status, "completed", "inline-command-live-runtime-tool-active-resume: terminal record should be completed");
  const finalized = await service.promptSession(session.id, {
    parts: []
  });
  assertEqual(
    finalized.info.finish,
    "stop",
    "inline-command-live-runtime-tool-active-resume: follow-up continue should finalize after runtime settles"
  );
  const finalizedTool = getToolParts(finalized)[0];
  assert(finalizedTool !== undefined, "inline-command-live-runtime-tool-active-resume: expected finalized runtime tool");
  assertEqual(
    finalizedTool.state.status,
    "completed",
    "inline-command-live-runtime-tool-active-resume: finalized runtime tool should surface terminal completion"
  );
  console.log("inline-command-live-runtime-tool-active-resume: ok");
}

async function runInlineCommandLiveRuntimeToolActiveConsumerPathScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });
  const session = await service.createSession({
    title: "Smoke inline command live runtime tool active consumer path"
  });

  const initial = await service.executeCommand(session.id, {
    command: "smoke-runtime-tool-live",
    arguments: "",
    parts: []
  });

  const pendingTool = getToolParts(initial)[0];
  assert(
    pendingTool !== undefined,
    "inline-command-live-runtime-tool-active-consumer-path: expected pending runtime tool"
  );
  await waitForAsync(
    async () => {
      const state = await service.getPendingRuntimeToolState({
        sessionID: session.id,
        callID: pendingTool.callID
      });
      return state?.kind === "tool" && state.stateKind === "active_execution" ? state : undefined;
    },
    "inline-command-live-runtime-tool-active-consumer-path: expected active execution handle before continue"
  );
  const terminalWriteback = scheduleGenericRuntimeTerminalWriteback({
    store,
    sessionID: session.id,
    tool: pendingTool,
    context: "inline-command-live-runtime-tool-active-consumer-path",
    delayMs: 25
  });

  const resumed = await waitForPromise(
    service.promptSession(session.id, {
      parts: []
    }),
    "inline-command-live-runtime-tool-active-consumer-path: continue should return before active execution settles",
    350
  );
  await terminalWriteback;

  assertEqual(
    resumed.info.finish,
    "tool-calls",
    "inline-command-live-runtime-tool-active-consumer-path: continue should preserve unfinished assistant with tool-calls"
  );
  const resumedTool = getToolParts(resumed)[0];
  assert(
    resumedTool !== undefined,
    "inline-command-live-runtime-tool-active-consumer-path: expected resumed runtime tool"
  );
  assertEqual(
    resumedTool.state.status,
    "running",
    "inline-command-live-runtime-tool-active-consumer-path: resumed runtime tool should stay running when active execution is available"
  );
  if (resumedTool.state.status !== "running") {
    throw new Error("inline-command-live-runtime-tool-active-consumer-path: expected running tool state");
  }
  const runtimeState = resumedTool.state.metadata?.[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(
    runtimeState !== undefined,
    "inline-command-live-runtime-tool-active-consumer-path: expected runtime state metadata"
  );
  assert(
    typeof runtimeState === "object",
    "inline-command-live-runtime-tool-active-consumer-path: runtime state metadata should be object"
  );
  const runtimeValue = runtimeState as Record<string, unknown>;
  assertEqual(
    runtimeValue.status,
    "continuing",
    "inline-command-live-runtime-tool-active-consumer-path: expected continuing runtime state status"
  );
  assertEqual(
    runtimeValue.backing,
    "active_execution",
    "inline-command-live-runtime-tool-active-consumer-path: expected active_execution backing"
  );
  assertEqual(
    runtimeValue.resolution,
    "active_execution",
    "inline-command-live-runtime-tool-active-consumer-path: expected active_execution resolution"
  );

  const activeAfterContinue = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID: pendingTool.callID
  });
  assertEqual(
    activeAfterContinue?.stateKind,
    "active_execution",
    "inline-command-live-runtime-tool-active-consumer-path: runtime query should still expose active execution immediately after continue"
  );
  const terminalRecord = await waitForAsync(
    async () => {
      const state = await service.getPendingRuntimeToolState({
        sessionID: session.id,
        callID: pendingTool.callID
      });
      return state?.stateKind === "runtime_record" && state.status === "completed" ? state : undefined;
    },
    "inline-command-live-runtime-tool-active-consumer-path: expected terminal runtime record after active execution settles"
  );
  assertEqual(
    terminalRecord.stateKind,
    "runtime_record",
    "inline-command-live-runtime-tool-active-consumer-path: terminal runtime query should resolve to runtime_record"
  );
  assertEqual(
    terminalRecord.status,
    "completed",
    "inline-command-live-runtime-tool-active-consumer-path: terminal runtime query should resolve to completed"
  );
  const finalized = await service.promptSession(session.id, {
    parts: []
  });
  assertEqual(
    finalized.info.finish,
    "stop",
    "inline-command-live-runtime-tool-active-consumer-path: empty follow-up continue should close session after terminal completion"
  );
  const finalizedTool = getToolParts(finalized)[0];
  assert(finalizedTool !== undefined, "inline-command-live-runtime-tool-active-consumer-path: expected finalized runtime tool");
  assertEqual(
    finalizedTool.state.status,
    "completed",
    "inline-command-live-runtime-tool-active-consumer-path: finalized runtime tool should be completed"
  );
  console.log("inline-command-live-runtime-tool-active-consumer-path: ok");
}

async function runInlineCommandLiveRuntimeToolRouteScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const session = await service.createSession({
    title: "Smoke inline command live runtime tool route"
  });

  const initial = await service.executeCommand(session.id, {
    command: "smoke-runtime-tool-live",
    arguments: "",
    parts: []
  });
  const pendingTool = getToolParts(initial)[0];
  assert(pendingTool !== undefined, "inline-command-live-runtime-tool-route: expected pending runtime tool");

  const activeResult = await waitForAsync(
    async () => {
      const result = await routes.RuntimeToolState.execute({
        params: {
          sessionID: session.id,
          callID: pendingTool.callID
        }
      });
      return result.body?.kind === "tool" && result.body.stateKind === "active_execution" ? result : undefined;
    },
    "inline-command-live-runtime-tool-route: expected active route response"
  );
  assertEqual(activeResult.body?.stateKind, "active_execution", "inline-command-live-runtime-tool-route: route should expose active execution state");
  if (!activeResult.body || activeResult.body.kind !== "tool" || activeResult.body.stateKind !== "active_execution") {
    throw new Error("inline-command-live-runtime-tool-route: expected active_execution route body");
  }
  assertEqual(
    activeResult.body.view.stateKind,
    "active_execution",
    "inline-command-live-runtime-tool-route: normalized view should report active_execution"
  );
  assertEqual(
    activeResult.body.view.progress?.latestEvent?.text,
    `running:${pendingTool.callID}`,
    "inline-command-live-runtime-tool-route: normalized view should expose latest progress event"
  );
  assertEqual(
    activeResult.body.view.events.at(-1)?.stage,
    "running",
    "inline-command-live-runtime-tool-route: normalized view should expose runtime event stage"
  );
  assert(
    activeResult.body.updates.at(-1)?.text === `running:${pendingTool.callID}`,
    "inline-command-live-runtime-tool-route: route should expose progress events"
  );
  await scheduleGenericRuntimeTerminalWriteback({
    store,
    sessionID: session.id,
    tool: pendingTool,
    context: "inline-command-live-runtime-tool-route"
  });

  const terminalResult = await waitForAsync(
    async () => {
      const result = await routes.RuntimeToolState.execute({
        params: {
          sessionID: session.id,
          callID: pendingTool.callID
        }
      });
      return result.body && result.body.stateKind === "runtime_record" && result.body.status === "completed" ? result : undefined;
    },
    "inline-command-live-runtime-tool-route: expected terminal route response"
  );
  assertEqual(terminalResult.body?.stateKind, "runtime_record", "inline-command-live-runtime-tool-route: route should expose terminal runtime record");
  if (!terminalResult.body || terminalResult.body.stateKind !== "runtime_record") {
    throw new Error("inline-command-live-runtime-tool-route: expected runtime_record route body");
  }
  assertEqual(
    terminalResult.body.view.stateKind,
    "runtime_record",
    "inline-command-live-runtime-tool-route: normalized view should report runtime_record"
  );
  assertEqual(
    terminalResult.body.view.terminal,
    true,
    "inline-command-live-runtime-tool-route: normalized view should mark terminal state"
  );
  assertEqual(
    terminalResult.body.view.progress?.latestEvent?.category,
    "log",
    "inline-command-live-runtime-tool-route: normalized view should expose terminal runtime completion log event"
  );
  assertEqual(terminalResult.body.status, "completed", "inline-command-live-runtime-tool-route: terminal route state should be completed");
  console.log("inline-command-live-runtime-tool-route: ok");
}

async function runInlineCommandLiveRuntimeToolHonoRouteScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke inline command live runtime tool hono route"
  });

  const initial = await service.executeCommand(session.id, {
    command: "smoke-runtime-tool-live",
    arguments: "",
    parts: []
  });
  const pendingTool = getToolParts(initial)[0];
  assert(pendingTool !== undefined, "inline-command-live-runtime-tool-hono-route: expected pending runtime tool");

  const activeBody = await waitForAsync(
    async () => {
      const response = await app.request(
        `http://localhost/session/${session.id}/runtime/tool/${pendingTool.callID}`
      );
      const body = await response.json();
      return body?.kind === "tool" && body.stateKind === "active_execution" ? body : undefined;
    },
    "inline-command-live-runtime-tool-hono-route: expected active_execution JSON response"
  );
  assertEqual(activeBody.stateKind, "active_execution", "inline-command-live-runtime-tool-hono-route: active route body mismatch");
  if (activeBody.kind !== "tool" || activeBody.stateKind !== "active_execution") {
    throw new Error("inline-command-live-runtime-tool-hono-route: expected active tool route body");
  }
  assert(
    activeBody.view.events.at(-1)?.text === `running:${pendingTool.callID}`,
    "inline-command-live-runtime-tool-hono-route: active route should expose normalized runtime events"
  );
  await scheduleGenericRuntimeTerminalWriteback({
    store,
    sessionID: session.id,
    tool: pendingTool,
    context: "inline-command-live-runtime-tool-hono-route"
  });

  const terminalBody = await waitForAsync(
    async () => {
      const response = await app.request(
        `http://localhost/session/${session.id}/runtime/tool/${pendingTool.callID}`
      );
      const body = await response.json();
      return body?.stateKind === "runtime_record" && body.status === "completed" ? body : undefined;
    },
    "inline-command-live-runtime-tool-hono-route: expected terminal JSON response"
  );
  assertEqual(terminalBody.stateKind, "runtime_record", "inline-command-live-runtime-tool-hono-route: terminal route body mismatch");
  assertEqual(terminalBody.status, "completed", "inline-command-live-runtime-tool-hono-route: terminal route status mismatch");
  assertEqual(
    terminalBody.view.progress?.latestEvent?.category,
    "log",
    "inline-command-live-runtime-tool-hono-route: terminal route should expose normalized terminal completion event"
  );
  console.log("inline-command-live-runtime-tool-hono-route: ok");
}

async function runGenericRuntimeActiveEventIDStabilityScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const scenario = createScenario(
    "generic-runtime-active-event-id-stability",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"active-event-id\"}",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local mcp runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "pending_record"
        }
      }
    ],
    {
      pendingToolRuntimeResumeStore: store
    }
  );
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(scenario.service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(scenario.service)
  });
  const assistant = expectAssistant(
    await scenario.service.getMessage({
      sessionID: scenario.session.id,
      messageID: scenario.assistantMessageID
    }),
    "generic-runtime-active-event-id-stability"
  );
  const tool = getToolParts(assistant)[0];
  assert(tool !== undefined, "generic-runtime-active-event-id-stability: expected pending runtime tool");
  const startedAt = Date.now() - 100;
  const activeExecution = createSessionLocalPendingToolRuntimeActiveExecution({
    sessionID: scenario.session.id,
    tool,
    startedAt,
    wait: async () =>
      createSessionLocalPendingToolRuntimeResumeRecord({
        sessionID: scenario.session.id,
        tool,
        status: "error",
        startedAt,
        completedAt: Date.now(),
        error: "not-used"
      })
  });
  store.setActive(activeExecution);

  for (let index = 1; index <= 9; index += 1) {
    activeExecution.updateProgress({
      output: `event-${index}`,
      stage: "running",
      event: {
        type: "log",
        text: `event-${index}`
      }
    });
  }

  const firstState = await scenario.service.getPendingRuntimeToolState({
    sessionID: scenario.session.id,
    callID: tool.callID
  });
  assert(firstState?.stateKind === "active_execution", "generic-runtime-active-event-id-stability: expected first active query");
  if (!firstState || firstState.stateKind !== "active_execution") {
    throw new Error("generic-runtime-active-event-id-stability: expected first active_execution state");
  }
  const firstEvents = firstState.view.events.filter((event) => event.category === "log");
  assertEqual(firstEvents.length, 8, "generic-runtime-active-event-id-stability: first poll should retain the last eight log events");
  assertEqual(firstEvents[0]?.text, "event-2", "generic-runtime-active-event-id-stability: first poll should drop the oldest log event after rollover");
  const firstIdentityByText = new Map(
    firstEvents.map((event) => [event.text, { id: event.id, sequence: event.sequence }])
  );

  activeExecution.updateProgress({
    output: "event-10",
    stage: "running",
    event: {
      type: "log",
      text: "event-10"
    }
  });

  const secondState = await scenario.service.getPendingRuntimeToolState({
    sessionID: scenario.session.id,
    callID: tool.callID
  });
  assert(secondState?.stateKind === "active_execution", "generic-runtime-active-event-id-stability: expected second active query");
  if (!secondState || secondState.stateKind !== "active_execution") {
    throw new Error("generic-runtime-active-event-id-stability: expected second active_execution state");
  }
  const secondEvents = secondState.view.events.filter((event) => event.category === "log");
  assertEqual(secondEvents.length, 8, "generic-runtime-active-event-id-stability: second poll should retain the last eight log events");
  assertEqual(secondEvents[0]?.text, "event-3", "generic-runtime-active-event-id-stability: second poll should advance the retained window");
  for (const text of ["event-3", "event-4", "event-5", "event-6", "event-7", "event-8", "event-9"]) {
    const previous = firstIdentityByText.get(text);
    const current = secondEvents.find((event) => event.text === text);
    assert(previous !== undefined && current !== undefined, `generic-runtime-active-event-id-stability: expected overlapping event ${text}`);
    assertEqual(current.id, previous.id, `generic-runtime-active-event-id-stability: event id should stay stable for ${text}`);
    assertEqual(current.sequence, previous.sequence, `generic-runtime-active-event-id-stability: event sequence should stay stable for ${text}`);
  }
  assertEqual(
    secondEvents.at(-1)?.id,
    `active_execution:${tool.callID}:10`,
    "generic-runtime-active-event-id-stability: newest event id should encode the stable active sequence"
  );
  for (let index = 1; index < secondEvents.length; index += 1) {
    assert(
      secondEvents[index]!.sequence > secondEvents[index - 1]!.sequence,
      "generic-runtime-active-event-id-stability: active event sequences should stay monotonic"
    );
  }

  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: scenario.session.id,
      callID: tool.callID
    }
  });
  assert(routeResult.body?.stateKind === "active_execution", "generic-runtime-active-event-id-stability: expected active route body");
  if (!routeResult.body || routeResult.body.stateKind !== "active_execution") {
    throw new Error("generic-runtime-active-event-id-stability: expected active_execution route body");
  }
  assertEqual(
    routeResult.body.view.events.map((event) => event.id).join(","),
    secondState.view.events.map((event) => event.id).join(","),
    "generic-runtime-active-event-id-stability: route should preserve stable active event ids"
  );

  const honoResponse = await app.request(
    `http://localhost/session/${scenario.session.id}/runtime/tool/${tool.callID}`
  );
  const honoBody = await honoResponse.json();
  assert(honoBody?.stateKind === "active_execution", "generic-runtime-active-event-id-stability: expected active hono body");
  assertEqual(
    honoBody.view.events.map((event: { id: string }) => event.id).join(","),
    secondState.view.events.map((event) => event.id).join(","),
    "generic-runtime-active-event-id-stability: hono should preserve stable active event ids"
  );
  store.deleteActive(tool.callID);
  console.log("generic-runtime-active-event-id-stability: ok");
}

async function runInlineShellSummaryScenario() {
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY
  });
  const session = await service.createSession({
    title: "Smoke inline shell summary"
  });

  const assistant = await service.runShell(session.id, {
    agent: DEFAULT_AGENT,
    command: "printf inline-shell-summary-smoke"
  });
  const stored = expectAssistant(
    await service.getMessage({
      sessionID: session.id,
      messageID: assistant.id
    }),
    "inline-shell-summary"
  );
  const reasoning = getLatestReasoningText(stored);
  assert(
    reasoning.includes(`Prepared inline shell turn for agent "${DEFAULT_AGENT}".`) &&
      reasoning.includes(`Directory: ${session.directory}`) &&
      reasoning.includes("Command: printf inline-shell-summary-smoke"),
    "inline-shell-summary: reasoning should expose normalized shell reasoning text"
  );
  const finalText = getLatestText(stored);
  assert(
    finalText.includes("Inline session.shell completed.") &&
      finalText.includes("Command: printf inline-shell-summary-smoke") &&
      finalText.includes(`Directory: ${session.directory}`),
    "inline-shell-summary: final text should expose normalized shell summary"
  );
  console.log("inline-shell-summary: ok");
}

async function runInlinePromptReasoningScenario() {
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY
  });
  const session = await service.createSession({
    title: "Smoke inline prompt reasoning"
  });

  const assistant = await service.promptSession(session.id, {
    system: "Prompt reasoning system",
    format: {
      type: "text"
    },
    tools: {
      read: true,
      bash: true
    },
    parts: [
      {
        type: "text",
        text: "Prompt reasoning smoke text"
      },
      {
        type: "file",
        mime: "text/plain",
        filename: "prompt-smoke.txt",
        url: "https://example.test/prompt-smoke.txt"
      },
      {
        type: "agent",
        name: DEFAULT_AGENT
      },
      {
        type: "subtask",
        prompt: "Inspect prompt reasoning smoke subtask.",
        description: "Prompt reasoning subtask",
        agent: DEFAULT_AGENT
      }
    ]
  });

  const reasoning = getLatestReasoningText(assistant);
  assert(
    reasoning.includes(`Prepared inline prompt turn for agent "${DEFAULT_AGENT}".`) &&
      reasoning.includes("Prompt parts: text=1, file=1, agent=1, subtask=1") &&
      reasoning.includes("System prompt attached (23 chars).") &&
      reasoning.includes("Output format requested: text.") &&
      reasoning.includes("Inline subtask tool execution processed 1 task item(s) inside the main repo runtime.") &&
      reasoning.includes(`Directory: ${session.directory}`) &&
      reasoning.includes("Parts: text:Prompt reasoning smoke text, file:prompt-smoke.txt, agent:engram-platform, subtask:engram-platform") &&
      reasoning.includes("Tools: read, bash"),
    "inline-prompt-reasoning: execute-time reasoning should expose normalized prompt notes"
  );
  const finalText = getLatestText(assistant);
  assert(
    finalText.includes("Prompt parts: text=1, file=1, agent=1, subtask=1") &&
      finalText.includes(`Directory: ${session.directory}`) &&
      finalText.includes("Tools: read, bash"),
    "inline-prompt-reasoning: final text should preserve normalized prompt notes"
  );
  console.log("inline-prompt-reasoning: ok");
}

async function runInlinePromptPendingRuntimeToolScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });
  const session = await service.createSession({
    title: "Smoke inline prompt pending runtime tool"
  });

  const initial = await service.promptSession(session.id, {
    parts: [
      {
        type: "text",
        text: "{\"resume\":true,\"route\":\"inline-prompt\"}",
        metadata: {
          inline_pending_runtime_tool: {
            tool: "mcp"
          }
        }
      }
    ]
  });

  assertEqual(initial.info.finish, "tool-calls", "inline-prompt-pending-runtime-tool: assistant should await tool continuation");
  assertEqual(
    getLatestStepFinish(initial).reason,
    "tool-calls",
    "inline-prompt-pending-runtime-tool: step-finish should report tool-calls"
  );
  const initialTool = getToolParts(initial)[0];
  assert(initialTool !== undefined, "inline-prompt-pending-runtime-tool: expected pending runtime tool");
  assertEqual(initialTool.tool, "mcp", "inline-prompt-pending-runtime-tool: expected pending mcp tool");
  assertEqual(initialTool.state.status, "pending", "inline-prompt-pending-runtime-tool: initial runtime tool should be pending");
  const pendingRecord = store.get(initialTool.callID);
  assert(pendingRecord !== undefined, "inline-prompt-pending-runtime-tool: pending tool should hydrate runtime store");
  assertEqual(pendingRecord.status, "pending", "inline-prompt-pending-runtime-tool: initial runtime record should be pending");

  const resumed = await service.promptSession(session.id, {
    parts: []
  });

  assertEqual(resumed.info.finish, "stop", "inline-prompt-pending-runtime-tool: resumed assistant should stop");
  const resumedTool = getToolParts(resumed)[0];
  assert(resumedTool !== undefined, "inline-prompt-pending-runtime-tool: expected resumed runtime tool");
  assertEqual(resumedTool.state.status, "error", "inline-prompt-pending-runtime-tool: resumed runtime tool should error");
  if (resumedTool.state.status !== "error") {
    throw new Error("inline-prompt-pending-runtime-tool: expected errored tool state after continue");
  }
  assert(
    resumedTool.state.error.includes("still running in the session-local mcp runtime store"),
    "inline-prompt-pending-runtime-tool: resumed runtime tool should enter generic running_record path"
  );
  const runtimeState = resumedTool.state.metadata?.[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(runtimeState !== undefined, "inline-prompt-pending-runtime-tool: expected runtime state metadata after continue");
  assert(typeof runtimeState === "object", "inline-prompt-pending-runtime-tool: runtime state metadata should be object");
  assertEqual(
    (runtimeState as Record<string, unknown>).resolution,
    "running_record",
    "inline-prompt-pending-runtime-tool: runtime resolution should be running_record"
  );
  const runningRecord = store.get(initialTool.callID);
  assert(runningRecord !== undefined, "inline-prompt-pending-runtime-tool: runtime store should keep running record");
  assertEqual(runningRecord.status, "running", "inline-prompt-pending-runtime-tool: runtime store should advance to running");
  console.log("inline-prompt-pending-runtime-tool: ok");
}

async function runNormalizedContinuationSummaryScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const genericStore = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: genericStore,
    pendingShellRuntimeResumeStore: store
  });
  const session = createSessionInfo("normalized-continuation-summary");
  const subtask = createSubtaskSeed({
    sessionID: session.id,
    messageID: MessageID.ascending(),
    prompt: "Inspect normalized continuation summary.",
    description: "Normalized continuation subtask",
    agent: DEFAULT_AGENT
  });
  const taskCallID = `call_${PartID.ascending()}`;
  const shellCallID = `call_${PartID.ascending()}`;
  const mcpCallID = `call_${PartID.ascending()}`;
  const grepCallID = `call_${PartID.ascending()}`;
  const editCallID = `call_${PartID.ascending()}`;

  const seeded = createSeededMixedResumeService({
    name: "normalized-continuation-summary",
    session,
    userParts: [subtask],
    assistantParts: [
      createPendingTaskToolPart({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: taskCallID,
        subtask
      }),
      createPendingLocalShellToolPart({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        command: "printf normalized-shell",
        strategy: "runtime_resume",
        callID: shellCallID,
        metadata: {
          cwd: DEFAULT_DIRECTORY,
          seed: "bash"
        }
      }),
      createPendingToolPartFromBuilder({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: mcpCallID,
        tool: "mcp",
        input: {
          command: "{\"resume\":true}"
        },
        raw: "{\"resume\":true}",
        strategy: "runtime_resume",
        metadata: {
          seed: "mcp"
        }
      }),
      createPendingToolPartFromBuilder({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: grepCallID,
        tool: "grep",
        input: {
          command: "grep -n TODO README.md"
        },
        raw: "grep -n TODO README.md",
        strategy: "synthetic_complete",
        metadata: {
          seed: "grep"
        }
      }),
      createPendingToolPartFromBuilder({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: editCallID,
        tool: "edit",
        input: {
          command: "edit README.md"
        },
        raw: "edit README.md",
        strategy: "synthetic_error",
        metadata: {
          seed: "edit"
        }
      })
    ],
    executionController: controller,
    pendingToolRuntimeResumeStore: genericStore
  });
  storeTerminalShellRuntimeRecord(store, session.id, shellCallID, "printf normalized-shell", "normalized-shell");

  const resumed = await seeded.service.promptSession(seeded.session.id, {
    parts: []
  });

  assertEqual(resumed.info.finish, "stop", "normalized-continuation-summary: assistant finish should be stop");
  assertToolOrder(
    resumed,
    [taskCallID, shellCallID, mcpCallID, grepCallID, editCallID],
    "normalized-continuation-summary"
  );

  const tools = getToolParts(resumed);
  assertEqual(tools.length, 5, "normalized-continuation-summary: expected five resumed tools");
  assert(tools[0]?.state.status === "completed", "normalized-continuation-summary: subtask should complete");
  assert(tools[1]?.state.status === "completed", "normalized-continuation-summary: shell should complete");
  assert(tools[2]?.state.status === "error", "normalized-continuation-summary: runtime-resume mcp should error");
  assert(tools[3]?.state.status === "completed", "normalized-continuation-summary: grep should complete");
  assert(tools[4]?.state.status === "error", "normalized-continuation-summary: synthetic-error edit should error");

  const finalText = getLatestText(resumed);
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "subtask",
      label: subtask.description,
      outcome: "completed",
      detail: "Completed inside the resumed inline loop."
    },
    "normalized-continuation-summary"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "shell",
      label: "printf normalized-shell",
      resolution: "terminal_record",
      outcome: "completed",
      backing: "terminal_record",
      detail: "Resolved from the session-local shell runtime store."
    },
    "normalized-continuation-summary"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "tool",
      label: "mcp",
      resolution: "running_record",
      outcome: "error",
      backing: "runtime_record",
      handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
      detail: 'The session-local mcp runtime store still reports status "running", but could not be safely resumed.'
    },
    "normalized-continuation-summary"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "tool",
      label: "grep",
      outcome: "completed",
      detail: "Completed inside the resumed inline loop."
    },
    "normalized-continuation-summary"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "tool",
      label: "edit",
      outcome: "error",
      detail: "Marked for synthetic error completion during resume."
    },
    "normalized-continuation-summary"
  );
  console.log("normalized-continuation-summary: ok");
}

async function runLongMixedContinueOrderScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const shellCallIDOne = `call_${PartID.ascending()}`;
  const shellCallIDTwo = `call_${PartID.ascending()}`;
  const mcpCallID = `call_${PartID.ascending()}`;
  storeTerminalShellRuntimeRecord(store, SessionID.descending(), shellCallIDOne, "printf long-shell-one", "long-shell-one");
  storeTerminalShellRuntimeRecord(store, SessionID.descending(), shellCallIDTwo, "printf long-shell-two", "long-shell-two");
  const runtimeResumeResolver = createPendingToolRuntimeResumeResolver({
    entries: [
      {
        name: "mcp-runtime",
        tool: "mcp",
        handler: createStaticRuntimeResumeHandler(
          'Runtime handler resumed "mcp" in long mixed continue order.',
          "Long mixed runtime resume output."
        )
      }
    ]
  });
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: store,
    runtimeResumeResolver
  });
  const session = createSessionInfo("long-mixed-continue-order");
  const subtaskOne = createSubtaskSeed({
    sessionID: session.id,
    messageID: MessageID.ascending(),
    prompt: "Inspect long mixed continue one.",
    description: "Long mixed subtask one",
    agent: DEFAULT_AGENT
  });
  const subtaskTwo = createSubtaskSeed({
    sessionID: session.id,
    messageID: MessageID.ascending(),
    prompt: "Inspect long mixed continue two.",
    description: "Long mixed subtask two",
    agent: DEFAULT_AGENT
  });
  const taskCallIDOne = `call_${PartID.ascending()}`;
  const taskCallIDTwo = `call_${PartID.ascending()}`;
  const grepCallID = `call_${PartID.ascending()}`;

  const seeded = createSeededMixedResumeService({
    name: "long-mixed-continue-order",
    session,
    userParts: [subtaskOne, subtaskTwo],
    assistantParts: [
      createPendingTaskToolPart({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: taskCallIDOne,
        subtask: subtaskOne
      }),
      createPendingTaskToolPart({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: taskCallIDTwo,
        subtask: subtaskTwo
      }),
      createPendingLocalShellToolPart({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        command: "printf long-shell-one",
        strategy: "runtime_resume",
        callID: shellCallIDOne,
        metadata: {
          cwd: DEFAULT_DIRECTORY,
          seed: "bash"
        }
      }),
      createPendingToolPartFromBuilder({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: grepCallID,
        tool: "grep",
        input: {
          command: "grep -n TODO README.md"
        },
        raw: "grep -n TODO README.md",
        strategy: "synthetic_complete",
        metadata: {
          seed: "grep"
        }
      }),
      createPendingLocalShellToolPart({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        command: "printf long-shell-two",
        strategy: "runtime_resume",
        callID: shellCallIDTwo,
        metadata: {
          cwd: DEFAULT_DIRECTORY,
          seed: "bash"
        }
      }),
      createPendingToolPartFromBuilder({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: mcpCallID,
        tool: "mcp",
        input: {
          command: "{\"resume\":true}"
        },
        raw: "{\"resume\":true}",
        strategy: "runtime_resume",
        metadata: {
          seed: "mcp"
        }
      })
    ],
    executionController: controller
  });
  storeTerminalShellRuntimeRecord(store, session.id, shellCallIDOne, "printf long-shell-one", "long-shell-one");
  storeTerminalShellRuntimeRecord(store, session.id, shellCallIDTwo, "printf long-shell-two", "long-shell-two");

  const resumed = await seeded.service.promptSession(seeded.session.id, {
    parts: []
  });

  assertEqual(resumed.info.finish, "stop", "long-mixed-continue-order: assistant finish should be stop");
  assertEqual(getLatestStepFinish(resumed).reason, "stop", "long-mixed-continue-order: step-finish should be stop");
  assertToolOrder(
    resumed,
    [taskCallIDOne, taskCallIDTwo, shellCallIDOne, grepCallID, shellCallIDTwo, mcpCallID],
    "long-mixed-continue-order"
  );

  const reasoning = getLatestReasoningText(resumed);
  assert(
    reasoning.includes("Pending subtasks queued: 2.") &&
      reasoning.includes("Pending shell tools queued: 2.") &&
      reasoning.includes("Pending non-task tools queued: 2."),
    "long-mixed-continue-order: reasoning should expose mixed queue counts"
  );
  assert(
    reasoning.includes("Pending kinds: subtasks=2;") &&
      reasoning.includes("shells=") &&
      reasoning.includes(`bash[state_only]#${shellCallIDOne}`) &&
      reasoning.includes(`bash[state_only]#${shellCallIDTwo}`) &&
      reasoning.includes("tools=grep, mcp"),
    "long-mixed-continue-order: reasoning should expose both shell callIDs"
  );

  const tools = getToolParts(resumed);
  assertEqual(tools.length, 6, "long-mixed-continue-order: expected six resumed tools");
  const [firstSubtask, secondSubtask, firstShell, grepTool, secondShell, mcpTool] = tools;
  assert(firstSubtask?.state.status === "completed", "long-mixed-continue-order: first subtask should complete");
  assert(secondSubtask?.state.status === "completed", "long-mixed-continue-order: second subtask should complete");
  assert(firstShell?.state.status === "completed", "long-mixed-continue-order: first shell should complete");
  assert(grepTool?.state.status === "completed", "long-mixed-continue-order: grep should complete");
  assert(secondShell?.state.status === "completed", "long-mixed-continue-order: second shell should complete");
  assert(mcpTool?.state.status === "completed", "long-mixed-continue-order: mcp should complete");
  assert(firstShell?.state.status === "completed" && secondShell?.state.status === "completed", "long-mixed-continue-order: shell completed states expected");
  assertEqual(firstShell.state.output, "long-shell-one", "long-mixed-continue-order: first shell output mismatch");
  assertEqual(secondShell.state.output, "long-shell-two", "long-mixed-continue-order: second shell output mismatch");
  assertEqual(mcpTool?.state.output, "Long mixed runtime resume output.", "long-mixed-continue-order: mcp output mismatch");

  const firstShellState = firstShell.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  const secondShellState = secondShell.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(firstShellState !== undefined && secondShellState !== undefined, "long-mixed-continue-order: expected shell runtime states");
  assert(typeof firstShellState === "object" && typeof secondShellState === "object", "long-mixed-continue-order: shell runtime states should be objects");
  assertEqual((firstShellState as Record<string, unknown>).resolution, "terminal_record", "long-mixed-continue-order: first shell resolution mismatch");
  assertEqual((secondShellState as Record<string, unknown>).resolution, "terminal_record", "long-mixed-continue-order: second shell resolution mismatch");

  const finalText = getLatestText(resumed);
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "shell",
      label: "printf long-shell-one",
      resolution: "terminal_record",
      outcome: "completed",
      backing: "terminal_record",
      detail: "Resolved from the session-local shell runtime store."
    },
    "long-mixed-continue-order"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "shell",
      label: "printf long-shell-two",
      resolution: "terminal_record",
      outcome: "completed",
      backing: "terminal_record",
      detail: "Resolved from the session-local shell runtime store."
    },
    "long-mixed-continue-order"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "tool",
      label: "mcp",
      resolution: "terminal_record",
      outcome: "completed",
      backing: "terminal_record",
      handler: "mcp-runtime",
      detail: 'Runtime handler resumed "mcp" in long mixed continue order.'
    },
    "long-mixed-continue-order"
  );
  const statuses = await seeded.service.getSessionStatus();
  assertEqual(statuses[seeded.session.id]?.type, "idle", "long-mixed-continue-order: session should return idle");
  console.log("long-mixed-continue-order: ok");
}

async function runLongMixedAbortOrderScenario() {
  const controller = createInlineSessionExecutionController();
  const session = createSessionInfo("long-mixed-abort-order");
  const subtaskOne = createSubtaskSeed({
    sessionID: session.id,
    messageID: MessageID.ascending(),
    prompt: "Inspect long mixed abort one.",
    description: "Long abort subtask one",
    agent: DEFAULT_AGENT
  });
  const subtaskTwo = createSubtaskSeed({
    sessionID: session.id,
    messageID: MessageID.ascending(),
    prompt: "Inspect long mixed abort two.",
    description: "Long abort subtask two",
    agent: DEFAULT_AGENT
  });
  const taskCallIDOne = `call_${PartID.ascending()}`;
  const taskCallIDTwo = `call_${PartID.ascending()}`;
  const shellCallIDOne = `call_${PartID.ascending()}`;
  const grepCallID = `call_${PartID.ascending()}`;
  const shellCallIDTwo = `call_${PartID.ascending()}`;
  const mcpCallID = `call_${PartID.ascending()}`;

  const seeded = createSeededMixedResumeService({
    name: "long-mixed-abort-order",
    session,
    userParts: [subtaskOne, subtaskTwo],
    assistantParts: [
      createPendingTaskToolPart({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: taskCallIDOne,
        subtask: subtaskOne
      }),
      createPendingTaskToolPart({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: taskCallIDTwo,
        subtask: subtaskTwo
      }),
      createPendingLocalShellToolPart({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        command: "printf long-abort-shell-one",
        strategy: "runtime_resume",
        callID: shellCallIDOne,
        metadata: {
          cwd: DEFAULT_DIRECTORY,
          seed: "bash"
        }
      }),
      createPendingToolPartFromBuilder({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: grepCallID,
        tool: "grep",
        input: {
          command: "grep -n FIXME README.md"
        },
        raw: "grep -n FIXME README.md",
        strategy: "synthetic_complete",
        metadata: {
          seed: "grep"
        }
      }),
      createPendingLocalShellToolPart({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        command: "printf long-abort-shell-two",
        strategy: "runtime_resume",
        callID: shellCallIDTwo,
        metadata: {
          cwd: DEFAULT_DIRECTORY,
          seed: "bash"
        }
      }),
      createPendingToolPartFromBuilder({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: mcpCallID,
        tool: "mcp",
        input: {
          command: "{\"resume\":true,\"kind\":\"long-abort\"}"
        },
        raw: "{\"resume\":true,\"kind\":\"long-abort\"}",
        strategy: "runtime_resume",
        metadata: {
          seed: "mcp"
        }
      })
    ],
    executionController: controller
  });

  await seeded.service.promptSessionAsync(seeded.session.id, {
    parts: []
  });

  await waitForAsync(async () => {
    const message = expectAssistant(
      await seeded.service.getMessage({
        sessionID: seeded.session.id,
        messageID: seeded.assistantMessageID
      }),
      "long-mixed-abort-order"
    );
    const tools = getToolParts(message);
    if (tools.length !== 6) {
      return undefined;
    }

    const [firstSubtask, secondSubtask, firstShell, grepTool, secondShell, mcpTool] = tools;
    if (
      firstSubtask?.state.status === "running" &&
      secondSubtask?.state.status === "pending" &&
      firstShell?.state.status === "pending" &&
      grepTool?.state.status === "pending" &&
      secondShell?.state.status === "pending" &&
      mcpTool?.state.status === "pending"
    ) {
      return message;
    }

    return undefined;
  }, "long-mixed-abort-order: expected long mixed queue with first subtask running before abort");

  const aborted = await seeded.service.abortSession(seeded.session.id);
  assertEqual(aborted, true, "long-mixed-abort-order: abort should report true");

  const finalMessage = expectAssistant(
    await waitForAsync(async () => {
      const message = expectAssistant(
        await seeded.service.getMessage({
          sessionID: seeded.session.id,
          messageID: seeded.assistantMessageID
        }),
        "long-mixed-abort-order"
      );
      return message.info.finish === "abort" ? message : undefined;
    }, "long-mixed-abort-order: expected aborted assistant message"),
    "long-mixed-abort-order"
  );

  assertToolOrder(
    finalMessage,
    [taskCallIDOne, taskCallIDTwo, shellCallIDOne, grepCallID, shellCallIDTwo, mcpCallID],
    "long-mixed-abort-order"
  );
  const tools = getToolParts(finalMessage);
  assertEqual(tools.length, 6, "long-mixed-abort-order: expected six final tools");
  const [firstSubtask, secondSubtask, firstShell, grepTool, secondShell, mcpTool] = tools;
  assert(firstSubtask?.state.status === "error", "long-mixed-abort-order: first subtask should abort");
  assert(secondSubtask?.state.status === "error", "long-mixed-abort-order: second subtask should abort");
  assert(firstShell?.state.status === "error", "long-mixed-abort-order: first shell should abort");
  assert(grepTool?.state.status === "error", "long-mixed-abort-order: grep should abort");
  assert(secondShell?.state.status === "error", "long-mixed-abort-order: second shell should abort");
  assert(mcpTool?.state.status === "error", "long-mixed-abort-order: mcp should abort");

  const firstShellState = firstShell?.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  const secondShellState = secondShell?.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(firstShellState !== undefined && secondShellState !== undefined, "long-mixed-abort-order: expected shell runtime states");
  assert(typeof firstShellState === "object" && typeof secondShellState === "object", "long-mixed-abort-order: shell runtime states should be objects");
  assertEqual((firstShellState as Record<string, unknown>).status, "aborted", "long-mixed-abort-order: first shell should be marked aborted");
  assertEqual((secondShellState as Record<string, unknown>).status, "aborted", "long-mixed-abort-order: second shell should be marked aborted");

  const finalText = getLatestText(finalMessage);
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "subtask",
      label: subtaskOne.description,
      outcome: "error",
      detail: "Aborted during resume."
    },
    "long-mixed-abort-order"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "subtask",
      label: subtaskTwo.description,
      outcome: "error",
      detail: "Aborted before resume reached it."
    },
    "long-mixed-abort-order"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "shell",
      label: "printf long-abort-shell-one",
      resolution: "abort_remaining",
      outcome: "error",
      detail: "Aborted before resume reached it."
    },
    "long-mixed-abort-order"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "tool",
      label: "grep",
      outcome: "error",
      detail: "Aborted before resume reached it."
    },
    "long-mixed-abort-order"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "shell",
      label: "printf long-abort-shell-two",
      resolution: "abort_remaining",
      outcome: "error",
      detail: "Aborted before resume reached it."
    },
    "long-mixed-abort-order"
  );
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "tool",
      label: "mcp",
      outcome: "error",
      detail: "Aborted before resume reached it."
    },
    "long-mixed-abort-order"
  );
  assertEqual(finalMessage.info.finish, "abort", "long-mixed-abort-order: assistant finish should be abort");
  assertEqual(getLatestStepFinish(finalMessage).reason, "abort", "long-mixed-abort-order: step-finish should be abort");
  const statuses = await seeded.service.getSessionStatus();
  assertEqual(statuses[seeded.session.id]?.type, "idle", "long-mixed-abort-order: session should return idle");
  console.log("long-mixed-abort-order: ok");
}

async function runShellRuntimeSessionGuardScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: store
  });
  const session = createSessionInfo("shell-runtime-session-guard");
  const foreignSessionID = SessionID.descending();
  const callID = `call_${PartID.ascending()}`;
  const command = "printf shell-runtime-session-guard";

  store.set(
    createSessionLocalPendingShellRuntimeResumeRecord({
      sessionID: foreignSessionID,
      state: {
        scope: "session_local",
        kind: "shell",
        tool: "bash",
        callID,
        command,
        cwd: DEFAULT_DIRECTORY,
        handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
        source: "session_local_default",
        status: "completed",
        backing: "terminal_record"
      } satisfies PendingShellRuntimeResumeState,
      completedAt: Date.now(),
      output: "foreign"
    })
  );

  const seeded = createSeededShellResumeService({
    name: "shell-runtime-session-guard",
    session,
    callID,
    command,
    executionController: controller
  });
  const resumed = await seeded.service.promptSession(seeded.session.id, {
    parts: []
  });

  const finalTool = getToolParts(resumed)[0];
  assert(finalTool !== undefined, "shell-runtime-session-guard: expected resumed shell tool");
  assertEqual(finalTool.state.status, "error", "shell-runtime-session-guard: foreign session record should not match");
  assert(finalTool.state.status === "error", "shell-runtime-session-guard: error state expected");
  assert(
    finalTool.state.error.includes("No session-local shell runtime record exists"),
    "shell-runtime-session-guard: foreign session record should fall back to missing-record path"
  );
  const shellState = finalTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(shellState !== undefined, "shell-runtime-session-guard: expected shell-specific runtime state");
  assert(typeof shellState === "object", "shell-runtime-session-guard: shell-specific runtime state should be object");
  const shellValue = shellState as Record<string, unknown>;
  assertEqual(shellValue.resolution, "missing_record", "shell-runtime-session-guard: foreign record should not bypass session-local guard");
  const finalText = getLatestText(resumed);
  assertContinuationSummaryLine(
    finalText,
    {
      kind: "shell",
      label: command,
      resolution: "missing_record",
      outcome: "error",
      backing: "state_only",
      detail: "Matched the session-local shell runtime store, but no tracked shell execution record was found."
    },
    "shell-runtime-session-guard"
  );
  console.log("shell-runtime-session-guard: ok");
}

async function runShellRuntimeRunningRecordScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const tool = createPendingLocalShellToolPart({
    sessionID: SessionID.descending(),
    messageID: MessageID.ascending(),
    command: "printf shell-runtime-running-record",
    metadata: {
      cwd: DEFAULT_DIRECTORY
    }
  });
  const resumeState = resolvePendingShellRuntimeResumeState(tool);
  assert(resumeState !== undefined, "shell-runtime-running-record: expected shell resume state");
  store.set(
    createSessionLocalPendingShellRuntimeResumeRecord({
      sessionID: tool.sessionID,
      state: {
        ...resumeState,
        status: "running",
        backing: "runtime_record"
      },
      startedAt: Date.now() - 10
    })
  );
  const handler = createSessionLocalPendingShellRuntimeResumeHandler({
    store
  });

  const result = await handler.resume({
    item: {
      kind: "shell",
      tool,
      strategy: "runtime_resume",
      resumeState,
      command: resumeState.command
    },
    state: resumeState,
    startedAt: Date.now()
  });

  assertEqual(result.outcome, "error", "shell-runtime-running-record: running record should still error");
  assertEqual(
    result.summary,
    'The session-local shell runtime store still reports status "running", but could not be safely resumed.',
    "shell-runtime-running-record: running record summary should use normalized unresolved-running detail"
  );
  assertEqual(result.shellStateBacking, "runtime_record", "shell-runtime-running-record: running record should be explicit");
  assertEqual(result.runtimeResolution, "running_record", "shell-runtime-running-record: running record resolution mismatch");
  console.log("shell-runtime-running-record: ok");
}

async function runShellRuntimeResumeFromStoreScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: store
  });
  const scenario = createScenario(
    "shell-runtime-resume-from-store",
    [
      {
        tool: "bash",
        raw: "printf shell-runtime-resume-from-store",
        strategy: "runtime_resume",
        expected: {
          status: "completed"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
          source: "session_local_default",
          status: "completed"
        }
      }
    ],
    {
      executionController: controller
    }
  );
  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "shell-runtime-resume-from-store: expected seed callID");
  store.set(
    createSessionLocalPendingShellRuntimeResumeRecord({
      sessionID: scenario.session.id,
      state: {
        scope: "session_local",
        kind: "shell",
        tool: "bash",
        callID,
        command: "printf shell-runtime-resume-from-store",
        cwd: DEFAULT_DIRECTORY,
        handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
        source: "session_local_default",
        status: "completed",
        backing: "terminal_record"
      } satisfies PendingShellRuntimeResumeState,
      startedAt: Date.now() - 100,
      completedAt: Date.now(),
      output: "Store-backed shell runtime output."
    })
  );

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });
  const finalTool = getToolParts(resumed)[0];
  assert(finalTool !== undefined, "shell-runtime-resume-from-store: expected resumed shell tool");
  assertEqual(finalTool.state.status, "completed", "shell-runtime-resume-from-store: expected completed shell tool");
  assert(finalTool.state.status === "completed", "shell-runtime-resume-from-store: completed state expected");
  assertEqual(
    finalTool.state.output,
    "Store-backed shell runtime output.",
    "shell-runtime-resume-from-store: expected output from session-local runtime store"
  );
  const shellState = finalTool.state.metadata?.[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(shellState !== undefined, "shell-runtime-resume-from-store: expected shell-specific runtime state");
  assert(typeof shellState === "object", "shell-runtime-resume-from-store: shell-specific runtime state should be object");
  const shellValue = shellState as Record<string, unknown>;
  assertEqual(shellValue.status, "completed", "shell-runtime-resume-from-store: shell-specific state should be completed");
  assertEqual(shellValue.backing, "terminal_record", "shell-runtime-resume-from-store: terminal record backing expected");
  assertEqual(shellValue.resolution, "terminal_record", "shell-runtime-resume-from-store: terminal record resolution expected");
  console.log("shell-runtime-resume-from-store: ok");
}

function runShellRuntimeTerminalEvictionScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore({
    maxTerminalRecords: 1
  });
  const firstCallID = `call_${PartID.ascending()}`;
  const secondCallID = `call_${PartID.ascending()}`;

  store.set(
    createSessionLocalPendingShellRuntimeResumeRecord({
      sessionID: SessionID.descending(),
      state: {
        scope: "session_local",
        kind: "shell",
        tool: "bash",
        callID: firstCallID,
        command: "printf first-terminal",
        cwd: DEFAULT_DIRECTORY,
        handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
        source: "session_local_default",
        status: "completed",
        backing: "terminal_record"
      } satisfies PendingShellRuntimeResumeState,
      completedAt: Date.now() - 10,
      output: "first"
    })
  );
  store.set(
    createSessionLocalPendingShellRuntimeResumeRecord({
      sessionID: SessionID.descending(),
      state: {
        scope: "session_local",
        kind: "shell",
        tool: "bash",
        callID: secondCallID,
        command: "printf second-terminal",
        cwd: DEFAULT_DIRECTORY,
        handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
        source: "session_local_default",
        status: "completed",
        backing: "terminal_record"
      } satisfies PendingShellRuntimeResumeState,
      completedAt: Date.now(),
      output: "second"
    })
  );

  assertEqual(store.get(firstCallID), undefined, "shell-runtime-terminal-eviction: oldest terminal record should be evicted");
  assert(store.get(secondCallID) !== undefined, "shell-runtime-terminal-eviction: latest terminal record should remain");
  console.log("shell-runtime-terminal-eviction: ok");
}

async function runInjectedShellRuntimeResumeResolverScenario() {
  const scenario = createScenario(
    "injected-shell-runtime-resume-resolver",
    [
      {
        tool: "bash",
        raw: "printf injected-shell-runtime-resolver",
        strategy: "runtime_resume",
        expected: {
          status: "completed"
        },
        expectedRuntimeResume: {
          handler: "shell-custom",
          source: "metadata",
          status: "completed"
        },
        metadata: {
          [PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY]: "shell-custom"
        }
      }
    ],
    {
      executionController: createInlineSessionExecutionController({
        pendingShellRuntimeResumeResolver: createPendingShellRuntimeResumeResolver({
          entries: [
            {
              name: "shell-custom",
              handler: {
                async resume(input) {
                  return {
                    summary: `Shell runtime resolver resumed "${input.item.command ?? input.item.tool.tool}".`,
                    aborted: false,
                    outcome: "completed",
                    output: 'Shell runtime resolver output.\nResumed pending inline tool "bash" with strategy "runtime_resume".'
                  };
                }
              }
            }
          ]
        })
      })
    }
  );

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  assertResumedTools(resumed, scenario.seeds, "injected-shell-runtime-resume-resolver");
  const finalTool = getToolParts(resumed)[0];
  assert(finalTool !== undefined, "injected-shell-runtime-resume-resolver: expected final shell tool");
  assert(finalTool.state.status === "completed", "injected-shell-runtime-resume-resolver: shell tool should complete");
  assert(
    finalTool.state.output.includes("Shell runtime resolver output."),
    "injected-shell-runtime-resume-resolver: output should come from shell runtime resolver"
  );
  console.log("injected-shell-runtime-resume-resolver: ok");
}

async function runInjectedShellRuntimeResumeHandlerScenario() {
  const seenCommands: string[] = [];
  const seenStates: Array<Record<string, unknown>> = [];
  const scenario = createScenario(
    "injected-shell-runtime-resume-handler",
    [
      {
        tool: "bash",
        raw: "printf injected-shell-runtime-handler",
        strategy: "runtime_resume",
        expected: {
          status: "completed"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
          source: "session_local_default",
          status: "completed"
        }
      }
    ],
    {
      executionController: createInlineSessionExecutionController({
        pendingShellRuntimeResumeHandler: {
          async resume(input) {
            seenCommands.push(input.item.command ?? "");
            seenStates.push(input.state as unknown as Record<string, unknown>);
            return {
              summary: `Shell runtime handler resumed "${input.item.command ?? input.item.tool.tool}".`,
              aborted: false,
              outcome: "completed",
              output: 'Shell runtime resume output.\nResumed pending inline tool "bash" with strategy "runtime_resume".'
            };
          }
        }
      })
    }
  );

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  assertEqual(
    seenCommands.join(","),
    "printf injected-shell-runtime-handler",
    "injected-shell-runtime-resume-handler: shell runtime handler should receive bash command"
  );
  assertEqual(
    seenStates[0]?.command,
    "printf injected-shell-runtime-handler",
    "injected-shell-runtime-resume-handler: shell runtime handler should read command from shell-specific state"
  );
  assertEqual(
    seenStates[0]?.status,
    "running",
    "injected-shell-runtime-resume-handler: shell runtime handler should see running shell-specific state"
  );
  assertEqual(
    seenStates[0]?.cwd,
    DEFAULT_DIRECTORY,
    "injected-shell-runtime-resume-handler: shell runtime handler should receive cwd from shell-specific state"
  );
  assertResumedTools(resumed, scenario.seeds, "injected-shell-runtime-resume-handler");
  const finalTool = getToolParts(resumed)[0];
  assert(finalTool !== undefined, "injected-shell-runtime-resume-handler: expected final shell tool");
  assert(finalTool.state.status === "completed", "injected-shell-runtime-resume-handler: shell tool should complete");
  assert(
    finalTool.state.output.includes("Shell runtime resume output."),
    "injected-shell-runtime-resume-handler: output should come from shell runtime resume handler"
  );
  console.log("injected-shell-runtime-resume-handler: ok");
}

async function runShellAbortRuntimeResumeStateScenario() {
  const tool = createPendingLocalShellToolPart({
    sessionID: SessionID.descending(),
    messageID: MessageID.ascending(),
    command: "printf shell-abort-state",
    metadata: {
      cwd: DEFAULT_DIRECTORY
    }
  });
  const resumeState = resolvePendingShellRuntimeResumeState(tool);
  assert(resumeState !== undefined, "shell-abort-runtime-resume-state: expected initial shell resume state");

  const adapter = createPendingShellContinuationAdapter({
    delayMs: 0,
    pause: async () => undefined
  });
  const controller = new AbortController();
  controller.abort();
  const replacedParts: Array<Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">> = [];

  const result = await adapter.continue({
    item: {
      kind: "shell",
      tool,
      strategy: "runtime_resume",
      resumeState,
      command: resumeState.command
    },
    startedAt: Date.now(),
    signal: controller.signal,
    replaceToolPart: async (_callID, part) => {
      replacedParts.push(part);
    }
  });

  assertEqual(result.outcome, "error", "shell-abort-runtime-resume-state: abort should produce error outcome");
  assertEqual(result.aborted, true, "shell-abort-runtime-resume-state: abort should be reported");
  const finalPart = replacedParts.at(-1);
  assert(finalPart !== undefined, "shell-abort-runtime-resume-state: expected final shell tool part");
  assert(finalPart.state.status === "error", "shell-abort-runtime-resume-state: final shell tool should be error");
  const metadata = finalPart.state.metadata;
  assert(metadata !== undefined, "shell-abort-runtime-resume-state: expected final shell metadata");
  const finalShellState = metadata[PENDING_SHELL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(finalShellState !== undefined, "shell-abort-runtime-resume-state: expected final shell_runtime_resume_state");
  assert(typeof finalShellState === "object", "shell-abort-runtime-resume-state: shell_runtime_resume_state should be object");
  const finalShellValue = finalShellState as Record<string, unknown>;
  assertEqual(finalShellValue.status, "aborted", "shell-abort-runtime-resume-state: shell-specific state should be aborted");
  console.log("shell-abort-runtime-resume-state: ok");
}

async function runInjectedShellContinuationAdapterScenario() {
  const delegate = createPendingShellContinuationAdapter({
    pendingToolContinuationAdapter: createPendingToolContinuationAdapter({
      runtimeResumeResolver: createSessionLocalPendingToolRuntimeResumeResolver()
    })
  });
  const seenCommands: string[] = [];
  const scenario = createScenario(
    "injected-shell-continuation-adapter",
    [
      {
        tool: "bash",
        raw: "printf injected-shell-adapter",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "session-local shell"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
          source: "session_local_default",
          status: "error"
        }
      }
    ],
    {
      executionController: createInlineSessionExecutionController({
        pendingShellContinuationAdapter: {
          async continue(input) {
            seenCommands.push(input.item.command ?? "");
            return delegate.continue(input);
          }
        }
      })
    }
  );

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  assertEqual(
    seenCommands.join(","),
    "printf injected-shell-adapter",
    "injected-shell-continuation-adapter: custom shell continuation adapter should receive bash command"
  );
  assertResumedTools(resumed, scenario.seeds, "injected-shell-continuation-adapter");
  const reasoning = getLatestReasoningText(resumed);
  const shellCallID = scenario.initialCallOrder[0];
  assert(shellCallID !== undefined, "injected-shell-continuation-adapter: expected shell callID");
  assert(
    reasoning.includes("Pending shell tools queued: 1."),
    "injected-shell-continuation-adapter: shell reasoning should remain intact"
  );
  assert(
    reasoning.includes(`Pending shell runtime states: bash{callID=${shellCallID},status=pending,backing=state_only}.`),
    "injected-shell-continuation-adapter: shell runtime state summary should remain intact"
  );
  console.log("injected-shell-continuation-adapter: ok");
}

async function runShellRuntimeHydrationThroughServiceScenario() {
  const scenario = createScenario(
    "shell-runtime-hydration-through-service",
    [
      {
        tool: "bash",
        raw: "printf shell-hydration-through-service",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local shell runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "pending_record"
        }
      }
    ]
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "shell-runtime-hydration-through-service: expected seed callID");
  const pendingState = await scenario.service.getPendingRuntimeToolState({
    sessionID: scenario.session.id,
    callID
  });
  assert(pendingState !== undefined, "shell-runtime-hydration-through-service: expected hydrated shell runtime state");
  assertEqual(pendingState.kind, "shell", "shell-runtime-hydration-through-service: expected shell kind");
  if (!pendingState || pendingState.kind !== "shell" || pendingState.stateKind !== "runtime_record") {
    throw new Error("shell-runtime-hydration-through-service: expected shell runtime record query result");
  }
  assertEqual(pendingState.status, "pending", "shell-runtime-hydration-through-service: hydrated shell state should be pending");
  assertEqual(
    pendingState.view.command,
    "printf shell-hydration-through-service",
    "shell-runtime-hydration-through-service: hydrated shell command mismatch"
  );
  assertEqual(
    pendingState.view.progress?.latestEvent?.category,
    "status",
    "shell-runtime-hydration-through-service: pending shell query should expose status event"
  );
  console.log("shell-runtime-hydration-through-service: ok");
}

async function runShellRuntimeUpdatePartSyncScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const scenario = createScenario(
    "shell-runtime-update-part-sync",
    [
      {
        tool: "bash",
        raw: "printf shell-update-part-sync",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local shell runtime store"
        }
      }
    ],
    {
      pendingShellRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "shell-runtime-update-part-sync: expected seed callID");
  assert(store.get(callID) !== undefined, "shell-runtime-update-part-sync: expected pending shell runtime record");

  const assistant = expectAssistant(
    await scenario.service.getMessage({
      sessionID: scenario.session.id,
      messageID: scenario.assistantMessageID
    }),
    "shell-runtime-update-part-sync"
  );
  const tool = getToolParts(assistant)[0];
  assert(tool !== undefined, "shell-runtime-update-part-sync: expected pending shell tool");

  const startedAt = Date.now() - 100;
  const finishedAt = Date.now();
  const completedSeed = createCompletedLocalShellToolPart({
    pendingTool: tool,
    result: {
      shell: "/bin/bash",
      output: "shell-update-part-sync",
      exitCode: 0,
      signal: null,
      timedOut: false,
      truncated: false,
      aborted: false,
      startedAt,
      finishedAt,
      diff: []
    },
    cwd: DEFAULT_DIRECTORY,
    output: "shell-update-part-sync"
  });
  const updated = await scenario.service.updatePart({
    id: tool.id,
    sessionID: tool.sessionID,
    messageID: tool.messageID,
    ...completedSeed
  });
  assert(updated.type === "tool", "shell-runtime-update-part-sync: expected updated tool part");
  const terminalRecord = store.get(callID);
  assert(terminalRecord !== undefined, "shell-runtime-update-part-sync: expected terminal shell runtime record");
  assertEqual(terminalRecord.status, "completed", "shell-runtime-update-part-sync: terminal record should be completed");
  assertEqual(
    terminalRecord.output,
    "shell-update-part-sync",
    "shell-runtime-update-part-sync: terminal record output mismatch"
  );
  assertEqual(terminalRecord.exitCode, 0, "shell-runtime-update-part-sync: exitCode mismatch");
  console.log("shell-runtime-update-part-sync: ok");
}

async function runShellRuntimeDeletePartCleanupScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const scenario = createScenario(
    "shell-runtime-delete-part-cleanup",
    [
      {
        tool: "bash",
        raw: "printf shell-delete-part-cleanup",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local shell runtime store"
        }
      }
    ],
    {
      pendingShellRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "shell-runtime-delete-part-cleanup: expected seed callID");
  assert(store.get(callID) !== undefined, "shell-runtime-delete-part-cleanup: expected hydrated shell runtime record");

  const assistant = expectAssistant(
    await scenario.service.getMessage({
      sessionID: scenario.session.id,
      messageID: scenario.assistantMessageID
    }),
    "shell-runtime-delete-part-cleanup"
  );
  const tool = getToolParts(assistant)[0];
  assert(tool !== undefined, "shell-runtime-delete-part-cleanup: expected shell tool part");

  const removed = await scenario.service.deletePart({
    sessionID: tool.sessionID,
    messageID: tool.messageID,
    partID: tool.id
  });
  assertEqual(removed, true, "shell-runtime-delete-part-cleanup: deletePart should succeed");
  assertEqual(store.get(callID), undefined, "shell-runtime-delete-part-cleanup: shell runtime record should be cleaned up");
  console.log("shell-runtime-delete-part-cleanup: ok");
}

async function runShellRuntimeRevertCleanupScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const scenario = createScenario(
    "shell-runtime-revert-cleanup",
    [
      {
        tool: "bash",
        raw: "printf shell-revert-cleanup",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local shell runtime store"
        }
      }
    ],
    {
      pendingShellRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "shell-runtime-revert-cleanup: expected seed callID");
  assert(store.get(callID) !== undefined, "shell-runtime-revert-cleanup: expected hydrated shell runtime record");

  const assistant = expectAssistant(
    await scenario.service.getMessage({
      sessionID: scenario.session.id,
      messageID: scenario.assistantMessageID
    }),
    "shell-runtime-revert-cleanup"
  );
  const tool = getToolParts(assistant)[0];
  assert(tool !== undefined, "shell-runtime-revert-cleanup: expected shell tool part");

  await scenario.service.revertSession(scenario.session.id, {
    messageID: scenario.assistantMessageID,
    partID: tool.id
  });
  await scenario.service.summarizeSession(scenario.session.id, {
    providerID: DEFAULT_MODEL.providerID,
    modelID: DEFAULT_MODEL.modelID,
    auto: false
  });

  assertEqual(store.get(callID), undefined, "shell-runtime-revert-cleanup: revert cleanup should remove shell runtime record");
  console.log("shell-runtime-revert-cleanup: ok");
}

async function runShellRuntimeDeleteSessionCleanupScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const scenario = createScenario(
    "shell-runtime-delete-session-cleanup",
    [
      {
        tool: "bash",
        raw: "printf shell-delete-session-cleanup",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local shell runtime store"
        }
      }
    ],
    {
      pendingShellRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "shell-runtime-delete-session-cleanup: expected seed callID");
  assert(store.get(callID) !== undefined, "shell-runtime-delete-session-cleanup: expected hydrated shell runtime record");

  const removed = await scenario.service.deleteSession(scenario.session.id);
  assertEqual(removed, true, "shell-runtime-delete-session-cleanup: deleteSession should succeed");
  assertEqual(store.get(callID), undefined, "shell-runtime-delete-session-cleanup: deleteSession should remove shell runtime record");
  console.log("shell-runtime-delete-session-cleanup: ok");
}

async function runShellRuntimeLiveDeletePartLateWritebackGuardScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingShellRuntimeResumeStore: store,
    shellPendingToolPersistenceMode: InMemoryShellPendingToolPersistenceMode.AssistantMessage
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke shell runtime live delete-part late writeback guard"
  });

  const shellPromise = service.runShell(session.id, {
    agent: DEFAULT_AGENT,
    command: "printf live-delete-part && sleep 0.05 && printf -- -done"
  });

  const captured = await waitForAsync(
    async () => {
      const messages = await service.listMessages(session.id, {
        limit: 0
      });
      for (const message of messages.body) {
        if (message.info.role !== "assistant") {
          continue;
        }

        const tool = getToolParts(message as MessageV2.AssistantWithParts).find(
          (part) => part.tool === "bash" && part.state.status === "running"
        );
        if (tool) {
          return {
            sessionID: tool.sessionID,
            messageID: tool.messageID,
            callID: tool.callID,
            partID: tool.id
          };
        }
      }

      return undefined;
    },
    "shell-runtime-live-delete-part-late-writeback-guard: expected running shell tool"
  );
  const removed = await service.deletePart({
    sessionID: captured.sessionID,
    messageID: captured.messageID,
    partID: captured.partID
  });
  assertEqual(
    removed,
    true,
    "shell-runtime-live-delete-part-late-writeback-guard: deletePart should succeed while shell is still running"
  );

  await shellPromise;

  assertEqual(
    store.get(captured.callID),
    undefined,
    "shell-runtime-live-delete-part-late-writeback-guard: terminal shell writeback should stay blocked after deletePart"
  );
  const state = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID: captured.callID
  });
  assertEqual(
    state,
    undefined,
    "shell-runtime-live-delete-part-late-writeback-guard: service query should stay empty after deletePart cleanup"
  );
  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: session.id,
      callID: captured.callID
    }
  });
  assertEqual(
    routeResult.body,
    null,
    "shell-runtime-live-delete-part-late-writeback-guard: route query should normalize missing runtime state to null"
  );
  const honoResponse = await app.request(
    `http://localhost/session/${session.id}/runtime/tool/${captured.callID}`
  );
  assertEqual(
    await honoResponse.json(),
    null,
    "shell-runtime-live-delete-part-late-writeback-guard: hono query should normalize missing runtime state to null"
  );
  const assistant = expectAssistant(
    await service.getMessage({
      sessionID: session.id,
      messageID: captured.messageID
    }),
    "shell-runtime-live-delete-part-late-writeback-guard"
  );
  assert(
    !getToolParts(assistant).some((part) => part.callID === captured.callID),
    "shell-runtime-live-delete-part-late-writeback-guard: deleted shell tool part should not be reinserted after runtime completion"
  );

  console.log("shell-runtime-live-delete-part-late-writeback-guard: ok");
}

async function runShellRuntimeLiveRevertLateWritebackGuardScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingShellRuntimeResumeStore: store,
    shellPendingToolPersistenceMode: InMemoryShellPendingToolPersistenceMode.AssistantMessage
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke shell runtime live revert late writeback guard"
  });

  const shellPromise = service.runShell(session.id, {
    agent: DEFAULT_AGENT,
    command: "printf live-revert && sleep 5 && printf -- -done"
  });

  const captured = await waitForAsync(
    async () => {
      const messages = await service.listMessages(session.id, {
        limit: 0
      });
      for (const message of messages.body) {
        if (message.info.role !== "assistant") {
          continue;
        }

        const tool = getToolParts(message as MessageV2.AssistantWithParts).find(
          (part) => part.tool === "bash" && part.state.status === "running"
        );
        if (tool) {
          return {
            sessionID: tool.sessionID,
            messageID: tool.messageID,
            callID: tool.callID,
            partID: tool.id
          };
        }
      }

      return undefined;
    },
    "shell-runtime-live-revert-late-writeback-guard: expected running shell tool"
  );
  await service.revertSession(session.id, {
    messageID: captured.messageID,
    partID: captured.partID
  });
  await service.summarizeSession(session.id, {
    providerID: DEFAULT_MODEL.providerID,
    modelID: DEFAULT_MODEL.modelID,
    auto: false
  });

  await shellPromise;

  assertEqual(
    store.get(captured.callID),
    undefined,
    "shell-runtime-live-revert-late-writeback-guard: shell runtime record should stay removed after revert cleanup"
  );
  const state = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID: captured.callID
  });
  assertEqual(
    state,
    undefined,
    "shell-runtime-live-revert-late-writeback-guard: service query should stay empty after revert cleanup"
  );
  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: session.id,
      callID: captured.callID
    }
  });
  assertEqual(
    routeResult.body,
    null,
    "shell-runtime-live-revert-late-writeback-guard: route query should normalize missing runtime state to null"
  );
  const honoResponse = await app.request(
    `http://localhost/session/${session.id}/runtime/tool/${captured.callID}`
  );
  assertEqual(
    await honoResponse.json(),
    null,
    "shell-runtime-live-revert-late-writeback-guard: hono query should normalize missing runtime state to null"
  );
  const assistant = expectAssistant(
    await service.getMessage({
      sessionID: session.id,
      messageID: captured.messageID
    }),
    "shell-runtime-live-revert-late-writeback-guard"
  );
  assert(
    !getToolParts(assistant).some((part) => part.callID === captured.callID),
    "shell-runtime-live-revert-late-writeback-guard: reverted shell tool part should not be reinserted after runtime completion"
  );
  console.log("shell-runtime-live-revert-late-writeback-guard: ok");
}

async function runShellRuntimeLiveDeleteMessageLateWritebackGuardScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingShellRuntimeResumeStore: store,
    shellPendingToolPersistenceMode: InMemoryShellPendingToolPersistenceMode.AssistantMessage
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke shell runtime live delete-message late writeback guard"
  });

  const shellPromise = service.runShell(session.id, {
    agent: DEFAULT_AGENT,
    command: "printf live-delete-message && sleep 0.05 && printf -- -done"
  });

  const captured = await waitForAsync(
    async () => {
      const messages = await service.listMessages(session.id, {
        limit: 0
      });
      for (const message of messages.body) {
        if (message.info.role !== "assistant") {
          continue;
        }

        const tool = getToolParts(message as MessageV2.AssistantWithParts).find(
          (part) => part.tool === "bash" && part.state.status === "running"
        );
        if (tool) {
          return {
            sessionID: tool.sessionID,
            messageID: tool.messageID,
            callID: tool.callID
          };
        }
      }

      return undefined;
    },
    "shell-runtime-live-delete-message-late-writeback-guard: expected running shell tool"
  );
  const removed = await service.deleteMessage({
    sessionID: captured.sessionID,
    messageID: captured.messageID
  });
  assertEqual(
    removed,
    true,
    "shell-runtime-live-delete-message-late-writeback-guard: deleteMessage should succeed while shell is still running"
  );

  await shellPromise;

  assertEqual(
    store.get(captured.callID),
    undefined,
    "shell-runtime-live-delete-message-late-writeback-guard: shell runtime record should stay removed after deleteMessage cleanup"
  );
  const state = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID: captured.callID
  });
  assertEqual(
    state,
    undefined,
    "shell-runtime-live-delete-message-late-writeback-guard: service query should stay empty after deleteMessage cleanup"
  );
  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: session.id,
      callID: captured.callID
    }
  });
  assertEqual(
    routeResult.body,
    null,
    "shell-runtime-live-delete-message-late-writeback-guard: route query should normalize missing runtime state to null"
  );
  const honoResponse = await app.request(
    `http://localhost/session/${session.id}/runtime/tool/${captured.callID}`
  );
  assertEqual(
    await honoResponse.json(),
    null,
    "shell-runtime-live-delete-message-late-writeback-guard: hono query should normalize missing runtime state to null"
  );
  const messages = await service.listMessages(session.id, {
    limit: 0
  });
  assert(
    !messages.body.some((message) => message.info.id === captured.messageID),
    "shell-runtime-live-delete-message-late-writeback-guard: deleted assistant message should not be reinserted after runtime completion"
  );

  console.log("shell-runtime-live-delete-message-late-writeback-guard: ok");
}

async function runShellRuntimeLiveDeleteMessageCleanupCancelsProcessScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const observed = createObservedShellExecutionController(store);
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: observed.controller,
    pendingShellRuntimeResumeStore: store,
    shellPendingToolPersistenceMode: InMemoryShellPendingToolPersistenceMode.AssistantMessage
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke shell runtime live delete-message cleanup cancels process"
  });

  const shellPromise = service.runShell(session.id, {
    agent: DEFAULT_AGENT,
    command: "printf live-delete-message-cancel && sleep 5 && printf -- -done"
  });

  const captured = await waitForAsync(
    async () => {
      const messages = await service.listMessages(session.id, {
        limit: 0
      });
      for (const message of messages.body) {
        if (message.info.role !== "assistant") {
          continue;
        }

        const tool = getToolParts(message as MessageV2.AssistantWithParts).find(
          (part) => part.tool === "bash" && part.state.status === "running"
        );
        if (tool) {
          return {
            sessionID: tool.sessionID,
            messageID: tool.messageID,
            callID: tool.callID
          };
        }
      }

      return undefined;
    },
    "shell-runtime-live-delete-message-cleanup-cancels-process: expected running shell tool"
  );
  const removed = await service.deleteMessage({
    sessionID: captured.sessionID,
    messageID: captured.messageID
  });
  assertEqual(
    removed,
    true,
    "shell-runtime-live-delete-message-cleanup-cancels-process: deleteMessage should succeed while shell is still running"
  );

  await waitForPromise(
    shellPromise,
    "shell-runtime-live-delete-message-cleanup-cancels-process: expected shell run to stop soon after cleanup",
    2_000
  );

  const shellExecution = observed.getLastShellExecution();
  assert(shellExecution !== undefined, "shell-runtime-live-delete-message-cleanup-cancels-process: expected observed shell result");
  assertEqual(
    shellExecution.finish,
    "abort",
    "shell-runtime-live-delete-message-cleanup-cancels-process: shell execution should finish as abort after cleanup"
  );
  assert(
    shellExecution.elapsedMs < 2_000,
    "shell-runtime-live-delete-message-cleanup-cancels-process: shell execution should stop before natural completion"
  );
  assertEqual(
    store.get(captured.callID),
    undefined,
    "shell-runtime-live-delete-message-cleanup-cancels-process: shell runtime record should stay removed after cleanup abort"
  );
  const state = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID: captured.callID
  });
  assertEqual(
    state,
    undefined,
    "shell-runtime-live-delete-message-cleanup-cancels-process: service query should stay empty after cleanup abort"
  );
  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: session.id,
      callID: captured.callID
    }
  });
  assertEqual(
    routeResult.body,
    null,
    "shell-runtime-live-delete-message-cleanup-cancels-process: route query should normalize missing runtime state to null"
  );
  const honoResponse = await app.request(
    `http://localhost/session/${session.id}/runtime/tool/${captured.callID}`
  );
  assertEqual(
    await honoResponse.json(),
    null,
    "shell-runtime-live-delete-message-cleanup-cancels-process: hono query should normalize missing runtime state to null"
  );
  console.log("shell-runtime-live-delete-message-cleanup-cancels-process: ok");
}

async function runShellRuntimeLiveDeleteSessionCleanupCancelsProcessScenario() {
  const store = createInMemorySessionLocalPendingShellRuntimeResumeStore();
  const observed = createObservedShellExecutionController(store);
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: observed.controller,
    pendingShellRuntimeResumeStore: store,
    shellPendingToolPersistenceMode: InMemoryShellPendingToolPersistenceMode.AssistantMessage
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke shell runtime live delete-session cleanup cancels process"
  });

  const shellPromise = service.runShell(session.id, {
    agent: DEFAULT_AGENT,
    command: "printf live-delete-session-cancel && sleep 5 && printf -- -done"
  });

  const captured = await waitForAsync(
    async () => {
      const messages = await service.listMessages(session.id, {
        limit: 0
      });
      for (const message of messages.body) {
        if (message.info.role !== "assistant") {
          continue;
        }

        const tool = getToolParts(message as MessageV2.AssistantWithParts).find(
          (part) => part.tool === "bash" && part.state.status === "running"
        );
        if (tool) {
          return {
            callID: tool.callID
          };
        }
      }

      return undefined;
    },
    "shell-runtime-live-delete-session-cleanup-cancels-process: expected running shell tool"
  );
  const removed = await service.deleteSession(session.id);
  assertEqual(
    removed,
    true,
    "shell-runtime-live-delete-session-cleanup-cancels-process: deleteSession should succeed while shell is still running"
  );

  await waitForPromise(
    shellPromise,
    "shell-runtime-live-delete-session-cleanup-cancels-process: expected shell run to stop soon after cleanup",
    2_000
  );

  const shellExecution = observed.getLastShellExecution();
  assert(shellExecution !== undefined, "shell-runtime-live-delete-session-cleanup-cancels-process: expected observed shell result");
  assertEqual(
    shellExecution.finish,
    "abort",
    "shell-runtime-live-delete-session-cleanup-cancels-process: shell execution should finish as abort after cleanup"
  );
  assert(
    shellExecution.elapsedMs < 2_000,
    "shell-runtime-live-delete-session-cleanup-cancels-process: shell execution should stop before natural completion"
  );
  assertEqual(
    store.get(captured.callID),
    undefined,
    "shell-runtime-live-delete-session-cleanup-cancels-process: shell runtime record should stay removed after cleanup abort"
  );
  const state = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID: captured.callID
  });
  assertEqual(
    state,
    undefined,
    "shell-runtime-live-delete-session-cleanup-cancels-process: service query should stay empty after cleanup abort"
  );
  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: session.id,
      callID: captured.callID
    }
  });
  assertEqual(
    routeResult.body,
    null,
    "shell-runtime-live-delete-session-cleanup-cancels-process: route query should normalize missing runtime state to null"
  );
  const honoResponse = await app.request(
    `http://localhost/session/${session.id}/runtime/tool/${captured.callID}`
  );
  assertEqual(
    await honoResponse.json(),
    null,
    "shell-runtime-live-delete-session-cleanup-cancels-process: hono query should normalize missing runtime state to null"
  );
  const sessions = await service.listSessions({
    limit: 0
  });
  assert(
    !sessions.some((item) => item.id === session.id),
    "shell-runtime-live-delete-session-cleanup-cancels-process: deleted session should not be resurrected after cleanup abort"
  );
  console.log("shell-runtime-live-delete-session-cleanup-cancels-process: ok");
}

async function runGenericRuntimeLiveDeletePartLateWritebackGuardScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke generic runtime live delete-part late writeback guard"
  });

  const initial = await service.executeCommand(session.id, {
    command: "smoke-runtime-tool-live",
    arguments: "",
    parts: []
  });
  const pendingTool = getToolParts(initial)[0];
  assert(pendingTool !== undefined, "generic-runtime-live-delete-part-late-writeback-guard: expected pending runtime tool");

  const captured = await waitForAsync(
    async () => {
      const message = expectAssistant(
        await service.getMessage({
          sessionID: session.id,
          messageID: initial.info.id
        }),
        "generic-runtime-live-delete-part-late-writeback-guard"
      );
      const tool = getToolParts(message).find((part) => part.callID === pendingTool.callID);
      return tool?.state.status === "running"
        ? {
            sessionID: tool.sessionID,
            messageID: tool.messageID,
            callID: tool.callID,
            partID: tool.id
          }
        : undefined;
    },
    "generic-runtime-live-delete-part-late-writeback-guard: expected running runtime tool"
  );
  const removed = await service.deletePart({
    sessionID: captured.sessionID,
    messageID: captured.messageID,
    partID: captured.partID
  });
  assertEqual(
    removed,
    true,
    "generic-runtime-live-delete-part-late-writeback-guard: deletePart should succeed while producer is still running"
  );
  assertEqual(
    writeGenericRuntimeTerminalWriteback({
      store,
      sessionID: session.id,
      tool: pendingTool,
      context: "generic-runtime-live-delete-part-late-writeback-guard"
    }),
    false,
    "generic-runtime-live-delete-part-late-writeback-guard: cleanup tombstone should block late terminal runtime writeback"
  );
  await waitForAsync(
    async () => (!getPendingRuntimeProducerTasks(service).has(captured.callID) ? true : undefined),
    "generic-runtime-live-delete-part-late-writeback-guard: expected live producer task to exit after cleanup"
  );

  assertEqual(
    store.get(captured.callID),
    undefined,
    "generic-runtime-live-delete-part-late-writeback-guard: generic runtime record should stay removed after producer completion"
  );
  const state = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID: captured.callID
  });
  assertEqual(
    state,
    undefined,
    "generic-runtime-live-delete-part-late-writeback-guard: query should stay empty after deletePart cleanup"
  );
  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: session.id,
      callID: captured.callID
    }
  });
  assertEqual(
    routeResult.body,
    null,
    "generic-runtime-live-delete-part-late-writeback-guard: route query should normalize missing runtime state to null"
  );
  const honoResponse = await app.request(
    `http://localhost/session/${session.id}/runtime/tool/${captured.callID}`
  );
  assertEqual(
    await honoResponse.json(),
    null,
    "generic-runtime-live-delete-part-late-writeback-guard: hono query should normalize missing runtime state to null"
  );
  const assistant = expectAssistant(
    await service.getMessage({
      sessionID: session.id,
      messageID: captured.messageID
    }),
    "generic-runtime-live-delete-part-late-writeback-guard"
  );
  assert(
    !getToolParts(assistant).some((part) => part.callID === captured.callID),
    "generic-runtime-live-delete-part-late-writeback-guard: deleted runtime tool part should not be reinserted after producer completion"
  );
  console.log("generic-runtime-live-delete-part-late-writeback-guard: ok");
}

async function runGenericRuntimeLiveRevertLateWritebackGuardScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke generic runtime live revert late writeback guard"
  });

  const initial = await service.executeCommand(session.id, {
    command: "smoke-runtime-tool-live",
    arguments: "",
    parts: []
  });
  const pendingTool = getToolParts(initial)[0];
  assert(pendingTool !== undefined, "generic-runtime-live-revert-late-writeback-guard: expected pending runtime tool");

  const captured = await waitForAsync(
    async () => {
      const message = expectAssistant(
        await service.getMessage({
          sessionID: session.id,
          messageID: initial.info.id
        }),
        "generic-runtime-live-revert-late-writeback-guard"
      );
      const tool = getToolParts(message).find((part) => part.callID === pendingTool.callID);
      return tool?.state.status === "running"
        ? {
            sessionID: tool.sessionID,
            messageID: tool.messageID,
            callID: tool.callID,
            partID: tool.id
          }
        : undefined;
    },
    "generic-runtime-live-revert-late-writeback-guard: expected running runtime tool"
  );

  await service.revertSession(session.id, {
    messageID: captured.messageID,
    partID: captured.partID
  });
  await service.summarizeSession(session.id, {
    providerID: DEFAULT_MODEL.providerID,
    modelID: DEFAULT_MODEL.modelID,
    auto: false
  });
  assertEqual(
    writeGenericRuntimeTerminalWriteback({
      store,
      sessionID: session.id,
      tool: pendingTool,
      context: "generic-runtime-live-revert-late-writeback-guard"
    }),
    false,
    "generic-runtime-live-revert-late-writeback-guard: cleanup tombstone should block late terminal runtime writeback"
  );
  await waitForAsync(
    async () => (!getPendingRuntimeProducerTasks(service).has(captured.callID) ? true : undefined),
    "generic-runtime-live-revert-late-writeback-guard: expected live producer task to exit after cleanup"
  );

  assertEqual(
    store.get(captured.callID),
    undefined,
    "generic-runtime-live-revert-late-writeback-guard: runtime record should stay removed after revert cleanup"
  );
  const state = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID: captured.callID
  });
  assertEqual(
    state,
    undefined,
    "generic-runtime-live-revert-late-writeback-guard: query should stay empty after revert cleanup"
  );
  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: session.id,
      callID: captured.callID
    }
  });
  assertEqual(
    routeResult.body,
    null,
    "generic-runtime-live-revert-late-writeback-guard: route query should normalize missing runtime state to null"
  );
  const honoResponse = await app.request(
    `http://localhost/session/${session.id}/runtime/tool/${captured.callID}`
  );
  assertEqual(
    await honoResponse.json(),
    null,
    "generic-runtime-live-revert-late-writeback-guard: hono query should normalize missing runtime state to null"
  );
  const assistant = expectAssistant(
    await service.getMessage({
      sessionID: session.id,
      messageID: captured.messageID
    }),
    "generic-runtime-live-revert-late-writeback-guard"
  );
  assert(
    !getToolParts(assistant).some((part) => part.callID === captured.callID),
    "generic-runtime-live-revert-late-writeback-guard: reverted runtime tool part should not be reinserted after producer completion"
  );
  console.log("generic-runtime-live-revert-late-writeback-guard: ok");
}

async function runGenericRuntimeLiveDeleteSessionLateWritebackGuardScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke generic runtime live delete-session late writeback guard"
  });

  const initial = await service.executeCommand(session.id, {
    command: "smoke-runtime-tool-live",
    arguments: "",
    parts: []
  });
  const pendingTool = getToolParts(initial)[0];
  assert(pendingTool !== undefined, "generic-runtime-live-delete-session-late-writeback-guard: expected pending runtime tool");

  const captured = await waitForAsync(
    async () => {
      const message = expectAssistant(
        await service.getMessage({
          sessionID: session.id,
          messageID: initial.info.id
        }),
        "generic-runtime-live-delete-session-late-writeback-guard"
      );
      const tool = getToolParts(message).find((part) => part.callID === pendingTool.callID);
      return tool?.state.status === "running"
        ? {
            callID: tool.callID
          }
        : undefined;
    },
    "generic-runtime-live-delete-session-late-writeback-guard: expected running runtime tool"
  );

  const removed = await service.deleteSession(session.id);
  assertEqual(
    removed,
    true,
    "generic-runtime-live-delete-session-late-writeback-guard: deleteSession should succeed while producer is still running"
  );
  assertEqual(
    writeGenericRuntimeTerminalWriteback({
      store,
      sessionID: session.id,
      tool: pendingTool,
      context: "generic-runtime-live-delete-session-late-writeback-guard"
    }),
    false,
    "generic-runtime-live-delete-session-late-writeback-guard: cleanup tombstone should block late terminal runtime writeback"
  );
  await waitForAsync(
    async () => (!getPendingRuntimeProducerTasks(service).has(captured.callID) ? true : undefined),
    "generic-runtime-live-delete-session-late-writeback-guard: expected live producer task to exit after cleanup"
  );

  assertEqual(
    store.get(captured.callID),
    undefined,
    "generic-runtime-live-delete-session-late-writeback-guard: runtime record should stay removed after deleteSession cleanup"
  );
  const state = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID: captured.callID
  });
  assertEqual(
    state,
    undefined,
    "generic-runtime-live-delete-session-late-writeback-guard: service query should stay empty after deleteSession cleanup"
  );
  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: session.id,
      callID: captured.callID
    }
  });
  assertEqual(
    routeResult.body,
    null,
    "generic-runtime-live-delete-session-late-writeback-guard: route query should normalize missing runtime state to null"
  );
  const honoResponse = await app.request(
    `http://localhost/session/${session.id}/runtime/tool/${captured.callID}`
  );
  assertEqual(
    await honoResponse.json(),
    null,
    "generic-runtime-live-delete-session-late-writeback-guard: hono query should normalize missing runtime state to null"
  );
  const sessions = await service.listSessions({
    limit: 0
  });
  assert(
    !sessions.some((item) => item.id === session.id),
    "generic-runtime-live-delete-session-late-writeback-guard: deleted session should not be resurrected after producer completion"
  );
  console.log("generic-runtime-live-delete-session-late-writeback-guard: ok");
}

async function runGenericRuntimeLiveDeleteMessageLateWritebackGuardScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const service = new InMemorySessionRouteService({
    defaultDirectory: DEFAULT_DIRECTORY,
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(service));
  const app = createJsonServerApp({
    session: createSessionRouteHandlersFromService(service)
  });
  const session = await service.createSession({
    title: "Smoke generic runtime live delete-message late writeback guard"
  });

  const initial = await service.executeCommand(session.id, {
    command: "smoke-runtime-tool-live",
    arguments: "",
    parts: []
  });
  const pendingTool = getToolParts(initial)[0];
  assert(
    pendingTool !== undefined,
    "generic-runtime-live-delete-message-late-writeback-guard: expected pending runtime tool"
  );

  const captured = await waitForAsync(
    async () => {
      const message = expectAssistant(
        await service.getMessage({
          sessionID: session.id,
          messageID: initial.info.id
        }),
        "generic-runtime-live-delete-message-late-writeback-guard"
      );
      const tool = getToolParts(message).find((part) => part.callID === pendingTool.callID);
      return tool?.state.status === "running"
        ? {
            sessionID: tool.sessionID,
            messageID: tool.messageID,
            callID: tool.callID
          }
        : undefined;
    },
    "generic-runtime-live-delete-message-late-writeback-guard: expected running runtime tool"
  );

  const removed = await service.deleteMessage({
    sessionID: captured.sessionID,
    messageID: captured.messageID
  });
  assertEqual(
    removed,
    true,
    "generic-runtime-live-delete-message-late-writeback-guard: deleteMessage should succeed while producer is still running"
  );
  assertEqual(
    writeGenericRuntimeTerminalWriteback({
      store,
      sessionID: session.id,
      tool: pendingTool,
      context: "generic-runtime-live-delete-message-late-writeback-guard"
    }),
    false,
    "generic-runtime-live-delete-message-late-writeback-guard: cleanup tombstone should block late terminal runtime writeback"
  );
  await waitForAsync(
    async () => (!getPendingRuntimeProducerTasks(service).has(captured.callID) ? true : undefined),
    "generic-runtime-live-delete-message-late-writeback-guard: expected live producer task to exit after cleanup"
  );

  assertEqual(
    store.get(captured.callID),
    undefined,
    "generic-runtime-live-delete-message-late-writeback-guard: runtime record should stay removed after deleteMessage cleanup"
  );
  const state = await service.getPendingRuntimeToolState({
    sessionID: session.id,
    callID: captured.callID
  });
  assertEqual(
    state,
    undefined,
    "generic-runtime-live-delete-message-late-writeback-guard: service query should stay empty after deleteMessage cleanup"
  );
  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: session.id,
      callID: captured.callID
    }
  });
  assertEqual(
    routeResult.body,
    null,
    "generic-runtime-live-delete-message-late-writeback-guard: route query should normalize missing runtime state to null"
  );
  const honoResponse = await app.request(
    `http://localhost/session/${session.id}/runtime/tool/${captured.callID}`
  );
  assertEqual(
    await honoResponse.json(),
    null,
    "generic-runtime-live-delete-message-late-writeback-guard: hono query should normalize missing runtime state to null"
  );
  const messages = await service.listMessages(session.id, {
    limit: 0
  });
  assert(
    !messages.body.some((message) => message.info.id === captured.messageID),
    "generic-runtime-live-delete-message-late-writeback-guard: deleted assistant message should not be reinserted after producer completion"
  );
  console.log("generic-runtime-live-delete-message-late-writeback-guard: ok");
}

async function runGenericRuntimeMissingRecordScenario() {
  const tool = createPendingToolPart(SessionID.descending(), MessageID.ascending(), {
    tool: "mcp",
    raw: "{\"resume\":true,\"route\":\"missing\"}",
    strategy: "runtime_resume",
    expected: {
      status: "error"
    }
  });
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const adapter = createPendingToolContinuationAdapter({
    delayMs: 0,
    pause: async () => undefined,
    runtimeResumeResolver: createSessionLocalPendingToolRuntimeResumeResolver({
      store
    })
  });
  const replacedParts: Array<Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">> = [];

  const result = await adapter.continue({
    tool,
    strategy: "runtime_resume",
    startedAt: Date.now(),
    replaceToolPart: async (_callID, part) => {
      replacedParts.push(part);
    }
  });

  assertEqual(result.outcome, "error", "generic-runtime-missing-record: adapter should report error");
  assert(
    result.summary.includes("no tracked runtime record was found"),
    "generic-runtime-missing-record: summary should mention missing store record"
  );
  const finalPart = replacedParts.at(-1);
  assert(finalPart !== undefined, "generic-runtime-missing-record: expected final tool part");
  assert(finalPart.state.status === "error", "generic-runtime-missing-record: final tool should be error");
  const metadata = finalPart.state.metadata;
  assert(metadata !== undefined, "generic-runtime-missing-record: expected metadata");
  const runtimeState = metadata[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(runtimeState !== undefined, "generic-runtime-missing-record: expected runtime state metadata");
  assert(typeof runtimeState === "object", "generic-runtime-missing-record: runtime state should be object");
  const value = runtimeState as Record<string, unknown>;
  assertEqual(value.backing, "state_only", "generic-runtime-missing-record: backing should remain state_only");
  assertEqual(value.resolution, "missing_record", "generic-runtime-missing-record: resolution should be missing_record");
  assertEqual(store.get(tool.callID), undefined, "generic-runtime-missing-record: missing path should not synthesize a store record");
  console.log("generic-runtime-missing-record: ok");
}

async function runInjectedRuntimeResumeByToolScenario() {
  const tool = createPendingToolPart(SessionID.descending(), MessageID.ascending(), {
    tool: "mcp",
    raw: "{\"resume\":true}",
    strategy: "runtime_resume",
    expected: {
      status: "completed"
    },
    expectedRuntimeResume: {
      handler: "mcp-runtime",
      source: "session_local_default",
      status: "completed"
    }
  });
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const resolver = createPendingToolRuntimeResumeResolver({
    entries: [
      {
        name: "mcp-runtime",
        tool: "mcp",
        handler: {
          async resume() {
            runningRecordDuringResume = store.get(tool.callID);
            return {
              summary: `Runtime handler resumed "${tool.tool}" via tool route.`,
              aborted: false,
              outcome: "completed" as const,
              output: "Tool-routed runtime resume output."
            };
          }
        }
      }
    ]
  });
  let runningRecordDuringResume:
    | ReturnType<typeof createInMemorySessionLocalPendingToolRuntimeResumeStore>["get"] extends (
        callID: string
      ) => infer Record
      ? Record
      : never
    | undefined;
  const resolution = resolver.resolve(tool);
  const adapter = createPendingToolContinuationAdapter({
    delayMs: 0,
    pause: async () => undefined,
    runtimeResumeResolver: resolver,
    pendingToolRuntimeResumeStore: store
  });
  const replacedParts: Array<Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">> = [];

  assertEqual(resolution.matchedBy, "tool", "injected-runtime-resume-by-tool: resolver should match by tool");
  assertEqual(resolution.entryName, "mcp-runtime", "injected-runtime-resume-by-tool: resolver entry mismatch");

  const result = await adapter.continue({
    tool,
    strategy: "runtime_resume",
    startedAt: Date.now(),
    replaceToolPart: async (_callID, part) => {
      replacedParts.push(part);
    }
  });

  assertEqual(result.outcome, "completed", "injected-runtime-resume-by-tool: adapter should accept completed runtime result");
  assertEqual(result.aborted, false, "injected-runtime-resume-by-tool: adapter should not report abort");
  assert(
    result.summary.includes("tool route"),
    "injected-runtime-resume-by-tool: summary should come from tool-routed handler"
  );
  assertEqual(replacedParts.length, 2, "injected-runtime-resume-by-tool: expected running + completed replace events");
  const finalPart = replacedParts.at(-1);
  assert(finalPart !== undefined, "injected-runtime-resume-by-tool: expected a final tool part");
  assertEqual(finalPart.state.status, "completed", "injected-runtime-resume-by-tool: final tool part should be completed");
  assert(finalPart.state.status === "completed", "injected-runtime-resume-by-tool: completed state expected");
  assertEqual(
    finalPart.state.output,
    "Tool-routed runtime resume output.",
    "injected-runtime-resume-by-tool: final output should come from tool-routed handler"
  );
  assertEqual(
    finalPart.state.metadata.continuation_strategy,
    "runtime_resume",
    "injected-runtime-resume-by-tool: strategy metadata should be preserved"
  );
  assertEqual(
    finalPart.state.metadata.raw,
    "{\"resume\":true}",
    "injected-runtime-resume-by-tool: raw metadata should be preserved"
  );
  assert(runningRecordDuringResume !== undefined, "injected-runtime-resume-by-tool: expected running record during resume");
  assertEqual(
    runningRecordDuringResume.status,
    "running",
    "injected-runtime-resume-by-tool: direct adapter should write running record before handler completes"
  );
  const terminalRecord = store.get(tool.callID);
  assert(terminalRecord !== undefined, "injected-runtime-resume-by-tool: expected direct adapter terminal record writeback");
  assertEqual(
    terminalRecord.status,
    "completed",
    "injected-runtime-resume-by-tool: terminal record should be completed"
  );
  assertEqual(
    terminalRecord.output,
    "Tool-routed runtime resume output.",
    "injected-runtime-resume-by-tool: terminal record output mismatch"
  );
  console.log("injected-runtime-resume-by-tool: ok");
}

async function runInjectedRuntimeResumeByMetadataScenario() {
  const tool = createPendingToolPart(SessionID.descending(), MessageID.ascending(), {
    tool: "mcp",
    raw: "{\"resume\":true,\"route\":\"metadata\"}",
    strategy: "runtime_resume",
    expected: {
      status: "completed"
    },
    expectedRuntimeResume: {
      handler: "named-runtime",
      source: "metadata",
      status: "completed"
    },
    metadata: {
      [PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY]: "named-runtime"
    }
  });
  const resolver = createPendingToolRuntimeResumeResolver({
    entries: [
      {
        name: "mcp-runtime",
        tool: "mcp",
        handler: createStaticRuntimeResumeHandler(
          `Runtime handler resumed "${tool.tool}" via tool route.`,
          "Tool-routed runtime resume output."
        )
      },
      {
        name: "named-runtime",
        handler: createStaticRuntimeResumeHandler(
          `Runtime handler resumed "${tool.tool}" via metadata route.`,
          "Metadata-routed runtime resume output."
        )
      }
    ]
  });
  const resolution = resolver.resolve(tool);
  const adapter = createPendingToolContinuationAdapter({
    delayMs: 0,
    pause: async () => undefined,
    runtimeResumeResolver: resolver
  });
  const replacedParts: Array<Omit<MessageV2.ToolPart, "id" | "sessionID" | "messageID">> = [];

  assertEqual(
    resolution.matchedBy,
    "handler_name",
    "injected-runtime-resume-by-metadata: metadata route should win before tool route"
  );
  assertEqual(
    resolution.entryName,
    "named-runtime",
    "injected-runtime-resume-by-metadata: resolver should use named handler"
  );

  const result = await adapter.continue({
    tool,
    strategy: "runtime_resume",
    startedAt: Date.now(),
    replaceToolPart: async (_callID, part) => {
      replacedParts.push(part);
    }
  });

  assertEqual(
    result.outcome,
    "completed",
    "injected-runtime-resume-by-metadata: adapter should accept completed metadata-routed runtime result"
  );
  assert(
    result.summary.includes("metadata route"),
    "injected-runtime-resume-by-metadata: summary should come from metadata-routed handler"
  );
  const finalPart = replacedParts.at(-1);
  assert(finalPart !== undefined, "injected-runtime-resume-by-metadata: expected a final tool part");
  assert(finalPart.state.status === "completed", "injected-runtime-resume-by-metadata: completed state expected");
  assertEqual(
    finalPart.state.output,
    "Metadata-routed runtime resume output.",
    "injected-runtime-resume-by-metadata: metadata handler output should win over tool handler"
  );
  assertEqual(
    finalPart.state.metadata[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY],
    "named-runtime",
    "injected-runtime-resume-by-metadata: named handler metadata should be preserved"
  );
  console.log("injected-runtime-resume-by-metadata: ok");
}

async function runInjectedRuntimeResumeThroughControllerScenario() {
  const resolver = createPendingToolRuntimeResumeResolver({
    entries: [
      {
        name: "mcp-runtime",
        tool: "mcp",
        handler: createStaticRuntimeResumeHandler(
          'Runtime handler resumed "mcp" through session controller.',
          "Controller-routed runtime resume output."
        )
      }
    ]
  });
  const scenario = createScenario(
    "injected-runtime-resume-through-controller",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"controller\"}",
        strategy: "runtime_resume",
        expected: {
          status: "completed"
        },
        expectedRuntimeResume: {
          handler: "mcp-runtime",
          source: "session_local_default",
          status: "completed"
        }
      }
    ],
    {
      executionController: createInlineSessionExecutionController({
        runtimeResumeResolver: resolver
      })
    }
  );

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  assertEqual(
    resumed.info.finish,
    "stop",
    "injected-runtime-resume-through-controller: assistant finish should be stop"
  );
  const tool = getToolParts(resumed).at(0);
  assert(tool !== undefined, "injected-runtime-resume-through-controller: expected resumed tool part");
  assert(tool.state.status === "completed", "injected-runtime-resume-through-controller: tool should be completed");
  assertEqual(
    tool.state.output,
    "Controller-routed runtime resume output.",
    "injected-runtime-resume-through-controller: controller should pass resolver into continue path"
  );
  assertEqual(
    tool.state.metadata.continuation_strategy,
    "runtime_resume",
    "injected-runtime-resume-through-controller: strategy metadata should be preserved"
  );

  const statuses = await scenario.service.getSessionStatus();
  assertEqual(
    statuses[scenario.session.id]?.type,
    "idle",
    "injected-runtime-resume-through-controller: session should return to idle"
  );
  console.log("injected-runtime-resume-through-controller: ok");
}

async function runGenericRuntimeSeedHydrationScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const scenario = createScenario(
    "generic-runtime-seed-hydration",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"seed\"}",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still running in the session-local mcp runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "running_record"
        }
      }
    ],
    {
      pendingToolRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "generic-runtime-seed-hydration: expected seed callID");
  const hydratedRecord = store.get(callID);
  assert(hydratedRecord !== undefined, "generic-runtime-seed-hydration: constructor should hydrate pending runtime record");
  assertEqual(hydratedRecord.status, "pending", "generic-runtime-seed-hydration: initial hydrated record should be pending");
  assertEqual(hydratedRecord.tool, "mcp", "generic-runtime-seed-hydration: initial hydrated tool mismatch");

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  assertResumedTools(resumed, scenario.seeds, "generic-runtime-seed-hydration");
  const runningRecord = store.get(callID);
  assert(runningRecord !== undefined, "generic-runtime-seed-hydration: expected running runtime record after resume");
  assertEqual(runningRecord.status, "running", "generic-runtime-seed-hydration: resume should advance record to running");
  console.log("generic-runtime-seed-hydration: ok");
}

async function runGenericRuntimeHydrationThroughServiceScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const scenario = createScenario(
    "generic-runtime-hydration-through-service",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"hydrate\"}",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still running in the session-local mcp runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "running_record"
        }
      }
    ],
    {
      executionController: controller,
      pendingToolRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "generic-runtime-hydration-through-service: expected seed callID");
  const pendingRecord = store.get(callID);
  assert(pendingRecord !== undefined, "generic-runtime-hydration-through-service: shared store should be hydrated before resume");
  assertEqual(
    pendingRecord.status,
    "pending",
    "generic-runtime-hydration-through-service: shared store should start with pending record"
  );

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  assertResumedTools(resumed, scenario.seeds, "generic-runtime-hydration-through-service");
  const record = store.get(callID);
  assert(record !== undefined, "generic-runtime-hydration-through-service: expected hydrated runtime record");
  assertEqual(record.status, "running", "generic-runtime-hydration-through-service: hydrated record should advance to running");
  assertEqual(record.tool, "mcp", "generic-runtime-hydration-through-service: hydrated record tool mismatch");
  console.log("generic-runtime-hydration-through-service: ok");
}

async function runGenericRuntimeTerminalWritebackScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const resolver = createPendingToolRuntimeResumeResolver({
    entries: [
      {
        name: "mcp-runtime",
        tool: "mcp",
        handler: createStaticRuntimeResumeHandler(
          'Runtime handler resumed "mcp" and wrote back terminal state.',
          'Writeback runtime output.\nResumed pending inline tool "mcp" with strategy "runtime_resume".'
        )
      }
    ]
  });
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store,
    runtimeResumeResolver: resolver
  });
  const scenario = createScenario(
    "generic-runtime-terminal-writeback",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"writeback\"}",
        strategy: "runtime_resume",
        expected: {
          status: "completed"
        },
        expectedRuntimeResume: {
          source: "session_local_default",
          status: "completed",
          backing: "terminal_record",
          resolution: "terminal_record"
        }
      }
    ],
    {
      executionController: controller,
      pendingToolRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "generic-runtime-terminal-writeback: expected seed callID");

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  assertResumedTools(resumed, scenario.seeds, "generic-runtime-terminal-writeback");
  const record = store.get(callID);
  assert(record !== undefined, "generic-runtime-terminal-writeback: expected terminal record writeback");
  assertEqual(record.status, "completed", "generic-runtime-terminal-writeback: terminal record should be completed");
  assertEqual(
    record.output,
    'Writeback runtime output.\nResumed pending inline tool "mcp" with strategy "runtime_resume".',
    "generic-runtime-terminal-writeback: terminal record output mismatch"
  );
  console.log("generic-runtime-terminal-writeback: ok");
}

async function createGenericRuntimeConsumerTerminalFixture(input: {
  name: string;
  runtimeStatus: "completed" | "error" | "aborted";
  runtimeOutput?: string;
  runtimeError?: string;
  followupExpected: ExpectedToolOutcome;
}) {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const scenario = createScenario(
    input.name,
    [
      {
        tool: "mcp",
        raw: `{\"resume\":true,\"route\":\"${input.name}\"}`,
        strategy: "runtime_resume",
        expected: {
          status: input.runtimeStatus === "completed" ? "completed" : "error",
          ...(input.runtimeError ? { errorIncludes: input.runtimeError } : {})
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: input.runtimeStatus === "aborted" ? "aborted" : "completed",
          backing: "terminal_record",
          resolution: "terminal_record"
        }
      },
      {
        tool: "grep",
        raw: `grep -n ${input.name} README.md`,
        strategy: "synthetic_complete",
        expected: input.followupExpected
      }
    ],
    {
      executionController: controller,
      pendingToolRuntimeResumeStore: store
    }
  );

  const assistant = expectAssistant(
    await scenario.service.getMessage({
      sessionID: scenario.session.id,
      messageID: scenario.assistantMessageID
    }),
    `${input.name}: assistant`
  );
  const runtimeTool = getToolParts(assistant)[0];
  assert(runtimeTool !== undefined, `${input.name}: expected runtime tool`);
  store.set(
    createSessionLocalPendingToolRuntimeResumeRecord({
      sessionID: scenario.session.id,
      tool: runtimeTool,
      status: input.runtimeStatus,
      startedAt: Date.now() - 100,
      completedAt: Date.now(),
      ...(input.runtimeOutput !== undefined ? { output: input.runtimeOutput } : {}),
      ...(input.runtimeError !== undefined ? { error: input.runtimeError } : {})
    })
  );

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  return {
    scenario,
    resumed
  };
}

async function runGenericRuntimeConsumerTerminalCompletedScenario() {
  const context = "generic-runtime-consumer-terminal-completed";
  const output =
    'Store-backed consumer completion.\nResumed pending inline tool "mcp" with strategy "runtime_resume".';
  const { scenario, resumed } = await createGenericRuntimeConsumerTerminalFixture({
    name: context,
    runtimeStatus: "completed",
    runtimeOutput: output,
    followupExpected: {
      status: "completed"
    }
  });

  assertEqual(resumed.info.finish, "stop", `${context}: resumed assistant should stop`);
  assertEqual(getLatestStepFinish(resumed).reason, "stop", `${context}: step-finish reason should be stop`);
  assertToolOrder(resumed, scenario.initialCallOrder, context);
  assertResumedTools(resumed, scenario.seeds, context);
  assertContinuationSummaryLine(
    getLatestText(resumed),
    {
      kind: "tool",
      label: "mcp",
      outcome: "completed",
      resolution: "terminal_record",
      backing: "terminal_record",
      handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
      detail: "Resolved from the session-local mcp runtime store."
    },
    context
  );

  const runtimeState = await scenario.service.getPendingRuntimeToolState({
    sessionID: scenario.session.id,
    callID: scenario.initialCallOrder[0]!
  });
  assert(runtimeState !== undefined, `${context}: expected runtime query after continuation`);
  assert(runtimeState.stateKind === "runtime_record", `${context}: runtime query should resolve to runtime_record`);
  assertEqual(runtimeState.status, "completed", `${context}: runtime query should report completed terminal state`);
  assertEqual(
    runtimeState.view.progress?.latestEvent?.text,
    output,
    `${context}: runtime query should surface completed output as latest event`
  );
  console.log(`${context}: ok`);
}

async function runGenericRuntimeConsumerTerminalErrorScenario() {
  const context = "generic-runtime-consumer-terminal-error";
  const error = "Store-backed terminal runtime error.";
  const { scenario, resumed } = await createGenericRuntimeConsumerTerminalFixture({
    name: context,
    runtimeStatus: "error",
    runtimeError: error,
    followupExpected: {
      status: "completed"
    }
  });

  assertEqual(resumed.info.finish, "stop", `${context}: resumed assistant should stop`);
  assertEqual(getLatestStepFinish(resumed).reason, "stop", `${context}: step-finish reason should be stop`);
  assertToolOrder(resumed, scenario.initialCallOrder, context);
  assertResumedTools(resumed, scenario.seeds, context);
  assertContinuationSummaryLine(
    getLatestText(resumed),
    {
      kind: "tool",
      label: "mcp",
      outcome: "error",
      resolution: "terminal_record",
      backing: "terminal_record",
      handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
      detail: "Resolved from the session-local mcp runtime store as error."
    },
    context
  );

  const runtimeState = await scenario.service.getPendingRuntimeToolState({
    sessionID: scenario.session.id,
    callID: scenario.initialCallOrder[0]!
  });
  assert(runtimeState !== undefined, `${context}: expected runtime query after continuation`);
  assert(runtimeState.stateKind === "runtime_record", `${context}: runtime query should resolve to runtime_record`);
  assertEqual(runtimeState.status, "error", `${context}: runtime query should report terminal error state`);
  assertEqual(
    runtimeState.view.events.at(-1)?.category,
    "error",
    `${context}: runtime query should classify terminal error as error event`
  );
  console.log(`${context}: ok`);
}

async function runGenericRuntimeConsumerTerminalAbortedScenario() {
  const context = "generic-runtime-consumer-terminal-aborted";
  const error = "Store-backed terminal runtime abort.";
  const { scenario, resumed } = await createGenericRuntimeConsumerTerminalFixture({
    name: context,
    runtimeStatus: "aborted",
    runtimeError: error,
    followupExpected: {
      status: "error",
      errorIncludes: 'Pending inline tool "grep" was aborted during resume.'
    }
  });

  assertEqual(resumed.info.finish, "stop", `${context}: resumed assistant should stop`);
  assertEqual(getLatestStepFinish(resumed).reason, "stop", `${context}: step-finish reason should be stop`);
  assertToolOrder(resumed, scenario.initialCallOrder, context);
  assertResumedTools(resumed, scenario.seeds, context);
  const summaryText = getLatestText(resumed);
  assertContinuationSummaryLine(
    summaryText,
    {
      kind: "tool",
      label: "mcp",
      outcome: "error",
      resolution: "terminal_record",
      backing: "terminal_record",
      handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
      detail: "Resolved from the session-local mcp runtime store as aborted."
    },
    context
  );
  assertContinuationSummaryLine(
    summaryText,
    {
      kind: "tool",
      label: "grep",
      outcome: "error",
      detail: "Aborted before resume reached it."
    },
    context
  );

  const runtimeState = await scenario.service.getPendingRuntimeToolState({
    sessionID: scenario.session.id,
    callID: scenario.initialCallOrder[0]!
  });
  assert(runtimeState !== undefined, `${context}: expected runtime query after continuation`);
  assert(runtimeState.stateKind === "runtime_record", `${context}: runtime query should resolve to runtime_record`);
  assertEqual(runtimeState.status, "aborted", `${context}: runtime query should report terminal aborted state`);
  assertEqual(
    runtimeState.view.events.at(-1)?.category,
    "error",
    `${context}: runtime query should classify terminal abort detail as error event`
  );
  console.log(`${context}: ok`);
}

async function runDefaultSessionLocalResolverScenario() {
  const scenario = createScenario("default-session-local-resolver", [
    {
      tool: "mcp",
      raw: "{\"resume\":true,\"route\":\"default-session-local\"}",
      strategy: "runtime_resume",
      expected: {
        status: "error",
        errorIncludes: "still running in the session-local mcp runtime store"
      },
      expectedRuntimeResume: {
        handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
        source: "metadata",
        status: "error",
        backing: "runtime_record",
        resolution: "running_record"
      },
      metadata: {
        [PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY]: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp
      }
    }
  ]);

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  const tool = getToolParts(resumed).at(0);
  assert(tool !== undefined, "default-session-local-resolver: expected resumed tool part");
  assert(tool.state.status === "error", "default-session-local-resolver: session-local shell should still return error");
  assert(
    tool.state.error.includes("still running in the session-local mcp runtime store"),
    "default-session-local-resolver: default service assembly should hydrate and advance the session-local runtime record before resume"
  );
  assert(tool.state.metadata !== undefined, "default-session-local-resolver: expected metadata on error tool part");
  assertEqual(
    tool.state.metadata[PENDING_TOOL_RUNTIME_RESUME_HANDLER_METADATA_KEY],
    SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
    "default-session-local-resolver: handler metadata should be preserved"
  );
  console.log("default-session-local-resolver: ok");
}

async function runGenericRuntimeResumeFromStoreScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const scenario = createScenario(
    "generic-runtime-resume-from-store",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"store\"}",
        strategy: "runtime_resume",
        expected: {
          status: "completed"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "completed",
          backing: "terminal_record",
          resolution: "terminal_record"
        }
      }
    ],
    {
      executionController: controller
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "generic-runtime-resume-from-store: expected seed callID");
  store.set(
    createSessionLocalPendingToolRuntimeResumeRecord({
      sessionID: scenario.session.id,
      tool: createPendingToolPartFromBuilder({
        sessionID: scenario.session.id,
        messageID: MessageID.ascending(),
        callID,
        tool: "mcp",
        input: {
          command: "{\"resume\":true,\"route\":\"store\"}"
        },
        raw: "{\"resume\":true,\"route\":\"store\"}",
        strategy: "runtime_resume",
        metadata: {
          seed: "mcp"
        }
      }),
      status: "completed",
      startedAt: Date.now() - 100,
      completedAt: Date.now(),
      output: 'Store-backed generic runtime output.\nResumed pending inline tool "mcp" with strategy "runtime_resume".'
    })
  );

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  const tool = getToolParts(resumed).at(0);
  assert(tool !== undefined, "generic-runtime-resume-from-store: expected resumed tool part");
  assert(tool.state.status === "completed", "generic-runtime-resume-from-store: tool should complete");
  assertEqual(
    tool.state.output,
    'Store-backed generic runtime output.\nResumed pending inline tool "mcp" with strategy "runtime_resume".',
    "generic-runtime-resume-from-store: output should come from the session-local runtime store"
  );
  assertResumedTools(resumed, scenario.seeds, "generic-runtime-resume-from-store");
  console.log("generic-runtime-resume-from-store: ok");
}

async function runGenericRuntimeRunningRecordScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const scenario = createScenario(
    "generic-runtime-running-record",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"running\"}",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still running in the session-local mcp runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "running_record"
        }
      }
    ],
    {
      executionController: controller
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "generic-runtime-running-record: expected seed callID");
  store.set(
    createSessionLocalPendingToolRuntimeResumeRecord({
      sessionID: scenario.session.id,
      tool: createPendingToolPartFromBuilder({
        sessionID: scenario.session.id,
        messageID: MessageID.ascending(),
        callID,
        tool: "mcp",
        input: {
          command: "{\"resume\":true,\"route\":\"running\"}"
        },
        raw: "{\"resume\":true,\"route\":\"running\"}",
        strategy: "runtime_resume",
        metadata: {
          seed: "mcp"
        }
      }),
      status: "running",
      startedAt: Date.now() - 100
    })
  );

  const resumed = await scenario.service.promptSession(scenario.session.id, {
    parts: []
  });

  assertResumedTools(resumed, scenario.seeds, "generic-runtime-running-record");
  console.log("generic-runtime-running-record: ok");
}

async function runGenericRuntimeUpdatePartSyncScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const scenario = createScenario(
    "generic-runtime-update-part-sync",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"update-part\"}",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local mcp runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "pending_record"
        }
      }
    ],
    {
      pendingToolRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "generic-runtime-update-part-sync: expected seed callID");
  const pendingRecord = store.get(callID);
  assert(pendingRecord !== undefined, "generic-runtime-update-part-sync: expected pending runtime record");
  assertEqual(pendingRecord.status, "pending", "generic-runtime-update-part-sync: initial record should be pending");

  const assistant = expectAssistant(
    await scenario.service.getMessage({
      sessionID: scenario.session.id,
      messageID: scenario.assistantMessageID
    }),
    "generic-runtime-update-part-sync"
  );
  const tool = getToolParts(assistant)[0];
  assert(tool !== undefined, "generic-runtime-update-part-sync: expected pending tool part");

  const completedSeed = createCompletedPendingToolPart(tool, Date.now() - 100, Date.now(), "runtime_resume", {
    output: 'Updated via updatePart.\nResumed pending inline tool "mcp" with strategy "runtime_resume".',
    runtimeResumeMetadata: {
      stateStatus: "completed",
      backing: "terminal_record",
      runtimeResolution: "terminal_record"
    }
  });
  const updated = await scenario.service.updatePart({
    id: tool.id,
    sessionID: tool.sessionID,
    messageID: tool.messageID,
    ...completedSeed
  });
  assert(updated.type === "tool", "generic-runtime-update-part-sync: expected updated tool part");
  const terminalRecord = store.get(callID);
  assert(terminalRecord !== undefined, "generic-runtime-update-part-sync: expected terminal runtime record");
  assertEqual(terminalRecord.status, "completed", "generic-runtime-update-part-sync: terminal record should be completed");
  assertEqual(
    terminalRecord.output,
    'Updated via updatePart.\nResumed pending inline tool "mcp" with strategy "runtime_resume".',
    "generic-runtime-update-part-sync: terminal record output mismatch"
  );
  console.log("generic-runtime-update-part-sync: ok");
}

async function runGenericRuntimeDeletePartCleanupScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const scenario = createScenario(
    "generic-runtime-delete-part-cleanup",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"delete-part\"}",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local mcp runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "pending_record"
        }
      }
    ],
    {
      pendingToolRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "generic-runtime-delete-part-cleanup: expected seed callID");
  assert(store.get(callID) !== undefined, "generic-runtime-delete-part-cleanup: expected hydrated runtime record");

  const assistant = expectAssistant(
    await scenario.service.getMessage({
      sessionID: scenario.session.id,
      messageID: scenario.assistantMessageID
    }),
    "generic-runtime-delete-part-cleanup"
  );
  const tool = getToolParts(assistant)[0];
  assert(tool !== undefined, "generic-runtime-delete-part-cleanup: expected tool part");

  const removed = await scenario.service.deletePart({
    sessionID: tool.sessionID,
    messageID: tool.messageID,
    partID: tool.id
  });
  assertEqual(removed, true, "generic-runtime-delete-part-cleanup: deletePart should succeed");
  assertEqual(store.get(callID), undefined, "generic-runtime-delete-part-cleanup: runtime record should be cleaned up");
  console.log("generic-runtime-delete-part-cleanup: ok");
}

async function runGenericRuntimeRevertCleanupScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const scenario = createScenario(
    "generic-runtime-revert-cleanup",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"revert\"}",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local mcp runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "pending_record"
        }
      }
    ],
    {
      pendingToolRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "generic-runtime-revert-cleanup: expected seed callID");
  assert(store.get(callID) !== undefined, "generic-runtime-revert-cleanup: expected hydrated runtime record");

  const assistant = expectAssistant(
    await scenario.service.getMessage({
      sessionID: scenario.session.id,
      messageID: scenario.assistantMessageID
    }),
    "generic-runtime-revert-cleanup"
  );
  const tool = getToolParts(assistant)[0];
  assert(tool !== undefined, "generic-runtime-revert-cleanup: expected tool part");

  await scenario.service.revertSession(scenario.session.id, {
    messageID: scenario.assistantMessageID,
    partID: tool.id
  });
  await scenario.service.summarizeSession(scenario.session.id, {
    providerID: DEFAULT_MODEL.providerID,
    modelID: DEFAULT_MODEL.modelID,
    auto: false
  });

  assertEqual(store.get(callID), undefined, "generic-runtime-revert-cleanup: revert cleanup should remove runtime record");
  console.log("generic-runtime-revert-cleanup: ok");
}

async function runGenericRuntimeDeleteSessionCleanupScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const scenario = createScenario(
    "generic-runtime-delete-session-cleanup",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"delete-session\"}",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local mcp runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "pending_record"
        }
      }
    ],
    {
      pendingToolRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "generic-runtime-delete-session-cleanup: expected seed callID");
  assert(store.get(callID) !== undefined, "generic-runtime-delete-session-cleanup: expected hydrated runtime record");

  const removed = await scenario.service.deleteSession(scenario.session.id);
  assertEqual(removed, true, "generic-runtime-delete-session-cleanup: deleteSession should succeed");
  assertEqual(store.get(callID), undefined, "generic-runtime-delete-session-cleanup: deleteSession should remove runtime record");
  console.log("generic-runtime-delete-session-cleanup: ok");
}

async function runRuntimeCleanupObservabilityScenario() {
  const cleanupEvents: Array<{
    sessionID: string;
    callID: string;
    runtime: string;
    reason: string;
    tombstoned: boolean;
    queryTombstone?: boolean;
  }> = [];
  const writeBlockedEvents: Array<{
    sessionID: string;
    callID: string;
    runtime: string;
    source: string;
    reason: string;
  }> = [];
  const unsubscribeCleanup = Bus.subscribe(
    Event.RuntimeCleanup,
    (event) => {
      cleanupEvents.push(event.properties);
    },
    {
      directory: DEFAULT_DIRECTORY
    }
  );
  const unsubscribeWriteBlocked = Bus.subscribe(
    Event.RuntimeWriteBlocked,
    (event) => {
      writeBlockedEvents.push(event.properties);
    },
    {
      directory: DEFAULT_DIRECTORY
    }
  );

  try {
    const cleanupStore = createInMemorySessionLocalPendingToolRuntimeResumeStore();
    const cleanupScenario = createScenario(
      "runtime-cleanup-observability-delete-part",
      [
        {
          tool: "mcp",
          raw: "{\"resume\":true,\"route\":\"runtime-cleanup-observability-delete-part\"}",
          strategy: "runtime_resume",
          expected: {
            status: "error",
            errorIncludes: "still pending in the session-local mcp runtime store"
          },
          expectedRuntimeResume: {
            handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
            source: "session_local_default",
            status: "error",
            backing: "runtime_record",
            resolution: "pending_record"
          }
        }
      ],
      {
        pendingToolRuntimeResumeStore: cleanupStore
      }
    );
    const cleanupAssistant = expectAssistant(
      await cleanupScenario.service.getMessage({
        sessionID: cleanupScenario.session.id,
        messageID: cleanupScenario.assistantMessageID
      }),
      "runtime-cleanup-observability"
    );
    const cleanupTool = getToolParts(cleanupAssistant)[0];
    assert(cleanupTool !== undefined, "runtime-cleanup-observability: expected cleanup tool");
    const removed = await cleanupScenario.service.deletePart({
      sessionID: cleanupTool.sessionID,
      messageID: cleanupTool.messageID,
      partID: cleanupTool.id
    });
    assertEqual(removed, true, "runtime-cleanup-observability: deletePart should succeed");

    const tombstoneStore = createInMemorySessionLocalPendingToolRuntimeResumeStore();
    const tombstoneScenario = createScenario(
      "runtime-cleanup-observability-delete-session",
      [
        {
          tool: "mcp",
          raw: "{\"resume\":true,\"route\":\"runtime-cleanup-observability-delete-session\"}",
          strategy: "runtime_resume",
          expected: {
            status: "error",
            errorIncludes: "still pending in the session-local mcp runtime store"
          },
          expectedRuntimeResume: {
            handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
            source: "session_local_default",
            status: "error",
            backing: "runtime_record",
            resolution: "pending_record"
          }
        }
      ],
      {
        pendingToolRuntimeResumeStore: tombstoneStore
      }
    );
    const tombstoneCallID = tombstoneScenario.initialCallOrder[0];
    assert(tombstoneCallID !== undefined, "runtime-cleanup-observability: expected tombstone callID");
    const removedSession = await tombstoneScenario.service.deleteSession(tombstoneScenario.session.id);
    assertEqual(removedSession, true, "runtime-cleanup-observability: deleteSession should succeed");

    const blockedStore = createInMemorySessionLocalPendingToolRuntimeResumeStore();
    const blockedScenario = createScenario(
      "runtime-cleanup-observability-write-blocked",
      [
        {
          tool: "mcp",
          raw: "{\"resume\":true,\"route\":\"runtime-cleanup-observability-write-blocked\"}",
          strategy: "runtime_resume",
          expected: {
            status: "error",
            errorIncludes: "still pending in the session-local mcp runtime store"
          },
          expectedRuntimeResume: {
            handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
            source: "session_local_default",
            status: "error",
            backing: "runtime_record",
            resolution: "pending_record"
          }
        }
      ],
      {
        pendingToolRuntimeResumeStore: blockedStore
      }
    );
    const blockedCallID = blockedScenario.initialCallOrder[0];
    assert(blockedCallID !== undefined, "runtime-cleanup-observability: expected blocked callID");
    blockedStore.delete(blockedCallID);
    await blockedScenario.service.applyPendingRuntimeToolUpdate({
      sessionID: blockedScenario.session.id,
      callID: blockedCallID,
      status: "running"
    });

    const deletePartCleanupEvent = cleanupEvents.find(
      (event) =>
        event.sessionID === cleanupScenario.session.id &&
        event.callID === cleanupTool.callID &&
        event.runtime === "tool" &&
        event.reason === "delete_part"
    );
    assert(deletePartCleanupEvent !== undefined, "runtime-cleanup-observability: expected cleanup event for deletePart");
    assertEqual(deletePartCleanupEvent.tombstoned, true, "runtime-cleanup-observability: deletePart cleanup should be tombstoned");

    const deleteSessionCleanupEvent = cleanupEvents.find(
      (event) =>
        event.sessionID === tombstoneScenario.session.id &&
        event.callID === tombstoneCallID &&
        event.runtime === "tool" &&
        event.reason === "delete_session"
    );
    assert(deleteSessionCleanupEvent !== undefined, "runtime-cleanup-observability: expected cleanup event for deleteSession");
    assertEqual(
      deleteSessionCleanupEvent.queryTombstone,
      true,
      "runtime-cleanup-observability: deleteSession cleanup should record query tombstone evidence"
    );

    const writeBlockedEvent = writeBlockedEvents.find(
      (event) =>
        event.sessionID === blockedScenario.session.id &&
        event.callID === blockedCallID &&
        event.runtime === "tool" &&
        event.source === "tool_record"
    );
    assert(writeBlockedEvent !== undefined, "runtime-cleanup-observability: expected write-blocked event");
    assertEqual(
      writeBlockedEvent.reason,
      "cleanup_tombstone",
      "runtime-cleanup-observability: write-blocked event should explain cleanup tombstone cause"
    );
  } finally {
    unsubscribeCleanup();
    unsubscribeWriteBlocked();
  }

  console.log("runtime-cleanup-observability: ok");
}

async function runRuntimeToolQueryContractFreezeScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const scenario = createScenario(
    "runtime-tool-query-contract-freeze",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"runtime-tool-query-contract-freeze\"}",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local mcp runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "pending_record"
        }
      }
    ],
    {
      pendingToolRuntimeResumeStore: store
    }
  );
  const routes = createSessionRouteModule(createSessionRouteHandlersFromService(scenario.service));
  const assistant = expectAssistant(
    await scenario.service.getMessage({
      sessionID: scenario.session.id,
      messageID: scenario.assistantMessageID
    }),
    "runtime-tool-query-contract-freeze"
  );
  const tool = getToolParts(assistant)[0];
  assert(tool !== undefined, "runtime-tool-query-contract-freeze: expected pending runtime tool");

  const removed = await scenario.service.deleteMessage({
    sessionID: tool.sessionID,
    messageID: tool.messageID
  });
  assertEqual(removed, true, "runtime-tool-query-contract-freeze: deleteMessage should succeed");

  const serviceState = await scenario.service.getPendingRuntimeToolState({
    sessionID: scenario.session.id,
    callID: tool.callID
  });
  assertEqual(
    serviceState,
    undefined,
    "runtime-tool-query-contract-freeze: service missing state should stay undefined after cleanup"
  );
  const routeResult = await routes.RuntimeToolState.execute({
    params: {
      sessionID: scenario.session.id,
      callID: tool.callID
    }
  });
  assertEqual(
    routeResult.body,
    null,
    "runtime-tool-query-contract-freeze: route missing state should normalize to null after cleanup"
  );

  const blocked = store.write(
    createSessionLocalPendingToolRuntimeResumeRecord({
      sessionID: scenario.session.id,
      tool,
      status: "running",
      startedAt: Date.now() - 100
    })
  );
  assertEqual(
    blocked,
    false,
    "runtime-tool-query-contract-freeze: cleanup tombstone should block live writeback via store.write"
  );
  assertEqual(
    store.get(tool.callID),
    undefined,
    "runtime-tool-query-contract-freeze: blocked live writeback should not resurrect runtime state"
  );
  const serviceStateAfterBlocked = await scenario.service.getPendingRuntimeToolState({
    sessionID: scenario.session.id,
    callID: tool.callID
  });
  assertEqual(
    serviceStateAfterBlocked,
    undefined,
    "runtime-tool-query-contract-freeze: blocked live writeback should preserve service undefined semantics"
  );
  const routeResultAfterBlocked = await routes.RuntimeToolState.execute({
    params: {
      sessionID: scenario.session.id,
      callID: tool.callID
    }
  });
  assertEqual(
    routeResultAfterBlocked.body,
    null,
    "runtime-tool-query-contract-freeze: blocked live writeback should preserve route null semantics"
  );
  console.log("runtime-tool-query-contract-freeze: ok");
}

async function runForkSessionRuntimeIdentityScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const session = createSessionInfo("fork-session-runtime-identity");
  const subtask = createSubtaskSeed({
    sessionID: session.id,
    messageID: MessageID.ascending(),
    prompt: "Inspect fork runtime identity.",
    description: "Fork runtime subtask",
    agent: DEFAULT_AGENT
  });
  const taskCallID = `call_${PartID.ascending()}`;
  const mcpCallID = `call_${PartID.ascending()}`;

  const seeded = createSeededMixedResumeService({
    name: "fork-session-runtime-identity",
    session,
    userParts: [subtask],
    assistantParts: [
      createPendingTaskToolPart({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: taskCallID,
        subtask
      }),
      createPendingToolPartFromBuilder({
        sessionID: session.id,
        messageID: MessageID.ascending(),
        callID: mcpCallID,
        tool: "mcp",
        input: {
          command: "{\"resume\":true,\"route\":\"fork\"}"
        },
        raw: "{\"resume\":true,\"route\":\"fork\"}",
        strategy: "runtime_resume",
        metadata: {
          seed: "mcp"
        }
      })
    ],
    executionController: controller,
    pendingToolRuntimeResumeStore: store
  });

  const originalRecord = store.get(mcpCallID);
  assert(originalRecord !== undefined, "fork-session-runtime-identity: expected original runtime record");
  assertEqual(originalRecord.sessionID, seeded.session.id, "fork-session-runtime-identity: original record session mismatch");

  const forkedSession = await seeded.service.forkSession(seeded.session.id, {});
  const messagesPage = await seeded.service.listMessages(forkedSession.id, {});
  const forkedMessages = messagesPage.body;
  const forkedUser = forkedMessages.find(
    (message): message is MessageV2.WithParts & { info: MessageV2.User } => message.info.role === "user"
  );
  const forkedAssistant = forkedMessages.find(
    (message): message is MessageV2.AssistantWithParts => message.info.role === "assistant"
  );

  assert(forkedUser !== undefined, "fork-session-runtime-identity: expected forked user message");
  assert(forkedAssistant !== undefined, "fork-session-runtime-identity: expected forked assistant message");
  assertEqual(
    forkedAssistant.info.parentID,
    forkedUser.info.id,
    "fork-session-runtime-identity: forked assistant parent should point at forked user"
  );

  const forkedSubtask = forkedUser.parts.find((part): part is MessageV2.SubtaskPart => part.type === "subtask");
  const forkedTaskTool = getToolParts(forkedAssistant).find((part) => part.tool === "task");
  const forkedMcpTool = getToolParts(forkedAssistant).find((part) => part.tool === "mcp");

  assert(forkedSubtask !== undefined, "fork-session-runtime-identity: expected forked subtask part");
  assert(forkedTaskTool !== undefined, "fork-session-runtime-identity: expected forked task tool");
  assert(forkedMcpTool !== undefined, "fork-session-runtime-identity: expected forked mcp tool");
  assert(
    forkedTaskTool.callID !== taskCallID,
    "fork-session-runtime-identity: task tool callID should be remapped for fork"
  );
  assert(
    forkedMcpTool.callID !== mcpCallID,
    "fork-session-runtime-identity: mcp tool callID should be remapped for fork"
  );
  assertEqual(
    forkedTaskTool.state.input.subtask_part_id,
    forkedSubtask.id,
    "fork-session-runtime-identity: forked task tool should point to forked subtask part"
  );

  const forkedRuntimeState =
    forkedMcpTool.metadata?.[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY] ??
    getContinuationMetadata(forkedMcpTool)?.[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
  assert(forkedRuntimeState !== undefined, "fork-session-runtime-identity: expected forked runtime state metadata");
  assert(typeof forkedRuntimeState === "object", "fork-session-runtime-identity: runtime state metadata should be object");
  assertEqual(
    (forkedRuntimeState as Record<string, unknown>).callID,
    forkedMcpTool.callID,
    "fork-session-runtime-identity: runtime state callID should track forked tool callID"
  );

  const forkedRecord = store.get(forkedMcpTool.callID);
  assert(forkedRecord !== undefined, "fork-session-runtime-identity: expected forked runtime record hydration");
  assertEqual(forkedRecord.sessionID, forkedSession.id, "fork-session-runtime-identity: forked runtime record session mismatch");
  assert(store.get(mcpCallID) !== undefined, "fork-session-runtime-identity: original runtime record should remain");
  console.log("fork-session-runtime-identity: ok");
}

async function runForkDeletePartCleanupIsolationScenario() {
  const originalCleanup = await createForkedPendingRuntimeIsolationFixture("fork-delete-part-cleanup-original");
  const removedOriginal = await originalCleanup.service.deletePart({
    sessionID: originalCleanup.original.session.id,
    messageID: originalCleanup.original.messageID,
    partID: originalCleanup.original.tool.id
  });
  assertEqual(removedOriginal, true, "fork-delete-part-cleanup-original: deletePart should succeed on original session");
  assertEqual(
    originalCleanup.store.get(originalCleanup.original.tool.callID),
    undefined,
    "fork-delete-part-cleanup-original: original runtime record should be removed"
  );
  await assertForkedRuntimeStillPresent(originalCleanup, "fork-delete-part-cleanup-original");

  const forkedCleanup = await createForkedPendingRuntimeIsolationFixture("fork-delete-part-cleanup-forked");
  const removedForked = await forkedCleanup.service.deletePart({
    sessionID: forkedCleanup.forked.session.id,
    messageID: forkedCleanup.forked.messageID,
    partID: forkedCleanup.forked.tool.id
  });
  assertEqual(removedForked, true, "fork-delete-part-cleanup-forked: deletePart should succeed on forked session");
  assertEqual(
    forkedCleanup.store.get(forkedCleanup.forked.tool.callID),
    undefined,
    "fork-delete-part-cleanup-forked: forked runtime record should be removed"
  );
  await assertOriginalRuntimeStillPresent(forkedCleanup, "fork-delete-part-cleanup-forked");
  console.log("fork-delete-part-cleanup-isolation: ok");
}

async function runForkDeleteMessageCleanupIsolationScenario() {
  const originalCleanup = await createForkedPendingRuntimeIsolationFixture("fork-delete-message-cleanup-original");
  const removedOriginal = await originalCleanup.service.deleteMessage({
    sessionID: originalCleanup.original.session.id,
    messageID: originalCleanup.original.messageID
  });
  assertEqual(removedOriginal, true, "fork-delete-message-cleanup-original: deleteMessage should succeed on original session");
  assertEqual(
    originalCleanup.store.get(originalCleanup.original.tool.callID),
    undefined,
    "fork-delete-message-cleanup-original: original runtime record should be removed"
  );
  await assertForkedRuntimeStillPresent(originalCleanup, "fork-delete-message-cleanup-original");

  const forkedCleanup = await createForkedPendingRuntimeIsolationFixture("fork-delete-message-cleanup-forked");
  const removedForked = await forkedCleanup.service.deleteMessage({
    sessionID: forkedCleanup.forked.session.id,
    messageID: forkedCleanup.forked.messageID
  });
  assertEqual(removedForked, true, "fork-delete-message-cleanup-forked: deleteMessage should succeed on forked session");
  assertEqual(
    forkedCleanup.store.get(forkedCleanup.forked.tool.callID),
    undefined,
    "fork-delete-message-cleanup-forked: forked runtime record should be removed"
  );
  await assertOriginalRuntimeStillPresent(forkedCleanup, "fork-delete-message-cleanup-forked");
  console.log("fork-delete-message-cleanup-isolation: ok");
}

async function runForkRevertCleanupIsolationScenario() {
  const originalCleanup = await createForkedPendingRuntimeIsolationFixture("fork-revert-cleanup-original");
  await originalCleanup.service.revertSession(originalCleanup.original.session.id, {
    messageID: originalCleanup.original.messageID,
    partID: originalCleanup.original.tool.id
  });
  await originalCleanup.service.summarizeSession(originalCleanup.original.session.id, {
    providerID: DEFAULT_MODEL.providerID,
    modelID: DEFAULT_MODEL.modelID,
    auto: false
  });
  assertEqual(
    originalCleanup.store.get(originalCleanup.original.tool.callID),
    undefined,
    "fork-revert-cleanup-original: original runtime record should be removed after revert cleanup"
  );
  await assertForkedRuntimeStillPresent(originalCleanup, "fork-revert-cleanup-original");

  const forkedCleanup = await createForkedPendingRuntimeIsolationFixture("fork-revert-cleanup-forked");
  await forkedCleanup.service.revertSession(forkedCleanup.forked.session.id, {
    messageID: forkedCleanup.forked.messageID,
    partID: forkedCleanup.forked.tool.id
  });
  await forkedCleanup.service.summarizeSession(forkedCleanup.forked.session.id, {
    providerID: DEFAULT_MODEL.providerID,
    modelID: DEFAULT_MODEL.modelID,
    auto: false
  });
  assertEqual(
    forkedCleanup.store.get(forkedCleanup.forked.tool.callID),
    undefined,
    "fork-revert-cleanup-forked: forked runtime record should be removed after revert cleanup"
  );
  await assertOriginalRuntimeStillPresent(forkedCleanup, "fork-revert-cleanup-forked");
  console.log("fork-revert-cleanup-isolation: ok");
}

async function runForkDeleteSessionCleanupIsolationScenario() {
  const originalCleanup = await createForkedPendingRuntimeIsolationFixture("fork-delete-session-cleanup-original");
  const removedOriginal = await originalCleanup.service.deleteSession(originalCleanup.original.session.id);
  assertEqual(removedOriginal, true, "fork-delete-session-cleanup-original: deleteSession should succeed on original session");
  assertEqual(
    originalCleanup.store.get(originalCleanup.original.tool.callID),
    undefined,
    "fork-delete-session-cleanup-original: original runtime record should be removed"
  );
  await assertForkedRuntimeStillPresent(originalCleanup, "fork-delete-session-cleanup-original");

  const forkedCleanup = await createForkedPendingRuntimeIsolationFixture("fork-delete-session-cleanup-forked");
  const removedForked = await forkedCleanup.service.deleteSession(forkedCleanup.forked.session.id);
  assertEqual(removedForked, true, "fork-delete-session-cleanup-forked: deleteSession should succeed on forked session");
  assertEqual(
    forkedCleanup.store.get(forkedCleanup.forked.tool.callID),
    undefined,
    "fork-delete-session-cleanup-forked: forked runtime record should be removed"
  );
  await assertOriginalRuntimeStillPresent(forkedCleanup, "fork-delete-session-cleanup-forked");
  console.log("fork-delete-session-cleanup-isolation: ok");
}

async function createForkedPendingRuntimeIsolationFixture(name: string) {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const controller = createInlineSessionExecutionController({
    pendingToolRuntimeResumeStore: store
  });
  const scenario = createScenario(
    name,
    [
      {
        tool: "mcp",
        raw: `{\"resume\":true,\"route\":\"${name}\"}`,
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local mcp runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "pending_record"
        }
      }
    ],
    {
      executionController: controller,
      pendingToolRuntimeResumeStore: store
    }
  );
  const originalAssistant = expectAssistant(
    await scenario.service.getMessage({
      sessionID: scenario.session.id,
      messageID: scenario.assistantMessageID
    }),
    `${name}: original assistant`
  );
  const originalTool = getToolParts(originalAssistant)[0];
  assert(originalTool !== undefined, `${name}: expected original runtime tool`);
  const forkedSession = await scenario.service.forkSession(scenario.session.id, {});
  const forkedMessages = (await scenario.service.listMessages(forkedSession.id, { limit: 0 })).body;
  const forkedAssistant = forkedMessages.find(
    (message): message is MessageV2.AssistantWithParts => message.info.role === "assistant"
  );
  assert(forkedAssistant !== undefined, `${name}: expected forked assistant message`);
  const forkedTool = getToolParts(forkedAssistant)[0];
  assert(forkedTool !== undefined, `${name}: expected forked runtime tool`);
  assert(
    forkedTool.callID !== originalTool.callID,
    `${name}: forked runtime callID should differ from original callID`
  );

  return {
    service: scenario.service,
    store,
    original: {
      session: scenario.session,
      messageID: scenario.assistantMessageID,
      tool: originalTool
    },
    forked: {
      session: forkedSession,
      messageID: forkedAssistant.info.id,
      tool: forkedTool
    }
  };
}

async function assertForkedRuntimeStillPresent(
  fixture: Awaited<ReturnType<typeof createForkedPendingRuntimeIsolationFixture>>,
  context: string
) {
  const record = fixture.store.get(fixture.forked.tool.callID);
  assert(record !== undefined, `${context}: forked runtime record should remain`);
  assertEqual(record.sessionID, fixture.forked.session.id, `${context}: forked runtime record session mismatch`);
  const state = await fixture.service.getPendingRuntimeToolState({
    sessionID: fixture.forked.session.id,
    callID: fixture.forked.tool.callID
  });
  assert(state !== undefined, `${context}: forked runtime query should remain available`);
  assertEqual(state.callID, fixture.forked.tool.callID, `${context}: forked runtime query callID mismatch`);
}

async function assertOriginalRuntimeStillPresent(
  fixture: Awaited<ReturnType<typeof createForkedPendingRuntimeIsolationFixture>>,
  context: string
) {
  const record = fixture.store.get(fixture.original.tool.callID);
  assert(record !== undefined, `${context}: original runtime record should remain`);
  assertEqual(record.sessionID, fixture.original.session.id, `${context}: original runtime record session mismatch`);
  const state = await fixture.service.getPendingRuntimeToolState({
    sessionID: fixture.original.session.id,
    callID: fixture.original.tool.callID
  });
  assert(state !== undefined, `${context}: original runtime query should remain available`);
  assertEqual(state.callID, fixture.original.tool.callID, `${context}: original runtime query callID mismatch`);
}

async function runGenericRuntimeServiceUpdateScenario() {
  const store = createInMemorySessionLocalPendingToolRuntimeResumeStore();
  const scenario = createScenario(
    "generic-runtime-service-update",
    [
      {
        tool: "mcp",
        raw: "{\"resume\":true,\"route\":\"service-update\"}",
        strategy: "runtime_resume",
        expected: {
          status: "error",
          errorIncludes: "still pending in the session-local mcp runtime store"
        },
        expectedRuntimeResume: {
          handler: SessionLocalPendingToolRuntimeResumeHandlerName.Mcp,
          source: "session_local_default",
          status: "error",
          backing: "runtime_record",
          resolution: "pending_record"
        }
      }
    ],
    {
      pendingToolRuntimeResumeStore: store
    }
  );

  const callID = scenario.initialCallOrder[0];
  assert(callID !== undefined, "generic-runtime-service-update: expected seed callID");
  assert(store.get(callID) !== undefined, "generic-runtime-service-update: expected pending runtime record");

  const runningPart = await scenario.service.applyPendingRuntimeToolUpdate({
    sessionID: scenario.session.id,
    callID,
    status: "running"
  });
  assertEqual(runningPart.state.status, "running", "generic-runtime-service-update: service should move tool to running");
  const runningRecord = store.get(callID);
  assert(runningRecord !== undefined, "generic-runtime-service-update: expected running runtime record");
  assertEqual(runningRecord.status, "running", "generic-runtime-service-update: runtime record should be running");

  const completedPart = await scenario.service.applyPendingRuntimeToolUpdate({
    sessionID: scenario.session.id,
    callID,
    status: "completed",
    output: 'Service-updated runtime output.\nResumed pending inline tool "mcp" with strategy "runtime_resume".'
  });
  assertEqual(completedPart.state.status, "completed", "generic-runtime-service-update: service should move tool to completed");
  if (completedPart.state.status !== "completed") {
    throw new Error("generic-runtime-service-update: expected completed tool state");
  }
  assertEqual(
    completedPart.state.output,
    'Service-updated runtime output.\nResumed pending inline tool "mcp" with strategy "runtime_resume".',
    "generic-runtime-service-update: completed tool output mismatch"
  );
  const terminalRecord = store.get(callID);
  assert(terminalRecord !== undefined, "generic-runtime-service-update: expected terminal runtime record");
  assertEqual(terminalRecord.status, "completed", "generic-runtime-service-update: terminal record should be completed");
  assertEqual(
    terminalRecord.output,
    'Service-updated runtime output.\nResumed pending inline tool "mcp" with strategy "runtime_resume".',
    "generic-runtime-service-update: terminal runtime output mismatch"
  );
  console.log("generic-runtime-service-update: ok");
}

function createScenario(
  name: string,
  seeds: PendingToolSeed[],
  options: {
    executionController?: SessionExecutionController;
    pendingToolRuntimeResumeStore?: SessionLocalPendingToolRuntimeResumeStore;
    pendingShellRuntimeResumeStore?: ReturnType<typeof createInMemorySessionLocalPendingShellRuntimeResumeStore>;
  } = {}
): SeededScenario {
  const now = Date.now();
  const sessionID = SessionID.descending();
  const userMessageID = MessageID.ascending();
  const assistantMessageID = MessageID.ascending();
  const session: Session.Info = {
    id: sessionID,
    slug: `smoke-${name}`,
    projectID: ProjectID.global,
    directory: DEFAULT_DIRECTORY,
    title: `Smoke ${name}`,
    version: "pending-tool-continuation-smoke",
    time: {
      created: now,
      updated: now
    }
  };

  const userMessage: MessageV2.WithParts = {
    info: {
      id: userMessageID,
      sessionID,
      role: "user",
      time: {
        created: now
      },
      agent: DEFAULT_AGENT,
      model: {
        providerID: DEFAULT_MODEL.providerID,
        modelID: DEFAULT_MODEL.modelID
      }
    },
    parts: [
      {
        id: PartID.ascending(),
        sessionID,
        messageID: userMessageID,
        type: "text",
        text: `Resume pending tools for ${name}`,
        synthetic: true,
        time: {
          start: now,
          end: now
        }
      }
    ]
  };

  const toolParts = seeds.map((seed) => createPendingToolPart(sessionID, assistantMessageID, seed));
  const assistantMessage: MessageV2.AssistantWithParts = {
    info: {
      id: assistantMessageID,
      sessionID,
      role: "assistant",
      time: {
        created: now + 1
      },
      parentID: userMessageID,
      modelID: DEFAULT_MODEL.modelID,
      providerID: DEFAULT_MODEL.providerID,
      mode: DEFAULT_AGENT,
      agent: DEFAULT_AGENT,
      path: {
        cwd: DEFAULT_DIRECTORY,
        root: DEFAULT_DIRECTORY
      },
      cost: 0,
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cache: {
          read: 0,
          write: 0
        }
      },
      finish: "tool-calls"
    },
    parts: toolParts
  };

  return {
    service: new InMemorySessionRouteService({
      executionController: options.executionController,
      pendingToolRuntimeResumeStore: options.pendingToolRuntimeResumeStore,
      pendingShellRuntimeResumeStore: options.pendingShellRuntimeResumeStore,
      seeds: [
        {
          session,
          messages: [userMessage, assistantMessage]
        }
      ]
    }),
    session,
    assistantMessageID,
    seeds,
    initialCallOrder: toolParts.map((part) => part.callID)
  };
}

function createSeededShellResumeService(input: {
  name: string;
  session: Session.Info;
  callID: string;
  command: string;
  executionController: SessionExecutionController;
}) {
  return createSeededShellResumeServiceFromCalls({
    name: input.name,
    session: input.session,
    pendingCalls: [
      {
        callID: input.callID,
        command: input.command
      }
    ],
    executionController: input.executionController
  });
}

function createSeededMixedResumeService(input: {
  name: string;
  session: Session.Info;
  userParts: MessageV2.Part[];
  assistantParts: MessageV2.Part[];
  executionController: SessionExecutionController;
  pendingToolRuntimeResumeStore?: SessionLocalPendingToolRuntimeResumeStore;
}) {
  const now = Date.now();
  const userMessageID = MessageID.ascending();
  const assistantMessageID = MessageID.ascending();

  const userMessage: MessageV2.WithParts = {
    info: {
      id: userMessageID,
      sessionID: input.session.id,
      role: "user",
      time: {
        created: now
      },
      agent: DEFAULT_AGENT,
      model: {
        providerID: DEFAULT_MODEL.providerID,
        modelID: DEFAULT_MODEL.modelID
      }
    },
    parts: [
      {
        id: PartID.ascending(),
        sessionID: input.session.id,
        messageID: userMessageID,
        type: "text",
        text: `Resume mixed seeded queue for ${input.name}`,
        synthetic: true,
        time: {
          start: now,
          end: now
        }
      },
      ...input.userParts.map((part) => ({
        ...part,
        sessionID: input.session.id,
        messageID: userMessageID
      }))
    ]
  };

  const assistantMessage: MessageV2.AssistantWithParts = {
    info: {
      id: assistantMessageID,
      sessionID: input.session.id,
      role: "assistant",
      time: {
        created: now + 1
      },
      parentID: userMessageID,
      modelID: DEFAULT_MODEL.modelID,
      providerID: DEFAULT_MODEL.providerID,
      mode: DEFAULT_AGENT,
      agent: DEFAULT_AGENT,
      path: {
        cwd: DEFAULT_DIRECTORY,
        root: DEFAULT_DIRECTORY
      },
      cost: 0,
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cache: {
          read: 0,
          write: 0
        }
      },
      finish: "tool-calls"
    },
    parts: input.assistantParts.map((part) => ({
      ...part,
      sessionID: input.session.id,
      messageID: assistantMessageID
    })) as MessageV2.Part[]
  };

  return {
    session: input.session,
    assistantMessageID,
    service: new InMemorySessionRouteService({
      executionController: input.executionController,
      pendingToolRuntimeResumeStore: input.pendingToolRuntimeResumeStore,
      seeds: [
        {
          session: cloneSessionInfo(input.session),
          messages: [userMessage, assistantMessage]
        }
      ]
    })
  };
}

function createSeededShellResumeServiceFromCalls(input: {
  name: string;
  session: Session.Info;
  pendingCalls: Array<{
    callID: string;
    command: string;
  }>;
  executionController: SessionExecutionController;
}) {
  const now = Date.now();
  const userMessageID = MessageID.ascending();
  const assistantMessageID = MessageID.ascending();

  const userMessage: MessageV2.WithParts = {
    info: {
      id: userMessageID,
      sessionID: input.session.id,
      role: "user",
      time: {
        created: now
      },
      agent: DEFAULT_AGENT,
      model: {
        providerID: DEFAULT_MODEL.providerID,
        modelID: DEFAULT_MODEL.modelID
      }
    },
    parts: [
      {
        id: PartID.ascending(),
        sessionID: input.session.id,
        messageID: userMessageID,
        type: "text",
        text: `Resume seeded shell for ${input.name}`,
        synthetic: true,
        time: {
          start: now,
          end: now
        }
      }
    ]
  };

  const assistantMessage: MessageV2.AssistantWithParts = {
    info: {
      id: assistantMessageID,
      sessionID: input.session.id,
      role: "assistant",
      time: {
        created: now + 1
      },
      parentID: userMessageID,
      modelID: DEFAULT_MODEL.modelID,
      providerID: DEFAULT_MODEL.providerID,
      mode: DEFAULT_AGENT,
      agent: DEFAULT_AGENT,
      path: {
        cwd: DEFAULT_DIRECTORY,
        root: DEFAULT_DIRECTORY
      },
      cost: 0,
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cache: {
          read: 0,
          write: 0
        }
      },
      finish: "tool-calls"
    },
    parts: [
      ...input.pendingCalls.map((pendingCall) =>
        createPendingLocalShellToolPart({
          sessionID: input.session.id,
          messageID: assistantMessageID,
          command: pendingCall.command,
          strategy: "runtime_resume",
          callID: pendingCall.callID,
          metadata: {
            cwd: DEFAULT_DIRECTORY,
            seed: "bash"
          }
        })
      )
    ]
  };

  return {
    session: input.session,
    assistantMessageID,
    service: new InMemorySessionRouteService({
      executionController: input.executionController,
      seeds: [
        {
          session: cloneSessionInfo(input.session),
          messages: [userMessage, assistantMessage]
        }
      ]
    })
  };
}

function storeTerminalShellRuntimeRecord(
  store: {
    set(record: Parameters<ReturnType<typeof createInMemorySessionLocalPendingShellRuntimeResumeStore>["set"]>[0]): void;
  },
  sessionID: SessionID,
  callID: string,
  command: string,
  output: string
) {
  store.set(
    createSessionLocalPendingShellRuntimeResumeRecord({
      sessionID,
      state: {
        scope: "session_local",
        kind: "shell",
        tool: "bash",
        callID,
        command,
        cwd: DEFAULT_DIRECTORY,
        handler: SessionLocalPendingToolRuntimeResumeHandlerName.Bash,
        source: "session_local_default",
        status: "completed",
        backing: "terminal_record"
      } satisfies PendingShellRuntimeResumeState,
      completedAt: Date.now(),
      output
    })
  );
}

function createSessionInfo(name: string): Session.Info {
  const now = Date.now();
  return {
    id: SessionID.descending(),
    slug: `smoke-${name}`,
    projectID: ProjectID.global,
    directory: DEFAULT_DIRECTORY,
    title: `Smoke ${name}`,
    version: "pending-tool-continuation-smoke",
    time: {
      created: now,
      updated: now
    }
  };
}

function createSubtaskSeed(input: {
  sessionID: SessionID;
  messageID: MessageID;
  prompt: string;
  description: string;
  agent: string;
  command?: string;
}) {
  return {
    id: PartID.ascending(),
    sessionID: input.sessionID,
    messageID: input.messageID,
    type: "subtask",
    prompt: input.prompt,
    description: input.description,
    agent: input.agent,
    ...(input.command ? { command: input.command } : {})
  } satisfies MessageV2.SubtaskPart;
}

function createPendingTaskToolPart(input: {
  sessionID: SessionID;
  messageID: MessageID;
  callID: string;
  subtask: MessageV2.SubtaskPart;
}) {
  return {
    id: PartID.ascending(),
    sessionID: input.sessionID,
    messageID: input.messageID,
    type: "tool",
    callID: input.callID,
    tool: "task",
    state: {
      status: "pending",
      input: {
        prompt: input.subtask.prompt,
        description: input.subtask.description,
        subagent_type: input.subtask.agent,
        command: input.subtask.command,
        subtask_part_id: input.subtask.id
      },
      raw: input.subtask.prompt
    }
  } satisfies MessageV2.ToolPart;
}

function cloneSessionInfo(session: Session.Info): Session.Info {
  return {
    ...session,
    time: {
      ...session.time
    }
  };
}

function createPendingToolPart(
  sessionID: SessionID,
  messageID: MessageID,
  seed: PendingToolSeed
): MessageV2.ToolPart {
  if (seed.tool === "bash") {
    return createPendingLocalShellToolPart({
      sessionID,
      messageID,
      command: seed.raw,
      strategy: seed.strategy,
      callID: `call_${PartID.ascending()}`,
      metadata: {
        cwd: DEFAULT_DIRECTORY,
        seed: seed.tool,
        ...(seed.metadata ?? {})
      }
    });
  }

  return createPendingToolPartFromBuilder({
    sessionID,
    messageID,
    callID: `call_${PartID.ascending()}`,
    tool: seed.tool,
    input: {
      command: seed.raw
    },
    raw: seed.raw,
    strategy: seed.strategy,
    metadata: {
      seed: seed.tool,
      ...(seed.metadata ?? {})
    }
  });
}

function createStaticRuntimeResumeHandler(summary: string, output: string) {
  return {
    async resume() {
      return {
        summary,
        aborted: false,
        outcome: "completed" as const,
        output
      };
    }
  };
}

function assertToolOrder(message: MessageV2.AssistantWithParts, expectedCallOrder: string[], context: string) {
  const actualCallOrder = getToolParts(message).map((part) => part.callID);
  assertEqual(
    actualCallOrder.join(","),
    expectedCallOrder.join(","),
    `${context}: tool call order should remain stable across continuation`
  );
}

function assertResumedTools(message: MessageV2.AssistantWithParts, seeds: PendingToolSeed[], context: string) {
  const tools = getToolParts(message);
  assertEqual(tools.length, seeds.length, `${context}: tool count mismatch`);

  tools.forEach((tool, index) => {
    const seed = seeds[index];
    assert(seed !== undefined, `${context}: missing seed for tool index ${index}`);
    assertEqual(tool.tool, seed.tool, `${context}: unexpected tool at index ${index}`);
    assertEqual(tool.state.status, seed.expected.status, `${context}: unexpected tool status for ${seed.tool}`);

    const metadata = getContinuationMetadata(tool);
    assert(metadata !== undefined, `${context}: expected continuation metadata for ${seed.tool}`);
    assertEqual(
      metadata.continuation_strategy,
      seed.strategy,
      `${context}: strategy metadata mismatch for ${seed.tool}`
    );
    assertEqual(metadata.raw, seed.raw, `${context}: raw metadata mismatch for ${seed.tool}`);
    assertEqual(metadata.seed, seed.tool, `${context}: custom metadata mismatch for ${seed.tool}`);
    if (seed.expectedRuntimeResume) {
      const resumeState = metadata[PENDING_TOOL_RUNTIME_RESUME_STATE_METADATA_KEY];
      assert(resumeState !== undefined, `${context}: expected runtime_resume_state metadata for ${seed.tool}`);
      assert(typeof resumeState === "object", `${context}: runtime_resume_state should be an object for ${seed.tool}`);
      const value = resumeState as Record<string, unknown>;

      if (seed.expectedRuntimeResume.handler) {
        assertEqual(
          value.handler,
          seed.expectedRuntimeResume.handler,
          `${context}: runtime resume handler mismatch for ${seed.tool}`
        );
      }

      if (seed.expectedRuntimeResume.source) {
        assertEqual(
          value.source,
          seed.expectedRuntimeResume.source,
          `${context}: runtime resume source mismatch for ${seed.tool}`
        );
      }

      if (seed.expectedRuntimeResume.status) {
        assertEqual(
          value.status,
          seed.expectedRuntimeResume.status,
          `${context}: runtime resume state mismatch for ${seed.tool}`
        );
      }

      if (seed.expectedRuntimeResume.backing) {
        assertEqual(
          value.backing,
          seed.expectedRuntimeResume.backing,
          `${context}: runtime resume backing mismatch for ${seed.tool}`
        );
      }

      if (seed.expectedRuntimeResume.resolution) {
        assertEqual(
          value.resolution,
          seed.expectedRuntimeResume.resolution,
          `${context}: runtime resume resolution mismatch for ${seed.tool}`
        );
      }
    }

    if (seed.expected.status === "completed") {
      assert(tool.state.status === "completed", `${context}: ${seed.tool} should be completed`);
      assert(
        tool.state.output.includes(`strategy "${seed.strategy}"`),
        `${context}: completed output should mention strategy for ${seed.tool}`
      );
      return;
    }

    assert(tool.state.status === "error", `${context}: ${seed.tool} should be error`);
    if (seed.expected.errorIncludes) {
      assert(
        tool.state.error.includes(seed.expected.errorIncludes),
        `${context}: expected error to include "${seed.expected.errorIncludes}" for ${seed.tool}`
      );
    }
  });
}

function getToolParts(message: MessageV2.AssistantWithParts) {
  return message.parts.filter((part): part is MessageV2.ToolPart => part.type === "tool");
}

function getLatestStepFinish(message: MessageV2.AssistantWithParts) {
  const stepFinish = [...message.parts]
    .reverse()
    .find((part): part is MessageV2.StepFinishPart => part.type === "step-finish");
  assert(stepFinish !== undefined, "expected a step-finish part");
  return stepFinish;
}

function getLatestReasoningText(message: MessageV2.AssistantWithParts) {
  const reasoning = [...message.parts]
    .reverse()
    .find((part): part is MessageV2.ReasoningPart => part.type === "reasoning");
  assert(reasoning !== undefined, "expected a reasoning part");
  return reasoning.text;
}

function getLatestText(message: MessageV2.AssistantWithParts) {
  const text = [...message.parts]
    .reverse()
    .find((part): part is MessageV2.TextPart => part.type === "text");
  assert(text !== undefined, "expected a text part");
  return text.text;
}

function assertContinuationSummaryLine(
  text: string,
  input: {
    kind: "subtask" | "tool" | "shell";
    label: string;
    outcome: "completed" | "error";
    detail: string;
    resolution?: string;
    backing?: string;
    handler?: string;
  },
  context: string
) {
  const subject =
    input.kind === "shell"
      ? `Pending shell command "${input.label}"`
      : input.kind === "subtask"
        ? `Pending subtask "${input.label}"`
        : `Pending tool "${input.label}"`;
  const diagnostics = [
    input.resolution ? `resolution=${input.resolution}` : "",
    `outcome=${input.outcome}`,
    input.backing ? `backing=${input.backing}` : "",
    input.handler ? `handler=${input.handler}` : ""
  ]
    .filter(Boolean)
    .join(" ");
  const pattern = new RegExp(
    `${escapeRegExp(subject)} \\(call ".*?"\\)${diagnostics ? ` ${escapeRegExp(diagnostics)}` : ""}\\. ${escapeRegExp(input.detail)}`
  );

  assert(pattern.test(text), `${context}: expected normalized continuation summary for ${subject}`);
}

function getContinuationMetadata(tool: MessageV2.ToolPart) {
  if ("metadata" in tool.state) {
    return tool.state.metadata;
  }

  return undefined;
}

function expectAssistant(message: MessageV2.WithParts, context: string): MessageV2.AssistantWithParts {
  assert(message.info.role === "assistant", `${context}: expected assistant message`);
  return message as MessageV2.AssistantWithParts;
}

function getPendingRuntimeProducerTasks(service: InMemorySessionRouteService) {
  return (service as unknown as {
    pendingRuntimeProducerTasks: Map<string, unknown>;
  }).pendingRuntimeProducerTasks;
}

async function scheduleGenericRuntimeTerminalWriteback(input: {
  store: SessionLocalPendingToolRuntimeResumeStore;
  sessionID: SessionID;
  tool: MessageV2.ToolPart;
  context: string;
  delayMs?: number;
}) {
  if (input.delayMs !== undefined && input.delayMs > 0) {
    await sleep(input.delayMs);
  }

  const wrote = writeGenericRuntimeTerminalWriteback(input);
  assertEqual(wrote, true, `${input.context}: expected terminal runtime writeback to reach live store`);
}

function writeGenericRuntimeTerminalWriteback(input: {
  store: SessionLocalPendingToolRuntimeResumeStore;
  sessionID: SessionID;
  tool: MessageV2.ToolPart;
  context: string;
}) {
  return input.store.write(
    createSessionLocalPendingToolRuntimeResumeRecord({
      sessionID: input.sessionID,
      tool: input.tool,
      status: "completed",
      startedAt: Date.now() - 100,
      completedAt: Date.now(),
      output: `${input.context}: terminal runtime writeback for pending tool call "${input.tool.callID}".`
    })
  );
}

function createObservedShellExecutionController(store: SessionLocalPendingShellRuntimeResumeStore) {
  const baseController = createInlineSessionExecutionController({
    pendingShellRuntimeResumeStore: store
  });
  let lastShellExecution:
    | {
        finish: string;
        elapsedMs: number;
      }
    | undefined;

  const controller: SessionExecutionController = {
    ...baseController,
    async shell(input) {
      const startedAt = Date.now();
      const result = await baseController.shell(input);
      lastShellExecution = {
        finish: result.finish ?? "stop",
        elapsedMs: Date.now() - startedAt
      };
      return result;
    }
  };

  return {
    controller,
    getLastShellExecution() {
      return lastShellExecution;
    }
  };
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function waitForAbortSignal(signal: AbortSignal | undefined, message: string, timeoutMs = 200) {
  if (!signal) {
    return Promise.reject(new Error(message));
  }

  if (signal.aborted) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", abortHandler);
      reject(new Error(message));
    }, timeoutMs);
    const abortHandler = () => {
      clearTimeout(timeout);
      resolve();
    };

    signal.addEventListener("abort", abortHandler, { once: true });
  });
}

function waitForPromise<T>(promise: Promise<T>, message: string, timeoutMs = 1_000) {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(message));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error) => {
        clearTimeout(timeout);
        reject(error);
      }
    );
  });
}

async function waitForValue<T>(
  read: () => T | undefined,
  message: string,
  attempts = 40,
  delayMs = 10
): Promise<T> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const value = read();
    if (value !== undefined) {
      return value;
    }
    await sleep(delayMs);
  }

  throw new Error(message);
}

async function waitForAsync<T>(
  read: () => Promise<T | undefined>,
  message: string,
  attempts = 40,
  delayMs = 10
): Promise<T> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    await sleep(delayMs);
  }

  throw new Error(message);
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEqual(actual: unknown, expected: unknown, message: string) {
  if (actual !== expected) {
    throw new Error(`${message}\nExpected: ${formatValue(expected)}\nReceived: ${formatValue(actual)}`);
  }
}

function formatValue(value: unknown) {
  if (typeof value === "string") {
    return value;
  }

  return JSON.stringify(value);
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
