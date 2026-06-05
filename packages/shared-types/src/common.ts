export type Timestamp = string;

export type JsonPrimitive = string | number | boolean | null;

export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export type TaskType =
  | "conversation"
  | "analysis"
  | "coding"
  | "hybrid"
  | "memory_maintenance";

export type TaskPriority = "low" | "normal" | "high" | "urgent";

export type TaskStatus =
  | "queued"
  | "routing"
  | "planning"
  | "running"
  | "waiting_approval"
  | "blocked"
  | "completed"
  | "failed"
  | "cancelled";

export type TaskResultStatus = "success" | "partial" | "failed" | "cancelled";

export type HumanApprovalMode =
  | "inherit"
  | "never"
  | "on_request"
  | "on_failure"
  | "always";
