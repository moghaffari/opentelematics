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
npm run build -w @opentelematics/demo
```

CI runs the same commands on every pull request. See the [README](./README.md) to run the simulator demo without a car or API key.

## Leak protection

`npm ci` turns on Git hooks (in `.githooks/`) that stop commits and pushes containing secrets or personal data: keys and tokens, `.env` and database files, real VINs, personal email addresses, home directory paths, and any domain or ID from your own `.env` or `wrangler.toml`.

- **Other private words:** to block your name, licence plate or street, list them one per line in `.sensitive-terms`. The file is gitignored.
- **False positive:** add `secret-scan:allow` to that line.
- **Check everything by hand:** `npm run check:secrets`.

CI repeats the check with [gitleaks](https://github.com/gitleaks/gitleaks) over the full history. By then the commit is already public, so treat a secret caught there as leaked and replace it.

## Guidelines

- **Stay read-only.** Changes that send vehicle commands or wake sleeping cars will not be accepted.
- Add or update tests for behavior changes.
- Never commit credentials, real VINs, or real location data.
- To add a vehicle brand, follow [docs/PROVIDER_GUIDE.md](./docs/PROVIDER_GUIDE.md).
- Report security issues privately; see [SECURITY.md](./SECURITY.md).

Contributions are licensed under AGPL-3.0-or-later.
