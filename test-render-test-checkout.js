"use strict";
const assert = require("node:assert/strict");
const { isolateRenderCheckout } = require("./server/render-test-checkout");
const { handleStripeWebhookRequest } = require("./server/stripe-webhook-persistence");
const calendar = require.resolve("./server/services/calendar-service");
require.cache[calendar] = { loaded: true, exports: {} };
const { registerPaymentRoutes } = require("./server/routes/payment-routes");
delete require.cache[calendar];

async function test() {
  const original = { DOMAIN: "https://example.invalid" };
  assert.equal(isolateRenderCheckout(original), false);
  assert.deepEqual(original, { DOMAIN: "https://example.invalid" });
  const base = {
    RENDER_EXTERNAL_URL: "https://isolated-sandbox.onrender.com",
    RENDER_GIT_BRANCH: "testing/booking-six-prs",
    DOMAIN: "https://example.invalid",
    STRIPE_SECRET_KEY: "never-use",
    STRIPE_WEBHOOK_SECRET: "never-use",
    AIRBNB_ICAL_URL: "never-use",
    BOOKING_EMAIL_ENABLED: "true",
    RESERVATIONS_DB_PATH: "/data/production",
  };
  const disabled = { ...base, STRIPE_TEST_SECRET_KEY: "sk_test_fixture" };
  assert.ok(isolateRenderCheckout(disabled));
  assert.equal(disabled.STRIPE_SECRET_KEY, "");
  assert.equal(disabled.STRIPE_WEBHOOK_SECRET, "");
  assert.equal(disabled.BOOKING_EMAIL_ENABLED, "false");
  assert.equal(disabled.AIRBNB_ICAL_URL, "");
  assert.match(disabled.RESERVATIONS_DB_PATH, /^\/tmp\//);
  assert.throws(() => isolateRenderCheckout({ ...base, RENDER_EXTERNAL_URL: "https://example.invalid" }));
  const config = { ...base, RENDER_CHECKOUT_TEST_ONLY: "true", STRIPE_TEST_SECRET_KEY: "wrong" };
  const wrong = { ...config };
  isolateRenderCheckout(wrong);
  assert.equal(wrong.STRIPE_SECRET_KEY, "");
  assert.throws(() => isolateRenderCheckout({ ...config, RENDER_GIT_BRANCH: "main" }));
  const env = { ...config, STRIPE_TEST_SECRET_KEY: "sk_test_fixture", STRIPE_TEST_WEBHOOK_SECRET: "signed-fixture" };
  assert.ok(isolateRenderCheckout(env));
  assert.equal(env.STRIPE_SECRET_KEY, env.STRIPE_TEST_SECRET_KEY);
  assert.equal(env.STRIPE_WEBHOOK_SECRET, env.STRIPE_TEST_WEBHOOK_SECRET);
  assert.equal(env.DOMAIN, env.RENDER_EXTERNAL_URL);
  assert.equal(env.ALLOWED_ORIGINS, env.DOMAIN);
  const routes = {};
  const session = { id: "cs_fixture", livemode: false, currency: "usd", amount_total: 10000,
    payment_status: "paid", url: "https://checkout.example.invalid/" };
  let payload;
  const stripe = {
    checkout: { sessions: {
      async create(input) { payload = input; session.metadata = input.metadata; return session; },
      async retrieve() { return session; },
    } },
    webhooks: { constructEvent: () => ({ livemode: true, type: "checkout.session.completed", data: { object: session } }) },
  };
  function response() {
    return { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  }
  registerPaymentRoutes({ post(path, ...args) { routes[path] = args.at(-1); } }, {
    stripe, testOnly: true, domain: env.DOMAIN, maxAdvanceMonths: 36, maxGuests: 6,
    pricingService: { loadRatesFromDB: async () => ({}), calculateTotalPrice: () => ({ total: 100 }) },
    bookingService: { nightsBetween: () => 7, cleanupExpiredHolds() {}, createHold: async () => "hold", linkHoldSession() {} },
  });
  const checkIn = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const checkOut = new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 10);
  const checkout = response();
  await routes["/api/create-checkout-session"]({ body: { checkIn, checkOut } }, checkout);
  assert.equal(checkout.body.url, session.url);
  assert.equal(payload.success_url, env.DOMAIN + "/success.html?session_id={CHECKOUT_SESSION_ID}");
  assert.equal(payload.cancel_url, env.DOMAIN + "/cancel.html");
  const remaining = payload.expires_at - Date.now() / 1000;
  assert.ok(remaining > 1800 && remaining < 2100);
  session.livemode = true;
  const denied = response();
  await routes["/api/bookings"]({ body: { sessionId: session.id } }, denied);
  assert.equal(denied.code, 400);
  const webhook = response();
  await handleStripeWebhookRequest({ req: { headers: {}, body: "" }, res: webhook,
    stripe, testOnly: true, webhookSecret: env.STRIPE_WEBHOOK_SECRET });
  assert.equal(webhook.code, 400);
  console.log("PASS Render test isolation, redirects, expiry and rejection of live events");
}
test().catch(err => { console.error(err); process.exitCode = 1; });
