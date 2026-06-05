# Contributing

## Development Setup

Requirements:

- Node.js 22.x
- pnpm 10.x
- Docker and Docker Compose v2 for compose-based smoke testing
- Python only when running the vendored Hermes runtime or an external Memory Graph service

Install dependencies:

```bash
pnpm install --frozen-lockfile
```

## Verification

Run the smallest checks that cover your change.

Main TypeScript checks:

```bash
pnpm build
pnpm test
```

Mainline platform verification:

```bash
pnpm verify:mainline
```

Installation and release-path verification:

```bash
pnpm verify:installation-release
```

## Pull Requests

- Keep pull requests focused on one behavior or one cleanup.
- Update docs when workflow, configuration, CLI behavior, service APIs, or deployment behavior changes.
- Add or update tests for behavior changes.
- Do not commit dependency folders, build output, runtime databases, logs, local state, or local environment files.
- Do not include provider API keys, OAuth tokens, private keys, production logs, audit exports, or private workspace state.

## Repository Hygiene

Generated artifacts should stay out of version control unless they are intentionally part of source distribution.
