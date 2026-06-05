# Engram Platform 架构蓝图

> 日期：2026-04-19
> 用途：定义当前平台的权威架构边界。实现以本文为准，不再依赖历史阶段归档。
> 配套文档：
> - [FIVE-PROJECT-SOURCE-ANALYSIS.md](./FIVE-PROJECT-SOURCE-ANALYSIS.md)
> - [GATEWAY-CONTROL-PLANE.md](./GATEWAY-CONTROL-PLANE.md)
> - [INSTALLATION.md](./INSTALLATION.md)
> - [OPERATIONS.md](./OPERATIONS.md)

---

## 一、平台定义

`Engram Platform` 是一个统一 AI 代理平台：

- 从 `gateway` 接收请求
- 通过平台自己的 `task / session / routing` 体系承接
- 进入平台自己的 `orchestration` 与 `execution contract`
- 调用外部执行宿主与外部记忆引擎
- 把结果、事件、产物、记忆统一回流到平台控制面

```
用户消息 → Gateway → 路由 → 编排 → 执行 → 结果回传
                        ↓           ↓
                      记忆读取    记忆写入
```

平台不是多个来源项目平级并排运行。  
平台也不是某一个上游项目的换壳版。

当前权威表述：

> **平台自己拥有核心语义；外部 runtime 负责实现与宿主。**

来源项目的正确归位：

| 来源 | 当前平台中的正确角色 |
|---|---|
| OpenClaw | 产品壳 / control plane / session-channel product 参考源 |
| DeerFlow | 编排内核 / harness / middleware / subagent 参考源 |
| OpenCode | 执行 runtime 参考源与当前主执行宿主 |
| Hermes | 学习域与渠道 runtime 参考源 |
| Memory Graph | 外部记忆引擎实现 |
| Evolver | 学习治理补充参考，不是第六个核心项目 |

---

## 二、模块地图

```text
engram-platform/
│
├── packages/shared-types/      类型宪法
├── core/                       平台核心语义
│   ├── platform/               平台内核
│   ├── routing/                路由决策
│   ├── orchestration/          planner / subagent / orchestration
│   ├── execution/              执行契约
│   ├── memory/                 记忆契约
│   ├── sessions/               会话与 timeline
│   ├── skills/                 技能模型
│   ├── tools/                  工具模型
│   └── policies/               approval / policy
│
├── adapters/                   平台语义 <-> 外部实现映射
│   ├── execution/opencode/
│   ├── memory-graph/
│   └── channels/hermes/
│
├── services/                   运行时实现
│   ├── execution-opencode/
│   ├── gateway-hermes/
│   ├── platform-state-local/
│   ├── platform-state-sqlite/
│   └── training-pipeline/
│
└── apps/
    ├── gateway/                control plane
    └── admin/                  operator surface
```

用于架构判断的独立参考镜像不在主仓内，而在：

- [openclaw-upstream](/home/elucid/projects/web/openclaw-upstream)
- [deer-flow](/home/elucid/projects/web/deer-flow)
- [opencode-upstream](/home/elucid/projects/web/opencode-upstream)
- [hermes-agent](/home/elucid/projects/web/hermes-agent)
- [Memory_graph](/home/elucid/projects/web/Memory_graph)

---

## 三、四层架构

### 第 1 层：类型宪法（shared-types）

**原则：所有模块只依赖 shared-types 的类型，不依赖彼此的实现。**

**整个 shared-types 包已冻结**（加字段需架构评审）。包含 17 个主要领域对象和若干支撑类型（联合类型、枚举、输入/输出结构体），共约 56 个导出类型，分布在 8 个文件中。

17 个主要领域对象：

```
TaskRequest / TaskState / TaskPlan / TaskResult / TaskStep
ExecutionTarget / ExecutionRun / ExecutionResult
MemoryRecord / MemoryBundle / MemoryScope / MemoryRecordType
Artifact / SessionContext / SkillSnapshot / TrajectoryRecord / SubagentRun
```

支撑类型（如 `TaskType`、`TaskStepKind`、`ExecutionResultStatus`、`MemoryBundleQuery` 等）同样受冻结约束。

