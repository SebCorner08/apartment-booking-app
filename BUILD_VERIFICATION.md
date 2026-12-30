# Technical startup and verification

Read this file first, before inspecting implementation code or dispatching work. Continue with [AGENTS.md](AGENTS.md) for role startup, [DEVELOPMENT_PROCESS.md](DEVELOPMENT_PROCESS.md) for approval rules and the assigned role definition. Complete startup before implementation.

## Confirm the target

- Verify SebCorner08/apartment-booking-app and the accepted issue. The integration branch is main. Confirm the baseline and intended issue branch, owner, scope, test capabilities and worktree cleanliness.
- Check the exact revision of every input, including role definitions. Resolve discrepancies before work. Do not bring unrelated changes, credentials or customer data into the candidate.
- Confirm the environment is disposable before running application tests. Use test credentials, synthetic data and mocked providers. No production databases, payments, messages or calendar sync.

## Run the checks

For a fresh issue branch in a full Git checkout with current origin/main, run the preflight from the repository root before implementation.

```sh
node scripts/agent-check.cjs --preflight /tmp/agent-run.json
```

For changes to orchestration check the validator with isolated fixtures.

```sh
node --test scripts/agent-check.test.cjs
```

For application verification use the locked dependencies and repository Node version. Review the scripts before running them. Use npm start or npm run dev only in an isolated runtime.

```sh
npm ci
npm test
```

## Select additional checks by impact

| Area | Evidence to collect |
| --- | --- |
| public/ and netlify.toml | Guest and admin routing, mobile layouts, browser security and host-specific headers |
| server/ and render.yaml | Startup, authentication, cookies, origin checks, deployment and rollback |
| SQLite and persistence | Migration rehearsal, durable data, recovery, absence of runtime database artifacts |
| Stripe | Server pricing, signed webhooks, idempotency, persistence failure and retry |
| Availability and Airbnb iCal | Confirmed stays, holds, imported blocks and overlapping attempts |

Record exact commands, revision, isolation, outcomes and skipped checks. Distinguish a local fixture result from a hosted test. Missing evidence remains pending. Resolve failures under the recovery rules in DEVELOPMENT_PROCESS.md.
