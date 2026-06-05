# Engram Platform 运维手册

> 适用范围：`/home/elucid/projects/web/engram-platform`
> 目标：让新人或运维在不读源码的前提下完成启动、检查、排障、升级。

安装入口先看 [INSTALLATION.md](./INSTALLATION.md)。本手册默认你已经选定安装路径并完成环境变量准备；这里主要负责启动后检查、排障和升级。

控制面边界说明见 [GATEWAY-CONTROL-PLANE.md](./GATEWAY-CONTROL-PLANE.md)。如本轮重点排查任务排队、取消、恢复、SSE 事件流或 issue audit，先读该文档再看本手册。

> `apps/gateway` 当前按 gateway control plane 运行。职责边界和 API 分组见 [GATEWAY-CONTROL-PLANE.md](./GATEWAY-CONTROL-PLANE.md)。
> 当前平台主干里，非 `Memory Graph` 的 control-plane / async lifecycle 主线已经基本收口；运维侧剩余复杂度主要集中在 `Memory Graph`、产品面，以及少量非主线运行时能力。

---

## 1. 快速启动

### 本地开发模式

在项目根目录执行：

```bash
export PATH="/home/elucid/.nvm/versions/node/v22.22.1/bin:$PATH"
cd /home/elucid/projects/web/engram-platform
pnpm install --frozen-lockfile
pnpm build
node apps/gateway/dist/diagnostic-server.js
```

这是默认运行路径。平台主服务 `gateway` 优先裸机运行；只有在你要做完整栈回归或 sidecar 联调时，才需要下面的 compose 模式。

如果只想走已有脚本，也可以：

```bash
pnpm serve:diagnostics
```

默认监听端口：

```bash
3030
```

### 容器模式

在项目根目录执行：

```bash
docker compose up --build
```

后台运行：

```bash
docker compose up -d --build
```

停止并清理当前 compose 服务：

```bash
docker compose down
```

容器模式主要用于完整栈回归：一起拉起 `gateway + hermes-runtime`，验证 sidecar 桥接、健康检查和 compose 编排；它不是平台唯一启动方式，也不是默认日常部署方式。

当前 compose 默认启动：

- `gateway`：Engram gateway control plane HTTP 入口，监听 `3030`
- `hermes-runtime`：主仓内置 Hermes Python runtime，监听 `8100`

当前 compose **不包含** `memory-graph`。如需语义记忆后端，仍需单独启动外部 Memory Graph 服务。
如需让 compose 内的 gateway 连外部 Memory Graph，需要额外提供：

- `ENGRAM_MEMORY_BACKEND=memory-graph`
- `ENGRAM_MEMORY_GRAPH_BASE_URL=http://...`
- 如有鉴权，再补对应 `ENGRAM_MEMORY_GRAPH_*` 变量

如果 `Memory Graph` 跑在宿主机而不是 compose 网络里，compose 内不要写 `127.0.0.1`，而要写 `http://host.docker.internal:8010` 这类可从容器访问宿主机的地址。当前仓库的 compose 已补 `host.docker.internal -> host-gateway`。

### 验证服务可用

健康检查：

```bash
curl -s http://127.0.0.1:3030/health
```

预期结果：

```json
{
  "requestId": "...",
  "status": "healthy",
  "service": "engram-gateway-diagnostics"
}
```

查看当前诊断快照：

```bash
curl -s http://127.0.0.1:3030/api/state
```

发布前就绪检查：

```bash
curl -i http://127.0.0.1:3030/ready
```

`/health` 只表示进程活着；`/ready` 会把 memory / hermes / auth / state 准备状态压成 `ready` 或 `degraded`。

---

## 2. 环境变量速查表

### 核心运行

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ENGRAM_GATEWAY_PLANNER_MODE` | `heuristic` | planner 模式：`heuristic` / `anthropic`；默认显式走启发式规划 |
| `ANTHROPIC_API_KEY` | — | 仅在 `ENGRAM_GATEWAY_PLANNER_MODE=anthropic` 时必填 |
| `LOG_LEVEL` | `info` | 控制结构化日志级别：`debug` / `info` / `warn` / `error` |

### 状态持久化

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ENGRAM_PLATFORM_STATE_BACKEND` | 开发环境 `memory`，生产环境 `local` | `memory` / `local` / `sqlite` |
| `ENGRAM_PLATFORM_STATE_FILE` | 自动 | `local` 后端的状态文件路径 |
| `ENGRAM_PLATFORM_STATE_RESET_ON_BOOT` | `false` | 启动时重置状态 |

