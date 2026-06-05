import type {
  ExecutionTargetKind,
  HumanApprovalMode,
  JsonObject
} from "@engram/shared-types";

export type ExecutionPolicy = {
  defaultApprovalMode: HumanApprovalMode;
  timeoutMs?: number;
  maxRetries: number;
  allowFallbackTargets: boolean;
  preferredTargetOrder?: ExecutionTargetKind[];
  metadata?: JsonObject;
};
