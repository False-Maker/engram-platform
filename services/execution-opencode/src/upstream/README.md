# Upstream Sources

本目录用于放置从历史 OpenCode staging 快照正式落位到主仓的第一批上游源码。

当前已落位：

- `sdk-js/`
  - 来源：历史 OpenCode staging 快照的 `packages/sdk/js/`
  - 用途：作为 `services/execution-opencode` 的第一批正式上游 SDK/OpenAPI 合同源
- `../../upstream/runtime-core/`
  - 来源：历史 OpenCode staging 快照的 `packages/opencode/src/`
  - 当前范围：`server/routes/session.ts` 相关 session 主链源码切片
  - 用途：作为后续 runtime core 正式迁移的源码基线

当前策略：

- 先以“上游合同源 + 本地包装层”方式落位
- 不直接改写这些上游文件的语义
- 平台自有语义仍放在 `services/execution-opencode/src/*.ts`

这意味着：

- `runtime-client.ts` 可以开始依赖上游 SDK
- 更重的 `opencode` runtime core 已开始按 session 主链分批迁入
- 这里的“上游基线”主要指 `services/execution-opencode/upstream/runtime-core/` 目录本身；主仓里的 `services/execution-opencode/src/runtime-core/` 适配树已经参与编译，并被本地 runtime 直接复用