### 记忆后端

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ENGRAM_MEMORY_BACKEND` | `memory` | `memory` / `memory-graph` |
| `ENGRAM_MEMORY_GRAPH_BASE_URL` | — | 启用 `memory-graph` 时必填 |
| `ENGRAM_MEMORY_GRAPH_VALIDATE_ON_BOOT` | `false` | 启动时检查 Memory Graph 健康状态 |
| `ENGRAM_MEMORY_GRAPH_BASIC_USERNAME` | `memory-graph` | Basic Auth 用户名 |
| `ENGRAM_MEMORY_GRAPH_BASIC_PASSWORD` | — | Basic Auth 密码 |
| `ENGRAM_MEMORY_GRAPH_BEARER_TOKEN` | — | Bearer token |
| `ENGRAM_MEMORY_GRAPH_BEARER_HEADER_NAME` | `authorization` | Bearer token 使用的 header 名 |
| `ENGRAM_MEMORY_GRAPH_AUTH_HEADER_NAME` | — | 自定义 header 鉴权名 |
| `ENGRAM_MEMORY_GRAPH_AUTH_HEADER_VALUE` | — | 自定义 header 鉴权值 |

### Gateway 鉴权

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ENGRAM_GATEWAY_AUTH_REQUIRED` | 开发环境默认 `false`；生产环境或配置了凭证时自动启用 | `true` 时强制 API key / principal 鉴权 |
| `ENGRAM_GATEWAY_API_KEY` | — | 单 key 鉴权 |
| `ENGRAM_GATEWAY_AUTH_PRINCIPALS_JSON` | — | 多 principal RBAC 配置 |
| `ENGRAM_GATEWAY_AUTH_HEADER_NAME` | `x-api-key` | 自定义鉴权 header 名 |

### Gateway 服务行为

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ENGRAM_GATEWAY_DEPLOYMENT_MODE` | `development` | `development` / `production`；会影响 bootstrap、鉴权与默认限流策略 |
| `ENGRAM_GATEWAY_STATE_DIR` | `.engram-platform-state` | 控制面状态目录；cron store 和部分运行态文件默认落这里 |
| `ENGRAM_GATEWAY_DIAGNOSTIC_PORT` | `3030` | HTTP 监听端口 |
| `ENGRAM_GATEWAY_DIAGNOSTIC_BOOTSTRAP` | `true` | 启动时是否注入 sample 数据 |
| `ENGRAM_GATEWAY_TASK_CONCURRENCY` | `1` | 异步任务并发度 |

### Gateway 限流

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ENGRAM_GATEWAY_RATE_LIMIT_RPM` | 开发环境默认关闭，生产默认 `600` | 控制面全局每分钟请求上限 |
| `ENGRAM_GATEWAY_USER_RATE_LIMIT_RPM` | 开发环境默认关闭，生产默认 `120` | 单 principal 每分钟请求上限 |

### Gateway Cron

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ENGRAM_GATEWAY_CRON_ENABLED` | `true` | 是否启用控制面 cron 调度 |
| `ENGRAM_GATEWAY_CRON_INTERVAL_MS` | `60000` | cron 扫描间隔 |
| `ENGRAM_GATEWAY_CRON_STORE_FILE` | `$ENGRAM_GATEWAY_STATE_DIR/cron-jobs.json` | cron 持久化文件路径 |

### Gateway Issue Audit

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ENGRAM_GATEWAY_ISSUE_AUDIT_INTERVAL_MS` | `200` | issue auditor 轮询间隔 |
| `ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_RETENTION_RUNS` | `20` | 审计 artifact 保留 run 数 |
| `ENGRAM_GATEWAY_ISSUE_AUDIT_ARTIFACT_HISTORY_RUNS` | `20` | 审计 artifact 历史窗口 |
| `ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_RETENTION_RUNS` | 跟随 artifact retention | reconcile artifact 保留 run 数 |
| `ENGRAM_GATEWAY_ISSUE_AUDIT_COLD_HISTORY_RECONCILE_HISTORY_RUNS` | 跟随 artifact history | reconcile artifact 历史窗口 |
| `ENGRAM_GATEWAY_ISSUE_AUDIT_PROVENANCE_TRAIL_ENTRIES` | `16` | repair provenance trail 保留条数 |

