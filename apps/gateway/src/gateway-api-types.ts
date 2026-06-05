import type { TaskTimelineEvent } from "@engram/core-sessions";
import type {
  Artifact,
  ExecutionEvent,
  ExecutionResult,
  ExecutionRun,
  ExecutionRunStatus,
  ExecutionTargetKind,
  JsonObject,
  MemoryRecord,
  TaskPriority,
  TaskState,
  TaskType
} from "@engram/shared-types";
import type { GatewayMemoryRuntimeSummary } from "./gateway-memory-runtime.js";
import type { GatewayRuntimeSummary } from "./gateway-product-runtime.js";

export type GatewayTaskSubmissionMode = "sync" | "async";

export type GatewayPermission =
  | "state.read"
  | "task.submit"
  | "task.read"
  | "task.control"
  | "task.events.read"
  | "artifact.read"
  | "session.read"
  | "workspace.read"
  | "admin.read"
  | "admin.write";

export type GatewayRole = "viewer" | "operator" | "admin";

export type GatewayAuthMode = "disabled" | "api_key";

export type GatewayPrincipalSnapshot = {
  id: string;
  displayName?: string;
  roles: GatewayRole[];
  permissions: GatewayPermission[];
  authMode: GatewayAuthMode;
};

export type GatewayRequestAuditContext = {
  requestId: string;
  receivedAt: string;
  principal: GatewayPrincipalSnapshot;
  remoteAddress?: string;
  userAgent?: string;
};

export type GatewayAuthStateSummary = {
  enabled: boolean;
  headerName: string;
  principalCount: number;
};

export type GatewayAuthPolicySummary = GatewayAuthStateSummary & {
  roles: Array<{
    role: GatewayRole;
    permissions: GatewayPermission[];
  }>;
  principals: Array<{
    id: string;
    displayName?: string;
    roles: GatewayRole[];
    permissions: GatewayPermission[];
    keyHint?: string;
  }>;
};

export type GatewayAuthSelfResponse = {
  requestId: string;
  auth: {
    enabled: boolean;
    headerName: string;
    mode: GatewayAuthMode;
  };
  principal: GatewayPrincipalSnapshot;
};

export type GatewayVisibilityScope = "all" | "owned";

export type GatewayVisibilitySummary = {
  scope: GatewayVisibilityScope;
  admin: boolean;
  principalId?: string;
};

export type GatewayAsyncControlInput = {
  dispatchDelayMs?: number;
};

export type GatewayAsyncControlStatus =
  | "queued"
  | "running"
  | "cancellation_requested"
  | "completed"
  | "failed"
  | "cancelled";

export type GatewayTaskControlRecord = {
  mode: "async";
  workerId: string;
  attempt: number;
  status: GatewayAsyncControlStatus;
  enqueuedAt: string;
  startedAt?: string;
  finishedAt?: string;
  retryOfTaskId?: string;
  cancellationRequestedAt?: string;
  cancellationReason?: string;
  recoveredAt?: string;
  recoveryReason?: string;
};

export type GatewayTaskAsyncAcceptedResponse = {
  accepted: true;
  mode: "async";
  task: TaskState;
  control: GatewayTaskControlRecord;
  queuePosition: number;
  links: {
    task: string;
    cancel: string;
    retry: string;
    timeline: string;
    artifacts: string;
  };
};

export type GatewayTaskControlStateSummary = {
  processingEnabled: boolean;
  concurrency: number;
  queued: number;
  running: number;
  cancellationRequested: number;
  completed: number;
  failed: number;
  cancelled: number;
  recovered: number;
  asyncTaskCount: number;
};

export type GatewayExecutionRunActivitySnapshot = {
  summary: GatewayExecutionRunSummary;
  activeRuns: GatewayExecutionRunRecord[];
};

export type GatewayIssueAuditRunTrigger = "startup" | "interval" | "write_path" | "manual";
export type GatewayIssueAuditRunScope = "all" | "task";
export type GatewayIssueAuditArtifactRetentionState = "retained" | "archived";

export type GatewayIssueAuditRunLinkSet = {
  self: string;
  artifact: string;
  coldHistoryIntegrity: string;
  coldHistoryIntegrityV1: string;
  requestedTask?: string;
  requestedTaskDebug?: string;
  requestedTaskColdHistoryIntegrity?: string;
  requestedTaskColdHistoryIntegrityV1?: string;
};

export type GatewayIssueAuditRunColdHistorySummary = {
  affectedIssueCount: number;
  artifactUpsertCount: number;
  archivedSegmentCount: number;
  archivedEntryCount: number;
  integrityStatus: GatewayIssueAuditColdHistoryStatus;
  links: {
    integrity: string;
    integrityV1: string;
    requestedTaskIntegrity?: string;
    requestedTaskIntegrityV1?: string;
  };
};

export type GatewayIssueAuditTaskColdHistorySummary = {
  affectedIssueCount: number;
  artifactUpsertCount: number;
  archivedSegmentCount: number;
  archivedEntryCount: number;
  links: {
    integrity: string;
    integrityV1: string;
  };
};

export type GatewayIssueAuditColdHistoryStatus = "idle" | "healthy" | "degraded";
export type GatewayIssueAuditColdHistoryIntegrityReason = "missing_artifact" | "mismatched_artifact" | "orphan_artifact";
export type GatewayIssueAuditColdHistoryIntegrityKind = "issue" | "artifact";

export type GatewayIssueAuditColdHistoryIssueSample = {
  issueId: string;
  taskId: string;
  code: string;
  reason: "missing_artifact" | "mismatched_artifact";
  archivedSegmentCount: number;
  archivedEntryCount: number;
  links: {
    issue: string;
    coldHistoryQuery: string;
    coldHistoryArtifact: string;
  };
};

export type GatewayIssueAuditColdHistoryArtifactSample = {
  artifactId: string;
  reason: "orphan_artifact";
  taskId?: string;
  issueId?: string;
  issueCode?: string;
  updatedAt?: string;
  links: {
    artifact: string;
    issue?: string;
    coldHistoryQuery?: string;
  };
};

export type GatewayIssueAuditColdHistoryStateSummary = {
  status: GatewayIssueAuditColdHistoryStatus;
  issueCount: number;
  artifactCount: number;
  orphanArtifactCount: number;
  missingArtifactCount: number;
  mismatchedArtifactCount: number;
  archivedSegmentCount: number;
  archivedEntryCount: number;
  lastArtifactUpdatedAt?: string;
  sampleIssues: GatewayIssueAuditColdHistoryIssueSample[];
  sampleArtifacts: GatewayIssueAuditColdHistoryArtifactSample[];
  links?: {
    integrity?: string;
    integrityV1?: string;
    reconcile?: string;
    reconcileV1?: string;
    reconciles?: string;
    reconcilesV1?: string;
    reconcileMutations?: string;
    reconcileMutationsV1?: string;
  };
};

export type GatewayIssueAuditColdHistoryIntegrityRecord =
  | ({
      kind: "issue";
    } & GatewayIssueAuditColdHistoryIssueSample)
  | ({
      kind: "artifact";
    } & GatewayIssueAuditColdHistoryArtifactSample);

export type GatewayIssueAuditColdHistoryIntegrityQuery = {
  limit?: number;
  cursor?: string;
  kind?: GatewayIssueAuditColdHistoryIntegrityKind;
  reason?: GatewayIssueAuditColdHistoryIntegrityReason;
  taskId?: string;
};

export type GatewayIssueAuditRepairSummary = {
  count: number;
  applyCount: number;
  dryRunCount: number;
  lastReconcileId: string;
  lastReconcileArtifactId?: string;
  lastReason?: GatewayIssueAuditColdHistoryIntegrityReason;
  lastReconciledAt?: string;
  preservation?: GatewayIssueAuditRepairCoveragePreservation;
  links: {
    reconcile: string;
    reconcileArtifact?: string;
    reconciles: string;
    reconcilesV1: string;
    reconcileMutations: string;
    reconcileMutationsV1: string;
  };
};

