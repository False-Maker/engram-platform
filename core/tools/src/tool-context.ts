import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";

import type { HumanApprovalMode, JsonObject, TaskType } from "@engram/shared-types";

type ToolApprovalDecision = "allow" | "deny" | "ask";

export type ToolPolicyEngine = {
  evaluateApproval(input: {
    toolName: string;
    command?: string;
    workingDirectory?: string;
    isDestructive?: boolean;
  }): {
    decision: ToolApprovalDecision;
    matchedRule?: { reason?: string };
  };
};

export type ToolWorkspaceContext = {
  rootDir?: string;
  cwd?: string;
  readRoots: string[];
  writeRoots: string[];
  sandboxProfile?: string;
  readOnly?: boolean;
};

export type ToolDelegateContext = {
  submitTask(instruction: string, taskType?: string): Promise<{ taskId: string }>;
};

export type ToolCronContext = {
  create(params: {
    cron: string;
    instruction: string;
    taskType?: string;
    enabled?: boolean;
  }): {
    id: string;
    cron: string;
    instruction: string;
    enabled: boolean;
    createdAt: string;
  };
  list(): Array<{
    id: string;
    cron: string;
    instruction: string;
    enabled: boolean;
    taskType?: string;
    lastRunAt?: string;
    nextRunAt?: string;
    createdAt: string;
  }>;
  delete(id: string): boolean;
};

export type ToolCommandContext = {
  executeCommand(input: {
    command: string;
    cwd?: string;
    timeoutMs?: number;
    stdinData?: string;
  }): Promise<{
    output: string;
    exitCode: number;
    truncated?: boolean;
    metadata?: JsonObject;
  }>;
};

export type ToolExecutionContext = {
  taskId: string;
  sessionId: string;
  taskType: TaskType;
  approvalMode: HumanApprovalMode;
  workspace: ToolWorkspaceContext;
  policyEngine?: ToolPolicyEngine;
  delegate?: ToolDelegateContext;
  cron?: ToolCronContext;
  command?: ToolCommandContext;
};

const toolContextStorage = new AsyncLocalStorage<ToolExecutionContext>();

export function runWithToolExecutionContext<T>(
  context: ToolExecutionContext,
  run: () => Promise<T>
): Promise<T> {
  return toolContextStorage.run(context, run);
}

export function getCurrentToolExecutionContext(): ToolExecutionContext | undefined {
  return toolContextStorage.getStore();
}

function normalizeRoot(root: string): string {
  return path.resolve(root);
}

function isWithinRoot(candidate: string, root: string): boolean {
  const normalizedCandidate = path.resolve(candidate);
  const normalizedRoot = normalizeRoot(root);
  return normalizedCandidate === normalizedRoot
    || normalizedCandidate.startsWith(`${normalizedRoot}${path.sep}`);
}

function resolveAgainstBase(candidate: string, base: string): string {
  return path.isAbsolute(candidate) ? path.resolve(candidate) : path.resolve(base, candidate);
}

export function resolveToolPath(
  rawPath: string,
  access: "read" | "write"
): { ok: true; path: string } | { ok: false; error: string } {
  const context = getCurrentToolExecutionContext();
  if (!context) {
    return {
      ok: false,
      error: "No active tool execution context is available"
    };
  }

  const trimmed = rawPath.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: "path is required"
    };
  }

  const base = context.workspace.cwd ?? context.workspace.rootDir;
  if (!base) {
    return {
      ok: false,
      error: "Current task has no workspace root"
    };
  }

  const resolved = resolveAgainstBase(trimmed, base);
  const allowedRoots = access === "write"
    ? context.workspace.writeRoots
    : context.workspace.readRoots;

  if (allowedRoots.length === 0) {
    return {
      ok: false,
      error: `No ${access} roots are configured for the current task`
    };
  }

  if (!allowedRoots.some((root) => isWithinRoot(resolved, root))) {
    return {
      ok: false,
      error: `${access} access outside the current workspace is not allowed: ${resolved}`
    };
  }

  return {
    ok: true,
    path: resolved
  };
}

export function resolveToolDirectory(
  rawPath: string | undefined,
  access: "read" | "write"
): { ok: true; path: string } | { ok: false; error: string } {
  const context = getCurrentToolExecutionContext();
  if (!context) {
    return {
      ok: false,
      error: "No active tool execution context is available"
    };
  }

  if (!rawPath || rawPath.trim().length === 0) {
    const fallback = context.workspace.cwd ?? context.workspace.rootDir;
    if (!fallback) {
      return {
        ok: false,
        error: "Current task has no workspace root"
      };
    }

    return {
      ok: true,
      path: fallback
    };
  }

  return resolveToolPath(rawPath, access);
}

export function evaluateToolApproval(input: {
  toolName: string;
  command?: string;
  isDestructive?: boolean;
}): { allowed: boolean; reason?: string } {
  const context = getCurrentToolExecutionContext();
  if (!context) {
    return {
      allowed: false,
      reason: "No active tool execution context is available"
    };
  }

  if (context.workspace.readOnly && input.isDestructive) {
    return {
      allowed: false,
      reason: "Current task is running in read-only mode"
    };
  }

  if (!context.policyEngine) {
    return { allowed: true };
  }

  const workingDirectory = context.workspace.cwd ?? context.workspace.rootDir;
  const approval = context.policyEngine.evaluateApproval({
    toolName: input.toolName,
    ...(input.command ? { command: input.command } : {}),
    ...(workingDirectory ? { workingDirectory } : {}),
    ...(typeof input.isDestructive === "boolean" ? { isDestructive: input.isDestructive } : {})
  });

  if (approval.decision === "deny") {
    return {
      allowed: false,
      reason: approval.matchedRule?.reason
        ? `Blocked by policy: ${approval.matchedRule.reason}`
        : "Blocked by policy"
    };
  }

  if (context.approvalMode === "always" && input.isDestructive) {
    return {
      allowed: false,
      reason: "Approval is required for destructive tools in this task"
    };
  }

  if (approval.decision === "ask" && context.approvalMode !== "never") {
    return {
      allowed: false,
      reason: approval.matchedRule?.reason
        ? `Approval required: ${approval.matchedRule.reason}`
        : "Approval required"
    };
  }

  return { allowed: true };
}
