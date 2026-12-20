# Security Policy

OpenTelematics handles vehicle location history and OAuth tokens, so please report vulnerabilities privately.

## Reporting a vulnerability

Use **Security → Report a vulnerability** on the [GitHub repository](https://github.com/moghaffari/opentelematics/security/advisories/new). Please do not open a public issue.

Include the affected version or commit, steps to reproduce, and the impact you expect. Remove real tokens, VINs, and locations from anything you send.

## Supported versions

Only the latest commit on `main` receives security fixes.

## Scope notes

- `DEMO_MODE=true` grants owner access without a password by design. Never expose a demo instance that holds real data.
- Production deployments need their own random `ENCRYPTION_KEY` and `SESSION_SECRET`, and must be served over HTTPS.