### 多渠道接入

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ENGRAM_HERMES_GATEWAY_URL` | `http://hermes-runtime:8100`（compose） | 设置后启用 Hermes 多渠道桥接 |
| `ENGRAM_HERMES_GATEWAY_PLATFORMS` | `telegram,discord,slack` | 允许的平台列表 |

---

## 3. 健康检查

### Gateway

请求：

```bash
curl -i http://127.0.0.1:3030/health
```

应看到：

- HTTP 状态码 `200`
- 响应头包含 `x-request-id`
- JSON 中 `status` 为 `healthy`

### 诊断快照

请求：

```bash
curl -s http://127.0.0.1:3030/api/state
```

重点观察字段：

- `tasks`
- `sessions`
- `artifacts`
- `taskControl`
- `issueAudit`

### 控制面关键检查

除了 `/health` 和 `/api/state`，运维最常看的控制面入口是：

```bash
curl -s http://127.0.0.1:3030/api/control/state
curl -s http://127.0.0.1:3030/api/admin/overview
curl -s http://127.0.0.1:3030/api/admin/issue-audit
```

重点关注：

- `processingEnabled` / `queued` / `running`
- `issueAudit.running` / `issueAudit.pendingTaskCount`
- `repairCoverage` / `coldHistory`
- `operations.readiness`
- `operations.recovery`
- `operations.release`
- `operations.logs`

### Memory Graph

如果启用外部记忆服务：

```bash
ENGRAM_MEMORY_BACKEND=memory-graph \
ENGRAM_MEMORY_GRAPH_BASE_URL=http://127.0.0.1:8010 \
ENGRAM_MEMORY_GRAPH_VALIDATE_ON_BOOT=true \
node apps/gateway/dist/diagnostic-server.js
```

不要只用 `/health` 判断这个地址能不能接平台；还要能通过 `pnpm smoke:memory-graph`。当前本机已验证可用的 compat URL 是 `http://127.0.0.1:8010`；如果你的实例在别的地址，把 `ENGRAM_MEMORY_GRAPH_BASE_URL` 替换成真实 compat URL。

如果启动日志输出 `memoryGraphHealth` 且 `ok=true`，说明健康检查已通过。

如果配置了 `ENGRAM_MEMORY_BACKEND=memory-graph`，但当前部署模式不是 `production`，且没有显式打开 `ENGRAM_MEMORY_GRAPH_VALIDATE_ON_BOOT=true`，gateway 会以 **degraded mode** 启动而不是直接中止：

- 任务主线继续运行，但 memory read/write/sync 会走 best-effort 降级
- 当前状态可通过 `GET /api/state` 或 `GET /api/admin/overview` 中的 `memory` 字段查看
- `memory.available=false` 或 `memory.status=degraded` 表示外部记忆服务当前不可用

---

## 4. 常见故障排查

