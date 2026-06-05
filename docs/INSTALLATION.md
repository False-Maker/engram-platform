# Engram Platform 安装指南

> 目标：把平台安装收口成六条明确路径：一键安装、全局 CLI 安装、本地安装、compose 安装、生产安装、Memory Graph 可选接入。
> 当前默认部署拓扑：裸机直接运行 `gateway`；`hermes-runtime` 按需作为独立 sidecar 接入；`Memory Graph` 始终保持为进程外服务，可选接入。

## 1. 先选安装路径

| 场景 | 启动单元 | 适用情况 | 非目标 |
|---|---|---|---|
| 一键安装 | `gateway` | 用户没有源码仓，也能把平台装到用户目录并生成全局命令 | 当前不自动拉起 `hermes-runtime` |
| 全局 CLI 安装 | `gateway` | 像 `openclaw` 一样全局命令启动本地平台 | 不是 registry 发布包，不内置 `Memory Graph` |
| 本地安装 | `gateway` | 最快起平台主面、开发调试、看 `/admin` 与 API | 不自动启动 `hermes-runtime`，不内置 `Memory Graph` |
| Compose 安装 | `gateway + hermes-runtime` | 本地完整栈回归、多渠道 sidecar 联调 | 不是默认日常部署形态 |
| 生产安装 | `gateway`，按需加 `hermes-runtime` | 需要鉴权、持久化、限流和稳定运行 | 不负责启动 `Memory Graph` |
| Memory Graph 可选接入 | 外部 `Memory Graph` + 现有平台实例 | 需要语义记忆、query/list/sync compat | 不把 Memory Graph 塞进平台进程内 |

## 2. 前置条件

- Node.js `22.x`
- `pnpm 10.x`
- Docker Engine + Docker Compose v2（只在 compose / 容器安装时需要）
- Python 环境（只在启动外部 `Memory Graph` 服务时需要）

仓库根目录：

```bash
export PATH="/home/elucid/.nvm/versions/node/v22.22.1/bin:$PATH"
cd /home/elucid/projects/web/engram-platform
```

## 2.1 一键安装

这一步做 **把平台安装到用户目录并生成全局命令**。用户不需要长期保留源码仓。默认仍以 `gateway` 为主，但现在可选安装 `Hermes runtime`。

### 2.1.1 从本地仓一键安装

如果你当前已经有仓库：

```bash
cd /home/elucid/projects/web/engram-platform
bash scripts/install.sh --start --memory-graph-url http://127.0.0.1:8000
```

如果当前 shell 是交互式终端，安装器现在会像 `openclaw` 一样进入安装向导，询问并写入这些配置：

- gateway 端口
- Memory Graph 开关与基地址
- gateway 鉴权 header / API key
- planner Anthropic key 与主/辅模型
- OpenCode local runtime
- OpenCode 模型 provider / model id
- 自定义 skills 目录
- OpenCode plugins
- OpenCode hooks（`file_edited` / `session_completed`）
- 是否安装 `Hermes runtime`
- 如安装 Hermes：是否运行 `Hermes setup`，以及是否启动 `Hermes API server`

如果你只想走纯脚本化安装，不进入交互向导：

```bash
bash scripts/install.sh --non-interactive --start
```

安装器会把源码快照复制到：

```bash
~/.engram-platform/app/current
```

并维护 standalone release 历史：

```bash
~/.engram-platform/app/releases/<release-id>
~/.engram-platform/install-state.json
```

并生成全局命令：

```bash
~/.local/bin/engram-platform
~/.local/bin/engram
~/.local/bin/engram-hermes
~/.local/bin/engram-hermes-gateway
```

### 2.1.2 从远端一键安装

安装器已经支持 **无源码安装**，发布后可直接提供类似下面的一键命令：

```bash
curl -fsSL <install-script-url> | bash -s -- \
  --git-url <repo-url> \
  --branch main \
  --start
```

或：

```bash
curl -fsSL <install-script-url> | bash -s -- \
  --archive-url <source-archive-url> \
  --start
```

当前仓内这版安装器已支持：

- `--source /path/to/repo`
- `--git-url https://...git`
- `--archive-url https://...tar.gz`
- `--non-interactive`
- `--with-hermes`
- `--start-hermes`
- `--hermes-api-port`

### 2.1.3 一键安装后的常用命令

```bash
engram-platform status
engram-platform doctor
engram-platform releases
engram-platform start
engram-platform stop
engram-platform upgrade --source /path/to/engram-platform
engram-platform rollback
engram-platform uninstall
engram status
```

一键安装完成后，还会落这些用户态目录：

