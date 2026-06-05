export const GATEWAY_ADMIN_CLIENT_HELPERS = `
      function safeLocalStorage(action, fallback) {
        try {
          return action();
        } catch {
          return fallback;
        }
      }

      function escapeHtml(value) {
        return String(value ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");
      }

      function readSettings() {
        const defaultBaseUrl = window.location.origin;
        baseUrlInput.value = safeLocalStorage(() => localStorage.getItem(storageKeys.baseUrl), "") || defaultBaseUrl;
        headerNameInput.value = safeLocalStorage(() => localStorage.getItem(storageKeys.headerName), "") || boot.authHeaderName;
        apiKeyInput.value = safeLocalStorage(() => localStorage.getItem(storageKeys.apiKey), "") || "";
      }

      function persistSettings() {
        safeLocalStorage(() => {
          localStorage.setItem(storageKeys.baseUrl, baseUrlInput.value.trim());
          localStorage.setItem(storageKeys.headerName, headerNameInput.value.trim());
          localStorage.setItem(storageKeys.apiKey, apiKeyInput.value);
        });
      }

      function statusClass(status) {
        const normalized = String(status || "").toLowerCase();
        if (normalized.includes("healthy") || normalized.includes("success") || normalized === "ok" || normalized === "available" || normalized === "approved") return "ok";
        if (normalized.includes("degraded") || normalized.includes("stale") || normalized.includes("warning") || normalized.includes("acknowledged") || normalized === "pending") return "warn";
        if (normalized.includes("failed") || normalized.includes("critical") || normalized.includes("error") || normalized.includes("cancelled") || normalized === "unavailable" || normalized === "rejected") return "danger";
        return "neutral";
      }

      function buttonTone(actionId) {
        if (actionId === "triage.resolve" || actionId === "task.retry") return "ok-button";
        if (actionId === "triage.acknowledge") return "warn-button";
        if (actionId === "task.cancel") return "danger-button";
        return "secondary";
      }

      function issueActionLabel(action) {
        const labels = {
          "triage.open": "重新打开问题",
          "triage.acknowledge": "确认问题",
          "triage.resolve": "解决问题",
          "task.cancel": "取消任务",
          "task.retry": "重试任务"
        };
        return labels[action?.id] || action?.label || "";
      }

      function issueActionReason(reason) {
        const reasons = {
          "Issue is already open.": "问题已处于未处理状态。",
          "Issue is already acknowledged.": "问题已确认。",
          "Issue is already resolved.": "问题已解决。",
          "Task is already terminal.": "任务已处于终态。",
          "Task is not a terminal async task.": "任务不是终态异步任务。"
        };
        return reasons[reason] || reason || "";
      }

      function formatBadge(label, tone) {
        return '<span class="badge ' + escapeHtml(tone || statusClass(label)) + '">' + escapeHtml(label) + "</span>";
      }

      function formatInlineBadges(items) {
        const badges = (items || []).filter((item) => item && item.label).map((item) =>
          formatBadge(item.label, item.tone)
        );
        return badges.length > 0 ? '<div class="inline-badges">' + badges.join("") + "</div>" : "";
      }

      function formatKeyValueGrid(items) {
        const rows = (items || []).filter((item) => item && item.value !== undefined && item.value !== null && item.value !== "");
        if (rows.length === 0) {
          return '<div class="empty">未记录详情。</div>';
        }
        return '<dl class="detail-grid">' + rows.map((item) =>
          '<div><dt>' + escapeHtml(item.label) + '</dt><dd>' + escapeHtml(item.value) + "</dd></div>"
        ).join("") + "</dl>";
      }

      function hasActiveEditor() {
        const active = document.activeElement;
        return active instanceof HTMLInputElement
          || active instanceof HTMLTextAreaElement
          || active instanceof HTMLSelectElement;
      }

      const learningActionPolicies = {
        mark_helpful: {
          label: "标记有用",
          requiresNote: false,
          dangerous: false,
          eligible: () => true
        },
        mark_needs_review: {
          label: "需要复审",
          requiresNote: false,
          dangerous: false,
          eligible: () => true
        },
        approve: {
          label: "批准",
          requiresNote: true,
          dangerous: false,
          eligible: (record) => record.kind === "skill_crystallization_outcome" && record.approvalStatus === "pending"
        },
        reject: {
          label: "拒绝",
          requiresNote: true,
          dangerous: true,
          confirmDetail: "这会拒绝该学习记录并阻止提升。",
          eligible: (record) => record.kind === "skill_crystallization_outcome" && record.approvalStatus === "pending"
        },
        apply: {
          label: "提升 Skill",
          requiresNote: true,
          dangerous: true,
          confirmDetail: "这会把拟议 skill 发布到当前 skill store。",
          eligible: (record) => record.kind === "skill_crystallization_outcome" && record.status === "approved"
        },
        archive: {
          label: "回滚 Skill",
          requiresNote: true,
          dangerous: true,
          confirmDetail: "这会禁用已发布 skill，并在支持时请求重新学习记录。",
          eligible: (record) => record.kind === "skill_crystallization_outcome" && record.status === "applied"
        }
      };

      const taskActionPolicies = {
        cancel: {
          title: "取消任务？",
          linkedTitle: "取消关联任务？",
          detail: (taskId) => "这会请求取消任务 " + taskId + "。"
        },
        retry: {
          title: "重试任务？",
          linkedTitle: "重试关联任务？",
          detail: (taskId) => "这会为任务 " + taskId + " 提交一次新的异步重试。"
        }
      };

      function learningActionPolicy(action) {
        return learningActionPolicies[action] || {
          label: action,
          requiresNote: false,
          dangerous: false,
          eligible: () => false
        };
      }

      function learningActionLabel(action) {
        return learningActionPolicy(action).label;
      }

      function isLearningActionEligible(record, action) {
        return Boolean(record) && learningActionPolicy(action).eligible(record);
      }

      function recentLearningById(id) {
        return state.recentLearnings.find((record) => record.id === id);
      }

      function selectedLearningRecords() {
        return state.selectedLearningIds
          .map((id) => recentLearningById(id))
          .filter(Boolean);
      }

      function eligibleSelectedLearningIds(action) {
        return selectedLearningRecords()
          .filter((record) => isLearningActionEligible(record, action))
          .map((record) => record.id);
      }

      function isDangerousLearningAction(action) {
        return Boolean(learningActionPolicy(action).dangerous);
      }

      function actionRequiresNote(action) {
        return Boolean(learningActionPolicy(action).requiresNote);
      }

      function confirmOperatorAction(title, detail) {
        return window.confirm(title + "\\n\\n" + detail);
      }

      function readOptionalActionNote(label) {
        const note = window.prompt(label + "备注（可选）。留空则不附加备注。", "");
        if (note === null) {
          return null;
        }
        return note.trim();
      }

      function collectLearningTransitionInput(action, targetLabel) {
        const policy = learningActionPolicy(action);
        const label = policy.label;
        if (isDangerousLearningAction(action)) {
          if (!confirmOperatorAction(label + " " + targetLabel + "？", policy.confirmDetail || "该操作会改变学习治理状态。")) {
            return null;
          }
        }

        if (!actionRequiresNote(action)) {
          return {};
        }

        const note = readOptionalActionNote(label);
        if (note === null) {
          return null;
        }
        return note ? { note } : {};
      }

      function confirmTaskAction(kind, taskId, options = {}) {
        const policy = taskActionPolicies[kind];
        if (!policy) {
          return true;
        }
        return confirmOperatorAction(options.linked ? policy.linkedTitle : policy.title, policy.detail(taskId));
      }

      function confirmAuditAction(actionId, taskId) {
        if (!actionId.includes("reconcile-apply")) {
          return true;
        }
        const taskScoped = actionId.endsWith("-task");
        return confirmOperatorAction(
          "应用 reconcile？",
          taskScoped
            ? "这会修改已选任务 " + taskId + " 的 cold-history 修复状态。"
            : "这会修改全局 cold-history 修复状态。"
        );
      }

      function updateLearningBatchControls() {
        const selectedCount = state.selectedLearningIds.length;
        const records = selectedLearningRecords();
        const unknownCount = selectedCount - records.length;
        const eligibleBits = learningBatchButtons.map((button) => {
          const action = button.getAttribute("data-learning-batch-action");
          const eligibleCount = action ? eligibleSelectedLearningIds(action).length : 0;
          button.disabled = state.actionBusy || selectedCount === 0 || eligibleCount === 0;
          return action ? learningActionLabel(action) + " " + eligibleCount : "";
        }).filter(Boolean);

        if (learningSelectionSummary) {
          learningSelectionSummary.textContent = selectedCount === 0
            ? "未选择学习记录。"
            : "已选择 " + selectedCount + " 条"
              + (unknownCount > 0 ? " · " + unknownCount + " 条不在当前最近列表" : "")
              + " · 可执行：" + eligibleBits.join(" / ");
        }
      }

      function operatorQueryScopeLabel(scope) {
        if (scope === "tasks") return "任务";
        if (scope === "runs") return "执行运行";
        return "问题";
      }

      function nextRequestVersion(key) {
        state.requestVersion[key] += 1;
        return state.requestVersion[key];
      }

      function isCurrentRequestVersion(key, version) {
        return state.requestVersion[key] === version;
      }

      function readFieldValue(field) {
        return field && typeof field.value === "string" ? field.value.trim() : "";
      }

      function setFieldValue(field, value) {
        if (field && typeof field.value === "string") {
          field.value = value || "";
        }
      }

      function clearFieldGroup(group) {
        for (const field of Object.values(group)) {
          setFieldValue(field, "");
        }
      }

      function defaultWorkspaceMessage(kind) {
        if (kind === "task") {
          return "选择最近任务后查看当前状态和可用操作。";
        }
        if (kind === "run") {
          return "选择最近运行后查看详情和关联产物。";
        }
        if (kind === "artifact") {
          return "从执行、问题或任务工作区选择产物后在这里查看。";
        }
        if (kind === "learning") {
          return "选择最近学习记录后查看状态、关联和原始 payload。";
        }
        return "选择最近问题后打开处理工作台。";
      }

      function clearWorkspaceSelection(kind, message) {
        if (kind === "issue") {
          state.selectedIssueId = null;
          state.issueDetail = null;
        } else if (kind === "task") {
          state.selectedTaskId = null;
          state.taskDetail = null;
        } else if (kind === "run") {
          state.selectedRunId = null;
          state.runDetail = null;
        } else if (kind === "artifact") {
          state.selectedArtifactId = null;
          state.artifactDetail = null;
        } else if (kind === "learning") {
          state.selectedLearningId = null;
          state.learningDetail = null;
        }
        state.emptyState[kind] = message;
      }

      function clearWorkspaceEmptyState(kind) {
        state.emptyState[kind] = null;
      }

      function invalidateSelectionsForScopedQuery(scope, items) {
        const visibleIssueIds = new Set();
        const visibleTaskIds = new Set();
        const visibleRunIds = new Set();

        for (const item of items) {
          if (scope === "issues") {
            if (item.id) {
              visibleIssueIds.add(item.id);
            }
            if (item.taskId) {
              visibleTaskIds.add(item.taskId);
            }
            if (item.runId) {
              visibleRunIds.add(item.runId);
            }
          } else if (scope === "tasks") {
            if (item.id) {
              visibleTaskIds.add(item.id);
            }
          } else if (scope === "runs") {
            if (item.runId) {
              visibleRunIds.add(item.runId);
            }
            if (item.taskId) {
              visibleTaskIds.add(item.taskId);
            }
          }
        }

        const cleared = [];

        if (state.selectedIssueId) {
          let issueInScope = false;
          if (scope === "issues") {
            issueInScope = visibleIssueIds.has(state.selectedIssueId);
          } else if (scope === "tasks") {
            issueInScope = Boolean(state.issueDetail?.task?.id) && visibleTaskIds.has(state.issueDetail.task.id);
          } else {
            issueInScope = Boolean(state.issueDetail?.executionRun?.runId && visibleRunIds.has(state.issueDetail.executionRun.runId))
              || Boolean(state.issueDetail?.task?.id && visibleTaskIds.has(state.issueDetail.task.id));
          }
          if (!issueInScope) {
            clearWorkspaceSelection("issue", "当前问题不在查询范围内。请选择匹配的问题继续。");
            cleared.push("问题");
          }
        }

        if (state.selectedRunId) {
          let runInScope = false;
          if (scope === "issues") {
            runInScope = visibleRunIds.has(state.selectedRunId)
              || Boolean(state.runDetail?.task?.id && visibleTaskIds.has(state.runDetail.task.id));
          } else if (scope === "tasks") {
            runInScope = Boolean(state.runDetail?.task?.id) && visibleTaskIds.has(state.runDetail.task.id);
          } else {
            runInScope = visibleRunIds.has(state.selectedRunId);
          }
          if (!runInScope) {
            clearWorkspaceSelection("run", "当前执行运行不在查询范围内。请选择匹配的运行继续。");
            cleared.push("执行运行");
          }
        }

        if (state.selectedTaskId) {
          let taskInScope = false;
          if (scope === "issues") {
            taskInScope = visibleTaskIds.has(state.selectedTaskId);
          } else if (scope === "tasks") {
            taskInScope = visibleTaskIds.has(state.selectedTaskId);
          } else {
            taskInScope = visibleTaskIds.has(state.selectedTaskId)
              || Boolean(state.runDetail?.run?.runId && visibleRunIds.has(state.runDetail.run.runId));
          }
          if (!taskInScope) {
            clearWorkspaceSelection("task", "当前任务不在查询范围内。请选择匹配任务以重新启用任务级操作。");
            cleared.push("任务");
          }
        }

        if (state.selectedArtifactId && state.artifactDetail?.artifact) {
          const artifact = state.artifactDetail.artifact;
          let artifactInScope = false;
          if (scope === "issues") {
            artifactInScope = Boolean(artifact.executionRunId && visibleRunIds.has(artifact.executionRunId))
              || Boolean(artifact.taskId && visibleTaskIds.has(artifact.taskId));
          } else if (scope === "tasks") {
            artifactInScope = Boolean(artifact.taskId && visibleTaskIds.has(artifact.taskId));
          } else {
            artifactInScope = Boolean(artifact.executionRunId && visibleRunIds.has(artifact.executionRunId))
              || Boolean(artifact.taskId && visibleTaskIds.has(artifact.taskId));
          }
          if (!artifactInScope) {
            clearWorkspaceSelection("artifact", "当前产物不在查询范围内。请选择匹配的问题、任务或运行来查看其他产物。");
            cleared.push("产物");
          }
        }

        if (cleared.length > 0) {
          renderCurrentSelection();
        }

        return cleared;
      }

      function updateOperatorQueryStatus(text, tone) {
        if (!tone) {
          operatorQueryStatus.className = "empty";
          operatorQueryStatus.textContent = text;
          return;
        }
        operatorQueryStatus.className = "notice show " + tone;
        operatorQueryStatus.textContent = text;
      }

      function renderOperatorQueryControls() {
        for (const button of queryScopeButtons) {
          const scope = button.getAttribute("data-query-scope-switch");
          button.className = scope === state.queryScope ? "primary tiny" : "secondary tiny";
        }
        for (const group of queryScopeGroups) {
          group.hidden = group.getAttribute("data-query-scope-group") !== state.queryScope;
        }
        queryRunButton.disabled = state.queryBusy;
        queryRunButton.textContent = state.queryBusy ? "查询中..." : "查询";
        queryResetButton.disabled = state.queryBusy;
      }

      function renderOperatorQueryEmpty(summaryText, resultText) {
        operatorQuerySummary.className = "query-summary empty";
        operatorQuerySummary.textContent = summaryText;
        operatorQueryResults.className = "empty";
        operatorQueryResults.textContent = resultText;
      }

      function buildQueryPivotButton(label, options) {
        const attrs = [
          'class="secondary tiny"',
          'data-query-pivot-scope="' + escapeHtml(options.scope) + '"'
        ];
        if (options.taskId) attrs.push('data-query-task-id="' + escapeHtml(options.taskId) + '"');
        if (options.runId) attrs.push('data-query-run-id="' + escapeHtml(options.runId) + '"');
        if (options.sessionId) attrs.push('data-query-session-id="' + escapeHtml(options.sessionId) + '"');
        if (options.workspaceId) attrs.push('data-query-workspace-id="' + escapeHtml(options.workspaceId) + '"');
        if (options.principalId) attrs.push('data-query-principal-id="' + escapeHtml(options.principalId) + '"');
        return "<button " + attrs.join(" ") + ">" + escapeHtml(label) + "</button>";
      }

      function setText(id, value) {
        const node = document.getElementById(id);
        if (node) node.textContent = value;
      }

      function showNotice(message, tone) {
        actionNotice.className = "notice show " + tone;
        actionNotice.textContent = message;
      }

      function clearNotice() {
        actionNotice.className = "notice";
        actionNotice.textContent = "";
      }

      function formatCountBlock(items) {
        if (!items || items.length === 0) {
          return '<div class="empty">暂无关联记录。</div>';
        }
        return '<ul class="workspace-list">' + items.map((item) => '<li>' + escapeHtml(item) + '</li>').join("") + "</ul>";
      }

      function renderList(id, items, formatItem) {
        const list = document.getElementById(id);
        if (!list) return;
        list.innerHTML = "";
        if (!items || items.length === 0) {
          const item = document.createElement("li");
          item.className = "empty";
          item.textContent = "暂无记录。";
          list.appendChild(item);
          return;
        }

        for (const entry of items) {
          const item = document.createElement("li");
          item.innerHTML = formatItem(entry);
          list.appendChild(item);
        }
      }

      function baseHeaders(extra = {}) {
        const headers = { ...extra };
        const headerName = headerNameInput.value.trim();
        const apiKey = apiKeyInput.value;
        if (apiKey && headerName) {
          headers[headerName] = apiKey;
        }
        return headers;
      }

      async function requestJson(path, init = {}) {
        const baseUrl = baseUrlInput.value.trim().replace(/\\/$/, "");
        const response = await fetch(baseUrl + path, {
          ...init,
          headers: baseHeaders(init.headers || {})
        });
        const text = await response.text();
        let body = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = { raw: text };
        }
        if (!response.ok) {
          const detail = body && body.error ? body.error.message : response.statusText;
          throw new Error(detail || ("HTTP " + response.status));
        }
        return body;
      }
`;
