# Runtime Core Slice

本目录是从历史 OpenCode staging 快照的 `packages/opencode/src/` 正式落位到主仓的第二批源码切片。

注意：

- 本目录是上游源码基线目录，不等同于 `services/execution-opencode/src/runtime-core/`
- `src/runtime-core/` 是主仓内的适配/收口树，当前已经参与编译，并被 `local-client.ts` 直接复用
- 本 README 下面提到的“未并入编译主链”，只针对这个 `upstream/runtime-core/` 基线目录本身

## 当前已落位切片

本轮聚焦 `packages/opencode/src/server/routes/session.ts` 的 session 主链。

已复制的上游源码包括：

- `src/server/routes/session.ts`
- `src/server/error.ts`
- `src/session/index.ts`
- `src/session/prompt.ts`
- `src/session/message-v2.ts`
- `src/session/message.ts`
- `src/session/todo.ts`
- `src/session/compaction.ts`
- `src/session/revert.ts`
- `src/session/status.ts`
- `src/session/summary.ts`
- `src/session/schema.ts`
- `src/session/instruction.ts`
- `src/session/llm.ts`
- `src/session/processor.ts`
- `src/session/retry.ts`
- `src/session/session.sql.ts`
- `src/session/system.ts`
- `src/session/prompt/*.txt`
- `src/agent/agent.ts`
- `src/agent/generate.txt`
- `src/agent/prompt/*.txt`
- `src/permission/schema.ts`
- `src/permission/index.ts`
- `src/permission/evaluate.ts`
- `src/permission/arity.ts`
- `src/bus/index.ts`
- `src/bus/bus-event.ts`
- `src/bus/global.ts`
- `src/effect/instance-state.ts`
- `src/effect/run-service.ts`
- `src/effect/instance-registry.ts`
- `src/config/config.ts`
- `src/config/markdown.ts`
- `src/config/paths.ts`
- `src/server/event.ts`
- `src/storage/db.ts`
- `src/storage/schema.sql.ts`
- `src/project/instance.ts`
- `src/project/project.sql.ts`
- `src/project/schema.ts`
- `src/project/project.ts`
- `src/project/state.ts`
- `src/project/vcs.ts`
- `src/project/bootstrap.ts`
- `src/file/watcher.ts`
- `src/file/ignore.ts`
- `src/file/protected.ts`
- `src/snapshot/index.ts`
- `src/util/context.ts`
- `src/util/filesystem.ts`
- `src/util/lazy.ts`
- `src/util/log.ts`
- `src/util/fn.ts`
- `src/util/git.ts`
- `src/util/glob.ts`
- `src/util/iife.ts`
- `src/util/lock.ts`
- `src/util/process.ts`
- `src/util/which.ts`
- `src/util/wildcard.ts`
- `src/filesystem/index.ts`
- `src/global/index.ts`
- `src/installation/index.ts`
- `src/flag/flag.ts`
- `src/provider/schema.ts`

其中有一部分文件不是从历史 OpenCode staging 快照补到的，而是从原始只读仓库：

- `/home/elucid/projects/web/opencode`

原因：

- 历史 staging 副本没有把 `storage/db.ts`、`storage/schema.sql.ts`、`provider/schema.ts`、`util/*` 这些文件完整带进来
- 同时 `project/instance.ts`、`project/project.sql.ts`、`project/schema.ts` 也需要从原始只读仓库补位
- 但 `session/index.ts` 与 `session/session.sql.ts` 已经直接依赖它们
- 为了让 runtime-core 切片语义连续，本轮按“只读原仓、只写主仓”的原则补位复制

## 为什么这一份上游基线目录不直接纳入编译

这些文件仍然保留了大量上游 alias/import：

- `@/bus`
- `@/storage/*`
- `@/snapshot`
- `@/provider/*`
- `@/plugin`
- `@/tool/*`
- `@/project/*`
- `@/util/*`

当前主仓里这些 runtime core 依赖还没有成体系迁入。

因此这一轮的策略是：

- 先把 session 主链源码正式纳入主仓
- 保留原始树结构和 prompt 资源
- 暂时不把这一批文件并入 `services/execution-opencode/src` 编译入口

## 已确认的缺口

`server/routes/session.ts` 的直接或近直接依赖里，当前仍未迁入或未定位完整来源的包括：

- `auth`
- `env`
- `account`
- `bun`
- `bun/registry`
- `filesystem`
- `filesystem` 依赖的 effect platform node/file system glue
- `effect/instance-context.ts`
- `tool/*`
- `plugin`
- `lsp`
- `mcp`

## 下一轮建议

继续做 session 主链时，优先按下面顺序补：

1. `config/config` 直接依赖的 `auth/env/account/bun/filesystem`
2. `snapshot` 依赖的 `effect/filesystem` 最小运行时切片
3. `SessionPrompt` 再往下的 `tool/plugin/provider` 依赖

一句话总结：

这一轮已经把 `session` 路由相关 runtime core 源码、最小持久化切片、project 核心切片、snapshot 源码、permission 主实现、bus 事件骨架、config/effect 最小底座、config/filesystem/lock 以及 file/util 关键切片正式搬进主仓；其中这份 `upstream/runtime-core/` 目录仍作为上游基线保留，而主仓内可编译、可被本地 runtime 复用的适配树放在 `src/runtime-core/`。
