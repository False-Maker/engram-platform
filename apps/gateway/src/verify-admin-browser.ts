import assert from "node:assert/strict";

import { chromium } from "playwright";

import { startGatewayDiagnosticServer } from "./diagnostic-server.js";
import { preparePlaywrightRuntime } from "./playwright-runtime.js";

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function poll<T>(
  read: () => Promise<T | undefined>,
  description: string,
  attempts = 200,
  delayMs = 25
): Promise<T> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    await sleep(delayMs);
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
};

const originalFirstLiveGraceMs = process.env.ENGRAM_GATEWAY_EXECUTION_FIRST_LIVE_GRACE_MS;
const originalStaleLiveThresholdMs = process.env.ENGRAM_GATEWAY_EXECUTION_STALE_LIVE_THRESHOLD_MS;
const playwrightRuntime = await preparePlaywrightRuntime();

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

  const submitStaleIssueTask = async (suffix: string) => {
    const sessionId = `session_gateway_admin_browser_${suffix}`;
    const threadId = `thread_gateway_admin_browser_${suffix}`;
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
        title: `Admin browser verify task ${suffix}`,
        instruction: "Run an async coding task to verify the gateway admin page in a real browser.",
        objective: "Create stale execution runs for browser E2E coverage.",
        metadata: {
          opencodeLocal: {
            execution: {
              initialDelayMs: 100,
              perFileDelayMs: 1_800,
              finalDelayMs: 100,
              reasoning: `Emit live events before browser admin verification stale detection for ${suffix}.`,
              todo: {
                content: `Persist the browser admin verification marker for ${suffix}`,
                priority: "high"
              }
            }
          }
        }
      })
    });

    assert.equal(response.status, 202, "Expected browser admin verification tasks to be accepted asynchronously");
    const taskId = (response.body as {
      task: { id: string };
    }).task.id;

    const staleRun = await poll(
      async () => {
        const executionRunResponse = await fetchJson(`/api/execution-runs?taskId=${encodeURIComponent(taskId)}`);
        const payload = executionRunResponse.body as ExecutionRunListResponse;
        const run = payload.runs?.[0];
        if (
          run
          && run.health === "stale"
          && run.healthReason === "live_event_stale"
          && run.eventSource === "live"
          && (run.live?.capturedEventCount ?? 0) > 0
          && (payload.summary?.staleActive ?? 0) >= 1
        ) {
          return run;
        }
        return undefined;
      },
      `browser admin verification run ${suffix} to become stale`
    );

    return {
      taskId,
      sessionId,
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
        note: "Browser admin verification resolved issue"
      })
    });
    assert.equal(response.status, 200, "Expected browser admin verification issue triage to succeed");
  };

  const issueTaskA = await submitStaleIssueTask("verify-a");
  const issueA = await poll(
    async () => {
      const response = await fetchJson(`/api/v1/admin/issues?runId=${encodeURIComponent(issueTaskA.runId)}&code=execution_run_active_stale&limit=10`);
      const issue = (response.body as { items?: GatewayIssueListItem[] }).items?.[0];
      if (issue?.taskId === issueTaskA.taskId) {
        return issue;
      }
      return undefined;
    },
    "first browser verification issue"
  );

  await resolveIssue(issueA.id);
  await poll(
    async () => {
      const response = await fetchJson(`/api/v1/admin/issues?runId=${encodeURIComponent(issueTaskA.runId)}&currentlyDetected=false&status=resolved&limit=10`);
      const issue = (response.body as { items?: GatewayIssueListItem[] }).items?.[0];
      if (issue?.id === issueA.id) {
        return issue;
      }
      return undefined;
    },
    "first browser verification issue to archive"
  );

  const issueTaskB = await submitStaleIssueTask("verify-b");
  const issueB = await poll(
    async () => {
      const response = await fetchJson(`/api/v1/admin/issues?runId=${encodeURIComponent(issueTaskB.runId)}&code=execution_run_active_stale&limit=10`);
      const issue = (response.body as { items?: GatewayIssueListItem[] }).items?.[0];
      if (issue?.taskId === issueTaskB.taskId) {
        return issue;
      }
      return undefined;
    },
    "second browser verification issue"
  );

  await resolveIssue(issueB.id);
  await poll(
    async () => {
      const response = await fetchJson(`/api/v1/admin/issues?runId=${encodeURIComponent(issueTaskB.runId)}&currentlyDetected=false&status=resolved&limit=10`);
      const issue = (response.body as { items?: GatewayIssueListItem[] }).items?.[0];
      if (issue?.id === issueB.id) {
        return issue;
      }
      return undefined;
    },
    "second browser verification issue to archive"
  );

  const browser = await chromium.launch({
    executablePath: playwrightRuntime.executablePath,
    headless: true
  });

  try {
    const context = await browser.newContext({
      viewport: {
        width: 1440,
        height: 1200
      }
    });
    const page = await context.newPage();

    await page.route(`**/api/admin/issues/${encodeURIComponent(issueA.id)}`, async (route) => {
      await sleep(120);
      await route.continue();
    });

    await page.goto(`${baseUrl}/admin`, {
      waitUntil: "domcontentloaded"
    });

    await page.locator("#boot-state").waitFor();
    await page.waitForFunction(() => document.getElementById("boot-state")?.textContent === "已加载");
    await page.click("#toggle-live-button");

    await page.click('[data-query-scope-switch="tasks"]');
    await page.fill("#query-task-session-id", issueTaskA.sessionId);
    await page.fill("#query-limit", "10");
    await page.click("#query-run-button");
    await page.waitForFunction(
      ({ sessionId }: { sessionId: string }) => {
        const node = document.getElementById("operator-query-summary");
        return Boolean(node?.textContent?.includes(sessionId));
      },
      { sessionId: issueTaskA.sessionId }
    );

    const taskRunPivot = page.locator('#operator-query-results [data-query-pivot-scope="runs"]').first();
    await taskRunPivot.waitFor();
    await taskRunPivot.click();
    await page.waitForFunction(
      ({ taskId }: { taskId: string }) => {
        const node = document.getElementById("operator-query-summary");
        return Boolean(node?.textContent?.includes(taskId));
      },
      { taskId: issueTaskA.taskId }
    );

    const runIssuePivot = page.locator('#operator-query-results [data-query-pivot-scope="issues"]').first();
    await runIssuePivot.waitFor();
    await runIssuePivot.click();
    await page.waitForFunction(
      ({ runId }: { runId: string }) => {
        const node = document.getElementById("operator-query-summary");
        return Boolean(node?.textContent?.includes(runId));
      },
      { runId: issueTaskA.runId }
    );

    await page.click('[data-query-scope-switch="issues"]');
    await page.fill("#query-issue-task-id", "");
    await page.fill("#query-issue-run-id", "");
    await page.fill("#query-issue-code", "execution_run_active_stale");
    await page.selectOption("#query-issue-status", "resolved");
    await page.selectOption("#query-issue-currently-detected", "false");
    await page.fill("#query-limit", "10");
    await page.click("#query-run-button");

    const issueAInspect = page.locator(`#operator-query-results [data-issue-inspect="${issueA.id}"]`);
    const issueBInspect = page.locator(`#operator-query-results [data-issue-inspect="${issueB.id}"]`);
    await issueAInspect.waitFor();
    await issueBInspect.waitFor();

    await issueAInspect.click();
    await page.waitForFunction(
      ({ issueId, taskId }: { issueId: string; taskId: string }) => {
        const issueWorkspace = document.getElementById("issue-workspace")?.textContent ?? "";
        const taskWorkspace = document.getElementById("task-workspace")?.textContent ?? "";
        return issueWorkspace.includes(issueId) && taskWorkspace.includes(taskId);
      },
      { issueId: issueA.id, taskId: issueTaskA.taskId }
    );
    await page.waitForFunction(() => {
      const taskWorkspace = document.getElementById("task-workspace")?.textContent ?? "";
      return taskWorkspace.includes("编排决策")
        && taskWorkspace.includes("运行预算")
        && taskWorkspace.includes("编排信号")
        && taskWorkspace.includes("记忆与召回信号")
        && taskWorkspace.includes("子代理计划");
    });

    await page.fill("#query-issue-task-id", issueTaskB.taskId);
    await page.click("#query-run-button");
    await page.waitForFunction(() => {
      const issueWorkspace = document.getElementById("issue-workspace")?.textContent ?? "";
      const taskWorkspace = document.getElementById("task-workspace")?.textContent ?? "";
      const taskAuditButton = document.querySelector('[data-audit-action="run-task"]');
      return issueWorkspace.includes("不在查询范围内")
        && taskWorkspace.includes("不在查询范围内")
        && taskAuditButton instanceof HTMLButtonElement
        && taskAuditButton.disabled;
    });

    await page.fill("#query-issue-task-id", "");
    await page.click("#query-run-button");
    await issueAInspect.waitFor();
    await issueBInspect.waitFor();

    await issueAInspect.click();
    await issueBInspect.click();
    await page.waitForFunction(
      ({ lastIssueId, staleIssueId, taskId }: {
        lastIssueId: string;
        staleIssueId: string;
        taskId: string;
      }) => {
        const issueWorkspace = document.getElementById("issue-workspace")?.textContent ?? "";
        const taskWorkspace = document.getElementById("task-workspace")?.textContent ?? "";
        return issueWorkspace.includes(lastIssueId)
          && !issueWorkspace.includes(staleIssueId)
          && taskWorkspace.includes(taskId);
      },
      {
        lastIssueId: issueB.id,
        staleIssueId: issueA.id,
        taskId: issueTaskB.taskId
      }
    );

    await page.screenshot({
      path: "/tmp/engram-admin-browser-e2e.png",
      fullPage: true
    });

    console.log(JSON.stringify({
      verified: true,
      port: handle.port,
      browser: "chromium",
      screenshot: "/tmp/engram-admin-browser-e2e.png",
      issueIds: [issueA.id, issueB.id],
      taskIds: [issueTaskA.taskId, issueTaskB.taskId]
    }, null, 2));

    await context.close();
  } finally {
    await browser.close();
  }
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

  playwrightRuntime.restore();
}
