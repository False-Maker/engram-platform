# 五项目源码级设计分析

## 目的

这份文档只回答一件事：

- 基于 `engram-platform`、`OpenClaw`、`DeerFlow`、`OpenCode`、`Hermes`、`Memory Graph` 的当前源码，
- 判定每个项目本来负责什么，
- 平台已经吸收了什么，
- 哪些能力必须成为平台原生能力，
- 哪些能力应该长期保持为 `service/sidecar`。

本文不展开实现方案，不替代详细架构设计文档；它用于统一“平台核心到底是什么”的判断口径。

> 本文档是当前唯一保留的“来源项目/能力边界”总文档。
> 它替代此前分散的 `PLATFORM-CAPABILITY-BOUNDARY.md` 与 `UPSTREAM-SOURCE-ALIGNMENT.md`。

## 上游基线

以下判断以 2026-04-19 可见的公开上游状态与当前本地源码为准：

- `Hermes`: `v0.10.0`
- `DeerFlow`: `2.0` 主线
- `OpenClaw`: `2026.4.19-beta.2`
- `OpenCode`: `v1.4.11`
- `Memory Graph`: 不看 GitHub 最新，继续以本地仓为准
- `Evolver`: 近期稳定版 `v1.67.6`，可见最新预发布 `v1.68.0-beta.2`

## 本地镜像策略

用于架构判断的上游源码，应继续保持为独立本地镜像，不直接污染主仓已吸收切片。

当前应以这些路径为准：

- [openclaw-upstream](/home/elucid/projects/web/openclaw-upstream)
- [deer-flow](/home/elucid/projects/web/deer-flow)
- [opencode-upstream](/home/elucid/projects/web/opencode-upstream)
- [hermes-agent](/home/elucid/projects/web/hermes-agent)
- [Memory_graph](/home/elucid/projects/web/Memory_graph)

判断原则：

- 来源项目能力判断以这些独立镜像为准
- `engram-platform` 内的 vendored / absorbed 切片只用于判断“已经吸收了什么”
- 不再保留第二份单独的“上游对齐文档”

## 补充参考项：Evolver

除五个主项目外，还有一个值得单独记录的补充参考源：`EvoMap/evolver`。

它**不是**平台的第六个核心来源项目，但对“学习闭环如何产品级治理”有参考价值。

基于当前 GitHub 公开信息：

- 仓库：<https://github.com/EvoMap/evolver>
- 发布页可见最新预发布为 `v1.68.0-beta.2`
- 近期稳定版可见为 `v1.67.6`
- README 明确定位其为：
  - `GEP-powered self-evolution engine`
  - `prompt generator, not a code patcher`
  - genes / capsules / evolution events
  - audit trail / prompt governance

因此它的定位应是：

- **可参考**
  - 学习治理
  - 进化资产模型
  - 审计链
  - 验证门禁
  - rollback / blast radius 约束

- **不应参考**
  - runtime 主体
  - control plane
  - 执行宿主
  - 宿主集成方式
  - 直接代码复用

一句话：

> `Evolver` 可以帮助平台把学习域做得更可审计、可治理、可发布，但它不是新的平台骨架来源。

## 结论先行

当前平台的事实核心已经不是任何单一上游项目，而是 `engram-platform` 自己的主语义骨架：

- `task`
- `session`
- `routing`
- `control plane`
- `execution contract`
- `memory contract`

当前真实形态应表述为：

> `平台原生骨架 + OpenClaw 壳语义 + OpenCode 执行宿主 + 半吸收 DeerFlow + 薄接 Hermes + 外部 Memory Graph`

这也意味着：

- 平台**不是**“Hermes 为核心，其他都通过 API 对接”
- 平台**也不是**四个上游项目的平级拼装
- `Evolver` 不是新的第六个核心项目，只是学习治理补充参考
- 平台已经形成了自己的内核，但 **Hermes 学习域** 和 **DeerFlow 编排域** 仍未完全收口

## 五个项目各自真正负责什么

### 1. OpenClaw

`OpenClaw` 的核心不是“网页壳”，而是：

- gateway / daemon
- channels / inbox
- session continuity
- account / peer / route binding
- product shell / operator surface

代表性源码：

- [resolve-route.ts](/home/elucid/projects/web/openclaw-upstream/src/routing/resolve-route.ts)
- [session-lifecycle-events.ts](/home/elucid/projects/web/openclaw-upstream/src/sessions/session-lifecycle-events.ts)
- [server-startup.ts](/home/elucid/projects/web/openclaw-upstream/src/gateway/server-startup.ts)

判断：

- `OpenClaw` 主要提供 **产品壳 / control plane / channel product surface** 的参考源
- 这条线平台已经吸收得比较深，不再需要继续做“整仓内化”

### 2. DeerFlow

`DeerFlow` 的核心不是单个 planner，而是完整的 agent harness：

- lead agent
- middleware chain
- thread state
- sandbox
- subagent execution
- memory middleware
- MCP / guardrails / reflection

代表性源码：

