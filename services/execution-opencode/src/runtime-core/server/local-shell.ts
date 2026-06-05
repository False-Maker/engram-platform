import { spawn } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";

import { Snapshot } from "../snapshot/index.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_OUTPUT_LIMIT = 64_000;
const DEFAULT_SNAPSHOT_ENTRY_LIMIT = 4_000;
const IGNORED_DIRECTORY_NAMES = new Set([
  ".git",
  ".hg",
  ".svn",
  ".next",
  ".nuxt",
  ".turbo",
  ".yarn",
  "coverage",
  "dist",
  "node_modules"
]);

interface FileFingerprint {
  mtimeMs: number;
  size: number;
}

interface WorkspaceSnapshot {
  files: Map<string, FileFingerprint>;
  complete: boolean;
}

export interface LocalShellExecutionInput {
  cwd: string;
  command: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxOutputChars?: number;
  snapshotEntryLimit?: number;
  onProgress?(progress: LocalShellExecutionProgress): void;
}

export interface LocalShellExecutionProgress {
  cwd: string;
  command: string;
  shell: string;
  output: string;
  timedOut: boolean;
  truncated: boolean;
  aborted: boolean;
  startedAt: number;
}

export interface LocalShellExecutionResult {
  shell: string;
  output: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  truncated: boolean;
  aborted: boolean;
  startedAt: number;
  finishedAt: number;
  diff: Snapshot.FileDiff[];
}

export async function executeLocalShellCommand(
  input: LocalShellExecutionInput
): Promise<LocalShellExecutionResult> {
  const before = await captureWorkspaceSnapshot(input.cwd, input.snapshotEntryLimit ?? DEFAULT_SNAPSHOT_ENTRY_LIMIT);
  const resolved = resolveShellInvocation(input.command);
  const startedAt = Date.now();
  let output = "";
  let truncated = false;
  let timedOut = false;
  let aborted = false;
  const emitProgress = () => {
    input.onProgress?.({
      cwd: input.cwd,
      command: input.command,
      shell: resolved.shell,
      output,
      timedOut,
      truncated,
      aborted,
      startedAt
    });
  };

  const appendOutput = (chunk: string) => {
    if (chunk.length === 0) {
      return;
    }

    const remaining = (input.maxOutputChars ?? DEFAULT_OUTPUT_LIMIT) - output.length;
    if (remaining <= 0) {
      truncated = true;
      emitProgress();
      return;
    }

    if (chunk.length > remaining) {
      output += chunk.slice(0, remaining);
      truncated = true;
      emitProgress();
      return;
    }

    output += chunk;
    emitProgress();
  };

  let exitCode: number | null = null;
  let signal: string | null = null;

  try {
    emitProgress();
    if (input.signal?.aborted) {
      aborted = true;
      emitProgress();
    } else {
    const proc = spawn(resolved.shell, resolved.args, {
      cwd: input.cwd,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: process.platform === "win32",
      env: {
        ...process.env,
        TERM: "dumb"
      }
    });

    proc.stdout?.on("data", (chunk: unknown) => {
      appendOutput(String(chunk));
    });
    proc.stderr?.on("data", (chunk: unknown) => {
      appendOutput(String(chunk));
    });

    let forceKillTimeout: ReturnType<typeof setTimeout> | undefined;
    const terminateProcessTree = () => {
      killProcessTree(proc, "SIGTERM");
      forceKillTimeout = setTimeout(() => {
        if (exitCode === null && signal === null) {
          killProcessTree(proc, "SIGKILL");
        }
      }, 100);
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      emitProgress();
      terminateProcessTree();
    }, input.timeoutMs ?? DEFAULT_TIMEOUT_MS);

    const abortHandler = () => {
      aborted = true;
      emitProgress();
      terminateProcessTree();
    };
    input.signal?.addEventListener("abort", abortHandler, { once: true });
    if (input.signal?.aborted) {
      abortHandler();
    }

    await new Promise<void>((resolve, reject) => {
      proc.once("error", reject);
      proc.once("close", (code: number | null, receivedSignal: string | null) => {
        exitCode = code;
        signal = receivedSignal;
        resolve();
      });
    }).finally(() => {
      if (forceKillTimeout) {
        clearTimeout(forceKillTimeout);
      }
      clearTimeout(timeout);
      input.signal?.removeEventListener("abort", abortHandler);
    });
    }
  } catch (error) {
    appendOutput(String(error instanceof Error ? error.message : error));
  }

  if (aborted) {
    appendOutput("\n\n[execution aborted]");
  }

  if (truncated) {
    appendOutput("\n\n[output truncated]");
  }

  const after = await captureWorkspaceSnapshot(input.cwd, input.snapshotEntryLimit ?? DEFAULT_SNAPSHOT_ENTRY_LIMIT);
  const finishedAt = Date.now();

  return {
    shell: resolved.shell,
    output,
    exitCode,
    signal,
    timedOut,
    truncated,
    aborted,
    startedAt,
    finishedAt,
    diff: before.complete && after.complete ? diffWorkspaceSnapshots(before, after) : []
  };
}