| 症状 | 排查步骤 |
|---|---|
| `pnpm build` 失败 | 先看 `node -v` 是否为 22.x，再看 `pnpm -v` 是否为 10.x |
| Gateway 启动失败 | 检查端口占用：`lsof -i :3030` |
| `pnpm install` 失败 | 检查是否在项目根执行，并确认 `pnpm-lock.yaml` 存在 |
| LLM planner 未启用 | 先看 `ENGRAM_GATEWAY_PLANNER_MODE`；如设为 `anthropic`，再检查 `ANTHROPIC_API_KEY` 是否存在 |
| Memory Graph 不可达 | 检查 `ENGRAM_MEMORY_GRAPH_BASE_URL`，再 `curl http://host:port/health` |
| OpenCode 执行超时 | 检查 `ENGRAM_OPENCODE_MODEL_PROVIDER`、`ENGRAM_OPENCODE_MODEL_ID` 与 `ENGRAM_OPENCODE_HEALTHCHECK_DIRECTORY` |
| 鉴权后请求全部 401 | 检查 `ENGRAM_GATEWAY_AUTH_REQUIRED`、`ENGRAM_GATEWAY_API_KEY`、header 名是否一致 |
| 任务卡在 `running` | 查 `GET /api/tasks/:id/events` 和 `GET /api/tasks/:id/timeline` |
| 异步任务无法消费 | 查 `GET /api/control/state`，确认 `processingEnabled` 为 `true` |
| 日志太少或太多 | 调整 `LOG_LEVEL`，重启服务后重试 |
| `/health` 正常但 `/ready` 为 `503` | 先看 `GET /api/admin/overview` 里的 `operations.readiness.checks`，常见是 memory degraded、Hermes bridge 未配置或 auth 关闭 |
| 升级后状态丢失 | 先看 `engram-platform status` / `doctor` 的 `State Backend` / `State file`，再跑 `pnpm --filter @engram/app-gateway verify:persistent-state` |
| 重启后异步任务丢了 | 看 `GET /api/control/state` 的 `recentlyRecovered`，以及 `GET /api/admin/overview` 的 `operations.recovery` |

### 常用排障命令

```bash
node -v
pnpm -v
lsof -i :3030
curl -i http://127.0.0.1:3030/health
curl -s http://127.0.0.1:3030/api/control/state
curl -s http://127.0.0.1:3030/api/state
engram-platform doctor
```

---

## 5. 持久化状态管理

### 切换到本地文件后端

```bash
ENGRAM_PLATFORM_STATE_BACKEND=local \
node apps/gateway/dist/diagnostic-server.js
```

### 查看本地状态文件

```bash
ls .engram-platform-state/
```

如果你显式指定了文件路径，也可以直接查看：

```bash
ls "$ENGRAM_PLATFORM_STATE_FILE"
```

### 启动时重置状态

```bash
ENGRAM_PLATFORM_STATE_RESET_ON_BOOT=true \
node apps/gateway/dist/diagnostic-server.js
```

### 常见后端切换

```bash
# 内存后端
ENGRAM_PLATFORM_STATE_BACKEND=memory node apps/gateway/dist/diagnostic-server.js

# 本地文件后端
ENGRAM_PLATFORM_STATE_BACKEND=local node apps/gateway/dist/diagnostic-server.js

# SQLite 后端
ENGRAM_PLATFORM_STATE_BACKEND=sqlite node apps/gateway/dist/diagnostic-server.js
```

---

## 6. Hermes 多渠道激活

Hermes 仍是独立进程。默认裸机部署里它是按需 sidecar；在主仓 compose 编排里才会一起启动。

### 基本步骤

```bash
# 1. 若使用 compose，直接启动整套服务
docker compose up --build

# 2. 若手动启动主仓内置 Hermes Python runtime
cd services/gateway-hermes/runtime
pip install -e ".[messaging]"
python -m gateway.run

# 3. 配置环境变量
export ENGRAM_HERMES_GATEWAY_URL=http://127.0.0.1:8100
export ENGRAM_HERMES_GATEWAY_PLATFORMS=telegram,discord,slack

# 4. 启动 gateway
node apps/gateway/dist/diagnostic-server.js
```

### 可选启动校验

```bash
export ENGRAM_HERMES_GATEWAY_VALIDATE_ON_BOOT=true
node apps/gateway/dist/diagnostic-server.js
```

如果 Hermes 不可达，启动日志会提示 gateway bridge 健康检查失败。

## 6.1 执行沙盒边界

平台进程的部署方式，和执行层的隔离强度不是一回事。

- `gateway` 裸机运行：表示服务进程直接跑在宿主机上
- `ENGRAM_TOOL_SANDBOX_PROFILE=local`：表示工具执行仍在宿主机上，只带工作目录和超时约束
- `ENGRAM_TOOL_SANDBOX_PROFILE=docker`：表示工具执行进入容器边界
- `ENGRAM_TOOL_SANDBOX_PROFILE=ssh`：表示工具执行进入远端主机边界

默认配置使用 `local`，因为它最轻，适合本地开发和多数低风险任务；但它不是强隔离。如果你的风控要求更高，应该切执行 backend，而不是强迫整个平台都进 Docker。