- [agent.py](/home/elucid/projects/web/deer-flow/backend/packages/harness/deerflow/agents/lead_agent/agent.py)
- [memory_middleware.py](/home/elucid/projects/web/deer-flow/backend/packages/harness/deerflow/agents/middlewares/memory_middleware.py)
- [executor.py](/home/elucid/projects/web/deer-flow/backend/packages/harness/deerflow/subagents/executor.py)
- [ARCHITECTURE.md](/home/elucid/projects/web/deer-flow/backend/docs/ARCHITECTURE.md)

判断：

- `DeerFlow` 主要提供 **编排内核 / harness / middleware / subagent runtime** 的参考源
- 平台已经原生化了一部分编排骨架，但还没有达到 `DeerFlow` 整机 harness 的完整度

### 3. OpenCode

`OpenCode` 的核心不是“能跑 bash”，而是完整执行 runtime：

- session
- tool registry
- permission
- workspace / worktree
- provider / config
- runtime control plane

代表性源码：

- [session.ts](/home/elucid/projects/web/opencode-upstream/packages/opencode/src/session/session.ts)
- [registry.ts](/home/elucid/projects/web/opencode-upstream/packages/opencode/src/tool/registry.ts)
- [workspace.ts](/home/elucid/projects/web/opencode-upstream/packages/opencode/src/control-plane/workspace.ts)

判断：

- `OpenCode` 主要提供 **执行 runtime** 的参考源
- 平台当前对它的吸收方式是正确的：平台自己定义执行契约，OpenCode 负责真正执行

### 4. Hermes

`Hermes` 不是单纯的 messaging gateway。它真正重的部分有两块：

- 渠道 / bot runtime / gateway
- 学习闭环：memory provider、nudges、skill manager、session search、user model

代表性源码：

- [memory_provider.py](/home/elucid/projects/web/hermes-agent/agent/memory_provider.py)
- [skill_manager_tool.py](/home/elucid/projects/web/hermes-agent/tools/skill_manager_tool.py)
- [session.py](/home/elucid/projects/web/hermes-agent/gateway/session.py)
- [run_agent.py](/home/elucid/projects/web/hermes-agent/run_agent.py)

判断：

- `Hermes` 是 **学习域** 和 **渠道 runtime** 的主要参考源
- 平台当前只薄接了它的渠道/runtime 面，最关键的学习闭环没有原生化

### 5. Memory Graph

`Memory Graph` 的定位比较清楚：

- GraphRAG memory engine
- retrieval facade
- MCP surface
- ingestion / sync / graph / vector store

代表性源码：

- [memory_contract.py](/home/elucid/projects/web/Memory_graph/src/core/memory_contract.py)
- [retrieval_facade.py](/home/elucid/projects/web/Memory_graph/src/core/retrieval_facade.py)
- [service.py](/home/elucid/projects/web/Memory_graph/src/mcp/service.py)

判断：

- `Memory Graph` 应继续定位为 **平台外部 memory engine**
- 平台应拥有 memory semantics，`Memory Graph` 提供实现

## 平台当前已经吸收了什么

### OpenClaw：吸收较深

平台当前自己的 `gateway/control plane` 已经承担了 OpenClaw 原本的大量职责。

代表性落点：

- [main.ts](/home/elucid/projects/web/engram-platform/apps/gateway/src/main.ts)
- [task-control-plane.ts](/home/elucid/projects/web/engram-platform/apps/gateway/src/task-control-plane.ts)
- [diagnostic-server.ts](/home/elucid/projects/web/engram-platform/apps/gateway/src/diagnostic-server.ts)

结论：

- `OpenClaw` 已不再是平台主战场
- 后续不应回头做“整仓迁移式吸收”

### DeerFlow：已吸收编排骨架，但不完整

平台已经有原生编排结构：

- [task-planner.ts](/home/elucid/projects/web/engram-platform/core/orchestration/src/task-planner.ts)
- [subagent-lifecycle.ts](/home/elucid/projects/web/engram-platform/core/orchestration/src/subagent-lifecycle.ts)
- [platform-kernel.ts](/home/elucid/projects/web/engram-platform/core/platform/src/platform-kernel.ts)

结论：

- 这条线已经不是纯外接
- 但离 `DeerFlow` 的完整 harness 还差中间层：更完整的 middleware、memory/reflection、subagent runtime 语义

### OpenCode：吸收方式正确

平台对 `OpenCode` 的现状不是“外接一个完全独立系统”，而是：

- 平台先定义执行契约
- 平台再把请求映射到 OpenCode runtime

代表性落点：

- [core/execution/src/index.ts](/home/elucid/projects/web/engram-platform/core/execution/src/index.ts)
- [adapter.ts](/home/elucid/projects/web/engram-platform/adapters/execution/opencode/src/adapter.ts)
- [factory.ts](/home/elucid/projects/web/engram-platform/services/execution-opencode/src/factory.ts)

结论：

- 当前不是“平台里一个 OpenCode，外面再挂一个 OpenCode”
- 当前是一套平台执行语义，加一个可本地/可 HTTP 的 OpenCode runtime 实现

