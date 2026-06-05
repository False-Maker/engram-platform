import assert from "node:assert/strict";

import { JSDOM } from "jsdom";

import { startGatewayDiagnosticServer } from "./diagnostic-server.js";

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) {
    throw new Error(message);
  }
  return value;
}

async function waitFor<T>(
  read: () => T | undefined,
  description: string,
  timeoutMs = 8_000
): Promise<T> {
  const startedAt = Date.now();
  while ((Date.now() - startedAt) < timeoutMs) {
    const value = read();
    if (value !== undefined) {
      return value;
    }
    await sleep(20);
  }

  throw new Error(`Timed out waiting for ${description}`);
}

type JsonFetchInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
};

type ExecutionRunListResponse = {
  summary?: {
    staleActive?: number;
  };
  runs?: Array<{
    runId: string;
    status: string;
    eventSource?: string;
    health?: string;
    healthReason?: string;
    live?: {
      capturedEventCount?: number;
    };
    liveLagMs?: number;
  }>;
};

type GatewayIssueListItem = {
  id: string;
  taskId?: string;
  runId?: string;
  code: string;
};

const originalFirstLiveGraceMs = process.env.ENGRAM_GATEWAY_EXECUTION_FIRST_LIVE_GRACE_MS;
const originalStaleLiveThresholdMs = process.env.ENGRAM_GATEWAY_EXECUTION_STALE_LIVE_THRESHOLD_MS;

process.env.ENGRAM_GATEWAY_EXECUTION_FIRST_LIVE_GRACE_MS = "150";
process.env.ENGRAM_GATEWAY_EXECUTION_STALE_LIVE_THRESHOLD_MS = "350";

const handle = await startGatewayDiagnosticServer({
  port: 0,
  bootstrapSample: true
});

