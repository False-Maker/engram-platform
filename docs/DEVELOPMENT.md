# Engram Platform 开发指南

> 日期：2026-04-19
> 用途：提供当前有效的开发约束、目录边界、命令与验证口径。
> 配套文档：
> - [ARCHITECTURE.md](./ARCHITECTURE.md)
> - [ROADMAP.md](./ROADMAP.md)
> - [GATEWAY-CONTROL-PLANE.md](./GATEWAY-CONTROL-PLANE.md)

## 1. 开发环境

项目根目录：

```bash
/home/elucid/projects/web/engram-platform
```

默认运行时：

```bash
Node.js: v22.22.1
pnpm: 10.x
```

如 `pnpm` 不在 PATH：

```bash
export PATH="/home/elucid/.nvm/versions/node/v22.22.1/bin:$PATH"
```

## 2. 基础命令

```bash
cd /home/elucid/projects/web/engram-platform
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm verify:mainline
```

常用开发运行：

```bash
pnpm serve:diagnostics
```

## 3. 当前目录边界

### 3.1 平台核心

优先关注这些目录：

- `core/platform`
- `core/routing`
- `core/orchestration`
- `core/execution`
- `core/memory`
- `core/sessions`
- `core/skills`
- `core/tools`
- `core/policies`
- `apps/gateway`

### 3.2 适配层与运行时

- `adapters/execution/opencode`
- `adapters/memory-graph`
- `adapters/channels/hermes`
- `services/execution-opencode`
- `services/gateway-hermes`
- `services/platform-state-*`

### 3.3 外部参考镜像

这些目录用于源码对表，不作为主仓实现入口：

- `/home/elucid/projects/web/openclaw-upstream`

`services/training-pipeline` 仅保留为参考/研究资产，不属于应用端产品运行时、mainline build 或 mainline verification。
- `/home/elucid/projects/web/deer-flow`
- `/home/elucid/projects/web/opencode-upstream`
- `/home/elucid/projects/web/hermes-agent`
- `/home/elucid/projects/web/Memory_graph`

## 4. 当前可改与高风险区域

### 4.1 默认可改

如果任务直接属于当前主线，默认可改：

- `core/orchestration/**`
- `core/platform/**`
- `core/memory/**`
- `core/execution/**`
- `core/skills/**`
- `apps/gateway/src/**`
- `adapters/**`
- `services/execution-opencode/src/**`

### 4.2 高风险区域

这些地方不是不能改，但每次动之前都应先确认边界：

- `packages/shared-types/src/**`
- `apps/gateway/src/task-control-plane.ts`
- `apps/gateway/src/task-event-hub.ts`
- `apps/gateway/src/gateway-auth.ts`
- `apps/gateway/src/gateway-api-types.ts`
- `services/gateway-hermes/runtime/**`

判断原则：

- 如果只是为了顺手重构，不要动
- 如果是当前主线明确要求，并且改动边界清楚，可以动

## 5. TypeScript 约束

### 5.1 严格模式

项目使用严格 TypeScript。

重点约束：

- `strict: true`
- `exactOptionalPropertyTypes: true`
- `noUncheckedIndexedAccess: true`

### 5.2 常见错误

#### optional 属性不能显式写 `undefined`

```ts
// 错误
const x: { reason?: string } = { reason: undefined };

// 正确
const x: { reason?: string } = {};
```

#### 模块内 import 路径带 `.js`

```ts
// 正确
import { foo } from "./foo.js";
```

## 6. 当前主线对应的修改建议

### 6.1 Learning Mainline

优先落点：

- `core/platform`
- `core/memory`
- `core/skills`
- `core/sessions`
- `apps/gateway`

避免把学习逻辑继续塞回：

- `services/gateway-hermes/runtime/**`

### 6.2 Orchestration Mainline

优先落点：

- `core/orchestration`
- `core/platform`
- `core/execution`
- `core/sessions`

避免把编排主权继续放在外部参考仓或 vendored runtime。

## 7. 环境变量分组

### 7.1 Gateway / control plane

- `ENGRAM_GATEWAY_PORT`
- `ENGRAM_GATEWAY_DIAGNOSTIC_BOOTSTRAP`
- `ENGRAM_GATEWAY_AUTH_MODE`

### 7.2 状态后端

- `ENGRAM_PLATFORM_STATE_BACKEND`
- `ENGRAM_PLATFORM_STATE_FILE`

### 7.3 OpenCode 执行

- `ENGRAM_OPENCODE_API_KEY`

### 7.4 Memory Graph

- `ENGRAM_MEMORY_BACKEND`
- `ENGRAM_MEMORY_GRAPH_BASE_URL`

### 7.5 Hermes

- `ENGRAM_HERMES_GATEWAY_URL`

## 8. 验证口径

### 8.1 文档改动

至少做：

- 入口检查
- 链接与引用检查
- 关键章节人工复读

### 8.2 代码改动

最小口径：

```bash
pnpm build
```

涉及核心路径时：

```bash
pnpm verify:mainline
```

涉及 `apps/gateway` 时，额外关注：

- `/health`
- `/api/state`
- `/admin`

## 9. 常见开发误区

1. 把“部署一体化”误当成“语义必须全部进主进程”。
2. 把上游 runtime 自带的 `session / workspace / plugin` 主权直接照搬进平台。
3. 把 `Memory Graph` 当平台脑子，而不是外部记忆引擎。
4. 把 `Hermes runtime` 当学习域本体，而不是渠道宿主。
5. 为了“整洁”做大面积抽象或重命名，破坏当前主线推进速度。

## 10. 当前开发顺序

当前开发默认顺序：

1. `Learning Mainline`
2. `Orchestration Mainline`
3. 其余增强线

不属于这两条主线的改动，默认都不是第一优先级。