export type GatewayIssueAuditRepairFleetSummary = {
  issueCount: number;
  repairCount: number;
  applyCount: number;
  dryRunCount: number;
  lastIssueId?: string;
  lastReconcileId?: string;
  lastReconcileArtifactId?: string;
  lastReason?: GatewayIssueAuditColdHistoryIntegrityReason;
  lastReconciledAt?: string;
  links: {
    issues: string;
    issuesV1: string;
    reconciles: string;
    reconcilesV1: string;
    reconcileMutations: string;
    reconcileMutationsV1: string;
    lastIssue?: string;
    lastReconcile?: string;
    lastReconcileArtifact?: string;
  };
};

export type GatewayIssueAuditRepairCoverageStatus =
  | "durable"
  | "backfill_pending"
  | "absent";

export type GatewayIssueAuditRepairCoverageHealth =
  | "idle"
  | "healthy"
  | "degraded"
  | "critical";

export type GatewayIssueAuditRepairCoverageSource =
  | "issue_observation"
  | "cold_history_artifact"
  | "issue_dossier"
  | "reconcile_ledger";

export type GatewayIssueAuditRepairCoveragePreservationPolicy =
  | "critical_single_source_pending_repair"
  | "degraded_multi_source_pending_repair";

export type GatewayIssueAuditRepairCoveragePreservationTrigger =
  | "issue_audit_cycle"
  | "source_loss_guard";

export type GatewayIssueAuditRepairCoveragePreservationFallbackSource =
  | "artifact_id"
  | "artifact_payload"
  | "artifact_registry"
  | "task_metadata_shadow";

export type GatewayIssueAuditRepairCoveragePreservation = {
  policy: GatewayIssueAuditRepairCoveragePreservationPolicy;
  trigger: GatewayIssueAuditRepairCoveragePreservationTrigger;
  fallbackSource?: GatewayIssueAuditRepairCoveragePreservationFallbackSource;
  preservedAt: string;
  coverageStatus: GatewayIssueAuditRepairCoverageStatus;
  coverageHealth: GatewayIssueAuditRepairCoverageHealth;
  sources: GatewayIssueAuditRepairCoverageSource[];
};

export type GatewayIssueAuditRepairCoverage = {
  status: GatewayIssueAuditRepairCoverageStatus;
  health: GatewayIssueAuditRepairCoverageHealth;
  hasRepairHistory: boolean;
  sources: GatewayIssueAuditRepairCoverageSource[];
  preservation?: GatewayIssueAuditRepairCoveragePreservation;
};

export type GatewayIssueAuditRepairCoverageSample = {
  issueId: string;
  taskId: string;
  code: string;
  health: GatewayIssueAuditRepairCoverageHealth;
  currentlyDetected: boolean;
  triageStatus: GatewayIssueStatus;
  sources: GatewayIssueAuditRepairCoverageSource[];
  preservation?: GatewayIssueAuditRepairCoveragePreservation;
  links: {
    issue: string;
    task: string;
    dossierArtifact?: string;
    coldHistoryArtifact?: string;
    reconciles?: string;
    reconcilesV1?: string;
  };
};

export type GatewayIssueAuditRepairCoveragePreservationSummary = {
  runCount: number;
  hydratedIssueCount: number;
  lastCriticalIssueCount: number;
  lastDegradedIssueCount: number;
  lastHydratedIssueCount: number;
  sampleLimit: number;
  lastRunAt?: string;
  lastHydratedAt?: string;
  lastHydratedSamples: GatewayIssueAuditRepairCoverageSample[];
  policyCounts: {
    criticalSingleSourceCount: number;
    degradedMultiSourceCount: number;
  };
  triggerCounts: {
    issueAuditCycleCount: number;
    sourceLossGuardCount: number;
  };
  fallbackCounts: {
    artifactIdCount: number;
    artifactPayloadCount: number;
    artifactRegistryCount: number;
    taskMetadataShadowCount: number;
  };
  sourceCounts: {
    coldHistoryArtifactCount: number;
    issueDossierCount: number;
    reconcileLedgerCount: number;
  };
  links: {
    preservedIssues: string;
    preservedIssuesV1: string;
    criticalPolicyIssues: string;
    criticalPolicyIssuesV1: string;
    degradedPolicyIssues: string;
    degradedPolicyIssuesV1: string;
    issueAuditCycleIssues: string;
    issueAuditCycleIssuesV1: string;
    sourceLossGuardIssues: string;
    sourceLossGuardIssuesV1: string;
    artifactIdFallbackIssues: string;
    artifactIdFallbackIssuesV1: string;
    artifactPayloadFallbackIssues: string;
    artifactPayloadFallbackIssuesV1: string;
    artifactRegistryFallbackIssues: string;
    artifactRegistryFallbackIssuesV1: string;
    taskMetadataShadowFallbackIssues: string;
    taskMetadataShadowFallbackIssuesV1: string;
    preservedFromColdHistoryArtifactIssues: string;
    preservedFromColdHistoryArtifactIssuesV1: string;
    preservedFromIssueDossierIssues: string;
    preservedFromIssueDossierIssuesV1: string;
    preservedFromReconcileLedgerIssues: string;
    preservedFromReconcileLedgerIssuesV1: string;
  };
};

export type GatewayIssueAuditRepairCoverageFleetSummary = {
  status: GatewayIssueAuditRepairCoverageHealth;
  issueCount: number;
  durableIssueCount: number;
  backfillPendingIssueCount: number;
  absentIssueCount: number;
  backfillPendingFromColdHistoryArtifactCount: number;
  backfillPendingFromIssueDossierCount: number;
  backfillPendingFromReconcileLedgerCount: number;
  degradedIssueCount: number;
  criticalIssueCount: number;
  sampleLimit: number;
  backfillPendingSamples: GatewayIssueAuditRepairCoverageSample[];
  degradedSamples: GatewayIssueAuditRepairCoverageSample[];
  criticalSamples: GatewayIssueAuditRepairCoverageSample[];
  absentSamples: GatewayIssueAuditRepairCoverageSample[];
  preservation: GatewayIssueAuditRepairCoveragePreservationSummary;
  links: {
    durableIssues: string;
    durableIssuesV1: string;
    healthyIssues: string;
    healthyIssuesV1: string;
    degradedIssues: string;
    degradedIssuesV1: string;
    criticalIssues: string;
    criticalIssuesV1: string;
    backfillPendingIssues: string;
    backfillPendingIssuesV1: string;
    backfillPendingFromColdHistoryArtifactIssues: string;
    backfillPendingFromColdHistoryArtifactIssuesV1: string;
    backfillPendingFromIssueDossierIssues: string;
    backfillPendingFromIssueDossierIssuesV1: string;
    backfillPendingFromReconcileLedgerIssues: string;
    backfillPendingFromReconcileLedgerIssuesV1: string;
    absentIssues: string;
    absentIssuesV1: string;
  };
};

export type GatewayIssueAuditArtifactSourceInventoryStatus = "idle" | "healthy" | "degraded";

export type GatewayIssueAuditArtifactSourceInventorySummary = {
  status: GatewayIssueAuditArtifactSourceInventoryStatus;
  artifactBackedCount: number;
  ledgerRecordCount: number;
  taskShadowRecordCount: number;
  missingLedgerCount: number;
  missingTaskShadowCount: number;
  reconciledLedgerCount: number;
  reconciledTaskShadowCount: number;
  lastReconciledAt?: string;
};