### 第 2 层：平台核心层（core/）

**原则：纯抽象 + 纯逻辑，零外部服务依赖。**

每个 core/ 模块只做一件事：

| 模块 | 职责 | 不做什么 |
|---|---|---|
| `platform` | 内核，串联路由→编排→执行→记忆→结果 | 不直接调外部服务 |
| `routing` | 根据 TaskRequest 决定走 planner / execution / memory | 不做规划本身 |
| `orchestration` | 规划任务步骤、组装 prompt、管理中间件管道 | 不直接执行代码 |
| `execution` | 定义执行接口和策略 | 不实现具体运行时 |
| `memory` | 定义记忆接口和 bundle 构建逻辑 | 不实现存储引擎 |
| `sessions` | 会话生命周期和上下文压缩 | 不做会话持久化 |
| `artifacts` | 产物存储和管理 | 不生成产物内容 |
| `workspace` | 工作区路径解析 | 不管理工作区文件 |

**Core 内部依赖方向（单向，不允许循环）：**

```
platform → routing, orchestration, execution, memory, sessions, artifacts, workspace
routing → shared-types
orchestration → shared-types
execution → shared-types
memory → shared-types
```

### 第 3 层：适配层（adapters/）

**原则：翻译平台语义 ↔ 具体实现协议。**

适配层是 core 和 services 之间的桥梁。每个 adapter 负责把平台的统一模型翻译成具体运行时能理解的协议，反过来也一样。适配层不做业务逻辑，只做协议映射。

### 第 4 层：运行时层（services/）

**原则：具体实现，可以被替换。**

运行时层是真正干活的。只要新实现满足 core 层定义的接口，上层模块不需要改动。

### 全局依赖流

以下用 `→` 表示"可以 import"：

```
apps/*      → adapters/*, core/*, services/*, shared-types   （Composition Root，组装所有层）
adapters/*  → core/*, services/* 的 transport client, shared-types
core/*      → shared-types                                    （只依赖类型宪法）
services/*  → shared-types                                    （只依赖类型宪法）
```

**apps 层是唯一的组装点。** `apps/gateway/src/main.ts` 负责实例化 adapters、注入 services 的 client、组装 `PlatformServices`，然后交给 `PlatformKernel`。其他层不做组装。

**`apps/gateway/` 当前不是 thin shell。** 它已经承担 gateway control plane 职责：`src/main.ts` 负责运行时组装与依赖注入，`src/diagnostic-server.ts` 提供鉴权后的 HTTP 控制/诊断/管理 API，`src/task-control-plane.ts` 管理异步队列、取消、重试和事件流，`src/gateway-debug-registry.ts` 与 `src/gateway-issue-auditor.ts` 负责调试快照、issue registry、持续审计和 cold-history reconcile。控制面细节见 [GATEWAY-CONTROL-PLANE.md](./GATEWAY-CONTROL-PLANE.md)。

当前平台主干的判断是：非 `Memory Graph` 的平台主线已经基本收口。gateway control plane 的 async lifecycle、final persistence owner、task/session/routing reuse 与 SSE 事件契约已经打通；剩余主要工作集中在 `Memory Graph` 与产品面。

---

## 四、核心数据流

### 4.1 任务处理主线

```
用户消息进入 Gateway
    │
    ▼
PlatformKernel.handleTask()
    │
    ├─ 1. WorkspaceResolver 解析工作区
    ├─ 2. SessionStore 绑定/创建会话
    ├─ 3. TaskRouter 做路由决策 → TaskRoutingDecision
    │     └─ 决定 taskType: conversation | analysis | coding | hybrid | memory_maintenance
    │     └─ 决定 requiresPlanner, requiresMemoryRead, executionTarget
    │
    ├─ 4. MemoryStore.bundle() 读取记忆（如果 requiresMemoryRead）
    │     └─ 返回 MemoryBundle
    │
    ├─ 5. TaskPlanner.plan() 规划（如果 requiresPlanner）
    │     └─ 输入：TaskState + MemoryBundle + ExecutionTargets
    │     └─ 输出：TaskPlan + summary + optional finalResponse
    │
    ├─ 6. ExecutionAdapter.execute() 执行（如果需要）
    │     └─ 输入：ExecutionTarget + prompt + ExecutionContext
    │     └─ 输出：ExecutionResult（events + artifacts + fileChanges）
    │
    ├─ 7. ArtifactStore 持久化产物
    │
    ├─ 8. 记忆回写（如果 requiresMemoryWrite）
    │     └─ MemoryStore.upsert() 写入 MemoryRecord
    │
    └─ 9. 返回 TaskResult
```

