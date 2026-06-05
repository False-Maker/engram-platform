import assert from "node:assert/strict";

import {
  createLearningDomain,
  type LearningStore
} from "@engram/core-learning";
import { PLATFORM_LEARNING_GOVERNANCE_SWEEP_METADATA_KEY } from "@engram/core-platform";

import { startGatewayDiagnosticServer } from "./diagnostic-server.js";

type LearningCapableGatewayEnvironment = {
  clock: {
    now(): string;
  };
  ids: {
    next(prefix: string): string;
  };
  services?: {
    learningStore?: LearningStore;
    skillStore?: {
      get(id: string): { enabled: boolean } | undefined;
    };
  };
  learningStore?: LearningStore;
};

function resolveLearningStore(env: LearningCapableGatewayEnvironment): LearningStore | undefined {
  return env.learningStore ?? env.services?.learningStore;
}

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) {
    throw new Error(message);
  }

  return value;
}

const handle = await startGatewayDiagnosticServer({
  port: 0,
  bootstrapSample: false,
  auth: {
    enabled: true,
    headerName: "x-api-key",
    principals: [
      {
        id: "gateway-admin",
        displayName: "Gateway Admin",
        apiKey: "rbac-admin-secret",
        roles: ["admin"]
      },
      {
        id: "gateway-operator",
        displayName: "Gateway Operator",
        apiKey: "rbac-operator-secret",
        roles: ["operator"]
      }
    ]
  }
});

