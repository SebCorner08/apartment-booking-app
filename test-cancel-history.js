"use strict";
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { registerAdminRoutes } = require("./server/routes/admin-routes");

const sql = new DatabaseSync(":memory:");
sql.exec(`
  CREATE TABLE bookings (
    id INTEGER PRIMARY KEY, bookingStatus TEXT, stripePaymentId TEXT, checkIn TEXT,
    checkOut TEXT, rental_type TEXT DEFAULT 'weekly', guests INTEGER DEFAULT 2
  );
  INSERT INTO bookings (id, bookingStatus, stripePaymentId, checkIn, checkOut) VALUES
    (1, 'confirmed', 'cs_fixture', '2027-01-05', '2027-01-12'),
    (2, 'confirmed', NULL, '2027-01-13', '2027-01-20'),
    (3, 'confirmed', 'cs_completed', '2027-01-04', '2027-01-11'),
    (4, 'confirmed', 'cs_summer', '2027-07-05', '2027-07-12');
`);
const routes = {};
const app = {};
for (const verb of ["get", "post", "delete", "put", "patch"]) {
  app[verb] = (path, ...args) => { routes[verb + path] = args.at(-1); };
}
const db = {
  run(query, args, cb) { cb.call(sql.prepare(query).run(...args), null); },
  all(query, args, cb) { cb(null, sql.prepare(query).all(...args)); },
};
let instant = new Date("2027-01-12T04:59:59Z");
registerAdminRoutes(app, { db, now: () => instant, broadcastAdminUpdate() {} });
function call(verb, suffix, id) {
  const res = { status(n) { this.code = n; return this; }, json(data) { this.body = data; } };
  routes[verb + "/api/admin/bookings" + suffix]({ params: { id } }, res);
  return res;
}
const list = () => call("get", "").body;
const cancel = id => call("post", "/:id/cancel", id).body;
const remove = id => call("delete", "/:id", id);
const row = (group, id) => list()[group].find(entry => entry.id === id);

assert.equal(row("active", 1).paymentLinked, true, "January 11 in Davidson");
assert.equal(row("active", 2).paymentLinked, false);
assert.equal(row("completed", 3).paymentLinked, true);
assert.equal(cancel(3).changes, 0, "checkout date is already completed");
assert.equal(cancel(1).refundIssued, false);
assert.equal(cancel(1).changes, 0);
assert.equal(row("cancelled", 1).paymentLinked, true);
assert.equal(remove(1).code, 409);
assert.equal(remove(2).body.changes, 1);
assert.doesNotMatch(JSON.stringify(list()), /stripePaymentId|cs_fixture|cs_completed/);

instant = new Date("2027-07-12T03:59:59Z");
assert.equal(row("active", 4).paymentLinked, true, "daylight saving time");
instant = new Date("2027-07-12T04:00:00Z");
assert.equal(row("completed", 4).paymentLinked, true);
assert.equal(cancel(4).changes, 0, "a stale admin page cannot cancel a completed stay");
assert.equal(row("completed", 4).bookingStatus, "confirmed");
sql.close();
console.log("PASS property-local history, paid record retention and completed-stay cancellation guard");
