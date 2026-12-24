"use strict";
const assert = require("node:assert/strict");
const { createBookingEmail } = require("./server/booking-email");
const { DatabaseSync } = require("node:sqlite");
const { createPricingService } = require("./server/services/pricing-service");
const { createBookingService } = require("./server/services/booking-service");
const { registerPricingRoutes } = require("./server/routes/pricing-routes");
const { persistBooking, handleStripeWebhookRequest } = require("./server/stripe-webhook-persistence");
// Isolate the route from optional calendar dependencies in this offline test.
const calendarPath = require.resolve("./server/services/calendar-service");
require.cache[calendarPath] = { loaded: true, exports: { CALENDAR_UNAVAILABLE: "offline" } };
const { registerPaymentRoutes } = require("./server/routes/payment-routes");
delete require.cache[calendarPath];

async function test() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE bookings(id INTEGER PRIMARY KEY, checkIn, checkOut, bookingStatus, stripePaymentId UNIQUE, rental_type, guests);
    CREATE TABLE external_blocks(checkIn, checkOut);
    CREATE TABLE booking_holds(id TEXT PRIMARY KEY, checkIn, checkOut, status DEFAULT 'active', rental_type, expires_at, stripe_session_id);
  `);
  const db = {
    run(sql, params, callback) {
      if (typeof params === "function") { callback = params; params = []; }
      const { changes, lastInsertRowid } = sqlite.prepare(sql).run(...params);
      callback.call({ changes, lastID: lastInsertRowid }, null);
    },
    get(sql, params, callback) { callback(null, sqlite.prepare(sql).get(...params)); },
  };
  const rates = { monthly_rate: 3000, mecklenburg_sales: 8.25, mecklenburg_occupancy: 8 };
  const pricingService = createPricingService(db);
  pricingService.loadRatesFromDB = async () => rates;
  const bookingService = createBookingService({ db, holdMinutes: 35 });
  const routes = {};
  const app = { get() {}, post(path, ...args) { routes[path] = args.at(-1); } };
  const session = { id: "cs_fixture", payment_status: "paid", currency: "usd" };
  const config = {
    BOOKING_EMAIL_ENABLED: "true", RESEND_API_KEY: "fixture",
    BOOKING_EMAIL_FROM: "host@example.invalid",
  };
  const sent = [];
  let failing = false;
  async function fakeProvider(url, options) {
    if (failing) throw new Error("private provider failure");
    sent.push({ key: options.headers["Idempotency-Key"], body: JSON.parse(options.body) });
    return { ok: true, async json() { return { id: "fake-acceptance" }; } };
  }
  const confirmation = createBookingEmail(config, fakeProvider);
  Object.assign(session, {
    created: Math.floor(Date.now() / 1000), livemode: true, mode: "payment",
    customer_details: { email: "guest@example.invalid" },
  });
  let retrievedSession = session;
  const sessions = {
    async create(payload) {
      session.metadata = payload.metadata;
      session.amount_total = payload.line_items[0].price_data.unit_amount;
      return session;
    },
    async retrieve() { return retrievedSession; },
  };
  registerPricingRoutes(app, { pricingService, bookingService });
  registerPaymentRoutes(app, { db, confirmation, pricingService, bookingService, maxGuests: 4, maxAdvanceMonths: 36,
    stripe: { checkout: { sessions } }, broadcastAdminUpdate() {} });
  async function post(path, body, expected = 200) {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
    await routes["/api/" + path]({ body }, res);
    assert.equal(res.code, expected);
    return res.data;
  }
  const monthly = { rental_type: "monthly", months: 3 };
  await post("calculate-price", monthly, 400);
  await post("calculate-price", { ...monthly, checkIn: "2027-02-30" }, 400);
  const taxable = await post("calculate-price", { ...monthly, checkIn: "2027-02-01" });
  assert.equal(taxable.nights, 89);
  assert.equal(taxable.total, 10462.50);
  const exempt = await post("calculate-price", { ...monthly, checkIn: "2027-01-01" });
  assert.equal(exempt.nights, 90);
  assert.equal(exempt.total, 9000);
  assert.equal(pricingService.calculateWeeklyPrice(13, 500, 100, rates).total_tax, 0);
  assert.equal(pricingService.calculateWeeklyPrice(12, 500, 100, rates).total_tax, 991.25);
  assert.equal(pricingService.calculateTotalPrice(90, 100, 100, rates).total_tax, 0);
  assert.equal(pricingService.monthlyDuration("2028-01-31", 1).checkOut, "2028-02-29");
  const year = new Date().getUTCFullYear() + 1;
  const input = { ...monthly, checkIn: year + "-01-31", months: 1, total: 1 };
  const quote = await post("calculate-price", input);
  assert.match(quote.checkOut, /-02-2[89]$/);
  const checkout = await post("create-checkout-session", input);
  assert.deepEqual(checkout.pricing, quote);
  assert.equal(session.metadata.checkOut, quote.checkOut);
  const request = { sessionId: session.id, amount: 1 };
  const missingAmount = { ...session };
  delete missingAmount.amount_total;
  for (const [reason, invalid] of [
    ["unpaid", { ...session, payment_status: "unpaid" }],
    ["missing amount", missingAmount],
    ["unsafe amount", { ...session, amount_total: Number.MAX_SAFE_INTEGER + 1 }],
    ["fractional cents", { ...session, amount_total: 1.5 }],
    ["zero amount", { ...session, amount_total: 0 }],
    ["negative amount", { ...session, amount_total: -1 }],
    ["non-USD currency", { ...session, currency: "eur" }],
    ["mismatched session ID", { ...session, id: "cs_other" }],
  ]) {
    retrievedSession = invalid;
    await post("bookings", request, 400);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM bookings").get().count, 0,
      reason + " must not insert a booking");
    const hold = sqlite.prepare("SELECT status FROM booking_holds WHERE id = ?")
      .get(session.metadata.hold_id);
    assert.equal(hold?.status, "active", reason + " must leave the original hold active");
  }
  retrievedSession = session;
  assert.equal(sent.length, 0);
  const receipt = await post("bookings", { ...request, email: "ignored@example.invalid" }, 201);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body.to, ["guest@example.invalid"]);
  assert.match(sent[0].body.text, /USD 3487\.50/);
  assert.ok(sent[0].body.text.includes(quote.checkOut));
  assert.ok(!JSON.stringify(sent).includes(session.id));
  assert.match(sent[0].key, /^booking\/[a-f0-9]{64}$/);
  assert.equal(receipt.amount, 3487.50);
  assert.equal(receipt.currency, "USD");
  assert.equal(receipt.transactionId, "booking-1");
  assert.equal(await persistBooking(db, session, createBookingEmail(config, fakeProvider)), false);
  sqlite.exec("INSERT INTO bookings (id) VALUES (17)");
  assert.deepEqual(await post("bookings", request, 201), receipt);
  const late = { ...session, id: "cs_delayed", metadata: { ...session.metadata, hold_id: "expired" } };
  await assert.rejects(persistBooking(db, late, confirmation), { code: "BOOKING_CONFLICT" });
  const adjacent = { checkIn: quote.checkOut, checkOut: year + "-03-15", rentalType: "monthly" };
  const hold = await bookingService.createHold(adjacent);
  late.metadata = { ...late.metadata, ...adjacent };
  await assert.rejects(persistBooking(db, late, confirmation), { code: "BOOKING_CONFLICT" });
  await bookingService.releaseHold(hold);
  assert.equal(sent.length, 1, "replay and conflicts cannot send again");
  failing = true;
  await assert.rejects(persistBooking(db, late, confirmation), /^Error: Confirmation email pending for booking 18$/);
  retrievedSession = late;
  const recovered = await post("bookings", { sessionId: late.id }, 201);
  assert.equal(recovered.bookingId, 18, "email failure preserves a verified stay");
  failing = false;
  const disabled = createBookingEmail({}, fakeProvider);
  await disabled.notify(db, late, 18);
  for (const patch of [
    { livemode: false }, { customer_details: null }, { payment_status: "unpaid" },
    { metadata: { ...late.metadata, charge_id: "manual" } },
    { metadata: { ...late.metadata, booking_email: undefined } },
    { created: late.created - 86400 },
  ]) await confirmation.notify(db, { ...late, ...patch }, 18);
  assert.equal(sent.length, 1, "disabled, test, missing recipient, unpaid, manual and stale sends blocked");
  await Promise.all([
    persistBooking(db, late, confirmation),
    post("bookings", { sessionId: late.id }, 201),
  ]);
  assert.equal(sent.length, 2, "one email for concurrent retry");
  assert.notEqual(sent[0].key, sent[1].key);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM booking_email_receipts").get().n, 2);
  // An old completed event must never resurrect a cancelled booking.
  sqlite.exec("UPDATE bookings SET bookingStatus = 'cancelled' WHERE id = 1");
  sqlite.prepare("UPDATE booking_holds SET status = 'released' WHERE id = ?").run(session.metadata.hold_id);
  const replay = { ...session, livemode: false };
  const webhook = async object => {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await handleStripeWebhookRequest({
      req: { body: Buffer.from("fixture"), headers: {} }, res, db, webhookSecret: "fixture",
      testOnly: true, logger: { error() {} },
      stripe: { webhooks: { constructEvent: () => ({
        type: "checkout.session.completed", livemode: false, data: { object },
      }) } },
    });
    return res;
  };
  const acknowledged = await webhook(replay);
  assert.equal(acknowledged.code, 200);
  assert.deepEqual(acknowledged.body, { received: true });
  assert.equal(await persistBooking(db, session, { notify() { assert.fail("no cancelled receipt"); } }), false);
  const mismatch = { ...replay, metadata: { ...session.metadata, checkOut: year + "-03-02" } };
  assert.equal((await webhook(mismatch)).code, 500, "same payment with different dates remains a conflict");
  retrievedSession = session;
  const rejected = await post("bookings", request, 409);
  assert.equal(rejected.transactionId, undefined);
  assert.equal(sqlite.prepare("SELECT bookingStatus FROM bookings WHERE id=1").get().bookingStatus, "cancelled");
  assert.equal(sqlite.prepare("SELECT status FROM booking_holds WHERE id=?").get(session.metadata.hold_id).status, "released");
  assert.equal(sent.length, 2);
  sqlite.close();
  console.log("Stay pricing, mocked payment, replay and conflict checks passed");
}
test().catch(error => { console.error(error); process.exitCode = 1; });