try {
  const baseUrl = `http://127.0.0.1:${handle.port}`;

  const fetchJson = async (path: string, init?: JsonFetchInit) => {
    const response = await fetch(`${baseUrl}${path}`, init);
    assert(response.headers.get("x-request-id"), `Expected ${path} responses to expose x-request-id`);
    return {
      status: response.status,
      body: await response.json() as unknown
    };
  };

  const pollExecutionRun = async <T>(
    taskId: string,
    select: (body: ExecutionRunListResponse) => T | undefined,
    description: string
  ) => {
    for (let attempt = 0; attempt < 160; attempt += 1) {
      const response = await fetchJson(`/api/execution-runs?taskId=${encodeURIComponent(taskId)}`);
      const selected = select(response.body as ExecutionRunListResponse);
      if (selected !== undefined) {
        return selected;
      }
      await sleep(25);
    }

    throw new Error(`Timed out waiting for ${description}`);
  };

  const pollJsonPath = async <T>(
    path: string,
    select: (body: unknown) => T | undefined,
    description: string
  ) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const response = await fetchJson(path);
      const selected = select(response.body);
      if (selected !== undefined) {
        return selected;
      }
      await sleep(25);
    }

    throw new Error(`Timed out waiting for ${description}`);
  };

  const submitStaleIssueTask = async (suffix: string) => {
    const sessionId = `session_gateway_admin_verify_${suffix}`;
    const threadId = `thread_gateway_admin_verify_${suffix}`;
    const response = await fetchJson("/api/tasks", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        submissionMode: "async",
        taskTypeHint: "coding",
        sessionId,
        threadId,
        suffix,
        title: `Admin verify task ${suffix}`,
        instruction: "Run an async coding task to verify the gateway admin page.",
        objective: "Create a stale execution run so the admin query workspace can inspect issue drilldowns.",
        metadata: {
          opencodeLocal: {
            execution: {
              initialDelayMs: 100,
              perFileDelayMs: 1_800,
              finalDelayMs: 100,
              reasoning: `Emit live events before admin verification stale detection for ${suffix}.`,
              todo: {
                content: `Persist the admin verification marker for ${suffix}`,
                priority: "high"
              }
            }
          }
        }
      })
    });

    assert.equal(response.status, 202, "Expected admin verification tasks to be accepted asynchronously");
    const taskId = (response.body as {
      task: { id: string };
    }).task.id;

    const runningRun = await pollExecutionRun(
      taskId,
      (body) => {
        const run = body.runs?.[0];
        if (
          run
          && run.status === "running"
          && run.eventSource === "live"
          && (run.live?.capturedEventCount ?? 0) > 0
        ) {
          return run;
        }
        return undefined;
      },
      `admin verification run ${suffix} to expose live execution state`
    );

    const staleRun = await pollExecutionRun(
      taskId,
      (body) => {
        const run = body.runs?.[0];
        if (
          run
          && run.runId === runningRun.runId
          && run.health === "stale"
          && run.healthReason === "live_event_stale"
          && (run.liveLagMs ?? 0) > 0
          && (body.summary?.staleActive ?? 0) >= 1
        ) {
          return run;
        }
        return undefined;
      },
      `admin verification run ${suffix} to become stale`
    );

    return {
      taskId,
      sessionId,
      threadId,
      runId: staleRun.runId
    };
  };

  const resolveIssue = async (issueId: string) => {
    const response = await fetchJson(`/api/v1/admin/issues/${encodeURIComponent(issueId)}/triage`, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        status: "resolved",
        note: "Admin page verification resolved issue"
      })
    });
    assert.equal(response.status, 200, "Expected admin page verification issue triage to succeed");
  };

  const issueTaskA = await submitStaleIssueTask("admin-verify-a");
  const issueA = await pollJsonPath(
    `/api/v1/admin/issues?runId=${encodeURIComponent(issueTaskA.runId)}&code=execution_run_active_stale&limit=10`,
    (body) => {
      const payload = body as {
        items?: GatewayIssueListItem[];
      };
      const issue = payload.items?.[0];
      if (issue?.taskId === issueTaskA.taskId) {
        return issue;
      }
      return undefined;
    },
    "the first active stale execution-run issue for admin verification"
  );

  const adminPageResponse = await fetch(`${baseUrl}/admin`);
  assert(adminPageResponse.headers.get("x-request-id"), "Expected /admin responses to expose x-request-id");
  const adminPageHtml = await adminPageResponse.text();

  const delayPlan = new Map<string, number>();
  const normalizePath = (input: string) => new URL(input, baseUrl).pathname + new URL(input, baseUrl).search;

  const dom = new JSDOM(adminPageHtml, {
    url: `${baseUrl}/admin`,
    pretendToBeVisual: true,
    runScripts: "dangerously",
    beforeParse(window: Window & typeof globalThis) {
      window.fetch = (async (input: unknown, init?: RequestInit) => {
        const requestUrl = typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : typeof input === "object" && input !== null && "url" in input
              ? String((input as { url: string }).url)
              : String(input);
        const normalized = normalizePath(requestUrl);
        const delayMs = delayPlan.get(normalized);
        if (typeof delayMs === "number") {
          delayPlan.delete(normalized);
          await sleep(delayMs);
        }
        return fetch(requestUrl, init);
      }) as typeof window.fetch;
    }
  });

  const { window } = dom;
  const { document } = window;

  const queryBySelector = <T extends Element>(selector: string) => {
    const node = document.querySelector(selector);
    assert(node, `Expected selector ${selector} to exist`);
    return node as T;
  };

  const setControlValue = (id: string, value: string) => {
    const node = document.getElementById(id);
    if (
      !(node instanceof window.HTMLInputElement)
      && !(node instanceof window.HTMLSelectElement)
      && !(node instanceof window.HTMLTextAreaElement)
    ) {
      throw new Error(`Expected ${id} to be an editable control`);
    }
    node.value = value;
    node.dispatchEvent(new window.Event("input", { bubbles: true }));
    node.dispatchEvent(new window.Event("change", { bubbles: true }));
  };

  const click = (selector: string) => {
    const node = queryBySelector<HTMLElement>(selector);
    node.dispatchEvent(new window.MouseEvent("click", {
      bubbles: true,
      cancelable: true
    }));
  };

  const submitScopedQuery = () => {
    const form = queryBySelector<HTMLFormElement>("#operator-query-form");
    form.dispatchEvent(new window.Event("submit", {
      bubbles: true,
      cancelable: true
    }));
  };

  const summaryText = () => queryBySelector<HTMLElement>("#operator-query-summary").textContent ?? "";
  const issueWorkspaceText = () => queryBySelector<HTMLElement>("#issue-workspace").textContent ?? "";
  const taskWorkspaceText = () => queryBySelector<HTMLElement>("#task-workspace").textContent ?? "";

  await waitFor(
    () => document.getElementById("boot-state")?.textContent === "已加载" ? true : undefined,
    "/admin boot hydration"
  );
  assert.equal(
    queryBySelector<HTMLElement>("#learning-selection-summary").textContent,
    "未选择学习记录。",
    "Expected admin learning batch toolbar to expose selected-count state"
  );
  assert(
    queryBySelector<HTMLButtonElement>('[data-learning-batch-action="apply"]').disabled,
    "Expected batch promote to stay disabled until eligible learning records are selected"
  );

  click('[data-query-scope-switch="tasks"]');
  setControlValue("query-task-session-id", issueTaskA.sessionId);
  setControlValue("query-limit", "10");
  submitScopedQuery();

  await waitFor(
    () => summaryText().includes("/api/v1/tasks?")
      && summaryText().includes(`sessionId=${issueTaskA.sessionId}`),
    "task-scoped query summary to render"
  );
  await waitFor(
    () => document.querySelector('#operator-query-results [data-query-pivot-scope="runs"]') ? true : undefined,
    "task query results to expose a run pivot"
  );

  click('#operator-query-results [data-query-pivot-scope="runs"]');
  await waitFor(
    () => summaryText().includes(`/api/v1/execution-runs?`)
      && summaryText().includes(`taskId=${issueTaskA.taskId}`),
    "task-to-run pivot query to render"
  );
  await waitFor(
    () => document.querySelector('#operator-query-results [data-query-pivot-scope="issues"]') ? true : undefined,
    "run query results to expose an issue pivot"
  );

  click('#operator-query-results [data-query-pivot-scope="issues"]');
  await waitFor(
    () => summaryText().includes(`/api/v1/admin/issues?`)
      && summaryText().includes(`runId=${issueTaskA.runId}`),
    "run-to-issue pivot query to render"
  );

  await resolveIssue(issueA.id);
  await pollJsonPath(
    `/api/v1/admin/issues?runId=${encodeURIComponent(issueTaskA.runId)}&currentlyDetected=false&status=resolved&limit=10`,
    (body) => {
      const payload = body as {
        items?: GatewayIssueListItem[];
      };
      const issue = payload.items?.[0];
      if (issue?.id === issueA.id) {
        return issue;
      }
      return undefined;
    },
    "the first admin verification issue to become historical and resolved"
  );

  const issueTaskB = await submitStaleIssueTask("admin-verify-b");
  const issueB = await pollJsonPath(
    `/api/v1/admin/issues?runId=${encodeURIComponent(issueTaskB.runId)}&code=execution_run_active_stale&limit=10`,
    (body) => {
      const payload = body as {
        items?: GatewayIssueListItem[];
      };
      const issue = payload.items?.[0];
      if (issue?.taskId === issueTaskB.taskId) {
        return issue;
      }
      return undefined;
    },
    "the second active stale execution-run issue for admin verification"
  );

  await resolveIssue(issueB.id);
  await pollJsonPath(
    `/api/v1/admin/issues?runId=${encodeURIComponent(issueTaskB.runId)}&currentlyDetected=false&status=resolved&limit=10`,
    (body) => {
      const payload = body as {
        items?: GatewayIssueListItem[];
      };
      const issue = payload.items?.[0];
      if (issue?.id === issueB.id) {
        return issue;
      }
      return undefined;
    },
    "the second admin verification issue to become historical and resolved"
  );

  const historicalIssues = await pollJsonPath(
    "/api/v1/admin/issues?code=execution_run_active_stale&currentlyDetected=false&status=resolved&limit=10",
    (body) => {
      const payload = body as {
        items?: GatewayIssueListItem[];
      };
      if ((payload.items?.length ?? 0) >= 2) {
        return payload.items!;
      }
      return undefined;
    },
    "two historical resolved stale execution-run issues for admin verification"
  );

  const historicalIssueA = required(
    historicalIssues.find((item) => item.id === issueA.id),
    "Expected the first verification issue to remain queryable historically"
  );
  const historicalIssueB = required(
    historicalIssues.find((item) => item.id === issueB.id),
    "Expected the second verification issue to remain queryable historically"
  );

  click('[data-query-scope-switch="issues"]');
  setControlValue("query-issue-task-id", "");
  setControlValue("query-issue-run-id", "");
  setControlValue("query-issue-code", "execution_run_active_stale");
  setControlValue("query-issue-currently-detected", "false");
  setControlValue("query-issue-status", "resolved");
  setControlValue("query-limit", "10");
  submitScopedQuery();

  await waitFor(
    () => document.querySelector(`#operator-query-results [data-issue-inspect="${historicalIssueA.id}"]`) ? true : undefined,
    "issue query results to expose the first issue"
  );
  await waitFor(
    () => document.querySelector(`#operator-query-results [data-issue-inspect="${historicalIssueB.id}"]`) ? true : undefined,
    "issue query results to expose the second issue"
  );

  click(`#operator-query-results [data-issue-inspect="${historicalIssueA.id}"]`);
  await waitFor(
    () => issueWorkspaceText().includes(historicalIssueA.id) ? true : undefined,
    "issue workspace to load the first queried issue"
  );
  await waitFor(
    () => taskWorkspaceText().includes(issueTaskA.taskId) ? true : undefined,
    "task workspace to synchronize with the first queried issue"
  );
  await waitFor(
    () => taskWorkspaceText().includes("编排决策")
      && taskWorkspaceText().includes("运行预算")
      && taskWorkspaceText().includes("编排信号")
      ? true
      : undefined,
    "task workspace to expose productized orchestration panels"
  );

  setControlValue("query-issue-task-id", issueTaskB.taskId);
  submitScopedQuery();

  await waitFor(
    () => issueWorkspaceText().includes("不在查询范围内") ? true : undefined,
    "issue workspace invalidation after task filter switch"
  );
  await waitFor(
    () => taskWorkspaceText().includes("不在查询范围内") ? true : undefined,
    "task workspace invalidation after task filter switch"
  );
  await waitFor(
    () => queryBySelector<HTMLButtonElement>('[data-audit-action="run-task"]').disabled ? true : undefined,
    "task-scoped audit action to disable after invalidation"
  );

  setControlValue("query-issue-task-id", "");
  submitScopedQuery();

  await waitFor(
    () => document.querySelector(`#operator-query-results [data-issue-inspect="${historicalIssueA.id}"]`)
      && document.querySelector(`#operator-query-results [data-issue-inspect="${historicalIssueB.id}"]`)
      ? true
      : undefined,
    "issue query results to repopulate for race validation"
  );

  delayPlan.set(`/api/admin/issues/${encodeURIComponent(historicalIssueA.id)}`, 120);
  click(`#operator-query-results [data-issue-inspect="${historicalIssueA.id}"]`);
  click(`#operator-query-results [data-issue-inspect="${historicalIssueB.id}"]`);

  await waitFor(
    () => issueWorkspaceText().includes(historicalIssueB.id) && !issueWorkspaceText().includes(historicalIssueA.id) ? true : undefined,
    "last click issue inspection to win over a delayed earlier request"
  );
  await waitFor(
    () => taskWorkspaceText().includes(issueTaskB.taskId) ? true : undefined,
    "task workspace to stay aligned with the last clicked issue"
  );

  const finalStatus = queryBySelector<HTMLElement>("#operator-query-status").textContent;
  dom.window.close();
  console.log(JSON.stringify({
    verified: true,
    port: handle.port,
    createdIssueIds: [historicalIssueA.id, historicalIssueB.id],
    createdTaskIds: [issueTaskA.taskId, issueTaskB.taskId],
    pivotedRunId: issueTaskA.runId,
    invalidationMessage: finalStatus
  }, null, 2));
} finally {
  await handle.close();

  if (originalFirstLiveGraceMs === undefined) {
    delete process.env.ENGRAM_GATEWAY_EXECUTION_FIRST_LIVE_GRACE_MS;
  } else {
    process.env.ENGRAM_GATEWAY_EXECUTION_FIRST_LIVE_GRACE_MS = originalFirstLiveGraceMs;
  }

  if (originalStaleLiveThresholdMs === undefined) {
    delete process.env.ENGRAM_GATEWAY_EXECUTION_STALE_LIVE_THRESHOLD_MS;
  } else {
    process.env.ENGRAM_GATEWAY_EXECUTION_STALE_LIVE_THRESHOLD_MS = originalStaleLiveThresholdMs;
  }
}