export type GatewayIssueAuditStateSummary = {
  enabled: boolean;
  intervalMs: number;
  running: boolean;
  pendingTaskCount: number;
  runCount: number;
  lastScannedTaskCount: number;
  lastUpdatedTaskCount: number;
  currentlyDetectedCount: number;
  historicalCount: number;
  lastRunStartedAt?: string;
  lastRunCompletedAt?: string;
  lastRunId?: string;
  lastRunTrigger?: GatewayIssueAuditRunTrigger;
  lastRunScope?: GatewayIssueAuditRunScope;
  lastRunDurationMs?: number;
  lastIntroducedIssueCount?: number;
  lastArchivedIssueCount?: number;
  lastRequestedTaskId?: string;
  artifactRetentionRuns: number;
  artifactHistoryRuns: number;
  reconcileArtifactRetentionRuns: number;
  reconcileArtifactHistoryRuns: number;
  reconcileDryRunArtifactRetentionRuns: number;
  reconcileDryRunArtifactHistoryRuns: number;
  provenanceTrailEntries: number;
  provenanceRollupBuckets: number;
  provenanceRollupHistorySegments: number;
  retainedArtifactCount: number;
  archivedArtifactCount: number;
  prunedArtifactCount: number;
  reconcileCount: number;
  reconcileApplyCount: number;
  reconcileDryRunCount: number;
  reconcileRetainedArtifactCount: number;
  reconcileArchivedArtifactCount: number;
  reconcilePrunedArtifactCount: number;
  reconcileApplyRetainedArtifactCount: number;
  reconcileApplyArchivedArtifactCount: number;
  reconcileApplyPrunedArtifactCount: number;
  reconcileDryRunRetainedArtifactCount: number;
  reconcileDryRunArchivedArtifactCount: number;
  reconcileDryRunPrunedArtifactCount: number;
  coldHistory: GatewayIssueAuditColdHistoryStateSummary;
  repairSummary: GatewayIssueAuditRepairFleetSummary;
  repairCoverage: GatewayIssueAuditRepairCoverageFleetSummary;
  artifactSourceInventory: GatewayIssueAuditArtifactSourceInventorySummary;
  lastPrunedArtifactCount?: number;
  lastRunArtifactId?: string;
  lastRunLinks?: GatewayIssueAuditRunLinkSet;
  lastReconcileStartedAt?: string;
  lastReconcileCompletedAt?: string;
  lastReconcileId?: string;
  lastReconcileTaskId?: string;
  lastReconcileDryRun?: boolean;
  lastReconcileDurationMs?: number;
  lastReconcileMutationCount?: number;
  lastReconcileRebuiltIssueArtifacts?: number;
  lastReconcileDeletedOrphanArtifacts?: number;
  lastReconcileArtifactId?: string;
  lastReconcileLinks?: GatewayIssueAuditColdHistoryReconcileLinkSet;
  lastAppliedReconcileCompletedAt?: string;
  lastAppliedReconcileId?: string;
  lastAppliedReconcileTaskId?: string;
  lastAppliedReconcileDurationMs?: number;
  lastAppliedReconcileMutationCount?: number;
  lastAppliedReconcileRebuiltIssueArtifacts?: number;
  lastAppliedReconcileDeletedOrphanArtifacts?: number;
  lastAppliedReconcileArtifactId?: string;
  lastAppliedReconcileLinks?: GatewayIssueAuditColdHistoryReconcileLinkSet;
};

export type GatewayIssueAuditRunRecord = {
  runId: string;
  trigger: GatewayIssueAuditRunTrigger;
  scope: GatewayIssueAuditRunScope;
  requestedTaskId?: string;
  reason?: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  scannedTaskCount: number;
  updatedTaskCount: number;
  affectedTaskCount: number;
  scannedIssueCount: number;
  scannedCurrentlyDetectedCount: number;
  scannedHistoricalCount: number;
  introducedIssueCount: number;
  archivedIssueCount: number;
  currentlyDetectedCount: number;
  historicalCount: number;
  topIssueCodes: Array<{
    code: string;
    count: number;
  }>;
  coldHistory: GatewayIssueAuditRunColdHistorySummary;
  artifactId?: string;
  artifactRetentionState?: GatewayIssueAuditArtifactRetentionState;
  links: GatewayIssueAuditRunLinkSet;
};

export type GatewayIssueAuditSnapshotResponse = {
  visibility: GatewayVisibilitySummary;
  summary: GatewayIssueAuditStateSummary;
  recentRuns: GatewayIssueAuditRunRecord[];
};

export type GatewayIssueAuditColdHistoryIntegrityResponse = {
  visibility: GatewayVisibilitySummary;
  query: GatewayIssueAuditColdHistoryIntegrityQuery;
  page: GatewayListPage;
  summary: GatewayIssueAuditColdHistoryStateSummary;
  items: GatewayIssueAuditColdHistoryIntegrityRecord[];
};

export type GatewayIssueAuditColdHistoryReconcileInput = {
  taskId?: string;
  dryRun?: boolean;
};

export type GatewayIssueAuditColdHistoryReconcileQuery = {
  taskId?: string;
  issueId?: string;
  dryRun?: boolean;
  limit?: number;
  cursor?: string;
};

export type GatewayIssueAuditColdHistoryReconcileMutationKind = GatewayIssueAuditColdHistoryReconcileMutation["kind"];

export type GatewayIssueAuditColdHistoryReconcileMutationQuery = {
  taskId?: string;
  issueId?: string;
  dryRun?: boolean;
  kind?: GatewayIssueAuditColdHistoryReconcileMutationKind;
  reason?: GatewayIssueAuditColdHistoryIntegrityReason;
  limit?: number;
  cursor?: string;
};

export type GatewayIssueAuditColdHistoryReconcileStateSnapshot = Pick<
  GatewayIssueAuditColdHistoryStateSummary,
  | "status"
  | "issueCount"
  | "artifactCount"
  | "orphanArtifactCount"
  | "missingArtifactCount"
  | "mismatchedArtifactCount"
  | "archivedSegmentCount"
  | "archivedEntryCount"
>;

export type GatewayIssueAuditColdHistoryReconcileLinkSet = {
  self: string;
  artifact: string;
  list: string;
  listV1: string;
  integrity: string;
  integrityV1: string;
  requestedTaskIntegrity?: string;
  requestedTaskIntegrityV1?: string;
};

export type GatewayIssueAuditColdHistoryReconcileRecord = {
  reconcileId: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  taskId?: string;
  dryRun: boolean;
  before: GatewayIssueAuditColdHistoryReconcileStateSnapshot;
  after: GatewayIssueAuditColdHistoryReconcileStateSnapshot;
  result: {
    rebuiltIssueArtifacts: number;
    deletedOrphanArtifacts: number;
    mutationCount: number;
  };
  artifactId?: string;
  artifactRetentionState?: GatewayIssueAuditArtifactRetentionState;
  links: GatewayIssueAuditColdHistoryReconcileLinkSet;
};

export type GatewayIssueAuditColdHistoryReconcileMutation =
  | {
      kind: "rebuild_issue_artifact";
      mode: "summary_rebuild";
      issue: GatewayIssueAuditColdHistoryIssueSample;
    }
  | {
      kind: "delete_orphan_artifact";
      artifact: GatewayIssueAuditColdHistoryArtifactSample;
    };

