export type GatewayAdminPageTemplateOptions = {
  styles: string;
  script: string;
};

export function renderGatewayAdminPageTemplate(options: GatewayAdminPageTemplateOptions): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Engram 控制台</title>
    <style>
${options.styles}
    </style>
  </head>
  <body>
    <div class="admin-layout">
      <aside class="sidebar">
        <a class="brand-lockup" href="/admin" aria-label="Engram 控制台首页">
          <span class="brand-logo" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M5 16 10 6l17-4-1 6-14 4Z" fill="#d6b06a" />
              <path d="M5 16h7l15-1-1 5-14 1Z" fill="#66768a" />
              <path d="M5 16l5 10 17 4-1-6-14-4Z" fill="#111827" />
              <path d="M5 6v20" stroke="#111827" stroke-width="1.7" stroke-linecap="round" />
            </svg>
          </span>
          <span class="brand-wordmark">
            <span>ENGRAM</span>
            <small>本地控制台</small>
          </span>
        </a>
        <nav class="sidebar-nav" aria-label="控制台导航">
          <a class="active" href="#overview"><span>总</span>控制台</a>
          <a href="#queries"><span>查</span>查询</a>
          <a href="#workspaces"><span>工</span>工作台</a>
          <a href="#operations"><span>审</span>审计</a>
          <a href="#learning-workspace"><span>学</span>学习</a>
        </nav>
        <p class="sidebar-note">本地应用端控制台，不要求用户训练模型，也不要求本机 GPU。</p>
      </aside>

      <main class="admin-main">
        <header class="topbar">
          <div>
            <h1>控制台</h1>
            <p>今日运行、任务队列、学习记录与安装状态分区管理。</p>
          </div>
          <div class="top-actions">
            <button class="secondary" id="toggle-live-button">暂停实时</button>
            <button class="primary" id="refresh-button">刷新</button>
          </div>
        </header>

        <div class="shell">
      <section class="masthead">
        <div>
          <div class="brand-kicker">网关控制平面</div>
          <h1>本地代理平台运营控制台</h1>
          <p class="subcopy">
            这个界面只服务应用端运营：查看任务队列、执行健康、问题审计、学习记录和安装状态。
            所有读写仍走现有 Gateway API 和权限检查。
          </p>
          <div class="status-strip">
            <span class="pill"><strong>启动</strong><span id="boot-state">等待首次刷新</span></span>
            <span class="pill"><strong>刷新</strong><span id="refresh-state">手动</span></span>
            <span class="pill"><strong>鉴权</strong><span id="auth-state">加载中</span></span>
          </div>
        </div>
        <div class="connect-panel">
          <div>
            <h2>本机连接</h2>
            <p class="runtime-note" id="auth-note"></p>
          </div>
          <div class="connect-grid">
            <label>
              网关地址
              <input id="base-url" value="" placeholder="http://127.0.0.1:3030" />
            </label>
            <label>
              鉴权请求头
              <input id="header-name" value="" />
            </label>
            <label>
              API 密钥
              <input id="api-key" type="password" autocomplete="off" placeholder="未启用鉴权时可留空" />
            </label>
          </div>
          <p class="runtime-note">
            这里不会绕过鉴权或权限检查；它只是现有管理 API 上的一层产品化操作界面。
          </p>
        </div>
      </section>

      <div class="board" id="overview">
        <section class="metrics">
          <article class="metric">
            <div>
              <div class="metric-label">任务池</div>
              <div class="metric-value" id="metric-tasks">-</div>
            </div>
            <div class="metric-meta" id="metric-tasks-meta">任务数量、活跃负载和队列压力。</div>
          </article>
          <article class="metric">
            <div>
              <div class="metric-label">执行健康</div>
              <div class="metric-value" id="metric-execution">-</div>
            </div>
            <div class="metric-meta" id="metric-execution-meta">实时追踪运行和停滞窗口。</div>
          </article>
          <article class="metric">
            <div>
              <div class="metric-label">问题审计</div>
              <div class="metric-value" id="metric-issues">-</div>
            </div>
            <div class="metric-meta" id="metric-issues-meta">当前问题数量和修复覆盖状态。</div>
          </article>
          <article class="metric">
            <div>
              <div class="metric-label">运行状态</div>
              <div class="metric-value" id="metric-memory">-</div>
            </div>
            <div class="metric-meta" id="metric-memory-meta">默认部署路径和执行隔离状态。</div>
          </article>
          <article class="metric">
            <div>
              <div class="metric-label">学习记录</div>
              <div class="metric-value" id="metric-learning">-</div>
            </div>
            <div class="metric-meta" id="metric-learning-meta">存储可用性、待审批记录和可见学习量。</div>
          </article>
        </section>

        <section class="grid">
          <section class="panel">
            <div class="panel-header">
              <div>
                <h2>控制平面总览</h2>
                <p>集中查看队列归属、执行遥测、问题审计和鉴权状态。</p>
              </div>
              <div class="status-badges" id="overview-badges"></div>
            </div>
            <div class="panel-grid">
              <section class="subpanel">
                <h3>任务控制</h3>
                <dl>
                  <div><dt>排队</dt><dd id="control-queued">-</dd></div>
                  <div><dt>运行中</dt><dd id="control-running">-</dd></div>
                  <div><dt>已恢复</dt><dd id="control-recovered">-</dd></div>
                  <div><dt>并发</dt><dd id="control-concurrency">-</dd></div>
                </dl>
              </section>
              <section class="subpanel">
                <h3>执行</h3>
                <dl>
                  <div><dt>总运行数</dt><dd id="execution-total">-</dd></div>
                  <div><dt>活跃</dt><dd id="execution-active">-</dd></div>
                  <div><dt>停滞活跃</dt><dd id="execution-stale">-</dd></div>
                  <div><dt>实时追踪</dt><dd id="execution-live">-</dd></div>
                </dl>
              </section>
              <section class="subpanel">
                <h3>问题审计</h3>
                <dl>
                  <div><dt>当前检测</dt><dd id="audit-current">-</dd></div>
                  <div><dt>运行次数</dt><dd id="audit-runs">-</dd></div>
                  <div><dt>冷历史</dt><dd id="audit-cold">-</dd></div>
                  <div><dt>修复覆盖</dt><dd id="audit-coverage">-</dd></div>
                </dl>
              </section>
              <section class="subpanel">
                <h3>运行环境</h3>
                <dl>
                  <div><dt>部署</dt><dd id="runtime-deploy">-</dd></div>
                  <div><dt>拓扑</dt><dd id="runtime-topology">-</dd></div>
                  <div><dt>沙箱</dt><dd id="runtime-sandbox">-</dd></div>
                  <div><dt>隔离</dt><dd id="runtime-isolation">-</dd></div>
                </dl>
              </section>
              <section class="subpanel">
                <h3>记忆</h3>
                <dl>
                  <div><dt>后端</dt><dd id="memory-backend">-</dd></div>
                  <div><dt>状态</dt><dd id="memory-status">-</dd></div>
                  <div><dt>读取降级</dt><dd id="memory-read">-</dd></div>
                  <div><dt>写入/同步</dt><dd id="memory-write-sync">-</dd></div>
                </dl>
              </section>
              <section class="subpanel">
                <h3>学习</h3>
                <dl>
                  <div><dt>可用性</dt><dd id="learning-status">-</dd></div>
                  <div><dt>待审批</dt><dd id="learning-pending">-</dd></div>
                  <div><dt>已批准</dt><dd id="learning-approved">-</dd></div>
                  <div><dt>关联任务</dt><dd id="learning-linked">-</dd></div>
                </dl>
              </section>
              <section class="subpanel">
                <h3>编排</h3>
                <dl>
                  <div><dt>计划后执行</dt><dd id="orchestration-plan-execute">-</dd></div>
                  <div><dt>仅规划</dt><dd id="orchestration-planner-only">-</dd></div>
                  <div><dt>使用记忆</dt><dd id="orchestration-memory-aware">-</dd></div>
                  <div><dt>子代理任务</dt><dd id="orchestration-subagent-tasks">-</dd></div>
                </dl>
              </section>
              <section class="subpanel">
                <h3>运维</h3>
                <dl>
                  <div><dt>就绪</dt><dd id="ops-ready">-</dd></div>
                  <div><dt>版本</dt><dd id="ops-release">-</dd></div>
                  <div><dt>状态</dt><dd id="ops-state">-</dd></div>
                  <div><dt>已恢复</dt><dd id="ops-recovery">-</dd></div>
                </dl>
              </section>
            </div>
            <div class="footer-note mono" id="last-error">未记录记忆故障。</div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <div>
                <h2>操作上下文</h2>
                <p>当前操作身份，以及 Gateway API 暴露的最新下钻入口。</p>
              </div>
            </div>
            <div class="panel-grid">
              <section class="subpanel">
                <h3>身份</h3>
                <div id="principal-block" class="empty">尚未加载认证身份。</div>
              </section>
              <section class="subpanel">
                <h3>下钻入口</h3>
                <div id="link-block" class="empty">刷新控制台后加载问题审计链接。</div>
              </section>
            </div>
          </section>
        </section>

        <section class="lists">
          <section class="list-card">
            <h2>最近任务</h2>
            <ul id="recent-tasks"></ul>
          </section>
          <section class="list-card">
            <h2>最近问题</h2>
            <ul id="recent-issues"></ul>
          </section>
          <section class="list-card">
            <h2>最近运行</h2>
            <ul id="recent-runs"></ul>
          </section>
          <section class="list-card">
            <h2>最近学习记录</h2>
            <div class="list-toolbar">
              <div class="selection-summary" id="learning-selection-summary">未选择学习记录。</div>
              <div class="action-row">
                <button class="secondary tiny" type="button" data-learning-batch-action="approve">批量批准</button>
                <button class="danger-button tiny" type="button" data-learning-batch-action="reject">批量拒绝</button>
                <button class="secondary tiny" type="button" data-learning-batch-action="apply">批量提升</button>
                <button class="danger-button tiny" type="button" data-learning-batch-action="archive">批量回滚</button>
              </div>
            </div>
            <ul id="recent-learnings"></ul>
          </section>
        </section>

        <section class="query-grid" id="queries">
          <section class="panel">
            <div class="panel-header">
              <div>
                <h2>范围查询</h2>
                <p>在问题、任务和运行记录之间切换查询。这里直接使用现有列表 API，上方概览保持全局视角。</p>
              </div>
            </div>
            <form class="query-form" id="operator-query-form">
              <div class="scope-switcher">
                <button type="button" class="primary tiny" data-query-scope-switch="issues">问题</button>
                <button type="button" class="secondary tiny" data-query-scope-switch="tasks">任务</button>
                <button type="button" class="secondary tiny" data-query-scope-switch="runs">运行</button>
              </div>
              <div class="query-field-grid">
                <label>
                  操作人 ID
                  <input id="query-principal-id" placeholder="可选操作人过滤" />
                </label>
                <label>
                  数量
                  <input id="query-limit" type="number" min="1" step="1" value="10" />
                </label>
              </div>

              <div class="query-field-grid" data-query-scope-group="issues">
                <label>
                  任务 ID
                  <input id="query-issue-task-id" placeholder="按任务过滤问题" />
                </label>
                <label>
                  运行 ID
                  <input id="query-issue-run-id" placeholder="按运行过滤问题" />
                </label>
                <label>
                  问题代码
                  <input id="query-issue-code" placeholder="execution_run_active_stale" />
                </label>
                <label>
                  问题范围
                  <select id="query-issue-scope">
                    <option value="">全部范围</option>
                    <option value="task">任务</option>
                    <option value="execution_run">执行运行</option>
                  </select>
                </label>
                <label>
                  严重级别
                  <select id="query-issue-severity">
                    <option value="">全部级别</option>
                    <option value="error">错误</option>
                    <option value="warning">警告</option>
                  </select>
                </label>
                <label>
                  处理状态
                  <select id="query-issue-status">
                    <option value="">全部状态</option>
                    <option value="open">未处理</option>
                    <option value="acknowledged">已确认</option>
                    <option value="resolved">已解决</option>
                  </select>
                </label>
                <label>
                  当前检测到
                  <select id="query-issue-currently-detected">
                    <option value="">全部</option>
                    <option value="true">是</option>
                    <option value="false">否</option>
                  </select>
                </label>
                <label>
                  已修复
                  <select id="query-issue-repaired">
                    <option value="">全部</option>
                    <option value="true">是</option>
                    <option value="false">否</option>
                  </select>
                </label>
                <label>
                  仅活跃
                  <select id="query-issue-active-only">
                    <option value="">全部</option>
                    <option value="true">是</option>
                    <option value="false">否</option>
                  </select>
                </label>
                <label>
                  修复覆盖
                  <select id="query-issue-repair-coverage">
                    <option value="">全部覆盖</option>
                    <option value="durable">持久覆盖</option>
                    <option value="backfill_pending">等待回填</option>
                    <option value="absent">缺失</option>
                  </select>
                </label>
                <label>
                  覆盖健康
                  <select id="query-issue-repair-coverage-health">
                    <option value="">全部健康状态</option>
                    <option value="idle">空闲</option>
                    <option value="healthy">健康</option>
                    <option value="degraded">降级</option>
                    <option value="critical">严重</option>
                  </select>
                </label>
                <label>
                  覆盖来源
                  <select id="query-issue-repair-coverage-source">
                    <option value="">全部来源</option>
                    <option value="issue_observation">问题观测</option>
                    <option value="cold_history_artifact">冷历史产物</option>
                    <option value="issue_dossier">问题档案</option>
                    <option value="reconcile_ledger">Reconcile 台账</option>
                  </select>
                </label>
                <label>
                  覆盖已保留
                  <select id="query-issue-repair-coverage-preserved">
                    <option value="">全部</option>
                    <option value="true">是</option>
                    <option value="false">否</option>
                  </select>
                </label>
                <label>
                  保留策略
                  <select id="query-issue-repair-coverage-preservation-policy">
                    <option value="">全部策略</option>
                    <option value="critical_single_source_pending_repair">严重单来源待修复</option>
                    <option value="degraded_multi_source_pending_repair">降级多来源待修复</option>
                  </select>
                </label>
                <label>
                  保留触发器
                  <select id="query-issue-repair-coverage-preservation-trigger">
                    <option value="">全部触发器</option>
                    <option value="issue_audit_cycle">问题审计周期</option>
                    <option value="source_loss_guard">来源丢失保护</option>
                  </select>
                </label>
                <label>
                  兜底来源
                  <select id="query-issue-repair-coverage-preservation-fallback-source">
                    <option value="">全部兜底</option>
                    <option value="artifact_id">产物 ID</option>
                    <option value="artifact_payload">产物 Payload</option>
                    <option value="artifact_registry">产物注册表</option>
                    <option value="task_metadata_shadow">任务元数据影子</option>
                  </select>
                </label>
                <label>
                  保留来源
                  <select id="query-issue-repair-coverage-preservation-source">
                    <option value="">全部来源</option>
                    <option value="issue_observation">问题观测</option>
                    <option value="cold_history_artifact">冷历史产物</option>
                    <option value="issue_dossier">问题档案</option>
                    <option value="reconcile_ledger">Reconcile 台账</option>
                  </select>
                </label>
              </div>

              <div class="query-field-grid" data-query-scope-group="tasks" hidden>
                <label>
                  会话 ID
                  <input id="query-task-session-id" placeholder="按会话过滤任务" />
                </label>
                <label>
                  工作区 ID
                  <input id="query-task-workspace-id" placeholder="按工作区过滤任务" />
                </label>
                <label>
                  线程 ID
                  <input id="query-task-thread-id" placeholder="可选线程过滤" />
                </label>
                <label>
                  父任务 ID
                  <input id="query-task-parent-task-id" placeholder="可选父任务过滤" />
                </label>
                <label>
                  任务类型
                  <select id="query-task-type">
                    <option value="">全部类型</option>
                    <option value="conversation">对话</option>
                    <option value="analysis">分析</option>
                    <option value="coding">编码</option>
                    <option value="hybrid">混合</option>
                    <option value="memory_maintenance">记忆维护</option>
                  </select>
                </label>
                <label>
                  任务状态
                  <select id="query-task-status">
                    <option value="">全部状态</option>
                    <option value="queued">排队中</option>
                    <option value="routing">路由中</option>
                    <option value="planning">规划中</option>
                    <option value="running">运行中</option>
                    <option value="waiting_approval">等待批准</option>
                    <option value="blocked">阻塞</option>
                    <option value="completed">已完成</option>
                    <option value="failed">失败</option>
                    <option value="cancelled">已取消</option>
                  </select>
                </label>
              </div>

              <div class="query-field-grid" data-query-scope-group="runs" hidden>
                <label>
                  任务 ID
                  <input id="query-run-task-id" placeholder="按任务过滤运行" />
                </label>
                <label>
                  会话 ID
                  <input id="query-run-session-id" placeholder="按会话过滤运行" />
                </label>
                <label>
                  工作区 ID
                  <input id="query-run-workspace-id" placeholder="按工作区过滤运行" />
                </label>
                <label>
                  运行状态
                  <select id="query-run-status">
                    <option value="">全部状态</option>
                    <option value="queued">排队中</option>
                    <option value="starting">启动中</option>
                    <option value="running">运行中</option>
                    <option value="waiting_approval">等待批准</option>
                    <option value="completed">已完成</option>
                    <option value="failed">失败</option>
                    <option value="cancelled">已取消</option>
                    <option value="timed_out">已超时</option>
                  </select>
                </label>
                <label>
                  目标
                  <select id="query-run-target">
                    <option value="">全部目标</option>
                    <option value="opencode">opencode</option>
                    <option value="acp">acp</option>
                  </select>
                </label>
                <label>
                  健康状态
                  <select id="query-run-health">
                    <option value="">全部健康状态</option>
                    <option value="terminal">终态</option>
                    <option value="healthy">健康</option>
                    <option value="waiting_for_live">等待实时事件</option>
                    <option value="stale">停滞</option>
                  </select>
                </label>
                <label>
                  事件来源
                  <select id="query-run-event-source">
                    <option value="">全部来源</option>
                    <option value="result">结果</option>
                    <option value="live">实时</option>
                    <option value="none">无</option>
                  </select>
                </label>
                <label>
                  仅活跃
                  <select id="query-run-active-only">
                    <option value="">全部</option>
                    <option value="true">是</option>
                    <option value="false">否</option>
                  </select>
                </label>
              </div>

              <div class="actions">
                <button class="primary" id="query-run-button" type="submit">查询</button>
                <button class="secondary" id="query-reset-button" type="button">重置过滤</button>
              </div>
            </form>
            <div id="operator-query-status" class="empty">概览卡片、最近列表和审计历史保持全局视角。这里用于范围查询和下钻。</div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <div>
                <h2>查询结果</h2>
                <p>结果只对应当前查询。下方操作会打开问题、任务、运行和产物工作区。</p>
              </div>
            </div>
            <div class="workspace-card">
              <div id="operator-query-summary" class="query-summary empty">尚未执行范围查询。</div>
              <div id="operator-query-results" class="empty">执行查询后加载匹配的问题、任务或运行记录。</div>
            </div>
          </section>
        </section>

        <section class="workspace" id="workspaces">
          <section class="workspace-stack">
            <div class="workspace-label">操作工作台</div>
            <section class="panel">
              <div class="panel-header">
                <div>
                  <h2>问题处理</h2>
                  <p>查看单个问题详情，然后重新打开、确认、解决或触发任务级修复。</p>
                </div>
              </div>
              <div class="notice" id="action-notice"></div>
              <div class="workspace-card" id="issue-workspace">
                <div class="empty">选择最近问题后打开处理工作台。</div>
              </div>
            </section>
          </section>

          <section class="workspace-stack">
            <div class="workspace-label">任务修复</div>
            <section class="panel">
              <div class="panel-header">
                <div>
                  <h2>任务控制</h2>
                  <p>查看实时任务快照，然后通过现有 Gateway API 取消或重试。</p>
                </div>
              </div>
              <div class="workspace-card" id="task-workspace">
                <div class="empty">选择最近任务后查看当前状态和可用操作。</div>
              </div>
            </section>
          </section>
        </section>

        <section class="operations-grid" id="operations">
          <section class="panel">
            <div class="panel-header">
              <div>
                <h2>审计操作</h2>
                <p>从控制台手动运行问题审计或冷历史 reconcile。任务级操作会继承当前选中任务。</p>
              </div>
            </div>
            <div class="workspace-card" id="audit-operations-workspace">
              <div class="action-row">
                <button class="primary" data-audit-action="run-global">运行审计</button>
                <button class="secondary" data-audit-action="run-task">审计选中任务</button>
              </div>
              <div class="action-row workspace-block">
                <button class="warn-button" data-audit-action="reconcile-dry-run-global">预演 Reconcile</button>
                <button class="warn-button" data-audit-action="reconcile-dry-run-task">预演选中任务</button>
              </div>
              <div class="action-row workspace-block">
                <button class="danger-button" data-audit-action="reconcile-apply-global">应用 Reconcile</button>
                <button class="danger-button" data-audit-action="reconcile-apply-task">应用到选中任务</button>
              </div>
              <div class="workspace-block">
                <h4>当前范围</h4>
                <p id="audit-operations-scope">当前仅全局范围。选择任务后可启用任务级审计操作。</p>
              </div>
              <div class="workspace-block">
                <h4>最近操作结果</h4>
                <div id="audit-operations-result" class="empty">尚未从控制台执行手动审计操作。</div>
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <div>
                <h2>最近审计运行</h2>
                <p>现有管理 API 暴露的问题审计运行和冷历史 reconcile 记录。</p>
              </div>
            </div>
            <div class="panel-grid">
              <section class="workspace-card">
                <h3>问题审计运行</h3>
                <div id="audit-runs-list" class="empty">尚未加载审计运行历史。</div>
              </section>
              <section class="workspace-card">
                <h3>冷历史 Reconcile</h3>
                <div id="audit-reconciles-list" class="empty">尚未加载 reconcile 历史。</div>
              </section>
            </div>
          </section>
        </section>

        <section class="inspection-grid">
          <section class="panel">
            <div class="panel-header">
              <div>
                <h2>运行检查</h2>
                <p>查看单个执行运行的健康状态、事件来源、时间线覆盖和关联产物。</p>
              </div>
            </div>
            <div class="workspace-card" id="run-workspace">
              <div class="empty">选择最近运行后查看详情和关联产物。</div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <div>
                <h2>产物详情</h2>
                <p>直接在操作界面查看单个产物 payload。</p>
              </div>
            </div>
            <div class="workspace-card" id="artifact-workspace">
              <div class="empty">从执行、问题或任务工作区选择产物后在这里查看。</div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <div>
                <h2>学习记录详情</h2>
                <p>用和问题、运行、产物一致的下钻方式查看单个学习记录。</p>
              </div>
            </div>
            <div class="workspace-card" id="learning-workspace">
              <div class="empty">选择最近学习记录后查看状态、关联和原始 payload。</div>
            </div>
          </section>
        </section>
      </div>
        </div>
      </main>
    </div>

    <script>
${options.script}
    </script>
  </body>
</html>`;
}