try {
  const baseUrl = `http://127.0.0.1:${handle.port}`;
  const headersFor = (apiKey: string) => ({
    "x-api-key": apiKey
  });

  const fetchJson = async (
    path: string,
    apiKey: string,
    init?: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
    }
  ) => {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        ...headersFor(apiKey),
        ...(init?.headers ?? {})
      }
    });
    assert(response.headers.get("x-request-id"), `Expected ${path} responses to expose x-request-id`);
    return {
      status: response.status,
      body: await response.json()
    };
  };

  const operatorTaskResponse = await fetchJson("/api/tasks", "rbac-operator-secret", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      submissionMode: "sync",
      taskTypeHint: "analysis",
      sessionId: "session_learning_visibility_v1",
      threadId: "thread_learning_visibility_v1",
      title: "Learning visibility operator task",
      instruction: "Produce a completed task so the learning domain can attach one operator-visible learning record.",
      objective: "Verify the learning summary surfaces on operator/admin gateway paths."
    })
  });
  assert.equal(operatorTaskResponse.status, 200, "Expected operator sync submissions to succeed for learning verification");

  const operatorTaskBody = operatorTaskResponse.body as {
    task: {
      id: string;
      sessionId: string;
      threadId?: string;
      workspaceId?: string;
      executionRuns?: Array<{ id: string }>;
      result?: {
        id?: string;
      };
    };
  };

  const learningStore = required(
    resolveLearningStore(handle.env as unknown as LearningCapableGatewayEnvironment),
    "Expected gateway environment to expose learningStore for learning-domain verification"
  );

  const generatedTaskLearningRecords = await learningStore.list({
    taskId: operatorTaskBody.task.id
  });
  assert(
    generatedTaskLearningRecords.some((record) => record.kind === "learning"),
    "Expected task completion to generate at least one policy-driven learning insight record"
  );
  const userModelMemory = await handle.env.memoryStore.search({
    scopes: ["user"],
    sessionId: operatorTaskBody.task.sessionId,
    tags: ["user_model"],
    includeExpired: true
  });
  assert(
    (userModelMemory.total ?? userModelMemory.records.length) >= 1,
    "Expected task completion to write at least one user-scoped learning model record"
  );
  const workspaceRecallMemory = await handle.env.memoryStore.search({
    scopes: ["workspace"],
    workspaceId: operatorTaskBody.task.workspaceId ?? "workspace_main",
    tags: ["recall_index"],
    includeExpired: true
  });
  assert(
    (workspaceRecallMemory.total ?? workspaceRecallMemory.records.length) >= 1,
    "Expected task completion to write at least one workspace recall-index memory record"
  );

  const learningDomain = createLearningDomain({
    store: learningStore,
    clock: handle.env.clock,
    ids: handle.env.ids
  });

  const learningRecord = await learningDomain.captureLearning({
    title: "Operator-visible platform-native learning summary",
    summary: "Gateway operator/admin surfaces should expose a learning summary after a task-linked learning record is captured.",
    ownership: {
      primary: {
        kind: "task",
        id: operatorTaskBody.task.id
      },
      workspaceId: operatorTaskBody.task.workspaceId ?? "workspace_main",
      sessionId: operatorTaskBody.task.sessionId,
      ...(operatorTaskBody.task.threadId ? { threadId: operatorTaskBody.task.threadId } : {}),
      taskId: operatorTaskBody.task.id
    },
    author: {
      kind: "platform",
      id: "engram-platform",
      displayName: "Engram Platform"
    },
    tags: ["platform-native", "learning-domain", "v1"],
    evidence: {
      executionRunIds: operatorTaskBody.task.executionRuns?.map((run) => run.id) ?? [],
      ...(operatorTaskBody.task.result?.id ? { taskResultId: operatorTaskBody.task.result.id } : {})
    },
    content: {
      statement: "Completed tasks should surface a task-linked learning summary in operator/admin gateway views.",
      category: "domain",
      applicability: "workspace",
      confidence: 0.8,
      evidence: ["operator-owned task completed successfully"],
      recommendedActions: ["Render learning summary totals in state and admin overview responses."],
      invalidationSignals: ["Learning summary is missing from operator/admin responses."]
    }
  });

  const candidateSkillId = "candidate/learning-domain/operator-visible-pattern";
  const skillOutcomeRecord = await learningDomain.captureSkillCrystallizationOutcome({
    title: "Operator-approved skill candidate",
    summary: "Promote a proposed skill through approve/apply/archive transitions.",
    ownership: {
      primary: {
        kind: "task",
        id: operatorTaskBody.task.id
      },
      workspaceId: operatorTaskBody.task.workspaceId ?? "workspace_main",
      sessionId: operatorTaskBody.task.sessionId,
      ...(operatorTaskBody.task.threadId ? { threadId: operatorTaskBody.task.threadId } : {}),
      taskId: operatorTaskBody.task.id
    },
    author: {
      kind: "platform",
      id: "engram-platform",
      displayName: "Engram Platform"
    },
    tags: ["skill-candidate", "learning-domain", "v1"],
    evidence: {
      relatedRecordIds: [learningRecord.id],
      executionRunIds: operatorTaskBody.task.executionRuns?.map((run) => run.id) ?? [],
      ...(operatorTaskBody.task.result?.id ? { taskResultId: operatorTaskBody.task.result.id } : {})
    },
    approvalMode: "human",
    autoRequestApproval: true,
    content: {
      outcome: "proposed",
      reason: "The task exposed a reusable operator-visible learning pattern.",
      sourceLearningRecordIds: [learningRecord.id],
      proposedSkill: {
        id: candidateSkillId,
        name: "Operator Visible Learning Pattern",
        description: "Candidate skill promoted from learning-domain verification.",
        format: "markdown",
        version: "1.0.0",
        tags: ["candidate", "learning-domain"],
        enabled: false,
        loadedAt: handle.env.clock.now(),
        metadata: {
          generatedContent: "# Operator Visible Learning Pattern"
        }
      },
      blockers: []
    }
  });

  const adminOverview = await fetchJson("/api/admin/overview", "rbac-admin-secret");
  const adminOverviewBody = adminOverview.body as {
    learning?: {
      total: number;
      pendingApprovalCount: number;
      linkedTaskCount: number;
      byKind: Array<{ kind: string; count: number }>;
      links: {
        list: string;
        detailTemplate: string;
      };
    };
  };
  assert.equal(adminOverview.status, 200, "Expected admin overview to be readable during learning verification");
  const adminLearning = required(
    adminOverviewBody.learning,
    "Expected admin overview to expose a learning summary"
  );
  assert(adminLearning.total >= 1, "Expected admin overview learning summary to count the captured learning record");
  assert(
    adminLearning.linkedTaskCount >= 1,
    "Expected admin overview learning summary to count at least one linked task"
  );
  assert(
    adminLearning.byKind.some((entry) => entry.kind === "learning" && entry.count >= 1),
    "Expected admin overview learning summary to classify captured learning records by kind"
  );
  assert(
    adminLearning.pendingApprovalCount >= 1,
    "Expected admin overview learning summary to expose at least one pending approval"
  );
  assert(
    adminLearning.links.list.length > 0 && adminLearning.links.detailTemplate.length > 0,
    "Expected admin overview learning summary to expose list/detail links"
  );

  const operatorState = await fetchJson("/api/state", "rbac-operator-secret");
  const operatorStateBody = operatorState.body as {
    visibility: {
      scope: string;
      principalId?: string;
    };
    learning?: {
      total: number;
      linkedTaskCount: number;
      byKind: Array<{ kind: string; count: number }>;
    };
  };
  assert.equal(operatorState.status, 200, "Expected operator state to be readable during learning verification");
  assert.equal(operatorStateBody.visibility.scope, "owned", "Expected operator learning verification to stay ownership-scoped");
  assert.equal(operatorStateBody.visibility.principalId, "gateway-operator", "Expected operator state to expose operator visibility");
  const operatorLearning = required(
    operatorStateBody.learning,
    "Expected operator state to expose a learning summary"
  );
  assert(operatorLearning.total >= 1, "Expected operator state learning summary to count the captured learning record");
  assert(
    operatorLearning.linkedTaskCount >= 1,
    "Expected operator state learning summary to report at least one linked task"
  );
  assert(
    operatorLearning.byKind.some((entry) => entry.kind === "learning" && entry.count >= 1),
    "Expected operator state learning summary to expose learning kind counts"
  );

  const approveResponse = await fetchJson(
    "/api/admin/learning/batch-transition",
    "rbac-admin-secret",
    {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        ids: [skillOutcomeRecord.id],
        action: "approve"
      })
    }
  );
  assert.equal(approveResponse.status, 200, "Expected admin learning batch approval to succeed");
  const approvedLearning = approveResponse.body as {
    succeededCount: number;
    failedCount: number;
  };
  assert.equal(approvedLearning.succeededCount, 1, "Expected batch transition to approve one candidate record");
  assert.equal(approvedLearning.failedCount, 0, "Expected batch transition to complete without failures");

  const approvedDetailResponse = await fetchJson(
    `/api/admin/learning/${encodeURIComponent(skillOutcomeRecord.id)}`,
    "rbac-admin-secret"
  );
  assert.equal(approvedDetailResponse.status, 200, "Expected admin learning detail lookup to succeed after approval");
  const approvedDetail = approvedDetailResponse.body as {
    learning: {
      status: string;
      approvalStatus: string;
    };
    governance: {
      policyMode: string;
      priority: string;
      batchEligible: boolean;
    };
    impact: {
      scope: string;
      explanation: string;
    };
    versionComparison: {
      basis: string;
    };
    automation: {
      effectiveness: {
        usedCount: number;
      };
    };
  };
  assert.equal(approvedDetail.learning.status, "approved", "Expected candidate record to enter approved status");
  assert.equal(approvedDetail.learning.approvalStatus, "approved", "Expected candidate approval status to become approved");
  assert.equal(approvedDetail.governance.policyMode, "promotion", "Expected skill candidate detail to expose promotion governance mode");
  assert.equal(approvedDetail.governance.batchEligible, true, "Expected approved candidate detail to remain batch-eligible");
  assert.equal(approvedDetail.impact.scope, "workspace", "Expected candidate impact summary to stay workspace-scoped");
  assert(approvedDetail.impact.explanation.length > 0, "Expected candidate impact summary to explain operator impact");
  assert(approvedDetail.versionComparison.basis.length > 0, "Expected candidate detail to expose version comparison basis");
  assert.equal(approvedDetail.automation.effectiveness.usedCount >= 0, true, "Expected candidate detail to expose automation effectiveness counters");

  const helpfulResponse = await fetchJson(
    `/api/admin/learning/${encodeURIComponent(learningRecord.id)}/transition`,
    "rbac-admin-secret",
    {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        action: "mark_helpful",
        note: "Operator confirmed this learning helped."
      })
    }
  );
  assert.equal(helpfulResponse.status, 200, "Expected operator helpful learning evaluation to succeed");
  const helpfulLearning = helpfulResponse.body as {
    automation: {
      effectiveness: {
        usedCount: number;
        helpfulCount: number;
      };
    };
    workflowEvents: Array<{
      eventType: string;
    }>;
  };
  assert.equal(helpfulLearning.automation.effectiveness.helpfulCount >= 1, true, "Expected helpful evaluations to increase helpful effectiveness counts");
  assert(
    helpfulLearning.workflowEvents.some((event) => event.eventType === "effect_evaluated"),
    "Expected helpful operator evaluations to append effect_evaluated workflow events"
  );

  const needsReviewResponse = await fetchJson(
    `/api/admin/learning/${encodeURIComponent(skillOutcomeRecord.id)}/transition`,
    "rbac-admin-secret",
    {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        action: "mark_needs_review",
        note: "Operator requested a governance re-review."
      })
    }
  );
  assert.equal(needsReviewResponse.status, 200, "Expected operator needs-review learning evaluation to succeed");
  const needsReviewLearning = needsReviewResponse.body as {
    automation: {
      effectiveness: {
        harmfulCount: number;
      };
    };
    governance: {
      priority: string;
    };
  };
  assert.equal(needsReviewLearning.automation.effectiveness.harmfulCount >= 1, true, "Expected needs-review evaluations to increase harmful effectiveness counts");
  assert.equal(needsReviewLearning.governance.priority, "high", "Expected needs-review evaluations to escalate governance priority");

  const applyResponse = await fetchJson(
    `/api/admin/learning/${encodeURIComponent(skillOutcomeRecord.id)}/transition`,
    "rbac-admin-secret",
    {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        action: "apply"
      })
    }
  );
  assert.equal(applyResponse.status, 200, "Expected admin learning apply to succeed");
  const appliedLearning = applyResponse.body as {
    learning: {
      status: string;
    };
  };
  assert.equal(appliedLearning.learning.status, "applied", "Expected approved skill candidate to become applied");
  assert.equal(
    handle.env.services?.skillStore?.get(candidateSkillId)?.enabled,
    true,
    "Expected apply to publish the proposed skill into the gateway skill store"
  );

  const archiveResponse = await fetchJson(
    `/api/admin/learning/${encodeURIComponent(skillOutcomeRecord.id)}/transition`,
    "rbac-admin-secret",
    {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        action: "archive"
      })
    }
  );
  assert.equal(archiveResponse.status, 200, "Expected admin learning archive to succeed");
  const archivedLearning = archiveResponse.body as {
    learning: {
      status: string;
    };
    automation: {
      relearningRequested: boolean;
      relearningRecordId?: string;
    };
    workflowEvents: Array<{
      eventType: string;
      toStatus: string;
    }>;
  };
  assert.equal(archivedLearning.learning.status, "archived", "Expected applied skill candidate to become archived after rollback");
  assert(
    archivedLearning.workflowEvents.some((event) => event.eventType === "approval_requested" && event.toStatus === "awaiting_approval"),
    "Expected learning detail to expose approval-requested workflow events"
  );
  assert(
    archivedLearning.workflowEvents.some((event) => event.eventType === "approval_approved" && event.toStatus === "approved"),
    "Expected learning detail to expose approval-approved workflow events"
  );
  assert(
    archivedLearning.workflowEvents.some((event) => event.eventType === "applied" && event.toStatus === "applied"),
    "Expected learning detail to expose applied workflow events"
  );
  assert(
    archivedLearning.workflowEvents.some((event) => event.eventType === "archived" && event.toStatus === "archived"),
    "Expected learning detail to expose archived workflow events"
  );
  assert(
    archivedLearning.workflowEvents.some((event) => event.eventType === "relearning_requested"),
    "Expected rollback to request a re-learning workflow event"
  );
  assert.equal(
    archivedLearning.automation.relearningRequested,
    true,
    "Expected rollback detail to expose re-learning automation state"
  );
  assert(
    typeof archivedLearning.automation.relearningRecordId === "string" && archivedLearning.automation.relearningRecordId.length > 0,
    "Expected rollback detail to expose the generated re-learning record id"
  );
  assert.equal(
    handle.env.services?.skillStore?.get(candidateSkillId)?.enabled,
    false,
    "Expected archive to roll back the published skill in the gateway skill store"
  );

  const pendingRecord = required(
    await learningStore.get(skillOutcomeRecord.id),
    "Expected skill outcome record to remain queryable before governance sweep"
  );
  await learningStore.upsert({
    ...pendingRecord,
    updatedAt: "2026-04-18T00:00:00.000Z"
  });
  const sweepTaskResponse = await fetchJson("/api/tasks", "rbac-admin-secret", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      submissionMode: "sync",
      taskTypeHint: "memory_maintenance",
      sessionId: "session_learning_governance_sweep_v1",
      threadId: "thread_learning_governance_sweep_v1",
      title: "Learning governance sweep verification",
      instruction: "__platform_learning_governance_sweep__",
      objective: "Exercise the standalone learning governance sweep task path.",
      metadata: {
        [PLATFORM_LEARNING_GOVERNANCE_SWEEP_METADATA_KEY]: true
      }
    })
  });
  assert.equal(sweepTaskResponse.status, 200, "Expected learning governance sweep tasks to succeed synchronously");
  const sweepTask = sweepTaskResponse.body as {
    task: {
      result?: {
        summary?: string;
        artifactIds?: string[];
      };
    };
  };
  assert(
    sweepTask.task.result?.summary?.includes("Learning governance sweep completed"),
    "Expected governance sweep tasks to report a completed sweep summary"
  );
  assert(
    (sweepTask.task.result?.artifactIds?.length ?? 0) >= 1,
    "Expected governance sweep tasks to persist a report artifact"
  );

  const postSweepDetailResponse = await fetchJson(
    `/api/admin/learning/${encodeURIComponent(skillOutcomeRecord.id)}`,
    "rbac-admin-secret"
  );
  assert.equal(postSweepDetailResponse.status, 200, "Expected learning detail to remain readable after governance sweep");
  const postSweepDetail = postSweepDetailResponse.body as {
    automation: {
      nudgeCount: number;
    };
    workflowEvents: Array<{
      eventType: string;
    }>;
  };
  assert.equal(postSweepDetail.automation.nudgeCount >= 1, true, "Expected governance sweep tasks to nudge stale learning records");
  assert(
    postSweepDetail.workflowEvents.some((event) => event.eventType === "automation_nudged"),
    "Expected governance sweep tasks to append automation_nudged workflow events"
  );

  console.log(JSON.stringify({
    learningRecordId: learningRecord.id,
    skillOutcomeRecordId: skillOutcomeRecord.id,
    adminLearningTotal: adminLearning.total,
    operatorLearningTotal: operatorLearning.total
  }, null, 2));
} finally {
  await handle.close();
}