export type GatewayIssueAuditColdHistoryReconcileMutationRecord =
  | {
      reconcileId: string;
      completedAt: string;
      dryRun: boolean;
      taskId?: string;
      kind: "rebuild_issue_artifact";
      mode: "summary_rebuild";
      reason: GatewayIssueAuditColdHistoryIssueSample["reason"];
      issue: GatewayIssueAuditColdHistoryIssueSample;
      links: {
        reconcile: string;
        reconcileArtifact: string;
      };
    }
  | {
      reconcileId: string;
      completedAt: string;
      dryRun: boolean;
      taskId?: string;
      kind: "delete_orphan_artifact";
      reason: GatewayIssueAuditColdHistoryArtifactSample["reason"];
      artifact: GatewayIssueAuditColdHistoryArtifactSample;
      links: {
        reconcile: string;
        reconcileArtifact: string;
      };
    };

export type GatewayIssueAuditColdHistoryReconcileMutationSummary = {
  totalMutations: number;
  rebuildIssueArtifactCount: number;
  deleteOrphanArtifactCount: number;
  latestCompletedAt?: string;
};

export type GatewayIssueAuditColdHistoryReconcileDetailResponse = {
  visibility: GatewayVisibilitySummary;
  operation: GatewayIssueAuditColdHistoryReconcileRecord;
  request: {
    taskId?: string;
    dryRun: boolean;
  };
  before: GatewayIssueAuditColdHistoryStateSummary;
  after: GatewayIssueAuditColdHistoryStateSummary;
  result: {
    rebuiltIssueArtifacts: number;
    deletedOrphanArtifacts: number;
    mutations: GatewayIssueAuditColdHistoryReconcileMutation[];
  };
  artifact?: {
    artifactId: string;
    createdAt: string;
    updatedAt?: string;
  };
  links: GatewayIssueAuditColdHistoryReconcileLinkSet;
};

export type GatewayIssueAuditColdHistoryReconcileResponse = GatewayIssueAuditColdHistoryReconcileDetailResponse;

export type GatewayIssueAuditColdHistoryReconcileMutationResponse = {
  visibility: GatewayVisibilitySummary;
  query: GatewayIssueAuditColdHistoryReconcileMutationQuery;
  page: GatewayListPage;
  summary: GatewayIssueAuditColdHistoryReconcileMutationSummary;
  items: GatewayIssueAuditColdHistoryReconcileMutationRecord[];
};

export type GatewayIssueAuditRunInput = {
  scope?: GatewayIssueAuditRunScope;
  taskId?: string;
  reason?: string;
};

export type GatewayIssueAuditProvenance = {
  lastAuditRunId?: string;
  lastAuditTrigger?: GatewayIssueAuditRunTrigger;
  lastAuditScope?: GatewayIssueAuditRunScope;
  firstDetectedByRunId?: string;
  lastDetectedByRunId?: string;
  lastArchivedByRunId?: string;
  firstDetected?: GatewayIssueAuditReferenceSnapshot;
  lastDetected?: GatewayIssueAuditReferenceSnapshot;
  lastArchived?: GatewayIssueAuditReferenceSnapshot;
  lastAudit?: GatewayIssueAuditReferenceSnapshot;
  trail: GatewayIssueAuditTrailEntry[];
  trailSummary?: GatewayIssueAuditTrailSummary;
  rollupSummary?: GatewayIssueAuditTrailRollupSummary;
  rollupHistorySummary?: GatewayIssueAuditTrailRollupSummary;
  rollupHistoryCompactedSummary?: GatewayIssueAuditTrailRollupSummary;
  coldHistory?: GatewayIssueAuditColdHistoryArchive;
  repair?: GatewayIssueAuditRepairSummary;
  repairCoverage?: GatewayIssueAuditRepairCoverage;
  trailLimit?: number;
  rollupLimit?: number;
  rollupHistoryLimit?: number;
  trailDroppedCount?: number;
  links: {
    lastAuditRun?: string;
    lastAuditArtifact?: string;
    firstDetectedByRun?: string;
    firstDetectedByArtifact?: string;
    lastDetectedByRun?: string;
    lastDetectedByArtifact?: string;
    lastArchivedByRun?: string;
    lastArchivedByArtifact?: string;
  };
};

export type GatewayIssueAuditReferenceSnapshot = {
  runId: string;
  observedAt: string;
  trigger?: GatewayIssueAuditRunTrigger;
  scope?: GatewayIssueAuditRunScope;
  artifactRetentionState: GatewayIssueAuditArtifactRetentionState | "pruned";
  links: {
    run?: string;
    artifact?: string;
  };
};

export type GatewayIssueAuditTrailEvent = "detected" | "archived";

export type GatewayIssueAuditTrailEntry = GatewayIssueAuditReferenceSnapshot & {
  event: GatewayIssueAuditTrailEvent;
  currentlyDetected: boolean;
};

export type GatewayIssueAuditTrailSummary = {
  totalEntries: number;
  detectedEntries: number;
  archivedEntries: number;
  droppedEntries: number;
  firstObservedAt: string;
  lastObservedAt: string;
  firstRunId: string;
  lastRunId: string;
};

export type GatewayIssueAuditTrailRollupRecord = {
  totalEntries: number;
  detectedEntries: number;
  archivedEntries: number;
  firstObservedAt: string;
  lastObservedAt: string;
  firstRunId: string;
  lastRunId: string;
  links: {
    firstRun?: string;
    firstArtifact?: string;
    lastRun?: string;
    lastArtifact?: string;
  };
};

export type GatewayIssueAuditTrailRollupSummary = {
  totalRollups: number;
  totalEntries: number;
  detectedEntries: number;
  archivedEntries: number;
  firstObservedAt: string;
  lastObservedAt: string;
  firstRunId: string;
  lastRunId: string;
};

export type GatewayTaskControlStateSnapshot = {
  summary: GatewayTaskControlStateSummary;
  execution?: GatewayExecutionRunActivitySnapshot;
  eventStreams?: GatewayTaskEventStoreSummary;
  issueAudit?: GatewayIssueAuditStateSummary;
  visibility?: GatewayVisibilitySummary;
  activeTasks: Array<{
    taskId: string;
    title: string;
    sessionId: string;
    workspaceId?: string;
    status: GatewayAsyncControlStatus;
    attempt: number;
    retryOfTaskId?: string;
    queuePosition?: number;
    enqueuedAt: string;
    startedAt?: string;
    cancellationRequestedAt?: string;
    updatedAt: string;
  }>;
  recentlyRecovered: Array<{
    taskId: string;
    title: string;
    sessionId: string;
    recoveredAt: string;
    recoveryReason?: string;
    status: GatewayAsyncControlStatus;
  }>;
};

export type GatewayTaskEventSource =
  | "gateway"
  | "timeline"
  | "execution"
  | "task_result";

export type GatewayTaskEventRecord = {
  id: string;
  taskId: string;
  sessionId: string;
  sequence: number;
  source: GatewayTaskEventSource;
  type: string;
  message: string;
  createdAt: string;
  terminal?: boolean;
  data?: JsonObject;
};

export type GatewayTaskEventStoreSummary = {
  trackedTaskCount: number;
  persistedLogCount: number;
  activeSubscriberCount: number;
  liveTaskCount: number;
};

export type GatewayTaskEventListResponse = {
  taskId: string;
  latestSequence: number;
  terminal: boolean;
  truncated: boolean;
  persisted: boolean;
  subscriberCount: number;
  artifactId?: string;
  events: GatewayTaskEventRecord[];
};

export type GatewayTaskSubmissionInput = {
  submissionMode?: GatewayTaskSubmissionMode;
  taskTypeHint?: TaskType;
  priority?: TaskPriority;
  title?: string;
  instruction?: string;
  objective?: string;
  sessionId?: string;
  threadId?: string;
  parentTaskId?: string;
  userId?: string;
  channelId?: string;
  suffix?: string;
  metadata?: JsonObject;
  control?: GatewayAsyncControlInput;
  workspace?: {
    workspaceId?: string;
    rootDir?: string;
    cwd?: string;
  };
};

