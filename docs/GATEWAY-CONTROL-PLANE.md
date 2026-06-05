# Gateway Control Plane

> 适用范围：`engram-platform/apps/gateway/`
> 目标：说明当前 Gateway 已不只是应用壳，而是平台的运行控制面。

---

## 1. 定位

`apps/gateway` 当前承担两类职责：

1. **Composition Root**
   负责装配 `PlatformServices`、execution adapter、memory backend、model routing、skills/tools、policy engine，并把它们注入 `PlatformKernel`。

2. **Operational Control Plane**
   负责异步任务排队与派发、任务取消/重试/恢复、SSE 事件流、诊断 API、调试注册表、issue audit、rate limiting、cron 调度，以及 Hermes inbound 接线。

因此，当前 Gateway 不是“thin shell”，而是平台的 **control plane process boundary**。

---

## 2. 主要组件

| 文件 | 角色 |
|---|---|
| `apps/gateway/src/main.ts` | Composition root；装配 platform services 与 runtime |
| `apps/gateway/src/diagnostic-server.ts` | HTTP API、诊断面、SSE 事件流、cron、鉴权、rate limiting |
| `apps/gateway/src/task-control-plane.ts` | 异步任务队列、取消、重试、worker restart recovery |
| `apps/gateway/src/task-event-hub.ts` | 任务事件总线与 stream replay |
| `apps/gateway/src/gateway-debug-registry.ts` | 调试/问题观察注册表 |
| `apps/gateway/src/gateway-issue-auditor.ts` | issue audit、冷历史与修复覆盖面治理 |
| `apps/gateway/src/channel-hermes-handler.ts` | Hermes inbound webhook 接入 |

---

## 3. 生命周期边界

当前任务生命周期分成两段：

1. **业务执行生命周期**
   由 `PlatformKernel.handleTask()` 负责：`route -> memory -> plan -> execute -> persist artifacts/memory -> complete`。

2. **控制面生命周期**
   由 `GatewayTaskControlPlane` 负责：`queued -> dispatch_started -> running -> retry/cancel/recover -> SSE replay`。

当前两段生命周期仍然同时存在，但 async 路径的 ownership 已经明确：

- async task 的外层生命周期由 control plane 拥有
- kernel 在 async 路径下复用 control plane 已创建的 `TaskState / Session / Routing`
- async task 的最终 `TaskState` 持久化由 control plane 负责
- sync task 仍由 kernel 自己完成最终持久化

---

## 4. 当前状态

截至当前版本，gateway control plane 这条平台主线已经完成了四轮收口：

1. **状态推进收口**
   `task-lifecycle-coordinator.ts` 统一了承载 `gatewayControl` 的 `TaskState` 变换，避免 queued/running/cancelled/failed/recovered 路径各自手拼状态。

2. **async final persistence owner 收口**
   async task 的最终 `TaskState` 由 control plane 持久化，kernel 不再和 control plane 形成最终双写。

3. **async task/session/routing reuse 收口**
   kernel 在 async 路径下复用 control plane 已持久化的 task/session/routing，不再重新创建完整业务任务骨架。

4. **事件契约收口**
   async 根任务补齐 `task_created`；timeline append 会实时进入 task event hub；terminal stream 会在最终 timeline / `task.result` 回放后再关闭。

这意味着当前平台主干里，gateway control plane 相关的高风险重叠区已经基本收住。

---

## 5. 当前实现要点

第一刀已落地在 `apps/gateway/src/task-lifecycle-coordinator.ts`：

- 只负责 `TaskState + gatewayControl` 的纯状态推进
- 不接管 `attachTaskState`
- 不接管 timeline 追加
- 不接管 gateway terminal event / `eventHub.ingestTask()`

这样可以先收掉重复状态构造，而不打断现有控制面副作用链。

第二刀已把 async 任务的 **final persistence owner** 明确交回 control plane：

- sync 任务仍由 `PlatformKernel` 自己完成 `bindTask + attachTaskState`
- async 任务在进入 kernel 执行业务生命周期时，会以 `lifecycleOwner: "external"` 运行
- 这意味着 kernel 仍负责业务 timeline / artifacts / memory / result 生成，但最终 `TaskState` 的持久化落点由 `GatewayTaskControlPlane` 完成

这样做的目标不是重写 kernel，而是先消除“同一个 async task 既被 kernel 最终持久化、又被 control plane 最终持久化”的双写。

第三刀已把 async 路径的 **task/session/routing ownership** 收口：

- kernel 可接收 `existingTask / existingSession / existingRouting`
- async 执行时复用 control plane 已持久化的 task/session/routing
- sync 路径保持原有 kernel 默认行为

第四刀已把 async 路径的 **event contract** 收口：

- async 根任务在 control plane 入队时就补齐 `task_created`
- `SessionStore.appendTimeline()` 会实时同步到 `GatewayTaskEventHub`
- terminal 路径先完成最终 timeline / `task.result` 回放，再由 stream 端关闭

非目标：

- 这一步不引入第二执行内核
- 这一步不扩成外部 workflow engine
- 这一步不顺手重写 issue audit / debug registry

---

## 6. 运维视角

从运维角度，Gateway control plane 当前已提供：

- `GET /api/state` 诊断快照
- `GET /api/control/state` 异步控制面状态
- `GET /api/tasks/:id/events` 任务事件回放
- `GET /api/tasks/:id/stream` SSE 实时流
- `GET /api/tasks/:id/timeline` 生命周期时间线

这意味着平台已经具备较完整的 **inspect / replay / recover / audit** 控制面，而不只是“接请求然后转发给 kernel”。

从平台收口角度看，当前主线剩余问题已不再是 gateway control plane 本身，而是：

- `Memory Graph`
- 产品面 / operator-facing surface
- 少量非主线运行时能力（如 `ACP`）的后续取舍；`training-pipeline` 已降级为参考/研究资产，不属于 Gateway 产品主线
