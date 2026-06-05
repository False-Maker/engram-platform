export const GATEWAY_ADMIN_CLIENT_OVERVIEW = `
      function renderPrincipal() {
        const block = document.getElementById("principal-block");
        if (!block) return;
        if (!state.principal) {
          block.className = "empty";
          block.textContent = boot.authEnabled
            ? "输入 API 密钥并刷新后加载身份详情。"
            : "未启用鉴权，Gateway 当前以开放开发模式运行。";
          return;
        }

        block.className = "";
        block.innerHTML = [
          '<div class="list-title">' + escapeHtml(state.principal.principal.id) + "</div>",
          '<div class="list-meta">角色：' + escapeHtml(state.principal.principal.roles.join(", ")) + "</div>",
          '<div class="list-meta">权限：' + escapeHtml(state.principal.principal.permissions.join(", ")) + "</div>"
        ].join("");
      }

      function renderDrilldowns(overview) {
        const block = document.getElementById("link-block");
        if (!block) return;
        const links = overview?.issueAudit?.lastRunLinks;
        const reconcile = overview?.issueAudit?.lastReconcileLinks;
        const learning = overview?.learning?.links;
        const parts = [];
        if (links?.self) parts.push('最近审计运行：<span class="mono">' + escapeHtml(links.self) + "</span>");
        if (links?.artifact) parts.push('最近审计产物：<span class="mono">' + escapeHtml(links.artifact) + "</span>");
        if (reconcile?.self) parts.push('最近 reconcile：<span class="mono">' + escapeHtml(reconcile.self) + "</span>");
        if (reconcile?.artifact) parts.push('最近 reconcile 产物：<span class="mono">' + escapeHtml(reconcile.artifact) + "</span>");
        if (learning?.list) parts.push('学习记录列表：<span class="mono">' + escapeHtml(learning.list) + "</span>");
        if (parts.length === 0) {
          block.className = "empty";
          block.textContent = "尚未暴露问题审计下钻入口。";
          return;
        }
        block.className = "";
        block.innerHTML = parts.map((entry) => '<div class="list-meta">' + entry + "</div>").join("");
      }

      function renderOverview(overview) {
        state.overview = overview;
        state.recentLearnings = Array.isArray(overview.recentLearnings) ? overview.recentLearnings : [];
        const visibleLearningIds = new Set(state.recentLearnings.map((learning) => learning.id));
        state.selectedLearningIds = state.selectedLearningIds.filter((id) => visibleLearningIds.has(id));
        const badges = document.getElementById("overview-badges");
        badges.innerHTML = "";

        const badgeValues = [
          { label: "任务", value: overview.summary.taskCount, tone: "neutral" },
          { label: "活跃", value: overview.summary.activeTaskCount, tone: overview.summary.activeTaskCount > 0 ? "warn" : "ok" },
          { label: "问题", value: overview.issues.total, tone: overview.issues.total > 0 ? "warn" : "ok" },
          { label: "记忆", value: overview.memory.status, tone: statusClass(overview.memory.status) },
          { label: "学习", value: overview.learning.total, tone: statusClass(overview.learning.availability) }
        ];

        for (const badge of badgeValues) {
          const node = document.createElement("span");
          node.className = "badge " + badge.tone;
          node.textContent = badge.label + ": " + badge.value;
          badges.appendChild(node);
        }

        setText("metric-tasks", String(overview.summary.taskCount));
        setText("metric-tasks-meta", "活跃 " + overview.summary.activeTaskCount + " · 异步 " + overview.summary.asyncTaskCount + " · 未归属 " + overview.summary.unattributedTaskCount);
        setText("metric-execution", String(overview.execution.total));
        setText("metric-execution-meta", "活跃 " + overview.activeExecutionRuns.length + " · 停滞 " + overview.execution.staleActive + " · 已跟踪 " + overview.execution.liveTracked);
        setText("metric-issues", String(overview.issues.total));
        setText("metric-issues-meta", "当前检测 " + overview.issues.currentlyDetectedCount + " · 未关闭 " + overview.issues.openCount + " · 可处理 " + overview.issues.actionableCount);
        setText("metric-memory", overview.runtime.sandbox.defaultBackend);
        setText("metric-memory-meta", overview.runtime.deploymentPreference + " · " + overview.runtime.sandbox.isolationClass);
        setText("metric-learning", String(overview.learning.total));
        setText("metric-learning-meta", overview.learning.availability + " · 待批准 " + overview.learning.pendingApprovalCount + " · 已批准 " + overview.learning.approvedCount);

        setText("control-queued", String(overview.control.queued));
        setText("control-running", String(overview.control.running));
        setText("control-recovered", String(overview.control.recovered));
        setText("control-concurrency", String(overview.control.concurrency));

        setText("execution-total", String(overview.execution.total));
        setText("execution-active", String(overview.activeExecutionRuns.length));
        setText("execution-stale", String(overview.execution.staleActive));
        setText("execution-live", String(overview.execution.liveTracked));

        setText("audit-current", String(overview.issueAudit?.currentlyDetectedCount ?? 0));
        setText("audit-runs", String(overview.issueAudit?.runCount ?? 0));
        setText("audit-cold", String(overview.issueAudit?.coldHistory?.status ?? "n/a"));
        setText("audit-coverage", String(overview.issueAudit?.repairCoverage?.status ?? "n/a"));

        setText("runtime-deploy", overview.runtime.deploymentPreference);
        setText("runtime-topology", overview.runtime.topology);
        setText("runtime-sandbox", overview.runtime.sandbox.defaultBackend);
        setText("runtime-isolation", overview.runtime.sandbox.strongIsolation ? "强隔离" : "受主机约束");
        setText("memory-backend", overview.memory.backend);
        setText("memory-status", overview.memory.status);
        setText("memory-read", String(overview.memory.degradedOperations.readCount));
        setText("memory-write-sync", overview.memory.degradedOperations.writeCount + " / " + overview.memory.degradedOperations.syncCount);
        setText("learning-status", overview.learning.availability);
        setText("learning-pending", String(overview.learning.pendingApprovalCount));
        setText("learning-approved", String(overview.learning.approvedCount));
        setText("learning-linked", String(overview.learning.linkedTaskCount));
        setText("orchestration-plan-execute", String(overview.orchestration.planThenExecuteCount));
        setText("orchestration-planner-only", String(overview.orchestration.plannerOnlyCount));
        setText("orchestration-memory-aware", String(overview.orchestration.memoryAwareTaskCount));
        setText("orchestration-subagent-tasks", String(overview.orchestration.subagentTaskCount));
        setText("ops-ready", overview.operations.readiness.status);
        setText("ops-release", overview.operations.release.currentReleaseId || overview.operations.release.installMode);
        setText("ops-state", overview.operations.release.stateBackend);
        setText("ops-recovery", String(overview.operations.recovery.recoveredTaskCount));
        setText(
          "last-error",
          overview.memory.lastError
            ? "最近记忆故障 · " + overview.memory.lastError.operation + " · " + overview.memory.lastError.message
            : overview.operations.logs.tail && overview.operations.logs.tail.length > 0
              ? "最近日志 · " + overview.operations.logs.tail[overview.operations.logs.tail.length - 1]
              : "运行状态 · " + overview.runtime.sandbox.note
        );

        renderDrilldowns(overview);

        renderList("recent-tasks", overview.recentTasks, (task) => [
          '<div class="list-title">' + escapeHtml(task.title) + "</div>",
          '<div class="list-meta mono">' + escapeHtml(task.taskId) + "</div>",
          formatInlineBadges([
            { label: task.orchestrationMode || "无编排", tone: statusClass(task.orchestrationMode || "") },
            { label: "执行 " + (task.orchestrationExecutionMode || "none"), tone: task.orchestrationExecutionMode === "agent_loop" ? "ok" : "neutral" },
            { label: task.orchestrationMemoryUsed ? "使用记忆" : "未用记忆", tone: task.orchestrationMemoryUsed ? "ok" : "neutral" },
            { label: "子代理 " + String(task.orchestrationSubagentRequestCount || 0), tone: (task.orchestrationSubagentRequestCount || 0) > 0 ? "warn" : "neutral" },
            { label: "沙箱 " + (task.orchestrationSandboxDecision || "n/a"), tone: statusClass(task.orchestrationSandboxDecision || "") }
          ]),
          '<div class="list-meta">' + escapeHtml(task.taskType) + " · " + escapeHtml(task.status) + " · 会话 " + escapeHtml(task.sessionId) + "</div>",
          '<div class="list-meta">' + escapeHtml(task.orchestrationMode || "无编排")
            + " · 执行 " + escapeHtml(task.orchestrationExecutionMode || "none")
            + " · 规划器 " + escapeHtml(task.orchestrationPlannerUsed || "n/a")
            + " · 子代理 " + escapeHtml(String(task.orchestrationSubagentRequestCount || 0))
            + " · 沙箱 " + escapeHtml(task.orchestrationSandboxDecision || "n/a") + "</div>",
          '<div class="list-meta">' + escapeHtml(task.orchestrationSummary || (task.orchestrationMemoryUsed ? "使用记忆的编排" : "未记录编排摘要"))
            + " · 召回 " + escapeHtml(String(task.orchestrationRecallSignalCount || 0)) + "</div>",
          '<div class="item-actions">',
          '  <button class="secondary tiny" data-task-inspect="' + escapeHtml(task.taskId) + '">查看任务</button>',
          "</div>"
        ].join(""));

        renderList("recent-issues", overview.recentIssues, (issue) => [
          '<div class="list-title">' + escapeHtml(issue.code) + "</div>",
          '<div class="list-meta">' + escapeHtml(issue.title) + "</div>",
          '<div class="list-meta">' + escapeHtml(issue.severity) + " · " + escapeHtml(issue.triage.status) + " · 任务 " + escapeHtml(issue.taskId || "n/a") + "</div>",
          '<div class="item-actions">',
          '  <button class="secondary tiny" data-issue-inspect="' + escapeHtml(issue.id) + '">查看问题</button>',
          "</div>"
        ].join(""));

        renderList("recent-runs", overview.recentExecutionRuns, (run) => [
          '<div class="list-title">' + escapeHtml(run.displayName) + "</div>",
          '<div class="list-meta mono">' + escapeHtml(run.runId) + "</div>",
          '<div class="list-meta">' + escapeHtml(run.status) + " · " + escapeHtml(run.targetKind) + " · 任务 " + escapeHtml(run.taskId) + "</div>",
          '<div class="item-actions">',
          '  <button class="secondary tiny" data-run-inspect="' + escapeHtml(run.runId) + '">查看运行</button>',
          "</div>"
        ].join(""));

        renderList("recent-learnings", state.recentLearnings, (learning) => {
          const eligibleLabels = ["approve", "reject", "apply", "archive"]
            .filter((action) => isLearningActionEligible(learning, action))
            .map((action) => learningActionLabel(action));
          return [
          '<label class="list-meta learning-select-label">'
            + '<input type="checkbox" data-learning-select="' + escapeHtml(learning.id) + '"'
            + (state.selectedLearningIds.includes(learning.id) ? " checked" : "")
            + " />"
            + '<span class="list-title">' + escapeHtml(learning.title) + "</span>"
            + "</label>",
          '<div class="list-meta mono">' + escapeHtml(learning.id) + "</div>",
          formatInlineBadges([
            { label: learning.kind, tone: "neutral" },
            { label: learning.status, tone: statusClass(learning.status) },
            { label: "审批 " + learning.approvalStatus, tone: statusClass(learning.approvalStatus) }
          ]),
          '<div class="list-meta">' + escapeHtml([
            learning.updatedAt ? "更新 " + learning.updatedAt : "创建 " + learning.createdAt,
            learning.taskId ? "任务 " + learning.taskId : "",
            learning.workspaceId ? "工作区 " + learning.workspaceId : ""
          ].filter(Boolean).join(" · ")) + "</div>",
          '<div class="list-meta">' + escapeHtml(eligibleLabels.length > 0 ? "可批量执行：" + eligibleLabels.join(", ") : "暂无可批量执行的治理操作") + "</div>",
          '<div class="item-actions">',
          '  <button class="secondary tiny" data-learning-inspect="' + escapeHtml(learning.id) + '">查看学习记录</button>',
          learning.taskId
            ? '<button class="secondary tiny" data-task-inspect="' + escapeHtml(learning.taskId) + '">查看任务</button>'
            : "",
          "</div>"
        ].join("");
        });
        updateLearningBatchControls();
      }
`;
