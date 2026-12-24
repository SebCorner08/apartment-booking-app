const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const sql = new DatabaseSync(":memory:");
sql.exec("CREATE TABLE bookings(id INTEGER PRIMARY KEY, bookingStatus TEXT, stripePaymentId TEXT); INSERT INTO bookings VALUES (1,'confirmed','cs_fixture'), (2,'confirmed',NULL)");
const { registerAdminRoutes } = require("./server/routes/admin-routes");
const routes = {};
const app = {
  post(path, ...args) { routes[path] = args.at(-1); },
  delete(path, ...args) { routes[path] = args.at(-1); },
  get() {}, put() {}, patch() {},
};
const db = { run(query, args, cb) { cb.call(sql.prepare(query).run(...args), null); } };
registerAdminRoutes(app, { db, broadcastAdminUpdate() {} });
function call(id, suffix) {
  const res = { status(n) { this.code = n; return this; }, json(data) { this.body = data; } };
  routes["/api/admin/bookings/:id" + suffix]({ params: {id} }, res);
  return res;
}
assert.equal(call(1,"/cancel").body.refundIssued,false);
assert.equal(call(1,"/cancel").body.changes,0);
assert.equal(call(1,"").code,409);
assert.equal(call(2,"").body.changes,1);
assert.equal(sql.prepare("SELECT bookingStatus FROM bookings WHERE id=1").get().bookingStatus,"cancelled");
console.log("PASS retains cancelled paid bookings and reports no refund");