### 4.2 编排层内部流

```
TaskPlanner.plan()
    │
    ├─ buildPlannerPrompt()
    │     └─ 组装 MemoryBundle + TaskContext + AvailableTargets → 结构化 prompt
    │
    ├─ TaskPlanningModelAdapter.plan()（如果 model 可用）
    │     └─ 调用 LLM 生成规划
    │     └─ 失败时 fallback 到 HeuristicTaskPlanner
    │
    ├─ MiddlewarePipeline.execute()（规划前后）
    │     └─ before: loop detection / todo tracking / memory injection
    │     └─ after: 结果校验 / 记忆更新触发
    │
    └─ 返回 TaskPlanningResult
```

### 4.3 记忆流

```
写入路径：
  任务完成 / 会话事件 → MemoryWritePolicy 判定 → MemoryStore.upsert()
      → adapter 翻译 → Memory Graph 存储

读取路径：
  任务开始 → MemoryBundleQuery → MemoryStore.bundle()
      → adapter 翻译 → Memory Graph 检索
      → buildMemoryBundle() 组装 → 注入 planner / executor 的 prompt

同步路径：
  workspace 文件变更 → source_sync push → Memory Graph 全量/增量同步
```

### 4.4 LLM 调用路径

```
LlmBackedTaskPlanner
    │
    ├─ 持有 TaskPlanningModelAdapter（接口）
    │     └─ 当前无具体实现，构造时传 null → 自动 fallback 到 HeuristicTaskPlanner
    │
    └─ 未来接入路径：
          实现 TaskPlanningModelAdapter → 调用 core/models 的 ModelRouter → 路由到具体 LLM SDK
```

**当前状态：** `TaskPlanningModelAdapter` 是纯接口，`LlmBackedTaskPlanner` 在 adapter 为 null 时回退到启发式规划。

### 4.5 任务路由

四种路由不要混：

| 路由类型 | 来源 | 职责 |
|---|---|---|
| 渠道路由 | OpenClaw / Hermes gateway | 消息进来后绑定 account/session |
| 会话绑定路由 | OpenClaw | session key / thread / workspace |
| 任务路由 | 平台 `core/routing/` | 任务分类 + 决定走 planner/execution/memory |
| 执行器路由 | `core/execution/` | 任务交给哪个 runtime |

路由决策结构：

```typescript
type TaskRoutingDecision = {
  taskType: "conversation" | "analysis" | "coding" | "hybrid" | "memory_maintenance";
  requiresPlanner: boolean;
  requiresMemoryRead: boolean;
  requiresMemoryWrite: boolean;
  executionTarget?: "opencode" | "acp" | "none";
  orchestrationMode?: "none" | "planner" | "planner_then_execute";
  artifactPolicy: "minimal" | "standard" | "full";
};
```

---

## 五、三层执行架构

平台执行层在平台自己手里，opencode 是当前唯一主执行运行时。

### 第 1 层：平台执行抽象层（`core/execution/`）

- 定义 `ExecutionTarget / ExecutionRun / ExecutionResult`
- 统一 approval / timeout / cancel / retry
- 统一 stdout / stderr / event / diff 模型
- 统一结果与 `Artifact` / `TaskState` 的关系

### 第 2 层：执行适配层（`adapters/execution/opencode/`）

- 把平台统一执行模型翻译成 opencode 运行时协议
- request / event / artifact mapping
- 屏蔽协议差异