---

## 7. 升级流程

### Standalone 安装模式

如果你是通过 `bash scripts/install.sh` 装到 `~/.engram-platform/app/releases/...` 的 standalone 形态，优先用 CLI：

```bash
engram-platform doctor
engram-platform releases
engram-platform upgrade --source /path/to/engram-platform
# 或
engram-platform upgrade --git-url https://example.com/repo.git --branch main
engram-platform rollback
```

说明：

- `doctor` 会检查 config、gateway build、release 历史、compose 文件以及 Hermes 默认安装路径
- `upgrade` 会保留旧 release，并把 `current` 切到新 release
- `rollback` 默认回到上一版 release，也可显式指定 release id
- 如已安装 Hermes，upgrade / rollback 会同步刷新 `~/.engram-platform/hermes/venv` 对当前 release 的 runtime 绑定
- `engram-platform uninstall --purge` 才会删除 config/state/logs/hooks/skills/opencode；默认 uninstall 只移除可执行入口、app release 和 Hermes runtime

### 本地进程模式

```bash
# 1. 停止当前进程
pkill -f 'apps/gateway/dist/diagnostic-server.js'

# 2. 拉取最新代码
git pull

# 3. 安装与重建
pnpm install --frozen-lockfile
pnpm build
pnpm verify:mainline

# 4. 重启服务
node apps/gateway/dist/diagnostic-server.js
```

### 容器模式

```bash
# 1. 停止容器
docker compose down

# 2. 拉取最新代码
git pull

# 3. 重建并验证
pnpm install --frozen-lockfile
pnpm build
pnpm verify:mainline

# 4. 重启容器
docker compose up -d --build
```

### 升级后最小验收

```bash
curl -i http://127.0.0.1:3030/health
curl -i http://127.0.0.1:3030/ready
curl -s http://127.0.0.1:3030/api/state
curl -s http://127.0.0.1:3030/api/control/state
curl -s http://127.0.0.1:3030/api/admin/overview
```

重点确认：

- `/ready` 返回 `200`；如果不是，就根据 `operations.readiness.checks` 看具体告警项
- `operations.release` 仍指向预期 install mode / release / state backend
- `operations.recovery.recoveredTaskCount` 没有异常飙升
- `operations.logs.tail` 没有持续报错

---

## 8. 运行前检查清单

上线或重启前，至少确认以下项目：

- `pnpm build` 通过
- `pnpm verify:mainline` 通过
- `pnpm verify:gateway-api` 通过
- `pnpm verify:diagnostic-api` 通过
- `pnpm verify:persistent-state` 通过
- `pnpm --filter @engram/app-gateway verify:admin-page-dom` 通过
- `/health` 返回 200
- 如启用鉴权，手动验证一个带 key 的请求
- 如启用 Memory Graph，确认启动时没有健康检查报错
- 如启用 Hermes，确认 bridge 可达

---

## 9. 文件位置速查

| 路径 | 用途 |
|---|---|
| `apps/gateway/dist/diagnostic-server.js` | 当前实际 gateway control plane HTTP 入口 |
| `docs/GATEWAY-CONTROL-PLANE.md` | gateway control plane 职责、边界与 API 分组 |
| `docker-compose.yml` | 本地容器编排 |
| `Dockerfile` | 镜像构建定义 |
| `docs/ARCHITECTURE.md` | 架构总览 |
| `docs/DEVELOPMENT.md` | 开发与环境变量细节 |
| `docs/ROADMAP.md` | 后续阶段任务 |
| `services/gateway-hermes/runtime/` | Hermes Python runtime（已内置） |
| `services/gateway-hermes/Dockerfile.runtime` | Hermes runtime 容器镜像定义 |
| `/home/elucid/projects/web/Memory_graph/` | Memory Graph Python 服务 |

---

## 10. Memory Graph 生产部署

Memory Graph 是独立的 Python 服务（FastAPI + GraphRAG），提供语义记忆存储和检索。

### Schema 状态

