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
  const preview = "https://eln-preview.onrender.com";
  const production = { ...original, RENDER_GIT_BRANCH: "main", RENDER_TEST_STATIC_ORIGIN: preview };
  assert.equal(isolateRenderCheckout(production), false);
  assert.equal(production.DOMAIN, original.DOMAIN);
  assert.equal(production.ALLOWED_ORIGINS, undefined);
  const split = {
    ...base,
    RENDER_GIT_BRANCH: "testing/render-static-93",
    RENDER_EXTERNAL_URL: "https://eln-sandbox-abc1.onrender.com",
    RENDER_TEST_STATIC_ORIGIN: preview,
    ALLOWED_ORIGINS: "https://www.escapelakenorman.com",
  };
  for (const url of [base.RENDER_EXTERNAL_URL, "https://escapelakenorman-api-l2da.onrender.com",
    "https://eln-sandbox.onrender.com.example.org", "https://user@eln-sandbox.onrender.com"]) {
    assert.throws(() => isolateRenderCheckout({ ...split, RENDER_EXTERNAL_URL: url }));
  }
  for (const url of ["https://*.onrender.com", "https://user@eln-preview.onrender.com",
    "http://eln-preview.onrender.com", preview + "/path", preview + ":443", preview + "?a=1",
    preview + ".example.org", preview + ",https://example.org", "https://www.escapelakenorman.com"]) {
    assert.throws(() => isolateRenderCheckout({ ...split, RENDER_TEST_STATIC_ORIGIN: url }),
      /Invalid RENDER_TEST_STATIC_ORIGIN/);
  }
  const standalone = { ...split, RENDER_EXTERNAL_URL: "https://eln-sandbox.onrender.com",
    RENDER_TEST_STATIC_ORIGIN: "" };
  assert.ok(isolateRenderCheckout(standalone));
  assert.equal(standalone.DOMAIN, standalone.RENDER_EXTERNAL_URL);
  assert.equal(standalone.ALLOWED_ORIGINS, standalone.DOMAIN);
  assert.ok(isolateRenderCheckout(split));
  assert.equal(split.DOMAIN, preview);
  assert.equal(split.ALLOWED_ORIGINS, split.RENDER_EXTERNAL_URL + "," + preview);
  assert.equal(split.STRIPE_SECRET_KEY, "");
  assert.equal(split.STRIPE_WEBHOOK_SECRET, "");
  assert.equal(split.BOOKING_EMAIL_ENABLED, "false");
  assert.equal(split.AIRBNB_ICAL_URL, "");
  assert.match(split.RESERVATIONS_DB_PATH, /^\/tmp\//);
  const sandbox = { ...env, RENDER_GIT_BRANCH: split.RENDER_GIT_BRANCH,
    RENDER_EXTERNAL_URL: split.RENDER_EXTERNAL_URL,
    RENDER_TEST_STATIC_ORIGIN: "https://eln-preview-a9.onrender.com" };
  assert.ok(isolateRenderCheckout(sandbox));
  assert.equal(sandbox.STRIPE_SECRET_KEY, env.STRIPE_TEST_SECRET_KEY);
  assert.equal(sandbox.DOMAIN, sandbox.RENDER_TEST_STATIC_ORIGIN);
  await verifyCheckout(env, env.RENDER_EXTERNAL_URL);
  await verifyCheckout(sandbox, sandbox.RENDER_TEST_STATIC_ORIGIN);
  console.log("PASS Render test isolation, redirects, expiry and rejection of live events");
}

async function verifyCheckout(settings, expectedOrigin) {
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
    stripe, testOnly: true, domain: settings.DOMAIN, maxAdvanceMonths: 36, maxGuests: 6,
    pricingService: { loadRatesFromDB: async () => ({}), calculateTotalPrice: () => ({ total: 100 }) },
    bookingService: { nightsBetween: () => 7, cleanupExpiredHolds() {}, createHold: async () => "hold", linkHoldSession() {} },
  });
  const checkIn = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const checkOut = new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 10);
  const checkout = response();
  await routes["/api/create-checkout-session"]({ body: { checkIn, checkOut } }, checkout);
  assert.equal(checkout.body.url, session.url);
  assert.equal(payload.success_url, expectedOrigin + "/success.html?session_id={CHECKOUT_SESSION_ID}");
  assert.equal(payload.cancel_url, expectedOrigin + "/cancel.html");
  const remaining = payload.expires_at - Date.now() / 1000;
  assert.ok(remaining > 1800 && remaining < 2100);
  session.livemode = true;
  const denied = response();
  await routes["/api/bookings"]({ body: { sessionId: session.id } }, denied);
  assert.equal(denied.code, 400);
  const webhook = response();
  await handleStripeWebhookRequest({ req: { headers: {}, body: "" }, res: webhook,
    stripe, testOnly: true, webhookSecret: settings.STRIPE_WEBHOOK_SECRET });
  assert.equal(webhook.code, 400);
}
test().catch(err => { console.error(err); process.exitCode = 1; });
