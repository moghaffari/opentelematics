# Contributing

Thanks for helping improve OpenTelematics.

## Setup

You need Node.js 24+ and npm 10+.

```bash
npm ci
npm run build
npm run typecheck
npm test
npm run build -w @opentelematics/web
```

CI runs the same commands on every pull request. See the [README](./README.md) to run the simulator demo without a car or API key.

## Guidelines

- **Stay read-only.** Changes that send vehicle commands or wake sleeping cars will not be accepted.
- Add or update tests for behavior changes.
- Never commit credentials, real VINs, or real location data.
- To add a vehicle brand, follow [docs/PROVIDER_GUIDE.md](./docs/PROVIDER_GUIDE.md).
- Report security issues privately; see [SECURITY.md](./SECURITY.md).

Contributions are licensed under AGPL-3.0-or-later.