### 第 3 层：执行运行时（`services/execution-opencode/`）

- 真正执行代码任务
- 180+ 文件，含 runtime-core
- local client（当前唯一正式执行形态）

### 平台到 opencode 的对象映射

| 平台对象 | opencode 对象 | 映射方式 |
|---|---|---|
| `ExecutionTarget.kind=opencode` | opencode runtime | 固定 target |
| `ExecutionRun.id` | 平台主键 | 平台自持 |
| `ExecutionRun.runtimeSessionId` | `session.id` | 直接映射 |
| `ExecutionRun.input.prompt` | `POST /session/{id}/message` | adapter 组装 |
| `ExecutionResult.finalResponse` | assistant message | adapter 提取 |
| `ExecutionResult.fileChanges` | `session.diff` | adapter 归一化 |
| `ExecutionResult.events` | session/message/permission 事件流 | adapter 归一化 |

---

## 六、两层记忆架构

Memory Graph 是记忆引擎，平台自己定义记忆契约。

### 平台记忆语义层（`core/memory/`）

- memory scope 判定
- memory write policy
- memory retrieval policy
- prompt / planner memory injection
- 与 TaskState / SessionContext / Artifact 的关系
- `buildMemoryBundle()` 生成注入视图

### 记忆引擎层（`services/memory-graph/`）

- memory registry + vector store + graph store
- evidence layer + GraphRAG retrieval
- sync / change feed

### 平台记忆接口

```
memory.upsert(record)     → MemoryWriteResult
memory.search(query)       → MemorySearchResult
memory.bundle(input)       → MemoryBundle
memory.delete(id)          → MemoryDeleteResult
memory.sync.push/pull      → 已接线（service/backend 已实现；kernel 当前使用 push）
```

### 记忆作用域

| Scope | 绑定对象 | 说明 |
|---|---|---|
| `turn_local` | 当前请求 | 不落长期存储，可作 summarization 输入 |
| `task` | taskId | 保存任务中关键决策，结束后按策略晋升 |
| `session` | sessionId | 当前会话持续有价值的上下文 |
| `workspace` | workspaceId | 长期项目知识主落点，由 Memory Graph 负责 |
| `user` | 用户身份 | 偏好和长期个人约束 |

### Memory Graph 部署模型

Memory Graph 是**进程外 HTTP 服务**，不由平台启动：

```
平台进程                          Memory Graph 服务（独立进程）
adapters/memory-graph ──HTTP──→  services/memory-graph transport 层
```

- `ENGRAM_MEMORY_BACKEND=memory-graph` — 启用 Memory Graph 后端
- `ENGRAM_MEMORY_GRAPH_BASE_URL` — 服务地址
- `ENGRAM_MEMORY_GRAPH_VALIDATE_ON_BOOT=true` — 启动时做健康检查
- 未配置 `memoryStore` 时平台仍可运行；显式启用外部 Memory Graph 后端时，gateway 会保留统一 `MemoryStore` 契约并以 best-effort 方式降级：
  - 读路径失败时返回空 bundle / 空搜索结果并记录 warning
  - 写入与 sync 失败时返回 `rejected` / 空变更，而不打断主任务生命周期
  - 当前 memory backend 运行状态通过 `/api/state` 与 `/api/admin/overview` 暴露给 operator

---

## 七、Subagent 边界

### 平台里四种代理

| 代理类型 | Owner | 说明 |
|---|---|---|
| 平台级 subagent | 平台 `core/orchestration` | 有独立 taskId/lifecycle/registry |
| 渠道 session 派生代理 | OpenClaw | 派生会话，不等于任务 subagent |
| 运行时内部 agent | opencode 等 | 不直接暴露成平台 subagent |
| 封装型外部子代理 | 当前不保留 | codex/claude 不纳入 |

### 首版只保留两种

1. `analysis_subtask`
2. `coding_subtask`

### 平台统一限制

- `maxSubagentDepth`
- `maxSiblingSubagents`
- `maxConcurrentExecutionRuns`
- `maxConcurrentMemoryJobs`

