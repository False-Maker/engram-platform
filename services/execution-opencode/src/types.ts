import type {
  OpencodeEvent,
  OpencodeFileDiff,
  OpencodeMessagePartInput,
  OpencodePromptRequest,
  OpencodeRuntimeArtifact
} from "@engram/adapter-execution-opencode";
import type { ExecutionUsage, JsonObject, Timestamp } from "@engram/shared-types";

export type OpencodeRuntimeModel = {
  providerId: string;
  modelId: string;
};

export type OpencodeSessionStrategy = "reuse_or_create" | "require_existing" | "create_new";

export type OpencodeRuntimeSession = {
  id: string;
  directory: string;
  title?: string;
  metadata?: JsonObject;
};

export type EnsureOpencodeSessionInput = {
  sessionId?: string;
  directory: string;
  title?: string;
  strategy?: OpencodeSessionStrategy;
};

export type PromptOpencodeSessionInput = {
  sessionId: string;
  directory: string;
  messageId?: string;
  system?: string;
  noReply?: boolean;
  agent?: string;
  model?: OpencodeRuntimeModel;
  tools?: Record<string, boolean>;
  parts: OpencodeMessagePartInput[];
  context?: OpencodePromptRequest["context"];
};

export type PromptOpencodeSessionOutput = {
  sessionId: string;
  status?: "success" | "partial" | "failed" | "cancelled" | "timed_out";
  summary?: string;
  assistantText?: string;
  events?: OpencodeEvent[];
  diff?: OpencodeFileDiff[];
  artifacts?: OpencodeRuntimeArtifact[];
  usage?: ExecutionUsage;
  exitCode?: number;
  aggregatedOutput?: string;
  completedAt?: Timestamp;
  metadata?: JsonObject;
};

export type PromptOpencodeSessionHooks = {
  onEvent?(event: OpencodeEvent): Promise<void> | void;
};

export type OpencodeLocalFileWrite = {
  path: string;
  content: string;
  description?: string;
};

export type OpencodeLocalTaskExecutionSpec = {
  initialDelayMs?: number;
  perFileDelayMs?: number;
  finalDelayMs?: number;
  reasoning?: string;
  todo?: {
    content: string;
    priority?: "high" | "medium" | "low";
  };
};

export type OpencodeLocalTaskTemplate =
  | "gateway_mainline_marker"
  | "instruction_derived";

export type OpencodeLocalTaskSpec = {
  kind: "workspace_edits";
  template?: OpencodeLocalTaskTemplate;
  summary?: string;
  files: OpencodeLocalFileWrite[];
  execution?: OpencodeLocalTaskExecutionSpec;
  report?: {
    path?: string;
    label?: string;
    format?: "json" | "text";
  };
};

export interface OpencodeRuntimeClient {
  ensureSession(input: EnsureOpencodeSessionInput): Promise<OpencodeRuntimeSession>;
  prompt(input: PromptOpencodeSessionInput, hooks?: PromptOpencodeSessionHooks): Promise<PromptOpencodeSessionOutput>;
  abortSession?(sessionId: string, directory: string): Promise<void>;
}

export type ExecutionOpencodeServiceOptions = {
  defaultSessionTitle?: string;
  agent?: string;
  model?: OpencodeRuntimeModel;
  tools?: Record<string, boolean>;
  sessionLifecycle?: {
    strategy: OpencodeSessionStrategy;
    abortOnError: boolean;
    defaultTitle?: string;
  };
};

export type ExecutionOpencodeServiceConfig = {
  runtimeMode: "local";
  options: ExecutionOpencodeServiceOptions;
  boot: {
    validateOnBoot: boolean;
    healthcheckDirectory?: string;
  };
};

export type OpencodeEnvSource = Record<string, string | undefined>;

export type OpencodeServiceHealthStatus = {
  runtimeMode: "local";
  checkedAt: Timestamp;
  ok: boolean;
  detail: string;
};
