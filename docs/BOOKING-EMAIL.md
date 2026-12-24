# Guest confirmations

This feature is off by default. Keep it off on previews, staging, and test systems. The CI suite runs a simulated provider in memory. It requires no credentials or external delivery.

For a separately authorized rollout, verify the sending domain with Resend. Configure the server only with BOOKING_EMAIL_ENABLED=true, BOOKING_EMAIL_FROM as a plain verified mailbox, and RESEND_API_KEY from secret storage. Restart the service. Configure a signed Stripe checkout.session.completed webhook and monitor retries. Do not include keys in frontend builds or source control.

Only new marked live card payments are eligible. The booking and its hold must be confirmed before sending. The recipient comes from Stripe Checkout. Resend receives that address, the host mailbox, booking reference, dates and amount paid. It receives no raw checkout session ID. Review provider data handling before activation. Stripe's own payment receipts are independent.

The browser can confirm a paid stay even if mail fails. A signed event can independently retry the email. On provider failure the webhook returns 500 for Stripe retry. A missing address is logged without the address. Check provider events for bounces and delivery. Provider acceptance does not guarantee inbox receipt. The retry window ends 23 hours after checkout creation to stay inside the 24-hour provider deduplication period. After that, reconcile unresolved cases against provider records and the current reservation before any manual follow-up.

On first eligible delivery SQLite creates booking_email_receipts if absent. It stores only the booking ID and provider acceptance time. There is no backfill or change to existing bookings. Include this table in normal backups. For rollback disable the flag and restart, or restore the prior code. Retain the additive table to preserve duplicate protection.

Run node --experimental-sqlite test-stay-payments.js for the isolated regression test.
