# Security Policy

## Supported Versions

The default branch is the only supported development line for security fixes.

## Reporting a Vulnerability

Do not open a public issue for a suspected vulnerability.

Report security issues through GitHub private vulnerability reporting for this repository, or contact the repository owner directly if private reporting is unavailable.

Please include:

- A short description of the issue.
- Affected component, command, endpoint, adapter, or workflow phase.
- Steps to reproduce.
- Expected impact.
- Relevant logs or proof-of-concept details that do not expose real secrets.

## Scope

Security-sensitive areas include:

- Gateway authentication, rate limiting, and control-plane APIs.
- Runtime execution policies, tool approval, sandboxing, and path restrictions.
- OpenCode execution adapters and local process orchestration.
- Hermes channel credentials and webhook handling.
- Memory Graph connector configuration and request payloads.
- State persistence, audit logs, redaction, and retention controls.

## Secret Handling

Never commit real provider credentials, API keys, OAuth tokens, private keys, production logs, audit exports, local runtime databases, or private workspace state.

Use environment variables, secret managers, or deployment-specific injection for production configuration.
