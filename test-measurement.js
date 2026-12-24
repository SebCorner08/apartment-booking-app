const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const raw = fs.readFileSync("public/measurement.js", "utf8");
const enabled = raw.replace('google = ""', 'google = "AW-123456/Label"')
  .replace('meta = ""', 'meta = "123456789"');
const choices = new Map();
function page(pathname, source = enabled, gpc = false) {
  const nodes = {}, scripts = [];
  const location = { pathname, protocol: "https:", search: pathname === "/" ? "" : "?session_id=private", hash: "" };
  const window = { location };
  const context = {
    window, location, URLSearchParams, navigator: { globalPrivacyControl: gpc },
    history: { replaceState() { location.search = ""; } },
    document: {
      getElementById: id => nodes[id] ||= {},
      createElement: () => ({}),
      head: { appendChild(tag) {
        assert.equal(location.search, "");
        scripts.push(tag.src);
      } },
    },
    localStorage: { getItem: key => choices.get(key), setItem: (k, v) => choices.set(k, v) },
  };
  vm.runInNewContext(source, context);
  return { window, nodes, scripts };
}
const receipt = { bookingId: 9, transactionId: "booking-9", amount: 1200.5, currency: "USD" };
assert.equal(page("/", raw).scripts.length, 0);
const landing = page("/");
assert.equal(landing.scripts.length, 0);
landing.nodes["ad-decline"].onclick();
const denied = page("/success.html");
denied.window.reportVerifiedStay(receipt);
assert.equal(denied.scripts.length, 0);
landing.nodes["ad-allow"].onclick();
assert.equal(landing.scripts.length, 2);
assert.equal(page("/", enabled, true).scripts.length, 0);
const paid = page("/success.html");
for (const bad of [{ amount: 0 }, { currency: "EUR" }, { transactionId: "private" }]) {
  paid.window.reportVerifiedStay({ ...receipt, ...bad });
  assert.equal(paid.scripts.length, 0);
}
paid.window.reportVerifiedStay(receipt);
assert.equal(paid.scripts.length, 2);
const event = paid.window.dataLayer.at(-1);
assert.equal(event[1], "conversion");
assert.equal(event[2].transaction_id, "booking-9");
assert.equal(event[2].value, receipt.amount);
const meta = paid.window.fbq.queue.at(-1);
assert.equal(meta[1], "Purchase");
assert.equal(meta[3].eventID, receipt.transactionId);
assert.doesNotMatch(JSON.stringify([event, meta]), /private/);
const repeat = page("/success.html");
repeat.window.reportVerifiedStay(receipt);
assert.equal(repeat.window.dataLayer.at(-1)[0], "config");
assert.equal(repeat.window.fbq.queue.at(-1)[1], "PageView");
console.log("PASS: tracking defaults, consent, verified value, privacy and replay");
