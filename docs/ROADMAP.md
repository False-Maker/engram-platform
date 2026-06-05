# Engram Platform 路线图

> 日期：2026-04-19
> 用途：只记录当前仍然有效的开发主线与验收口径。
> 配套文档：
> - [ARCHITECTURE.md](./ARCHITECTURE.md)
> - [DEVELOPMENT.md](./DEVELOPMENT.md)

---

## 一、当前状态

平台当前已完成的部分：

- `gateway control plane` 主线已基本收口
- `task / session / routing / async lifecycle` 已成型
- `OpenCode` 执行接线已成型
- `Memory Graph` 已按外部 service 契约接入
- `/admin` 与 operator-facing surface 已补到可用状态
- 本地、compose、生产安装文档已收口

当前不再视为主线 blocker 的内容：

- 真浏览器 E2E
- 额外产品 polish
- 训练线深挖
- 本机 GPU 训练或模型微调

---

## 二、当前有效主线

当前仍然有效、且真正影响平台最终形态的主线只有两条。

### 2.1 Learning Mainline

目标：

- 把 Hermes 最核心的学习脑子收回平台

必须落地的平台对象：

- `reflection record`
- `recall index`
- `user model`
- `skill candidate`
- `skill approval`
- `skill promotion`
- `skill rollback`
- `learning policy`
- `learning audit event`

最低验收：

- 学习事件进入平台任务/会话语义，而不是只停留在外部 runtime
- operator 能看到学习产物、原因、状态和审批结果
- skill 生命周期具备最小可控闭环

非目标：

- 不把 Hermes 整个 runtime 塞回主进程
- 不新造第二套 task/session/memory ownership

### 2.2 Orchestration Mainline

目标：

- 把 DeerFlow 的关键 harness 能力继续写成平台原生编排内核

必须继续补齐的能力：

- richer planner semantics
- middleware semantics
- memory-aware orchestration
- subagent orchestration
- sandbox-aware orchestration decisions

最低验收：

- 编排对象与生命周期由平台 own
- planner / subagent / middleware 不再只是 scaffold
- 编排层能够统一调用执行层与记忆层，而不是各自分裂

非目标：

- 不把 DeerFlow 当长期外置编排脑
- 不为了“对齐上游”而整仓迁移

## 三、可选增强线

这些工作仍然有价值，但不是当前平台主线 blocker。

### 3.1 Browser E2E

范围：

- 真浏览器安装回归
- `/admin` 主路径 E2E
- 本地安装 / compose 安装 smoke

状态：

- 可继续补
- 但不影响当前平台主线判断

### 3.2 产品面持续打磨

范围：

- operator drilldown 深化
- 体验性优化
- 额外观测面 polish

状态：

- 只在不打断 Learning / Orchestration 主线时推进

## 四、不再单列为主线的事项

以下事项已收口或已降为边缘线，不再在路线图里展开：

- 历史 Phase A-F 细项
- `gateway lifecycle` 回头重做
- `Memory Graph` 进程内化
- `OpenCode` 整机吸收
- `Hermes` 整机吸收
- 训练管线提前产品化

说明：训练管线只作为研究/未来可选能力保留。当前应用端产品不要求 GPU、CUDA、VLLM、Atropos、GRPO，也不把本地训练模型作为安装、运行或验收门槛。

## 五、变更准则

后续所有开发应遵守：

1. 先判断是否属于 `Learning Mainline` 或 `Orchestration Mainline`
2. 不属于这两条主线的工作，默认按增强线处理
3. 不再为历史已完成 Phase 回溯式开新分支
4. 不新增新的“来源项目分析文档”；来源判断统一写回 [FIVE-PROJECT-SOURCE-ANALYSIS.md](./FIVE-PROJECT-SOURCE-ANALYSIS.md)
5. 架构边界变更统一写回 [ARCHITECTURE.md](./ARCHITECTURE.md)

## 六、下一步开发顺序

建议顺序：

1. 先做 `Learning Mainline`
2. 再做 `Orchestration Mainline`
3. 然后补必要的 Browser E2E

原因：

- 学习域是当前最关键的能力缺口
- 编排域是第二个仍未完全原生化的核心能力
- 其他增强工作在这两条主线之前都不应抢占核心资源