function resolveShellInvocation(command: string) {
  const shell =
    process.platform === "win32"
      ? process.env.ComSpec || "cmd.exe"
      : process.env.SHELL || "/bin/bash";
  const shellName = path.basename(shell, process.platform === "win32" ? ".exe" : "").toLowerCase();

  switch (shellName) {
    case "nu":
    case "fish":
      return {
        shell,
        args: ["-c", command]
      };
    case "zsh":
    case "bash":
      return {
        shell,
        args: ["-lc", command]
      };
    case "powershell":
    case "pwsh":
      return {
        shell,
        args: ["-NoProfile", "-Command", command]
      };
    case "cmd":
      return {
        shell,
        args: ["/c", command]
      };
    default:
      return {
        shell,
        args: ["-c", command]
      };
  }
}

function killProcessTree(proc: { pid?: number; kill(signal?: string): boolean }, signal: "SIGTERM" | "SIGKILL") {
  if (!proc.pid) {
    proc.kill(signal);
    return;
  }

  if (process.platform !== "win32") {
    try {
      process.kill(-proc.pid, signal);
    } catch {
      // Fall back to the direct child if process-group termination is unavailable.
    }
  }

  try {
    proc.kill(signal);
  } catch {
    // Ignore child kill failures after the process already exited.
  }
}

async function captureWorkspaceSnapshot(root: string, entryLimit: number): Promise<WorkspaceSnapshot> {
  const files = new Map<string, FileFingerprint>();
  const queue = [root];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      continue;
    }

    const entries = await readdir(current, {
      withFileTypes: true
    }).catch(() => undefined);
    if (!entries) {
      return {
        files,
        complete: false
      };
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        continue;
      }

      const fullPath = path.join(current, entry.name);
      const relativePath = path.relative(root, fullPath).split(path.sep).join("/");

      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORY_NAMES.has(entry.name)) {
          continue;
        }
        queue.push(fullPath);
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      const metadata = await stat(fullPath).catch(() => undefined);
      if (!metadata) {
        return {
          files,
          complete: false
        };
      }

      files.set(relativePath, {
        mtimeMs: metadata.mtimeMs,
        size: metadata.size
      });

      if (files.size > entryLimit) {
        return {
          files,
          complete: false
        };
      }
    }
  }

  return {
    files,
    complete: true
  };
}

function diffWorkspaceSnapshots(before: WorkspaceSnapshot, after: WorkspaceSnapshot): Snapshot.FileDiff[] {
  const diffs: Snapshot.FileDiff[] = [];
  const paths = new Set<string>([
    ...before.files.keys(),
    ...after.files.keys()
  ]);

  for (const file of Array.from(paths).sort()) {
    const beforeFile = before.files.get(file);
    const afterFile = after.files.get(file);

    if (!beforeFile && afterFile) {
      diffs.push(createDiff(file, "added"));
      continue;
    }

    if (beforeFile && !afterFile) {
      diffs.push(createDiff(file, "deleted"));
      continue;
    }

    if (!beforeFile || !afterFile) {
      continue;
    }

    if (beforeFile.mtimeMs !== afterFile.mtimeMs || beforeFile.size !== afterFile.size) {
      diffs.push(createDiff(file, "modified"));
    }
  }

  return diffs;
}

function createDiff(file: string, status: NonNullable<Snapshot.FileDiff["status"]>): Snapshot.FileDiff {
  return {
    file,
    before: "",
    after: "",
    additions: 0,
    deletions: 0,
    status
  };
}
