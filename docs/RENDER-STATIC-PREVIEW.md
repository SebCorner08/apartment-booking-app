# Issue 93 • Rehearsing a separate Render frontend

This is a test of a two-service layout. It does not replace the standalone checks in RENDER-READINESS.md. No DNS, custom domain, production database or existing Render service changes are needed. Do not sync the root render.yaml for this exercise.

## Before hosting

Run from the checkout root with Node and Python 3.11 or newer.

```sh
python3 scripts/test_render_static_preview.py
node test-render-test-checkout.js
node test-frontend-api-url.js
```

Record the candidate SHA and review the diff. After preview approval, use the same revision of testing/render-static-93 on both services. Do not use main for this isolated rehearsal. Confirm both hosts belong to this workspace in Render. A name match alone does not establish ownership. Use synthetic data only. Keep the two hosts reserved while either configuration references the other.

1. Prepare a **new** disposable Node web service named eln-sandbox using the backend build and start commands in render.yaml. Use fresh admin and JWT secrets, NODE_ENV=production and RENDER_CHECKOUT_TEST_ONLY=true. Leave Stripe keys blank initially. Do not attach any disk, production environment group, calendar, email account or live credentials. Disable auto-deploy. Check the actual branch and /health. Test data on ephemeral storage can disappear on restart.
2. Set SANDBOX_HOST locally to its verified Render hostname without scheme or path. Only eln-sandbox.onrender.com or eln-sandbox with a Render suffix is accepted. Generate a static-only configuration for review.

```sh
python3 scripts/render_static_preview.py "$SANDBOX_HOST" > /tmp/eln-preview.yaml
```

3. Review the JSON-formatted YAML. Copy its fields into a **new** Static Site named eln-preview in the Render dashboard. The local output is not a synced Blueprint. Confirm Python 3.11+ in the build environment. Use the generated build command in a clean checkout. It stages only public/ in render-preview-public/ and directs the staged admin socket to the sandbox. Never publish the repository root. Set every header and the /api/* rewrite before using the preview. No catch-all redirect. Check for additional effective rules in Netlify because the reported two redirects exceed the one in netlify.toml.
4. Set RENDER_TEST_STATIC_ORIGIN on the sandbox backend to the exact HTTPS preview origin including its Render suffix and no trailing slash. Restart only the sandbox. Verify the allowed origins are exactly the two owned test origins. Neither origin should be a production hostname. Record both deploy SHAs.

## Acceptance checks

- Inspect the network panel with a fresh browser profile. Verify HTTPS, no indexing, all five source security headers, no CSP violations affecting core flows and no requests to production APIs. Check the home page, navigation and contact controls at phone and desktop widths. Confirm /server/index.js is unavailable.
- Check a nested API GET with query parameters and POST a synthetic price quote. Inspect status, JSON, Origin and caching. Reject HTML fallback responses, unexpected redirects and cached private data. Confirm cookie forwarding at login, admin save, logout and denied access after logout. Check the ticket request and direct WSS upgrade (101) on /admin-updates. Verify a second browser receives an update. If the CDN cannot proxy the required methods, headers or cookies, stop and retain the standalone approach.
- Confirm availability, invalid date rejection, weekly and monthly totals and hold expiry. Only after isolation checks, configure separate Stripe sandbox credentials per RENDER-READINESS.md. Verify success and cancel returns to the preview, webhook replay, receipts and paid history. Do not use real cards or send guest messages. Confirm ads stay off. Record HTTP outcomes without tokens or customer data.
- To undo the rehearsal, stop preview traffic, unset RENDER_TEST_STATIC_ORIGIN and restart the sandbox. Remove preview routing before releasing either hostname. Production stays on Netlify.

## Separate production decision

Do not promote this sandbox configuration. For a later approved release, use reviewed main, publish public/ and retain the current API. The existing www and apex admin code already targets its production socket. Verify both domains, actual origin allowlists, TLS, redirects, Netlify rule parity, checkout, persistent data and rollback before any DNS switch. Export DNS records and preserve MX/TXT. Keep Netlify ready for rollback. Require explicit owner approval for DNS. On failure restore prior records and reconcile payment events without restoring stale inventory.

## Checking cache freshness

The static homepage can return a CDN HIT even with browser no-store. On Render the staging script embeds RENDER_GIT_COMMIT as the preview-revision meta tag and versions the homepage stylesheet and scripts with the same commit. After each deploy load / twice without a query string. Compare the tag and all three asset URLs with the full deployed commit. Stop if they differ or any asset fails. This detects a stale page at the tested location. It does not disable edge caching globally.

Check API responses on both test origins including a failed login or denied admin read. Require Cache-Control containing no-store and private on admin routes. Check CDN-Cache-Control at the application in case a proxy consumes it. Stop if a private response is cached or data is accessible after logout. A sandbox restart can reset synthetic rates on ephemeral storage. Recheck weekly and monthly quotes.
