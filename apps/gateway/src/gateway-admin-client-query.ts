export const GATEWAY_ADMIN_CLIENT_QUERY = `
      function appendQueryParam(params, key, value) {
        if (value !== "") {
          params.set(key, value);
        }
      }

      function formatOperatorQueryFilters(query) {
        const parts = [];
        for (const [key, value] of Object.entries(query || {})) {
          if (value === undefined || value === null || value === "") {
            continue;
          }
          parts.push(key + "=" + value);
        }
        return parts.length > 0 ? parts.join(" · ") : "除当前范围默认值外未应用过滤条件。";
      }

      function readOperatorQueryRequest() {
        const scope = state.queryScope;
        const params = new URLSearchParams();
        const principalId = readFieldValue(operatorQueryFields.common.principalId);
        const limitRaw = readFieldValue(operatorQueryFields.common.limit);

        appendQueryParam(params, "principalId", principalId);

        if (limitRaw) {
          const parsedLimit = Number.parseInt(limitRaw, 10);
          if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
            throw new Error("返回数量必须是正整数。");
          }
          params.set("limit", String(parsedLimit));
        }

        let path = "/api/v1/admin/issues";
        if (scope === "tasks") {
          path = "/api/v1/tasks";
          appendQueryParam(params, "sessionId", readFieldValue(operatorQueryFields.tasks.sessionId));
          appendQueryParam(params, "workspaceId", readFieldValue(operatorQueryFields.tasks.workspaceId));
          appendQueryParam(params, "threadId", readFieldValue(operatorQueryFields.tasks.threadId));
          appendQueryParam(params, "parentTaskId", readFieldValue(operatorQueryFields.tasks.parentTaskId));
          appendQueryParam(params, "taskType", readFieldValue(operatorQueryFields.tasks.taskType));
          appendQueryParam(params, "status", readFieldValue(operatorQueryFields.tasks.status));
        } else if (scope === "runs") {
          path = "/api/v1/execution-runs";
          appendQueryParam(params, "taskId", readFieldValue(operatorQueryFields.runs.taskId));
          appendQueryParam(params, "sessionId", readFieldValue(operatorQueryFields.runs.sessionId));
          appendQueryParam(params, "workspaceId", readFieldValue(operatorQueryFields.runs.workspaceId));
          appendQueryParam(params, "status", readFieldValue(operatorQueryFields.runs.status));
          appendQueryParam(params, "target", readFieldValue(operatorQueryFields.runs.target));
          appendQueryParam(params, "health", readFieldValue(operatorQueryFields.runs.health));
          appendQueryParam(params, "eventSource", readFieldValue(operatorQueryFields.runs.eventSource));
          appendQueryParam(params, "activeOnly", readFieldValue(operatorQueryFields.runs.activeOnly));
        } else {
          appendQueryParam(params, "taskId", readFieldValue(operatorQueryFields.issues.taskId));
          appendQueryParam(params, "runId", readFieldValue(operatorQueryFields.issues.runId));
          appendQueryParam(params, "code", readFieldValue(operatorQueryFields.issues.code));
          appendQueryParam(params, "scope", readFieldValue(operatorQueryFields.issues.scope));
          appendQueryParam(params, "severity", readFieldValue(operatorQueryFields.issues.severity));
          appendQueryParam(params, "status", readFieldValue(operatorQueryFields.issues.status));
          appendQueryParam(params, "currentlyDetected", readFieldValue(operatorQueryFields.issues.currentlyDetected));
          appendQueryParam(params, "repaired", readFieldValue(operatorQueryFields.issues.repaired));
          appendQueryParam(params, "activeOnly", readFieldValue(operatorQueryFields.issues.activeOnly));
          appendQueryParam(params, "repairCoverage", readFieldValue(operatorQueryFields.issues.repairCoverage));
          appendQueryParam(params, "repairCoverageHealth", readFieldValue(operatorQueryFields.issues.repairCoverageHealth));
          appendQueryParam(params, "repairCoverageSource", readFieldValue(operatorQueryFields.issues.repairCoverageSource));
          appendQueryParam(params, "repairCoveragePreserved", readFieldValue(operatorQueryFields.issues.repairCoveragePreserved));
          appendQueryParam(params, "repairCoveragePreservationPolicy", readFieldValue(operatorQueryFields.issues.repairCoveragePreservationPolicy));
          appendQueryParam(params, "repairCoveragePreservationTrigger", readFieldValue(operatorQueryFields.issues.repairCoveragePreservationTrigger));
          appendQueryParam(params, "repairCoveragePreservationFallbackSource", readFieldValue(operatorQueryFields.issues.repairCoveragePreservationFallbackSource));
          appendQueryParam(params, "repairCoveragePreservationSource", readFieldValue(operatorQueryFields.issues.repairCoveragePreservationSource));
        }

        return {
          scope,
          path: path + (params.toString() ? "?" + params.toString() : ""),
          params: Object.fromEntries(params.entries())
        };
      }

      function renderOperatorQuerySummary() {
        if (!state.queryRequest || !state.queryResponse) {
          renderOperatorQueryEmpty(
            "尚未执行范围查询。",
            "执行范围查询后加载匹配的问题、任务或执行运行。"
          );
          return;
        }

        const response = state.queryResponse;
        const page = response.page || {};
        const summaryBits = [
          operatorQueryScopeLabel(state.queryRequest.scope) + "查询",
          "返回 " + String(page.returned ?? 0) + " / " + String(page.total ?? 0)
        ];
        if (response.visibility?.scope) {
          summaryBits.push("可见性 " + response.visibility.scope);
        }

        const secondaryBits = [];
        if (state.queryRequest.scope === "issues" && response.summary) {
          secondaryBits.push("未关闭 " + String(response.summary.openCount ?? 0));
          secondaryBits.push("当前检测 " + String(response.summary.currentlyDetectedCount ?? 0));
          secondaryBits.push("历史 " + String(response.summary.historicalCount ?? 0));
        }
        if (state.queryRequest.scope === "runs" && response.summary) {
          const activeCount =
            Number(response.summary.starting ?? 0)
            + Number(response.summary.running ?? 0)
            + Number(response.summary.waitingApproval ?? 0);
          secondaryBits.push("活跃 " + String(activeCount));
          secondaryBits.push("停滞 " + String(response.summary.staleActive ?? 0));
          secondaryBits.push("实时跟踪 " + String(response.summary.liveTracked ?? 0));
        }

        operatorQuerySummary.className = "query-summary";
        operatorQuerySummary.innerHTML = [
          '<div class="list-title">' + escapeHtml(summaryBits.join(" · ")) + "</div>",
          '<div class="list-meta">' + escapeHtml(formatOperatorQueryFilters(response.query || state.queryRequest.params)) + "</div>",
          secondaryBits.length > 0
            ? '<div class="list-meta">' + escapeHtml(secondaryBits.join(" · ")) + "</div>"
            : "",
          '<div class="query-summary-path mono">' + escapeHtml(state.queryRequest.path) + "</div>"
        ].filter(Boolean).join("");
      }

      function renderIssueQueryResult(item) {
        const meta = [
          item.scope,
          item.severity,
          item.triage?.status,
          item.currentlyDetected ? "当前检测" : "历史",
          item.taskId ? "任务 " + item.taskId : "",
          item.runId ? "运行 " + item.runId : ""
        ].filter(Boolean);
        const actions = [
          '<button class="secondary tiny" data-issue-inspect="' + escapeHtml(item.id) + '">查看问题</button>',
          item.runId
            ? '<button class="secondary tiny" data-run-inspect="' + escapeHtml(item.runId) + '">查看运行</button>'
            : "",
          item.taskId
            ? buildQueryPivotButton("任务运行", {
                scope: "runs",
                taskId: item.taskId,
                sessionId: item.sessionId,
                workspaceId: item.workspaceId,
                principalId: item.principalId
              })
            : ""
        ].filter(Boolean);
        return [
          '<div class="list-title">' + escapeHtml(item.code) + "</div>",
          '<div class="list-meta">' + escapeHtml(item.title) + "</div>",
          '<div class="list-meta">' + escapeHtml(meta.join(" · ")) + "</div>",
          '<div class="item-actions">' + actions.join("") + "</div>"
        ].join("");
      }

      function renderTaskQueryResult(item) {
        const taskId = item.id || item.taskId;
        const meta = [
          item.taskType,
          item.status,
          item.sessionId ? "会话 " + item.sessionId : "",
          item.workspaceId ? "工作区 " + item.workspaceId : ""
        ].filter(Boolean);
        const actions = [
          '<button class="secondary tiny" data-task-inspect="' + escapeHtml(taskId) + '">查看任务</button>',
          buildQueryPivotButton("任务问题", {
            scope: "issues",
            taskId,
            sessionId: item.sessionId,
            workspaceId: item.workspaceId
          }),
          buildQueryPivotButton("任务运行", {
            scope: "runs",
            taskId,
            sessionId: item.sessionId,
            workspaceId: item.workspaceId
          })
        ];
        return [
          '<div class="list-title">' + escapeHtml(item.title || item.taskId || taskId) + "</div>",
          '<div class="list-meta mono">' + escapeHtml(taskId) + "</div>",
          '<div class="list-meta">' + escapeHtml(meta.join(" · ")) + "</div>",
          '<div class="item-actions">' + actions.join("") + "</div>"
        ].join("");
      }

      function renderRunQueryResult(item) {
        const targetLabel = item.target?.displayName || item.target?.kind || item.targetKind || "执行运行";
        const meta = [
          item.status,
          item.health,
          item.eventSource,
          item.taskId ? "任务 " + item.taskId : ""
        ].filter(Boolean);
        const actions = [
          '<button class="secondary tiny" data-run-inspect="' + escapeHtml(item.runId) + '">查看运行</button>',
          item.taskId
            ? '<button class="secondary tiny" data-task-inspect="' + escapeHtml(item.taskId) + '">查看任务</button>'
            : "",
          buildQueryPivotButton("运行问题", {
            scope: "issues",
            taskId: item.taskId,
            runId: item.runId,
            sessionId: item.sessionId,
            workspaceId: item.workspaceId,
            principalId: item.principalId
          })
        ].filter(Boolean);
        return [
          '<div class="list-title">' + escapeHtml(targetLabel) + "</div>",
          '<div class="list-meta mono">' + escapeHtml(item.runId) + "</div>",
          '<div class="list-meta">' + escapeHtml(meta.join(" · ")) + "</div>",
          '<div class="item-actions">' + actions.join("") + "</div>"
        ].join("");
      }

      function renderOperatorQueryResults() {
        if (!state.queryResponse) {
          renderOperatorQueryEmpty(
            "尚未执行范围查询。",
            "执行范围查询后加载匹配的问题、任务或执行运行。"
          );
          return;
        }

        const items = Array.isArray(state.queryResponse.items) ? state.queryResponse.items : [];
        if (items.length === 0) {
          operatorQueryResults.className = "empty";
          operatorQueryResults.textContent = "当前范围查询没有匹配的" + operatorQueryScopeLabel(state.queryScope) + "。";
          return;
        }

        const renderer = state.queryScope === "tasks"
          ? renderTaskQueryResult
          : state.queryScope === "runs"
            ? renderRunQueryResult
            : renderIssueQueryResult;

        operatorQueryResults.className = "";
        operatorQueryResults.innerHTML = '<ul class="query-results">' + items.map((item) => "<li>" + renderer(item) + "</li>").join("") + "</ul>";
      }

      function setOperatorQueryScope(scope, options = {}) {
        if (scope !== "issues" && scope !== "tasks" && scope !== "runs") {
          return;
        }
        state.queryScope = scope;
        renderOperatorQueryControls();

        if (options.clearResults !== false) {
          state.queryRequest = null;
          state.queryResponse = null;
          renderOperatorQueryEmpty(
            "已切换到" + operatorQueryScopeLabel(scope) + "范围。",
            "执行范围查询后替换上一组结果。"
          );
        }

        if (!options.silentStatus) {
          updateOperatorQueryStatus(
            "总览卡片、最近列表和审计历史保持全局；下方" + operatorQueryScopeLabel(scope) + "结果受当前查询范围限制。",
            ""
          );
        }
      }

      function resetOperatorQueryFilters(options = {}) {
        clearFieldGroup(operatorQueryFields.common);
        clearFieldGroup(operatorQueryFields.issues);
        clearFieldGroup(operatorQueryFields.tasks);
        clearFieldGroup(operatorQueryFields.runs);
        setFieldValue(operatorQueryFields.common.limit, "10");
        state.emptyState.issue = null;
        state.emptyState.task = null;
        state.emptyState.run = null;
        state.emptyState.artifact = null;
        state.queryRequest = null;
        state.queryResponse = null;
        renderOperatorQueryControls();
        renderOperatorQueryEmpty(
          "尚未执行范围查询。",
          "执行范围查询后加载匹配的问题、任务或执行运行。"
        );
        renderCurrentSelection();
        if (!options.silentStatus) {
          updateOperatorQueryStatus(
            "总览卡片、最近列表和审计历史保持全局；这里用于范围查询和下钻。",
            ""
          );
        }
      }

      function readOperatorQueryPivot(target) {
        const scope = target.getAttribute("data-query-pivot-scope");
        if (!scope) {
          return null;
        }
        return {
          scope,
          taskId: target.getAttribute("data-query-task-id") || "",
          runId: target.getAttribute("data-query-run-id") || "",
          sessionId: target.getAttribute("data-query-session-id") || "",
          workspaceId: target.getAttribute("data-query-workspace-id") || "",
          principalId: target.getAttribute("data-query-principal-id") || ""
        };
      }

      function applyOperatorQueryPreset(preset) {
        if (!preset?.scope) {
          return;
        }

        setOperatorQueryScope(preset.scope, { clearResults: false, silentStatus: true });
        clearFieldGroup(operatorQueryFields[preset.scope]);
        setFieldValue(operatorQueryFields.common.principalId, preset.principalId || "");

        if (preset.scope === "issues") {
          setFieldValue(operatorQueryFields.issues.taskId, preset.taskId || "");
          setFieldValue(operatorQueryFields.issues.runId, preset.runId || "");
        } else if (preset.scope === "tasks") {
          setFieldValue(operatorQueryFields.tasks.sessionId, preset.sessionId || "");
          setFieldValue(operatorQueryFields.tasks.workspaceId, preset.workspaceId || "");
        } else {
          setFieldValue(operatorQueryFields.runs.taskId, preset.taskId || "");
          setFieldValue(operatorQueryFields.runs.sessionId, preset.sessionId || "");
          setFieldValue(operatorQueryFields.runs.workspaceId, preset.workspaceId || "");
        }

        void executeOperatorQuery({ silent: true });
      }

      async function executeOperatorQuery(options = {}) {
        const request = options.request || readOperatorQueryRequest();
        const version = nextRequestVersion("query");
        state.queryBusy = true;
        renderOperatorQueryControls();

        if (!options.silent) {
          updateOperatorQueryStatus(
            "正在对当前 Gateway 执行" + operatorQueryScopeLabel(request.scope) + "查询。",
            ""
          );
        }

        try {
          const response = await requestJson(request.path);
          if (!isCurrentRequestVersion("query", version)) {
            return;
          }
          state.queryRequest = request;
          state.queryResponse = response;
          const clearedSelections = invalidateSelectionsForScopedQuery(request.scope, Array.isArray(response.items) ? response.items : []);
          renderOperatorQuerySummary();
          renderOperatorQueryResults();
          if (clearedSelections.length > 0) {
            updateOperatorQueryStatus(
              "范围查询已清除不在范围内的选择：" + clearedSelections.join("、") + "。",
              "warn"
            );
          } else if (!options.silent) {
            updateOperatorQueryStatus(
              "已从范围查询工作区加载 " + String(response.page?.returned ?? 0) + " 条" + operatorQueryScopeLabel(request.scope) + "。",
              "ok"
            );
          }
        } catch (error) {
          if (!isCurrentRequestVersion("query", version)) {
            return;
          }
          state.queryRequest = null;
          state.queryResponse = null;
          renderOperatorQueryEmpty(
            "范围查询失败。",
            "调整过滤条件或鉴权设置后重新查询。"
          );
          updateOperatorQueryStatus("范围查询失败：" + error.message, "danger");
        } finally {
          if (isCurrentRequestVersion("query", version)) {
            state.queryBusy = false;
            renderOperatorQueryControls();
          }
        }
      }
`;