### Hermes：只吸收了薄桥和少量能力

平台现在对 Hermes 的接法主要是：

- Hermes 入站消息 -> 平台 `TaskRequest`
- 平台执行结果 -> Hermes 出站发送

代表性落点：

- [channel-hermes-handler.ts](/home/elucid/projects/web/engram-platform/apps/gateway/src/channel-hermes-handler.ts)
- [transport.ts](/home/elucid/projects/web/engram-platform/services/gateway-hermes/src/transport.ts)

平台真正吸收进去的学习能力，目前只有很浅的一层：

- [skill-crystallizer.ts](/home/elucid/projects/web/engram-platform/core/skills/src/skill-crystallizer.ts)
- [platform-kernel.ts](/home/elucid/projects/web/engram-platform/core/platform/src/platform-kernel.ts#L1129)

结论：

- `Hermes` 当前仍然主要是 sidecar/runtime
- 平台还没有拥有 Hermes 最关键的学习主权

### Memory Graph：吸收边界正确

平台已经把记忆后端处理成契约式接入，而不是直接把图引擎塞进主进程。

代表性落点：

- [memory-contract.ts](/home/elucid/projects/web/engram-platform/core/memory/src/memory-contract.ts)
- [adapters/memory-graph](/home/elucid/projects/web/engram-platform/adapters/memory-graph/src/index.ts)

结论：

- 这条边界是对的
- 后续重点不是“继续内嵌”，而是把学习/召回语义继续向平台收回

## 平台核心到底应该拥有什么

### 必须成为平台原生能力

这些能力决定平台主权，不能继续放在上游 runtime 里：

- `task / session / routing / control plane`
- `orchestration`
- `learning loop`
- `memory semantics`
- `tool / skill / MCP contract`
- `policy / audit / operator surface`

更具体地说，必须原生化的剩余核心主要是两条：

- **DeerFlow 编排域**
  - planner
  - middleware semantics
  - subagent lifecycle
  - orchestration state

- **Hermes 学习域**
  - reflection
  - recall
  - periodic nudges
  - user model
  - skill lifecycle
  - learning automation

### 应长期保持为 service / sidecar 的能力

这些能力可以继续单独进程运行，但它们不应拥有平台语义主权：

- `OpenCode runtime`
- `Hermes channel gateway / bot runtime`
- `Memory Graph`
- `sandbox backends`
- `training pipeline`

这里的关键点不是“是否单独进程”，而是：

> **可以外挂运行，不能外挂做主。**

补充说明：

- `Evolver` 不在这张 `service / sidecar` 列表里，因为它不应作为平台常驻运行面引入
- 它更适合提供学习治理设计参考，而不是作为运行时组件进入主部署

## 关于 OpenCode 的边界澄清

### 不是要把 OpenCode 从平台里拆出去

平台当前已经把 OpenCode 的执行能力集成进主流程，这条路是对的，不应退回。

当前真实模型是：

- 平台拥有执行语义
- OpenCode 提供执行实现

这不等于“双系统”，也不等于“重复建设”。

### 为什么会有两层

两层的含义不是：

- 平台一个 OpenCode
- 外面再挂一个 OpenCode

而是：

- **平台层**：决定任务如何进入执行、事件如何回流、产物如何记账
- **引擎层**：真正执行代码任务

这层分离是合理的，因为 `OpenCode` 上游自带自己的：

- session
- workspace
- tool registry
- control plane

这些不能直接反客为主，变成平台事实核心。

## 关于 Hermes 的边界澄清

Hermes 不能作为整机核心继续外挂存在。

但 Hermes 也不应整仓塞进平台主进程。

正确拆分是：

- **继续 sidecar 的**
  - channel gateway
  - bot runtime
  - 多渠道接入

- **必须平台原生化的**
  - learning loop
  - recall
  - user model
  - skill lifecycle
  - learning automation

也就是说：

> `Hermes runtime` 可以外挂，`Hermes learning brain` 不可以继续外挂。

## 当前平台还缺什么

按五项目源码对表后的真实缺口，平台剩余核心差距集中在两条主线：

### 1. Learning Mainline

需要把 Hermes 的学习闭环收回平台原生域，包括：

- reflection
- nudge
- user model
- recall
- skill promotion / rollback
- operator approval

这一主线可以额外参考 `Evolver` 在以下方面的设计思路：

- evolution asset model
- audit trail
- preset-based evolution policy
- blast-radius / rollback governance

### 2. Orchestration Mainline

需要把 DeerFlow 的 harness 进一步内化，包括：

- middleware semantics
- richer planner semantics
- subagent orchestration
- memory-aware orchestration

## 最终判断

最终应坚持的边界是：

- **平台原生的，是脑子**
  - 任务、会话、路由、编排、学习、记忆语义、能力契约

- **service / sidecar 的，是手脚**
  - 执行引擎、渠道 runtime、记忆引擎、sandbox、训练管线

因此，平台的正确终局不是“把所有上游仓全部塞进一个进程”，而是：

> **核心语义完全平台化，重运行时能力继续服务化。**