export type GatewayTaskRetryInput = {
  submissionMode?: GatewayTaskSubmissionMode;
  control?: GatewayAsyncControlInput;
};

export type GatewayTaskListQuery = {
  sessionId?: string;
  workspaceId?: string;
  threadId?: string;
  parentTaskId?: string;
  principalId?: string;
  taskType?: TaskType;
  status?: TaskState["status"];
  limit?: number;
  cursor?: string;
};

export type GatewaySessionListQuery = {
  workspaceId?: string;
  userId?: string;
  channelId?: string;
  source?: "gateway" | "api" | "system" | "subagent";
  limit?: number;
  cursor?: string;
};

export type GatewayArtifactListQuery = {
  taskId?: string;
  sessionId?: string;
  workspaceId?: string;
  kind?: Artifact["kind"];
  limit?: number;
  cursor?: string;
};

export type GatewayDiagnosticStateResponse = {
  workspaceIds: string[];
  sessions: Array<{
    id: string;
    workspaceId?: string;
    activeTaskId?: string;
    source: "gateway" | "api" | "system" | "subagent";
  }>;
  taskCount: number;
  artifactCount: number;
  timelineEventCount: number;
  bindingCount: number;
  memory: GatewayMemoryRuntimeSummary;
  runtime: GatewayRuntimeSummary;
  operations: GatewayOperationsSummary;
  taskControl: GatewayTaskControlStateSummary;
  taskEventStreams: GatewayTaskEventStoreSummary;
  auth: GatewayAuthStateSummary;
  visibility: GatewayVisibilitySummary;
  execution?: GatewayExecutionRunSummary;
  activeExecutionRuns?: GatewayExecutionRunRecord[];
  issues?: GatewayIssueSummary;
  issueAudit?: GatewayIssueAuditStateSummary;
  learning?: GatewayLearningSummary;
  sample?: {
    workspaceId: string;
    codingTaskId: string;
    analysisTaskId: string;
    analysisSessionId: string;
    analysisChildTaskId: string;
    hybridTaskId: string;
    hybridSessionId: string;
  };
};

export type GatewayLearningAvailability = "available" | "unavailable" | "degraded";

export type GatewayLearningApprovalStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "not_required"
  | "unknown";

export type GatewayLearningListQuery = {
  workspaceId?: string;
  sessionId?: string;
  taskId?: string;
  principalId?: string;
  kind?: string;
  status?: string;
  approvalStatus?: GatewayLearningApprovalStatus;
  limit?: number;
  cursor?: string;
};

export type GatewayLearningRecord = {
  id: string;
  kind: string;
  status: string;
  title: string;
  summary?: string;
  source?: string;
  principalId?: string;
  workspaceId?: string;
  sessionId?: string;
  taskId?: string;
  artifactIds: string[];
  tags: string[];
  createdAt: string;
  updatedAt?: string;
  approvalStatus: GatewayLearningApprovalStatus;
  links: {
    self: string;
    selfV1: string;
    task?: string;
    session?: string;
    workspace?: string;
  };
};

export type GatewayLearningSummary = {
  availability: GatewayLearningAvailability;
  total: number;
  pendingApprovalCount: number;
  approvedCount: number;
  rejectedCount: number;
  linkedTaskCount: number;
  linkedWorkspaceCount: number;
  latestUpdatedAt?: string;
  message?: string;
  byKind: Array<{
    kind: string;
    count: number;
  }>;
  byStatus: Array<{
    status: string;
    count: number;
  }>;
  links: {
    list: string;
    listV1: string;
    detailTemplate: string;
    detailTemplateV1: string;
  };
};

export type GatewayLearningWorkflowEvent = {
  id: string;
  eventType: string;
  fromStatus?: string;
  toStatus: string;
  approvalStatus: GatewayLearningApprovalStatus;
  actorId?: string;
  actorDisplayName?: string;
  createdAt: string;
  note?: string;
};

export type GatewayLearningGovernance = {
  policyMode: "observe" | "review" | "promotion" | "rollback_watch";
  priority: "low" | "medium" | "high";
  reasons: string[];
  batchEligible: boolean;
  stalePending: boolean;
  requiresRelearning: boolean;
};

export type GatewayLearningImpact = {
  scope: "task" | "session" | "thread" | "workspace" | "skill" | "platform";
  explanation: string;
  taskLinked: boolean;
  sessionLinked: boolean;
  threadLinked: boolean;
  workspaceLinked: boolean;
  artifactCount: number;
  memoryRecordCount: number;
  executionRunCount: number;
  relatedRecordCount: number;
  publishedSkillId?: string;
};

export type GatewayLearningVersionComparison = {
  basis: string;
  changed: boolean;
  summary: string;
  previousRecordId?: string;
  addedTags: string[];
  removedTags: string[];
  changedFields: string[];
};

export type GatewayLearningAutomation = {
  nudgeCount: number;
  lastNudgedAt?: string;
  relearningRequested: boolean;
  relearningRecordId?: string;
  effectiveness: {
    usedCount: number;
    helpfulCount: number;
    harmfulCount: number;
    lastEvaluatedAt?: string;
  };
};

export type GatewayLearningSkillLifecycle =
  | "proposed"
  | "approved"
  | "published"
  | "rejected"
  | "rolled_back"
  | "relearning_requested";

export type GatewayLearningSkillSnapshotSummary = {
  id: string;
  name: string;
  description: string;
  version?: string;
  tags: string[];
  enabled: boolean;
  workspaceId?: string;
  sourceUri?: string;
  loadedAt?: string;
  updatedAt?: string;
};

export type GatewayLearningSkillSummary = {
  lifecycle: GatewayLearningSkillLifecycle;
  reason?: string;
  proposed?: GatewayLearningSkillSnapshotSummary;
  published?: GatewayLearningSkillSnapshotSummary;
  publishedSkillId?: string;
  publishedSkillVersion?: string;
  rolledBackSkillId?: string;
  rollbackRelearningRecordId?: string;
  sourceLearningRecordIds: string[];
  blockers: string[];
};

export type GatewayLearningDetailResponse = {
  visibility: GatewayVisibilitySummary;
  learning: GatewayLearningRecord;
  availableActions: GatewayLearningAction[];
  workflowEvents: GatewayLearningWorkflowEvent[];
  governance: GatewayLearningGovernance;
  impact: GatewayLearningImpact;
  versionComparison: GatewayLearningVersionComparison;
  automation: GatewayLearningAutomation;
  skill?: GatewayLearningSkillSummary;
  raw?: JsonObject;
  related: {
    task?: {
      id: string;
      link: string;
    };
    session?: {
      id: string;
      link: string;
    };
    workspace?: {
      id: string;
      link: string;
    };
    artifacts: Array<{
      id: string;
      link: string;
    }>;
  };
};

export type GatewayLearningAction =
  | "request_approval"
  | "approve"
  | "reject"
  | "apply"
  | "archive"
  | "mark_helpful"
  | "mark_needs_review";

export type GatewayLearningTransitionInput = {
  action: GatewayLearningAction;
  note?: string;
};

export type GatewayLearningBatchTransitionInput = {
  ids: string[];
  action: GatewayLearningAction;
  note?: string;
};

export type GatewayLearningTransitionResponse = GatewayLearningDetailResponse & {
  action: GatewayLearningAction;
};

export type GatewayLearningBatchTransitionResponse = {
  action: GatewayLearningAction;
  count: number;
  succeededCount: number;
  failedCount: number;
  results: Array<{
    id: string;
    status: "applied" | "skipped" | "failed";
    detail?: string;
  }>;
};

export type GatewayExecutionRunQuery = {
  taskId?: string;
  sessionId?: string;
  workspaceId?: string;
  principalId?: string;
  status?: ExecutionRunStatus;
  target?: ExecutionTargetKind;
  health?: GatewayExecutionRunHealth;
  eventSource?: GatewayExecutionRunEventSource;
  activeOnly?: boolean;
  limit?: number;
  cursor?: string;
};