- `~/.engram-platform/config.env`
- `~/.engram-platform/skills/custom`
- `~/.engram-platform/opencode/opencode.json`
- `~/.engram-platform/opencode/commands/`
- `~/.engram-platform/opencode/plugins/`
- `~/.engram-platform/hooks/`
- `~/.engram-platform/hermes/`（选装 Hermes 时）

### 2.1.4 一键安装的运行边界

- 安装器会把平台复制到用户目录，不再依赖原仓库路径
- 默认运行目录仍然是 `~/.engram-platform`
- 默认全局命令目录是 `~/.local/bin`
- 会自动执行 `pnpm install --frozen-lockfile` 与 `pnpm build`
- standalone 安装会写入 `install-state.json` 和每个 release 的 `engram-release.json`，供 `doctor / upgrade / rollback` 使用
- `Memory Graph` 仍然是可选外部服务，可通过 `--memory-graph-url` 初始化
- 自定义 skills 通过 `ENGRAM_GATEWAY_SKILLS_DIRS` 接进 gateway
- hooks / plugins 走已存在的 OpenCode `.opencode/opencode.json` 配置面，而不是另造第二套插件系统
- 如选装 Hermes，安装器会额外安装 Python runtime、写入 `~/.engram-platform/hermes/.env` 的最小 API server 配置，并生成 `engram-hermes` / `engram-hermes-gateway`
- 如重复安装或升级 Hermes，安装器会刷新 `~/.engram-platform/hermes/venv` 里的 runtime 绑定，并写 `~/.engram-platform/hermes/runtime-release.txt`
- `Hermes` 的模型、skills、hooks、plugins、channels 配置优先走它自己的原生 setup/wizard，而不是由平台安装器重复造一套不兼容配置

## 2.2 全局 CLI 安装

这一步只做 **把当前仓库链接成全局命令**，让你可以在任意目录执行 `engram-platform start`。非目标：当前不是 npm registry 发布包，也不会把 `Memory Graph` 或 `hermes-runtime` 塞进 CLI 进程内。

### 2.2.1 全局链接

在仓库根目录执行：

```bash
pnpm link --global
```

完成后会得到两个全局命令：

- `engram-platform`
- `engram`

### 2.2.2 初始化全局配置

默认全局运行目录是：

```bash
~/.engram-platform
```

初始化默认开发配置：

```bash
engram-platform init
```

如果你想在初始化时直接写入 `Memory Graph` 基地址：

```bash
engram-platform init \
  --memory-graph-url http://127.0.0.1:8000 \
  --port 3030 \
  --force
```

CLI 会生成：

- `~/.engram-platform/config.env`
- `~/.engram-platform/state/`
- `~/.engram-platform/run/`
- `~/.engram-platform/logs/`

如需改全局运行目录，可覆盖：

```bash
ENGRAM_CLI_HOME=/your/path engram-platform init
```

### 2.2.3 全局启动 / 停止 / 状态

后台启动：

```bash
engram-platform start
```

前台启动：

```bash
engram-platform start --foreground
```

查看状态：

```bash
engram-platform status
engram-platform status --json
```

安装/发布诊断：

```bash
engram-platform doctor
engram-platform doctor --json
```

发布前至少再补一层就绪验收：

```bash
curl -i http://127.0.0.1:3030/ready
```

`status` 用来看当前 release / state backend / 最近日志尾部；`doctor` 用来看配置、release 历史、Hermes 安装路径和发布级检查项；`/ready` 用来确认服务不是只“活着”，而是按当前依赖条件真正 ready。

查看 standalone release 历史：

```bash
engram-platform releases
engram-platform releases --json
```

standalone 升级：

```bash
engram-platform upgrade --source /path/to/engram-platform
# 或
engram-platform upgrade --git-url https://example.com/repo.git --branch main
```

standalone 回滚：

```bash
engram-platform rollback
engram-platform rollback 20260420040404
```

卸载：

```bash
engram-platform uninstall
engram-platform uninstall --purge
```

停止：

```bash
engram-platform stop
```

查看 CLI 路径：

```bash
engram-platform paths
engram-platform paths --json
```

### 2.2.4 全局 CLI 的运行边界

- CLI 默认只起 `gateway`
- `Memory Graph` 仍然是可选外部服务，通过 `--memory-graph-url` 或 `config.env` 接入
- `hermes-runtime` 不由全局 CLI 自动拉起
- 如果仓库刚被清理过、没有 `node_modules` 或 `dist`，`engram-platform start` 会先自动执行 `pnpm install --frozen-lockfile` 与 `pnpm build`
- 全局链接模式下 `engram-platform upgrade` 会在当前仓库执行 `pnpm install --frozen-lockfile` 与 `pnpm build`，不会生成 standalone release 历史

