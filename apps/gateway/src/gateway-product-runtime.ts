import path from "node:path";

import {
  chooseModelRoute,
  type ModelRegistry,
  type ModelRoutingConfig
} from "@engram/core-models";
import {
  createDockerSandboxBackend,
  createLocalSandboxBackend,
  createSshSandboxBackend,
  type SandboxBackend,
  type SandboxBackendKind
} from "@engram/core-sandbox";
import type {
  PlatformClock,
  PlatformIdGenerator,
  PlatformServices
} from "@engram/core-platform";
import type { ToolExecutionContext } from "@engram/core-tools";
import type { WorkspaceDescriptor } from "@engram/core-workspace";
import type { SessionContext, TaskState } from "@engram/shared-types";

function normalize(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }

  return fallback;
}

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function mergeToolContexts(base: ToolExecutionContext, extension: Partial<ToolExecutionContext>): ToolExecutionContext {
  return {
    ...base,
    ...extension,
    workspace: {
      ...base.workspace,
      ...(extension.workspace ?? {})
    }
  };
}

function resolveSandboxKind(runtimeEnv: Record<string, string | undefined>, requestedProfile: string | undefined): SandboxBackendKind {
  const normalized = normalize(requestedProfile)?.toLowerCase();
  if (normalized === "docker" || normalized === "ssh" || normalized === "local") {
    return normalized;
  }

  const envDefault = normalize(runtimeEnv.ENGRAM_TOOL_SANDBOX_PROFILE)?.toLowerCase();
  if (envDefault === "docker" || envDefault === "ssh" || envDefault === "local") {
    return envDefault;
  }

  return "local";
}

export type GatewayRuntimeSandboxIsolationClass =
  | "host_process_constraints"
  | "container_isolation"
  | "remote_isolation";

export type GatewayRuntimeSummary = {
  deploymentPreference: "bare_metal_gateway";
  composeRole: "optional_full_stack_regression";
  topology: "gateway_only" | "gateway_plus_hermes_bridge";
  hermesBridgeConfigured: boolean;
  hermesGatewayUrl?: string;
  sandbox: {
    defaultBackend: SandboxBackendKind;
    isolationClass: GatewayRuntimeSandboxIsolationClass;
    strongIsolation: boolean;
    note: string;
  };
};

function describeSandboxIsolation(kind: SandboxBackendKind): GatewayRuntimeSummary["sandbox"] {
  if (kind === "docker") {
    return {
      defaultBackend: kind,
      isolationClass: "container_isolation",
      strongIsolation: true,
      note: "Docker sandbox runs commands inside a container boundary."
    };
  }

  if (kind === "ssh") {
    return {
      defaultBackend: kind,
      isolationClass: "remote_isolation",
      strongIsolation: true,
      note: "SSH sandbox runs commands on a separate remote host boundary."
    };
  }

  return {
    defaultBackend: kind,
    isolationClass: "host_process_constraints",
    strongIsolation: false,
    note: "Local sandbox runs on the host process with cwd and timeout constraints, not strong isolation."
  };
}

export function summarizeGatewayRuntime(
  runtimeEnv: Record<string, string | undefined>
): GatewayRuntimeSummary {
  const hermesGatewayUrl = normalize(runtimeEnv.ENGRAM_HERMES_GATEWAY_URL);
  const defaultSandboxKind = resolveSandboxKind(runtimeEnv, undefined);

  return {
    deploymentPreference: "bare_metal_gateway",
    composeRole: "optional_full_stack_regression",
    topology: hermesGatewayUrl ? "gateway_plus_hermes_bridge" : "gateway_only",
    hermesBridgeConfigured: Boolean(hermesGatewayUrl),
    ...(hermesGatewayUrl ? { hermesGatewayUrl } : {}),
    sandbox: describeSandboxIsolation(defaultSandboxKind)
  };
}

function createSandboxBackend(
  runtimeEnv: Record<string, string | undefined>,
  task: TaskState,
  workspace: WorkspaceDescriptor
): SandboxBackend {
  const workingDirectory = workspace.cwd ?? workspace.rootDir ?? path.resolve(".");
  const timeout = task.request.constraints?.timeoutMs ?? parsePositiveInteger(runtimeEnv.ENGRAM_TOOL_COMMAND_TIMEOUT_MS, 60_000);
  const kind = resolveSandboxKind(runtimeEnv, task.request.constraints?.sandboxProfile ?? workspace.sandboxProfile);

  if (kind === "docker") {
    return createDockerSandboxBackend({
      kind,
      workingDirectory,
      timeout,
      env: {
        ...(normalize(runtimeEnv.ENGRAM_SANDBOX_DOCKER_IMAGE) ? { DOCKER_IMAGE: runtimeEnv.ENGRAM_SANDBOX_DOCKER_IMAGE! } : {})
      }
    });
  }

  if (kind === "ssh") {
    return createSshSandboxBackend({
      kind,
      workingDirectory,
      timeout,
      env: {
        ...(normalize(runtimeEnv.ENGRAM_SANDBOX_SSH_HOST) ? { SSH_HOST: runtimeEnv.ENGRAM_SANDBOX_SSH_HOST! } : {}),
        ...(normalize(runtimeEnv.ENGRAM_SANDBOX_SSH_USER) ? { SSH_USER: runtimeEnv.ENGRAM_SANDBOX_SSH_USER! } : {}),
        ...(normalize(runtimeEnv.ENGRAM_SANDBOX_SSH_KEY_PATH) ? { SSH_KEY_PATH: runtimeEnv.ENGRAM_SANDBOX_SSH_KEY_PATH! } : {})
      }
    });
  }

  return createLocalSandboxBackend({
    kind: "local",
    workingDirectory,
    timeout,
    env: {
      ENGRAM_WORKSPACE_ROOT: workspace.rootDir ?? workingDirectory,
      ENGRAM_WORKSPACE_CWD: workspace.cwd ?? workingDirectory
    }
  });
}