export type GatewayExecutionRunEventSource = "result" | "live" | "none";
export type GatewayExecutionRunHealth = "terminal" | "healthy" | "waiting_for_live" | "stale";
export type GatewayExecutionRunHealthReason =
  | "terminal"
  | "live_recently_updated"
  | "awaiting_first_live_event"
  | "missing_initial_live_event"
  | "live_event_stale";
export type GatewayExecutionHealthPolicy = {
  firstLiveEventGraceMs: number;
  staleLiveEventThresholdMs: number;
};

export type GatewayExecutionRunLiveEventPreview = {
  type: ExecutionEvent["type"];
  message: string;
  timestamp: string;
};

export type GatewayExecutionRunLiveSummary = {
  artifactId: string;
  capturedEventCount: number;
  bufferedEventCount: number;
  truncated: boolean;
  lastEventAt?: string;
  latestEvent?: GatewayExecutionRunLiveEventPreview;
};

export type GatewayExecutionRunLiveState = GatewayExecutionRunLiveSummary & {
  updatedAt: string;
  events: ExecutionEvent[];
};

export type GatewayExecutionRunRecord = {
  runId: string;
  taskId: string;
  sessionId: string;
  threadId?: string;
  workspaceId?: string;
  taskType: TaskType;
  taskTitle: string;
  taskStatus: TaskState["status"];
  principalId?: string;
  principalDisplayName?: string;
  target: {
    id: string;
    kind: ExecutionTargetKind;
    displayName: string;
  };
  status: ExecutionRunStatus;
  approvalMode: ExecutionRun["approvalMode"];
  retryCount: number;
  runtimeSessionId?: string;
  runtimeRunId?: string;
  workingDirectory?: string;
  startedAt?: string;
  completedAt?: string;
  updatedAt: string;
  summary?: string;
  resultStatus?: ExecutionResult["status"];
  artifactCount: number;
  fileChangeCount: number;
  eventCount: number;
  eventSource: GatewayExecutionRunEventSource;
  health: GatewayExecutionRunHealth;
  healthReason: GatewayExecutionRunHealthReason;
  healthObservedAt: string;
  healthThresholdMs?: number;
  liveLagMs?: number;
  live?: GatewayExecutionRunLiveSummary;
};

export type GatewayExecutionRunSummary = {
  total: number;
  queued: number;
  starting: number;
  running: number;
  waitingApproval: number;
  completed: number;
  failed: number;
  cancelled: number;
  timedOut: number;
  liveTracked: number;
  liveTruncated: number;
  liveBufferedEventCount: number;
  runningWithoutLive: number;
  healthyActive: number;
  waitingForLiveActive: number;
  staleActive: number;
  healthPolicy: GatewayExecutionHealthPolicy;
  maxActiveLiveLagMs?: number;
  latestLiveEventAt?: string;
  byTarget: Array<{
    target: ExecutionTargetKind;
    count: number;
  }>;
};

export type GatewayExecutionRunListResponse = {
  visibility: GatewayVisibilitySummary;
  summary: GatewayExecutionRunSummary;
  runs: GatewayExecutionRunRecord[];
};

export type GatewayExecutionRunDetailResponse = {
  visibility: GatewayVisibilitySummary;
  run: GatewayExecutionRunRecord;
  task: {
    id: string;
    sessionId: string;
    threadId?: string;
    workspaceId?: string;
    title: string;
    taskType: TaskType;
    status: TaskState["status"];
    principalId?: string;
    principalDisplayName?: string;
  };
  execution: {
    run: ExecutionRun;
    result?: ExecutionResult;
    events: ExecutionEvent[];
    eventSource: GatewayExecutionRunEventSource;
    live?: GatewayExecutionRunLiveState;
  };
  artifacts: Array<{
    id: string;
    kind: string;
    label: string;
    path?: string;
    createdAt: string;
    updatedAt?: string;
  }>;
  timeline: TaskTimelineEvent[];
};

export type GatewayArtifactDetailResponse = {
  visibility: GatewayVisibilitySummary;
  artifact: Artifact;
};

export type GatewayIssueSeverity = "error" | "warning";

export type GatewayIssueScope = "task" | "execution_run";

export type GatewayIssueStatus = "open" | "acknowledged" | "resolved";

export type GatewayIssueTriageState = {
  status: GatewayIssueStatus;
  observedAt: string;
  updatedAt: string;
  note?: string;
  actorPrincipalId?: string;
  actorPrincipalDisplayName?: string;
  actorRequestId?: string;
};

export type GatewayIssueRecord = {
  id: string;
  scope: GatewayIssueScope;
  severity: GatewayIssueSeverity;
  code: string;
  title: string;
  message: string;
  taskId?: string;
  runId?: string;
  sessionId?: string;
  workspaceId?: string;
  principalId?: string;
  createdAt: string;
  currentlyDetected: boolean;
  firstObservedAt: string;
  lastObservedAt: string;
  occurrenceCount: number;
  triage: GatewayIssueTriageState;
};

export type GatewayIssueSummary = {
  total: number;
  errorCount: number;
  warningCount: number;
  currentlyDetectedCount: number;
  historicalCount: number;
  openCount: number;
  acknowledgedCount: number;
  resolvedCount: number;
  actionableCount: number;
  byCode: Array<{
    code: string;
    count: number;
  }>;
};

export type GatewayIssueQuery = {
  principalId?: string;
  scope?: GatewayIssueScope;
  severity?: GatewayIssueSeverity;
  status?: GatewayIssueStatus;
  code?: string;
  taskId?: string;
  runId?: string;
  currentlyDetected?: boolean;
  repaired?: boolean;
  repairCoverage?: GatewayIssueAuditRepairCoverageStatus;
  repairCoverageHealth?: GatewayIssueAuditRepairCoverageHealth;
  repairCoverageSource?: GatewayIssueAuditRepairCoverageSource;
  repairCoveragePreserved?: boolean;
  repairCoveragePreservationPolicy?: GatewayIssueAuditRepairCoveragePreservationPolicy;
  repairCoveragePreservationTrigger?: GatewayIssueAuditRepairCoveragePreservationTrigger;
  repairCoveragePreservationFallbackSource?: GatewayIssueAuditRepairCoveragePreservationFallbackSource;
  repairCoveragePreservationSource?: GatewayIssueAuditRepairCoverageSource;
  activeOnly?: boolean;
  limit?: number;
  cursor?: string;
};

export type GatewayIssueTriageInput = {
  status: GatewayIssueStatus;
  note?: string;
};

export type GatewayIssueAuditTrailQuery = {
  limit?: number;
  cursor?: string;
};

export type GatewayListPage = {
  returned: number;
  total: number;
  limit: number;
  offset?: number;
  nextCursor?: string;
  previousCursor?: string;
};

export type GatewayListEnvelope<TItem, TQuery, TSummary = undefined> = {
  visibility: GatewayVisibilitySummary;
  query: TQuery;
  page: GatewayListPage;
  items: TItem[];
  summary?: TSummary;
};

export type GatewayTaskOrchestrationSubagentRequest = {
  stepId: string;
  title: string;
  purpose: string;
  mode: string;
  reason: string;
  executionTarget?: string;
};

