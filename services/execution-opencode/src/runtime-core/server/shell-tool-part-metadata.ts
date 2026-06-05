import type { PendingShellMetadataSource, PendingShellRuntimeResumeMetadataOptions } from "./pending-shell-runtime-resume-state.js";
import { collectPendingShellRuntimeResumeMetadata } from "./pending-shell-runtime-resume-state.js";
import type { SessionToolContinuationStrategy } from "./session-execution.js";
import { type ToolPartSeed, withToolPartSeedMetadata } from "./tool-part-seed.js";

export interface ShellToolTerminalMetadataExtras {
  exitCode?: number | null;
  signal?: string | null;
  timedOut?: boolean;
  truncated?: boolean;
}

export function collectShellToolPartMetadata(
  source: PendingShellMetadataSource,
  strategy: SessionToolContinuationStrategy,
  options: PendingShellRuntimeResumeMetadataOptions = {},
  extras: ShellToolTerminalMetadataExtras = {}
) {
  return {
    ...collectPendingShellRuntimeResumeMetadata(source, strategy, options),
    ...(extras.exitCode !== undefined ? { exitCode: extras.exitCode } : {}),
    ...(extras.signal !== undefined ? { signal: extras.signal } : {}),
    ...(extras.timedOut !== undefined ? { timedOut: extras.timedOut } : {}),
    ...(extras.truncated !== undefined ? { truncated: extras.truncated } : {})
  };
}

export function withShellToolPartMetadata(
  source: PendingShellMetadataSource,
  strategy: SessionToolContinuationStrategy,
  seed: ToolPartSeed,
  options: PendingShellRuntimeResumeMetadataOptions = {},
  extras: ShellToolTerminalMetadataExtras = {}
) {
  return withToolPartSeedMetadata(
    seed,
    collectShellToolPartMetadata(source, strategy, options, extras)
  );
}
