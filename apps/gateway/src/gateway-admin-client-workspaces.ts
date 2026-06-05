export const GATEWAY_ADMIN_CLIENT_WORKSPACES = `
      function renderIssueWorkspace(detail) {
        if (!detail) {
          issueWorkspace.innerHTML = '<div class="empty">' + escapeHtml(state.emptyState.issue || defaultWorkspaceMessage("issue")) + "</div>";
          return;
        }
        clearWorkspaceEmptyState("issue");

        const issueActions = detail.actions.filter((action) => action.id.startsWith("triage."));
        const taskActions = detail.actions.filter((action) => action.id.startsWith("task."));
        const links = [
          detail.links.auditTrail ? "审计轨迹 · " + detail.links.auditTrail : "",
          detail.links.taskDebug ? "任务调试 · " + detail.links.taskDebug : "",
          detail.links.dossierArtifact ? "档案产物 · " + detail.links.dossierArtifact : ""
        ].filter(Boolean);
        const drilldownButtons = [
          detail.executionRun?.runId
            ? '<button class="secondary tiny" data-run-inspect="' + escapeHtml(detail.executionRun.runId) + '">查看运行</button>'
            : "",
          detail.evidence.dossierArtifact?.artifactId
            ? '<button class="secondary tiny" data-artifact-inspect="' + escapeHtml(detail.evidence.dossierArtifact.artifactId) + '">档案产物</button>'
            : "",
          detail.evidence.taskEventLog.artifactId
            ? '<button class="secondary tiny" data-artifact-inspect="' + escapeHtml(detail.evidence.taskEventLog.artifactId) + '">任务事件日志产物</button>'
            : ""
        ].filter(Boolean);
        const queryPivotButtons = [
          detail.task?.id
            ? buildQueryPivotButton("任务问题", {
                scope: "issues",
                taskId: detail.task.id,
                sessionId: detail.issue.sessionId,
                workspaceId: detail.issue.workspaceId,
                principalId: detail.issue.principalId
              })
            : "",
          detail.task?.id
            ? buildQueryPivotButton("任务运行", {
                scope: "runs",
                taskId: detail.task.id,
                sessionId: detail.issue.sessionId,
                workspaceId: detail.issue.workspaceId,
                principalId: detail.issue.principalId
              })
            : "",
          detail.executionRun?.runId
            ? buildQueryPivotButton("运行问题", {
                scope: "issues",
                taskId: detail.task.id,
                runId: detail.executionRun.runId,
                sessionId: detail.issue.sessionId,
                workspaceId: detail.issue.workspaceId,
                principalId: detail.issue.principalId
              })
            : ""
        ].filter(Boolean);

        issueWorkspace.innerHTML = [
          '<div class="workspace-header">',
          '  <div>',
          '    <h3>' + escapeHtml(detail.issue.code) + "</h3>",
          '    <p>' + escapeHtml(detail.issue.title) + " · " + escapeHtml(detail.issue.message) + "</p>",
          "  </div>",
          '  <span class="badge ' + statusClass(detail.issue.triage.status) + '">' + escapeHtml(detail.issue.triage.status) + "</span>",
          "</div>",
          '<div class="workspace-code mono">问题 ' + escapeHtml(detail.issue.id) + " · 任务 " + escapeHtml(detail.task.id) + (detail.executionRun?.runId ? " · 运行 " + escapeHtml(detail.executionRun.runId) : "") + "</div>",
          '<div class="workspace-block">',
          '  <h4>处理备注</h4>',
          '  <textarea id="issue-note" placeholder="为下一次问题处理操作补充上下文。">' + escapeHtml(detail.issue.triage.note || "") + "</textarea>",
          '  <div class="note-help">备注只会在点击处理操作时提交。</div>',
          "</div>",
          '<div class="workspace-block">',
          '  <h4>问题处理</h4>',
          '  <div class="action-row">' + issueActions.map((action) => {
               const disabled = state.actionBusy || !action.enabled;
               const reason = issueActionReason(action.reason);
               const title = reason ? ' title="' + escapeHtml(reason) + '"' : "";
               return '<button class="' + buttonTone(action.id) + '"' + title + ' data-issue-action="' + escapeHtml(action.id) + '"' + (disabled ? " disabled" : "") + ">" + escapeHtml(issueActionLabel(action)) + "</button>";
             }).join("") + "</div>",
          '  <div class="action-hint">' + escapeHtml(issueActions.filter((action) => !action.enabled && action.reason).map((action) => issueActionReason(action.reason)).join(" ")) + "</div>",
          "</div>",
          '<div class="workspace-block">',
          '  <h4>关联任务修复</h4>',
          '  <div class="action-row">' + taskActions.map((action) => {
               const disabled = state.actionBusy || !action.enabled;
               const reason = issueActionReason(action.reason);
               const title = reason ? ' title="' + escapeHtml(reason) + '"' : "";
               return '<button class="' + buttonTone(action.id) + '"' + title + ' data-issue-action="' + escapeHtml(action.id) + '"' + (disabled ? " disabled" : "") + ">" + escapeHtml(issueActionLabel(action)) + "</button>";
             }).join("") + "</div>",
          "</div>",
          '<dl class="workspace-stats workspace-block">',
          '  <div><dt>当前检测</dt><dd>' + escapeHtml(String(detail.currentlyDetected)) + "</dd></div>",
          '  <div><dt>历史记录</dt><dd>' + escapeHtml(String(detail.history.length)) + "</dd></div>",
          '  <div><dt>产物</dt><dd>' + escapeHtml(String(detail.evidence.artifacts.total)) + "</dd></div>",
          '  <div><dt>记忆记录</dt><dd>' + escapeHtml(String(detail.evidence.memoryRecords.total)) + "</dd></div>",
          "</dl>",
          '<div class="workspace-block"><h4>问题下钻</h4>' + (drilldownButtons.length > 0 ? '<div class="action-row">' + drilldownButtons.join("") + "</div>" : '<div class="empty">暂无直接运行或产物下钻入口。</div>') + "</div>",
          '<div class="workspace-block"><h4>关联查询</h4>' + (queryPivotButtons.length > 0 ? '<div class="action-row">' + queryPivotButtons.join("") + "</div>" : '<div class="empty">暂无关联范围查询入口。</div>') + "</div>",
          '<div class="workspace-block"><h4>下钻入口</h4>' + formatCountBlock(links) + "</div>"
        ].join("");
      }

      function renderTaskWorkspace(snapshot) {
        if (!snapshot) {
          taskWorkspace.innerHTML = '<div class="empty">' + escapeHtml(state.emptyState.task || defaultWorkspaceMessage("task")) + "</div>";
          return;
        }
        clearWorkspaceEmptyState("task");

        const canCancel = !terminalTaskStatuses.has(snapshot.task.status);
        const canRetry = Boolean(snapshot.control) && terminalTaskStatuses.has(snapshot.task.status);
        const runButtons = snapshot.executionRuns.map((run) =>
          '<button class="secondary tiny" data-run-inspect="' + escapeHtml(run.runId) + '">运行 ' + escapeHtml(run.runId) + "</button>"
        );
        const artifactButtons = snapshot.artifacts.map((artifact) =>
          '<button class="secondary tiny" data-artifact-inspect="' + escapeHtml(artifact.id) + '">' + escapeHtml(artifact.kind) + " · " + escapeHtml(artifact.label) + "</button>"
        );
        const anomalyLabels = snapshot.anomalies.map((issue) => issue.code + " · " + issue.triage.status);
        const orchestration = snapshot.orchestration || {};
        const subagentLabels = (orchestration.subagentRequests || []).map((request) =>
          request.title
            + " · " + request.purpose
            + " · " + request.mode
            + (request.executionTarget ? " · 目标 " + request.executionTarget : "")
            + " · " + request.reason
        );
        const orchestrationBadges = formatInlineBadges([
          { label: orchestration.mode || "无编排", tone: statusClass(orchestration.mode || "") },
          { label: "执行 " + (orchestration.executionMode || "none"), tone: orchestration.executionMode === "agent_loop" ? "ok" : "neutral" },
          { label: "规划器 " + (orchestration.plannerUsed || "n/a"), tone: "neutral" },
          { label: "沙箱 " + (orchestration.sandboxDecision || "n/a"), tone: statusClass(orchestration.sandboxDecision || "") }
        ]);
        const orchestrationDecisionRows = [
          { label: "模式", value: orchestration.mode || "n/a" },
          { label: "执行", value: orchestration.executionMode || "none" },
          { label: "规划器", value: orchestration.plannerUsed || "n/a" },
          { label: "沙箱", value: orchestration.sandboxDecision || "n/a" },
          { label: "子代理模式", value: orchestration.subagentMode || "n/a" },
          { label: "摘要", value: orchestration.summary || "未记录编排摘要。" },
          { label: "执行原因", value: orchestration.executionReason || "n/a" },
          { label: "子代理原因", value: orchestration.subagentDecisionReason || "n/a" }
        ];
        const orchestrationBudgetRows = [
          { label: "最大执行运行", value: String(orchestration.maxExecutionRuns ?? "n/a") },
          { label: "执行并发", value: String(orchestration.maxConcurrentExecutionRuns ?? "n/a") },
          { label: "记忆任务", value: String(orchestration.maxConcurrentMemoryJobs ?? "n/a") },
          { label: "子代理深度", value: String(orchestration.maxSubagentDepth ?? "n/a") },
          { label: "同级子代理", value: String(orchestration.maxSiblingSubagents ?? "n/a") },
          { label: "计划子代理", value: String(orchestration.subagentRequestCount || 0) }
        ];
        const orchestrationSignalRows = [
          { label: "使用记忆", value: String(orchestration.memoryUsed ?? false) },
          { label: "记忆影响", value: String(orchestration.memoryInfluenceCount || 0) },
          { label: "召回信号", value: String(orchestration.recallSignalCount || 0) },
          { label: "工作区信号", value: String(orchestration.workspaceSignalCount || 0) },
          { label: "中间件消息", value: String(orchestration.middlewareMessageCount || 0) },
          { label: "建议", value: String(orchestration.advisoryCount || 0) }
        ];
        const queryPivotButtons = [
          buildQueryPivotButton("任务问题", {
            scope: "issues",
            taskId: snapshot.task.id,
            sessionId: snapshot.task.sessionId,
            workspaceId: snapshot.task.workspaceId
          }),
          buildQueryPivotButton("任务运行", {
            scope: "runs",
            taskId: snapshot.task.id,
            sessionId: snapshot.task.sessionId,
            workspaceId: snapshot.task.workspaceId
          })
        ];

        taskWorkspace.innerHTML = [
          '<div class="workspace-header">',
          '  <div>',
          '    <h3>' + escapeHtml(snapshot.task.title) + "</h3>",
          '    <p>' + escapeHtml(snapshot.task.taskType) + " · " + escapeHtml(snapshot.task.status) + " · 会话 " + escapeHtml(snapshot.task.sessionId) + "</p>",
          "  </div>",
          '  <span class="badge ' + statusClass(snapshot.task.status) + '">' + escapeHtml(snapshot.task.status) + "</span>",
          "</div>",
          '<div class="workspace-code mono">任务 ' + escapeHtml(snapshot.task.id) + (snapshot.control?.mode ? " · 异步控制 " + escapeHtml(snapshot.control.status) : " · 同步路径") + "</div>",
          '<div class="workspace-block"><h4>编排决策</h4>'
            + orchestrationBadges
            + formatKeyValueGrid(orchestrationDecisionRows) + "</div>",
          '<div class="workspace-block"><h4>运行预算</h4>'
            + formatKeyValueGrid(orchestrationBudgetRows) + "</div>",
          '<div class="workspace-block"><h4>编排信号</h4>'
            + formatKeyValueGrid(orchestrationSignalRows) + "</div>",
          '<div class="workspace-block"><h4>记忆与召回信号</h4>'
            + formatCountBlock(
              (orchestration.memorySignals || [])
                .concat(orchestration.recallSignals || [])
                .concat(orchestration.workspaceSignals || [])
                .slice(0, 12)
            ) + "</div>",
          '<div class="workspace-block"><h4>中间件备注</h4>'
            + formatCountBlock((orchestration.middlewareMessages || []).slice(0, 8)) + "</div>",
          '<div class="workspace-block"><h4>子代理计划</h4>'
            + formatCountBlock(subagentLabels.length > 0 ? subagentLabels : ["暂无子代理编排请求"]) + "</div>",
          '<div class="workspace-block">',
          '  <h4>任务操作</h4>',
          '  <div class="action-row">',
          '    <button class="danger-button"' + (state.actionBusy || !canCancel ? " disabled" : "") + ' data-task-action="cancel"' + (!canCancel ? ' title="任务已处于终态。"' : "") + '>取消任务</button>',
          '    <button class="ok-button"' + (state.actionBusy || !canRetry ? " disabled" : "") + ' data-task-action="retry"' + (!canRetry ? ' title="任务不是终态异步任务。"' : "") + '>重试异步任务</button>',
          "  </div>",
          "</div>",
          '<dl class="workspace-stats workspace-block">',
          '  <div><dt>执行运行</dt><dd>' + escapeHtml(String(snapshot.executionRuns.length)) + "</dd></div>",
          '  <div><dt>产物</dt><dd>' + escapeHtml(String(snapshot.artifacts.length)) + "</dd></div>",
          '  <div><dt>记忆记录</dt><dd>' + escapeHtml(String(snapshot.memoryRecords.length)) + "</dd></div>",
          '  <div><dt>异常</dt><dd>' + escapeHtml(String(snapshot.anomalies.length)) + "</dd></div>",
          "</dl>",
          '<div class="workspace-block"><h4>执行运行</h4>' + (runButtons.length > 0 ? '<div class="action-row">' + runButtons.join("") + "</div>" : '<div class="empty">暂无关联执行运行。</div>') + "</div>",
          '<div class="workspace-block"><h4>任务产物</h4>' + (artifactButtons.length > 0 ? '<div class="action-row">' + artifactButtons.join("") + "</div>" : '<div class="empty">暂无任务产物。</div>') + "</div>",
          '<div class="workspace-block"><h4>关联查询</h4><div class="action-row">' + queryPivotButtons.join("") + "</div></div>",
          '<div class="workspace-block"><h4>观测异常</h4>' + formatCountBlock(anomalyLabels.length > 0 ? anomalyLabels : ["暂无异常记录"]) + "</div>"
        ].join("");
      }

      function renderRunWorkspace(detail) {
        if (!detail) {
          runWorkspace.innerHTML = '<div class="empty">' + escapeHtml(state.emptyState.run || defaultWorkspaceMessage("run")) + "</div>";
          return;
        }
        clearWorkspaceEmptyState("run");

        const artifactButtons = detail.artifacts.map((artifact) =>
          '<button class="secondary tiny" data-artifact-inspect="' + escapeHtml(artifact.id) + '">' + escapeHtml(artifact.kind) + " · " + escapeHtml(artifact.label) + "</button>"
        );
        const timelineRows = detail.timeline.map((event) => event.eventType + " · " + event.createdAt);
        const queryPivotButtons = [
          buildQueryPivotButton("运行问题", {
            scope: "issues",
            taskId: detail.task.id,
            runId: detail.run.runId,
            sessionId: detail.task.sessionId,
            workspaceId: detail.task.workspaceId,
            principalId: detail.task.principalId
          }),
          buildQueryPivotButton("任务问题", {
            scope: "issues",
            taskId: detail.task.id,
            sessionId: detail.task.sessionId,
            workspaceId: detail.task.workspaceId,
            principalId: detail.task.principalId
          })
        ];

        runWorkspace.innerHTML = [
          '<div class="workspace-header">',
          '  <div>',
          '    <h3>' + escapeHtml(detail.run.displayName) + "</h3>",
          '    <p>' + escapeHtml(detail.run.status) + " · " + escapeHtml(detail.run.targetKind) + " · 任务 " + escapeHtml(detail.task.id) + "</p>",
          formatInlineBadges([
            { label: detail.run.status, tone: statusClass(detail.run.status) },
            { label: detail.run.health, tone: statusClass(detail.run.health) },
            { label: "目标 " + detail.run.targetKind, tone: "neutral" },
            { label: "时间线 " + String(detail.timeline.length), tone: detail.timeline.length > 0 ? "ok" : "warn" }
          ]),
          "  </div>",
          '  <span class="badge ' + statusClass(detail.run.health) + '">' + escapeHtml(detail.run.health) + "</span>",
          "</div>",
          '<div class="workspace-code mono">运行 ' + escapeHtml(detail.run.runId) + " · 会话 " + escapeHtml(detail.task.sessionId) + "</div>",
          '<dl class="workspace-stats workspace-block">',
          '  <div><dt>事件来源</dt><dd>' + escapeHtml(detail.execution.eventSource) + "</dd></div>",
          '  <div><dt>产物</dt><dd>' + escapeHtml(String(detail.artifacts.length)) + "</dd></div>",
          '  <div><dt>时间线事件</dt><dd>' + escapeHtml(String(detail.timeline.length)) + "</dd></div>",
          '  <div><dt>实时事件</dt><dd>' + escapeHtml(String(detail.execution.live?.capturedEventCount ?? 0)) + "</dd></div>",
          "</dl>",
          '<div class="workspace-block"><h4>执行摘要</h4><p>' + escapeHtml(detail.run.summary || detail.execution.result?.summary || "未记录执行摘要。") + "</p></div>",
          '<div class="workspace-block"><h4>运行产物</h4>' + (artifactButtons.length > 0 ? '<div class="action-row">' + artifactButtons.join("") + "</div>" : '<div class="empty">该执行运行暂无关联产物。</div>') + "</div>",
          '<div class="workspace-block"><h4>关联查询</h4><div class="action-row">' + queryPivotButtons.join("") + "</div></div>",
          '<div class="workspace-block"><h4>时间线覆盖</h4>' + formatCountBlock(timelineRows.length > 0 ? timelineRows : ["暂无时间线事件记录"]) + "</div>"
        ].join("");
      }

      function renderArtifactWorkspace(detail) {
        if (!detail) {
          artifactWorkspace.innerHTML = '<div class="empty">' + escapeHtml(state.emptyState.artifact || defaultWorkspaceMessage("artifact")) + "</div>";
          return;
        }
        clearWorkspaceEmptyState("artifact");

        const artifact = detail.artifact;
        let preview = "该产物未存储内联内容。";
        if (typeof artifact.content === "string" && artifact.content.length > 0) {
          preview = artifact.content.length > 4000 ? artifact.content.slice(0, 4000) + "\\n\\n[已截断]" : artifact.content;
        } else if (artifact.path) {
          preview = "产物存储路径：" + artifact.path;
        } else if (artifact.uri) {
          preview = "产物存储 URI：" + artifact.uri;
        }

        const metadataSummary = artifact.metadata ? JSON.stringify(artifact.metadata, null, 2) : "暂无产物元数据。";

        artifactWorkspace.innerHTML = [
          '<div class="workspace-header">',
          '  <div>',
          '    <h3>' + escapeHtml(artifact.label) + "</h3>",
          '    <p>' + escapeHtml(artifact.kind) + " · " + escapeHtml(artifact.scope) + " · 任务 " + escapeHtml(artifact.taskId) + "</p>",
          "  </div>",
          '  <span class="badge neutral">' + escapeHtml(artifact.kind) + "</span>",
          "</div>",
          '<div class="workspace-code mono">' + escapeHtml(artifact.id) + "</div>",
          '<dl class="workspace-stats workspace-block">',
          '  <div><dt>执行运行</dt><dd>' + escapeHtml(artifact.executionRunId || "n/a") + "</dd></div>",
          '  <div><dt>大小</dt><dd>' + escapeHtml(typeof artifact.sizeBytes === "number" ? String(artifact.sizeBytes) : "n/a") + "</dd></div>",
          '  <div><dt>MIME</dt><dd>' + escapeHtml(artifact.mimeType || "n/a") + "</dd></div>",
          '  <div><dt>更新</dt><dd>' + escapeHtml(artifact.updatedAt || artifact.createdAt) + "</dd></div>",
          "</dl>",
          '<div class="workspace-block"><h4>内容预览</h4><pre class="artifact-preview">' + escapeHtml(preview) + "</pre></div>",
          '<div class="workspace-block"><h4>元数据</h4><pre class="artifact-preview">' + escapeHtml(metadataSummary) + "</pre></div>"
        ].join("");
      }

      function renderSkillSnapshotSummary(skill) {
        if (!skill) {
          return '<div class="empty">暂无关联 Skill 快照。</div>';
        }
        return [
          formatInlineBadges([
            { label: skill.enabled ? "已启用" : "已禁用", tone: skill.enabled ? "ok" : "warn" },
            ...(skill.version ? [{ label: "版本 " + skill.version, tone: "neutral" }] : []),
            ...((skill.tags || []).slice(0, 6).map((tag) => ({ label: tag, tone: "neutral" })))
          ]),
          formatKeyValueGrid([
            { label: "Skill ID", value: skill.id },
            { label: "名称", value: skill.name },
            { label: "描述", value: skill.description },
            { label: "工作区", value: skill.workspaceId || "n/a" },
            { label: "加载时间", value: skill.loadedAt || "n/a" },
            { label: "更新时间", value: skill.updatedAt || "n/a" },
            { label: "来源", value: skill.sourceUri || "n/a" }
          ])
        ].join("");
      }

      function renderLearningSkillBlocks(detail) {
        const skill = detail.skill;
        if (!skill) {
          return '<div class="workspace-block"><h4>Skill 生命周期</h4><div class="empty">该学习记录不是 Skill 提升候选。</div></div>';
        }
        const lifecycleTone = skill.lifecycle === "published" ? "ok"
          : skill.lifecycle === "rolled_back" || skill.lifecycle === "rejected" ? "danger"
            : skill.lifecycle === "approved" || skill.lifecycle === "relearning_requested" ? "warn"
              : "neutral";
        const blocks = [
          '<div class="workspace-block"><h4>Skill 生命周期</h4>',
          formatInlineBadges([
            { label: skill.lifecycle, tone: lifecycleTone },
            ...(skill.published?.enabled ? [{ label: "已发布并启用", tone: "ok" }] : []),
            ...(skill.published && !skill.published.enabled ? [{ label: "已发布但禁用", tone: "warn" }] : [])
          ]),
          formatKeyValueGrid([
            { label: "已发布 Skill", value: skill.publishedSkillId || "n/a" },
            { label: "已发布版本", value: skill.publishedSkillVersion || "n/a" },
            { label: "已回滚 Skill", value: skill.rolledBackSkillId || "n/a" },
            { label: "重新学习记录", value: skill.rollbackRelearningRecordId || "n/a" },
            { label: "来源学习记录", value: (skill.sourceLearningRecordIds || []).join(", ") || "n/a" },
            { label: "阻塞项", value: (skill.blockers || []).join(", ") || "无" },
            { label: "原因", value: skill.reason || "n/a" }
          ]),
          "</div>"
        ];
        if (skill.proposed) {
          blocks.push('<div class="workspace-block"><h4>拟议 Skill</h4>' + renderSkillSnapshotSummary(skill.proposed) + "</div>");
        }
        if (skill.published) {
          blocks.push('<div class="workspace-block"><h4>已发布 Skill</h4>' + renderSkillSnapshotSummary(skill.published) + "</div>");
        }
        return blocks.join("");
      }

      function renderLearningWorkspace(detail) {
        if (!detail) {
          learningWorkspace.innerHTML = '<div class="empty">' + escapeHtml(state.emptyState.learning || defaultWorkspaceMessage("learning")) + "</div>";
          return;
        }
        clearWorkspaceEmptyState("learning");

        const learning = detail.learning;
        const artifactButtons = (detail.related?.artifacts || []).map((artifact) =>
          '<button class="secondary tiny" data-artifact-inspect="' + escapeHtml(artifact.id) + '">产物 ' + escapeHtml(artifact.id) + "</button>"
        );
        const linkButtons = [
          detail.related?.task
            ? '<button class="secondary tiny" data-task-inspect="' + escapeHtml(detail.related.task.id) + '">查看任务</button>'
            : "",
          detail.related?.session
            ? '<button class="secondary tiny" data-query-pivot-scope="tasks" data-query-session-id="' + escapeHtml(detail.related.session.id) + '">会话任务</button>'
            : "",
          detail.related?.workspace
            ? '<button class="secondary tiny" data-query-pivot-scope="tasks" data-query-workspace-id="' + escapeHtml(detail.related.workspace.id) + '">工作区任务</button>'
            : ""
        ].filter(Boolean);
        const raw = detail.raw ? JSON.stringify(detail.raw, null, 2) : "暂无原始学习 payload。";
        const workflowRows = (detail.workflowEvents || []).map((event) =>
          event.createdAt + " · " + event.eventType + " · " + event.toStatus + (event.note ? " · " + event.note : "")
        );
        const governanceRows = [
          { label: "策略", value: detail.governance?.policyMode || "observe" },
          { label: "优先级", value: detail.governance?.priority || "low" },
          { label: "可批量处理", value: String(Boolean(detail.governance?.batchEligible)) },
          { label: "待处理过期", value: String(Boolean(detail.governance?.stalePending)) },
          { label: "需要重新学习", value: String(Boolean(detail.governance?.requiresRelearning)) },
          { label: "原因", value: (detail.governance?.reasons || []).join(" · ") || "无" }
        ];
        const automationRows = [
          { label: "提醒次数", value: String(detail.automation?.nudgeCount || 0) },
          { label: "有效使用", value: String(detail.automation?.effectiveness?.usedCount || 0) },
          { label: "有用反馈", value: String(detail.automation?.effectiveness?.helpfulCount || 0) },
          { label: "需复审反馈", value: String(detail.automation?.effectiveness?.harmfulCount || 0) },
          { label: "最近提醒", value: detail.automation?.lastNudgedAt || "n/a" },
          { label: "最近评估", value: detail.automation?.effectiveness?.lastEvaluatedAt || "n/a" },
          { label: "重新学习记录", value: detail.automation?.relearningRecordId || "n/a" }
        ];
        const versionRows = [
          { label: "依据", value: detail.versionComparison?.basis || "n/a" },
          { label: "上一记录", value: detail.versionComparison?.previousRecordId || "n/a" },
          { label: "是否变更", value: String(Boolean(detail.versionComparison?.changed)) },
          { label: "摘要", value: detail.versionComparison?.summary || "暂无版本对比。" },
          { label: "新增标签", value: (detail.versionComparison?.addedTags || []).join(", ") || "无" },
          { label: "移除标签", value: (detail.versionComparison?.removedTags || []).join(", ") || "无" },
          { label: "变更字段", value: (detail.versionComparison?.changedFields || []).join(", ") || "无" }
        ];
        const impactRows = [
          { label: "范围", value: detail.impact?.scope || "task" },
          { label: "说明", value: detail.impact?.explanation || "暂无影响说明。" },
          { label: "产物", value: String(detail.impact?.artifactCount || 0) },
          { label: "记忆引用", value: String(detail.impact?.memoryRecordCount || 0) },
          { label: "执行引用", value: String(detail.impact?.executionRunCount || 0) },
          { label: "关联学习", value: String(detail.impact?.relatedRecordCount || 0) },
          { label: "已发布 Skill", value: detail.impact?.publishedSkillId || "n/a" }
        ];
        const actionButtons = [];
        for (const action of detail.availableActions || []) {
          const disabled = state.actionBusy ? " disabled" : "";
          if (action === "mark_helpful") {
            actionButtons.push('<button class="ok-button tiny" data-learning-action="mark_helpful" data-learning-id="' + escapeHtml(learning.id) + '"' + disabled + '>标记有用</button>');
          } else if (action === "mark_needs_review") {
            actionButtons.push('<button class="warn-button tiny" data-learning-action="mark_needs_review" data-learning-id="' + escapeHtml(learning.id) + '"' + disabled + '>需要复审</button>');
          } else if (action === "approve") {
            actionButtons.push('<button class="secondary tiny" data-learning-action="approve" data-learning-id="' + escapeHtml(learning.id) + '"' + disabled + '>批准</button>');
          } else if (action === "reject") {
            actionButtons.push('<button class="danger-button tiny" data-learning-action="reject" data-learning-id="' + escapeHtml(learning.id) + '"' + disabled + '>拒绝</button>');
          } else if (action === "apply") {
            actionButtons.push('<button class="secondary tiny" data-learning-action="apply" data-learning-id="' + escapeHtml(learning.id) + '"' + disabled + '>提升 Skill</button>');
          } else if (action === "archive") {
            actionButtons.push('<button class="danger-button tiny" data-learning-action="archive" data-learning-id="' + escapeHtml(learning.id) + '"' + disabled + '>回滚 Skill</button>');
          }
        }

        learningWorkspace.innerHTML = [
          '<div class="workspace-header">',
          '  <div>',
          '    <h3>' + escapeHtml(learning.title) + "</h3>",
          '    <p>' + escapeHtml(learning.kind) + " · " + escapeHtml(learning.status) + (learning.summary ? " · " + escapeHtml(learning.summary) : "") + "</p>",
          formatInlineBadges([
            { label: learning.kind, tone: "neutral" },
            { label: learning.status, tone: statusClass(learning.status) },
            { label: "审批 " + learning.approvalStatus, tone: statusClass(learning.approvalStatus) },
            ...(detail.skill?.lifecycle ? [{ label: "Skill " + detail.skill.lifecycle, tone: statusClass(detail.skill.lifecycle) }] : [])
          ]),
          "  </div>",
          '  <span class="badge ' + statusClass(learning.approvalStatus) + '">' + escapeHtml(learning.approvalStatus) + "</span>",
          "</div>",
          '<div class="workspace-code mono">学习记录 ' + escapeHtml(learning.id) + "</div>",
          '<dl class="workspace-stats workspace-block">',
          '  <div><dt>工作区</dt><dd>' + escapeHtml(learning.workspaceId || "n/a") + "</dd></div>",
          '  <div><dt>任务</dt><dd>' + escapeHtml(learning.taskId || "n/a") + "</dd></div>",
          '  <div><dt>来源</dt><dd>' + escapeHtml(learning.source || "n/a") + "</dd></div>",
          '  <div><dt>产物</dt><dd>' + escapeHtml(String(learning.artifactIds.length)) + "</dd></div>",
          "</dl>",
          '<div class="workspace-block"><h4>操作</h4>' + (actionButtons.length > 0 ? '<div class="action-row">' + actionButtons.join("") + '</div>' : '<div class="empty">该学习记录暂无可用操作。</div>') + "</div>",
          renderLearningSkillBlocks(detail),
          '<div class="workspace-block"><h4>治理</h4>' + formatKeyValueGrid(governanceRows) + "</div>",
          '<div class="workspace-block"><h4>影响</h4>' + formatKeyValueGrid(impactRows) + "</div>",
          '<div class="workspace-block"><h4>版本对比</h4>' + formatKeyValueGrid(versionRows) + "</div>",
          '<div class="workspace-block"><h4>自动化</h4>' + formatKeyValueGrid(automationRows) + "</div>",
          '<div class="workspace-block"><h4>工作流事件</h4>' + formatCountBlock(workflowRows.length > 0 ? workflowRows : ["暂无工作流事件记录"]) + "</div>",
          '<div class="workspace-block"><h4>关联入口</h4>' + (linkButtons.length > 0 ? '<div class="action-row">' + linkButtons.join("") + "</div>" : '<div class="empty">该记录暂无任务、会话或工作区下钻入口。</div>') + "</div>",
          '<div class="workspace-block"><h4>关联产物</h4>' + (artifactButtons.length > 0 ? '<div class="action-row">' + artifactButtons.join("") + "</div>" : '<div class="empty">该记录暂无关联产物。</div>') + "</div>",
          '<div class="workspace-block"><details class="raw-details"><summary>原始 Payload</summary><pre class="artifact-preview">' + escapeHtml(raw) + "</pre></details></div>"
        ].join("");
      }

      async function loadIssueDetail(issueId, options = {}) {
        state.selectedIssueId = issueId;
        const version = nextRequestVersion("issue");
        const detail = await requestJson("/api/admin/issues/" + encodeURIComponent(issueId));
        if (!isCurrentRequestVersion("issue", version) || state.selectedIssueId !== issueId) {
          return;
        }
        state.issueDetail = detail;
        renderIssueWorkspace(detail);
        if (!options.skipTaskSync) {
          state.selectedTaskId = detail.task.id;
          await loadTaskDetail(detail.task.id, { silent: true });
        }
      }

      async function loadTaskDetail(taskId, options = {}) {
        state.selectedTaskId = taskId;
        const version = nextRequestVersion("task");
        const snapshot = await requestJson("/api/tasks/" + encodeURIComponent(taskId) + "/debug");
        if (!isCurrentRequestVersion("task", version) || state.selectedTaskId !== taskId) {
          return;
        }
        state.taskDetail = snapshot;
        renderTaskWorkspace(snapshot);
        if (!options.silent) {
          showNotice("已将任务 " + taskId + " 加载到修复工作台。", "ok");
        }
      }

      async function loadRunDetail(runId, options = {}) {
        state.selectedRunId = runId;
        const version = nextRequestVersion("run");
        const detail = await requestJson("/api/execution-runs/" + encodeURIComponent(runId));
        if (!isCurrentRequestVersion("run", version) || state.selectedRunId !== runId) {
          return;
        }
        state.runDetail = detail;
        renderRunWorkspace(detail);
        if (!options.skipTaskSync) {
          state.selectedTaskId = detail.task.id;
          await loadTaskDetail(detail.task.id, { silent: true });
        }
        if (!options.silent) {
          showNotice("已将执行运行 " + runId + " 加载到检查工作区。", "ok");
        }
      }

      async function loadArtifactDetail(artifactId, options = {}) {
        state.selectedArtifactId = artifactId;
        const version = nextRequestVersion("artifact");
        const detail = await requestJson("/api/v1/artifacts/" + encodeURIComponent(artifactId));
        if (!isCurrentRequestVersion("artifact", version) || state.selectedArtifactId !== artifactId) {
          return;
        }
        state.artifactDetail = detail;
        renderArtifactWorkspace(detail);
        if (!options.silent) {
          showNotice("已将产物 " + artifactId + " 加载到产物工作区。", "ok");
        }
      }

      async function loadLearningDetail(learningId, options = {}) {
        state.selectedLearningId = learningId;
        const version = nextRequestVersion("learning");
        const detail = await requestJson("/api/admin/learning/" + encodeURIComponent(learningId));
        if (!isCurrentRequestVersion("learning", version) || state.selectedLearningId !== learningId) {
          return;
        }
        state.learningDetail = detail;
        renderLearningWorkspace(detail);
        if (!options.silent) {
          showNotice("已将学习记录 " + learningId + " 加载到检查工作区。", "ok");
        }
      }

      async function transitionLearning(learningId, action) {
        if (state.actionBusy) {
          return;
        }
        const input = collectLearningTransitionInput(action, learningId);
        if (input === null) {
          showNotice("学习操作已取消。", "warn");
          return;
        }

        state.actionBusy = true;
        renderLearningWorkspace(state.learningDetail);
        updateLearningBatchControls();

        try {
          const detail = await requestJson("/api/admin/learning/" + encodeURIComponent(learningId) + "/transition", {
            method: "POST",
            headers: {
              "content-type": "application/json"
            },
            body: JSON.stringify({
              action,
              ...(input.note ? { note: input.note } : {})
            })
          });
          if (state.selectedLearningId === learningId) {
            state.learningDetail = detail;
            renderLearningWorkspace(detail);
          }
          await refreshConsole({ preserveSelection: true, suppressNotice: true });
          showNotice("学习操作 " + learningActionLabel(action) + " 已完成：" + learningId + "。", "ok");
        } finally {
          state.actionBusy = false;
          renderLearningWorkspace(state.learningDetail);
          updateLearningBatchControls();
        }
      }

      function toggleLearningSelection(learningId, checked) {
        const current = new Set(state.selectedLearningIds);
        if (checked) {
          current.add(learningId);
        } else {
          current.delete(learningId);
        }
        state.selectedLearningIds = Array.from(current);
        updateLearningBatchControls();
      }

      async function batchTransitionLearning(action) {
        if (state.actionBusy) {
          return;
        }
        if (!state.selectedLearningIds.length) {
          showNotice("请先选择至少一条学习记录再执行批量操作。", "warn");
          return;
        }
        const eligibleIds = eligibleSelectedLearningIds(action);
        const skippedCount = state.selectedLearningIds.length - eligibleIds.length;
        if (eligibleIds.length === 0) {
          showNotice("已选择的学习记录都不符合“" + learningActionLabel(action) + "”条件。", "warn");
          return;
        }
        const input = collectLearningTransitionInput(
          action,
          eligibleIds.length + " 条已选择学习记录"
        );
        if (input === null) {
          showNotice("批量学习操作已取消。", "warn");
          return;
        }

        state.actionBusy = true;
        renderLearningWorkspace(state.learningDetail);
        updateLearningBatchControls();

        try {
          const result = await requestJson("/api/admin/learning/batch-transition", {
            method: "POST",
            headers: {
              "content-type": "application/json"
            },
            body: JSON.stringify({
              ids: eligibleIds,
              action,
              ...(input.note ? { note: input.note } : {})
            })
          });
          await refreshConsole({ preserveSelection: true, suppressNotice: true });
          const failedDetails = (result.results || [])
            .filter((entry) => entry.status !== "applied")
            .map((entry) => entry.id + " " + entry.status + (entry.detail ? ": " + entry.detail : ""))
            .join(" · ");
          showNotice(
            "批量学习操作“" + learningActionLabel(action) + "”已完成：成功 " + result.succeededCount + "，失败 " + result.failedCount
              + (skippedCount > 0 ? "，本地跳过 " + skippedCount : "")
              + (failedDetails ? ". " + failedDetails : "."),
            result.failedCount > 0 || skippedCount > 0 ? "warn" : "ok"
          );
        } finally {
          state.actionBusy = false;
          renderLearningWorkspace(state.learningDetail);
          updateLearningBatchControls();
        }
      }
`;