export type GatewayTaskOrchestrationSummary = {
  runId?: string;
  plannerUsed?: string;
  mode?: string;
  executionMode?: string;
  executionReason?: string;
  maxExecutionRuns?: number;
  maxConcurrentExecutionRuns?: number;
  maxConcurrentMemoryJobs?: number;
  sandboxDecision?: string;
  sandboxReasons?: string[];
  summary?: string;
  subagentMode?: string;
  subagentDecisionReason?: string;
  maxSubagentDepth?: number;
  maxSiblingSubagents?: number;
  subagentRequestCount?: number;
  subagentRequests?: GatewayTaskOrchestrationSubagentRequest[];
  memoryUsed?: boolean;
  memoryInfluenceCount?: number;
  recallSignalCount?: number;
  workspaceSignalCount?: number;
  middlewareMessageCount?: number;
  advisoryCount?: number;
  memorySignals?: string[];
  recallSignals?: string[];
  workspaceSignals?: string[];
  middlewareMessages?: string[];
};

export type GatewayOrchestrationOverviewSummary = {
  totalTasks: number;
  directResponseCount: number;
  plannerOnlyCount: number;
  planThenExecuteCount: number;
  executionAdapterCount: number;
  agentLoopCount: number;
  heuristicPlannerCount: number;
  llmPlannerCount: number;
  memoryAwareTaskCount: number;
  recallAwareTaskCount: number;
  sandboxConstrainedTaskCount: number;
  subagentTaskCount: number;
  middlewareAdjustedTaskCount: number;
};

export type GatewayTaskDebugSnapshot = {
  visibility: GatewayVisibilitySummary;
  task: TaskState;
  orchestration?: GatewayTaskOrchestrationSummary;
  control?: GatewayTaskControlRecord;
  eventLog: GatewayTaskEventListResponse;
  timeline: TaskTimelineEvent[];
  artifacts: Array<{
    id: string;
    kind: string;
    label: string;
    path?: string;
    createdAt: string;
    updatedAt?: string;
  }>;
  memoryRecords: MemoryRecord[];
  executionRuns: GatewayExecutionRunRecord[];
  anomalies: GatewayIssueRecord[];
  related: {
    session: {
      id: string;
      workspaceId?: string;
      taskCount: number;
    };
    workspace?: {
      id: string;
      sessionCount: number;
      taskCount: number;
    };
  };
};

export type GatewayExecutionRunDebugSnapshot = {
  visibility: GatewayVisibilitySummary;
  detail: GatewayExecutionRunDetailResponse;
  eventLog: GatewayTaskEventListResponse;
  memoryRecords: MemoryRecord[];
  anomalies: GatewayIssueRecord[];
};

export type GatewayIssueListResponse = {
  visibility: GatewayVisibilitySummary;
  summary: GatewayIssueSummary;
  issues: GatewayIssueRecord[];
};

export type GatewayIssueTriageResponse = {
  visibility: GatewayVisibilitySummary;
  issue: GatewayIssueRecord;
  task: {
    id: string;
    sessionId: string;
    workspaceId?: string;
    title: string;
  };
};

export type GatewayIssueHistoryEntry = {
  at: string;
  type: "observed" | "triaged";
  status: GatewayIssueStatus;
  message: string;
  note?: string;
  actorPrincipalId?: string;
  actorPrincipalDisplayName?: string;
  actorRequestId?: string;
};

export type GatewayIssueAvailableAction = {
  id: "triage.open" | "triage.acknowledge" | "triage.resolve" | "task.cancel" | "task.retry";
  label: string;
  method: "POST";
  path: string;
  enabled: boolean;
  reason?: string;
};

export type GatewayIssueLinkSet = {
  issue: string;
  auditTrail?: string;
  auditTrailRollups?: string;
  auditTrailRollupHistory?: string;
  auditTrailRollupColdHistory?: string;
  auditTrailRollupColdHistoryArtifact?: string;
  triage: string;
  task: string;
  taskDebug: string;
  taskEvents: string;
  taskTimeline: string;
  taskArtifacts: string;
  dossierArtifact?: string;
  executionRun?: string;
  executionRunDebug?: string;
};

export type GatewayIssueDetailResponse = {
  visibility: GatewayVisibilitySummary;
  currentlyDetected: boolean;
  issue: GatewayIssueRecord;
  history: GatewayIssueHistoryEntry[];
  task: {
    id: string;
    sessionId: string;
    threadId?: string;
    workspaceId?: string;
    title: string;
    taskType: TaskType;
    status: TaskState["status"];
    async: boolean;
    principalId?: string;
    principalDisplayName?: string;
  };
  executionRun?: {
    runId: string;
    status: ExecutionRunStatus;
    health?: GatewayExecutionRunHealth;
    eventSource?: GatewayExecutionRunEventSource;
    target: {
      id: string;
      kind: ExecutionTargetKind;
      displayName: string;
    };
    startedAt?: string;
    completedAt?: string;
    updatedAt: string;
    live?: GatewayExecutionRunLiveSummary;
  };
  evidence: {
    taskEventLog: {
      latestSequence: number;
      persisted: boolean;
      terminal: boolean;
      artifactId?: string;
      recentEvents: Array<{
        sequence: number;
        source: GatewayTaskEventSource;
        type: string;
        message: string;
        createdAt: string;
      }>;
    };
    timeline: {
      total: number;
      recentEvents: Array<{
        eventType: TaskTimelineEvent["eventType"];
        message: string;
        createdAt: string;
      }>;
    };
    artifacts: {
      total: number;
      executionScoped: number;
    };
    memoryRecords: {
      total: number;
    };
    dossierArtifact?: {
      artifactId: string;
      createdAt: string;
      updatedAt?: string;
    };
  };
  audit?: GatewayIssueAuditProvenance;
  actions: GatewayIssueAvailableAction[];
  links: GatewayIssueLinkSet;
};

export type GatewayIssueAuditTrailResponse = {
  visibility: GatewayVisibilitySummary;
  issue: {
    id: string;
    code: string;
    scope: GatewayIssueScope;
    severity: GatewayIssueSeverity;
    taskId?: string;
    runId?: string;
    currentlyDetected: boolean;
    triageStatus: GatewayIssueStatus;
  };
  query: GatewayIssueAuditTrailQuery;
  page: GatewayListPage;
  items: GatewayIssueAuditTrailEntry[];
  summary?: GatewayIssueAuditTrailSummary;
  rollups?: GatewayIssueAuditTrailRollupSummary;
  links: GatewayIssueLinkSet;
};

export type GatewayIssueAuditTrailRollupResponse = {
  visibility: GatewayVisibilitySummary;
  issue: {
    id: string;
    code: string;
    scope: GatewayIssueScope;
    severity: GatewayIssueSeverity;
    taskId?: string;
    runId?: string;
    currentlyDetected: boolean;
    triageStatus: GatewayIssueStatus;
  };
  query: GatewayIssueAuditTrailQuery;
  page: GatewayListPage;
  items: GatewayIssueAuditTrailRollupRecord[];
  summary?: GatewayIssueAuditTrailRollupSummary;
  historySummary?: GatewayIssueAuditTrailRollupSummary;
  compactedSummary?: GatewayIssueAuditTrailRollupSummary;
  trailSummary?: GatewayIssueAuditTrailSummary;
  links: GatewayIssueLinkSet;
};

export type GatewayIssueAuditTrailRollupHistoryResponse = {
  visibility: GatewayVisibilitySummary;
  issue: {
    id: string;
    code: string;
    scope: GatewayIssueScope;
    severity: GatewayIssueSeverity;
    taskId?: string;
    runId?: string;
    currentlyDetected: boolean;
    triageStatus: GatewayIssueStatus;
  };
  query: GatewayIssueAuditTrailQuery;
  page: GatewayListPage;
  items: GatewayIssueAuditTrailRollupRecord[];
  summary?: GatewayIssueAuditTrailRollupSummary;
  compactedSummary?: GatewayIssueAuditTrailRollupSummary;
  rollupSummary?: GatewayIssueAuditTrailRollupSummary;
  trailSummary?: GatewayIssueAuditTrailSummary;
  links: GatewayIssueLinkSet;
};

