export function renderGatewayAdminClientBootstrap(bootPayload: string): string {
  return `      const boot = ${bootPayload};
      const state = {
        timer: null,
        live: true,
        principal: null,
        overview: null,
        selectedIssueId: null,
        selectedTaskId: null,
        issueDetail: null,
        taskDetail: null,
        selectedRunId: null,
        runDetail: null,
        selectedArtifactId: null,
        artifactDetail: null,
        selectedLearningId: null,
        selectedLearningIds: [],
        learningDetail: null,
        recentLearnings: [],
        auditRuns: [],
        reconciles: [],
        actionBusy: false,
        queryScope: "issues",
        queryBusy: false,
        queryRequest: null,
        queryResponse: null,
        emptyState: {
          issue: null,
          task: null,
          run: null,
          artifact: null,
          learning: null
        },
        requestVersion: {
          refresh: 0,
          issue: 0,
          task: 0,
          run: 0,
          artifact: 0,
          learning: 0,
          query: 0
        }
      };

      const terminalTaskStatuses = new Set(["completed", "failed", "cancelled"]);
      const issueStatusMap = {
        "triage.open": "open",
        "triage.acknowledge": "acknowledged",
        "triage.resolve": "resolved"
      };

      const baseUrlInput = document.getElementById("base-url");
      const headerNameInput = document.getElementById("header-name");
      const apiKeyInput = document.getElementById("api-key");
      const refreshButton = document.getElementById("refresh-button");
      const toggleLiveButton = document.getElementById("toggle-live-button");
      const actionNotice = document.getElementById("action-notice");
      const issueWorkspace = document.getElementById("issue-workspace");
      const taskWorkspace = document.getElementById("task-workspace");
      const runWorkspace = document.getElementById("run-workspace");
      const artifactWorkspace = document.getElementById("artifact-workspace");
      const learningWorkspace = document.getElementById("learning-workspace");
      const learningSelectionSummary = document.getElementById("learning-selection-summary");
      const learningBatchButtons = Array.from(document.querySelectorAll("[data-learning-batch-action]"));
      const auditOperationsScope = document.getElementById("audit-operations-scope");
      const auditOperationsResult = document.getElementById("audit-operations-result");
      const auditRunsList = document.getElementById("audit-runs-list");
      const auditReconcilesList = document.getElementById("audit-reconciles-list");
      const operatorQueryForm = document.getElementById("operator-query-form");
      const operatorQueryStatus = document.getElementById("operator-query-status");
      const operatorQuerySummary = document.getElementById("operator-query-summary");
      const operatorQueryResults = document.getElementById("operator-query-results");
      const queryRunButton = document.getElementById("query-run-button");
      const queryResetButton = document.getElementById("query-reset-button");
      const queryScopeButtons = Array.from(document.querySelectorAll("[data-query-scope-switch]"));
      const queryScopeGroups = Array.from(document.querySelectorAll("[data-query-scope-group]"));

      const storageKeys = {
        baseUrl: "engram.admin.baseUrl",
        headerName: "engram.admin.headerName",
        apiKey: "engram.admin.apiKey"
      };

      const operatorQueryFields = {
        common: {
          principalId: document.getElementById("query-principal-id"),
          limit: document.getElementById("query-limit")
        },
        issues: {
          taskId: document.getElementById("query-issue-task-id"),
          runId: document.getElementById("query-issue-run-id"),
          code: document.getElementById("query-issue-code"),
          scope: document.getElementById("query-issue-scope"),
          severity: document.getElementById("query-issue-severity"),
          status: document.getElementById("query-issue-status"),
          currentlyDetected: document.getElementById("query-issue-currently-detected"),
          repaired: document.getElementById("query-issue-repaired"),
          activeOnly: document.getElementById("query-issue-active-only"),
          repairCoverage: document.getElementById("query-issue-repair-coverage"),
          repairCoverageHealth: document.getElementById("query-issue-repair-coverage-health"),
          repairCoverageSource: document.getElementById("query-issue-repair-coverage-source"),
          repairCoveragePreserved: document.getElementById("query-issue-repair-coverage-preserved"),
          repairCoveragePreservationPolicy: document.getElementById("query-issue-repair-coverage-preservation-policy"),
          repairCoveragePreservationTrigger: document.getElementById("query-issue-repair-coverage-preservation-trigger"),
          repairCoveragePreservationFallbackSource: document.getElementById("query-issue-repair-coverage-preservation-fallback-source"),
          repairCoveragePreservationSource: document.getElementById("query-issue-repair-coverage-preservation-source")
        },
        tasks: {
          sessionId: document.getElementById("query-task-session-id"),
          workspaceId: document.getElementById("query-task-workspace-id"),
          threadId: document.getElementById("query-task-thread-id"),
          parentTaskId: document.getElementById("query-task-parent-task-id"),
          taskType: document.getElementById("query-task-type"),
          status: document.getElementById("query-task-status")
        },
        runs: {
          taskId: document.getElementById("query-run-task-id"),
          sessionId: document.getElementById("query-run-session-id"),
          workspaceId: document.getElementById("query-run-workspace-id"),
          status: document.getElementById("query-run-status"),
          target: document.getElementById("query-run-target"),
          health: document.getElementById("query-run-health"),
          eventSource: document.getElementById("query-run-event-source"),
          activeOnly: document.getElementById("query-run-active-only")
        }
      };
`;
}