## 3. 本地安装

这一步只做 **本机直接启动 gateway**。非目标：不自动拉起 `hermes-runtime`，不自动拉起 `Memory Graph`。

### 3.1 安装与构建

```bash
pnpm install --frozen-lockfile
pnpm build
```

### 3.2 准备环境变量

复制本地模板：

```bash
cp docs/examples/platform.local.env.example .env.local
```

如需 LLM planner / local opencode，再编辑 `.env.local` 填入你的密钥和模型参数。
默认 `ENGRAM_TOOL_SANDBOX_PROFILE=local`，表示工具执行仍在宿主机上，只带 cwd/timeout 等约束；这不是强隔离。如果你要更强执行边界，再显式切到 `docker` 或 `ssh`。

### 3.3 启动

```bash
set -a
source ./.env.local
set +a
node apps/gateway/dist/diagnostic-server.js
```

### 3.4 验证

```bash
curl -s http://127.0.0.1:3030/health
curl -s http://127.0.0.1:3030/api/state
```

成功标准：

- `/health` 返回 `200`
- `/api/state` 返回平台快照
- `/admin` 可打开：`http://127.0.0.1:3030/admin`

## 4. Compose 安装

这一步只做 **本地完整栈回归**：`gateway + hermes-runtime`。非目标：默认不启用生产鉴权，不内置 `Memory Graph`，也不是默认日常启动路径。

### 4.1 准备环境变量

```bash
cp docs/examples/platform.compose.env.example .env
```

模板默认把 `ENGRAM_GATEWAY_DIAGNOSTIC_BOOTSTRAP=false` 关掉，避免 sample 数据把本地完整栈和外部 `Memory Graph` 接入路径卡在启动前置阶段；如果你只是想看演示数据，再手动改回 `true`。

如需连外部 `Memory Graph`，把 [docs/examples/platform.memory-graph.env.example](./examples/platform.memory-graph.env.example) 中需要的变量追加到 `.env`。

如果 `Memory Graph` 跑在宿主机而不是 compose 网络里，compose 内的 `gateway` 不能再用 `127.0.0.1`；请把 `ENGRAM_MEMORY_GRAPH_BASE_URL` 改成：

```bash
http://host.docker.internal:8010
```

仓库自带的 `docker-compose.yml` 已补 `host.docker.internal -> host-gateway` 映射。

### 4.2 启动

```bash
docker compose up -d --build
```

### 4.3 验证

```bash
docker compose ps
curl -s http://127.0.0.1:3030/health
curl -s http://127.0.0.1:8100/health
```

成功标准：

- `gateway` 与 `hermes-runtime` 都为 `healthy`
- `http://127.0.0.1:3030/health` 返回 `200`
- `http://127.0.0.1:8100/health` 返回 `200`

### 4.4 停止

```bash
docker compose down
```

## 5. 生产安装

这一步只做 **生产基线**：`gateway` 以生产约束启动；如果你需要多渠道入口，再额外启动 `hermes-runtime`。非目标：不把 `Memory Graph` 并进平台进程。

### 5.1 生产约束

生产模式下平台会强制以下约束：

- 必须启用鉴权
- 必须关闭 diagnostic sample bootstrap
- 必须使用持久化状态后端，不能用纯内存状态

### 5.2 准备环境变量

```bash
cp docs/examples/platform.production.env.example .env.production
```

至少修改以下值：

- `ENGRAM_GATEWAY_API_KEY`
- 你的 LLM / 执行相关密钥
- 持久化目录或状态文件路径（如果你不打算沿用示例值）

### 5.3 生产进程模式

```bash
pnpm install --frozen-lockfile
pnpm build

set -a
source ./.env.production
set +a
node apps/gateway/dist/diagnostic-server.js
```

如果需要多渠道入口，再在另一进程或容器中启动 `hermes-runtime`，并保留 `ENGRAM_HERMES_GATEWAY_URL`。

### 5.4 生产容器模式

`gateway` 镜像：

```bash
docker build -t engram-platform-gateway:latest .
```

`hermes-runtime` 镜像：

```bash
docker build -t engram-platform-hermes-runtime:latest \
  -f services/gateway-hermes/Dockerfile.runtime \
  services/gateway-hermes
```

最小 `gateway` 启动示例：

```bash
docker run -d --rm \
  --name engram-platform-gateway \
  --env-file .env.production \
  -p 3030:3030 \
  -v "$(pwd)/.engram-platform-state:/app/.engram-platform-state" \
  engram-platform-gateway:latest
```