当前状态：平台 runtime context 与 task constraints 已接入这些限制；subagent depth/sibling 限制在平台内核执行，execution/memory 并发限制作为 orchestration decision 的显式运行时约束暴露。

---

## 八、模块间接口契约

### 8.1 PlatformKernel ↔ 子模块

```typescript
type PlatformServices = {
  clock: PlatformClock;
  ids: PlatformIdGenerator;
  taskRouter: TaskRouter;
  executionRouter: ExecutionRouter;
  execution: PlatformExecutionRegistry;
  orchestration?: PlatformOrchestrationRegistry;
  artifactStore?: ArtifactStore;
  sessionStore: SessionStore;
  workspaceResolver: WorkspaceResolver;
  memoryStore?: MemoryStore;
  metadata?: JsonObject;
};
```

所有子模块通过 `PlatformServices` 注入。Kernel 不直接 import 具体 adapter 或 service。

### 8.2 Core ↔ Adapter

```typescript
// core/execution 定义接口
interface ExecutionAdapter {
  execute(input: ExecutionRunInput): Promise<ExecutionResult>;
  healthCheck(): Promise<HealthStatus>;
}

// adapters/execution/opencode 实现接口
class OpencodeExecutionAdapter implements ExecutionAdapter { ... }
```

### 8.3 Adapter ↔ Service

```typescript
// adapter 调用 service 的 transport 层
class OpencodeExecutionAdapter {
  private client: OpencodeRuntimeClient;  // 来自 services/execution-opencode
}
```

---

## 九、当前成熟度判断

| 模块 | 当前判断 |
|---|---|
| `packages/shared-types` | 稳定，高风险改动区 |
| `core/platform` | 稳定可用 |
| `core/routing` | 稳定可用 |
| `core/execution` | 稳定可用 |
| `core/memory` | 稳定可用 |
| `core/sessions` | 稳定可用 |
| `core/orchestration` | 可用，agent loop 决策与平台限制已接入，复杂 planner 语义仍可继续增强 |
| `core/skills` | 可用，skill store 已接 local/sqlite 持久化；crystallization 仍保持应用端启发式 |
| `adapters/execution/opencode` | 稳定可用 |
| `adapters/memory-graph` | 稳定可用 |
| `adapters/channels/hermes` | 薄桥可用 |
| `services/execution-opencode` | 稳定可用 |
| `services/gateway-hermes` | sidecar 可用 |
| `services/training-pipeline` | 存在，但不在当前平台主线 |
| `apps/gateway` | 稳定可用，当前平台 control plane 边界 |

---

## 十、当前架构主线

当前真正仍未完全收口的核心主线只有两条：

### 10.1 Learning Mainline

要把 Hermes 的学习脑子收回平台，包括：

- reflection
- recall
- user model
- skill promotion / rollback
- learning policy
- operator approval

### 10.2 Orchestration Mainline

要把 DeerFlow 的关键 harness 能力继续写成平台原生能力，包括：

- richer planner semantics
- middleware semantics
- memory-aware orchestration
- subagent orchestration

---

## 十一、设计硬规则

1. 所有模块间共享对象走 `shared-types`。
2. `core` 不直接依赖 `adapters` 或 `services` 的实现。
3. 平台拥有 `task / session / routing / orchestration / learning / memory semantics` 主权。
4. OpenCode 是主执行宿主，但不是平台主脑。
5. Memory Graph 是外部记忆引擎，但不是平台记忆语义拥有者。
6. Hermes runtime 可以 sidecar 化，但 Hermes learning brain 不能继续外置。
7. 不为“整仓吸收”而吸收，只收回平台必须拥有的语义。

---

## 十二、术语表

| 术语 | 含义 |
|---|---|
| PlatformKernel | 平台主调度器，串联路由、编排、执行、记忆 |
| Control Plane | 平台运行控制面，当前由 `apps/gateway` 承担 |
| Execution Contract | 平台内部统一执行语义 |
| Memory Semantics | 平台定义的记忆作用域、注入与回流语义 |
| Sidecar / Service | 可独立运行的外部实现宿主，不拥有平台主权 |
