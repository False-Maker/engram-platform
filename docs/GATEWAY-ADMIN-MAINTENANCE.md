# Gateway Admin Maintenance

Gateway `/admin` is the supported operator surface. The standalone `apps/admin` package is not the production admin UI.

## File Structure

- `apps/gateway/src/gateway-admin-page.ts` builds the boot payload and composes the page.
- `apps/gateway/src/gateway-admin-page-template.ts` owns the static HTML shell.
- `apps/gateway/src/gateway-admin-page-styles.ts` combines CSS layers.
- `apps/gateway/src/gateway-admin-page-style-*.ts` contain CSS by layer: foundation, layout, workspace, responsive.
- `apps/gateway/src/gateway-admin-client-script.ts` combines browser script modules.
- `apps/gateway/src/gateway-admin-client-bootstrap.ts` owns browser state, DOM references, and constants.
- `apps/gateway/src/gateway-admin-client-helpers.ts` owns shared UI helpers, request helpers, action policies, and confirmation helpers.
- `apps/gateway/src/gateway-admin-client-query.ts` owns scoped query behavior.
- `apps/gateway/src/gateway-admin-client-overview.ts` owns overview cards and recent lists.
- `apps/gateway/src/gateway-admin-client-workspaces.ts` owns issue, task, run, artifact, and learning detail renderers.
- `apps/gateway/src/gateway-admin-client-runtime.ts` owns refresh, event binding, task actions, learning transitions, and audit operations.

## Contract Rules

- The admin page should render normalized Gateway API fields, not infer product state from `raw` payloads.
- Learning skill state should come from `GatewayLearningDetailResponse.skill`.
- Orchestration display should come from `GatewayTaskOrchestrationSummary`.
- New write actions need an action policy in `gateway-admin-client-helpers.ts`.
- Dangerous actions must use centralized confirmation helpers.

## Verification

Use non-training Gateway checks only:

- `pnpm --filter @engram/app-gateway typecheck`
- `pnpm --filter @engram/app-gateway verify:admin-page-dom`
- `pnpm --filter @engram/app-gateway verify:diagnostic-api`

The mainline verification path must not include training pipeline or local GPU requirements.