如果你还要启用 `hermes-runtime`，再单独启动对应镜像，并把 `ENGRAM_HERMES_GATEWAY_URL` 指向它。

### 5.5 验证

未鉴权请求应失败：

```bash
curl -i http://127.0.0.1:3030/api/state
```

带 key 请求应成功：

```bash
curl -s \
  -H "x-api-key: ${ENGRAM_GATEWAY_API_KEY}" \
  http://127.0.0.1:3030/api/state
```

成功标准：

- 未带 key 返回 `401`
- 带 key 返回 `200`
- `/api/state` 中 `auth.enabled=true`
- 平台状态目录下能看到持久化文件

## 6. Memory Graph 可选接入

这一步只做 **把现有平台实例接到外部 Memory Graph 服务**。非目标：平台不会帮你启动或管理 `Memory Graph` 进程。

### 6.1 启动外部 Memory Graph

使用独立仓：

```bash
cd /home/elucid/projects/web/Memory_graph
```

安装和启动以独立仓 `/home/elucid/projects/web/Memory_graph/README.md` 为准。要注意：`Memory Graph` 仓自身的 Web/API 默认示例常见是 `8000`，但平台接入必须指向**真正暴露 Engram compat 路由**的基地址，不能只看 `/health`。当前本机已验证可直接通过 `pnpm smoke:memory-graph` 的 compat URL 是 `http://127.0.0.1:8010`；如果你的实例跑在别的端口、内网地址或线上域名，请把下面的 `BASE_URL` 换成你的真实 compat URL。

### 6.2 准备接入变量

把 [docs/examples/platform.memory-graph.env.example](./examples/platform.memory-graph.env.example) 中需要的变量并入你当前使用的环境文件：

- 本地安装：并入 `.env.local`
- Compose 安装：并入 `.env`，如果 `Memory Graph` 跑在宿主机，把 `127.0.0.1` 改成 `host.docker.internal`
- 生产安装：并入 `.env.production`

至少需要：

```bash
ENGRAM_MEMORY_BACKEND=memory-graph
ENGRAM_MEMORY_GRAPH_BASE_URL=http://127.0.0.1:8010
ENGRAM_MEMORY_GRAPH_VALIDATE_ON_BOOT=true
```

Compose 容器连宿主机 `Memory Graph` 时改成：

```bash
ENGRAM_MEMORY_GRAPH_BASE_URL=http://host.docker.internal:8010
```

如果 Memory Graph 开了鉴权，可选其一：

- Basic Auth：`ENGRAM_MEMORY_GRAPH_BASIC_USERNAME` + `ENGRAM_MEMORY_GRAPH_BASIC_PASSWORD`
- Bearer：`ENGRAM_MEMORY_GRAPH_BEARER_TOKEN`
- 自定义 Header：`ENGRAM_MEMORY_GRAPH_AUTH_HEADER_NAME` + `ENGRAM_MEMORY_GRAPH_AUTH_HEADER_VALUE`

### 6.3 验证

先验外部服务：

```bash
curl -s "$ENGRAM_MEMORY_GRAPH_BASE_URL/health"
```

再验平台侧兼容链路：

```bash
pnpm smoke:memory-graph
```

最后看平台控制面：

```bash
curl -s http://127.0.0.1:3030/api/state
curl -s http://127.0.0.1:3030/api/admin/overview
```

成功标准：

- `pnpm smoke:memory-graph` 通过
- `/api/state` 或 `/api/admin/overview` 中 `memory.backend=memory-graph`
- 服务不可达时，平台仍能以 degraded mode 启动

## 7. 配置模板

| 模板 | 用途 |
|---|---|
| [docs/examples/platform.local.env.example](./examples/platform.local.env.example) | 本机直接启动 `gateway` |
| [docs/examples/platform.compose.env.example](./examples/platform.compose.env.example) | `docker compose` 本地完整栈 |
| [docs/examples/platform.production.env.example](./examples/platform.production.env.example) | 生产模式 `gateway` |
| [docs/examples/platform.memory-graph.env.example](./examples/platform.memory-graph.env.example) | 外部 Memory Graph 接入覆盖层 |

## 8. 进一步文档

- [docs/OPERATIONS.md](./OPERATIONS.md)：上线、排障、升级、运维命令
- [docs/GATEWAY-CONTROL-PLANE.md](./GATEWAY-CONTROL-PLANE.md)：控制面职责、异步生命周期、诊断 API
- [docs/ARCHITECTURE.md](./ARCHITECTURE.md)：部署边界与系统架构
