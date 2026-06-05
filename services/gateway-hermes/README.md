# Hermes Gateway Service

Python multi-channel messaging gateway (Telegram, Discord, Slack, WhatsApp, Signal, etc.).

This package contains the TypeScript-side Hermes HTTP client used by the platform gateway.
The full Engram-side integration is split across:

- `services/gateway-hermes/` — health check + outbound send transport
- `services/gateway-hermes/runtime/` — vendored Hermes Python runtime
- `adapters/channels/hermes/` — inbound message to `TaskRequest` mapping
- `apps/gateway/src/channel-hermes-handler.ts` — inbound webhook handling, session lookup, kernel dispatch

The Python runtime is now vendored into this package under
`services/gateway-hermes/runtime/`. It still runs as a separate process, but it
no longer depends on the historical Hermes staging snapshot.

## Running the Python gateway

```bash
cd /home/elucid/projects/web/engram-platform/services/gateway-hermes/runtime
pip install -e ".[messaging]"
python -m gateway.run
```

Or from the monorepo root:

```bash
cd /home/elucid/projects/web/engram-platform
pnpm --filter @engram/service-gateway-hermes runtime:run
```

## Environment Variables

- `ENGRAM_HERMES_GATEWAY_URL` — Base URL (default: http://127.0.0.1:8100)
- `ENGRAM_HERMES_GATEWAY_TIMEOUT` — Request timeout in ms (default: 30000)
- `ENGRAM_HERMES_GATEWAY_PLATFORMS` — Comma-separated platform list