export class GatewayClock implements PlatformClock {
  now(): string {
    return new Date().toISOString();
  }
}

export class GatewayIdGenerator implements PlatformIdGenerator {
  next(prefix: string): string {
    const uuid = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    return `${prefix}_${uuid}`;
  }
}

export type GatewayToolContextExtensionResolver = (input: {
  task: TaskState;
  session: SessionContext;
  workspace: WorkspaceDescriptor;
}) => Partial<ToolExecutionContext>;

export function createGatewayToolContextResolver(input: {
  runtimeEnv: Record<string, string | undefined>;
  services: Pick<PlatformServices, "policyEngine">;
  extensionResolver?: GatewayToolContextExtensionResolver;
}): NonNullable<PlatformServices["toolContextResolver"]> {
  return ({ task, session, workspace }) => {
    const base: ToolExecutionContext = {
      taskId: task.id,
      sessionId: session.id,
      taskType: task.taskType,
      approvalMode: task.request.constraints?.approvalMode && task.request.constraints.approvalMode !== "inherit"
        ? task.request.constraints.approvalMode
        : session.approvalMode,
      workspace: {
        ...(workspace.rootDir ? { rootDir: workspace.rootDir } : {}),
        ...(workspace.cwd ? { cwd: workspace.cwd } : {}),
        readRoots: workspace.readRoots,
        writeRoots: workspace.writeRoots,
        ...(task.request.constraints?.sandboxProfile ?? workspace.sandboxProfile
          ? { sandboxProfile: task.request.constraints?.sandboxProfile ?? workspace.sandboxProfile }
          : {}),
        ...(typeof task.request.constraints?.readOnly === "boolean"
          ? { readOnly: task.request.constraints.readOnly }
          : {})
      },
      ...(input.services.policyEngine ? { policyEngine: input.services.policyEngine } : {}),
      command: {
        async executeCommand(commandInput) {
          const backend = createSandboxBackend(input.runtimeEnv, task, workspace);
          try {
            const result = await backend.execute(commandInput.command, {
              ...(commandInput.cwd ? { cwd: commandInput.cwd } : {}),
              ...(typeof commandInput.timeoutMs === "number" ? { timeout: commandInput.timeoutMs } : {}),
              ...(typeof commandInput.stdinData === "string" ? { stdinData: commandInput.stdinData } : {})
            });
            return {
              output: result.output,
              exitCode: result.returnCode,
              ...(typeof result.truncated === "boolean" ? { truncated: result.truncated } : {}),
              ...(result.metadata ? { metadata: result.metadata } : {})
            };
          } finally {
            await backend.cleanup();
          }
        }
      }
    };

    const extension = input.extensionResolver?.({ task, session, workspace });
    return extension ? mergeToolContexts(base, extension) : base;
  };
}

export function extendGatewayToolContextResolver(
  baseResolver: PlatformServices["toolContextResolver"],
  extensionResolver: GatewayToolContextExtensionResolver
): NonNullable<PlatformServices["toolContextResolver"]> {
  return (input) => {
    const base = baseResolver ? baseResolver(input) : undefined;
    const extension = extensionResolver(input);
    if (!base) {
      return extension as ToolExecutionContext;
    }
    return mergeToolContexts(base, extension);
  };
}

export type GatewayModelRoutingSettings = ModelRoutingConfig;

export function resolveGatewayModelRoutingSettings(
  runtimeEnv: Record<string, string | undefined>
): GatewayModelRoutingSettings | undefined {
  const primaryModelId = normalize(runtimeEnv.ENGRAM_MODEL_PRIMARY) ?? "claude-sonnet-4-6";
  const cheapModelId = normalize(runtimeEnv.ENGRAM_MODEL_CHEAP);
  const enabled = parseBoolean(runtimeEnv.ENGRAM_MODEL_ROUTING_ENABLED, Boolean(cheapModelId));
  if (!enabled) {
    return undefined;
  }

  const keywords = normalize(runtimeEnv.ENGRAM_MODEL_ROUTING_KEYWORDS)
    ?.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  return {
    enabled,
    primaryModelId,
    ...(cheapModelId ? { cheapModelId } : {}),
    ...(keywords && keywords.length > 0 ? { complexityKeywords: keywords } : {}),
    maxCheapMessageLength: parsePositiveInteger(runtimeEnv.ENGRAM_MODEL_CHEAP_MAX_LENGTH, 500)
  };
}

export function registerGatewayAnthropicModels(
  registry: ModelRegistry,
  settings: GatewayModelRoutingSettings | undefined
): void {
  const primaryId = settings?.primaryModelId ?? "claude-sonnet-4-6";
  registry.register({
    id: primaryId,
    provider: "anthropic",
    displayName: primaryId,
    contextLength: 200_000,
    capabilities: ["streaming", "tool_use", "reasoning"]
  });

  if (settings?.cheapModelId) {
    registry.register({
      id: settings.cheapModelId,
      provider: "anthropic",
      displayName: settings.cheapModelId,
      contextLength: 200_000,
      capabilities: ["streaming", "tool_use"]
    });
  }
}

export function createGatewayModelResolver(
  registry: ModelRegistry,
  settings: GatewayModelRoutingSettings | undefined
): ((text: string) => string | undefined) | undefined {
  if (!settings) {
    return undefined;
  }

  return (text: string) => chooseModelRoute(
    text,
    settings,
    (id) => registry.get(id)
  )?.model.id ?? settings.primaryModelId;
}
