import type { JsonObject } from "@engram/shared-types";

export type SandboxBackendKind = "local" | "docker" | "ssh" | "modal" | "daytona" | "singularity";

export type SandboxExecuteResult = {
  output: string;
  returnCode: number;
  truncated?: boolean;
  metadata?: JsonObject;
};

export type SandboxConfig = {
  kind: SandboxBackendKind;
  workingDirectory: string;
  timeout: number;
  env?: Record<string, string>;
  metadata?: JsonObject;
};

export interface SandboxBackend {
  readonly kind: SandboxBackendKind;
  execute(command: string, opts?: {
    cwd?: string;
    timeout?: number;
    stdinData?: string;
  }): Promise<SandboxExecuteResult>;
  cleanup(): Promise<void>;
}
