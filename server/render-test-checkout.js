"use strict";

// Apply before importing the database, mailer or payment modules. Only the
// dedicated testing branches may enable Render sandbox checkout.
function isolateRenderCheckout(env) {
  const splitPreview = env.RENDER_GIT_BRANCH === "testing/render-static-93";
  const testing = splitPreview || env.RENDER_GIT_BRANCH === "testing/booking-six-prs";
  const enabled = env.RENDER_CHECKOUT_TEST_ONLY === "true";
  if (!testing && !enabled) return false;
  if (!testing || !/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(env.RENDER_EXTERNAL_URL) ||
      env.RENDER_EXTERNAL_URL === "https://escapelakenorman-api-l2da.onrender.com") {
    throw new Error("Render testing requires a dedicated testing service");
  }
  if (splitPreview && !/^https:\/\/eln-sandbox(-[a-z0-9]+)?\.onrender\.com$/.test(env.RENDER_EXTERNAL_URL)) {
    throw new Error("Static preview requires an eln-sandbox backend");
  }
  const frontend = env.RENDER_TEST_STATIC_ORIGIN;
  if (frontend && !/^https:\/\/eln-preview(-[a-z0-9]+)?\.onrender\.com$/.test(frontend)) {
    throw new Error("Invalid RENDER_TEST_STATIC_ORIGIN");
  }
  // Checkout returns to the selected frontend. Preserve standalone API access.
  env.DOMAIN = frontend || env.RENDER_EXTERNAL_URL;
  env.ALLOWED_ORIGINS = [...new Set([env.RENDER_EXTERNAL_URL, env.DOMAIN])].join(",");
  env.RESERVATIONS_DB_PATH = "/tmp/booking-six-prs/stripe-test.sqlite";
  env.BOOKING_EMAIL_ENABLED = "false";
  env.MOCK_PAYMENTS = "false";
  env.AIRBNB_ICAL_URL = "";
  // Never inherit the ordinary Stripe key or webhook signing secret.
  env.STRIPE_SECRET_KEY = enabled && /^sk_test_[a-zA-Z0-9]+$/.test(env.STRIPE_TEST_SECRET_KEY)
    ? env.STRIPE_TEST_SECRET_KEY : "";
  env.STRIPE_WEBHOOK_SECRET = env.STRIPE_SECRET_KEY ? env.STRIPE_TEST_WEBHOOK_SECRET || "" : "";
  return true;
}

module.exports = { isolateRenderCheckout };
