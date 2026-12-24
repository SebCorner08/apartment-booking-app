"use strict";
// Run with node --experimental-sqlite test-inventory-recovery.js.
// Only synthetic rows in an in-memory SQLite database and a new temporary directory.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { DatabaseSync } = require("node:sqlite");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { createBookingService } = require("./server/services/booking-service");
const { createPricingService } = require("./server/services/pricing-service");

const pricing = createPricingService({});
const rates = { mecklenburg_sales: 8.25, mecklenburg_occupancy: 8 };

test("stay length rejects rolled-over dates and accepts a real leap day", () => {
  const { nightsBetween } = createBookingService({});
  assert.equal(nightsBetween("2027-02-29", "2027-03-05"), null);
  assert.equal(nightsBetween("2027-04-19", "2027-04-31"), null);
  assert.equal(nightsBetween("2028-02-29", "2028-03-05"), 5);
});

test("monthly quotes use exact 28, 29, 30 and 31 night stays for one flat rate", () => {
  for (const [start, end, days] of [
    ["2027-01-31", "2027-02-28", 28], ["2028-01-31", "2028-02-29", 29],
    ["2027-04-01", "2027-05-01", 30], ["2027-12-01", "2028-01-01", 31],
  ]) {
    const duration = pricing.monthlyDuration(start, 1);
    const quote = pricing.calculateMonthlyPrice(1, 4000, rates, duration);
    assert.equal(quote.checkOut, end);
    assert.equal(quote.nights, days);
    assert.equal(quote.subtotal, 4000);
    assert.equal(quote.total, 4650);
  }
});

test("weekly tax lines sum to total tax and guest total to the cent", () => {
  const quote = pricing.calculateWeeklyPrice(1, 802, 120, rates);
  assert.equal(quote.mecklenburg_sales_tax, 76.07);
  assert.equal(quote.mecklenburg_occupancy_tax, 73.76);
  assert.equal(quote.total_tax, 149.83);
  assert.equal(quote.total, 1071.83);
  for (const weekly of [800.01, 802.05, 910.99, 1125.47]) {
    const q = pricing.calculateWeeklyPrice(2, weekly, 110.15, rates);
    const cents = x => Math.round(100 * x);
    assert.equal(cents(q.total_tax), cents(q.mecklenburg_sales_tax) + cents(q.mecklenburg_occupancy_tax));
    assert.equal(cents(q.total), cents(q.subtotal) + cents(q.cleaning_fee) + cents(q.total_tax));
  }
});

function services(sqlite) {
  const db = {
    pricingReady: Promise.resolve(),
    run(sql, params, cb) {
      const { changes, lastInsertRowid } = sqlite.prepare(sql).run(...params);
      cb.call({ changes, lastID: lastInsertRowid }, null);
    },
    get(sql, params, cb) { cb(null, sqlite.prepare(sql).get(...params)); },
    all(sql, params, cb) { cb(null, sqlite.prepare(sql).all(...params)); },
  };
  return { bookings: createBookingService({ db, holdMinutes: 35 }), prices: createPricingService(db) };
}

test("restored SQLite snapshot protects bookings, external blocks, holds and saved prices", async t => {
  const dir = mkdtempSync(join(tmpdir(), "inventory-restore-"));
  const snapshot = join(dir, "fixture.db");
  const src = new DatabaseSync(":memory:");
  let restored;
  t.after(() => {
    restored?.close();
    src.close();
    rmSync(dir, { recursive: true, force: true });
  });
  // Use repository table definitions without loading the live database initializer.
  const schema = readFileSync(join(__dirname, "server/database.js"), "utf8");
  for (const table of ["bookings", "booking_holds", "external_blocks", "tax_settings"]) {
    const ddl = schema.match(new RegExp("CREATE TABLE IF NOT EXISTS " + table + " \\([^\x60]+?\\)\x60"));
    assert.ok(ddl, "Missing schema for " + table);
    src.exec(ddl[0].slice(0, -1));
  }
  src.exec("CREATE UNIQUE INDEX fixture_payment ON bookings(stripePaymentId)");
  src.exec("INSERT INTO external_blocks(source,uid,checkIn,checkOut) VALUES('airbnb','fixture','2028-05-08','2028-05-15')");
  const { bookings, prices } = services(src);
  const settings = await prices.savePricingSettings({ weekly_rate: 1100, monthly_rate: 4000, minimum_nights: 7 });
  const dates = { checkIn: "2028-05-01", checkOut: "2028-05-08", rentalType: "weekly" };
  const ids = await Promise.all([bookings.createHold(dates), bookings.createHold(dates)]);
  assert.equal(ids.filter(Boolean).length, 1);
  const paid = { ...dates, guests: 2, sessionId: "fixture-payment", holdId: ids.find(Boolean) };
  await bookings.recordConfirmedBooking(paid);
  await bookings.confirmHold(paid.holdId, paid.sessionId);
  const held = { ...dates, checkIn: "2028-05-15", checkOut: "2028-05-22" };
  assert.ok(await bookings.createHold(held));
  src.prepare("VACUUM INTO ?").run(snapshot);
  await prices.savePricingSettings({ weekly_rate: 2000 });
  restored = new DatabaseSync(snapshot);
  assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  const recovered = services(restored);
  assert.deepEqual(await recovered.prices.loadRatesFromDB(), settings);
  assert.equal((await recovered.bookings.recordConfirmedBooking(paid)).changes, 0);
  assert.equal(await recovered.bookings.createHold(dates), null);
  assert.equal(await recovered.bookings.createHold(held), null);
  assert.equal(await recovered.bookings.createHold({ ...dates, checkIn: "2028-05-08", checkOut: "2028-05-15" }), null);
  assert.ok(await recovered.bookings.createHold({ ...dates, checkIn: "2028-05-22", checkOut: "2028-05-29" }));
});
