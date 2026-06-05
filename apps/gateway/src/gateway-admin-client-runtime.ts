export const GATEWAY_ADMIN_CLIENT_RUNTIME = `
      async function refreshSelectedWorkspaces() {
        if (state.selectedIssueId) {
          try {
            await loadIssueDetail(state.selectedIssueId, { skipTaskSync: true });
          } catch (error) {
            showNotice("问题工作区刷新失败：" + error.message, "danger");
          }
        } else {
          renderIssueWorkspace(null);
        }

        if (state.selectedTaskId) {
          try {
            await loadTaskDetail(state.selectedTaskId, { silent: true });
          } catch (error) {
            showNotice("任务工作区刷新失败：" + error.message, "danger");
          }
        } else {
          renderTaskWorkspace(null);
        }

        if (state.selectedRunId) {
          try {
            await loadRunDetail(state.selectedRunId, { skipTaskSync: true, silent: true });
          } catch (error) {
            showNotice("运行工作区刷新失败：" + error.message, "danger");
          }
        } else {
          renderRunWorkspace(null);
        }

        if (state.selectedArtifactId) {
          try {
            await loadArtifactDetail(state.selectedArtifactId, { silent: true });
          } catch (error) {
            showNotice("产物工作区刷新失败：" + error.message, "danger");
          }
        } else {
          renderArtifactWorkspace(null);
        }

        if (state.selectedLearningId) {
          try {
            await loadLearningDetail(state.selectedLearningId, { silent: true });
          } catch (error) {
            showNotice("学习工作区刷新失败：" + error.message, "danger");
          }
        } else {
          renderLearningWorkspace(null);
        }
      }

      async function performIssueAction(actionId) {
        if (!state.issueDetail) return;
        const action = state.issueDetail.actions.find((entry) => entry.id === actionId);
        if (!action || !action.enabled) {
          showNotice(action?.reason || "该问题操作不可用。", "warn");
          return;
        }
        if (actionId === "task.cancel" && !confirmTaskAction("cancel", state.issueDetail.task.id, { linked: true })) {
          return;
        }
        if (actionId === "task.retry" && !confirmTaskAction("retry", state.issueDetail.task.id, { linked: true })) {
          return;
        }

        state.actionBusy = true;
        renderIssueWorkspace(state.issueDetail);
        renderTaskWorkspace(state.taskDetail);

        try {
          if (actionId.startsWith("triage.")) {
            const noteField = document.getElementById("issue-note");
            const note = noteField && typeof noteField.value === "string" ? noteField.value.trim() : "";
            await requestJson(action.path, {
              method: "POST",
              headers: {
                "content-type": "application/json"
              },
              body: JSON.stringify({
                status: issueStatusMap[actionId],
                ...(note ? { note } : {})
              })
            });
            showNotice(issueActionLabel(action) + "已完成。", "ok");
          } else if (actionId === "task.cancel") {
            await requestJson(action.path, { method: "POST" });
            showNotice("已请求取消任务。", "warn");
          } else if (actionId === "task.retry") {
            const retryResult = await requestJson(action.path, {
              method: "POST",
              headers: {
                "content-type": "application/json"
              },
              body: JSON.stringify({
                submissionMode: "async"
              })
            });
            if (retryResult?.task?.id) {
              state.selectedTaskId = retryResult.task.id;
            }
            showNotice("已接受任务重试。", "ok");
          }

          await refreshConsole({ preserveSelection: true, suppressNotice: true });
        } catch (error) {
          showNotice("问题操作失败：" + error.message, "danger");
        } finally {
          state.actionBusy = false;
          renderIssueWorkspace(state.issueDetail);
          renderTaskWorkspace(state.taskDetail);
        }
      }

      async function performTaskAction(kind) {
        if (!state.taskDetail) return;
        const taskId = state.taskDetail.task.id;
        const path = "/api/tasks/" + encodeURIComponent(taskId) + "/" + kind;
        const canCancel = !terminalTaskStatuses.has(state.taskDetail.task.status);
        const canRetry = Boolean(state.taskDetail.control) && terminalTaskStatuses.has(state.taskDetail.task.status);

        if (kind === "cancel" && !canCancel) {
          showNotice("任务已处于终态。", "warn");
          return;
        }

        if (kind === "retry" && !canRetry) {
          showNotice("任务不是终态异步任务。", "warn");
          return;
        }
        if (kind === "cancel" && !confirmTaskAction("cancel", taskId)) {
          return;
        }
        if (kind === "retry" && !confirmTaskAction("retry", taskId)) {
          return;
        }

        state.actionBusy = true;
        renderIssueWorkspace(state.issueDetail);
        renderTaskWorkspace(state.taskDetail);

        try {
          if (kind === "cancel") {
            await requestJson(path, { method: "POST" });
            showNotice("已请求取消任务。", "warn");
          } else {
            const retryResult = await requestJson(path, {
              method: "POST",
              headers: {
                "content-type": "application/json"
              },
              body: JSON.stringify({
                submissionMode: "async"
              })
            });
            if (retryResult?.task?.id) {
              state.selectedTaskId = retryResult.task.id;
            }
            showNotice("已接受任务重试。", "ok");
          }

          await refreshConsole({ preserveSelection: true, suppressNotice: true });
        } catch (error) {
          showNotice("任务操作失败：" + error.message, "danger");
        } finally {
          state.actionBusy = false;
          renderIssueWorkspace(state.issueDetail);
          renderTaskWorkspace(state.taskDetail);
        }
      }

      function renderCurrentSelection() {
        renderIssueWorkspace(state.issueDetail);
        renderTaskWorkspace(state.taskDetail);
        renderRunWorkspace(state.runDetail);
        renderArtifactWorkspace(state.artifactDetail);
        renderLearningWorkspace(state.learningDetail);
        updateLearningBatchControls();
        renderAuditOperations();
      }

      function renderAuditOperations() {
        const auditButtons = document.querySelectorAll("[data-audit-action]");
        for (const button of auditButtons) {
          const actionId = button.getAttribute("data-audit-action");
          if (!actionId) {
            continue;
          }
          const taskScoped = actionId.endsWith("-task");
          button.disabled = state.actionBusy || (taskScoped && !state.selectedTaskId);
        }

        if (state.selectedTaskId) {
          auditOperationsScope.textContent = "已选择任务：" + state.selectedTaskId + "。任务级审计和 reconcile 操作已启用。";
        } else {
          auditOperationsScope.textContent = "当前仅全局范围。选择任务后可启用任务级审计操作。";
        }

        if (state.auditRuns.length === 0) {
          auditRunsList.className = "empty";
          auditRunsList.textContent = "尚未加载审计运行历史。";
        } else {
          auditRunsList.className = "";
          auditRunsList.innerHTML = "<ul class=\\"workspace-list\\">" + state.auditRuns.map((run) => {
            const scopeLabel = run.scope + (run.requestedTaskId ? " · task " + run.requestedTaskId : "");
            const counts = "问题 " + run.currentlyDetectedCount + " / 历史 " + run.historicalCount + " / 已扫描任务 " + run.scannedTaskCount;
            return "<li><strong>" + escapeHtml(run.runId) + "</strong><br><span class=\\"list-meta\\">" + escapeHtml(scopeLabel) + "</span><br><span class=\\"list-meta\\">" + escapeHtml(counts) + "</span></li>";
          }).join("") + "</ul>";
        }

        if (state.reconciles.length === 0) {
          auditReconcilesList.className = "empty";
          auditReconcilesList.textContent = "尚未加载 reconcile 历史。";
        } else {
          auditReconcilesList.className = "";
          auditReconcilesList.innerHTML = "<ul class=\\"workspace-list\\">" + state.reconciles.map((entry) => {
            const scopeLabel = (entry.taskId ? "任务 " + entry.taskId : "全局") + " · " + (entry.dryRun ? "预演" : "应用");
            const counts = "变更 " + entry.result.mutationCount + " · 重建 " + entry.result.rebuiltIssueArtifacts + " · 删除 " + entry.result.deletedOrphanArtifacts;
            return "<li><strong>" + escapeHtml(entry.reconcileId) + "</strong><br><span class=\\"list-meta\\">" + escapeHtml(scopeLabel) + "</span><br><span class=\\"list-meta\\">" + escapeHtml(counts) + "</span></li>";
          }).join("") + "</ul>";
        }
      }

      function updateAuditOperationResult(text, tone) {
        auditOperationsResult.className = tone ? "notice show " + tone : "";
        if (tone) {
          auditOperationsResult.textContent = text;
        } else {
          auditOperationsResult.className = "empty";
          auditOperationsResult.textContent = text;
        }
      }

      async function loadAuditOperationsData(refreshVersion) {
        const runsResponse = await requestJson("/api/v1/admin/issue-audit/runs?limit=5");
        const reconcilesResponse = await requestJson("/api/admin/issue-audit/cold-history/reconciles?limit=5");
        if (typeof refreshVersion === "number" && !isCurrentRequestVersion("refresh", refreshVersion)) {
          return;
        }
        state.auditRuns = Array.isArray(runsResponse.items) ? runsResponse.items : [];
        state.reconciles = Array.isArray(reconcilesResponse.items) ? reconcilesResponse.items : [];
        renderAuditOperations();
      }

      async function refreshConsole(options = {}) {
        const refreshVersion = nextRequestVersion("refresh");
        persistSettings();
        if (!options.suppressNotice) {
          clearNotice();
        }
        setText("boot-state", "刷新中");
        setText("refresh-state", state.live ? "每 15 秒实时刷新" : "仅手动");
        setText("auth-state", boot.authEnabled ? "数据访问需要 Key" : "未启用鉴权");
        setText("auth-note", boot.authEnabled
          ? "当前网关默认读取请求头 " + boot.authHeaderName + "；如有需要可以覆盖。"
          : "当前未启用鉴权，API 密钥可以留空。");

        let principal = null;
        try {
          if (boot.authEnabled) {
            principal = await requestJson("/api/auth/me");
          }
        } catch {
          principal = null;
        }
        if (!isCurrentRequestVersion("refresh", refreshVersion)) {
          return;
        }
        state.principal = principal;
        renderPrincipal();

        try {
          const overview = await requestJson("/api/admin/overview");
          if (!isCurrentRequestVersion("refresh", refreshVersion)) {
            return;
          }
          renderOverview(overview);
          await loadAuditOperationsData(refreshVersion);
          if (!isCurrentRequestVersion("refresh", refreshVersion)) {
            return;
          }
          if (state.queryRequest) {
            await executeOperatorQuery({ request: state.queryRequest, silent: true });
          }
          if (!isCurrentRequestVersion("refresh", refreshVersion)) {
            return;
          }
          setText("boot-state", "已加载");

          if (!options.preserveSelection) {
            if (!state.selectedIssueId && overview.recentIssues.length > 0) {
              await loadIssueDetail(overview.recentIssues[0].id);
            } else if (!state.selectedTaskId && overview.recentTasks.length > 0) {
              await loadTaskDetail(overview.recentTasks[0].taskId, { silent: true });
            }
          } else {
            await refreshSelectedWorkspaces();
          }
        } catch (error) {
          if (!isCurrentRequestVersion("refresh", refreshVersion)) {
            return;
          }
          setText("boot-state", "获取失败");
          setText("last-error", "控制台数据获取失败：" + error.message);
          renderList("recent-tasks", [], () => "");
          renderList("recent-issues", [], () => "");
          renderList("recent-runs", [], () => "");
          renderList("recent-learnings", [], () => "");
          renderCurrentSelection();
          showNotice("控制台数据获取失败：" + error.message, "danger");
        }
      }

      function schedule() {
        if (state.timer) clearInterval(state.timer);
        if (state.live) {
          state.timer = setInterval(() => {
            if (state.actionBusy || hasActiveEditor()) {
              return;
            }
            void refreshConsole({ preserveSelection: true, suppressNotice: true });
          }, 15000);
        }
      }

      document.addEventListener("click", (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) {
          return;
        }

        const queryPivot = readOperatorQueryPivot(target);
        if (queryPivot) {
          applyOperatorQueryPreset(queryPivot);
          return;
        }

        const issueInspect = target.getAttribute("data-issue-inspect");
        if (issueInspect) {
          clearNotice();
          void loadIssueDetail(issueInspect).then(() => {
            showNotice("已将问题 " + issueInspect + " 加载到处理工作区。", "ok");
          }).catch((error) => {
            showNotice("问题检查失败：" + error.message, "danger");
          });
          return;
        }

        const taskInspect = target.getAttribute("data-task-inspect");
        if (taskInspect) {
          clearNotice();
          void loadTaskDetail(taskInspect).catch((error) => {
            showNotice("任务检查失败：" + error.message, "danger");
          });
          return;
        }

        const issueAction = target.getAttribute("data-issue-action");
        if (issueAction) {
          void performIssueAction(issueAction);
          return;
        }

        const taskAction = target.getAttribute("data-task-action");
        if (taskAction) {
          void performTaskAction(taskAction);
          return;
        }

        const runInspect = target.getAttribute("data-run-inspect");
        if (runInspect) {
          clearNotice();
          void loadRunDetail(runInspect).catch((error) => {
            showNotice("执行运行检查失败：" + error.message, "danger");
          });
          return;
        }

        const artifactInspect = target.getAttribute("data-artifact-inspect");
        if (artifactInspect) {
          clearNotice();
          void loadArtifactDetail(artifactInspect).catch((error) => {
            showNotice("产物检查失败：" + error.message, "danger");
          });
          return;
        }

        const learningInspect = target.getAttribute("data-learning-inspect");
        if (learningInspect) {
          clearNotice();
          void loadLearningDetail(learningInspect).catch((error) => {
            showNotice("学习记录检查失败：" + error.message, "danger");
          });
          return;
        }

        const learningAction = target.getAttribute("data-learning-action");
        const learningActionId = target.getAttribute("data-learning-id");
        if (learningAction && learningActionId) {
          clearNotice();
          void transitionLearning(learningActionId, learningAction).catch((error) => {
            showNotice("学习操作失败：" + error.message, "danger");
          });
          return;
        }

        const learningBatchAction = target.getAttribute("data-learning-batch-action");
        if (learningBatchAction) {
          clearNotice();
          void batchTransitionLearning(learningBatchAction).catch((error) => {
            showNotice("批量学习操作失败：" + error.message, "danger");
          });
          return;
        }

        const auditAction = target.getAttribute("data-audit-action");
        if (auditAction) {
          void performAuditAction(auditAction);
        }
      });

      document.addEventListener("change", (event) => {
        const target = event.target;
        if (!(target instanceof HTMLInputElement)) {
          return;
        }

        const learningSelect = target.getAttribute("data-learning-select");
        if (learningSelect) {
          toggleLearningSelection(learningSelect, target.checked);
        }
      });

      async function performAuditAction(actionId) {
        const taskScoped = actionId.endsWith("-task");
        if (taskScoped && !state.selectedTaskId) {
          showNotice("请先选择任务，再执行任务范围内的审计操作。", "warn");
          return;
        }
        if (!confirmAuditAction(actionId, state.selectedTaskId)) {
          return;
        }

        state.actionBusy = true;
        renderCurrentSelection();

        try {
          if (actionId === "run-global" || actionId === "run-task") {
            const payload = taskScoped
              ? { scope: "task", taskId: state.selectedTaskId, reason: "Operator console manual run" }
              : { scope: "all", reason: "Operator console manual run" };
            const result = await requestJson("/api/v1/admin/issue-audit/runs", {
              method: "POST",
              headers: {
                "content-type": "application/json"
              },
              body: JSON.stringify(payload)
            });
            updateAuditOperationResult("审计运行已完成：" + result.run.runId, "ok");
          } else {
            const dryRun = actionId.includes("dry-run");
            const payload = {
              dryRun,
              ...(taskScoped ? { taskId: state.selectedTaskId } : {})
            };
            const result = await requestJson("/api/admin/issue-audit/cold-history/reconcile", {
              method: "POST",
              headers: {
                "content-type": "application/json"
              },
              body: JSON.stringify(payload)
            });
            updateAuditOperationResult(
              "Reconcile " + result.operation.reconcileId + " 已完成，变更 " + result.result.mutations.length + " 项。",
              dryRun ? "warn" : "ok"
            );
          }

          await refreshConsole({ preserveSelection: true, suppressNotice: true });
        } catch (error) {
          updateAuditOperationResult("审计操作失败：" + error.message, "danger");
          showNotice("审计操作失败：" + error.message, "danger");
        } finally {
          state.actionBusy = false;
          renderCurrentSelection();
        }
      }

      operatorQueryForm.addEventListener("submit", (event) => {
        event.preventDefault();
        void executeOperatorQuery();
      });

      queryResetButton.addEventListener("click", () => {
        resetOperatorQueryFilters();
      });

      for (const button of queryScopeButtons) {
        button.addEventListener("click", () => {
          const scope = button.getAttribute("data-query-scope-switch");
          if (scope) {
            setOperatorQueryScope(scope);
          }
        });
      }

      refreshButton.addEventListener("click", () => {
        void refreshConsole({ preserveSelection: true });
      });

      toggleLiveButton.addEventListener("click", () => {
        state.live = !state.live;
        toggleLiveButton.textContent = state.live ? "暂停实时" : "恢复实时";
        schedule();
        setText("refresh-state", state.live ? "每 15 秒实时刷新" : "仅手动");
      });

      readSettings();
      renderPrincipal();
      renderIssueWorkspace(null);
      renderTaskWorkspace(null);
      renderRunWorkspace(null);
      renderArtifactWorkspace(null);
      renderLearningWorkspace(null);
      updateLearningBatchControls();
      renderAuditOperations();
      resetOperatorQueryFilters({ silentStatus: true });
      void refreshConsole();
      schedule();`;