export type GatewayIssueAuditColdHistoryArtifactSummary = {
  artifactId: string;
  createdAt: string;
  updatedAt?: string;
  generatedAt?: string;
  segmentCount: number;
  totalEntries: number;
  firstObservedAt?: string;
  lastObservedAt?: string;
  firstRunId?: string;
  lastRunId?: string;
  visibleRollupLimit?: number;
  visibleHistoryLimit?: number;
  reconcile?: {
    reconcileId: string;
    mode: "summary_rebuild";
    reason?: GatewayIssueAuditColdHistoryIntegrityReason;
    reconciledAt?: string;
    links: {
      self: string;
      artifact: string;
    };
  };
  repair?: {
    count: number;
    applyCount: number;
    dryRunCount: number;
    lastReconcileId: string;
    lastReconcileArtifactId?: string;
    lastReason?: GatewayIssueAuditColdHistoryIntegrityReason;
    lastReconciledAt?: string;
    links: {
      reconcile: string;
      reconcileArtifact?: string;
      reconciles: string;
      reconcilesV1: string;
      reconcileMutations: string;
      reconcileMutationsV1: string;
    };
  };
};

export type GatewayIssueAuditColdHistoryRetention = {
  visibleRollupLimit?: number;
  visibleRollupSegments: number;
  visibleRollupEntries: number;
  visibleHistoryLimit?: number;
  retainedHistorySegments: number;
  retainedHistoryEntries: number;
  archivedSegments: number;
  archivedEntries: number;
  totalSegments: number;
  totalEntries: number;
};

export type GatewayIssueAuditColdHistoryArchive = {
  summary: GatewayIssueAuditTrailRollupSummary;
  retention: GatewayIssueAuditColdHistoryRetention;
  artifact?: GatewayIssueAuditColdHistoryArtifactSummary;
  links: {
    query: string;
    artifact?: string;
    reconcile?: string;
    reconcileArtifact?: string;
    reconciles?: string;
    reconcilesV1?: string;
    reconcileMutations?: string;
    reconcileMutationsV1?: string;
  };
};

export type GatewayIssueAuditTrailRollupColdHistoryResponse = {
  visibility: GatewayVisibilitySummary;
  issue: {
    id: string;
    code: string;
    scope: GatewayIssueScope;
    severity: GatewayIssueSeverity;
    taskId?: string;
    runId?: string;
    currentlyDetected: boolean;
    triageStatus: GatewayIssueStatus;
  };
  query: GatewayIssueAuditTrailQuery;
  page: GatewayListPage;
  items: GatewayIssueAuditTrailRollupRecord[];
  summary?: GatewayIssueAuditTrailRollupSummary;
  rollupSummary?: GatewayIssueAuditTrailRollupSummary;
  rollupHistorySummary?: GatewayIssueAuditTrailRollupSummary;
  trailSummary?: GatewayIssueAuditTrailSummary;
  archive?: GatewayIssueAuditColdHistoryArchive;
  artifact?: GatewayIssueAuditColdHistoryArtifactSummary;
  links: GatewayIssueLinkSet;
};

export type GatewayIssueAuditTaskRecord = {
  taskId: string;
  sessionId: string;
  workspaceId?: string;
  taskStatus: TaskState["status"];
  metadataUpdated: boolean;
  issueCount: number;
  currentlyDetectedCount: number;
  historicalCount: number;
  issueCodes: string[];
  coldHistory: GatewayIssueAuditTaskColdHistorySummary;
};

export type GatewayIssueAuditChangeRecord = {
  issueId: string;
  code: string;
  severity: GatewayIssueSeverity;
  scope: GatewayIssueScope;
  taskId: string;
  runId?: string;
  sessionId: string;
  workspaceId?: string;
  principalId?: string;
  currentlyDetected: boolean;
  triageStatus: GatewayIssueStatus;
};

export type GatewayIssueAuditCodeSummary = {
  code: string;
  count: number;
  currentlyDetectedCount: number;
  historicalCount: number;
  errorCount: number;
  warningCount: number;
  openCount: number;
  acknowledgedCount: number;
  resolvedCount: number;
};

export type GatewayIssueAuditRunDetailResponse = {
  visibility: GatewayVisibilitySummary;
  run: GatewayIssueAuditRunRecord;
  summary: GatewayIssueSummary;
  tasks: GatewayIssueAuditTaskRecord[];
  changes: {
    introduced: GatewayIssueAuditChangeRecord[];
    archived: GatewayIssueAuditChangeRecord[];
  };
  codes: GatewayIssueAuditCodeSummary[];
  artifact?: {
    artifactId: string;
    createdAt: string;
    updatedAt?: string;
  };
  links: GatewayIssueAuditRunLinkSet;
};

export type GatewayAdminOverviewResponse = {
  requestId: string;
  auth: GatewayAuthPolicySummary;
  memory: GatewayMemoryRuntimeSummary;
  runtime: GatewayRuntimeSummary;
  operations: GatewayOperationsSummary;
  learning: GatewayLearningSummary;
  orchestration: GatewayOrchestrationOverviewSummary;
  summary: {
    sessionCount: number;
    taskCount: number;
    activeTaskCount: number;
    asyncTaskCount: number;
    artifactCount: number;
    unattributedTaskCount: number;
  };
  control: GatewayTaskControlStateSummary;
  eventStreams: GatewayTaskEventStoreSummary;
  execution: GatewayExecutionRunSummary;
  activeExecutionRuns: GatewayExecutionRunRecord[];
  issues: GatewayIssueSummary;
  issueAudit?: GatewayIssueAuditStateSummary;
  principals: Array<{
    principal: GatewayPrincipalSnapshot;
    taskCount: number;
    sessionCount: number;
    activeTaskCount: number;
    asyncTaskCount: number;
    queuedCount: number;
    runningCount: number;
    completedCount: number;
    failedCount: number;
    cancelledCount: number;
    latestTaskAt?: string;
    workspaceIds: string[];
    sessionIds: string[];
    recentTaskIds: string[];
  }>;
  recentExecutionRuns: GatewayExecutionRunRecord[];
  recentIssues: GatewayIssueRecord[];
  recentLearnings: GatewayLearningRecord[];
  recentTasks: Array<{
    taskId: string;
    title: string;
    sessionId: string;
    workspaceId?: string;
    taskType: TaskType;
    status: TaskState["status"];
    async: boolean;
    orchestrationMode?: string;
    orchestrationExecutionMode?: string;
    orchestrationPlannerUsed?: string;
    orchestrationSandboxDecision?: string;
    orchestrationSubagentRequestCount?: number;
    orchestrationMemoryUsed?: boolean;
    orchestrationRecallSignalCount?: number;
    orchestrationSummary?: string;
    principalId?: string;
    principalDisplayName?: string;
    createdAt: string;
    updatedAt: string;
  }>;
};

export type GatewayOperationsSummary = {
  release: {
    installMode: "linked" | "standalone";
    currentReleaseId?: string;
    stateBackend: "memory" | "local" | "sqlite";
    stateFile?: string;
    stateDirectory?: string;
    resetOnBoot: boolean;
  };
  readiness: {
    status: "ready" | "degraded";
    checks: Array<{
      name: "memory" | "hermes" | "auth" | "state";
      status: "pass" | "warn";
      detail: string;
    }>;
  };
  recovery: {
    recoveredTaskCount: number;
    recentlyRecovered: Array<{
      taskId: string;
      title: string;
      sessionId: string;
      recoveredAt: string;
      recoveryReason?: string;
      status: GatewayAsyncControlStatus;
    }>;
  };
  logs: {
    level: string;
    file?: string;
    tail?: string[];
  };
};
