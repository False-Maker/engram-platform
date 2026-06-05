# Engram Platform

统一 AI 代理平台。接收用户消息，经过路由、规划、执行、记忆，返回结果。

```
用户消息 → Gateway → 路由 → 编排 → 执行 → 结果回传
                        ↓           ↓
                      记忆读取    记忆写入
```

## 快速开始

```bash
# 确保 pnpm 可用
export PATH="/home/elucid/.nvm/versions/node/v22.22.1/bin:$PATH"
cd /home/elucid/projects/web/engram-platform

# 安装依赖
pnpm install --frozen-lockfile

# 编译
pnpm build

# 测试
pnpm test

# 安装/发布链验证
pnpm verify:installation-release

# 全量验收（typecheck + build + 三条任务流）
pnpm verify:mainline

# 启动诊断 HTTP 服务
pnpm serve:diagnostics

# 默认启动路径：裸机直接起 gateway
cp docs/examples/platform.local.env.example .env.local
set -a && source ./.env.local && set +a
node apps/gateway/dist/diagnostic-server.js

# 可选：完整栈回归（gateway + hermes-runtime）
docker compose up --build
```

## 项目入口

当前仓库根目录就是正式工程入口；旧的 `openclaw-deerflow` / staging 集合目录已经不再作为项目结构使用。

主要入口：

- `apps/gateway`：HTTP gateway、控制面 API、诊断服务与 `/admin`
- `core/*`：平台核心语义，包括任务、会话、路由、编排、执行、记忆、技能和策略
- `adapters/*`：外部模型、Memory Graph、Hermes channel、ACP 等适配层
- `services/*`：OpenCode execution runtime、Hermes gateway、状态存储和训练研究服务
- `packages/shared-types`：跨包共享类型
- `docs/`：安装、架构、开发、运维和路线图文档

## 安装与部署

先看统一安装指南，再按场景选择路径：

- 一键安装：把平台复制到用户目录并生成全局命令，不要求用户长期保留源码仓。见 **[docs/INSTALLATION.md](./docs/INSTALLATION.md)**。
- 全局 CLI 安装：把仓库链接成全局命令 `engram-platform` / `engram`，适合像 `openclaw` 一样全局启动本地平台。见 **[docs/INSTALLATION.md](./docs/INSTALLATION.md)**。
- 本地安装：只起 `gateway`，最快进入平台主面。见 **[docs/INSTALLATION.md](./docs/INSTALLATION.md)**。
- Compose 安装：本地完整栈回归，启动 `gateway + hermes-runtime`。见 **[docs/INSTALLATION.md](./docs/INSTALLATION.md)**。
- 生产安装：按生产约束启动 `gateway`，按需启用 `hermes-runtime`。见 **[docs/INSTALLATION.md](./docs/INSTALLATION.md)**。
- Memory Graph 可选接入：保持为进程外服务，通过环境变量接入。见 **[docs/INSTALLATION.md](./docs/INSTALLATION.md)**。

当前一键安装器在交互式终端里会进入安装向导，可配置：

- gateway 端口与鉴权
- Memory Graph 接入
- planner / OpenCode 模型
- 自定义 skills 目录
- OpenCode plugins
- OpenCode hooks
- 可选安装 Hermes runtime，并进入 Hermes 原生 setup/gateway setup

安装发布链现在已经收成统一命令面：

- `engram-platform doctor`
- `engram-platform releases`
- `engram-platform upgrade`
- `engram-platform rollback`
- `engram-platform uninstall`

## 当前状态

- 平台基础主线已成型：`gateway / task / session / routing / execution / memory contract`
- `OpenCode` 已作为主执行宿主接入，支持 `local` / `http` 两种运行形态
- `Memory Graph` 继续保持为外部记忆引擎，通过契约接入平台
- `Hermes` 当前已作为渠道 runtime 接入；其学习闭环仍未平台原生化
- 当前真正剩余的核心主线只有两条：`Learning Mainline` 与 `Orchestration Mainline`
- 正式 operator surface 是 Gateway 内置 `/admin`；`apps/admin` 仅保留为废弃占位
- 应用端运行不要求本机 GPU；训练管线只保留为研究/未来远程训练可选能力
- 真浏览器 E2E 与额外产品 polish 可以继续补，但不是当前平台主线 blocker

## 文档

| 文档 | 内容 |
|---|---|
| **[docs/INSTALLATION.md](./docs/INSTALLATION.md)** | 安装总入口：本地安装、compose 安装、生产安装、Memory Graph 可选接入 |
| **[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)** | 架构权威：平台主权边界、运行拓扑、核心语义与外部 runtime 分工 |
| **[docs/FIVE-PROJECT-SOURCE-ANALYSIS.md](./docs/FIVE-PROJECT-SOURCE-ANALYSIS.md)** | 来源项目总分析：五项目职责、平台已吸收内容、上游基线与本地镜像策略 |
| **[docs/GATEWAY-CONTROL-PLANE.md](./docs/GATEWAY-CONTROL-PLANE.md)** | Gateway 控制面：异步队列、SSE 事件流、诊断与恢复边界 |
| **[docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md)** | 开发指南：当前有效的目录边界、开发顺序、TS 约束与验证口径 |
| **[docs/OPERATIONS.md](./docs/OPERATIONS.md)** | 运维手册：启动后检查、排障、升级与运行边界 |
| **[docs/ROADMAP.md](./docs/ROADMAP.md)** | 路线图：当前有效主线、非主线项与下一步开发顺序 |

## 开源状态

本仓库按常规开源项目结构整理：

- License: Apache-2.0
- 贡献指南：[CONTRIBUTING.md](./CONTRIBUTING.md)
- 安全披露：[SECURITY.md](./SECURITY.md)