所有 12 个 Engram 字段均已在服务端 schema 中定义（`src/api/schemas/memory.py`）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `scope` | `str` | 记忆作用域 |
| `visibility` | `str` | 可见性（private/workspace/public）|
| `owner` | `str` | 所有者 ID |
| `session_id` | `str` | 会话 ID |
| `thread_id` | `str` | 线程 ID |
| `task_id` | `str` | 任务 ID |
| `artifact_id` | `str` | Artifact ID |
| `summary` | `str` | 摘要 |
| `confidence` | `float` | 置信度（0.0–1.0）|
| `freshness` | `float` | 新鲜度（0.0–1.0）|
| `pinned` | `bool` | 是否固定 |
| `expires_at` | `datetime` | 过期时间 |

**无需 schema 迁移** — 字段已在服务端就绪。

### 本地启动

```bash
# 1. 进入服务目录
cd /home/elucid/projects/web/Memory_graph

# 2. 安装依赖（首次）
pip install -r requirements.txt

# 3. 复制并编辑配置（首次）
cp config/settings.example.yaml config/settings.yaml
# 编辑 config/settings.yaml，填入 OpenAI/Anthropic API key 用于 GraphRAG

# 4. 启动服务（仓内默认 Web/API 常见为 8000；平台接入请以 compat URL 为准）
python -m uvicorn src.api.main:app --host 127.0.0.1 --port 8000
```

服务启动后：
- 健康检查：`curl http://127.0.0.1:8000/health`
- API 文档：`http://127.0.0.1:8000/docs`

如果你的平台接入不是走当前本机已验证的 `8010 compat URL`，把下面所有 `ENGRAM_MEMORY_GRAPH_BASE_URL` 替换成你自己的真实 compat 地址。

### 连接到 Gateway

在启动 gateway 时设置：

```bash
export ENGRAM_MEMORY_BACKEND=memory-graph
export ENGRAM_MEMORY_GRAPH_BASE_URL=http://127.0.0.1:8010
node apps/gateway/dist/diagnostic-server.js
```

### 连接验证

```bash
ENGRAM_MEMORY_BACKEND=memory-graph \
ENGRAM_MEMORY_GRAPH_BASE_URL=http://127.0.0.1:8010 \
pnpm smoke:memory-graph
```

启动后也建议检查：

```bash
curl -s http://127.0.0.1:3030/api/state | jq '.memory'
curl -s http://127.0.0.1:3030/api/admin/overview | jq '.memory'
```

---

## 11. OpenCode 真实执行配置

OpenCode 是 coding 任务的执行运行时。当前固定使用内嵌 local 模式，在进程内运行 LLM 并操作文件系统。

### Local 模式配置

```bash
export ENGRAM_OPENCODE_MODEL_PROVIDER=anthropic
export ENGRAM_OPENCODE_MODEL_ID=claude-sonnet-4-6

export ENGRAM_OPENCODE_HEALTHCHECK_DIRECTORY=/path/to/your/project

export ENGRAM_OPENCODE_SESSION_STRATEGY=reuse_or_create

node apps/gateway/dist/diagnostic-server.js
```

**说明：** 执行层现在是 `local-only`。不需要再配置 `ENGRAM_OPENCODE_RUNTIME` 或任何 HTTP 端点变量。

### 完整环境变量参考

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ENGRAM_OPENCODE_MODEL_PROVIDER` | — | LLM provider（如 `anthropic`）|
| `ENGRAM_OPENCODE_MODEL_ID` | — | 模型 ID（如 `claude-sonnet-4-6`）|
| `ENGRAM_OPENCODE_AGENT` | — | Agent 类型（可选）|
| `ENGRAM_OPENCODE_SESSION_STRATEGY` | `reuse_or_create` | Session 复用策略 |
| `ENGRAM_OPENCODE_SESSION_TITLE` | — | 默认 session 标题 |
| `ENGRAM_OPENCODE_ABORT_ON_ERROR` | `false` | 出错时中止 session |
| `ENGRAM_OPENCODE_VALIDATE_ON_BOOT` | `false` | 启动时验证连接 |
| `ENGRAM_OPENCODE_HEALTHCHECK_DIRECTORY` | — | 健康检查目录 |

### 验证

提交一个 coding 任务，检查 gateway 日志中出现 `execution_started` 和 `execution_completed` 事件：

```bash
curl -X POST http://localhost:3030/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"instruction": "list files in current directory", "taskTypeHint": "coding"}'
```
